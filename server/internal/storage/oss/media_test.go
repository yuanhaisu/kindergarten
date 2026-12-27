package oss

import (
	"testing"
	"time"

	"github.com/stretchr/testify/require"
)

func TestManagedKeyRequiresExactTrustedHostAndCleanKey(t *testing.T) {
	s := testStorage(t)
	const key = "private/uploads/task/example.jpg"
	signed, err := s.SignRef(key, time.Minute, false)
	require.NoError(t, err)
	for _, ref := range []string{key, signed, "https://test-bucket.oss-cn-hangzhou.aliyuncs.com/private%2Fuploads%2Ftask%2Fexample.jpg?x-oss-signature=stale&x-oss-process=untrusted"} {
		got, ok := s.ManagedKey(ref)
		require.True(t, ok)
		require.Equal(t, key, got)
		require.True(t, ReservedPrivateRef(ref))
	}
	for _, ref := range []string{
		"https://test-bucket.oss-cn-hangzhou.aliyuncs.com.example.com/" + key,
		"https://invalid.oss-cn-hangzhou.aliyuncs.com/" + key,
		"https://guest@test-bucket.oss-cn-hangzhou.aliyuncs.com/" + key,
		"https://test-bucket.oss-cn-hangzhou.aliyuncs.com/private/%2e%2e/public.png",
		"https://test-bucket.oss-cn-hangzhou.aliyuncs.com/private/%252e%252e/public.png",
		"https://test-bucket.oss-cn-hangzhou.aliyuncs.com//" + key,
		"/" + key, "../" + key, key + "#", key + "//other", key + "%2f",
	} {
		_, ok := s.ManagedKey(ref)
		require.False(t, ok, ref)
	}
	require.True(t, TrustedAvatar("https://thirdwx.qlogo.cn/avatar"))
	for _, ref := range []string{"https://qlogo.cn.example.com/a", "http://qlogo.cn/a", "https://a.qlogo.cn:8080/a", "https://user@qlogo.cn/a"} {
		require.False(t, TrustedAvatar(ref))
	}
}
