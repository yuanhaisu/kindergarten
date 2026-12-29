package authharness_test

import (
	"fmt"
	"testing"
	"time"

	"github.com/stretchr/testify/require"

	"kindergarten-server/internal/domain"
	"kindergarten-server/internal/service"
)

// The same guardian submits for two children on one page. Unlinking one
// child must not reuse the name still valid for the other child.
func TestDedicatedTaskRevisionActors(t *testing.T) {
	lab := newBusinessLab(t)
	g, other := lab.bindPair(uniqueOpenID("history"))
	h, kg := lab.h, g.kg.ID
	sibling := seedSupportChild(t, h, g.kg, g.parentID, "同班手足")
	require.EqualValues(t, 1, h.DB.Model(sibling).Update("class_id", g.child.ClassID).RowsAffected)
	t.Cleanup(func() {
		require.NoError(t, h.DB.Exec("DELETE FROM dedicated_user_profiles WHERE kindergarten_id IN ?", []uint64{kg, other.kg.ID}).Error)
	})
	require.NoError(t, h.DB.Model(&domain.User{}).Where("id=?", g.parentID).Update("nickname", "GlobalActor").Error)
	for garden, name := range map[*businessGarden]string{g: "LocalActor", other: "OtherActor"} {
		expectBusiness(t, h.PutJSONWithToken(t, "/api/v1/common/user/profile", garden.parent.Token, map[string]string{"nickname": name}), 200, nil)
	}
	var task struct{ ID uint64 }
	in := service.TeacherTaskInput{Title: "同班任务", LearningLink: "合成记录"}
	expectBusiness(t, h.PostJSONWithToken(t, "/api/v1/teacher/tasks", g.teacher.Token, in), 201, &task)
	require.NotZero(t, task.ID)
	t.Cleanup(func() {
		require.NoError(t, h.DB.Delete(&domain.ParentTask{}, task.ID).Error)
		h.HardDelete(t, &domain.Message{}, "kindergarten_id=? AND reference_id=? AND type=?", kg, task.ID, domain.MessageTypeTask)
		for _, m := range []any{&domain.TaskCheckInRevision{}, &domain.TaskCheckIn{}, &domain.TaskCheckInState{}, &domain.TaskReadMark{}} {
			h.HardDelete(t, m, "task_id=?", task.ID)
		}
		h.HardDelete(t, &domain.ParentTask{}, "id=?", task.ID)
	})
	staff := fmt.Sprintf("/api/v1/teacher/tasks/%d/checkins", task.ID)
	checkins := map[uint64]uint64{}
	for _, sid := range []uint64{g.child.ID, sibling.ID} {
		var row struct{ ID uint64 }
		qs := studentQuery(sid)
		path := fmt.Sprintf("/api/v1/parent/tasks/%d/checkin", task.ID)
		expectBusiness(t, h.PostJSONWithToken(t, path+qs, g.parent.Token, map[string]string{"content": "本园记录"}), 201, &row)
		require.NotZero(t, row.ID)
		checkins[sid] = row.ID
		endpoint := fmt.Sprintf("/api/v1/parent/tasks/checkins/%d", row.ID)
		expectBusiness(t, h.Do(t, "DELETE", endpoint+qs+"&version=1", g.parent.Token, nil), 200, nil)
	}
	check := func(stage, first, second string) {
		want := map[uint64][]string{g.child.ID: {first, first}, sibling.ID: {second, second}}
		t.Run(stage+"/summary", func(t *testing.T) {
			var page struct {
				List []struct {
					StudentID uint64                           `json:"student_id"`
					History   []service.TaskCheckInHistoryItem `json:"history_summary"`
				}
			}
			expectBusiness(t, h.Get(t, staff, g.teacher.Token), 200, &page)
			require.Len(t, page.List, 2)
			got := map[uint64][]string{}
			for _, row := range page.List {
				require.Len(t, row.History, 2)
				for _, event := range row.History {
					got[row.StudentID] = append(got[row.StudentID], event.ActorDisplayName)
				}
			}
			require.Equal(t, want, got)
		})
		t.Run(stage+"/history", func(t *testing.T) {
			got := map[uint64][]string{}
			for sid, id := range checkins {
				var page service.TaskCheckInHistoryPage
				path := fmt.Sprintf("%s/%d/history", staff, id)
				expectBusiness(t, h.Get(t, path, g.teacher.Token), 200, &page)
				require.Len(t, page.Items, 2)
				for _, event := range page.Items {
					got[sid] = append(got[sid], event.ActorDisplayName)
				}
			}
			require.Equal(t, want, got)
		})
	}
	check("current", "LocalActor", "LocalActor")
	require.EqualValues(t, 1, h.DB.Where("user_id=? AND student_id=?", g.parentID, g.child.ID).Delete(&domain.StudentParent{}).RowsAffected)
	check("one-unlinked", "家长", "LocalActor")
	require.EqualValues(t, 1, h.DB.Exec("UPDATE dedicated_contacts SET auth_version=auth_version+1 WHERE kindergarten_id=? AND user_id=?", kg, g.parentID).RowsAffected)
	check("assignment-changed", "家长", "家长")
	require.EqualValues(t, 1, h.DB.Exec("DELETE FROM dedicated_user_profiles WHERE kindergarten_id=? AND user_id=?", kg, g.parentID).RowsAffected)
	check("profile-missing", "家长", "家长")
}

// A valid teacher session does not authorize a partial reminder. A refusal
// must leave both the inbox and the rolling 24-hour claim untouched.
func TestDedicatedReminderTargetRefusal(t *testing.T) {
	lab := newBusinessLab(t)
	g, _ := lab.bindPair(uniqueOpenID("remind"))
	h, kg := lab.h, g.kg.ID
	now := time.Now()
	n := &domain.Notice{KindergartenID: kg, ClassID: g.child.ClassID, CreatorID: g.teacherID, Category: domain.NoticeCategoryOther, Title: "合成通知", Content: "本班", PublishedAt: &now, Status: domain.NoticeStatusPublished}
	require.NoError(t, h.DB.Create(n).Error)
	t.Cleanup(func() {
		h.HardDelete(t, &domain.NoticeReminder{}, "notice_id=?", n.ID)
		h.HardDelete(t, &domain.NoticeTarget{}, "notice_id=?", n.ID)
		h.HardDelete(t, n, "id=?", n.ID)
	})
	require.NoError(t, h.DB.Create(&domain.NoticeTarget{NoticeID: n.ID, KindergartenID: kg, ClassID: g.child.ClassID}).Error)
	path := fmt.Sprintf("/api/v1/teacher/notices/%d/remind", n.ID)
	deny := func(t *testing.T) {
		t.Helper()
		expectBusiness(t, h.PostJSONWithToken(t, path, g.teacher.Token, map[string]any{}), 403, nil)
		assertRowCount(t, h, &domain.Message{}, 0, "kindergarten_id=? AND reference_id=? AND type=?", kg, n.ID, domain.MessageTypeNotice)
		assertRowCount(t, h, &domain.NoticeReminder{}, 0, "notice_id=?", n.ID)
	}
	pause := func(on bool) {
		require.EqualValues(t, 1, h.DB.Exec("UPDATE miniapp_endpoints SET suspended=? WHERE kindergarten_id=? AND role='parent'", on, kg).RowsAffected)
	}
	pause(true)
	t.Run("parent-paused", deny)
	pause(false)
	sibling := seedSupportChild(t, h, g.kg, g.parentID, "其他班级")
	extra := &domain.NoticeTarget{NoticeID: n.ID, KindergartenID: kg, ClassID: sibling.ClassID}
	require.NoError(t, h.DB.Create(extra).Error)
	t.Run("not-all-classes", deny)
	h.HardDelete(t, extra, "id=?", extra.ID)
	expectBusiness(t, h.PostJSONWithToken(t, path, g.teacher.Token, map[string]any{}), 200, nil)
	assertRowCount(t, h, &domain.NoticeReminder{}, 1, "notice_id=?", n.ID)
}
