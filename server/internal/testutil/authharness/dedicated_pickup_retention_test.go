package authharness_test

import (
	"fmt"
	"testing"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/require"

	"kindergarten-server/internal/domain"
	"kindergarten-server/internal/service"
)

// Both guardians can administer this child's pickup list. Returning the
// current signed photo is different from attaching someone else's upload.
func TestDedicatedPickupGuardianRetainsPhoto(t *testing.T) {
	lab := newBusinessLab(t)
	f := privateMediaInGarden(t, lab.open())
	h, g, sid := f.h, f.garden, f.pc.CurrentStudent.ID
	oid := uniqueOpenID("peer-pickup")
	peer := seedMember(t, h, g.app("parent"), oid, memberRole{"parent", g.kg}).ID
	g.member(peer, "parent", "13800000016")
	link := &domain.StudentParent{UserID: peer, StudentID: sid, Relation: domain.RelationFather}
	require.NoError(t, h.DB.Create(link).Error)
	t.Cleanup(func() {
		for _, m := range []any{&domain.PickupQRCode{}, &domain.PickupDailyDesignation{}, &domain.PickupAuthorization{}} {
			h.HardDelete(t, m, "student_id=?", sid)
		}
		h.HardDelete(t, link, "id=?", link.ID)
		h.HardDelete(t, &domain.File{}, "user_id=?", peer)
	})
	ctx := mediaContext(t, g, "parent", oid)
	_, err := h.Auth.RecordConsent(ctx, peer, service.CurrentPrivacyPolicyVersion, "parent", "", "")
	require.NoError(t, err)
	_, err = h.Auth.RecordConsent(f.parentCtx, f.pc.UserID, service.CurrentPrivacyPolicyVersion, "parent", "", "")
	require.NoError(t, err)
	token := g.login("parent", oid).Token
	original := f.upload(t, "parent", "pickup")
	extra := f.upload(t, "parent", "pickup")
	replacement, err := f.files.Upload(ctx, peer, g.kg.ID, mediaFile(t), "pickup")
	require.NoError(t, err)
	const path = "/api/v1/parent/pickup/authorized-persons"
	qs := studentQuery(sid)
	var created struct{ ID uint64 }
	input := gin.H{"name": "合成接走人", "relation": "mother", "phone": "13800000009", "avatar": original.FileURL, "allow_pickup": true}
	expectBusiness(t, h.PostJSONWithToken(t, path+qs, f.parentLogin.Token, input), 201, &created)
	require.NotZero(t, created.ID)
	// Approve the fixture and install a synthetic active code so revocation
	// is deterministic even outside the daily code issuance window.
	require.NoError(t, h.DB.Model(&domain.PickupAuthorization{}).Where("id=?", created.ID).Update("review_status", domain.PickupReviewApproved).Error)
	expectBusiness(t, h.PostJSONWithToken(t, "/api/v1/parent/pickup/designate"+qs, f.parentLogin.Token, gin.H{"authorization_id": created.ID}), 200, nil)
	qr := &domain.PickupQRCode{StudentID: sid, AuthorizationID: created.ID, Code: uniqueCode("fixture-pickup"), ExpireAt: time.Now().Add(time.Hour), IsActive: true}
	require.NoError(t, h.DB.Create(qr).Error)
	var list struct {
		List []struct {
			ID     uint64
			Avatar string
		}
	}
	start := time.Now()
	expectBusiness(t, h.Get(t, path+qs, token), 200, &list)
	require.Len(t, list.List, 1)
	require.Equal(t, created.ID, list.List[0].ID)
	signed := list.List[0].Avatar
	growthPhotoExpiry(t, signed, original.FileURL, "", start, time.Now())
	update := func(avatar string, status int) {
		t.Helper()
		payload := gin.H{"name": "合成接走人", "relation": "mother", "avatar": avatar, "allow_pickup": false}
		expectBusiness(t, h.PutJSONWithToken(t, fmt.Sprintf("%s/%d%s", path, created.ID, qs), token, payload), status, nil)
	}
	check := func(active bool, review domain.PickupReviewStatus, key string) {
		t.Helper()
		var person domain.PickupAuthorization
		require.NoError(t, h.DB.First(&person, created.ID).Error)
		require.Equal(t, active, person.AllowPickup)
		require.Equal(t, int8(review), person.ReviewStatus)
		require.Equal(t, key, person.Avatar)
		var code domain.PickupQRCode
		require.NoError(t, h.DB.First(&code, qr.ID).Error)
		require.Equal(t, active, code.IsActive)
		var designation int64
		require.NoError(t, h.DB.Unscoped().Model(&domain.PickupDailyDesignation{}).Where("student_id=? AND authorization_id=?", sid, created.ID).Count(&designation).Error)
		require.Equal(t, map[bool]int64{true: 1, false: 0}[active], designation)
	}
	check(true, domain.PickupReviewApproved, original.FileURL)
	update(extra.FileURL, 422)
	update("https://untrusted.invalid/"+original.FileURL, 422)
	// An otherwise valid retained key must still have pickup provenance.
	file := h.DB.Model(&domain.File{}).Where("file_url = ?", original.FileURL)
	require.EqualValues(t, 1, file.Update("biz_type", "avatar").RowsAffected)
	update(signed, 422)
	require.EqualValues(t, 1, file.Update("biz_type", "pickup").RowsAffected)
	check(true, domain.PickupReviewApproved, original.FileURL)
	update(signed, 200)
	check(false, domain.PickupReviewApproved, original.FileURL)
	update(replacement.FileURL, 200)
	check(false, domain.PickupReviewPending, replacement.FileURL)
	update(signed, 422)
	check(false, domain.PickupReviewPending, replacement.FileURL)
}
