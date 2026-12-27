package service

import (
	"context"
	"errors"
	"fmt"
	"slices"
	"strings"
	"time"

	"kindergarten-server/internal/auth"
	"kindergarten-server/internal/domain"
)

// CurrentPrivacyPolicyVersion 当前隐私政策版本。官网 content/site.ts 的 policyVersion
// 必须与此值一致；备案通过、文本定稿后两处一起改为生效日期。
const CurrentPrivacyPolicyVersion = "v2"

var (
	ErrConsentVersionMismatch = errors.New("CONSENT_VERSION_MISMATCH")
	ErrConsentSourceInvalid   = errors.New("CONSENT_SOURCE_INVALID")
	ErrConsentSourceLookup    = errors.New("CONSENT_SOURCE_LOOKUP_FAILED")
	ErrConsentStorageMissing  = errors.New("CONSENT_STORAGE_UNAVAILABLE")
)

// ConsentRepository AuthService 依赖的同意记录仓库（由 *repository.ConsentRepo 实现）。
type ConsentRepository interface {
	FindByUserAndVersion(ctx context.Context, userID uint64, version string) (*domain.UserConsent, error)
	CreateIfAbsent(ctx context.Context, c *domain.UserConsent) error
	ListByUser(ctx context.Context, userID uint64) ([]domain.UserConsent, error)
}

type ConsentStatus struct {
	PolicyVersion string     `json:"policy_version"`
	Consented     bool       `json:"consented"`
	ConsentedAt   *time.Time `json:"consented_at,omitempty"`
}

// ConsentChecker 供 consent 中间件使用；由 AuthService 实现。
type ConsentChecker interface {
	ConsentEnforced() bool
	HasConsented(ctx context.Context, userID uint64) (bool, error)
}

func (s *AuthService) ConsentEnforced() bool { return s.consentEnforce }

// consentRequiredFor 登录响应用的同意状态；storage 未装配时（单测）视为无需同意。
func (s *AuthService) consentRequiredFor(ctx context.Context, userID uint64) (bool, error) {
	if m, ok := sessionFrom(ctx); ok {
		status, err := m.consentStatus(m.pairs.db.WithContext(ctx), userID)
		if err != nil {
			return true, err
		}
		return !status.Consented, nil
	}
	if s.consentRepo == nil {
		return false, nil
	}
	c, err := s.consentRepo.FindByUserAndVersion(ctx, userID, CurrentPrivacyPolicyVersion)
	if err != nil {
		return false, err
	}
	return c == nil, nil
}

func (s *AuthService) HasConsented(ctx context.Context, userID uint64) (bool, error) {
	if _, ok := sessionFrom(ctx); ok {
		required, err := s.consentRequiredFor(ctx, userID)
		return !required && err == nil, err
	}
	if s.consentRepo == nil {
		return true, nil
	}
	c, err := s.consentRepo.FindByUserAndVersion(ctx, userID, CurrentPrivacyPolicyVersion)
	if err != nil {
		return false, err
	}
	return c != nil, nil
}

func (s *AuthService) ConsentStatus(ctx context.Context, userID uint64) (*ConsentStatus, error) {
	if m, ok := sessionFrom(ctx); ok {
		return m.consentStatus(m.pairs.db.WithContext(ctx), userID)
	}
	if s.consentRepo == nil {
		return &ConsentStatus{PolicyVersion: CurrentPrivacyPolicyVersion}, nil
	}
	c, err := s.consentRepo.FindByUserAndVersion(ctx, userID, CurrentPrivacyPolicyVersion)
	if err != nil {
		return nil, err
	}
	if c == nil {
		return &ConsentStatus{PolicyVersion: CurrentPrivacyPolicyVersion}, nil
	}
	t := c.ConsentedAt
	return &ConsentStatus{
		PolicyVersion: c.PolicyVersion,
		Consented:     true,
		ConsentedAt:   &t,
	}, nil
}

// ResolveConsentSource 校验同意来源。角色仍可用时保持原有行为；待绑定账号
// roles=[] 只能凭令牌里的 app_id + client scope 回查启用客户端，不能凭请求头自称。
// 返回 ok=false 且 err=nil 表示终端来源无效；err!=nil 表示基础设施故障，调用方
// 必须映射为可重试 5xx，不能与终端 40031 混用。
func (s *AuthService) ResolveConsentSource(
	ctx context.Context,
	roles []string,
	scope auth.ClientScope,
	terminalFrom string,
) (string, bool, error) {
	declared := strings.ToLower(strings.TrimSpace(terminalFrom))
	if m, ok := sessionFrom(ctx); ok {
		if m.app.Target.AppID != scope.AppID || m.app.KindergartenID != scope.ID || scope.Kind != domain.ClientScopeKindergarten || (declared != "" && declared != m.proof.Role) {
			return "", false, nil
		}
		return m.proof.Role, true, nil
	}
	if declared == "" {
		return consentSourceFromRoles(roles), true, nil
	}
	switch declared {
	case domain.ConsentSourceAdmin, domain.ConsentSourceTeacher, domain.ConsentSourceParent:
	default:
		return "", false, nil
	}
	if slices.Contains(roles, declared) {
		return declared, true, nil
	}
	if len(roles) != 0 || s.clients == nil || scope.AppID == "" || scope.Kind == "" {
		return "", false, nil
	}

	client, err := s.clients.ResolveEnabledByAppID(ctx, scope.AppID)
	if err != nil {
		if errors.Is(err, ErrClientNotFound) || errors.Is(err, ErrClientDisabled) {
			return "", false, nil
		}
		return "", false, fmt.Errorf("%w: %v", ErrConsentSourceLookup, err)
	}
	if client == nil || !client.IsEnabled() {
		return "", false, nil
	}
	if client.AppID != scope.AppID || client.ScopeKind != scope.Kind || client.ScopeID != scope.ID {
		return "", false, nil
	}
	switch client.ScopeKind {
	case domain.ClientScopeShared:
		if client.ScopeID != 0 {
			return "", false, nil
		}
	case domain.ClientScopeKindergarten:
		if client.ScopeID == 0 {
			return "", false, nil
		}
	default:
		return "", false, nil
	}
	if client.Role != domain.ClientRoleParent && client.Role != domain.ClientRoleTeacher {
		return "", false, nil
	}
	if client.Role != declared {
		return "", false, nil
	}
	return declared, true, nil
}

func consentSourceFromRoles(roles []string) string {
	for _, role := range roles {
		switch role {
		case domain.ConsentSourceAdmin, domain.ConsentSourceTeacher, domain.ConsentSourceParent:
			return role
		}
	}
	return ""
}

// RecordConsent 幂等记录同意；版本必须等于当前版本，避免旧页面同意旧政策。
func (s *AuthService) RecordConsent(
	ctx context.Context,
	userID uint64,
	version, source, ip, userAgent string,
) (*ConsentStatus, error) {
	if version != CurrentPrivacyPolicyVersion {
		return nil, ErrConsentVersionMismatch
	}
	if m, ok := sessionFrom(ctx); ok {
		return m.recordConsent(ctx, userID, source)
	}
	switch source {
	case domain.ConsentSourceParent, domain.ConsentSourceTeacher, domain.ConsentSourceAdmin:
	default:
		return nil, ErrConsentSourceInvalid
	}
	if s.consentRepo == nil {
		return nil, ErrConsentStorageMissing
	}
	record := &domain.UserConsent{
		UserID:        userID,
		PolicyVersion: version,
		Source:        source,
		IP:            ip,
		UserAgent:     userAgent,
		ConsentedAt:   time.Now(),
	}
	if err := s.consentRepo.CreateIfAbsent(ctx, record); err != nil {
		return nil, err
	}
	return s.ConsentStatus(ctx, userID)
}
