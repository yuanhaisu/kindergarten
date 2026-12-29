package authharness_test

import (
	"database/sql"
	"testing"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"

	"kindergarten-server/internal/domain"
	"kindergarten-server/internal/middleware"
	"kindergarten-server/internal/repository"
	"kindergarten-server/internal/service"
)

const studentAvatarPath = "/api/v1/parent/student/profile"

type studentAvatarFamily struct {
	*privateMediaFixture
	peerToken string
	peerOID   string
	link      domain.StudentParent
}

func newStudentAvatarFamily(t *testing.T) *studentAvatarFamily {
	t.Helper()
	f := newPrivateMediaFixture(t)
	h, g := f.h, f.garden
	routes := h.Authenticated.Group("/parent", middleware.RequireDedicatedMiniapp, middleware.RequireConsent(businessConsent{h.Auth}))
	routes.GET("/student/profile", h.Handler.ParentStudentProfile)
	routes.PUT("/student/profile", h.Handler.ParentUpdateStudentProfile)
	oid := uniqueOpenID("peer-student-avatar")
	peer := seedMember(t, h, g.app("parent"), oid, memberRole{"parent", g.kg}).ID
	g.member(peer, "parent", "13800000016")
	link := domain.StudentParent{UserID: peer, StudentID: f.pc.CurrentStudent.ID, Relation: domain.RelationFather}
	require.NoError(t, h.DB.Create(&link).Error)
	t.Cleanup(func() {
		h.HardDelete(t, &link, "id=?", link.ID)
		h.HardDelete(t, &domain.File{}, "user_id=?", peer)
	})
	token := g.login("parent", oid).Token
	for _, tok := range []string{f.parentLogin.Token, token} {
		expectBusiness(t, h.PostJSONWithToken(t, "/api/v1/common/consent", tok, gin.H{"policy_version": service.CurrentPrivacyPolicyVersion}), 200, nil)
	}
	return &studentAvatarFamily{f, token, oid, link}
}

func (f *studentAvatarFamily) read(t *testing.T, token string, sid uint64, key, note string) string {
	t.Helper()
	var profile struct {
		ID         uint64
		Avatar     string
		HealthNote string `json:"health_note"`
	}
	start := time.Now()
	expectBusiness(t, f.h.Get(t, studentAvatarPath+studentQuery(sid), token), 200, &profile)
	require.Equal(t, sid, profile.ID)
	require.Equal(t, note, profile.HealthNote)
	if key == "" {
		require.Empty(t, profile.Avatar)
	} else {
		growthPhotoExpiry(t, profile.Avatar, key, "", start, time.Now())
	}
	return profile.Avatar
}

func TestDedicatedStudentAvatarRetainedByOtherGuardian(t *testing.T) {
	f := newStudentAvatarFamily(t)
	sid := f.link.StudentID
	original := f.upload(t, "parent", "avatar")
	expectBusiness(t, f.h.PutJSONWithToken(t, studentAvatarPath, f.parentLogin.Token,
		gin.H{"student_id": sid, "avatar": original.FileURL}), 200, nil)
	expectBusiness(t, f.h.PutJSONWithToken(t, studentAvatarPath, f.peerToken,
		gin.H{"student_id": sid, "health_note": "初次备注"}), 200, nil)
	signed := f.read(t, f.peerToken, sid, original.FileURL, "初次备注")
	expectBusiness(t, f.h.PutJSONWithToken(t, studentAvatarPath, f.peerToken,
		gin.H{"student_id": sid, "avatar": signed, "health_note": "更新备注"}), 200, nil)
	f.read(t, f.parentLogin.Token, sid, original.FileURL, "更新备注")
}

func (f *studentAvatarFamily) reject(t *testing.T, sid uint64, ref string) {
	t.Helper()
	res := f.h.PutJSONWithToken(t, studentAvatarPath, f.peerToken,
		gin.H{"student_id": sid, "avatar": ref, "health_note": "不得写入"})
	expectBusiness(t, res, 422, nil)
	require.Equal(t, 42200, res.EnvelopeCode(t))
}

func TestDedicatedStudentAvatarRequiresCurrentChildAndGuardian(t *testing.T) {
	f := newStudentAvatarFamily(t)
	h, g, sid := f.h, f.garden, f.link.StudentID
	original := f.upload(t, "parent", "avatar")
	expectBusiness(t, h.PutJSONWithToken(t, studentAvatarPath, f.parentLogin.Token,
		gin.H{"student_id": sid, "avatar": original.FileURL}), 200, nil)
	signed := f.read(t, f.peerToken, sid, original.FileURL, "")

	// The second guardian also has another child in this garden.
	sibling := seedSupportChild(t, h, g.kg, f.link.UserID, "合成同胞")
	f.reject(t, sibling.ID, signed)
	f.read(t, f.peerToken, sibling.ID, "", "")
	f.reject(t, sid, f.upload(t, "parent", "avatar").FileURL)
	f.reject(t, sid, "https://untrusted.invalid/"+original.FileURL)
	f.read(t, f.parentLogin.Token, sid, original.FileURL, "")

	ctx := mediaContext(t, g, "parent", f.peerOID)
	next, err := f.files.Upload(ctx, f.link.UserID, g.kg.ID, mediaFile(t), "avatar")
	require.NoError(t, err)
	expectBusiness(t, h.PutJSONWithToken(t, studentAvatarPath, f.peerToken,
		gin.H{"student_id": sid, "avatar": next.FileURL}), 200, nil)
	f.reject(t, sid, signed)
	f.read(t, f.parentLogin.Token, sid, next.FileURL, "")
	expectBusiness(t, h.PutJSONWithToken(t, studentAvatarPath, f.peerToken,
		gin.H{"student_id": sid, "avatar": ""}), 200, nil)
	f.reject(t, sid, signed)
	f.read(t, f.parentLogin.Token, sid, "", "")

	expectBusiness(t, h.PutJSONWithToken(t, studentAvatarPath, f.parentLogin.Token,
		gin.H{"student_id": sid, "avatar": original.FileURL}), 200, nil)
	require.NoError(t, h.DB.Delete(&f.link).Error)
	res := h.PutJSONWithToken(t, studentAvatarPath, f.peerToken,
		gin.H{"student_id": sid, "avatar": signed, "health_note": "不得写入"})
	expectBusiness(t, res, 403, nil)
	f.read(t, f.parentLogin.Token, sid, original.FileURL, "")
}

func TestDedicatedStudentAvatarRechecksRetainedSource(t *testing.T) {
	f := newStudentAvatarFamily(t)
	sid := f.link.StudentID
	original := f.upload(t, "parent", "avatar")
	expectBusiness(t, f.h.PutJSONWithToken(t, studentAvatarPath, f.parentLogin.Token,
		gin.H{"student_id": sid, "avatar": original.FileURL, "health_note": "原备注"}), 200, nil)
	signed := f.read(t, f.peerToken, sid, original.FileURL, "原备注")
	other := seedKindergartenWithChannel(t, f.h, "合成其他园", domain.AppChannelDedicated)
	for _, tc := range []struct {
		name, field string
		bad, good   any
	}{
		{"foreign_garden", "kindergarten_id", other.ID, f.garden.kg.ID},
		{"wrong_role", "source_role", "teacher", "parent"},
		{"unproven", "source_member_version", nil, 1},
		{"wrong_purpose", "biz_type", "pickup", "avatar"},
		{"not_image", "file_type", "video", "image"},
		{"deleted", "deleted_at", time.Now(), nil},
	} {
		t.Run(tc.name, func(t *testing.T) {
			set := func(value any) {
				result := f.h.DB.Unscoped().Model(&domain.File{}).Where("id=?", original.ID).UpdateColumn(tc.field, value)
				require.NoError(t, result.Error)
				require.EqualValues(t, 1, result.RowsAffected)
			}
			set(tc.bad)
			defer set(tc.good)
			f.reject(t, sid, signed)
		})
	}
	f.read(t, f.parentLogin.Token, sid, original.FileURL, "原备注")
}

func TestDedicatedStudentAvatarChecksLatestCommittedPhoto(t *testing.T) {
	f := newStudentAvatarFamily(t)
	h, sid := f.h, f.link.StudentID
	first, next := f.upload(t, "parent", "avatar"), f.upload(t, "parent", "avatar")
	expectBusiness(t, h.PutJSONWithToken(t, studentAvatarPath, f.parentLogin.Token,
		gin.H{"student_id": sid, "avatar": first.FileURL}), 200, nil)
	signed := f.read(t, f.peerToken, sid, first.FileURL, "")

	// Hold a real repeatable-read snapshot while another HTTP request commits.
	// The second guardian's PUT sees the old profile until it takes a row lock.
	err := h.DB.Transaction(func(tx *gorm.DB) error {
		var snapshot domain.Student
		require.NoError(t, tx.Select("id").First(&snapshot, sid).Error)
		expectBusiness(t, h.PutJSONWithToken(t, studentAvatarPath, f.parentLogin.Token,
			gin.H{"student_id": sid, "avatar": next.FileURL, "health_note": "换图后"}), 200, nil)
		live := *h.ParentPortal
		defer func() { *h.ParentPortal = live }()
		*h.ParentPortal = *service.NewParentPortalService(tx, repository.NewParentRepo(tx), repository.NewUserRoleRepo(tx),
			repository.NewStudentRepo(tx), repository.NewClassRepo(tx), repository.NewPickupRepo(tx), repository.NewCalendarRepo(tx), repository.NewNoticeRepo(tx))
		f.reject(t, sid, signed)
		return nil
	}, &sql.TxOptions{Isolation: sql.LevelRepeatableRead})
	require.NoError(t, err)
	f.read(t, f.parentLogin.Token, sid, next.FileURL, "换图后")
}
