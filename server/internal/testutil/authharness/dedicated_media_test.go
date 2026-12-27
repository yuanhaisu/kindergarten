package authharness_test

import (
	"bytes"
	"context"
	"io"
	"mime/multipart"
	"testing"

	"github.com/stretchr/testify/require"

	"kindergarten-server/internal/auth"
	"kindergarten-server/internal/config"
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

type mediaModules struct{}

func (mediaModules) Decide(context.Context, uint64, string, bool) (service.ModuleDecision, error) {
	return service.ModuleDecision{Allowed: true}, nil
}

func teacherMediaClass(t *testing.T, g *dmpGarden, uid uint64) *service.TeacherPortalContext {
	t.Helper()
	cls := domain.Class{KindergartenID: g.kg.ID, Name: "素材班"}
	require.NoError(t, g.h.DB.Create(&cls).Error)
	t.Cleanup(func() { g.h.HardDelete(t, &cls, "id=?", cls.ID) })
	link := domain.ClassTeacher{ClassID: cls.ID, UserID: uid, Title: domain.TeacherTitleHead}
	require.NoError(t, g.h.DB.Create(&link).Error)
	t.Cleanup(func() { g.h.HardDelete(t, &link, "id=?", link.ID) })
	return &service.TeacherPortalContext{UserID: uid, KindergartenID: g.kg.ID, ClassID: cls.ID}
}

func TestDedicatedMediaRejectsForeignAndUnprovenReferences(t *testing.T) {
	h := authharness.New(t)
	lab := newDMPLab(t, h)
	a, b := lab.open(), lab.open()
	oid := uniqueOpenID("teacher-media")
	uid := seedMember(t, h, a.app("teacher"), oid, memberRole{"teacher", a.kg}, memberRole{"teacher", b.kg}).ID
	require.NoError(t, h.DB.Create(&domain.UserIdentity{AppID: b.app("teacher"), OpenID: oid, UserID: uid}).Error)
	a.member(uid, "teacher", "13800000019")
	b.member(uid, "teacher", "13800000029")
	t.Cleanup(func() { h.HardDelete(t, &domain.File{}, "user_id=?", uid) })
	svc := service.NewFileService(repository.NewFileRepo(h.DB), &mediaStore{}, mediaModules{})
	file := mediaFile(t)
	teacher := service.NewTeacherPortalService(h.DB, nil, nil, nil, repository.NewNoticeRepo(h.DB), nil, config.FaceConfig{})
	for _, pair := range [][2]*dmpGarden{{a, b}, {b, a}} {
		g, other := pair[0], pair[1]
		ctx, foreign := mediaContext(t, g, "teacher", oid), mediaContext(t, other, "teacher", oid)
		tc := teacherMediaClass(t, g, uid)
		t.Cleanup(func() {
			h.HardDelete(t, &domain.GrowthMedia{}, "class_id=?", tc.ClassID)
			h.HardDelete(t, &domain.GrowthDailyLog{}, "class_id=?", tc.ClassID)
			h.HardDelete(t, &domain.AlbumPhoto{}, "album_id IN (SELECT id FROM albums WHERE class_id=?)", tc.ClassID)
			h.HardDelete(t, &domain.Album{}, "class_id=?", tc.ClassID)
		})
		local, err := svc.Upload(ctx, uid, g.kg.ID, file, "growth")
		require.NoError(t, err)
		wrong, err := svc.Upload(foreign, uid, other.kg.ID, file, "growth")
		require.NoError(t, err)
		wrongAlbum, err := svc.Upload(foreign, uid, other.kg.ID, file, "album")
		require.NoError(t, err)
		legacy := domain.File{UserID: uid, BizType: "growth", FileURL: local.FileURL + ".old", FileType: "image"}
		require.NoError(t, h.DB.Create(&legacy).Error)
		for _, ref := range []string{wrong.FileURL, legacy.FileURL, wrongAlbum.FileURL, local.FileURL + ".unknown", "https://other.oss-cn-hangzhou.aliyuncs.com/" + local.FileURL + "?Signature=expired"} {
			input := service.TeacherMediaInput{FileURL: ref}
			_, err = teacher.CreateGrowthMedia(ctx, tc, input)
			require.Error(t, err)
			_, err = h.Auth.UpdateAvatar(ctx, uid, ref)
			require.Error(t, err)
		}
		_, err = teacher.CreateGrowthMedia(ctx, tc, service.TeacherMediaInput{FileURL: local.FileURL, ThumbURL: wrong.ThumbURL})
		require.Error(t, err)
		for _, id := range []uint64{wrong.ID, wrongAlbum.ID, legacy.ID} {
			_, err = teacher.CreateGrowthLog(ctx, tc, service.TeacherGrowthInput{Content: "合成", Media: []service.MediaInput{{FileID: id}}})
			require.Error(t, err)
			_, err = teacher.CreateAlbum(ctx, tc, service.TeacherAlbumInput{Title: "合成", AlbumDate: "2026-12-01", Category: "daily", Photos: []service.TeacherAlbumPhotoInput{{FileID: id}}})
			require.Error(t, err)
		}
		var count int64
		for _, model := range []any{&domain.GrowthMedia{}, &domain.GrowthDailyLog{}, &domain.Album{}} {
			require.NoError(t, h.DB.Model(model).Where("class_id=?", tc.ClassID).Count(&count).Error)
			require.Zero(t, count)
		}
		_, err = teacher.CreateGrowthMedia(ctx, tc, service.TeacherMediaInput{FileURL: local.FileURL + "?Signature=expired", ThumbURL: local.ThumbURL})
		require.NoError(t, err)
		var stored domain.GrowthMedia
		require.NoError(t, h.DB.Where("class_id=?", tc.ClassID).First(&stored).Error)
		require.Equal(t, local.FileURL, stored.FileURL)
		require.Equal(t, local.ThumbURL, stored.ThumbURL)
		require.NoError(t, h.DB.Model(&domain.ClassTeacher{}).Where("class_id=?", tc.ClassID).Update("status", 2).Error)
		_, err = teacher.CreateGrowthMedia(ctx, tc, service.TeacherMediaInput{FileURL: local.FileURL})
		require.Error(t, err)
	}
}

func TestDedicatedMediaSignsOnlyCurrentGardenProfile(t *testing.T) {
	h := authharness.New(t)
	lab := newDMPLab(t, h)
	a, b := lab.open(), lab.open()
	oid := uniqueOpenID("profile-media")
	uid := seedMember(t, h, a.app("teacher"), oid, memberRole{"teacher", a.kg}, memberRole{"teacher", b.kg}).ID
	require.NoError(t, h.DB.Create(&domain.UserIdentity{AppID: b.app("teacher"), OpenID: oid, UserID: uid}).Error)
	a.member(uid, "teacher", "13800000019")
	b.member(uid, "teacher", "13800000029")
	t.Cleanup(func() { h.HardDelete(t, &domain.File{}, "user_id=?", uid) })
	svc := service.NewFileService(repository.NewFileRepo(h.DB), &mediaStore{}, mediaModules{})
	file := mediaFile(t)
	for _, pair := range [][2]*dmpGarden{{a, b}, {b, a}} {
		g, other := pair[0], pair[1]
		ctx := mediaContext(t, g, "teacher", oid)
		f, err := svc.Upload(ctx, uid, g.kg.ID, file, "avatar")
		require.NoError(t, err)
		_, err = h.Auth.UpdateAvatar(ctx, uid, f.FileURL)
		require.NoError(t, err)
		first, second := g.login("teacher", oid), other.login("teacher", oid)
		require.NotContains(t, second.User.Avatar, f.FileURL)
		read := func(token string) string {
			res := h.Get(t, "/api/v1/common/user/profile", token)
			require.Equal(t, 200, res.Status, string(res.Body))
			var info service.ProfileInfo
			res.DecodeData(t, &info)
			return info.Avatar
		}
		require.Contains(t, read(first.Token), "Signature=")
		require.Empty(t, read(second.Token))
		set := func(ref string) {
			require.NoError(t, h.DB.Model(&domain.User{}).Where("id=?", uid).Update("avatar", ref).Error)
		}
		for _, ref := range []string{
			"https://test-bucket.oss-cn-hangzhou.aliyuncs.com/" + f.FileURL + "?Signature=stale&Expires=7",
			f.FileURL + "?x-oss-signature=stale&x-oss-credential=old&x-oss-process=arbitrary",
		} {
			set(ref)
			got := read(first.Token)
			require.Contains(t, got, "Signature=")
			require.NotContains(t, got, "stale")
			require.NotContains(t, got, "arbitrary")
			require.Empty(t, read(second.Token))
		}
		for _, ref := range []string{"unknown-key.jpg", "https://other.oss-cn-hangzhou.aliyuncs.com/" + f.FileURL + "?Signature=stale", "https://wx.qlogo.cn.evil.invalid/" + f.FileURL, "https://test-bucket.oss-cn-hangzhou.aliyuncs.com@other.invalid/" + f.FileURL} {
			set(ref)
			require.Empty(t, read(first.Token))
		}
		set("https://wx.qlogo.cn/example")
		require.Equal(t, "https://wx.qlogo.cn/example", read(first.Token))
		set(f.FileURL)
		require.NoError(t, h.DB.Where("id=?", f.ID).Delete(&domain.File{}).Error)
		require.Empty(t, read(first.Token))
	}
}
