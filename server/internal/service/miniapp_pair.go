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
	"kindergarten-server/internal/issuance"
	"kindergarten-server/internal/repository"
)

var (
	ErrPairInvalid     = errors.New("invalid miniapp request")
	ErrPairConflict    = errors.New("miniapp registration or revision conflict")
	ErrPairUnavailable = errors.New("miniapp status unavailable")
	ErrPairForbidden   = errors.New("miniapp operation denied")
	appIDPattern       = regexp.MustCompile(`^wx[0-9a-f]{16}$`)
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

func (s *PairService) Register(ctx context.Context, kgID uint64, r PairRegistration, operator string) (PairDetail, error) {
	r.Reason = strings.TrimSpace(r.Reason)
	r.Teacher.Name = strings.TrimSpace(r.Teacher.Name)
	r.Parent.Name = strings.TrimSpace(r.Parent.Name)
	if kgID == 0 || r.Revision != 0 || !pairReason(r.Reason) || !pairText(operator, 64) ||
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

func auditPair(tx *gorm.DB, kgID uint64, operator, action, reason, result string, revision uint64) error {
	detail, err := json.Marshal(map[string]any{"reason": reason, "result": result, "revision": revision})
	if err != nil {
		return err
	}
	return repository.NewPlatformLogRepo(tx).CreateTx(tx.Statement.Context, tx, &domain.PlatformOperationLog{
		Operator: operator, Module: "miniapps", Action: action, TargetType: "kindergarten", TargetID: kgID, KindergartenID: kgID, Detail: string(detail),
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
	state, err := s.load(ctx, kgID, false)
	if err != nil {
		return PairDetail{}, err
	}
	return s.snapshot(state), nil
}
