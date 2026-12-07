package middleware

import (
	"net/http/httptest"
	"testing"

	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/require"

	"kindergarten-server/internal/auth"
)

func TestGetClientScope(t *testing.T) {
	tests := []struct {
		name   string
		claims *auth.AccessClaims
		want   auth.ClientScope
		ok     bool
	}{
		{name: "missing claims"},
		{name: "admin web has no app id", claims: &auth.AccessClaims{ClientScopeKind: auth.ClientScopeAdminWeb}},
		{name: "missing scope kind", claims: &auth.AccessClaims{AppID: "wx_parent_test"}},
		{
			name: "authenticated parent client",
			claims: &auth.AccessClaims{
				AppID: "wx_parent_test", ClientScopeKind: "shared", ClientScopeID: 0, OpenID: "openid",
			},
			want: auth.ClientScope{AppID: "wx_parent_test", Kind: "shared", OpenID: "openid"},
			ok:   true,
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			c, _ := gin.CreateTestContext(httptest.NewRecorder())
			if tt.claims != nil {
				c.Set(CtxClaimsKey, tt.claims)
			}

			got, ok := GetClientScope(c)
			require.Equal(t, tt.ok, ok)
			require.Equal(t, tt.want, got)
		})
	}
}
