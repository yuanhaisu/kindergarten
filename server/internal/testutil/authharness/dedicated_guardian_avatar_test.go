package authharness_test

import (
	"fmt"
	"testing"
	"time"

	"github.com/stretchr/testify/require"

	"kindergarten-server/internal/domain"
	"kindergarten-server/internal/middleware"
	"kindergarten-server/internal/service"
)

// The public id on a family contact is the relationship, never the user id.
func TestDedicatedGuardianRelationAvatar(t *testing.T) {
	lab := newBusinessLab(t)
	h := lab.h
	h.Authenticated.GET("/parent/student/profile", middleware.RequireDedicatedMiniapp,
		middleware.RequireConsent(businessConsent{h.Auth}), h.Handler.ParentStudentProfile)
	f := privateMediaInGarden(t, lab.open())
	g := f.garden
	oid := uniqueOpenID("other-family")
	peer := seedMember(t, h, g.app("parent"), oid, memberRole{"parent", g.kg}).ID
	g.member(peer, "parent", "13800000016")
	uid := f.pc.UserID

	// Auto-increment sequences can coincide when run against an empty schema.
	// Each new child gets two new links. At most two choices can collide.
	var target uint64
	var own, other domain.StudentParent
	for i := 0; i < 3; i++ {
		student := seedSupportChild(t, h, g.kg, uid, fmt.Sprintf("contact-%d", i))
		own = domain.StudentParent{}
		require.NoError(t, h.DB.Where("user_id=? AND student_id=?", uid, student.ID).First(&own).Error)
		other = domain.StudentParent{UserID: peer, StudentID: student.ID, Relation: domain.RelationFather}
		require.NoError(t, h.DB.Create(&other).Error)
		if own.ID != uid && other.ID != peer {
			target = student.ID
			break
		}
	}
	require.NotZero(t, target)
	t.Cleanup(func() {
		require.NoError(t, h.DB.Exec("DELETE FROM dedicated_user_profiles WHERE kindergarten_id=?", g.kg.ID).Error)
		h.HardDelete(t, &domain.File{}, "user_id=?", peer)
	})
	_, err := h.Auth.RecordConsent(f.parentCtx, uid, service.CurrentPrivacyPolicyVersion, "parent", "", "")
	require.NoError(t, err)
	a := f.upload(t, "parent", "avatar")
	_, err = h.Auth.UpdateAvatar(f.parentCtx, uid, a.FileURL)
	require.NoError(t, err)
	ctx := mediaContext(t, g, "parent", oid)
	b, err := f.files.Upload(ctx, peer, g.kg.ID, mediaFile(t), "avatar")
	require.NoError(t, err)
	_, err = h.Auth.UpdateAvatar(ctx, peer, b.FileURL)
	require.NoError(t, err)
	read := func() map[uint64]string {
		t.Helper()
		var data struct {
			ID      uint64
			Parents []struct {
				ID     uint64
				Avatar string
			}
		}
		path := "/api/v1/parent/student/profile" + studentQuery(target)
		expectBusiness(t, h.Get(t, path, f.parentLogin.Token), 200, &data)
		require.Equal(t, target, data.ID)
		got := map[uint64]string{}
		for _, p := range data.Parents {
			got[p.ID] = p.Avatar
		}
		return got
	}
	start := time.Now()
	rows := read()
	require.Len(t, rows, 2)
	growthPhotoExpiry(t, rows[own.ID], a.FileURL, "", start, time.Now())
	growthPhotoExpiry(t, rows[other.ID], b.FileURL, "", start, time.Now())

	// The peer still has another enrolled child. Losing this specific link
	// must hide their contact and avatar from the viewer.
	require.NoError(t, h.DB.Delete(&other).Error)
	start = time.Now()
	rows = read()
	require.Len(t, rows, 1)
	require.NotContains(t, rows, other.ID)
	growthPhotoExpiry(t, rows[own.ID], a.FileURL, "", start, time.Now())
}
