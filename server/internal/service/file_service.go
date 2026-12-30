package service

import (
	"context"
	"errors"
	"fmt"
	"io"
	"mime/multipart"
	"path/filepath"
	"regexp"
	"strings"
	"time"

	"github.com/google/uuid"
	"gorm.io/gorm"

	"kindergarten-server/internal/auth"
	"kindergarten-server/internal/domain"
	ossx "kindergarten-server/internal/storage/oss"
	"kindergarten-server/pkg/log"
)

const (
	maxSingleFileSize = 20 << 20 // 20MB
	maxBatchCount     = 20
)

var uploadBusiness = regexp.MustCompile(`^[a-z][a-z0-9_]{0,31}$`)
var ErrMediaForbidden = errors.New("MEDIA_FORBIDDEN")

func allowedUpload(role, biz string) bool {
	switch role {
	case domain.ClientRoleParent:
		return biz == "task" || biz == "pickup" || biz == "avatar" || biz == "leave"
	case domain.ClientRoleTeacher:
		return biz == "task" || biz == "growth" || biz == "album" || biz == "avatar" || biz == "health" || biz == "notice"
	}
	return false
}

func (m miniSession) recheckUpload(ctx context.Context) error {
	_, err := m.pairs.checkGrant(ctx, m.uid, m.app.KindergartenID, m.app.Target.AppID, m.openID, &m.proof)
	return err
}

var allowedTypes = map[string]string{
	".jpg": "image", ".jpeg": "image", ".png": "image", ".gif": "image", ".webp": "image",
	".mp4": "video", ".mov": "video", ".avi": "video",
	".mp3": "audio", ".wav": "audio", ".aac": "audio",
	".pdf": "document", ".doc": "document", ".docx": "document",
}

type FileRepository interface {
	Create(ctx context.Context, file *domain.File) error
}

type FileObjectStore interface {
	PutObject(objectKey string, reader io.Reader, contentType string) error
}

type FileService struct {
	fileRepo     FileRepository
	oss          FileObjectStore
	entitlements ModuleAuthorizer
}

func NewFileService(fileRepo FileRepository, oss FileObjectStore, entitlements ModuleAuthorizer) *FileService {
	return &FileService{fileRepo: fileRepo, oss: oss, entitlements: entitlements}
}

var ErrUploadModuleUnavailable = errors.New("UPLOAD_MODULE_UNAVAILABLE")

type UploadResult struct {
	ID       uint64 `json:"id"`
	FileURL  string `json:"file_url"`
	ThumbURL string `json:"thumb_url,omitempty"`
	FileName string `json:"file_name"`
	FileSize int64  `json:"file_size"`
	FileType string `json:"file_type"`
	Duration int    `json:"duration"`
}

type BatchUploadResult struct {
	Files        []UploadResult `json:"files"`
	SuccessCount int            `json:"success_count"`
	FailCount    int            `json:"fail_count"`
}

func (s *FileService) Upload(ctx context.Context, userID, kindergartenID uint64, fh *multipart.FileHeader, bizType string) (*UploadResult, error) {
	if err := s.authorizeUpload(ctx, userID, kindergartenID, bizType); err != nil {
		return nil, err
	}
	return s.uploadFile(ctx, userID, kindergartenID, fh, bizType)
}

func (s *FileService) uploadFile(ctx context.Context, userID, kindergartenID uint64, fh *multipart.FileHeader, bizType string) (*UploadResult, error) {
	if fh.Size > maxSingleFileSize {
		return nil, fmt.Errorf("UPLOAD_TOO_LARGE")
	}

	ext := strings.ToLower(filepath.Ext(fh.Filename))
	fileType, ok := allowedTypes[ext]
	if !ok {
		return nil, fmt.Errorf("UPLOAD_INVALID_TYPE")
	}

	objectKey := generateObjectKey(bizType, ext)
	m, dedicated := sessionFrom(ctx)
	scope := mediaFrom(ctx)
	if dedicated || scope.admin && bizType != "logo" {
		// Separate namespace also prevents legacy public/shared handlers from
		// accidentally treating an unlinked private object as shared content.
		objectKey = "private/" + objectKey
	}
	contentType := fh.Header.Get("Content-Type")

	src, err := fh.Open()
	if err != nil {
		return nil, err
	}
	defer func() { _ = src.Close() }()

	if err := s.oss.PutObject(objectKey, src, contentType); err != nil {
		log.L(ctx).Error("oss put object failed")
		return nil, fmt.Errorf("OSS_UPLOAD_FAILED")
	}

	// 库里保存 object key（缩略图为 key + 处理参数）；响应层统一签成短期 URL。
	fileURL := objectKey
	thumbURL := ossx.ThumbRef(objectKey, fileType)

	f := &domain.File{
		KindergartenID: kindergartenID, UserID: userID, SourceRole: "shared",
		BizType:  bizType,
		FileName: fh.Filename,
		FileURL:  fileURL,
		ThumbURL: thumbURL,
		FileSize: fh.Size,
		FileType: fileType,
	}
	if dedicated {
		f.SourceRole = m.proof.Role
		f.SourceIdentityID = m.proof.IdentityID
		f.SourceContactID = m.proof.ContactID
		f.SourceMemberVersion = m.proof.MemberVersion
		// Do not keep the garden locked across object storage I/O. A late
		// response can leave an unreferenced object, never a new usable file.
		err = m.pairs.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
			if err := m.lockGrant(tx, userID, kindergartenID, m.proof.Role); err != nil {
				return err
			}
			return tx.Create(f).Error
		})
	} else if scope.admin {
		f.SourceRole = auth.ClientScopeAdminWeb
		err = scope.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
			if err := (&mediaRead{mediaScope: scope, tx: tx}).lock(ctx); err != nil {
				return err
			}
			return tx.Create(f).Error
		})
	} else {
		err = s.fileRepo.Create(ctx, f)
	}
	if err != nil {
		return nil, err
	}

	return &UploadResult{
		ID:       f.ID,
		FileURL:  f.FileURL,
		ThumbURL: f.ThumbURL,
		FileName: f.FileName,
		FileSize: f.FileSize,
		FileType: f.FileType,
		Duration: f.Duration,
	}, nil
}

func (s *FileService) BatchUpload(ctx context.Context, userID, kindergartenID uint64, files []*multipart.FileHeader, bizType string) (*BatchUploadResult, error) {
	if len(files) > maxBatchCount {
		return nil, fmt.Errorf("UPLOAD_BATCH_LIMIT")
	}
	if err := s.authorizeUpload(ctx, userID, kindergartenID, bizType); err != nil {
		return nil, err
	}

	var results []UploadResult
	failCount := 0
	adminAnnouncement := bizType == "announcement" && mediaFrom(ctx).admin

	for i, fh := range files {
		if m, ok := sessionFrom(ctx); ok && i > 0 {
			if err := m.recheckUpload(ctx); err != nil {
				return nil, err
			}
		}
		if adminAnnouncement && i > 0 {
			if err := s.authorizeUpload(ctx, userID, kindergartenID, bizType); err != nil {
				return nil, err
			}
		}
		result, err := s.uploadFile(ctx, userID, kindergartenID, fh, bizType)
		if err != nil {
			if errors.Is(err, ErrTokenRevoked) || errors.Is(err, ErrAuthStorageUnavailable) ||
				(adminAnnouncement && errors.Is(err, ErrMediaForbidden)) {
				return nil, err
			}
			log.L(ctx).Warn("batch upload single file failed")
			failCount++
			continue
		}
		results = append(results, *result)
	}

	return &BatchUploadResult{
		Files:        results,
		SuccessCount: len(results),
		FailCount:    failCount,
	}, nil
}

func uploadModuleForBizType(bizType string) string {
	switch strings.ToLower(strings.TrimSpace(bizType)) {
	case "growth":
		return "growth"
	case "album":
		return "album"
	case "diet":
		return "diet"
	case "growth_report":
		return "growth_report"
	default:
		return "base"
	}
}

func (s *FileService) authorizeUpload(ctx context.Context, userID, kindergartenID uint64, bizType string) error {
	if userID == 0 || kindergartenID == 0 || !uploadBusiness.MatchString(bizType) {
		return ErrMediaForbidden
	}
	if m, ok := sessionFrom(ctx); ok {
		if m.uid != userID || m.app.KindergartenID != kindergartenID || m.retryOnly || m.proof.AlbumReadOnly || m.proof.ContactID == 0 || !allowedUpload(m.proof.Role, bizType) {
			return ErrMediaForbidden
		}
		if err := m.recheckUpload(ctx); err != nil {
			return err
		}
	}
	if scope := mediaFrom(ctx); scope.admin {
		if scope.uid != userID || scope.kg != kindergartenID {
			return ErrMediaForbidden
		}
		switch bizType {
		case "announcement":
			// Recheck this permission before storage, at file creation and when signing the response.
			RequireMediaPermission(ctx, "announcement:manage")
		case "notice", "logo", "avatar", "health", "diet", "growth_report", "face":
		default:
			return ErrMediaForbidden
		}
		if err := scope.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error { return (&mediaRead{mediaScope: scope, tx: tx}).lock(ctx) }); err != nil {
			return err
		}
	}
	module := uploadModuleForBizType(bizType)
	if module == "base" {
		return nil
	}
	if s.entitlements == nil || kindergartenID == 0 {
		return ErrUploadModuleUnavailable
	}
	decision, err := s.entitlements.Decide(ctx, kindergartenID, module, true)
	if err != nil {
		log.L(ctx).Error("upload entitlement check failed", "kindergarten_id", kindergartenID, "module", module, "err", err)
		return err
	}
	if !decision.Allowed {
		return ErrUploadModuleUnavailable
	}
	if strings.HasPrefix(decision.Reason, "would_deny:") {
		log.L(ctx).Warn("upload would deny", "kindergarten_id", kindergartenID, "module", module, "reason", decision.Reason)
	}
	return nil
}

func generateObjectKey(bizType, ext string) string {
	now := time.Now()
	return fmt.Sprintf("uploads/%s/%d/%02d/%s%s",
		bizType, now.Year(), now.Month(), uuid.NewString(), ext)
}
