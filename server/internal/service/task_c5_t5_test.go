package service

import (
	"context"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"
	gormlogger "gorm.io/gorm/logger"

	"kindergarten-server/internal/domain"
	"kindergarten-server/pkg/pagination"
)

// C5-T5（#282）：老师提交列表与版本历史的真实 MySQL 验证。
// 只通过 TeacherPortalService / ParentPortalService 的公开入口驱动，断言老师可见状态。
func TestTaskCheckinC5T5TeacherCheckinsExposeRevisionTrace(t *testing.T) {
	f := setupC5T1(t)
	ctx := context.Background()
	task := f.createTeacherTask(t, 0, nil, -1, 3)

	out, err := f.svcP.CheckinTask(ctx, f.pc, task.ID, "第一版内容", 0)
	require.NoError(t, err)
	checkinID := out["id"].(uint64)
	_, err = f.svcT.RespondTask(ctx, f.tc, task.ID, checkinID, domain.TaskRitualSticker, "star", "旧主回应", 0)
	require.NoError(t, err)
	_, err = f.svcT.SupplementResponse(ctx, f.tc, task.ID, checkinID, domain.TaskRitualSticker, "flower", "旧补充回应", 0)
	require.NoError(t, err)

	_, err = f.svcP.UpdateTaskCheckin(ctx, f.pc, checkinID, TaskCheckinWriteInput{Content: "第二版内容", Version: 1})
	require.NoError(t, err)

	data, err := f.svcT.TaskCheckins(ctx, f.tc, task.ID, "pending")
	require.NoError(t, err)
	items := data["list"].([]map[string]any)
	require.Len(t, items, 1)
	item := items[0]
	assert.Equal(t, checkinID, item["id"])
	assert.Equal(t, "第二版内容", item["content"])
	assert.EqualValues(t, 2, item["version"])
	assert.NotEmpty(t, item["updated_at"])
	assert.Nil(t, item["withdrawn_at"])
	assert.Zero(t, item["response_id"])
	assert.Empty(t, item["supplements"], "修改后旧补充回应只保留在历史中")
	assert.EqualValues(t, 2, item["history_total"])
	history := item["history_summary"].([]TaskCheckInHistoryItem)
	require.Len(t, history, 2)
	assert.EqualValues(t, 2, history[0].Version)
	assert.Equal(t, domain.TaskCheckInRevisionModified, history[0].EventType)
	assert.Equal(t, "C5-T1家长", history[0].ActorDisplayName)
	require.NotNil(t, history[0].ResponseSnapshot)
	assert.Equal(t, "旧主回应", history[0].ResponseSnapshot.Content)
	require.Len(t, history[0].SupplementsSnapshot, 1)
	assert.Equal(t, "旧补充回应", history[0].SupplementsSnapshot[0].Content)
	assert.EqualValues(t, 1, history[1].Version)
	assert.Equal(t, domain.TaskCheckInRevisionSubmitted, history[1].EventType)
}

func TestTaskCheckinC5T5WithdrawnLeavesCurrentQueuesAndStats(t *testing.T) {
	f := setupC5T1(t)
	ctx := context.Background()
	task := f.createTeacherTask(t, 0, nil, -1, 3)

	out, err := f.svcP.CheckinTask(ctx, f.pc, task.ID, "待撤回内容", 0)
	require.NoError(t, err)
	checkinID := out["id"].(uint64)
	_, err = f.svcT.RespondTask(ctx, f.tc, task.ID, checkinID, domain.TaskRitualSticker, "star", "撤回前主回应", 0)
	require.NoError(t, err)
	_, err = f.svcT.SupplementResponse(ctx, f.tc, task.ID, checkinID, domain.TaskRitualSticker, "flower", "撤回前补充", 0)
	require.NoError(t, err)

	before, err := f.svcT.TaskStats(ctx, f.tc, task.ID)
	require.NoError(t, err)
	assert.EqualValues(t, 1, before["submission_count"])
	assert.EqualValues(t, 1, before["participant_count"])
	assert.EqualValues(t, 1, before["responded_count"])
	assert.Zero(t, before["pending_count"])
	assert.EqualValues(t, 1, before["unsubmitted_count"])

	checkAdmin := func(submitted, responded, pending int64) {
		t.Helper()
		stats, err := f.svcA.GetTaskStats(ctx, testC5T1KG, "", "")
		require.NoError(t, err)
		assert.EqualValues(t, submitted, stats["total_checkins"], "园方月报提交数")
		assert.EqualValues(t, pending, stats["pending_count"], "园方月报待回应")
		projected, err := f.svcA.GetTaskPendingCount(ctx, testC5T1KG, "", "")
		require.NoError(t, err)
		assert.Equal(t, pending, projected, "园方看板待回应")
		detail, err := f.svcA.GetTaskDetail(ctx, testC5T1KG, task.ID)
		require.NoError(t, err)
		assert.EqualValues(t, submitted, detail["submission_count"], "园方详情提交数")
		assert.EqualValues(t, responded, detail["responded_count"], "园方详情回应数")
		assert.EqualValues(t, pending, detail["pending_count"], "园方详情待回应")
	}
	checkAdmin(1, 1, 0)
	_, err = f.svcP.WithdrawTaskCheckin(ctx, f.pc, checkinID, 1)
	require.NoError(t, err)
	checkAdmin(0, 0, 0)

	after, err := f.svcT.TaskStats(ctx, f.tc, task.ID)
	require.NoError(t, err)
	assert.EqualValues(t, 2, after["total_students"])
	assert.Zero(t, after["submission_count"])
	assert.Zero(t, after["participant_count"])
	assert.Zero(t, after["responded_count"])
	assert.Zero(t, after["pending_count"])
	assert.EqualValues(t, 2, after["unsubmitted_count"], "撤回孩子重新计入未提交")

	for _, status := range []string{"pending", "responded"} {
		data, err := f.svcT.TaskCheckins(ctx, f.tc, task.ID, status)
		require.NoError(t, err)
		assert.Empty(t, data["list"], "撤回条不得进入 %s 当前队列", status)
	}
	all, err := f.svcT.TaskCheckins(ctx, f.tc, task.ID, "")
	require.NoError(t, err)
	items := all["list"].([]map[string]any)
	require.Len(t, items, 1)
	assert.EqualValues(t, 2, items[0]["version"])
	assert.NotNil(t, items[0]["withdrawn_at"])
	assert.Zero(t, items[0]["response_id"])
	assert.Empty(t, items[0]["supplements"])
	assert.EqualValues(t, 2, items[0]["history_total"])
	history := items[0]["history_summary"].([]TaskCheckInHistoryItem)
	require.Len(t, history, 2)
	assert.Equal(t, domain.TaskCheckInRevisionWithdrawn, history[0].EventType)
	require.NotNil(t, history[0].ResponseSnapshot)
	assert.Equal(t, "撤回前主回应", history[0].ResponseSnapshot.Content)
	require.Len(t, history[0].SupplementsSnapshot, 1)
	assert.Equal(t, "撤回前补充", history[0].SupplementsSnapshot[0].Content)

	list, err := f.svcT.ListTasksFiltered(ctx, f.tc, 1, 20, "")
	require.NoError(t, err)
	item := teacherTaskItem(t, list, task.ID)
	assert.Zero(t, item["participant_count"])
	assert.Zero(t, item["pending_responses"])
	assert.Zero(t, item["pending_period"])

	_, err = f.svcP.ResubmitTaskCheckin(ctx, f.pc, checkinID, TaskCheckinWriteInput{Content: "撤回后重交", Version: 2})
	require.NoError(t, err)
	checkAdmin(1, 0, 1)
}

func TestTaskCheckinC5T5TeacherHistoryPaginationAndPermissions(t *testing.T) {
	f := setupC5T1(t)
	ctx := context.Background()
	task := f.createTeacherTask(t, 0, nil, -1, 3)
	out, err := f.svcP.CheckinTask(ctx, f.pc, task.ID, "版本一", 0)
	require.NoError(t, err)
	checkinID := out["id"].(uint64)
	_, err = f.svcT.RespondTask(ctx, f.tc, task.ID, checkinID, domain.TaskRitualSticker, "star", "旧主回应", 0)
	require.NoError(t, err)
	_, err = f.svcT.SupplementResponse(ctx, f.tc, task.ID, checkinID, domain.TaskRitualSticker, "flower", "旧补充回应", 0)
	require.NoError(t, err)
	_, err = f.svcP.UpdateTaskCheckin(ctx, f.pc, checkinID, TaskCheckinWriteInput{Content: "版本二", Version: 1})
	require.NoError(t, err)
	_, err = f.svcP.WithdrawTaskCheckin(ctx, f.pc, checkinID, 2)
	require.NoError(t, err)
	_, err = f.svcP.ResubmitTaskCheckin(ctx, f.pc, checkinID, TaskCheckinWriteInput{Content: "版本四", Version: 3})
	require.NoError(t, err)

	page1, err := f.svcT.ListCheckinRevisionHistory(ctx, f.tc, task.ID, checkinID, pagination.Query{Page: 1, PageSize: 2})
	require.NoError(t, err)
	assert.EqualValues(t, 4, page1.Total)
	assert.Equal(t, 1, page1.Page)
	assert.Equal(t, 2, page1.PageSize)
	require.Len(t, page1.Items, 2)
	assert.EqualValues(t, 1, page1.Items[0].Version)
	assert.Equal(t, domain.TaskCheckInRevisionSubmitted, page1.Items[0].EventType)
	assert.EqualValues(t, 2, page1.Items[1].Version)
	assert.Equal(t, domain.TaskCheckInRevisionModified, page1.Items[1].EventType)
	assert.Equal(t, "C5-T1家长", page1.Items[1].ActorDisplayName)
	require.NotNil(t, page1.Items[1].ResponseSnapshot)
	assert.Equal(t, "旧主回应", page1.Items[1].ResponseSnapshot.Content)
	require.Len(t, page1.Items[1].SupplementsSnapshot, 1)
	assert.Equal(t, "旧补充回应", page1.Items[1].SupplementsSnapshot[0].Content)

	page2, err := f.svcT.ListCheckinRevisionHistory(ctx, f.tc, task.ID, checkinID, pagination.Query{Page: 2, PageSize: 2})
	require.NoError(t, err)
	assert.EqualValues(t, 4, page2.Total)
	require.Len(t, page2.Items, 2)
	assert.EqualValues(t, 3, page2.Items[0].Version)
	assert.Equal(t, domain.TaskCheckInRevisionWithdrawn, page2.Items[0].EventType)
	assert.EqualValues(t, 4, page2.Items[1].Version)
	assert.Equal(t, domain.TaskCheckInRevisionResubmitted, page2.Items[1].EventType)

	require.NoError(t, f.db.Model(&domain.ParentTask{}).Where("id = ?", task.ID).Update("status", 0).Error)
	_, err = f.svcT.ListCheckinRevisionHistory(ctx, f.tc, task.ID, checkinID, pagination.Query{Page: 1, PageSize: 2})
	require.NoError(t, err, "已结束任务的历史仍可读")

	otherTask := f.createTeacherTask(t, 0, nil, -1, 3)
	otherOut, err := f.svcP.CheckinTask(ctx, f.pc, otherTask.ID, "其他提交", 0)
	require.NoError(t, err)
	_, err = f.svcT.ListCheckinRevisionHistory(ctx, f.tc, task.ID, otherOut["id"].(uint64), pagination.Query{Page: 1, PageSize: 2})
	assert.ErrorIs(t, err, ErrTeacherNotFound, "任务与提交不匹配不得泄露历史")

	require.NoError(t, f.db.Create(&domain.Class{
		BaseModel: domain.BaseModel{ID: testC5T1OtherClass}, KindergartenID: testC5T1KG,
		Name: "C5-T5 别班", Grade: "小班", Status: 1,
	}).Error)
	classTask := domain.ParentTask{
		KindergartenID: testC5T1KG, ClassID: testC5T1OtherClass, CreatorID: testC5T1Teacher,
		Title: "C5-T5 别班任务", Frequency: domain.TaskFrequencyDaily,
		StartDate: time.Now().AddDate(0, 0, -1), EndDate: time.Now().AddDate(0, 0, 3), Status: 1,
		RecognitionRitual: domain.TaskRitualSticker, StarScope: domain.TaskStarScopeTask,
	}
	require.NoError(t, f.db.Create(&classTask).Error)
	classCheckin := domain.TaskCheckIn{
		TaskID: classTask.ID, StudentID: testC5T1ChildB, UserID: testC5T1Parent,
		Date: time.Now(), Content: "别班历史", Version: 1,
	}
	require.NoError(t, f.db.Create(&classCheckin).Error)
	_, err = f.svcT.ListCheckinRevisionHistory(ctx, f.tc, classTask.ID, classCheckin.ID, pagination.Query{Page: 1, PageSize: 2})
	assert.ErrorIs(t, err, ErrTeacherNotFound, "别班任务历史不可读")
}

func TestTaskCheckinC5T5ModifiedCountsOnceAndReresponseStartsClean(t *testing.T) {
	f := setupC5T1(t)
	ctx := context.Background()
	task := f.createTeacherTask(t, 0, nil, -1, 3)
	out, err := f.svcP.CheckinTask(ctx, f.pc, task.ID, "修改前内容", 0)
	require.NoError(t, err)
	checkinID := out["id"].(uint64)
	_, err = f.svcT.RespondTask(ctx, f.tc, task.ID, checkinID, domain.TaskRitualSticker, "star", "旧主回应", 0)
	require.NoError(t, err)
	_, err = f.svcT.SupplementResponse(ctx, f.tc, task.ID, checkinID, domain.TaskRitualSticker, "flower", "旧补充回应", 0)
	require.NoError(t, err)
	_, err = f.svcP.UpdateTaskCheckin(ctx, f.pc, checkinID, TaskCheckinWriteInput{Content: "修改后内容", Version: 1})
	require.NoError(t, err)

	stats, err := f.svcT.TaskStats(ctx, f.tc, task.ID)
	require.NoError(t, err)
	assert.EqualValues(t, 1, stats["submission_count"], "修改仍只算一条当前提交")
	assert.EqualValues(t, 1, stats["participant_count"])
	assert.Zero(t, stats["responded_count"], "旧主回应不计入当前已回应")
	assert.EqualValues(t, 1, stats["pending_count"])
	assert.EqualValues(t, 1, stats["unsubmitted_count"])

	list, err := f.svcT.ListTasksFiltered(ctx, f.tc, 1, 20, "")
	require.NoError(t, err)
	item := teacherTaskItem(t, list, task.ID)
	assert.EqualValues(t, 1, item["participant_count"])
	assert.EqualValues(t, 1, item["pending_responses"])
	assert.EqualValues(t, 1, item["pending_period"])

	_, err = f.svcT.RespondTask(ctx, f.tc, task.ID, checkinID, domain.TaskRitualSticker, "heart", "新主回应", 0)
	require.NoError(t, err)
	_, err = f.svcT.SupplementResponse(ctx, f.tc, task.ID, checkinID, domain.TaskRitualSticker, "star", "新补充回应", 0)
	require.NoError(t, err)

	stats, err = f.svcT.TaskStats(ctx, f.tc, task.ID)
	require.NoError(t, err)
	assert.EqualValues(t, 1, stats["submission_count"])
	assert.EqualValues(t, 1, stats["responded_count"])
	assert.Zero(t, stats["pending_count"])

	checkins, err := f.svcT.TaskCheckins(ctx, f.tc, task.ID, "responded")
	require.NoError(t, err)
	items := checkins["list"].([]map[string]any)
	require.Len(t, items, 1)
	assert.EqualValues(t, 2, items[0]["version"])
	assert.EqualValues(t, 2, items[0]["history_total"])
	supplements := items[0]["supplements"].([]map[string]any)
	require.Len(t, supplements, 1)
	assert.Equal(t, "新补充回应", supplements[0]["content"], "重新回应后当前补充回应从空开始")
}

func TestTaskCheckinC5T5StatsScopeIndividualTransferActivityEnded(t *testing.T) {
	f := setupC5T1(t)
	ctx := context.Background()
	require.NoError(t, f.db.Create(&domain.Class{
		BaseModel: domain.BaseModel{ID: testC5T1OtherClass}, KindergartenID: testC5T1KG,
		Name: "C5-T5 转班目标", Grade: "小班", Status: 1,
	}).Error)
	task := f.createTeacherTask(t, 0, nil, -1, 3)
	out, err := f.svcP.CheckinTask(ctx, f.pc, task.ID, "转班前提交", 0)
	require.NoError(t, err)
	_, err = f.svcT.RespondTask(ctx, f.tc, task.ID, out["id"].(uint64), domain.TaskRitualSticker, "star", "已回应", 0)
	require.NoError(t, err)

	stats, err := f.svcT.TaskStats(ctx, f.tc, task.ID)
	require.NoError(t, err)
	assert.EqualValues(t, 2, stats["total_students"])
	assert.EqualValues(t, 1, stats["participant_count"])
	assert.EqualValues(t, 1, stats["unsubmitted_count"])

	require.NoError(t, f.db.Model(&domain.Student{}).Where("id = ?", testC5T1ChildA).
		Update("class_id", testC5T1OtherClass).Error)
	stats, err = f.svcT.TaskStats(ctx, f.tc, task.ID)
	require.NoError(t, err)
	assert.EqualValues(t, 1, stats["total_students"], "转班孩子不再进入当前班分母")
	assert.EqualValues(t, 1, stats["participant_count"], "历史参与事实仍保留")
	assert.EqualValues(t, 1, stats["unsubmitted_count"], "未提交只按当前在读范围计算")

	require.NoError(t, f.db.Model(&domain.ParentTask{}).Where("id = ?", task.ID).
		Updates(map[string]any{"activity_id": "c5-t5-activity", "status": 0}).Error)
	stats, err = f.svcT.TaskStats(ctx, f.tc, task.ID)
	require.NoError(t, err)
	assert.EqualValues(t, 1, stats["submission_count"], "已结束活动任务仍保留历史统计")
	assert.EqualValues(t, 1, stats["responded_count"])

	require.NoError(t, f.db.Model(&domain.Student{}).Where("id = ?", testC5T1ChildA).
		Update("class_id", testC5T1Class).Error)
	individual := f.createTeacherTask(t, testC5T1ChildA, nil, -1, 3)
	individualOut, err := f.svcP.CheckinTask(ctx, f.pc, individual.ID, "个体任务待撤回", 0)
	require.NoError(t, err)
	_, err = f.svcP.WithdrawTaskCheckin(ctx, f.pc, individualOut["id"].(uint64), 1)
	require.NoError(t, err)
	stats, err = f.svcT.TaskStats(ctx, f.tc, individual.ID)
	require.NoError(t, err)
	assert.EqualValues(t, 1, stats["total_students"])
	assert.Zero(t, stats["submission_count"])
	assert.Zero(t, stats["participant_count"])
	assert.EqualValues(t, 1, stats["unsubmitted_count"])

	require.NoError(t, f.db.Model(&domain.Student{}).Where("id = ?", testC5T1ChildA).
		Update("class_id", testC5T1OtherClass).Error)
	stats, err = f.svcT.TaskStats(ctx, f.tc, individual.ID)
	require.NoError(t, err)
	assert.Zero(t, stats["total_students"], "个体目标已转班时分母为 0")
	assert.Zero(t, stats["unsubmitted_count"])
}

func TestTaskCheckinC5T5ConcurrentWithdrawAndTeacherResponse(t *testing.T) {
	f := setupC5T1(t)
	ctx := context.Background()
	task := f.createTeacherTask(t, 0, nil, -1, 3)
	out, err := f.svcP.CheckinTask(ctx, f.pc, task.ID, "并发撤回与回应", 0)
	require.NoError(t, err)
	checkinID := out["id"].(uint64)

	var wg sync.WaitGroup
	errs := make([]error, 2)
	wg.Add(2)
	go func() {
		defer wg.Done()
		_, errs[0] = f.svcP.WithdrawTaskCheckin(ctx, f.pc, checkinID, 1)
	}()
	go func() {
		defer wg.Done()
		_, errs[1] = f.svcT.RespondTask(ctx, f.tc, task.ID, checkinID, domain.TaskRitualSticker, "star", "并发回应", 0)
	}()
	wg.Wait()
	require.NoError(t, errs[0], "撤回必须成功收口")
	if errs[1] != nil {
		assert.ErrorIs(t, errs[1], ErrTaskRespondConflict, "回应只能因撤回/已回应冲突失败")
	}

	var current domain.TaskCheckIn
	require.NoError(t, f.db.First(&current, checkinID).Error)
	assert.NotNil(t, current.WithdrawnAt)
	assert.Zero(t, current.ResponseID, "并发回应不得重新挂到撤回提交")
	assert.EqualValues(t, 2, current.Version)
	var revisions int64
	require.NoError(t, f.db.Model(&domain.TaskCheckInRevision{}).Where("check_in_id = ?", checkinID).Count(&revisions).Error)
	assert.EqualValues(t, 2, revisions, "并发只能追加一条撤回历史")

	page, err := f.svcT.ListCheckinRevisionHistory(ctx, f.tc, task.ID, checkinID, pagination.Query{Page: 1, PageSize: 10})
	require.NoError(t, err)
	require.Len(t, page.Items, 2)
	assert.Equal(t, domain.TaskCheckInRevisionWithdrawn, page.Items[1].EventType)
	if errs[1] == nil {
		require.NotNil(t, page.Items[1].ResponseSnapshot, "回应先落地时，旧回应必须进入撤回历史")
		assert.Equal(t, "并发回应", page.Items[1].ResponseSnapshot.Content)
	}

	stats, err := f.svcT.TaskStats(ctx, f.tc, task.ID)
	require.NoError(t, err)
	assert.Zero(t, stats["submission_count"])
	assert.Zero(t, stats["participant_count"])
	assert.Zero(t, stats["responded_count"])
	assert.Zero(t, stats["pending_count"])
	assert.EqualValues(t, 2, stats["unsubmitted_count"])
}

func TestTaskCheckinC5T5StatsShareReadSnapshotOnWithdraw(t *testing.T) {
	f := setupC5T1(t)
	ctx := context.Background()
	task := f.createTeacherTask(t, 0, nil, -1, 3)
	out, err := f.svcP.CheckinTask(ctx, f.pc, task.ID, "统计快照待撤回", 0)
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
	var blocked atomic.Bool
	const callbackName = "test:c5_t5_pause_stats_count"
	require.NoError(t, f.db.Callback().Query().After("gorm:query").Register(callbackName, func(tx *gorm.DB) {
		sql := strings.ToLower(tx.Statement.SQL.String())
		if tx.Statement.Table == "task_check_ins" && strings.Contains(sql, "count(*)") && blocked.CompareAndSwap(false, true) {
			close(atStats)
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
		data, err := f.svcT.TaskStats(ctx, f.tc, task.ID)
		done <- statsResult{data: data, err: err}
	}()
	select {
	case <-atStats:
	case result := <-done:
		t.Fatalf("统计在形成读快照竞态前返回: %v", result.err)
	case <-time.After(5 * time.Second):
		t.Fatal("统计未进入提交计数查询")
	}

	_, err = f.svcP.WithdrawTaskCheckin(ctx, f.pc, checkinID, 1)
	require.NoError(t, err)
	close(release)
	released = true
	result := <-done
	require.NoError(t, result.err)
	assert.EqualValues(t, 1, result.data["submission_count"], "统计必须整体采用撤回前的快照或撤回后的快照")
	assert.EqualValues(t, 1, result.data["participant_count"])
	assert.Zero(t, result.data["responded_count"])
	assert.EqualValues(t, 1, result.data["pending_count"])
	assert.EqualValues(t, 1, result.data["unsubmitted_count"], "撤回后的未提交数不能混入撤回前快照")

	var persisted domain.TaskCheckIn
	require.NoError(t, f.db.First(&persisted, checkinID).Error)
	assert.NotNil(t, persisted.WithdrawnAt, "并发撤回必须已提交，回归用例不能是空窗口")
}

func TestTaskCheckinC5T5TeacherResponsesPreserveParentUpdatedAt(t *testing.T) {
	f := setupC5T1(t)
	ctx := context.Background()
	task := f.createTeacherTask(t, 0, nil, -1, 3)
	out, err := f.svcP.CheckinTask(ctx, f.pc, task.ID, "家长痕迹时间", 0)
	require.NoError(t, err)
	checkinID := out["id"].(uint64)
	parentTraceAt := time.Date(2026, 1, 2, 3, 4, 5, 123000000, time.UTC)
	require.NoError(t, f.db.Model(&domain.TaskCheckIn{}).Where("id = ?", checkinID).
		UpdateColumn("updated_at", parentTraceAt).Error)

	_, err = f.svcT.RespondTask(ctx, f.tc, task.ID, checkinID, domain.TaskRitualSticker, "star", "主回应", 0)
	require.NoError(t, err)
	var current domain.TaskCheckIn
	require.NoError(t, f.db.First(&current, checkinID).Error)
	assert.NotZero(t, current.ResponseID)
	assert.EqualValues(t, 1, current.Version)
	assert.True(t, current.UpdatedAt.Equal(parentTraceAt), "老师主回应不得刷新家长修改痕迹时间")

	_, err = f.svcT.SupplementResponse(ctx, f.tc, task.ID, checkinID, domain.TaskRitualSticker, "flower", "补充回应", 0)
	require.NoError(t, err)
	require.NoError(t, f.db.First(&current, checkinID).Error)
	assert.True(t, current.UpdatedAt.Equal(parentTraceAt), "老师补充回应不得刷新家长修改痕迹时间")

	_, err = f.svcP.UpdateTaskCheckin(ctx, f.pc, checkinID, TaskCheckinWriteInput{Content: "家长再次修改", Version: 1})
	require.NoError(t, err)
	require.NoError(t, f.db.First(&current, checkinID).Error)
	assert.EqualValues(t, 2, current.Version)
	assert.False(t, current.UpdatedAt.Equal(parentTraceAt), "家长真实修改仍必须刷新 updated_at")

	batchTask := f.createTeacherTask(t, 0, nil, -1, 3)
	childB := *f.pc
	studentB := *f.pc.CurrentStudent
	studentB.ID = testC5T1ChildB
	childB.CurrentStudent = &studentB
	batchOut, err := f.svcP.CheckinTask(ctx, &childB, batchTask.ID, "批量回应痕迹时间", 0)
	require.NoError(t, err)
	batchCheckinID := batchOut["id"].(uint64)
	require.NoError(t, f.db.Model(&domain.TaskCheckIn{}).Where("id = ?", batchCheckinID).
		UpdateColumn("updated_at", parentTraceAt).Error)
	_, err = f.svcT.BatchRespondTask(ctx, f.tc, batchTask.ID, domain.TaskRitualSticker, "star", "批量主回应", 0)
	require.NoError(t, err)
	var batchCurrent domain.TaskCheckIn
	require.NoError(t, f.db.First(&batchCurrent, batchCheckinID).Error)
	assert.NotZero(t, batchCurrent.ResponseID)
	assert.EqualValues(t, 1, batchCurrent.Version)
	assert.True(t, batchCurrent.UpdatedAt.Equal(parentTraceAt), "老师批量回应不得刷新家长修改痕迹时间")
}

func TestTaskCheckinC5T5ConcurrentBatchResponseSkipsWithdrawn(t *testing.T) {
	f := setupC5T1(t)
	ctx := context.Background()
	task := f.createTeacherTask(t, 0, nil, -1, 3)
	out, err := f.svcP.CheckinTask(ctx, f.pc, task.ID, "并发撤回孩子", 0)
	require.NoError(t, err)
	withdrawnID := out["id"].(uint64)
	childB := *f.pc
	studentB := *f.pc.CurrentStudent
	studentB.ID = testC5T1ChildB
	childB.CurrentStudent = &studentB
	out, err = f.svcP.CheckinTask(ctx, &childB, task.ID, "并发有效孩子", 0)
	require.NoError(t, err)
	activeID := out["id"].(uint64)

	var wg sync.WaitGroup
	errs := make([]error, 2)
	wg.Add(2)
	go func() {
		defer wg.Done()
		_, errs[0] = f.svcP.WithdrawTaskCheckin(ctx, f.pc, withdrawnID, 1)
	}()
	go func() {
		defer wg.Done()
		_, errs[1] = f.svcT.BatchRespondTask(ctx, f.tc, task.ID, domain.TaskRitualSticker, "star", "并发批量回应", 0)
	}()
	wg.Wait()
	require.NoError(t, errs[0])
	require.NoError(t, errs[1], "仍有有效孩子待回应时批量回应必须成功")

	var withdrawn, active domain.TaskCheckIn
	require.NoError(t, f.db.First(&withdrawn, withdrawnID).Error)
	require.NoError(t, f.db.First(&active, activeID).Error)
	assert.NotNil(t, withdrawn.WithdrawnAt)
	assert.Zero(t, withdrawn.ResponseID)
	assert.Nil(t, active.WithdrawnAt)
	assert.NotZero(t, active.ResponseID)

	stats, err := f.svcT.TaskStats(ctx, f.tc, task.ID)
	require.NoError(t, err)
	assert.EqualValues(t, 1, stats["submission_count"])
	assert.EqualValues(t, 1, stats["participant_count"])
	assert.EqualValues(t, 1, stats["responded_count"])
	assert.Zero(t, stats["pending_count"])
	assert.EqualValues(t, 1, stats["unsubmitted_count"])
}

func TestTaskCheckinC5T5TeacherHistoryRejectsCrossTenantAndDeleted(t *testing.T) {
	f := setupC5T1(t)
	ctx := context.Background()
	const (
		foreignKG    uint64 = 995401
		foreignClass uint64 = 995402
	)
	require.NoError(t, f.db.Create(&domain.Kindergarten{BaseModel: domain.BaseModel{ID: foreignKG}, Name: "C5-T5 外园"}).Error)
	require.NoError(t, f.db.Create(&domain.Class{
		BaseModel: domain.BaseModel{ID: foreignClass}, KindergartenID: foreignKG,
		Name: "C5-T5 外园班级", Grade: "小班", Status: 1,
	}).Error)
	foreignTask := domain.ParentTask{
		KindergartenID: foreignKG, ClassID: foreignClass, CreatorID: testC5T1Teacher,
		Title: "C5-T5 外园任务", Frequency: domain.TaskFrequencyDaily,
		StartDate: time.Now().AddDate(0, 0, -1), EndDate: time.Now().AddDate(0, 0, 3), Status: 1,
		RecognitionRitual: domain.TaskRitualSticker, StarScope: domain.TaskStarScopeTask,
	}
	require.NoError(t, f.db.Create(&foreignTask).Error)
	foreignCheckin := domain.TaskCheckIn{
		TaskID: foreignTask.ID, StudentID: testC5T1ChildB, UserID: testC5T1Parent,
		Date: time.Now(), Content: "外园历史", Version: 1,
	}
	require.NoError(t, f.db.Create(&foreignCheckin).Error)
	t.Cleanup(func() {
		require.NoError(t, f.db.Unscoped().Where("id = ?", foreignCheckin.ID).Delete(&domain.TaskCheckIn{}).Error)
		require.NoError(t, f.db.Unscoped().Where("id = ?", foreignTask.ID).Delete(&domain.ParentTask{}).Error)
		require.NoError(t, f.db.Unscoped().Where("id = ?", foreignClass).Delete(&domain.Class{}).Error)
		require.NoError(t, f.db.Unscoped().Where("id = ?", foreignKG).Delete(&domain.Kindergarten{}).Error)
	})

	_, err := f.svcT.ListCheckinRevisionHistory(ctx, f.tc, foreignTask.ID, foreignCheckin.ID, pagination.Query{Page: 1, PageSize: 2})
	assert.ErrorIs(t, err, ErrTeacherNotFound, "跨园历史不得泄露")

	task := f.createTeacherTask(t, 0, nil, -1, 3)
	out, err := f.svcP.CheckinTask(ctx, f.pc, task.ID, "删除任务历史", 0)
	require.NoError(t, err)
	require.NoError(t, f.db.Where("id = ?", task.ID).Delete(&domain.ParentTask{}).Error)
	_, err = f.svcT.ListCheckinRevisionHistory(ctx, f.tc, task.ID, out["id"].(uint64), pagination.Query{Page: 1, PageSize: 2})
	assert.ErrorIs(t, err, ErrTeacherNotFound, "已删除任务历史不可读")
}

func TestTaskCheckinC5T5FeedbackSummaryExcludesWithdrawn(t *testing.T) {
	f := setupC5T1(t)
	ctx := context.Background()
	task := f.createTeacherTask(t, 0, nil, -1, 3)
	out, err := f.svcP.CheckinTask(ctx, f.pc, task.ID, "反馈统计提交", 0)
	require.NoError(t, err)
	checkinID := out["id"].(uint64)
	responseOut, err := f.svcT.RespondTask(ctx, f.tc, task.ID, checkinID, domain.TaskRitualSticker, "star", "主回应", 0)
	require.NoError(t, err)
	responseID := responseOut["id"].(uint64)
	baseline := 1
	require.NoError(t, f.db.Model(&domain.TaskResponse{}).Where("id = ?", responseID).Update("notify_target_count", baseline).Error)
	require.NoError(t, f.db.Create(&domain.TaskResponseReaction{
		KindergartenID: testC5T1KG, ResponseID: responseID, UserID: testC5T1Parent,
		Reaction: domain.TaskReactionReceived,
	}).Error)

	before, err := f.svcT.TaskFeedbackSummary(ctx, f.tc, task.ID)
	require.NoError(t, err)
	assert.Equal(t, "100%", before["feedback_coverage"])
	assert.Equal(t, 1, before["feedback_counts"].(map[string]any)["pairs"])

	_, err = f.svcP.WithdrawTaskCheckin(ctx, f.pc, checkinID, 1)
	require.NoError(t, err)
	after, err := f.svcT.TaskFeedbackSummary(ctx, f.tc, task.ID)
	require.NoError(t, err)
	assert.Nil(t, after["feedback_coverage"], "撤回提交的旧回应不得进入当前反馈分母")
	assert.Equal(t, 0, after["feedback_counts"].(map[string]any)["pairs"])
	assert.Empty(t, after["children"], "撤回条不得进入当前按孩子反馈统计")
}

func TestTaskCheckinC5T5CheckinsShareReadSnapshot(t *testing.T) {
	f := setupC5T1(t)
	ctx := context.Background()
	task := f.createTeacherTask(t, 0, nil, -1, 3)
	out, err := f.svcP.CheckinTask(ctx, f.pc, task.ID, "读快照版本一", 0)
	require.NoError(t, err)
	checkinID := out["id"].(uint64)

	atCheckins := make(chan struct{})
	release := make(chan struct{})
	released := false
	defer func() {
		if !released {
			close(release)
		}
	}()
	var blocked atomic.Bool
	const callbackName = "test:c5_t5_pause_checkins_read"
	require.NoError(t, f.db.Callback().Query().After("gorm:query").Register(callbackName, func(tx *gorm.DB) {
		sql := tx.Statement.SQL.String()
		if tx.Statement.Table == "task_check_ins" && strings.Contains(sql, "ORDER BY created_at DESC") && blocked.CompareAndSwap(false, true) {
			close(atCheckins)
			<-release
		}
	}))
	t.Cleanup(func() { _ = f.db.Callback().Query().Remove(callbackName) })

	type checkinsResult struct {
		data map[string]any
		err  error
	}
	done := make(chan checkinsResult, 1)
	go func() {
		data, err := f.svcT.TaskCheckins(ctx, f.tc, task.ID, "")
		done <- checkinsResult{data: data, err: err}
	}()
	select {
	case <-atCheckins:
	case result := <-done:
		t.Fatalf("提交列表在形成读快照竞态前返回: %v", result.err)
	case <-time.After(5 * time.Second):
		t.Fatal("提交列表未进入提交查询")
	}

	_, err = f.svcP.WithdrawTaskCheckin(ctx, f.pc, checkinID, 1)
	require.NoError(t, err)
	close(release)
	released = true
	result := <-done
	require.NoError(t, result.err)
	items := result.data["list"].([]map[string]any)
	require.Len(t, items, 1)
	item := items[0]
	history := item["history_summary"].([]TaskCheckInHistoryItem)
	require.NotEmpty(t, history)
	assert.EqualValues(t, item["version"], history[0].Version, "提交版本与最近历史必须来自同一快照")
	assert.EqualValues(t, item["version"], item["history_total"], "历史总数必须与提交版本一致")
	assert.Equal(t, item["content"], history[0].Content, "当前内容与最近历史内容必须一致")

	var persisted domain.TaskCheckIn
	require.NoError(t, f.db.First(&persisted, checkinID).Error)
	assert.NotNil(t, persisted.WithdrawnAt, "并发写入必须已提交，回归用例不能是空窗口")
}

func TestTaskCheckinC5T5CheckinsLoadHistoryInOneQuery(t *testing.T) {
	f := setupC5T1(t)
	ctx := context.Background()
	task := f.createTeacherTask(t, 0, nil, -1, 3)
	out, err := f.svcP.CheckinTask(ctx, f.pc, task.ID, "批量历史孩子一", 0)
	require.NoError(t, err)
	require.NotZero(t, out["id"])
	childB := *f.pc
	studentB := *f.pc.CurrentStudent
	studentB.ID = testC5T1ChildB
	childB.CurrentStudent = &studentB
	_, err = f.svcP.CheckinTask(ctx, &childB, task.ID, "批量历史孩子二", 0)
	require.NoError(t, err)
	_, err = f.svcT.BatchRespondTask(ctx, f.tc, task.ID, domain.TaskRitualSticker, "star", "批量历史主回应", 0)
	require.NoError(t, err)

	counter := &clpSQLLogger{Interface: gormlogger.Default.LogMode(gormlogger.Silent)}
	originalDB := f.svcT.db
	f.svcT.db = f.db.Session(&gorm.Session{Logger: counter})
	t.Cleanup(func() { f.svcT.db = originalDB })

	data, err := f.svcT.TaskCheckins(ctx, f.tc, task.ID, "responded")
	require.NoError(t, err)
	items := data["list"].([]map[string]any)
	require.Len(t, items, 2)
	assert.Equal(t, 1, counter.countContaining("ROW_NUMBER() OVER"), "整页历史摘要必须一次窗口查询，不得按提交 N+1")
	assert.Equal(t, 1, counter.countContaining("FROM `task_responses` WHERE"), "整页主回应必须一次批量查询，不得按提交 N+1")
	assert.Zero(t, counter.countContaining("FROM `task_responses` WHERE id ="), "不得逐条读取主回应")
	for _, item := range items {
		response, ok := item["response"].(map[string]any)
		require.True(t, ok, "已回应提交必须保留主回应字段")
		assert.Equal(t, "批量历史主回应", response["content"])
	}
}
