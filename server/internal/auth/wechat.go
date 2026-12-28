package auth

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"time"

	"github.com/redis/go-redis/v9"
)

type PhoneNumberResp struct {
	ErrCode   int    `json:"errcode"`
	ErrMsg    string `json:"errmsg"`
	PhoneInfo struct {
		PurePhoneNumber string `json:"purePhoneNumber"`
		CountryCode     string `json:"countryCode"`
	} `json:"phone_info"`
}

type Code2SessionResp struct {
	OpenID     string `json:"openid"`
	SessionKey string `json:"session_key"`
	UnionID    string `json:"unionid"`
	ErrCode    int    `json:"errcode"`
	ErrMsg     string `json:"errmsg"`
}

type accessTokenResp struct {
	AccessToken string `json:"access_token"`
	ExpiresIn   int    `json:"expires_in"`
	ErrCode     int    `json:"errcode"`
	ErrMsg      string `json:"errmsg"`
}

type wxacodeReq struct {
	Scene      string `json:"scene"`
	Page       string `json:"page"`
	CheckPath  bool   `json:"check_path"`
	EnvVersion string `json:"env_version"`
}

// WeChatClient 微信小程序开放能力客户端，持有两端各自独立的凭据。
//
// 两端 AppID 必须分开：openid 是「用户×小程序」二元的，共用 AppID 会让同一个人
// 在两端拿到同一个 openid，只命中一条 User，另一端角色丢失、接口全 403。
type WeChatClient struct {
	directory     string
	environment   string
	teacherAppID  string
	teacherSecret string
	parentAppID   string
	parentSecret  string
	// codeEnvVersion 小程序码指向的版本；空值按 release 处理。
	codeEnvVersion string
	rdb            *redis.Client
	client         *http.Client
}

func NewWeChatClient(teacherAppID, teacherSecret, parentAppID, parentSecret, codeEnvVersion string, rdb *redis.Client) *WeChatClient {
	if codeEnvVersion == "" {
		codeEnvVersion = "release"
	}
	return &WeChatClient{
		teacherAppID:   teacherAppID,
		teacherSecret:  teacherSecret,
		parentAppID:    parentAppID,
		parentSecret:   parentSecret,
		codeEnvVersion: codeEnvVersion,
		rdb:            rdb,
		client:         &http.Client{Timeout: 10 * time.Second},
	}
}

// CodeEnvVersion 返回配置的小程序码版本（默认 release）。
func (w *WeChatClient) CodeEnvVersion() string {
	if w == nil || w.codeEnvVersion == "" {
		return "release"
	}
	return w.codeEnvVersion
}

// credentials 按端取凭据。role 只接受 "teacher" / "parent"；
// 未知 role 或该端未配置一律报错，绝不回退到另一端——回退即重现 openid 串号。
func (w *WeChatClient) credentials(role string) (appID, secret string, err error) {
	switch role {
	case "teacher":
		appID, secret = w.teacherAppID, w.teacherSecret
	case "parent":
		appID, secret = w.parentAppID, w.parentSecret
	default:
		return "", "", errors.New("wechat credentials: unknown role")
	}
	if appID == "" || secret == "" {
		return "", "", fmt.Errorf("wechat credentials: role %q not configured (need both app_id and secret)", role)
	}
	return appID, secret, nil
}

// Never wrap errors from the transport, redirect handling or body reader.
// They may include the entire request URL and its credentials.
func (w *WeChatClient) request(ctx context.Context, endpoint string, body []byte, limit int64) ([]byte, error) {
	method := http.MethodGet
	var reader io.Reader
	if body != nil {
		method = http.MethodPost
		reader = bytes.NewReader(body)
	}
	req, err := http.NewRequestWithContext(ctx, method, endpoint, reader)
	if err != nil {
		return nil, errors.New("invalid WeChat request")
	}
	if body != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	client := *w.client
	client.CheckRedirect = func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }
	resp, err := client.Do(req)
	if err != nil {
		if ctx.Err() != nil {
			return nil, ctx.Err()
		}
		return nil, errors.New("WeChat transport unavailable")
	}
	defer func() { _ = resp.Body.Close() }()
	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("WeChat HTTP status %d", resp.StatusCode)
	}
	data, err := io.ReadAll(io.LimitReader(resp.Body, limit+1))
	if err != nil || len(data) == 0 || int64(len(data)) > limit {
		return nil, errors.New("invalid WeChat response body")
	}
	return data, nil
}

func weChatResponseError(operation string, code int) error {
	// Only fixed local messages may accompany an upstream error code.
	if code == 40029 {
		return fmt.Errorf("wechat %s failed: %d %w", operation, code, ErrInvalidLoginCode)
	}
	return fmt.Errorf("wechat %s failed: %d", operation, code)
}

// ErrInvalidLoginCode identifies a rejected user code separately from service outages.
var ErrInvalidLoginCode = errors.New("invalid code")

// Code2Session selects by the trusted credential snapshot. The role also
// identifies the shared client when the request has no dedicated target.
func (w *WeChatClient) Code2Session(ctx context.Context, code, role string) (*Code2SessionResp, error) {
	credential, err := w.resolveCredential(ctx, role)
	if err != nil {
		return nil, err
	}

	q := url.Values{"appid": {credential.AppID}, "secret": {credential.Secret}, "js_code": {code}, "grant_type": {"authorization_code"}}
	endpoint := "https://api.weixin.qq.com/sns/jscode2session?" + q.Encode()

	data, err := w.request(ctx, endpoint, nil, 64<<10)
	if err != nil {
		return nil, err
	}
	var result Code2SessionResp
	if json.Unmarshal(data, &result) != nil {
		return nil, errors.New("invalid WeChat session response")
	}
	if result.ErrCode != 0 {
		return nil, weChatResponseError("code2session", result.ErrCode)
	}
	result.ErrMsg = ""
	if err := w.checkActive(ctx, credential); err != nil {
		return nil, err
	}
	return &result, nil
}

// accessTokenCacheKey 缓存键必须带 appid：两个 AppID 共用一个键会互相污染 token，
// 后续 getPhoneNumber / 二维码全部报微信 40001，症状指向「凭据错」而非「缓存串了」。
func accessTokenCacheKey(appID string) string {
	return "wechat:access_token:" + appID
}

// GetAccessToken 获取微信 access_token，优先用 Redis 缓存。
func (w *WeChatClient) GetAccessToken(ctx context.Context, appID, secret string) (string, error) {
	entry := weChatCredential{WeChatTarget: WeChatTarget{AppID: appID}, Secret: secret}
	if target, ok := ctx.Value(weChatTargetKey{}).(WeChatTarget); ok {
		var err error
		entry, err = w.resolveCredential(ctx, target.Role)
		if err != nil || entry.AppID != appID || entry.Secret != secret {
			return "", ErrDedicatedWeChatUnavailable
		}
	}
	return w.accessToken(ctx, entry, false)
}

func (w *WeChatClient) accessToken(ctx context.Context, entry weChatCredential, force bool) (string, error) {
	cacheKey := accessTokenCacheKey(entry.AppID)
	if entry.Version > 0 {
		// Never expose the registry fingerprint itself to Redis diagnostics.
		partition := sha256.Sum256([]byte("wechat/cache/v1\x00" + entry.Fingerprint))
		cacheKey = fmt.Sprintf("wechat:dedicated:%s:%s:%d:%x", w.environment, entry.AppID, entry.Version, partition)
	}
	if w.rdb != nil && !force {
		cached, cacheErr := w.rdb.Get(ctx, cacheKey).Result()
		if err := w.checkActive(ctx, entry); err != nil {
			return "", err
		}
		if cacheErr == nil && cached != "" {
			return cached, nil
		}
	}
	q := url.Values{"grant_type": {"client_credential"}, "appid": {entry.AppID}, "secret": {entry.Secret}}
	endpoint := "https://api.weixin.qq.com/cgi-bin/token?" + q.Encode()

	data, err := w.request(ctx, endpoint, nil, 64<<10)
	if err != nil {
		return "", err
	}
	var result accessTokenResp
	if json.Unmarshal(data, &result) != nil {
		return "", errors.New("invalid WeChat token response")
	}
	if result.ErrCode != 0 {
		// Only an explicit credential check at the client_credential endpoint
		// can revoke a registration. Never infer that from an expired token,
		// a user login code, a transport error or quota exhaustion.
		if force && entry.Version > 0 {
			switch result.ErrCode {
			case 40001, 40013, 40125:
				return "", ErrDedicatedCredentialRejected
			}
		}
		return "", weChatResponseError("access_token", result.ErrCode)
	}

	if result.AccessToken == "" || result.ExpiresIn <= 0 || result.ExpiresIn > 86400 {
		return "", errors.New("invalid WeChat access token response")
	}
	if err := w.checkActive(ctx, entry); err != nil {
		return "", err
	}
	// TTL 比 expires_in 略短，留缓冲
	ttl := time.Duration(result.ExpiresIn-120) * time.Second
	if ttl <= 0 {
		ttl = time.Duration(result.ExpiresIn) * time.Second
	}
	if w.rdb != nil {
		_ = w.rdb.Set(ctx, cacheKey, result.AccessToken, ttl).Err()
		if err := w.checkActive(ctx, entry); err != nil {
			return "", err
		}
	}

	return result.AccessToken, nil
}

// GetWXACodeUnlimit 生成不限数量的小程序码，返回 PNG 二进制。
// 固定走老师端凭据：调用方是教师邀请码二维码（teacher_service），码必须指向老师端小程序，
// 用家长端凭据会生成家长端小程序码，扫码进错端、重绑主路径断掉。
func (w *WeChatClient) GetWXACodeUnlimit(ctx context.Context, scene, page string) ([]byte, error) {
	// 共享老师端维持原正式码。专属验收包按本环境配置跳转。
	version := "release"
	if _, ok := ctx.Value(weChatTargetKey{}).(WeChatTarget); ok {
		version = w.CodeEnvVersion()
	}
	return w.getWXACodeUnlimit(ctx, "teacher", scene, page, version)
}

// ErrInvalidCodeEnvVersion 小程序码版本配置非法（wechat.code_env_version）。
// 单独成哨兵错误：调用方要能把它和「微信接口失败」区分开，给出可操作的提示。
var ErrInvalidCodeEnvVersion = errors.New("wxacode: invalid env_version")

// GetParentWXACodeUnlimit 生成指向**家长端**的小程序码（任务分享码）。
//
// 必须走家长端凭据：用老师端凭据会生成老师端小程序码，家长扫码进错端，任务触达不到。
// envVersion 取 release / trial / develop；空值回退配置值，非法值显式报错
// （静默回退会把「配置写错」变成「生成了另一个版本的码」）。
func (w *WeChatClient) GetParentWXACodeUnlimit(ctx context.Context, scene, page, envVersion string) ([]byte, error) {
	if envVersion == "" {
		envVersion = w.CodeEnvVersion()
	}
	return w.getWXACodeUnlimit(ctx, "parent", scene, page, envVersion)
}

func (w *WeChatClient) getWXACodeUnlimit(ctx context.Context, role, scene, page, envVersion string) ([]byte, error) {
	switch envVersion {
	case "release", "trial", "develop":
	default:
		return nil, ErrInvalidCodeEnvVersion
	}
	entry, err := w.resolveCredential(ctx, role)
	if err != nil {
		return nil, err
	}
	token, err := w.accessToken(ctx, entry, false)
	if err != nil {
		return nil, fmt.Errorf("wxacode access_token: %w", err)
	}

	endpoint := "https://api.weixin.qq.com/wxa/getwxacodeunlimit?access_token=" + url.QueryEscape(token)

	body := wxacodeReq{
		Scene:      scene,
		Page:       page,
		CheckPath:  false,
		EnvVersion: envVersion,
	}
	b, err := json.Marshal(body)
	if err != nil {
		return nil, err
	}

	data, err := w.request(ctx, endpoint, b, 4<<20)
	if err != nil {
		return nil, err
	}

	// 微信返回 JSON 表示错误，返回二进制表示成功
	if kind := http.DetectContentType(data); kind != "image/png" && kind != "image/jpeg" {
		var errResp struct {
			ErrCode int `json:"errcode"`
		}
		if json.Unmarshal(data, &errResp) == nil && errResp.ErrCode != 0 {
			return nil, weChatResponseError("wxacode", errResp.ErrCode)
		}
		return nil, errors.New("invalid WeChat code image")
	}

	if err := w.checkActive(ctx, entry); err != nil {
		return nil, err
	}
	return data, nil
}

// GetPhoneNumber 通过微信小程序 getPhoneNumber 返回的 code 换取手机号。
// 固定走家长端凭据：getPhoneNumber 组件仅家长端使用（绑定手机号），
// 该 code 由家长端小程序签发，必须用家长端凭据换取。
func (w *WeChatClient) GetPhoneNumber(ctx context.Context, code string) (*PhoneNumberResp, error) {
	entry, err := w.resolveCredential(ctx, "parent")
	if err != nil {
		return nil, err
	}
	token, err := w.accessToken(ctx, entry, false)
	if err != nil {
		return nil, fmt.Errorf("getPhoneNumber access_token: %w", err)
	}

	endpoint := "https://api.weixin.qq.com/wxa/business/getuserphonenumber?access_token=" + url.QueryEscape(token)

	body := map[string]string{"code": code}
	b, err := json.Marshal(body)
	if err != nil {
		return nil, err
	}

	data, err := w.request(ctx, endpoint, b, 64<<10)
	if err != nil {
		return nil, err
	}
	var result PhoneNumberResp
	if json.Unmarshal(data, &result) != nil {
		return nil, errors.New("invalid WeChat phone response")
	}
	if result.ErrCode != 0 {
		return nil, weChatResponseError("getPhoneNumber", result.ErrCode)
	}
	result.ErrMsg = ""
	if err := w.checkActive(ctx, entry); err != nil {
		return nil, err
	}
	return &result, nil
}
