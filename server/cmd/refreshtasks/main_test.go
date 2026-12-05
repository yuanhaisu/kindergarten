package main

import (
	"context"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"

	"kindergarten-server/internal/domain"
	"kindergarten-server/internal/testutil/testdb"
)

func TestDeleteOldTasksUsesTaskCascade(t *testing.T) {
	db := testdb.Open(t)
	ctx := context.Background()

	kg := &domain.Kindergarten{Name: "refreshtasks 回归园所"}
	require.NoError(t, db.Create(kg).Error)
	class := &domain.Class{KindergartenID: kg.ID, Name: "refreshtasks 回归班级"}
	require.NoError(t, db.Create(class).Error)
	user := &domain.User{Nickname: "refreshtasks 回归用户", PasswordHash: "x"}
	require.NoError(t, db.Create(user).Error)
	student := &domain.Student{
		KindergartenID: kg.ID, ClassID: class.ID, Name: "refreshtasks 回归幼儿",
		Birthday: time.Date(2021, 5, 1, 0, 0, 0, 0, time.UTC), EnrollDate: time.Date(2024, 9, 1, 0, 0, 0, 0, time.UTC), Status: 1,
	}
	require.NoError(t, db.Create(student).Error)

	now := time.Now().In(time.UTC)
	task := &domain.ParentTask{
		KindergartenID: kg.ID, ClassID: class.ID, CreatorID: user.ID,
		Title: "refreshtasks 回归任务", Frequency: domain.TaskFrequencyDaily,
		StartDate: now, EndDate: now.AddDate(0, 0, 7), Status: 1,
	}
	require.NoError(t, db.Create(task).Error)
	checkin := &domain.TaskCheckIn{
		TaskID: task.ID, StudentID: student.ID, UserID: user.ID,
		Date: now, Content: "refreshtasks 回归提交", Version: 1,
	}
	require.NoError(t, db.Create(checkin).Error)
	revision := &domain.TaskCheckInRevision{
		KindergartenID: kg.ID, TaskID: task.ID, CheckInID: checkin.ID, StudentID: student.ID,
		Version: 1, Content: checkin.Content, EventType: domain.TaskCheckInRevisionSubmitted,
		ActorUserID: user.ID, EventAt: now, SupplementsSnapshot: []domain.TaskResponseSnapshot{},
	}
	require.NoError(t, db.Create(revision).Error)

	t.Cleanup(func() {
		require.NoError(t, db.Transaction(func(tx *gorm.DB) error {
			// 测试失败时也要能清掉 append-only 历史：先软删任务，再按外键反序硬删。
			if err := tx.Exec("UPDATE parent_tasks SET deleted_at = NOW() WHERE kindergarten_id = ?", kg.ID).Error; err != nil {
				return err
			}
			for _, sql := range []string{
				"DELETE FROM task_checkin_revisions WHERE task_id IN (SELECT id FROM parent_tasks WHERE kindergarten_id = ?)",
				"DELETE FROM task_check_ins WHERE task_id IN (SELECT id FROM parent_tasks WHERE kindergarten_id = ?)",
				"DELETE FROM task_responses WHERE task_id IN (SELECT id FROM parent_tasks WHERE kindergarten_id = ?)",
			} {
				if err := tx.Exec(sql, kg.ID).Error; err != nil {
					return err
				}
			}
			if err := tx.Exec("DELETE FROM parent_tasks WHERE kindergarten_id = ?", kg.ID).Error; err != nil {
				return err
			}
			if err := tx.Exec("DELETE FROM students WHERE id = ?", student.ID).Error; err != nil {
				return err
			}
			if err := tx.Exec("DELETE FROM classes WHERE id = ?", class.ID).Error; err != nil {
				return err
			}
			if err := tx.Exec("DELETE FROM users WHERE id = ?", user.ID).Error; err != nil {
				return err
			}
			return tx.Exec("DELETE FROM kindergartens WHERE id = ?", kg.ID).Error
		}))
	})

	require.NoError(t, deleteOldTasks(ctx, db, kg.ID))

	var activeTasks, activeCheckins, revisions int64
	require.NoError(t, db.Model(&domain.ParentTask{}).Where("kindergarten_id = ?", kg.ID).Count(&activeTasks).Error)
	require.NoError(t, db.Model(&domain.TaskCheckIn{}).Where("task_id = ?", task.ID).Count(&activeCheckins).Error)
	require.NoError(t, db.Unscoped().Model(&domain.TaskCheckInRevision{}).Where("task_id = ?", task.ID).Count(&revisions).Error)
	assert.Zero(t, activeTasks)
	assert.Zero(t, activeCheckins)
	assert.Zero(t, revisions, "任务删除必须同时清理 append-only 历史，避免后续硬删被 RESTRICT 阻挡")

	var deletedTask domain.ParentTask
	require.NoError(t, db.Unscoped().First(&deletedTask, task.ID).Error)
	assert.True(t, deletedTask.DeletedAt.Valid, "沿用生产任务删除语义")
	var deletedCheckin domain.TaskCheckIn
	require.NoError(t, db.Unscoped().First(&deletedCheckin, checkin.ID).Error)
	assert.True(t, deletedCheckin.DeletedAt.Valid, "提交按生产语义软删，而不是先硬删触发 revision RESTRICT")
}
