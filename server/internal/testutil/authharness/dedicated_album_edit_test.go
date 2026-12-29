package authharness_test

import (
	"fmt"
	"net/http"
	"testing"

	"github.com/stretchr/testify/require"

	"kindergarten-server/internal/domain"
	"kindergarten-server/internal/middleware"
	"kindergarten-server/internal/service"
)

// The teacher editor sends both the photo and file IDs even for a title-only edit.
func TestDedicatedAlbumEditAfterUploaderRemoval(t *testing.T) {
	lab := newBusinessLab(t)
	h := lab.h
	g, other := lab.bindPair(uniqueOpenID("album-edit"))
	a := g.publishAlbum(t)
	oid := uniqueOpenID("album-colleague")
	uid := seedMember(t, h, g.app("teacher"), oid, memberRole{"teacher", g.kg}).ID
	g.member(uid, "teacher", uniquePhone())
	link := &domain.ClassTeacher{UserID: uid, ClassID: g.child.ClassID, Title: domain.TeacherTitleAssistant, Status: 1}
	require.NoError(t, h.DB.Create(link).Error)
	t.Cleanup(func() {
		h.HardDelete(t, link, "id=?", link.ID)
		require.NoError(t, h.DB.Exec("DELETE FROM dedicated_contact_history WHERE kindergarten_id=?", g.kg.ID).Error)
		require.NoError(t, h.DB.Exec("DELETE FROM dedicated_member_revisions WHERE kindergarten_id=?", g.kg.ID).Error)
	})
	editor := g.login("teacher", oid).Token
	expectBusiness(t, h.PostJSONWithToken(t, "/api/v1/common/consent", editor, map[string]string{"policy_version": service.CurrentPrivacyPolicyVersion}), 200, nil)

	// Unbinding or marking a teacher inactive alone does not remove the role.
	adminRoutes := h.Authenticated.Group("/admin/teachers", middleware.RequirePermission(&contactPermissions{allowed: "teacher:manage"}))
	adminRoutes.GET("/:id/support", h.Handler.AdminGetTeacherSupport)
	adminRoutes.DELETE("/:id/identities/:identity_id", h.Handler.AdminUnbindTeacherIdentity)
	adminRoutes.DELETE("/:id", h.Handler.DeleteTeacher)
	admin := adminSupportToken(t, h, g.kg.ID)
	path := fmt.Sprintf("/api/v1/admin/teachers/%d", g.teacherID)
	var support service.SupportUserView
	expectBusiness(t, h.Get(t, path+"/support", admin), 200, &support)
	require.Equal(t, 1, len(support.Identities))
	unbind := fmt.Sprintf("%s/identities/%d", path, support.Identities[0].ID)
	expectBusiness(t, h.Do(t, http.MethodDelete, unbind, admin, nil), 200, nil)
	expectBusiness(t, h.Do(t, http.MethodDelete, path, admin, nil), 200, nil)

	read := func() service.TeacherAlbumInput {
		t.Helper()
		var detail service.TeacherAlbumInput
		expectBusiness(t, h.Get(t, a.teacherPath(), editor), 200, &detail)
		require.Equal(t, len(a.files), len(detail.Photos))
		for i, photo := range detail.Photos {
			require.Equal(t, a.files[i].ID, photo.FileID)
			require.Equal(t, i != 1, photo.SubjectsConfirmed)
			requireAlbumPhoto(t, service.UploadResult{ID: photo.ID, FileURL: photo.FileURL, ThumbURL: photo.ThumbURL}, a.files[i].FileURL)
		}
		return detail
	}
	edit := read()
	edit.Title = "同班老师更新相册标题"
	edit.Participants = []uint64{g.child.ID}
	for i := range edit.Photos {
		edit.Photos[i].StudentIDs = []uint64{g.child.ID}
	}
	expectBusiness(t, h.PutJSONWithToken(t, a.teacherPath(), editor, edit), 200, nil)

	// A new row, or the same file paired with a different photo, is not a
	// retained reference. Keep one valid row in each rejected batch.
	rejected := edit
	rejected.Title = "这次修改不应生效"
	expectBusiness(t, h.PutJSONWithToken(t, a.teacherPath(), other.teacher.Token, rejected), 404, nil)
	rejected.Photos = []service.TeacherAlbumPhotoInput{edit.Photos[0], edit.Photos[2]}
	for _, id := range []uint64{0, edit.Photos[1].ID} {
		rejected.Photos[0].ID = id
		expectBusiness(t, h.PutJSONWithToken(t, a.teacherPath(), editor, rejected), 422, nil)
	}
	saved := read()
	require.Equal(t, edit.Title, saved.Title)
	for i, photo := range saved.Photos {
		require.Equal(t, edit.Photos[i].ID, photo.ID)
	}
	// The original confirmation decisions still control the family's view.
	var family struct{ Photos []service.UploadResult }
	expectBusiness(t, h.Get(t, a.parentPath(g.child.ID), g.parent.Token), 200, &family)
	require.Equal(t, 2, len(family.Photos))
	for j, i := range []int{0, 2} {
		require.Equal(t, edit.Photos[i].ID, family.Photos[j].ID)
		requireAlbumPhoto(t, family.Photos[j], a.files[i].FileURL)
	}

	// The old relationship alone is insufficient if the file no longer exists.
	require.NoError(t, h.DB.Delete(&domain.File{}, a.files[0].ID).Error)
	edit.Title = "文件已删除"
	expectBusiness(t, h.PutJSONWithToken(t, a.teacherPath(), editor, edit), 422, nil)
}
