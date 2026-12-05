package service

import (
	"context"
	"sync/atomic"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"

	"kindergarten-server/internal/domain"
)

// C5-T6c（#284）：老师任务读侧跨上海午夜时，任务行、业务日期与统计必须共享同一 RR 快照。
func TestTeacherTaskC5T6CBusinessDateUsesFirstReadSnapshot(t *testing.T) {
	t.Run("list", func(t *testing.T) {
		f := setupC5T1(t)
		ctx := context.Background()
		loc := shanghaiLoc()
		beforeMidnight := time.Date(2026, 12, 4, 23, 59, 59, 999000000, loc)
		afterMidnight := beforeMidnight.Add(time.Millisecond)
		allowLate := false
		endedTaskOut, err := f.svcT.CreateTask(ctx, f.tc, TeacherTaskInput{
			Title: "C5-T6c 午夜结束", LearningLink: "延续班级主题",
			Frequency: string(domain.TaskFrequencyDaily), StartDate: "2026-12-01", EndDate: "2026-12-04",
			AllowLateSubmission: &allowLate, RecognitionRitual: domain.TaskRitualSticker,
		})
		require.NoError(t, err)
		endedTaskID := endedTaskOut["id"].(uint64)
		late := true
		lateTaskOut, err := f.svcT.CreateTask(ctx, f.tc, TeacherTaskInput{
			Title: "C5-T6c 午夜补交", LearningLink: "延续班级主题",
			Frequency: string(domain.TaskFrequencyDaily), StartDate: "2026-12-01", EndDate: "2026-12-10",
			AllowLateSubmission: &late, RecognitionRitual: domain.TaskRitualSticker,
		})
		require.NoError(t, err)
		lateTaskID := lateTaskOut["id"].(uint64)

		var midnight atomic.Bool
		f.svcT.taskClock = func() time.Time {
			if midnight.Load() {
				return afterMidnight
			}
			return beforeMidnight
		}

		atFirstRead := make(chan struct{})
		release := make(chan struct{})
		released := false
		defer func() {
			if !released {
				close(release)
			}
		}()
		var blocked atomic.Bool
		const callbackName = "test:c5_t6c_pause_before_first_task_read"
		require.NoError(t, f.db.Callback().Query().Before("gorm:query").Register(callbackName, func(tx *gorm.DB) {
			if tx.Statement.Table == "parent_tasks" && blocked.CompareAndSwap(false, true) {
				close(atFirstRead)
				<-release
			}
		}))
		t.Cleanup(func() { _ = f.db.Callback().Query().Remove(callbackName) })

		type listResult struct {
			data map[string]any
			err  error
		}
		done := make(chan listResult, 1)
		go func() {
			data, err := f.svcT.ListTasksFiltered(ctx, f.tc, 1, 50, "all")
			done <- listResult{data: data, err: err}
		}()

		select {
		case <-atFirstRead:
		case result := <-done:
			t.Fatalf("列表在形成午夜竞态前返回: %v", result.err)
		case <-time.After(5 * time.Second):
			t.Fatal("列表未进入首个任务一致性读")
		}

		midnight.Store(true)
		endedCheckin := domain.TaskCheckIn{
			TaskID: endedTaskID, StudentID: testC5T1ChildA, UserID: testC5T1Parent,
			Date: afterMidnight, Content: "午夜后的结束任务提交", Version: 1,
		}
		require.NoError(t, f.db.Create(&endedCheckin).Error)
		lateCheckin := domain.TaskCheckIn{
			TaskID: lateTaskID, StudentID: testC5T1ChildB, UserID: testC5T1Parent,
			Date: afterMidnight, Content: "午夜后的补交任务提交", Version: 1,
		}
		require.NoError(t, f.db.Create(&lateCheckin).Error)
		close(release)
		released = true

		var result listResult
		select {
		case result = <-done:
		case <-time.After(5 * time.Second):
			t.Fatal("列表读取未在午夜切换后结束")
		}
		require.NoError(t, result.err)
		assert.Equal(t, "2026-12-05", result.data["business_date"], "业务日期必须在 RR 快照建立后采样")
		endedItem := teacherTaskItem(t, result.data, endedTaskID)
		assert.Equal(t, "2026-12-04", endedItem["period_start"], "已结束任务保留最后一个周期")
		assert.Equal(t, "2026-12-04", endedItem["period_end"])
		assert.EqualValues(t, 1, endedItem["pending_responses"])
		assert.Zero(t, endedItem["pending_period"], "次日提交不属于已结束任务的最后周期")
		lateItem := teacherTaskItem(t, result.data, lateTaskID)
		assert.Equal(t, "2026-12-05", lateItem["period_start"], "允许补交的任务按同一业务日期进入新周期")
		assert.Equal(t, "2026-12-05", lateItem["period_end"])
		assert.EqualValues(t, 1, lateItem["pending_responses"], "列表指标必须看到首个快照中的新提交")
		assert.EqualValues(t, 1, lateItem["pending_period"], "周期待回应必须与业务日期一致")
		stats := result.data["stats"].(map[string]int64)
		assert.EqualValues(t, 1, stats["active"], "允许补交的任务在 12-05 仍进行中")
		assert.EqualValues(t, 1, stats["ended"], "截止 12-04 且不允许补交的任务在 12-05 必须结束")
		assert.EqualValues(t, 2, stats["pending"])
		assert.EqualValues(t, 2, stats["pending_responses"])

		for _, checkin := range []domain.TaskCheckIn{endedCheckin, lateCheckin} {
			var persisted domain.TaskCheckIn
			require.NoError(t, f.db.First(&persisted, checkin.ID).Error)
			assert.Equal(t, checkin.Content, persisted.Content, "并发提交必须真实落库，回归不能是空窗口")
		}
	})

	t.Run("detail", func(t *testing.T) {
		f := setupC5T1(t)
		ctx := context.Background()
		loc := shanghaiLoc()
		beforeMidnight := time.Date(2026, 12, 4, 23, 59, 59, 999000000, loc)
		afterMidnight := beforeMidnight.Add(time.Millisecond)
		late := true
		taskOut, err := f.svcT.CreateTask(ctx, f.tc, TeacherTaskInput{
			Title: "C5-T6c 午夜详情", LearningLink: "延续班级主题",
			Frequency: string(domain.TaskFrequencyDaily), StartDate: "2026-12-01", EndDate: "2026-12-10",
			AllowLateSubmission: &late, RecognitionRitual: domain.TaskRitualSticker,
		})
		require.NoError(t, err)
		taskID := taskOut["id"].(uint64)
		createStarredCheckin := func(studentID uint64, date time.Time, content string) domain.TaskCheckIn {
			checkin := domain.TaskCheckIn{
				TaskID: taskID, StudentID: studentID, UserID: testC5T1Parent,
				Date: date, Content: content, Version: 1,
			}
			require.NoError(t, f.db.Create(&checkin).Error)
			resp := domain.TaskResponse{
				KindergartenID: testC5T1KG, TaskID: taskID, TeacherID: testC5T1Teacher,
				Ritual: domain.TaskRitualClassStar, Content: content, ResponseType: "main",
			}
			require.NoError(t, f.db.Create(&resp).Error)
			require.NoError(t, f.db.Model(&domain.TaskCheckIn{}).Where("id = ?", checkin.ID).
				Update("response_id", resp.ID).Error)
			return checkin
		}
		createStarredCheckin(testC5T1ChildA, beforeMidnight, "午夜前星")

		var midnight atomic.Bool
		f.svcT.taskClock = func() time.Time {
			if midnight.Load() {
				return afterMidnight
			}
			return beforeMidnight
		}

		atTaskRead := make(chan struct{})
		release := make(chan struct{})
		released := false
		defer func() {
			if !released {
				close(release)
			}
		}()
		var blocked atomic.Bool
		const callbackName = "test:c5_t6c_pause_after_detail_task_read"
		require.NoError(t, f.db.Callback().Query().After("gorm:query").Register(callbackName, func(tx *gorm.DB) {
			if tx.Statement.Table == "parent_tasks" && blocked.CompareAndSwap(false, true) {
				close(atTaskRead)
				<-release
			}
		}))
		t.Cleanup(func() { _ = f.db.Callback().Query().Remove(callbackName) })

		type detailResult struct {
			data map[string]any
			err  error
		}
		done := make(chan detailResult, 1)
		go func() {
			data, err := f.svcT.GetTask(ctx, f.tc, taskID)
			done <- detailResult{data: data, err: err}
		}()

		select {
		case <-atTaskRead:
		case result := <-done:
			t.Fatalf("详情在形成午夜竞态前返回: %v", result.err)
		case <-time.After(5 * time.Second):
			t.Fatal("详情未进入任务一致性读")
		}

		midnight.Store(true)
		lateCheckin := createStarredCheckin(testC5T1ChildB, afterMidnight, "午夜后星")
		close(release)
		released = true

		var result detailResult
		select {
		case result = <-done:
		case <-time.After(5 * time.Second):
			t.Fatal("详情读取未在午夜切换后结束")
		}
		require.NoError(t, result.err)
		assert.Equal(t, "2026-12-05", result.data["business_date"], "详情业务日期必须在任务读视图建立后采样")
		assert.Equal(t, "2026-12-05", result.data["period_start"])
		assert.Equal(t, "2026-12-05", result.data["period_end"])
		assert.EqualValues(t, 1, result.data["star_count"], "星数必须与任务行共享 RR 快照，不能混入午夜后的新回应")

		var persisted domain.TaskCheckIn
		require.NoError(t, f.db.First(&persisted, lateCheckin.ID).Error)
		assert.Equal(t, "午夜后星", persisted.Content, "并发回应必须真实落库，回归不能是空窗口")
	})

	t.Run("stats", func(t *testing.T) {
		f := setupC5T1(t)
		ctx := context.Background()
		loc := shanghaiLoc()
		beforeMidnight := time.Date(2026, 12, 4, 23, 59, 59, 999000000, loc)
		afterMidnight := beforeMidnight.Add(time.Millisecond)
		late := true
		taskOut, err := f.svcT.CreateTask(ctx, f.tc, TeacherTaskInput{
			Title: "C5-T6c 午夜统计", LearningLink: "延续班级主题",
			Frequency: string(domain.TaskFrequencyDaily), StartDate: "2026-12-01", EndDate: "2026-12-10",
			AllowLateSubmission: &late, RecognitionRitual: domain.TaskRitualSticker,
		})
		require.NoError(t, err)
		taskID := taskOut["id"].(uint64)
		initial := domain.TaskCheckIn{
			TaskID: taskID, StudentID: testC5T1ChildA, UserID: testC5T1Parent,
			Date: beforeMidnight, Content: "午夜前提交", Version: 1,
		}
		require.NoError(t, f.db.Create(&initial).Error)

		atTaskRead := make(chan struct{})
		release := make(chan struct{})
		released := false
		defer func() {
			if !released {
				close(release)
			}
		}()
		var blocked atomic.Bool
		const callbackName = "test:c5_t6c_pause_after_stats_task_read"
		require.NoError(t, f.db.Callback().Query().After("gorm:query").Register(callbackName, func(tx *gorm.DB) {
			if tx.Statement.Table == "parent_tasks" && blocked.CompareAndSwap(false, true) {
				close(atTaskRead)
				<-release
			}
		}))
		t.Cleanup(func() { _ = f.db.Callback().Query().Remove(callbackName) })

		type statsResult struct {
			data map[string]any
			err  error
		}
		done := make(chan statsResult, 1)
		go func() {
			data, err := f.svcT.TaskStats(ctx, f.tc, taskID)
			done <- statsResult{data: data, err: err}
		}()

		select {
		case <-atTaskRead:
		case result := <-done:
			t.Fatalf("统计在形成午夜竞态前返回: %v", result.err)
		case <-time.After(5 * time.Second):
			t.Fatal("统计未进入任务一致性读")
		}

		lateCheckin := domain.TaskCheckIn{
			TaskID: taskID, StudentID: testC5T1ChildB, UserID: testC5T1Parent,
			Date: afterMidnight, Content: "午夜后提交", Version: 1,
		}
		require.NoError(t, f.db.Create(&lateCheckin).Error)
		close(release)
		released = true

		var result statsResult
		select {
		case result = <-done:
		case <-time.After(5 * time.Second):
			t.Fatal("统计读取未在午夜切换后结束")
		}
		require.NoError(t, result.err)
		assert.EqualValues(t, 1, result.data["submission_count"], "统计必须停留在任务行建立的 RR 快照")
		assert.EqualValues(t, 1, result.data["submission_history_count"])
		assert.EqualValues(t, 1, result.data["participant_count"])
		assert.EqualValues(t, 1, result.data["pending_count"])
		assert.EqualValues(t, 1, result.data["unsubmitted_count"])

		var persisted domain.TaskCheckIn
		require.NoError(t, f.db.First(&persisted, lateCheckin.ID).Error)
		assert.Equal(t, "午夜后提交", persisted.Content, "并发提交必须真实落库，回归不能是空窗口")
	})
}
