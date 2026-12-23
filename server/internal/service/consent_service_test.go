package service

import (
	"context"
	"errors"
	"fmt"
	"testing"
	"time"

	"github.com/stretchr/testify/require"

	"kindergarten-server/internal/auth"
	"kindergarten-server/internal/domain"
)

type fakeConsentRepo struct {
	rows      map[string]*domain.UserConsent
	createErr error
	findErr   error
}

type fakeConsentClientResolver struct {
	clients map[string]*domain.Client
	err     error
}

func (f fakeConsentClientResolver) ResolveEnabledByAppID(_ context.Context, appID string) (*domain.Client, error) {
	if f.err != nil {
		return nil, f.err
	}
	client, ok := f.clients[appID]
	if !ok {
		return nil, fmt.Errorf("%w: %s", ErrClientNotFound, appID)
	}
	return client, nil
}

func newFakeConsentRepo() *fakeConsentRepo {
	return &fakeConsentRepo{rows: map[string]*domain.UserConsent{}}
}

func consentKey(userID uint64, version string) string {
	return fmt.Sprintf("%d:%s", userID, version)
}

func (f *fakeConsentRepo) FindByUserAndVersion(_ context.Context, userID uint64, version string) (*domain.UserConsent, error) {
	if f.findErr != nil {
		return nil, f.findErr
	}
	return f.rows[consentKey(userID, version)], nil
}

func (f *fakeConsentRepo) CreateIfAbsent(_ context.Context, c *domain.UserConsent) error {
	if f.createErr != nil {
		return f.createErr
	}
	k := consentKey(c.UserID, c.PolicyVersion)
	if _, ok := f.rows[k]; !ok {
		f.rows[k] = c
	}
	return nil
}

func (f *fakeConsentRepo) ListByUser(_ context.Context, userID uint64) ([]domain.UserConsent, error) {
	var out []domain.UserConsent
	for _, c := range f.rows {
		if c.UserID == userID {
			out = append(out, *c)
		}
	}
	return out, nil
}

func TestConsentService_ResolveSourceFromClientScope(t *testing.T) {
	parentClient := &domain.Client{
		AppID: "wx_parent_test", Role: domain.ClientRoleParent,
		ScopeKind: domain.ClientScopeShared, Status: domain.ClientStatusEnabled,
	}
	teacherClient := &domain.Client{
		AppID: "wx_teacher_test", Role: domain.ClientRoleTeacher,
		ScopeKind: domain.ClientScopeShared, Status: domain.ClientStatusEnabled,
	}
	clients := fakeConsentClientResolver{clients: map[string]*domain.Client{
		parentClient.AppID:  parentClient,
		teacherClient.AppID: teacherClient,
	}}
	parentScope := auth.ClientScope{AppID: parentClient.AppID, Kind: domain.ClientScopeShared}
	teacherScope := auth.ClientScope{AppID: teacherClient.AppID, Kind: domain.ClientScopeShared}

	tests := []struct {
		name     string
		roles    []string
		scope    auth.ClientScope
		declared string
		resolver ClientResolver
		want     string
		ok       bool
		wantErr  bool
	}{
		{name: "unbound parent allowed", scope: parentScope, declared: "parent", resolver: clients, want: "parent", ok: true},
		{name: "teacher cannot claim parent", scope: teacherScope, declared: "parent", resolver: clients},
		{name: "missing scope denied", declared: "parent", resolver: clients},
		{name: "unknown scope kind denied", scope: auth.ClientScope{AppID: parentClient.AppID, Kind: "unknown"}, declared: "parent", resolver: clients},
		{name: "scope id mismatch denied", scope: auth.ClientScope{AppID: parentClient.AppID, Kind: domain.ClientScopeShared, ID: 9}, declared: "parent", resolver: clients},
		{name: "unknown app denied", scope: auth.ClientScope{AppID: "wx_unknown", Kind: domain.ClientScopeShared}, declared: "parent", resolver: clients},
		{name: "disabled client denied", scope: parentScope, declared: "parent", resolver: fakeConsentClientResolver{err: ErrClientDisabled}},
		{name: "resolver failure is retryable", scope: parentScope, declared: "parent", resolver: fakeConsentClientResolver{err: errors.New("db down")}, wantErr: true},
		{name: "existing role still allowed", roles: []string{"parent"}, declared: "parent", want: "parent", ok: true},
		{name: "nonempty roles cannot fall back", roles: []string{"teacher"}, scope: parentScope, declared: "parent", resolver: clients},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			svc := &AuthService{clients: tt.resolver}
			got, ok, err := svc.ResolveConsentSource(context.Background(), tt.roles, tt.scope, tt.declared)
			if tt.wantErr {
				require.ErrorIs(t, err, ErrConsentSourceLookup)
			} else {
				require.NoError(t, err)
			}
			require.Equal(t, tt.ok, ok)
			require.Equal(t, tt.want, got)
		})
	}
}

func TestConsentService_RecordIsIdempotent(t *testing.T) {
	repo := newFakeConsentRepo()
	svc := &AuthService{consentRepo: repo, consentEnforce: true}
	ctx := context.Background()

	first, err := svc.RecordConsent(ctx, 7, CurrentPrivacyPolicyVersion, domain.ConsentSourceParent, "127.0.0.1", "test")
	require.NoError(t, err)
	require.True(t, first.Consented)
	require.NotNil(t, first.ConsentedAt)

	second, err := svc.RecordConsent(ctx, 7, CurrentPrivacyPolicyVersion, domain.ConsentSourceParent, "10.0.0.1", "again")
	require.NoError(t, err)
	require.True(t, second.Consented)
	require.WithinDuration(t, *first.ConsentedAt, *second.ConsentedAt, time.Second)
	require.Len(t, repo.rows, 1)
}

func TestConsentService_RejectsVersionMismatch(t *testing.T) {
	svc := &AuthService{consentRepo: newFakeConsentRepo(), consentEnforce: true}
	_, err := svc.RecordConsent(context.Background(), 7, "v0", domain.ConsentSourceParent, "", "")
	require.ErrorIs(t, err, ErrConsentVersionMismatch)
}

func TestConsentService_RejectsUnknownSource(t *testing.T) {
	svc := &AuthService{consentRepo: newFakeConsentRepo(), consentEnforce: true}
	_, err := svc.RecordConsent(context.Background(), 7, CurrentPrivacyPolicyVersion, "unknown", "", "")
	require.ErrorIs(t, err, ErrConsentSourceInvalid)
}

func TestConsentService_OldVersionDoesNotCountAsCurrent(t *testing.T) {
	require.Equal(t, "v2", CurrentPrivacyPolicyVersion)
	repo := newFakeConsentRepo()
	repo.rows[consentKey(7, "v1")] = &domain.UserConsent{
		UserID:        7,
		PolicyVersion: "v1",
		Source:        domain.ConsentSourceTeacher,
		ConsentedAt:   time.Now().Add(-24 * time.Hour),
	}
	svc := &AuthService{consentRepo: repo, consentEnforce: true}
	ctx := context.Background()

	required, err := svc.consentRequiredFor(ctx, 7)
	require.NoError(t, err)
	require.True(t, required)
	_, err = svc.RecordConsent(ctx, 7, "v1", domain.ConsentSourceTeacher, "", "")
	require.ErrorIs(t, err, ErrConsentVersionMismatch)

	ok, err := svc.HasConsented(ctx, 7)
	require.NoError(t, err)
	require.False(t, ok)

	status, err := svc.ConsentStatus(ctx, 7)
	require.NoError(t, err)
	require.False(t, status.Consented)
	require.Equal(t, CurrentPrivacyPolicyVersion, status.PolicyVersion)

	_, err = svc.RecordConsent(ctx, 7, CurrentPrivacyPolicyVersion, domain.ConsentSourceTeacher, "", "")
	require.NoError(t, err)

	ok, err = svc.HasConsented(ctx, 7)
	require.NoError(t, err)
	require.True(t, ok)
	require.Len(t, repo.rows, 2, "旧版本记录必须保留")
}

func TestConsentService_ErrorsArePropagated(t *testing.T) {
	repo := newFakeConsentRepo()
	repo.findErr = errors.New("db down")
	svc := &AuthService{consentRepo: repo, consentEnforce: true}
	_, err := svc.HasConsented(context.Background(), 7)
	require.Error(t, err)
}

func TestConsentService_LoginFlag(t *testing.T) {
	ctx := context.Background()

	// 未装配存储（既有单测）时视为无需同意，不改变旧行为。
	svc := &AuthService{}
	required, err := svc.consentRequiredFor(ctx, 7)
	require.NoError(t, err)
	require.False(t, required)

	// 没有当前版本记录 -> 需要同意。
	svc = &AuthService{consentRepo: newFakeConsentRepo()}
	required, err = svc.consentRequiredFor(ctx, 7)
	require.NoError(t, err)
	require.True(t, required)

	_, err = svc.RecordConsent(ctx, 7, CurrentPrivacyPolicyVersion, domain.ConsentSourceParent, "", "")
	require.NoError(t, err)

	// 已同意 -> 登录响应不再要求同意。
	required, err = svc.consentRequiredFor(ctx, 7)
	require.NoError(t, err)
	require.False(t, required)
}
