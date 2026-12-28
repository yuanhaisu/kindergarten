package service

import (
	"context"
	"testing"
	"time"

	"github.com/DATA-DOG/go-sqlmock"
	"github.com/stretchr/testify/require"
	"gorm.io/driver/mysql"
	"gorm.io/gorm"

	"kindergarten-server/internal/auth"
	"kindergarten-server/internal/domain"
	"kindergarten-server/internal/repository"
	"kindergarten-server/internal/testutil/fakeredis"
)

func scopeDB(t *testing.T) (*gorm.DB, sqlmock.Sqlmock) {
	conn, m, err := sqlmock.New()
	require.NoError(t, err)
	t.Cleanup(func() {
		m.ExpectClose()
		require.NoError(t, conn.Close())
		require.NoError(t, m.ExpectationsWereMet())
	})
	db, err := gorm.Open(mysql.New(mysql.Config{Conn: conn, SkipInitializeWithVersion: true}), &gorm.Config{})
	require.NoError(t, err)
	return db, m
}

func TestScopeNumberUsesHistoricalMaximum(t *testing.T) {
	db, m := scopeDB(t)
	m.ExpectBegin()
	m.ExpectQuery("SELECT id FROM kindergartens .*FOR UPDATE").WithArgs(8).WillReturnRows(sqlmock.NewRows([]string{"id"}).AddRow(8))
	m.ExpectQuery("SELECT COALESCE.*FROM students WHERE kindergarten_id").WithArgs(8, "^2026[0-9]{5,9}$").WillReturnRows(sqlmock.NewRows([]string{"n"}).AddRow(3))
	m.ExpectCommit()
	require.NoError(t, db.Transaction(func(tx *gorm.DB) error {
		n, err := nextStudentNo(tx, 8, 2026)
		require.Equal(t, "202600004", n)
		return err
	}))
}

func TestScopeUnbindUsesStudentAndGarden(t *testing.T) {
	db, m := scopeDB(t)
	m.ExpectBegin()
	// The write must verify the same parent in the selected garden again, even
	// when an old relationship row survives revocation of the role.
	m.ExpectExec("UPDATE .*student_parents.*student_id = .*user_id = .*student_id IN .*students.*kindergarten_id = .*"+
		"JOIN user_roles ur ON ur.kindergarten_id=k.id AND ur.user_id=.* AND ur.role='parent' AND ur.deleted_at IS NULL.*"+
		"k.id=students.kindergarten_id AND k.app_channel='shared' AND k.deleted_at IS NULL").
		WithArgs(sqlmock.AnyArg(), 88, 7, 4, 7).
		WillReturnResult(sqlmock.NewResult(0, 1))
	m.ExpectCommit()
	svc := ParentPortalService{db: db}
	require.NoError(t, svc.UnbindStudent(context.Background(), &ParentPortalContext{UserID: 7, KindergartenID: 4}, 88))
}

func TestScopeRebindAndAmbiguity(t *testing.T) {
	for _, ambiguous := range []bool{false, true} {
		db, m := scopeDB(t)
		svc := ParentPortalService{db: db, classes: repository.NewClassRepo(db)}
		m.ExpectBegin()
		m.ExpectQuery("SELECT .*app_channel.*kindergartens.*JOIN user_roles.*(FOR SHARE|LOCK IN SHARE MODE)").
			WithArgs(7, 4, 1).WillReturnRows(sqlmock.NewRows([]string{"app_channel"}).AddRow(domain.AppChannelShared))
		rows := sqlmock.NewRows([]string{"id", "class_id"}).AddRow(88, 5)
		if ambiguous {
			rows.AddRow(99, 5)
		}
		m.ExpectQuery("SELECT .*students.*student_no.*FOR UPDATE").WithArgs("ABC", 4, 2).WillReturnRows(rows)
		if ambiguous {
			m.ExpectRollback()
		} else {
			m.ExpectQuery("SELECT .*student_parents.*FOR UPDATE").WillReturnRows(sqlmock.NewRows([]string{"id", "student_id", "user_id", "deleted_at", "relation", "is_primary"}).AddRow(55, 88, 7, time.Now(), "father", true))
			m.ExpectExec("UPDATE .*student_parents.*deleted_at.*is_primary.*relation").WillReturnResult(sqlmock.NewResult(0, 1))
			m.ExpectCommit()
			m.ExpectQuery("SELECT .*classes").WillReturnRows(sqlmock.NewRows([]string{"id", "name"}).AddRow(5, "sample"))
		}
		out, err := svc.BindStudent(context.Background(), &ParentPortalContext{UserID: 7, KindergartenID: 4}, "ABC")
		if ambiguous {
			require.ErrorIs(t, err, ErrParentStudentAmbiguous)
		} else {
			require.NoError(t, err)
			require.Equal(t, "other", out["student"].(map[string]any)["relation"])
		}
	}
}

type scopedIdentityRepo struct {
	UserIdentityRepository
	current *domain.UserIdentity
}

func (r scopedIdentityRepo) FindByUserAndApp(context.Context, uint64, string) (*domain.UserIdentity, error) {
	return r.current, nil
}

func TestScopeRefreshRequiresOriginalIdentity(t *testing.T) {
	s := AuthService{identities: scopedIdentityRepo{current: &domain.UserIdentity{ID: 8, OpenID: "current"}}}
	for _, id := range []uint64{0, 7, 8} {
		identity, err := s.sessionIdentity(context.Background(), &auth.RefreshScope{UID: 1, AppID: "app", IdentityID: id})
		if id == 8 {
			require.NoError(t, err)
			require.Equal(t, "current", identity.OpenID)
		} else {
			require.ErrorIs(t, err, ErrIdentityUnbound)
		}
	}
}

type scopeUser struct{ AuthUserRepository }

func (scopeUser) FindByID(context.Context, uint64) (*domain.User, error) {
	u := &domain.User{}
	u.ID = 1
	return u, nil
}

type scopeRoles struct{}

func (scopeRoles) FindByUserID(context.Context, uint64) ([]domain.UserRole, error) {
	a, b := uint64(1), uint64(2)
	return []domain.UserRole{{Role: "parent", KindergartenID: &a}, {Role: "parent", KindergartenID: &b}}, nil
}

type scopeGardens struct {
	KindergartenMembershipRepository
}

func (scopeGardens) FindByIDs(context.Context, []uint64) ([]domain.Kindergarten, error) {
	a, b := domain.Kindergarten{AppChannel: "shared"}, domain.Kindergarten{AppChannel: "shared"}
	a.ID, b.ID = 1, 2
	return []domain.Kindergarten{a, b}, nil
}

type scopeClient struct{}

func (scopeClient) ResolveEnabledByAppID(context.Context, string) (*domain.Client, error) {
	return &domain.Client{AppID: "sample", Role: "parent", ScopeKind: "shared", Status: "enabled"}, nil
}

func TestScopeSwitchAndRebind(t *testing.T) {
	ctx := context.Background()
	rdb := fakeredis.New(t).Client(t)
	id := &domain.UserIdentity{ID: 8, UserID: 1, AppID: "sample", OpenID: "first"}
	s := AuthService{rdb: rdb, tenantEpochs: auth.NewTenantEpochStore(rdb, time.Hour), revoker: auth.NewTokenRevoker(rdb),
		identities: scopedIdentityRepo{current: id}, clients: scopeClient{}, userRepo: scopeUser{}, userRoleRepo: scopeRoles{}, kindergartens: scopeGardens{},
		secret: []byte("test-only"), atTTL: time.Minute, rtTTL: time.Hour}
	user, _ := s.userRepo.FindByID(ctx, 1)
	roles, _ := s.userRoleRepo.FindByUserID(ctx, 1)
	client, _ := s.clients.ResolveEnabledByAppID(ctx, id.AppID)
	login, err := s.issueClientTokens(ctx, user, roles[:1], client, id)
	require.NoError(t, err)
	claims, err := auth.ParseAccess(s.secret, login.Token)
	require.NoError(t, err)
	_, err = s.SwitchKindergarten(ctx, 1, claims, 3, login.RefreshToken)
	require.ErrorIs(t, err, ErrKindergartenNotMember)
	renewed, err := s.RefreshToken(ctx, login.RefreshToken)
	require.NoError(t, err)
	switched, err := s.SwitchKindergarten(ctx, 1, claims, 2, renewed.RefreshToken)
	require.NoError(t, err)
	_, err = s.RefreshToken(ctx, renewed.RefreshToken)
	require.Error(t, err)
	claims, err = auth.ParseAccess(s.secret, switched.Token)
	require.NoError(t, err)
	require.Equal(t, uint64(2), claims.KindergartenID)
	id.ID = 9
	id.OpenID = "replacement"
	_, err = s.SwitchKindergarten(ctx, 1, claims, 1, switched.RefreshToken)
	require.ErrorIs(t, err, ErrIdentityUnbound)
	_, err = s.RefreshToken(ctx, switched.RefreshToken)
	require.ErrorIs(t, err, ErrIdentityUnbound)
}
