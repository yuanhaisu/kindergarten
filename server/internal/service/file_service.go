package service

import (
	"context"
	"errors"
	"fmt"
	"io"
	"mime/multipart"
	"path/filepath"
	"strings"
	"time"

	"github.com/google/uuid"

	"kindergarten-server/internal/domain"
	ossx "kindergarten-server/internal/storage/oss"
	"kindergarten-server/pkg/log"
)

const (
	maxSingleFileSize = 20 << 20 // 20MB
	maxBatchCount     = 20
)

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
	if err := s.authorizeUpload(ctx, kindergartenID, bizType); err != nil {
		return nil, err
	}
	return s.uploadFile(ctx, userID, fh, bizType)
}

func (s *FileService) uploadFile(ctx context.Context, userID uint64, fh *multipart.FileHeader, bizType string) (*UploadResult, error) {
	if fh.Size > maxSingleFileSize {
		return nil, fmt.Errorf("UPLOAD_TOO_LARGE")
	}

	ext := strings.ToLower(filepath.Ext(fh.Filename))
	fileType, ok := allowedTypes[ext]
	if !ok {
		return nil, fmt.Errorf("UPLOAD_INVALID_TYPE")
	}

	objectKey := generateObjectKey(bizType, ext)
	contentType := fh.Header.Get("Content-Type")

	src, err := fh.Open()
	if err != nil {
		return nil, err
	}
	defer func() { _ = src.Close() }()

	if err := s.oss.PutObject(objectKey, src, contentType); err != nil {
		log.L(ctx).Error("oss put object failed", "err", err, "key", objectKey)
		return nil, fmt.Errorf("OSS_UPLOAD_FAILED")
	}

	// 库里保存 object key（缩略图为 key + 处理参数）；响应层统一签成短期 URL。
	fileURL := objectKey
	thumbURL := ossx.ThumbRef(objectKey, fileType)

	f := &domain.File{
		UserID:   userID,
		BizType:  bizType,
		FileName: fh.Filename,
		FileURL:  fileURL,
		ThumbURL: thumbURL,
		FileSize: fh.Size,
		FileType: fileType,
	}
	if err := s.fileRepo.Create(ctx, f); err != nil {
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
	if err := s.authorizeUpload(ctx, kindergartenID, bizType); err != nil {
		return nil, err
	}

	var results []UploadResult
	failCount := 0

	for _, fh := range files {
		result, err := s.uploadFile(ctx, userID, fh, bizType)
		if err != nil {
			log.L(ctx).Warn("batch upload single file failed", "file", fh.Filename, "err", err)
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

func (s *FileService) authorizeUpload(ctx context.Context, kindergartenID uint64, bizType string) error {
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
