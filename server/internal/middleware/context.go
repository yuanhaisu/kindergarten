package middleware

import (
	"strconv"

	"github.com/gin-gonic/gin"

	"kindergarten-server/internal/auth"
)

// GetUserID 从 JWT claims 解析用户 ID（解析失败返回 0）
func GetUserID(c *gin.Context) uint64 {
	claims := GetClaims(c)
	if claims == nil || claims.UserID == "" {
		return 0
	}
	id, err := strconv.ParseUint(claims.UserID, 10, 64)
	if err != nil {
		return 0
	}
	return id
}

// GetKindergartenID 当前登录用户所属园所 ID（claims 未携带时为 0）
func GetKindergartenID(c *gin.Context) uint64 {
	claims := GetClaims(c)
	if claims == nil {
		return 0
	}
	return claims.KindergartenID
}

// GetRoles JWT 中的角色名列表
func GetRoles(c *gin.Context) []string {
	claims := GetClaims(c)
	if claims == nil {
		return nil
	}
	return claims.Roles
}

// GetClientScope 返回令牌绑定的已认证小程序客户端作用域。
// 管理端/平台/旧凭证没有 app_id，必须返回 false，不能让调用方退回角色猜测。
func GetClientScope(c *gin.Context) (auth.ClientScope, bool) {
	claims := GetClaims(c)
	if claims == nil || claims.AppID == "" || claims.ClientScopeKind == "" {
		return auth.ClientScope{}, false
	}
	return auth.ClientScope{
		AppID:      claims.AppID,
		Kind:       claims.ClientScopeKind,
		ID:         claims.ClientScopeID,
		OpenID:     claims.OpenID,
		IdentityID: claims.IdentityID,
	}, true
}
