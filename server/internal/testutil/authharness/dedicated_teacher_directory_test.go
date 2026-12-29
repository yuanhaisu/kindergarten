package authharness_test

import (
	"fmt"
	"strings"
	"testing"
	"time"

	"github.com/stretchr/testify/require"

	"kindergarten-server/internal/domain"
)

func TestDedicatedTeacherMemberDisplays(t *testing.T) {
	lab := newBusinessLab(t)
	h := lab.h
	g, other := lab.bindPair(uniqueOpenID("directory"))
	kg, class := g.kg.ID, g.child.ClassID
	t.Cleanup(func() {
		require.NoError(t, h.DB.Exec("DELETE FROM dedicated_user_profiles WHERE kindergarten_id in ?", []uint64{kg, other.kg.ID}).Error)
	})
	const base = "https://wx.qlogo.cn/"
	set := func(id uint64, token, name string) {
		t.Helper()
		require.NoError(t, h.DB.Model(&domain.User{}).Where("id=?", id).Updates(map[string]any{"nickname": "SharedAlias", "avatar": base + "outside"}).Error)
		expectBusiness(t, h.PutJSONWithToken(t, "/api/v1/common/user/profile", token, map[string]string{"nickname": name}), 200, nil)
		expectBusiness(t, h.PutJSONWithToken(t, "/api/v1/common/user/avatar", token, map[string]string{"avatar": base + name}), 200, nil)
	}
	set(g.teacherID, g.teacher.Token, "LocalStaff")
	set(g.parentID, g.parent.Token, "LocalFamily")
	set(other.parentID, other.parent.Token, "AnotherFamily")
	now := time.Now()
	n := &domain.Notice{KindergartenID: kg, ClassID: class, CreatorID: g.teacherID, Category: domain.NoticeCategoryOther, Title: "合成通知", Content: "本班", PublishedAt: &now, Status: domain.NoticeStatusPublished}
	require.NoError(t, h.DB.Create(n).Error)
	t.Cleanup(func() { h.HardDelete(t, n, "id=?", n.ID) })
	target := &domain.NoticeTarget{NoticeID: n.ID, KindergartenID: kg, ClassID: class}
	require.NoError(t, h.DB.Create(target).Error)
	t.Cleanup(func() { h.HardDelete(t, target, "id=?", target.ID) })
	leave := &domain.LeaveRequest{KindergartenID: kg, ClassID: class, StudentID: g.child.ID, ApplicantID: g.parentID, StartDate: now, EndDate: now, LeaveType: "sick", Reason: "合成请假", EmergencyContact: "{}", Days: 1, Status: domain.LeaveStatusPending}
	require.NoError(t, h.DB.Create(leave).Error)
	t.Cleanup(func() { h.HardDelete(t, leave, "id=?", leave.ID) })
	log := &domain.GrowthDailyLog{KindergartenID: kg, ClassID: class, CreatorID: g.teacherID, Date: now, Content: "合成动态", TargetType: 1, PerformanceTags: "[]"}
	require.NoError(t, h.DB.Create(log).Error)
	t.Cleanup(func() { h.HardDelete(t, log, "id=?", log.ID) })
	for _, u := range []uint64{g.parentID, g.teacherID} {
		row := &domain.GrowthComment{LogID: log.ID, UserID: u, Content: "合成评论"}
		require.NoError(t, h.DB.Create(row).Error)
	}
	t.Cleanup(func() { h.HardDelete(t, &domain.GrowthComment{}, "log_id=?", log.ID) })
	notice := fmt.Sprintf("/notices/%d", n.ID)
	growth := fmt.Sprintf("/growth/logs/%d", log.ID)
	roster := notice + "/read-status?status=unread"
	read := func(t *testing.T, route string) string {
		t.Helper()
		res := h.Get(t, "/api/v1/teacher"+route, g.teacher.Token)
		expectBusiness(t, res, 200, nil)
		return string(res.Body)
	}
	for _, tc := range []struct {
		name, path string
		markers    []string
	}{
		{"class", "/class/students", []string{"LocalFamily"}},
		{"student", fmt.Sprintf("/class/students/%d", g.child.ID), []string{"LocalFamily"}},
		{"todo", "/home/todos", []string{"LocalFamily"}},
		{"leaves", "/leaves", []string{"LocalFamily"}},
		{"detail", fmt.Sprintf("/leaves/%d", leave.ID), []string{"LocalFamily"}},
		{"messages", "/messages", []string{"LocalFamily"}},
		{"creator", notice, []string{"LocalStaff", base + "LocalStaff"}},
		{"roster", roster, []string{"LocalFamily", base + "LocalFamily"}},
		{"growth", growth, []string{"LocalStaff", base + "LocalStaff"}},
		{"comments", growth + "/comments", []string{base + "LocalFamily", base + "LocalStaff"}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			data := read(t, tc.path)
			for _, mark := range []string{"SharedAlias", base + "outside", "AnotherFamily"} {
				require.False(t, strings.Contains(data, mark), "non-local profile")
			}
			for _, mark := range tc.markers {
				require.True(t, strings.Contains(data, mark), "missing local profile")
			}
		})
	}
	t.Run("search", func(t *testing.T) {
		for _, q := range []struct {
			name string
			want int
		}{{"SharedAlias", 0}, {"LocalFamily", 1}, {"AnotherFamily", 0}} {
			var page struct {
				Total int
				List  []any
			}
			expectBusiness(t, h.Get(t, "/api/v1/teacher"+roster+"&q="+q.name, g.teacher.Token), 200, &page)
			require.Equal(t, q.want, page.Total)
			require.Len(t, page.List, q.want)
		}
	})
	t.Run("new-assignment", func(t *testing.T) {
		require.NoError(t, h.DB.Exec("UPDATE dedicated_contacts SET auth_version=auth_version+1 WHERE kindergarten_id=? AND user_id=?", kg, g.parentID).Error)
		for _, path := range []string{roster, "/class/students", growth + "/comments", "/leaves"} {
			data := read(t, path)
			require.False(t, strings.Contains(data, "LocalFamily") || strings.Contains(data, "SharedAlias") || strings.Contains(data, base+"outside"))
		}
	})
}
