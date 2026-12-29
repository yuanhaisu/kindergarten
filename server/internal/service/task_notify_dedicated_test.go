package service

import (
	"context"
	"fmt"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"kindergarten-server/internal/domain"
	"kindergarten-server/internal/repository"
)

func setupTaskNotifyChannel(t *testing.T, channel string) *b3Fixture {
	t.Helper()
	f := setupB3(t)
	kg := testB3KG
	require.NoError(t, f.db.Model(&domain.Kindergarten{}).Where("id = ?", kg).Update("app_channel", channel).Error)
	if channel == domain.AppChannelDedicated {
		seedMessageGuardians(t, f.db, kg, testB3ParentA, testB3CoParentA, testB3ParentB, testB3ParentOther)
		return f
	}
	// 复用 B3 的同班手足和双监护人，补齐通过消息服务读取所需的家长角色。
	role := domain.UserRole{UserID: testB3ParentA, Role: "parent", KindergartenID: &kg}
	require.NoError(t, f.db.Create(&role).Error)
	t.Cleanup(func() { require.NoError(t, f.db.Unscoped().Delete(&role).Error) })
	return f
}

func graduateTaskSibling(t *testing.T, f *b3Fixture) {
	t.Helper()
	require.NoError(t, f.db.Model(&domain.Student{}).Where("id = ?", testB3StudentA1).
		Updates(map[string]any{"status": 2, "status_changed_at": time.Now().Add(-time.Hour)}).Error)
}

func taskMessagesForSibling(t *testing.T, f *b3Fixture, studentID uint64) []MessageItem {
	t.Helper()
	scope := domain.MessageScope{KindergartenID: testB3KG, StudentID: studentID, RequireChild: true}
	msg := NewMessageService(repository.NewMessageRepo(f.db))
	list, err := msg.List(context.Background(), testB3ParentA, scope, "task", nil, 1, 20)
	require.NoError(t, err)
	return list.List
}

func TestDedicatedTaskNotifyPublishUsesEnrolledSibling(t *testing.T) {
	f := setupTaskNotifyChannel(t, domain.AppChannelDedicated)
	graduateTaskSibling(t, f)
	out := f.createTask(t, 0, "同班手足共读")
	taskID := out["id"].(uint64)

	// A1 的另一位监护人没有在读孩子。只有 A2 和 B 的家长属于本次收件范围。
	assert.Equal(t, 2, out["notified_count"])
	assert.Equal(t, 0, out["notify_failed_count"])
	admin := NewTaskService(repository.NewTaskRepo(f.db), nil, nil, f.db)
	detail, err := admin.GetTaskDetail(context.Background(), testB3KG, taskID)
	require.NoError(t, err)
	require.NotNil(t, detail["notify_target_count"])
	assert.Equal(t, 2, *detail["notify_target_count"].(*int))

	items := taskMessagesForSibling(t, f, testB3StudentA2)
	require.Len(t, items, 1)
	assert.Equal(t, taskID, items[0].ReferenceID)
	assert.Equal(t, testB3StudentA2, items[0].StudentID)
	assert.Equal(t, fmt.Sprintf("/pages/tasks/detail?id=%d&student_id=%d", taskID, testB3StudentA2), items[0].ActionPath)
}

func TestDedicatedTaskNotifyBatchUsesFirstStillEligibleCheckin(t *testing.T) {
	for _, change := range []string{"graduated", "transferred"} {
		t.Run(change, func(t *testing.T) {
			f := setupTaskNotifyChannel(t, domain.AppChannelDedicated)
			ctx := context.Background()
			taskID := f.createTask(t, 0, "同班手足打卡")["id"].(uint64)
			published := taskMessagesForSibling(t, f, testB3StudentA1)
			require.Len(t, published, 1)
			f.checkin(t, taskID, testB3StudentA1, testB3ParentA)
			f.checkin(t, taskID, testB3StudentA2, testB3ParentA)
			if change == "graduated" {
				graduateTaskSibling(t, f)
			} else {
				require.NoError(t, f.db.Model(&domain.Student{}).Where("id = ?", testB3StudentA1).
					Update("class_id", testB3ClassOther).Error)
			}

			// 两条原提交仍可回应，但只有 A2 的监护人能从消息打开本班任务。
			out, err := f.svcT.BatchRespondTask(ctx, f.tc, taskID, domain.TaskRitualSticker, "star", "共读完成", 0)
			require.NoError(t, err)
			assert.Equal(t, 2, out["responded_count"])
			assert.Equal(t, 1, out["notified_count"])
			assert.Equal(t, 0, out["notify_failed_count"])
			responseID := out["id"].(uint64)
			_, err = f.svcP.ReactToResponse(ctx, f.pcA2, responseID, domain.TaskReactionReceived)
			require.NoError(t, err)
			admin := NewTaskService(repository.NewTaskRepo(f.db), nil, nil, f.db)
			stats, err := admin.GetTaskStats(ctx, testB3KG, "", "")
			require.NoError(t, err)
			assert.Equal(t, "100%", stats["feedback_coverage"])
			assert.Equal(t, 0, stats["notify_baseline_missing"])

			items := taskMessagesForSibling(t, f, testB3StudentA2)
			require.Len(t, items, 1)
			assert.Equal(t, responseID, items[0].ReferenceID)
			assert.Equal(t, fmt.Sprintf("/pages/tasks/detail?id=%d&student_id=%d", taskID, testB3StudentA2), items[0].ActionPath)
			// 恢复原资格后，历史发布消息仍属 A1，未被转给 A2 或覆盖。
			require.NoError(t, f.db.Model(&domain.Student{}).Where("id = ?", testB3StudentA1).
				Updates(map[string]any{"status": 1, "class_id": testB3Class, "status_changed_at": nil}).Error)
			assert.Equal(t, published, taskMessagesForSibling(t, f, testB3StudentA1))
		})
	}
}

func TestDedicatedTaskNotifyIndividualResponseStaysWithTarget(t *testing.T) {
	for _, tc := range []struct {
		name   string
		change map[string]any
		want   int
	}{
		{"graduated", map[string]any{"status": 2, "status_changed_at": time.Now().Add(-time.Hour)}, 0},
		{"transferred", map[string]any{"class_id": testB3ClassOther}, 2},
	} {
		t.Run(tc.name, func(t *testing.T) {
			f := setupTaskNotifyChannel(t, domain.AppChannelDedicated)
			out := f.createTask(t, testB3StudentA1, "个体共读")
			assert.Equal(t, 2, out["notified_count"])
			taskID := out["id"].(uint64)
			c := f.checkin(t, taskID, testB3StudentA1, testB3ParentA)
			require.NoError(t, f.db.Model(&domain.Student{}).Where("id = ?", testB3StudentA1).Updates(tc.change).Error)

			response, err := f.svcT.RespondTask(context.Background(), f.tc, taskID, c.ID,
				domain.TaskRitualSticker, "heart", "收到", 0)
			require.NoError(t, err)
			assert.Equal(t, tc.want, response["notified_count"])
			assert.Equal(t, 0, response["notify_failed_count"])
			assert.Empty(t, taskMessagesForSibling(t, f, testB3StudentA2), "原班在读手足不能代收个体任务消息")
			if tc.want > 0 {
				assert.Len(t, taskMessagesForSibling(t, f, testB3StudentA1), 2)
			}
		})
	}
}

func TestDedicatedTaskNotifyAdminCountsZeroEligibleGuardians(t *testing.T) {
	f := setupC2(t)
	seedMessageGuardians(t, f.db, testC2KG, testC2Parent, testC2ParentB)
	require.NoError(t, f.db.Model(&domain.Kindergarten{}).Where("id = ?", testC2KG).
		Update("app_channel", domain.AppChannelDedicated).Error)
	require.NoError(t, f.db.Model(&domain.Student{}).Where("id = ?", testC2Student).Update("status", 0).Error)
	require.NoError(t, f.db.Model(&domain.Student{}).Where("id = ?", testC2StudentC).Update("status", 3).Error)

	detail, err := f.svc.GetTaskDetail(f.ctx, testC2KG, f.createClassTask(t))
	require.NoError(t, err)
	require.NotNil(t, detail["notify_target_count"])
	assert.Zero(t, *detail["notify_target_count"].(*int), "已核实无可投递家庭应计零，不能视作统计缺失")
}

func TestDedicatedTaskNotifyPreservesSharedFamilySelection(t *testing.T) {
	f := setupTaskNotifyChannel(t, domain.AppChannelShared)
	taskID := f.createTask(t, 0, "第一次共读")["id"].(uint64)
	c := f.checkin(t, taskID, testB3StudentA1, testB3ParentA)
	graduateTaskSibling(t, f)

	// 共享园发布仍按原关联选编号最小的孩子，主回应仍按覆盖的提交选孩子。
	out := f.createTask(t, 0, "第二次共读")
	assert.Equal(t, 3, out["notified_count"])
	response, err := f.svcT.RespondTask(context.Background(), f.tc, taskID, c.ID,
		domain.TaskRitualSticker, "star", "收到", 0)
	require.NoError(t, err)
	assert.Equal(t, 2, response["notified_count"])
	assert.Len(t, taskMessagesForSibling(t, f, testB3StudentA1), 3)
	assert.Empty(t, taskMessagesForSibling(t, f, testB3StudentA2))
}

func TestDedicatedTaskNotifyRequiresNamedChild(t *testing.T) {
	f := setupTaskNotifyChannel(t, domain.AppChannelDedicated)
	out := f.createTask(t, testB3StudentA1, "指定孩子")
	var task domain.ParentTask
	require.NoError(t, f.db.First(&task, out["id"].(uint64)).Error)
	// A historical check-in may not agree with the target. It cannot authorize
	// notifying a sibling or selecting that sibling's deep link.
	rows, err := taskResponseNotifyTargets(context.Background(), f.db, &task,
		[]domain.TaskCheckIn{{TaskID: task.ID, StudentID: testB3StudentA2}})
	require.NoError(t, err)
	require.Empty(t, rows)
}
