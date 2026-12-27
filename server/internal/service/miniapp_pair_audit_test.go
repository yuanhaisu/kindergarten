package service

import (
	"context"
	"encoding/json"
	"strings"
	"testing"

	"github.com/stretchr/testify/require"

	"kindergarten-server/internal/domain"
)

func TestPairPublicTextBoundaries(t *testing.T) {
	for _, name := range []string{
		"InternationalKindergarten", "Secret Garden", "世纪幼儿园（第 2 园）", "小树苗·教师端", "小树苗—家长端",
	} {
		require.True(t, validPairName(name))
	}
	for _, name := range []string{
		"\u200b", "App-ID：wx0123456789abcdef", "小程序 登录码=fixture", "js_code=fixture", "token fixture",
		"app Secret fixture", "openid:fixture", "App 密钥：fixture", strings.Repeat("z", 32),
		"www.example.invalid/private", "wechat://fixture", "weixin.qq.com/path", "138-0000-0000", "138 (0000) 0000",
	} {
		require.False(t, validPairName(name))
		require.False(t, validPairReason(name))
	}
}

func TestPairAuditUsesOnlyControlledCategories(t *testing.T) {
	for _, tc := range []struct{ action, heading, category string }{
		{"register", "新园登记", "新园接入"},
		{"register", "历史补录", "复核补录"},
		{"verify/teacher", "例行轮换", "凭据轮换"},
		{"release/parent", "新版本上线", "版本升级"},
		{"suspend/parent", "风险处置", "安全整改"},
		{"rollback/teacher", "故障应急", "故障处置"},
		{"register", "历史补录有误", "初次登记两端"},
		{"other", "新园登记", ""},
		{"verify/other", "例行轮换", ""},
	} {
		require.Equal(t, tc.category, pairAuditReason(tc.action, tc.heading+"：内部说明"))
	}
}

func TestPairAuditNeverPersistsFreeTextForLifecycleActions(t *testing.T) {
	db := openPlatformTestDB(t)
	ctx := WithPairAuditIP(context.Background(), "192.0.2.2")
	tx := db.WithContext(ctx).Begin()
	require.NoError(t, tx.Error)
	t.Cleanup(func() { require.NoError(t, tx.Rollback().Error) })
	const raw = "操作员的内部备注"
	for _, action := range []string{"register", "verify/teacher", "release/parent", "open", "close", "suspend/parent", "resume/teacher", "rollback/teacher"} {
		require.NoError(t, auditPair(tx, 1, "fixture", action, raw, "success", 1))
		var row domain.PlatformOperationLog
		require.NoError(t, tx.Where("operator=? AND module=? AND action=?", "fixture", "miniapps", action).Last(&row).Error)
		require.False(t, strings.Contains(row.Detail, raw))
		require.Equal(t, "192.0.2.2", row.IP)
		var detail struct{ Reason string }
		require.NoError(t, json.Unmarshal([]byte(row.Detail), &detail))
		require.NotEmpty(t, detail.Reason)
	}
	require.ErrorIs(t, auditPair(tx, 1, "fixture", "verify/"+raw, raw, "failed", 1), ErrPairInvalid)
}
