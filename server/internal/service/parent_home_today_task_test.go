package service

// G-38 / W2-3：首页 today_task（今晚一件事）的选任务口径与降级。
//
// 首页卡片不再额外调 GET /parent/tasks，数据全部来自 overview.today_summary.today_task；
// 这里用真实 MySQL 钉住「未提交优先、否则最新已提交」以及按当前孩子隔离，
// 复用 B3 夹具（task_notify_test.go）走老师真实创建 / 家长真实提交路径。

import (
	"context"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"kindergarten-server/internal/domain"
	"kindergarten-server/internal/repository"
)

func overviewTodaySummary(t *testing.T, overview map[string]any) map[string]any {
	t.Helper()
	summary, ok := overview["today_summary"].(map[string]any)
	require.True(t, ok, "today_summary 必须是对象")
	return summary
}

func overviewTodayTask(t *testing.T, overview map[string]any) map[string]any {
	t.Helper()
	summary := overviewTodaySummary(t, overview)
	raw, ok := summary["today_task"]
	require.True(t, ok, "today_task 键必须存在")
	if raw == nil {
		return nil
	}
	task, ok := raw.(map[string]any)
	require.True(t, ok, "today_task 必须是对象或 null")
	return task
}

// TC-PRN-HOME-008（后端半）：未提交优先；全部已提交时取最新已提交；字段口径正确。
func TestParentHomeOverview_TodayTaskSelection(t *testing.T) {
	f := setupB3(t)
	ctx := context.Background()

	oldID := f.createTask(t, 0, "B3 今晚任务-先创建")["id"].(uint64)
	newID := f.createTask(t, 0, "B3 今晚任务-后创建")["id"].(uint64)

	// 最新任务已提交、较早任务未提交：必须优先未提交的较早任务。
	_, err := f.svcP.CheckinTask(ctx, f.pcA1, newID, "先交新的", 0)
	require.NoError(t, err)

	overview, err := f.svcP.HomeOverview(ctx, f.pcA1)
	require.NoError(t, err)
	summary := overviewTodaySummary(t, overview)
	task := overviewTodayTask(t, overview)
	require.NotNil(t, task, "存在 active 任务时 today_task 不能为 null")
	assert.EqualValues(t, 1, summary["pending_tasks"])
	assert.EqualValues(t, oldID, task["id"], "未提交任务优先于已提交任务")
	assert.Equal(t, "B3 今晚任务-先创建", task["title"])
	assert.Equal(t, "B3 学习关联", task["learning_link"])
	assert.EqualValues(t, 1, task["status"], "进行中任务 status 恒为 1")
	assert.Equal(t, time.Now().In(shanghaiLoc()).AddDate(0, 0, 7).Format("2006-01-02"), task["end_date"])
	assert.Equal(t, false, task["submitted_current_period"])
	assert.Equal(t, false, task["responded"])
	assert.Nil(t, task["submitted_at"], "未提交时 submitted_at 必须为 null")

	// 补交较早任务后全部已提交：取最新已提交（后创建的那条）。
	_, err = f.svcP.CheckinTask(ctx, f.pcA1, oldID, "补交旧的", 0)
	require.NoError(t, err)

	overview, err = f.svcP.HomeOverview(ctx, f.pcA1)
	require.NoError(t, err)
	summary = overviewTodaySummary(t, overview)
	task = overviewTodayTask(t, overview)
	require.NotNil(t, task)
	assert.EqualValues(t, 0, summary["pending_tasks"])
	assert.EqualValues(t, newID, task["id"], "全部已提交时取最新的已提交任务")
	assert.Equal(t, true, task["submitted_current_period"])
	assert.Equal(t, false, task["responded"])
	submittedAt, ok := task["submitted_at"].(string)
	require.True(t, ok, "已提交时 submitted_at 必须是 RFC3339 字符串")
	_, err = time.Parse(time.RFC3339, submittedAt)
	require.NoError(t, err)

	// 老师主回应关闭当前周期提交：responded 与任务列表同口径（response_id > 0）。
	resp := domain.TaskResponse{
		KindergartenID: testB3KG, TaskID: newID, TeacherID: testB3Teacher,
		Ritual: domain.TaskRitualSticker, ResponseType: domain.TaskResponsePeriod,
	}
	require.NoError(t, f.db.Create(&resp).Error)
	require.NoError(t, f.db.Model(&domain.TaskCheckIn{}).
		Where("task_id = ? AND student_id = ?", newID, testB3StudentA1).
		Update("response_id", resp.ID).Error)

	overview, err = f.svcP.HomeOverview(ctx, f.pcA1)
	require.NoError(t, err)
	task = overviewTodayTask(t, overview)
	require.NotNil(t, task)
	assert.EqualValues(t, newID, task["id"])
	assert.Equal(t, true, task["responded"], "主回应已关闭时 responded=true")
}

// 无进行中任务：today_task 为 null，pending_tasks 为 0。
func TestParentHomeOverview_TodayTaskNullWithoutActiveTasks(t *testing.T) {
	f := setupB3(t)
	ctx := context.Background()

	// 已结束与未开始都不算 active。
	f.rawTask(t, testB3Class, 0, "B3 昨晚结束", string(domain.TaskFrequencyDaily), -5, -1)
	f.rawTask(t, testB3Class, 0, "B3 明天开始", string(domain.TaskFrequencyDaily), 1, 3)

	overview, err := f.svcP.HomeOverview(ctx, f.pcA1)
	require.NoError(t, err)
	summary := overviewTodaySummary(t, overview)
	assert.EqualValues(t, 0, summary["pending_tasks"])
	_, ok := summary["today_task"]
	assert.True(t, ok, "无 active 任务时 today_task 键仍须存在")
	assert.Nil(t, summary["today_task"])
}

// 多孩 / 个体任务隔离：个体任务只出现在目标孩子的 overview；班级任务按各自提交态独立。
func TestParentHomeOverview_TodayTaskScopedPerStudent(t *testing.T) {
	f := setupB3(t)
	ctx := context.Background()

	individualA2 := f.createTask(t, testB3StudentA2, "B3 只发给 A2")["id"].(uint64)

	overviewA1, err := f.svcP.HomeOverview(ctx, f.pcA1)
	require.NoError(t, err)
	assert.Nil(t, overviewTodayTask(t, overviewA1), "别的孩子的个体任务不得出现在 A1 首页")
	assert.EqualValues(t, 0, overviewTodaySummary(t, overviewA1)["pending_tasks"])

	overviewA2, err := f.svcP.HomeOverview(ctx, f.pcA2)
	require.NoError(t, err)
	taskA2 := overviewTodayTask(t, overviewA2)
	require.NotNil(t, taskA2)
	assert.EqualValues(t, individualA2, taskA2["id"])

	// 班级任务对两个孩子都可见，但提交态按各自 check-in 独立。
	classTask := f.createTask(t, 0, "B3 班级共同任务")["id"].(uint64)
	_, err = f.svcP.CheckinTask(ctx, f.pcA1, classTask, "A1 先交", 0)
	require.NoError(t, err)

	overviewA1, err = f.svcP.HomeOverview(ctx, f.pcA1)
	require.NoError(t, err)
	taskA1 := overviewTodayTask(t, overviewA1)
	require.NotNil(t, taskA1)
	assert.EqualValues(t, classTask, taskA1["id"], "A1 的班级任务已提交且无其他未提交任务")
	assert.Equal(t, true, taskA1["submitted_current_period"])

	overviewA2, err = f.svcP.HomeOverview(ctx, f.pcA2)
	require.NoError(t, err)
	taskA2 = overviewTodayTask(t, overviewA2)
	require.NotNil(t, taskA2)
	assert.EqualValues(t, classTask, taskA2["id"], "A2 视角下班级任务仍未提交，且是最新的未提交任务")
	assert.Equal(t, false, taskA2["submitted_current_period"], "提交态按各自 check-in 独立")
}

// 查询失败降级：HomeOverview 仍返回对象，pending_tasks=0、today_task=null，不把首页打成 500。
func TestParentHomeOverview_TodayTaskDegradesOnQueryFailure(t *testing.T) {
	f := setupB3(t)
	ctx := context.Background()

	broken := openTaskB1DB(t)
	sqlDB, err := broken.DB()
	require.NoError(t, err)
	require.NoError(t, sqlDB.Close())

	svc := NewParentPortalService(broken,
		repository.NewParentRepo(broken), repository.NewUserRoleRepo(broken),
		repository.NewStudentRepo(broken), repository.NewClassRepo(broken),
		nil, nil, repository.NewNoticeRepo(broken))

	_, _, err = todayTaskState(ctx, broken, f.pcA1, time.Now().In(shanghaiLoc()))
	assert.Error(t, err, "底层查询失败必须上报，不能伪装成没有任务")

	overview, err := svc.HomeOverview(ctx, f.pcA1)
	require.NoError(t, err, "待办查询失败不能让整个首页 500")
	summary := overviewTodaySummary(t, overview)
	assert.Equal(t, "unknown", summary["attendance_status"])
	assert.Equal(t, "出勤状态暂不可用", summary["attendance_label"])
	assert.Empty(t, summary["arrive_time"])
	assert.EqualValues(t, 0, summary["pending_tasks"], "查询失败时计数降级为 0")
	_, ok := summary["today_task"]
	assert.True(t, ok, "降级时 today_task 键仍须存在")
	assert.Nil(t, summary["today_task"])
}
