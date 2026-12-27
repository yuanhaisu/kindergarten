package service

import (
	"context"
	"encoding/json"
	"errors"
	"regexp"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"

	"github.com/go-sql-driver/mysql"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"

	"kindergarten-server/internal/domain"
	"kindergarten-server/internal/repository"
	"kindergarten-server/pkg/redact"
)

var (
	ErrPairInvalid     = errors.New("invalid miniapp request")
	ErrPairConflict    = errors.New("miniapp registration or revision conflict")
	ErrPairUnavailable = errors.New("miniapp status unavailable")
	ErrPairForbidden   = errors.New("miniapp operation denied")
	appIDPattern       = regexp.MustCompile(`^wx[0-9a-f]{16}$`)
	pairSensitiveText  = regexp.MustCompile(`(?i)[0-9]{11}|[a-z0-9_+/=-]{24}|https?://|secret|password|bearer\s|` +
		`(?:access|refresh)[_ -]?token|(?:api|session|private)[_ -]?key|(?:token|authorization|密码|密钥|秘钥|令牌|凭据|凭证)\s*[:：=]`)
)

type PairService struct {
	db *gorm.DB
}

func NewPairService(db *gorm.DB) *PairService { return &PairService{db: db} }

type AppRegistration struct {
	AppID string `json:"app_id"`
	Name  string `json:"name"`
}

type PairRegistration struct {
	Revision uint64          `json:"revision"`
	Reason   string          `json:"reason"`
	Teacher  AppRegistration `json:"teacher"`
	Parent   AppRegistration `json:"parent"`
}

type PairDetail struct {
	Revision     uint64     `json:"revision"`
	BusinessOpen bool       `json:"business_open"`
	Teacher      *AppDetail `json:"teacher"`
	Parent       *AppDetail `json:"parent"`
}

type GardenApp struct {
	Name      string `json:"name"`
	Available bool   `json:"available"`
}
type GardenPair struct {
	Teacher GardenApp `json:"teacher"`
	Parent  GardenApp `json:"parent"`
}

// GardenView uses an allowlist, independent of new fields in platform responses.
func (s *PairService) GardenView(ctx context.Context, id uint64) (GardenPair, error) {
	detail, err := s.Detail(ctx, id)
	if err != nil {
		return GardenPair{}, err
	}
	view := func(a *AppDetail) GardenApp {
		if a == nil {
			return GardenApp{}
		}
		return GardenApp{Name: a.Name, Available: detail.BusinessOpen && !a.Suspended && a.Verified && a.ReleaseVersion != ""}
	}
	return GardenPair{Teacher: view(detail.Teacher), Parent: view(detail.Parent)}, nil
}

type AppDetail struct {
	AppRegistration
	VerifiedAt      *time.Time `json:"verified_at"`
	Verified        bool       `json:"verified"`
	ReviewRef       string     `json:"review_ref"`
	ReleaseVersion  string     `json:"release_version"`
	BrandVersion    string     `json:"brand_version"`
	BuildSHA256     string     `json:"build_sha256"`
	Suspended       bool       `json:"suspended"`
	RollbackVersion string     `json:"rollback_version"`
}

func pairText(s string, limit int) bool {
	return s != "" && utf8.ValidString(s) && utf8.RuneCountInString(s) <= limit && strings.IndexFunc(s, unicode.IsControl) < 0
}

func validPairReason(reason string) bool {
	return pairText(reason, 160) && redact.Text(reason) == reason && !pairSensitiveText.MatchString(reason)
}

func (s *PairService) Register(ctx context.Context, kgID uint64, r PairRegistration, operator string) (PairDetail, error) {
	r.Reason = strings.TrimSpace(r.Reason)
	r.Teacher.Name = strings.TrimSpace(r.Teacher.Name)
	r.Parent.Name = strings.TrimSpace(r.Parent.Name)
	if kgID == 0 || r.Revision != 0 || !validPairReason(r.Reason) || !pairText(operator, 64) ||
		!appIDPattern.MatchString(r.Teacher.AppID) || !appIDPattern.MatchString(r.Parent.AppID) ||
		r.Teacher.AppID == r.Parent.AppID || !pairText(r.Teacher.Name, 64) || !pairText(r.Parent.Name, 64) {
		return PairDetail{}, ErrPairInvalid
	}
	var result PairDetail
	err := s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		if err := lockDedicatedGarden(tx, kgID); err != nil {
			return err
		}
		pair := domain.MiniappPair{KindergartenID: kgID, Revision: 1}
		if err := tx.Create(&pair).Error; err != nil {
			return err
		}
		for _, app := range []struct {
			role  string
			input AppRegistration
		}{
			{domain.ClientRoleTeacher, r.Teacher}, {domain.ClientRoleParent, r.Parent},
		} {
			client := domain.Client{
				AppID: app.input.AppID, Role: app.role,
				ScopeKind: domain.ClientScopeKindergarten, ScopeID: kgID,
				Status: domain.ClientStatusDisabled,
			}
			if err := tx.Create(&client).Error; err != nil {
				return err
			}
			endpoint := domain.MiniappEndpoint{ClientID: client.ID, KindergartenID: kgID, Role: app.role, Name: app.input.Name, AuthVersion: 1}
			if err := tx.Create(&endpoint).Error; err != nil {
				return err
			}
		}
		var err error
		result, err = readPair(tx, kgID)
		if err != nil {
			return err
		}
		return auditPair(tx, kgID, operator, "register", r.Reason, "success", 1)
	})
	if err != nil {
		return PairDetail{}, s.fail(ctx, kgID, operator, "register", r.Reason, r.Revision, err)
	}
	return result, nil
}

func lockDedicatedGarden(tx *gorm.DB, kgID uint64) error {
	var kg domain.Kindergarten
	err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).First(&kg, kgID).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return ErrPairForbidden
	}
	if err != nil {
		return err
	}
	if kg.AppChannel != domain.AppChannelDedicated || kg.Status != domain.KindergartenStatusActive {
		return ErrPairForbidden
	}
	return nil
}

type pairAuditIPKey struct{}

// WithPairAuditIP 沿用平台路由解析的来源地址，成功事务和失败审计共用请求上下文。
func WithPairAuditIP(ctx context.Context, ip string) context.Context {
	return context.WithValue(ctx, pairAuditIPKey{}, ip)
}

// 校验只能拦截常见敏感信息。日志原因一律由服务端决定，不保存自由说明或其片段。
func pairAuditReason(action string) string {
	base, role, scoped := strings.Cut(action, "/")
	if scoped && role != domain.ClientRoleTeacher && role != domain.ClientRoleParent {
		return ""
	}
	switch base {
	case "register":
		return "初次登记两端"
	case "verify":
		return "核验应用凭据"
	case "release":
		return "登记发行版本"
	case "open":
		return "开放本园业务"
	case "close":
		return "关闭本园业务"
	case "suspend":
		return "紧急停用应用"
	case "resume":
		return "重新启用应用"
	case "rollback":
		return "回退应用版本"
	default:
		return ""
	}
}

func auditPair(tx *gorm.DB, kgID uint64, operator, action, _ string, result string, revision uint64) error {
	reason := pairAuditReason(action)
	if reason == "" {
		return ErrPairInvalid
	}
	detail, err := json.Marshal(map[string]any{"reason": reason, "result": result, "revision": revision})
	if err != nil {
		return err
	}
	ctx := tx.Statement.Context
	ip, _ := ctx.Value(pairAuditIPKey{}).(string)
	return repository.NewPlatformLogRepo(tx).CreateTx(ctx, tx, &domain.PlatformOperationLog{
		Operator: operator, IP: ip, Module: "miniapps", Action: action, TargetType: "kindergarten", TargetID: kgID, KindergartenID: kgID, Detail: string(detail),
	})
}

func (s *PairService) fail(ctx context.Context, id uint64, operator, action, reason string, revision uint64, cause error) error {
	var sqlErr *mysql.MySQLError
	if errors.Is(cause, gorm.ErrDuplicatedKey) || (errors.As(cause, &sqlErr) && (sqlErr.Number == 1062 || sqlErr.Number == 1213)) {
		cause = ErrPairConflict
	}
	if err := auditPair(s.db.WithContext(ctx), id, operator, action, reason, "failed", revision); err != nil {
		return ErrPairUnavailable
	}
	switch cause {
	case ErrPairConflict, ErrPairForbidden, ErrPairInvalid:
		return cause
	default:
		return ErrPairUnavailable
	}
}

// Detail reads a consistent snapshot of both endpoints. No key or key reference leaves this boundary.
func (s *PairService) Detail(ctx context.Context, kgID uint64) (PairDetail, error) {
	var detail PairDetail
	err := s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		var kg domain.Kindergarten
		if kgID == 0 {
			return ErrPairForbidden
		}
		if err := tx.Select("id", "app_channel").First(&kg, kgID).Error; err != nil {
			if errors.Is(err, gorm.ErrRecordNotFound) {
				return ErrPairForbidden
			}
			return ErrPairUnavailable
		}
		if kg.AppChannel != domain.AppChannelDedicated {
			return ErrPairForbidden
		}
		var err error
		detail, err = readPair(tx, kgID)
		return err
	})
	return detail, err
}

type pairedApp struct {
	domain.MiniappEndpoint
	AppID          string
	ReleaseVersion string
	Status         string
}

func readPair(tx *gorm.DB, id uint64) (PairDetail, error) {
	var pair domain.MiniappPair
	err := tx.Where("kindergarten_id = ?", id).First(&pair).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return PairDetail{}, nil
	}
	if err != nil {
		return PairDetail{}, ErrPairUnavailable
	}
	var rows []pairedApp
	err = tx.Table("miniapp_endpoints AS e").
		Joins("JOIN clients AS c ON c.id=e.client_id AND c.scope_id=e.kindergarten_id AND c.role=e.role AND c.scope_kind=? AND c.deleted_at IS NULL", domain.ClientScopeKindergarten).
		Where("e.kindergarten_id=?", id).Select("e.*,c.app_id,c.release_version,c.status").Scan(&rows).Error
	if err != nil || len(rows) != 2 {
		return PairDetail{}, ErrPairUnavailable
	}
	out := PairDetail{Revision: pair.Revision, BusinessOpen: pair.BusinessOpen}
	for _, r := range rows {
		a := &AppDetail{
			AppRegistration: AppRegistration{AppID: r.AppID, Name: r.Name},
			VerifiedAt:      r.VerifiedAt, Verified: r.VerifiedAt != nil && r.CredentialVersion != 0,
			ReviewRef: r.ReviewRef, ReleaseVersion: r.ReleaseVersion,
			BrandVersion: r.BrandVersion, BuildSHA256: r.BuildSHA256,
			Suspended: r.Suspended, RollbackVersion: r.RollbackVersion,
		}
		switch r.Role {
		case domain.ClientRoleTeacher:
			out.Teacher = a
		case domain.ClientRoleParent:
			out.Parent = a
		}
	}
	if out.Teacher == nil || out.Parent == nil {
		return PairDetail{}, ErrPairUnavailable
	}
	return out, nil
}
