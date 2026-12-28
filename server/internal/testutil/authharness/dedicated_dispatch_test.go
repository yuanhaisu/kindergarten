package authharness_test

import (
	"context"
	"fmt"
	"testing"
	"time"

	"github.com/stretchr/testify/require"
	"kindergarten-server/internal/auth"
	"kindergarten-server/internal/domain"
	"kindergarten-server/internal/repository"
	"kindergarten-server/internal/service"
	"kindergarten-server/internal/testutil/authharness"
)

func TestDedicatedPublicTargetOnlyReturnsActivePeer(t *testing.T) {
	h := authharness.New(t)
	lab := newDMPLab(t, h)
	a, b := lab.open(), lab.open()
	const path = "/api/v1/public/miniapps/parent-target?app_id=%s&release_version=%s&kindergarten_id=%d"
	query := fmt.Sprintf(path, a.app("teacher"), "1", a.kg.ID)
	resp := h.Get(t, query, "")
	require.Equal(t, 200, resp.Status)
	var data map[string]any
	resp.DecodeData(t, &data)
	require.Equal(t, map[string]any{"parent_app_id": a.app("parent")}, data)
	for _, bad := range []string{query + "&app_id=" + a.app("teacher"), query + "&student_id=8", query + "&role=teacher", query + "&task_id=3", query + "&invalid=%GG", fmt.Sprintf(path, a.app("parent"), "1", a.kg.ID), fmt.Sprintf(path, a.app("teacher"), "1", b.kg.ID), fmt.Sprintf(path, a.app("teacher"), "old", a.kg.ID)} {
		res := h.Get(t, bad, "")
		require.Contains(t, []int{403, 422}, res.Status)
		require.NotContains(t, string(res.Body), a.app("parent"))
	}
	b.act("suspend", "teacher", "")
	require.Equal(t, 200, h.Get(t, query, "").Status)
	a.act("suspend", "parent", "")
	require.Equal(t, 403, h.Get(t, query, "").Status)
	require.Empty(t, h.WeChat.Calls())
}

func dispatchTeacher(g *dmpGarden) *service.TeacherService {
	db := g.h.DB
	return service.NewTeacherService(db, repository.NewTeacherRepo(db), repository.NewClassRepo(db), repository.NewUserRepo(db), repository.NewUserRoleRepo(db), repository.NewKindergartenRepo(db), repository.NewOperationLogRepo(db), repository.NewTeacherInvitationRepo(db), g.h.WeChat, g.pairs)
}

func TestDedicatedInviteAndEntryUseDifferentClients(t *testing.T) {
	h := authharness.New(t)
	g := newDMPLab(t, h).open()
	h.WeChat.StubAnyWXACode([]byte("test-png"))
	h.WeChat.SetCodeEnvVersion("trial")
	u := g.roster("teacher", "13800000055")
	cls := domain.Class{KindergartenID: g.kg.ID, Name: "测试班"}
	require.NoError(t, h.DB.Create(&cls).Error)
	t.Cleanup(func() { h.HardDelete(t, &cls, "id=?", cls.ID) })
	link := domain.ClassTeacher{ClassID: cls.ID, UserID: u.ID, Title: "teacher"}
	require.NoError(t, h.DB.Create(&link).Error)
	t.Cleanup(func() { h.HardDelete(t, &link, "id=?", link.ID) })
	t.Cleanup(func() { h.HardDelete(t, &domain.TeacherInvitation{}, "user_id=?", u.ID) })
	teacher := dispatchTeacher(g)
	ctx := context.Background()
	png, err := teacher.GenerateInviteQRCode(ctx, g.kg.ID, u.ID)
	require.NoError(t, err)
	require.Equal(t, []byte("test-png"), png)
	inv, err := teacher.GetTeacherInvitation(ctx, g.kg.ID, u.ID)
	require.NoError(t, err)
	require.NotNil(t, inv)
	require.Len(t, h.WeChat.Calls(), 1)
	call := h.WeChat.Calls()[0]
	require.Equal(t, g.app("teacher"), call.AppID)
	require.Equal(t, "invite_code="+inv.Token, call.Code)
	require.Equal(t, "trial", call.EnvVersion)
	require.LessOrEqual(t, len(call.Code), 32)
	parents := service.NewParentEntryQRService(service.NewKindergartenEntryService(repository.NewKindergartenRepo(h.DB)), service.NewClientService(repository.NewClientRepo(h.DB)), h.WeChat, g.pairs)
	_, err = parents.GenerateParentEntryQRCode(ctx, g.kg.ID, "release")
	require.Error(t, err)
	require.Len(t, h.WeChat.Calls(), 1)
	entry, err := parents.GenerateParentEntryQRCode(ctx, g.kg.ID, "")
	require.NoError(t, err)
	require.NotEmpty(t, entry.Scene)
	require.Equal(t, g.app("parent"), h.WeChat.Calls()[1].AppID)
	g.act("suspend", "teacher", "")
	_, err = teacher.GenerateInviteQRCode(ctx, g.kg.ID, u.ID)
	require.Error(t, err)
	require.Len(t, h.WeChat.Calls(), 2)
	g.act("resume", "teacher", "")
	inv2, err := teacher.GetTeacherInvitation(ctx, g.kg.ID, u.ID)
	require.NoError(t, err)
	require.Nil(t, inv2, "old invitation must expire on suspension")
	h.WeChat.BeforeCodeResponse = func() { g.act("suspend", "teacher", "") }
	png, err = teacher.GenerateInviteQRCode(ctx, g.kg.ID, u.ID)
	require.Error(t, err)
	require.Nil(t, png, "do not return a late QR")
	h.WeChat.BeforeCodeResponse = nil
	g.act("resume", "teacher", "")
	h.WeChat.BeforeCodeResponse = func() { g.act("suspend", "parent", "") }
	stale, err := parents.GenerateParentEntryQRCode(ctx, g.kg.ID, "")
	require.Error(t, err)
	require.Nil(t, stale)
	h.WeChat.BeforeCodeResponse = nil
	g.act("resume", "parent", "")
	_, err = teacher.RegenerateTeacherInvitation(ctx, g.kg.ID, 1, u.ID)
	require.NoError(t, err)
	platform := service.NewPlatformService(h.DB, nil, repository.NewKindergartenRepo(h.DB), nil, nil, nil, nil, nil, nil, nil, nil, repository.NewPlatformLogRepo(h.DB), nil, nil, nil, nil, nil, nil, nil, 0, 0)
	for _, status := range []string{domain.KindergartenStatusSuspended, domain.KindergartenStatusActive} {
		require.NoError(t, platform.SetKindergartenStatus(ctx, g.kg.ID, status, "lab", ""))
	}
	restored, err := teacher.GetTeacherInvitation(ctx, g.kg.ID, u.ID)
	require.NoError(t, err)
	require.Nil(t, restored, "reactivating the whole garden must not revive teacher invitations")
}

func TestDedicatedTaskShareRequiresCurrentTeacherAndPeer(t *testing.T) {
	h := authharness.New(t)
	g := newDMPLab(t, h).open()
	h.WeChat.StubAnyWXACode([]byte("test-png"))
	h.WeChat.SetCodeEnvVersion("trial")
	oid := uniqueOpenID("share")
	teacher := seedMember(t, h, g.app("teacher"), oid, memberRole{"teacher", g.kg})
	g.member(teacher.ID, "teacher", "13800000057")
	cls := domain.Class{KindergartenID: g.kg.ID, Name: "测试班"}
	require.NoError(t, h.DB.Create(&cls).Error)
	t.Cleanup(func() { h.HardDelete(t, &cls, "id=?", cls.ID) })
	rel := domain.ClassTeacher{UserID: teacher.ID, ClassID: cls.ID, Title: "teacher"}
	require.NoError(t, h.DB.Create(&rel).Error)
	t.Cleanup(func() { h.HardDelete(t, &rel, "id=?", rel.ID) })
	task := domain.ParentTask{KindergartenID: g.kg.ID, ClassID: cls.ID, CreatorID: teacher.ID, Title: "private title", Frequency: "once", StartDate: time.Now(), EndDate: time.Now().Add(time.Hour)}
	require.NoError(t, h.DB.Create(&task).Error)
	t.Cleanup(func() { h.HardDelete(t, &task, "id=?", task.ID) })
	login := g.login("teacher", oid)
	claims, err := auth.ParseAccess(h.Secret, login.Token)
	require.NoError(t, err)
	ctx, err := h.Auth.DedicatedRequest(context.Background(), claims)
	require.NoError(t, err)
	teachers := dispatchTeacher(g)
	_, err = teachers.GenerateTaskShareCard(context.Background(), g.kg.ID, cls.ID, task.ID)
	require.Error(t, err)
	_, err = teachers.GenerateTaskShareCard(ctx, g.kg.ID, cls.ID+1, task.ID)
	require.Error(t, err)
	data, err := teachers.GenerateTaskShareCard(ctx, g.kg.ID, cls.ID, task.ID)
	require.NoError(t, err)
	require.Equal(t, g.app("parent"), data["parent_app_id"])
	require.Equal(t, "pages/tasks/detail", data["page"])
	require.Equal(t, fmt.Sprintf("t=%d", task.ID), data["scene"])
	require.Len(t, data, 6)
	require.NotContains(t, fmt.Sprint(data), task.Title)
	calls := h.WeChat.Calls()
	require.Len(t, calls, 2)
	require.Equal(t, g.app("parent"), calls[1].AppID)
	require.NoError(t, h.DB.Model(&rel).Update("status", 0).Error)
	_, err = teachers.GenerateTaskShareCard(ctx, g.kg.ID, cls.ID, task.ID)
	require.Error(t, err)
	require.NoError(t, h.DB.Model(&rel).Update("status", 1).Error)
	h.WeChat.BeforeCodeResponse = func() { g.act("suspend", "parent", "") }
	late, err := teachers.GenerateTaskShareCard(ctx, g.kg.ID, cls.ID, task.ID)
	require.Error(t, err)
	require.Nil(t, late)
	h.WeChat.BeforeCodeResponse = nil
	_, err = teachers.GenerateTaskShareCard(ctx, g.kg.ID, cls.ID, task.ID)
	require.Error(t, err)
	require.Len(t, h.WeChat.Calls(), 3)
}
