package authharness_test

import (
	"testing"
	"time"

	"github.com/stretchr/testify/require"

	"kindergarten-server/internal/domain"
)

// Exercise the same class projection and signer as the parent miniapp.
func TestDedicatedClassMemberAvatarSource(t *testing.T) {
	lab := newParentClassLab(t)
	f := privateMediaInGarden(t, lab.open())
	read := parentClassReader(t, f)
	uploaded := f.upload(t, "teacher", "avatar")
	expectBusiness(t, f.h.PutJSONWithToken(t, "/api/v1/common/user/avatar", f.teacherLogin.Token, map[string]any{"avatar": uploaded.FileURL}), 200, nil)
	t.Cleanup(func() {
		require.NoError(t, f.h.DB.Exec("DELETE FROM dedicated_user_profiles WHERE user_id=?", f.tc.UserID).Error)
	})
	start := time.Now()
	rows := read()
	require.Len(t, rows, 1)
	require.Equal(t, f.tc.UserID, rows[0].ID)
	growthPhotoExpiry(t, rows[0].Avatar, uploaded.FileURL, "", start, time.Now())
	var source domain.File
	require.NoError(t, f.h.DB.First(&source, uploaded.ID).Error)
	for _, item := range []struct {
		field        string
		old, changed any
	}{
		{"source_identity_id", source.SourceIdentityID, source.SourceIdentityID + 1},
		{"source_contact_id", source.SourceContactID, source.SourceContactID + 1},
		{"source_member_version", source.SourceMemberVersion, source.SourceMemberVersion + 1},
		{"source_role", source.SourceRole, domain.ClientRoleParent},
	} {
		require.NoError(t, f.h.DB.Model(&source).Update(item.field, item.changed).Error)
		got := read()
		require.Len(t, got, 1)
		require.True(t, got[0].Avatar == "", "mismatch on %s", item.field)
		require.NoError(t, f.h.DB.Model(&source).Update(item.field, item.old).Error)
	}
	start = time.Now()
	growthPhotoExpiry(t, read()[0].Avatar, uploaded.FileURL, "", start, time.Now())
}
