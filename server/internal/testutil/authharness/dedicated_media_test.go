package authharness_test

import (
	"bytes"
	"context"
	"io"
	"mime/multipart"
	"testing"

	"github.com/stretchr/testify/require"

	"kindergarten-server/internal/auth"
	"kindergarten-server/internal/domain"
	"kindergarten-server/internal/repository"
	"kindergarten-server/internal/service"
	"kindergarten-server/internal/testutil/authharness"
)

type mediaStore struct {
	puts     int
	afterPut func()
}

func (s *mediaStore) PutObject(_ string, _ io.Reader, _ string) error {
	s.puts++
	if s.afterPut != nil {
		s.afterPut()
	}
	return nil
}

func mediaFile(t *testing.T) *multipart.FileHeader {
	t.Helper()
	var b bytes.Buffer
	w := multipart.NewWriter(&b)
	part, err := w.CreateFormFile("file", "synthetic.jpg")
	require.NoError(t, err)
	_, err = part.Write([]byte("synthetic"))
	require.NoError(t, err)
	require.NoError(t, w.Close())
	form, err := multipart.NewReader(&b, w.Boundary()).ReadForm(4096)
	require.NoError(t, err)
	t.Cleanup(func() { require.NoError(t, form.RemoveAll()) })
	return form.File["file"][0]
}

func mediaContext(t *testing.T, g *dmpGarden, role, oid string) context.Context {
	t.Helper()
	claims, err := auth.ParseAccess(g.h.Secret, g.login(role, oid).Token)
	require.NoError(t, err)
	ctx, err := g.h.Auth.DedicatedRequest(context.Background(), claims)
	require.NoError(t, err)
	return ctx
}

func TestDedicatedMediaUploadProvenance(t *testing.T) {
	h := authharness.New(t)
	lab := newDMPLab(t, h)
	a, b := lab.open(), lab.open()
	oid := uniqueOpenID("media")
	uid := seedMember(t, h, a.app("teacher"), oid, memberRole{"teacher", a.kg}, memberRole{"teacher", b.kg}).ID
	require.NoError(t, h.DB.Create(&domain.UserIdentity{AppID: b.app("teacher"), OpenID: oid, UserID: uid}).Error)
	a.member(uid, "teacher", "13800000019")
	b.member(uid, "teacher", "13800000029")
	t.Cleanup(func() { h.HardDelete(t, &domain.File{}, "user_id=?", uid) })
	store := &mediaStore{}
	svc := service.NewFileService(repository.NewFileRepo(h.DB), store, nil)
	file := mediaFile(t)
	for _, pair := range [][2]*dmpGarden{{a, b}, {b, a}} {
		g, other := pair[0], pair[1]
		ctx := mediaContext(t, g, "teacher", oid)
		for _, args := range []struct {
			uid, kg uint64
			biz     string
		}{
			{uid, other.kg.ID, "avatar"}, {uid + 1, g.kg.ID, "avatar"}, {uid, g.kg.ID, "leave"}, {uid, g.kg.ID, "../avatar"}, {uid, g.kg.ID, "logo"},
		} {
			before := store.puts
			_, err := svc.Upload(ctx, args.uid, args.kg, file, args.biz)
			require.Error(t, err)
			require.Equal(t, before, store.puts)
		}
		result, err := svc.BatchUpload(ctx, uid, g.kg.ID, []*multipart.FileHeader{file, file}, "avatar")
		require.NoError(t, err)
		require.Len(t, result.Files, 2)
		for _, f := range result.Files {
			var stored struct {
				KindergartenID, SourceIdentityID, SourceContactID, SourceMemberVersion uint64
				SourceRole                                                             string
			}
			require.NoError(t, h.DB.Table("files").Where("id=?", f.ID).Take(&stored).Error)
			require.Equal(t, g.kg.ID, stored.KindergartenID)
			require.Equal(t, "teacher", stored.SourceRole)
			require.NotZero(t, stored.SourceIdentityID)
			require.NotZero(t, stored.SourceContactID)
			require.NotZero(t, stored.SourceMemberVersion)
		}
	}
}

func TestDedicatedMediaUploadRejectsLateGrant(t *testing.T) {
	h := authharness.New(t)
	g := newDMPLab(t, h).open()
	oid := uniqueOpenID("media-late")
	uid := seedMember(t, h, g.app("parent"), oid, memberRole{"parent", g.kg}).ID
	g.member(uid, "parent", "13800000018")
	ctx := mediaContext(t, g, "parent", oid)
	t.Cleanup(func() { h.HardDelete(t, &domain.File{}, "user_id=?", uid) })
	store := &mediaStore{afterPut: func() { g.act("suspend", "parent", ""); g.act("resume", "parent", "") }}
	svc := service.NewFileService(repository.NewFileRepo(h.DB), store, nil)
	file := mediaFile(t)
	result, err := svc.Upload(ctx, uid, g.kg.ID, file, "task")
	require.Error(t, err)
	require.Nil(t, result)
	_, err = svc.BatchUpload(ctx, uid, g.kg.ID, []*multipart.FileHeader{file}, "task")
	require.Error(t, err)
	require.Equal(t, 1, store.puts)
	var count int64
	require.NoError(t, h.DB.Model(&domain.File{}).Where("user_id=?", uid).Count(&count).Error)
	require.Zero(t, count)
}
