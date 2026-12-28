package authharness_test

import (
	"context"
	"testing"
	"time"

	"github.com/stretchr/testify/require"
	"gorm.io/driver/mysql"
	"gorm.io/gorm"

	"kindergarten-server/internal/auth"
	"kindergarten-server/internal/domain"
	"kindergarten-server/internal/issuance"
	"kindergarten-server/internal/service"
	"kindergarten-server/internal/testutil/authharness"
)

// Each instance has an independent client, Redis and issuer. The application
// state and MySQL are shared. Only the first instance can redeem this code.
func (g *dmpGarden) bindReplica() *authharness.Harness {
	h := authharness.New(g.t)
	// Use an independent connection pool for the second pair service. A
	// named lock must not be reentered by borrowing the first session.
	db, err := gorm.Open(mysql.Open(h.TestDSN), &gorm.Config{Logger: h.DB.Logger})
	require.NoError(g.t, err)
	pool, err := db.DB()
	require.NoError(g.t, err)
	g.t.Cleanup(func() { require.NoError(g.t, pool.Close()) })
	pool.SetMaxOpenConns(1)
	h.Auth.SetDedicatedPairs(service.NewPairService(db).WithDelivery(g.keys, issuance.Catalog{
		Directory: g.directory, Environment: "staging",
	}))
	return h
}

func TestDedicatedBindPhoneLateRequest(t *testing.T) {
	for _, change := range []string{"none", "code", "scene", "application", "member", "guardian", "identity"} {
		t.Run(change, func(t *testing.T) {
			first := authharness.New(t)
			g := newDMPLab(t, first).open()
			second := g.bindReplica()
			phone, oid := uniquePhone(), uniqueOpenID("late-bind")
			uid := g.roster("parent", phone).ID
			pending := g.pending("parent", oid)
			code := uniqueCode("once")
			first.WeChat.StubAppPhone(g.app("parent"), code, phone)

			// A second ordinary pending request passed the middleware before
			// the first request committed. It has no retry-only marker.
			claims, err := auth.ParseAccess(second.Secret, pending.Token)
			require.NoError(t, err)
			ctx, err := second.Auth.DedicatedRequest(context.Background(), claims)
			require.NoError(t, err)
			in := service.ParentBindPhoneInput{UserID: pending.User.ID, IdentityID: claims.IdentityID, AppID: g.app("parent"), OpenID: oid, WxPhoneCode: code}
			res := first.PostJSONWithToken(t, phoneBindPath, pending.Token, map[string]string{"wx_phone_code": code})
			require.Equal(t, 200, res.Status)
			switch change {
			case "code":
				in.WxPhoneCode = uniqueCode("other")
			case "scene":
				in.KindergartenID = g.kg.ID
			case "application":
				g.act("suspend", "parent", "")
				g.act("resume", "parent", "")
			case "member":
				require.NoError(t, first.DB.Model(&domain.DedicatedContact{}).Where("user_id=?", uid).Update("auth_version", 2).Error)
			case "guardian":
				require.NoError(t, first.DB.Where("user_id=?", uid).Delete(&domain.StudentParent{}).Error)
			case "identity":
				first.HardDelete(t, &domain.UserIdentity{}, "id=?", claims.IdentityID)
				require.NoError(t, first.DB.Create(&domain.UserIdentity{UserID: uid, OpenID: oid, AppID: in.AppID}).Error)
			}
			result, err := second.Auth.BindParentPhone(ctx, in)
			if change == "none" {
				require.NoError(t, err)
				require.Equal(t, uid, result.User.ID)
				require.Equal(t, 200, second.Get(t, "/api/v1/common/user/profile", result.Token).Status)
			} else {
				require.ErrorIs(t, err, service.ErrTokenRevoked)
				require.Nil(t, result)
				require.Zero(t, second.Redis.CountPrefix("refresh:"))
			}
			require.Empty(t, second.WeChat.Calls())
			g.assertAudit(uid, "bind_parent_phone", 1, oid, phone, code)
		})
	}
}

func TestDedicatedBindPhoneOverlappingInstances(t *testing.T) {
	for _, scenario := range []string{"same_request", "different_digest"} {
		t.Run(scenario, func(t *testing.T) {
			first := authharness.New(t)
			g := newDMPLab(t, first).open()
			second := g.bindReplica()
			phone, oid := uniquePhone(), uniqueOpenID("overlap")
			uid := g.roster("parent", phone).ID
			pending := g.pending("parent", oid)
			code := uniqueCode("single-use")
			first.WeChat.StubAppPhone(g.app("parent"), code, phone)
			calls := len(first.WeChat.Calls())
			consumed, release := make(chan struct{}), make(chan struct{})
			first.WeChat.BeforePhoneResponse = func() {
				close(consumed)
				<-release
			}
			original := map[string]string{"wx_phone_code": code}
			retry := map[string]any{"wx_phone_code": code}
			if scenario == "different_digest" {
				retry["kindergarten_id"] = g.kg.ID
			}
			finished := make(chan *authharness.Response, 1)
			go func() {
				finished <- first.PostJSONWithToken(t, phoneBindPath, pending.Token, original)
			}()
			select {
			case <-consumed:
			case <-time.After(10 * time.Second):
				close(release)
				t.Fatal("first phone exchange did not start")
			}

			// Keep the first response in flight until the competing request
			// returns. No transfer has committed yet, so no grant is possible.
			inFlight := second.PostJSONWithToken(t, phoneBindPath, pending.Token, retry)
			close(release)
			require.Equal(t, 200, (<-finished).Status)
			requireBindFailure(t, inFlight, 503, code, phone, oid)
			require.Zero(t, second.Redis.CountPrefix("refresh:"))
			res := second.PostJSONWithToken(t, phoneBindPath, pending.Token, retry)
			if scenario == "different_digest" {
				requireBindFailure(t, res, 401, code, phone, oid)
				require.Zero(t, second.Redis.CountPrefix("refresh:"))
			} else {
				require.Equal(t, 200, res.Status)
				var login service.LoginResult
				res.DecodeData(t, &login)
				require.Equal(t, uid, login.User.ID)
			}
			require.Len(t, first.WeChat.Calls(), calls+1)
			require.Empty(t, second.WeChat.Calls())
			g.assertAudit(uid, "bind_parent_phone", 1, oid, phone, code)
		})
	}
}

func TestDedicatedBindPhoneCancelledExchange(t *testing.T) {
	first := authharness.New(t)
	g := newDMPLab(t, first).open()
	second := g.bindReplica()
	phone, oid := uniquePhone(), uniqueOpenID("cancel")
	uid := g.roster("parent", phone).ID
	p := g.pending("parent", oid)
	claims, err := auth.ParseAccess(first.Secret, p.Token)
	require.NoError(t, err)
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	ctx, err = first.Auth.DedicatedRequest(ctx, claims)
	require.NoError(t, err)
	code := uniqueCode("interrupted")
	first.WeChat.StubAppPhone(g.app("parent"), code, phone)
	first.WeChat.BeforePhoneResponse = cancel

	in := service.ParentBindPhoneInput{UserID: p.User.ID, IdentityID: claims.IdentityID, AppID: g.app("parent"), OpenID: oid, WxPhoneCode: code}
	result, err := first.Auth.BindParentPhone(ctx, in)
	require.ErrorIs(t, err, service.ErrAuthStorageUnavailable)
	require.Nil(t, result)
	g.assertAudit(uid, "bind_parent_phone", 0)

	// The replica must be able to acquire the lock on a different connection
	// and to commit on that same connection with a single-slot pool.
	in.WxPhoneCode = uniqueCode("fresh")
	second.WeChat.StubAppPhone(in.AppID, in.WxPhoneCode, phone)
	retry, stop := context.WithTimeout(context.Background(), 8*time.Second)
	defer stop()
	retry, err = second.Auth.DedicatedRequest(retry, claims)
	require.NoError(t, err)
	result, err = second.Auth.BindParentPhone(retry, in)
	require.NoError(t, err)
	require.Equal(t, uid, result.User.ID)
	g.assertAudit(uid, "bind_parent_phone", 1)
}
