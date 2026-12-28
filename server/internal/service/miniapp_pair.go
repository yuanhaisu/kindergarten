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
	"golang.org/x/text/unicode/norm"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"

	"kindergarten-server/internal/domain"
	"kindergarten-server/internal/issuance"
	"kindergarten-server/internal/repository"
	"kindergarten-server/pkg/redact"
)

var (
	ErrPairInvalid     = errors.New("invalid miniapp request")
	ErrPairConflict    = errors.New("miniapp registration or revision conflict")
	ErrPairUnavailable = errors.New("miniapp status unavailable")
	ErrPairForbidden   = errors.New("miniapp operation denied")
	ErrPairNotFound    = errors.New("miniapp kindergarten not found")
	appIDPattern       = regexp.MustCompile(`^wx[0-9a-f]{16}$`)
	pairSensitiveText  = regexp.MustCompile(`(?i)[0-9]{11}|[a-z0-9_+/=-]{32}|wx[0-9a-f]{16}|[a-z][a-z0-9+.-]*://|www\.|weixin\.qq\.com|servicewechat\.com|` +
		`(?:app|client)[_ -]*secret|(?:bearer|token)\s|(?:access|refresh)[_ -]*token|(?:api|session|private)[_ -]*key|` +
		`(?:token|authorization|secret|password|open[_ -]?id|(?:js|login)[_ -]?code|登录码|密码|密钥|秘钥|令牌|凭据|凭证)\s*[:=]`)
	pairSensitiveReason = regexp.MustCompile(`(?i)secret|password|[a-z0-9_+/=-]{24}`)
)

type PairService struct {
	db      *gorm.DB
	keys    DedicatedVerifier
	catalog issuance.Catalog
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
	p, err := s.load(ctx, id, true)
	if err != nil {
		return GardenPair{}, err
	}
	view := func(a *pairedApp) GardenApp {
		if a == nil {
			return GardenApp{}
		}
		_, err := s.live(p, a.Role)
		return GardenApp{Name: a.Name, Available: err == nil}
	}
	return GardenPair{Teacher: view(p.teacher), Parent: view(p.parent)}, nil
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

// Inspect compatibility forms and invisible separators without rewriting a public name.
func safePairText(s string, limit int) bool {
	if !pairText(s, limit) {
		return false
	}
	normalized := strings.Map(func(r rune) rune {
		if unicode.Is(unicode.Cf, r) {
			return -1
		}
		return r
	}, norm.NFKC.String(s))
	if strings.TrimSpace(normalized) == "" || pairSensitiveText.MatchString(normalized) {
		return false
	}
	compact := strings.Map(func(r rune) rune {
		if unicode.IsSpace(r) || unicode.Is(unicode.Pd, r) || strings.ContainsRune("().", r) {
			return -1
		}
		return r
	}, normalized)
	return redact.Text(compact) == compact
}

func validPairName(name string) bool {
	return issuance.ValidName(name) && safePairText(name, 64)
}

func validPairReason(reason string) bool {
	return safePairText(reason, 160) && !pairSensitiveReason.MatchString(reason)
}

func (s *PairService) Register(ctx context.Context, kgID uint64, r PairRegistration, operator string) (PairDetail, error) {
	r.Reason = strings.TrimSpace(r.Reason)
	r.Teacher.Name = strings.TrimSpace(r.Teacher.Name)
	r.Parent.Name = strings.TrimSpace(r.Parent.Name)
	if kgID == 0 || r.Revision != 0 || !validPairReason(r.Reason) || !pairText(operator, 64) ||
		!appIDPattern.MatchString(r.Teacher.AppID) || !appIDPattern.MatchString(r.Parent.AppID) ||
		r.Teacher.AppID == r.Parent.AppID || !validPairName(r.Teacher.Name) || !validPairName(r.Parent.Name) {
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
		state, err := readState(tx, kgID)
		result = s.snapshot(state)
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
		return ErrPairNotFound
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

// WithPairAuditIP 沿用平台路由解析的来源地址，请求取消后失败审计也保留来源。
func WithPairAuditIP(ctx context.Context, ip string) context.Context {
	return context.WithValue(ctx, pairAuditIPKey{}, ip)
}

// 校验只能拦截常见敏感信息。日志原因一律由服务端决定，不保存自由说明或其片段。
func pairActionLabel(action string) string {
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

// The operator can still explain an operation in free text. Classify only a
// recognized heading, never copy the explanation or its suffix into the log.
func pairAuditReason(action, explanation string) string {
	fallback := pairActionLabel(action)
	if fallback == "" {
		return ""
	}
	heading := strings.TrimSpace(explanation)
	if i := strings.IndexAny(heading, " :：,，。"); i >= 0 {
		heading = heading[:i]
	}
	switch heading {
	case "新园接入", "新园入驻", "新园开通", "首次入驻", "新园登记":
		return "新园接入"
	case "审批复核后补录", "复核补录", "复核后补录", "资料补录", "历史补录":
		return "复核补录"
	case "密钥轮换", "凭据轮换", "例行轮换":
		return "凭据轮换"
	case "发行升级", "版本升级", "新版本上线":
		return "版本升级"
	case "故障应急", "故障处置", "故障恢复":
		return "故障处置"
	case "安全整改", "风险处置":
		return "安全整改"
	default:
		return fallback
	}
}

func auditPair(tx *gorm.DB, kgID uint64, operator, action, explanation, result string, revision uint64) error {
	reason := pairAuditReason(action, explanation)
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
	auditCtx, cancel := context.WithTimeout(context.WithoutCancel(ctx), 2*time.Second)
	defer cancel()
	if err := auditPair(s.db.WithContext(auditCtx), id, operator, action, reason, "failed", revision); err != nil {
		return ErrPairUnavailable
	}
	switch cause {
	case ErrPairConflict, ErrPairForbidden, ErrPairNotFound, ErrPairInvalid:
		return cause
	default:
		return ErrPairUnavailable
	}
}

// Detail reads a consistent snapshot of both endpoints. No key or key reference leaves this boundary.
func (s *PairService) Detail(ctx context.Context, kgID uint64) (PairDetail, error) {
	state, err := s.load(ctx, kgID, false)
	if err != nil {
		return PairDetail{}, err
	}
	return s.snapshot(state), nil
}
