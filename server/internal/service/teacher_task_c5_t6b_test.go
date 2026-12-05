package service

import (
	"context"
	"reflect"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"

	"kindergarten-server/internal/domain"
)

// C5-T6b（#283）：老师 09 列表的服务端筛选与统计口径。
// 用例只通过 TeacherPortalService 公共入口驱动，fixture 复用 C5-T1 的真实 MySQL 环境。
func TestTeacherTaskC5T6BListFiltersAndStats(t *testing.T) {
	f := setupC5T1(t)
	ctx := context.Background()

	completed := f.createTeacherTask(t, 0, nil, -3, 3)
	completedOut, err := f.svcP.CheckinTask(ctx, f.pc, completed.ID, "已完成提交", 0)
	require.NoError(t, err)
	_, err = f.svcT.RespondTask(ctx, f.tc, completed.ID, completedOut["id"].(uint64), domain.TaskRitualSticker, "heart", "已回应", 0)
	require.NoError(t, err)
	require.NoError(t, f.db.Model(&domain.ParentTask{}).Where("id = ?", completed.ID).
		Update("end_date", time.Now().AddDate(0, 0, -1)).Error)

	endedPending := f.createTeacherTask(t, 0, nil, -3, 3)
	_, err = f.svcP.CheckinTask(ctx, f.pc, endedPending.ID, "已结束仍待回应", 0)
	require.NoError(t, err)
	require.NoError(t, f.db.Model(&domain.ParentTask{}).Where("id = ?", endedPending.ID).
		Update("end_date", time.Now().AddDate(0, 0, -1)).Error)

	activePending := f.createTeacherTask(t, 0, nil, -1, 3)
	_, err = f.svcP.CheckinTask(ctx, f.pc, activePending.ID, "进行中待回应", 0)
	require.NoError(t, err)

	activeTodo := f.createTeacherTask(t, 0, nil, -1, 3)
	late := bool(true)
	lateTodo := f.createTeacherTask(t, 0, &late, -3, -1)
	endedEmpty := f.createTeacherTask(t, 0, nil, -3, -1)

	want := map[string][]uint64{
		"":          {completed.ID, endedPending.ID, activePending.ID, activeTodo.ID, lateTodo.ID, endedEmpty.ID},
		"active":    {activePending.ID, activeTodo.ID, lateTodo.ID},
		"ended":     {completed.ID, endedPending.ID, endedEmpty.ID},
		"pending":   {endedPending.ID, activePending.ID},
		"todo":      {activePending.ID, activeTodo.ID, lateTodo.ID},
		"completed": {completed.ID},
	}
	expectedPending := map[uint64]int64{
		completed.ID: 0, endedPending.ID: 1, activePending.ID: 1,
		activeTodo.ID: 0, lateTodo.ID: 0, endedEmpty.ID: 0,
	}
	for scope, ids := range want {
		t.Run("filter_"+scope, func(t *testing.T) {
			out, err := f.svcT.ListTasksFiltered(ctx, f.tc, 1, 50, scope)
			require.NoError(t, err)
			got := make([]uint64, 0, len(out["list"].([]map[string]any)))
			for _, item := range out["list"].([]map[string]any) {
				id := item["id"].(uint64)
				got = append(got, id)
				assert.EqualValues(t, expectedPending[id], item["pending_responses"], "task %d 待回应口径", id)
			}
			assert.ElementsMatch(t, ids, got)
			assert.EqualValues(t, len(ids), out["total"])
			stats := out["stats"].(map[string]int64)
			assert.EqualValues(t, 6, stats["all"])
			assert.EqualValues(t, 3, stats["active"])
			assert.EqualValues(t, 3, stats["ended"])
			assert.EqualValues(t, 2, stats["pending"])
			assert.EqualValues(t, 3, stats["todo"])
			assert.EqualValues(t, 1, stats["completed"])
			assert.EqualValues(t, 2, stats["pending_responses"], "汇总条是待回应提交数，不是待回应任务数")
		})
	}

	unknown, err := f.svcT.ListTasksFiltered(ctx, f.tc, 1, 50, "not-a-filter")
	require.NoError(t, err)
	assert.EqualValues(t, 6, unknown["total"], "未知 filter 按全部处理")

	page, err := f.svcT.ListTasksFiltered(ctx, f.tc, 2, 2, "active")
	require.NoError(t, err)
	assert.EqualValues(t, 3, page["total"], "筛选只改变 WHERE，不改变 total 的全量口径")
	assert.Len(t, page["list"], 1)
	assert.Equal(t, 2, page["page"])
	assert.Equal(t, 2, page["page_size"])
}

func TestTeacherTaskC5T6BWithdrawnAndModifiedListMetrics(t *testing.T) {
	f := setupC5T1(t)
	ctx := context.Background()
	task := f.createTeacherTask(t, 0, nil, -1, 3)
	out, err := f.svcP.CheckinTask(ctx, f.pc, task.ID, "修改前", 0)
	require.NoError(t, err)
	checkinID := out["id"].(uint64)
	_, err = f.svcT.RespondTask(ctx, f.tc, task.ID, checkinID, domain.TaskRitualSticker, "heart", "旧回应", 0)
	require.NoError(t, err)

	_, err = f.svcP.UpdateTaskCheckin(ctx, f.pc, checkinID, TaskCheckinWriteInput{Content: "修改后", Version: 1})
	require.NoError(t, err)
	modified, err := f.svcT.ListTasksFiltered(ctx, f.tc, 1, 50, "pending")
	require.NoError(t, err)
	item := teacherTaskItem(t, modified, task.ID)
	require.Contains(t, item, "id")
	assert.EqualValues(t, 1, item["participant_count"], "修改仍计一次参与")
	assert.EqualValues(t, 1, item["pending_responses"])
	assert.EqualValues(t, 1, item["pending_period"])
	assert.EqualValues(t, 2, item["student_count"])
	assert.EqualValues(t, 1, item["unsubmitted_count"])

	_, err = f.svcP.WithdrawTaskCheckin(ctx, f.pc, checkinID, 2)
	require.NoError(t, err)
	withdrawn, err := f.svcT.ListTasksFiltered(ctx, f.tc, 1, 50, "all")
	require.NoError(t, err)
	item = teacherTaskItem(t, withdrawn, task.ID)
	assert.Zero(t, item["participant_count"])
	assert.Zero(t, item["pending_responses"])
	assert.Zero(t, item["pending_period"])
	assert.EqualValues(t, 2, item["unsubmitted_count"], "撤回孩子重新进入当前未提交")
	stats := withdrawn["stats"].(map[string]int64)
	assert.Zero(t, stats["pending"])
	assert.Zero(t, stats["pending_responses"])
	assert.EqualValues(t, 1, stats["todo"])

	pending, err := f.svcT.ListTasksFiltered(ctx, f.tc, 1, 50, "pending")
	require.NoError(t, err)
	assert.NotContains(t, pending["list"].([]map[string]any), item, "撤回条不得进入待回应筛选")

	_, err = f.svcP.ResubmitTaskCheckin(ctx, f.pc, checkinID, TaskCheckinWriteInput{Content: "重交", Version: 3})
	require.NoError(t, err)
	resubmitted, err := f.svcT.ListTasksFiltered(ctx, f.tc, 1, 50, "pending")
	require.NoError(t, err)
	item = teacherTaskItem(t, resubmitted, task.ID)
	assert.EqualValues(t, 1, item["participant_count"])
	assert.EqualValues(t, 1, item["pending_responses"])
}

func TestTeacherTaskC5T6BTransferUnboundAndTenantScope(t *testing.T) {
	f := setupC5T1(t)
	ctx := context.Background()
	require.NoError(t, f.db.Create(&domain.Class{
		BaseModel: domain.BaseModel{ID: testC5T1OtherClass}, KindergartenID: testC5T1KG,
		Name: "C5-T6b 转班目标", Grade: "小班", Status: 1,
	}).Error)
	require.NoError(t, f.db.Unscoped().Where("student_id = ?", testC5T1ChildB).
		Delete(&domain.StudentParent{}).Error)

	task := f.createTeacherTask(t, 0, nil, -1, 3)
	out, err := f.svcP.CheckinTask(ctx, f.pc, task.ID, "转班前提交", 0)
	require.NoError(t, err)
	_, err = f.svcT.RespondTask(ctx, f.tc, task.ID, out["id"].(uint64), domain.TaskRitualSticker, "heart", "已回应", 0)
	require.NoError(t, err)

	list, err := f.svcT.ListTasksFiltered(ctx, f.tc, 1, 50, "all")
	require.NoError(t, err)
	item := teacherTaskItem(t, list, task.ID)
	assert.EqualValues(t, 2, item["student_count"])
	assert.EqualValues(t, 1, item["participant_count"])
	assert.EqualValues(t, 1, item["current_participant_count"])
	assert.Zero(t, item["transferred_count"])
	assert.EqualValues(t, 1, item["unsubmitted_count"])
	assert.EqualValues(t, 1, item["unbound_count"])
	assert.Zero(t, item["unsubmitted_only"], "唯一未提交孩子未绑定，不能重复计入未提交")

	detailStats, err := f.svcT.TaskStats(ctx, f.tc, task.ID)
	require.NoError(t, err)
	assert.EqualValues(t, 1, detailStats["current_participant_count"])
	assert.Zero(t, detailStats["transferred_count"])

	inactiveTarget := f.createTeacherTask(t, testC5T1ChildA, nil, -1, 3)
	require.NoError(t, f.db.Model(&domain.Student{}).Where("id = ?", testC5T1ChildA).
		Update("class_id", testC5T1OtherClass).Error)
	list, err = f.svcT.ListTasksFiltered(ctx, f.tc, 1, 50, "all")
	require.NoError(t, err)
	item = teacherTaskItem(t, list, task.ID)
	assert.EqualValues(t, 1, item["student_count"], "转班孩子退出当前班分母")
	assert.EqualValues(t, 1, item["participant_count"], "有效历史参与仍保留")
	assert.Zero(t, item["current_participant_count"])
	assert.EqualValues(t, 1, item["transferred_count"])
	assert.EqualValues(t, 1, item["unsubmitted_count"])
	assert.EqualValues(t, 1, item["unbound_count"])

	detailStats, err = f.svcT.TaskStats(ctx, f.tc, task.ID)
	require.NoError(t, err)
	assert.Zero(t, detailStats["current_participant_count"])
	assert.EqualValues(t, 1, detailStats["transferred_count"])

	list, err = f.svcT.ListTasksFiltered(ctx, f.tc, 1, 50, "all")
	require.NoError(t, err)
	item = teacherTaskItem(t, list, inactiveTarget.ID)
	assert.Zero(t, item["student_count"])
	assert.Zero(t, item["unsubmitted_count"])
	inactiveStats, err := f.svcT.TaskStats(ctx, f.tc, inactiveTarget.ID)
	require.NoError(t, err)
	assert.Zero(t, inactiveStats["current_participant_count"])

	const otherKG uint64 = 996001
	const otherClass uint64 = 996002
	require.NoError(t, f.db.Unscoped().Create(&domain.Kindergarten{
		BaseModel: domain.BaseModel{ID: otherKG}, Name: "C5-T6b 别园",
	}).Error)
	require.NoError(t, f.db.Unscoped().Create(&domain.Class{
		BaseModel: domain.BaseModel{ID: otherClass}, KindergartenID: otherKG,
		Name: "C5-T6b 别园班级", Grade: "小班", Status: 1,
	}).Error)
	otherTask := domain.ParentTask{
		KindergartenID: otherKG, ClassID: otherClass, CreatorID: testC5T1Teacher,
		Title: "C5-T6b 别园任务", Frequency: domain.TaskFrequencyDaily,
		StartDate: time.Now().AddDate(0, 0, -1), EndDate: time.Now().AddDate(0, 0, 3), Status: 1,
		RecognitionRitual: domain.TaskRitualSticker, StarScope: domain.TaskStarScopeTask,
	}
	require.NoError(t, f.db.Create(&otherTask).Error)
	t.Cleanup(func() {
		require.NoError(t, f.db.Unscoped().Where("id = ?", otherTask.ID).Delete(&domain.ParentTask{}).Error)
		require.NoError(t, f.db.Unscoped().Where("id = ?", otherClass).Delete(&domain.Class{}).Error)
		require.NoError(t, f.db.Unscoped().Where("id = ?", otherKG).Delete(&domain.Kindergarten{}).Error)
	})

	list, err = f.svcT.ListTasksFiltered(ctx, f.tc, 1, 50, "all")
	require.NoError(t, err)
	for _, row := range list["list"].([]map[string]any) {
		assert.NotEqual(t, otherTask.ID, row["id"], "列表不得泄漏别园任务")
	}
	assert.EqualValues(t, 2, list["stats"].(map[string]int64)["all"], "stats 同样限定当前园所与班级")
}

func TestTeacherTaskC5T6BActivityIdentityVisibleForEditLock(t *testing.T) {
	f := setupC5T1(t)
	task := f.createTeacherTask(t, 0, nil, -1, 3)
	require.NoError(t, f.db.Model(&domain.ParentTask{}).Where("id = ?", task.ID).
		Update("activity_id", "c5-t6b-activity").Error)

	detail, err := f.svcT.GetTask(context.Background(), f.tc, task.ID)
	require.NoError(t, err)
	assert.Equal(t, "c5-t6b-activity", detail["activity_id"], "10a 锁定文案必须能识别活动任务")

	list, err := f.svcT.ListTasksFiltered(context.Background(), f.tc, 1, 50, "all")
	require.NoError(t, err)
	assert.Equal(t, "c5-t6b-activity", teacherTaskItem(t, list, task.ID)["activity_id"])
}

func TestTeacherTaskC5T6BRecordOnlyKeepsLegacyAPCompatible(t *testing.T) {
	f := setupC5T1(t)
	ctx := context.Background()
	record := f.createTeacherTask(t, 0, nil, -1, 3)
	legacy := domain.ParentTask{
		KindergartenID: testC5T1KG, ClassID: testC5T1Class, CreatorID: testC5T1Teacher,
		Title: "C5-T6b legacy", Frequency: domain.TaskFrequencyDaily,
		StartDate: time.Now().AddDate(0, 0, -1), EndDate: time.Now().AddDate(0, 0, 3), Status: 1,
		AllowPublic: true, RecognitionRitual: domain.TaskRitualVoice,
		StarScope: domain.TaskStarScopeTask,
	}
	require.NoError(t, f.db.Create(&legacy).Error)

	all, err := f.svcT.ListTasksFiltered(ctx, f.tc, 1, 50, "all")
	require.NoError(t, err)
	legacyItem := teacherTaskItem(t, all, legacy.ID)
	assert.Contains(t, all["list"].([]map[string]any), legacyItem, "旧客户端默认列表仍可见 legacy")

	onlyRecord, err := f.svcT.ListTasksFiltered(ctx, f.tc, 1, 50, "all", true)
	require.NoError(t, err)
	assert.NotContains(t, onlyRecord["list"].([]map[string]any), legacyItem)
	assert.Contains(t, onlyRecord["list"].([]map[string]any), teacherTaskItem(t, onlyRecord, record.ID))
	assert.EqualValues(t, 1, onlyRecord["stats"].(map[string]int64)["all"], "A 页面汇总只统计记录型任务")
}

func TestTeacherTaskC5T6BListReadSnapshotSurvivesConcurrentWithdraw(t *testing.T) {
	f := setupC5T1(t)
	ctx := context.Background()
	task := f.createTeacherTask(t, 0, nil, -1, 3)
	out, err := f.svcP.CheckinTask(ctx, f.pc, task.ID, "待回应提交", 0)
	require.NoError(t, err)
	checkinID := out["id"].(uint64)

	// 在列表项指标已读、stats 任务行刚读完的窗口撤回。旧实现没有 RR 事务，
	// stats 的提交指标会读到撤回后的状态；新实现必须让整个响应停留在同一快照。
	statsRowsRead := make(chan struct{})
	releaseStats := make(chan struct{})
	var once sync.Once
	const callbackName = "test:c5_t6b_pause_after_stats_rows"
	require.NoError(t, f.db.Callback().Query().After("gorm:query").Register(callbackName, func(tx *gorm.DB) {
		destType := reflect.TypeOf(tx.Statement.Dest)
		if destType != nil && strings.Contains(destType.String(), "taskStatsRow") {
			once.Do(func() {
				close(statsRowsRead)
				<-releaseStats
			})
		}
	}))
	t.Cleanup(func() { _ = f.db.Callback().Query().Remove(callbackName) })

	type listResult struct {
		data map[string]any
		err  error
	}
	done := make(chan listResult, 1)
	go func() {
		data, err := f.svcT.ListTasksFiltered(ctx, f.tc, 1, 50, "pending", true)
		done <- listResult{data: data, err: err}
	}()

	select {
	case <-statsRowsRead:
	case result := <-done:
		t.Fatalf("列表在形成撤回竞态前返回: %v", result.err)
	case <-time.After(5 * time.Second):
		t.Fatal("列表未进入 stats 任务读取窗口")
	}
	_, err = f.svcP.WithdrawTaskCheckin(ctx, f.pc, checkinID, 1)
	require.NoError(t, err)
	close(releaseStats)

	var result listResult
	select {
	case result = <-done:
	case <-time.After(5 * time.Second):
		t.Fatal("列表读取未在撤回后结束")
	}
	require.NoError(t, result.err)
	item := teacherTaskItem(t, result.data, task.ID)
	assert.EqualValues(t, 1, item["pending_responses"], "列表项必须保留首个快照中的待回应数")
	stats := result.data["stats"].(map[string]int64)
	assert.EqualValues(t, 1, stats["pending"])
	assert.EqualValues(t, 1, stats["pending_responses"], "汇总不得混入撤回后的状态")

	var persisted domain.TaskCheckIn
	require.NoError(t, f.db.First(&persisted, checkinID).Error)
	assert.NotNil(t, persisted.WithdrawnAt, "并发撤回必须真实落库，回归不能是空窗口")
}

func TestTeacherTaskC5T6BSubmissionHistorySurvivesWithdraw(t *testing.T) {
	f := setupC5T1(t)
	ctx := context.Background()
	task := f.createTeacherTask(t, 0, nil, -1, 3)
	out, err := f.svcP.CheckinTask(ctx, f.pc, task.ID, "随后撤回", 0)
	require.NoError(t, err)

	before, err := f.svcT.TaskStats(ctx, f.tc, task.ID)
	require.NoError(t, err)
	assert.EqualValues(t, 1, before["submission_history_count"])

	_, err = f.svcP.WithdrawTaskCheckin(ctx, f.pc, out["id"].(uint64), 1)
	require.NoError(t, err)
	after, err := f.svcT.TaskStats(ctx, f.tc, task.ID)
	require.NoError(t, err)
	assert.Zero(t, after["submission_count"], "当前提交数排除撤回")
	assert.EqualValues(t, 1, after["submission_history_count"], "编辑冻结必须看到撤回后的提交历史")
}

func TestTeacherTaskC5T6BInactiveTargetWithoutHistoryAllowsSafeUpdate(t *testing.T) {
	f := setupC5T1(t)
	ctx := context.Background()
	require.NoError(t, f.db.Create(&domain.Class{
		BaseModel: domain.BaseModel{ID: testC5T1OtherClass}, KindergartenID: testC5T1KG,
		Name: "C5-T6b 转入班", Grade: "小班", Status: 1,
	}).Error)
	task := f.createTeacherTask(t, testC5T1ChildA, nil, -1, 3)
	require.NoError(t, f.db.Model(&domain.Student{}).Where("id = ?", testC5T1ChildA).
		Update("class_id", testC5T1OtherClass).Error)

	description := "目标转班后仍可更新说明"
	require.NoError(t, f.svcT.UpdateTask(ctx, f.tc, task.ID, UpdateTeacherTaskInput{Description: &description}))
	var current domain.ParentTask
	require.NoError(t, f.db.First(&current, task.ID).Error)
	assert.Equal(t, testC5T1ChildA, current.TargetStudentID)
	assert.Equal(t, description, current.Description)

	invalidTarget := uint64(999999)
	assert.ErrorIs(t, f.svcT.UpdateTask(ctx, f.tc, task.ID, UpdateTeacherTaskInput{
		TargetStudentID: &invalidTarget,
	}), ErrTeacherInvalidParams, "保留历史目标不等于跳过新目标归属校验")
}

func TestTeacherTaskC5T6BPriorResponseFlagRequiresActualResponse(t *testing.T) {
	f := setupC5T1(t)
	ctx := context.Background()
	task := f.createTeacherTask(t, 0, nil, -1, 3)
	out, err := f.svcP.CheckinTask(ctx, f.pc, task.ID, "第一版", 0)
	require.NoError(t, err)
	checkinID := out["id"].(uint64)

	_, err = f.svcP.UpdateTaskCheckin(ctx, f.pc, checkinID, TaskCheckinWriteInput{Content: "回应前修改", Version: 1})
	require.NoError(t, err)
	beforeResponse, err := f.svcT.TaskCheckins(ctx, f.tc, task.ID, "pending")
	require.NoError(t, err)
	item := beforeResponse["list"].([]map[string]any)[0]
	assert.Equal(t, false, item["has_previous_response"], "老师回应前修改不得声称存在旧回应")

	_, err = f.svcT.RespondTask(ctx, f.tc, task.ID, checkinID, domain.TaskRitualSticker, "heart", "旧回应", 0)
	require.NoError(t, err)
	version := uint64(2)
	for i := 0; i < 4; i++ {
		_, err = f.svcP.UpdateTaskCheckin(ctx, f.pc, checkinID, TaskCheckinWriteInput{
			Content: "回应后修改", Version: version,
		})
		require.NoError(t, err)
		version++
	}
	afterResponse, err := f.svcT.TaskCheckins(ctx, f.tc, task.ID, "pending")
	require.NoError(t, err)
	item = afterResponse["list"].([]map[string]any)[0]
	assert.Equal(t, true, item["has_previous_response"], "旧回应已移出最近三条摘要后仍必须保留真实历史标志")
}

func TestTeacherTaskC5T6BCombinedDetailSnapshot(t *testing.T) {
	f := setupC5T1(t)
	ctx := context.Background()
	task := f.createTeacherTask(t, 0, nil, -1, 3)
	out, err := f.svcP.CheckinTask(ctx, f.pc, task.ID, "并发撤回前提交", 0)
	require.NoError(t, err)
	checkinID := out["id"].(uint64)

	atStats := make(chan struct{})
	release := make(chan struct{})
	released := false
	defer func() {
		if !released {
			close(release)
		}
	}()
	var once sync.Once
	const callbackName = "test:c5_t6b_pause_combined_detail_stats"
	require.NoError(t, f.db.Callback().Query().After("gorm:query").Register(callbackName, func(tx *gorm.DB) {
		sql := tx.Statement.SQL.String()
		if tx.Statement.Table == "task_check_ins" && strings.Contains(sql, "count(*)") &&
			strings.Contains(sql, "FROM `task_check_ins` WHERE task_id = ?") {
			once.Do(func() {
				close(atStats)
				<-release
			})
		}
	}))
	t.Cleanup(func() { _ = f.db.Callback().Query().Remove(callbackName) })

	type detailResult struct {
		data map[string]any
		err  error
	}
	done := make(chan detailResult, 1)
	go func() {
		data, err := f.svcT.TaskDetail(ctx, f.tc, task.ID, "")
		done <- detailResult{data: data, err: err}
	}()
	select {
	case <-atStats:
	case result := <-done:
		t.Fatalf("combined detail 在形成快照竞态前返回: %v", result.err)
	case <-time.After(5 * time.Second):
		t.Fatal("combined detail 未进入统计查询")
	}

	_, err = f.svcP.WithdrawTaskCheckin(ctx, f.pc, checkinID, 1)
	require.NoError(t, err)
	close(release)
	released = true
	result := <-done
	require.NoError(t, result.err)
	stats := result.data["stats"].(map[string]any)
	checkins := result.data["checkins"].(map[string]any)
	items := checkins["list"].([]map[string]any)
	require.Len(t, items, 1)
	assert.EqualValues(t, 1, stats["submission_count"], "combined detail 必须保留撤回前统计")
	assert.EqualValues(t, 1, stats["submission_history_count"])
	assert.Nil(t, items[0]["withdrawn_at"], "队列必须来自同一撤回前快照，不能混入并发撤回")

	var persisted domain.TaskCheckIn
	require.NoError(t, f.db.First(&persisted, checkinID).Error)
	assert.NotNil(t, persisted.WithdrawnAt, "并发撤回必须已落库，回归用例不能是空窗口")
	after, err := f.svcT.TaskDetail(ctx, f.tc, task.ID, "")
	require.NoError(t, err)
	assert.EqualValues(t, 0, after["stats"].(map[string]any)["submission_count"])
	afterItems := after["checkins"].(map[string]any)["list"].([]map[string]any)
	require.Len(t, afterItems, 1)
	assert.NotNil(t, afterItems[0]["withdrawn_at"])
}
