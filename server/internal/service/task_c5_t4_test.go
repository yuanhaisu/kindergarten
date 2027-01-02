package service

import (
	"context"
	"fmt"
	"strings"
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

// C5-T4（#281）：家长读字段、主回应未读与版本历史 HTTP 的服务层验证。
// 所有用例沿用 C5 真实 MySQL 夹具，不用内存桩替代租户、孩子与读标记隔离。
const testC5T4CoParent uint64 = 995309

func setupC5T4(t *testing.T) *c5T1Fixture {
	t.Helper()
	f := setupC5T1(t)
	t.Cleanup(func() {
		require.NoError(t, f.db.Transaction(func(tx *gorm.DB) error {
			for _, step := range []struct {
				name string
				err  error
			}{
				{"messages", tx.Unscoped().Where("user_id = ?", testC5T4CoParent).Delete(&domain.Message{}).Error},
				{"operation_logs", tx.Unscoped().Where("user_id = ?", testC5T4CoParent).Delete(&domain.OperationLog{}).Error},
				{"student_parents", tx.Unscoped().Where("user_id = ?", testC5T4CoParent).Delete(&domain.StudentParent{}).Error},
				{"co_parent", tx.Unscoped().Where("id = ?", testC5T4CoParent).Delete(&domain.User{}).Error},
			} {
				if step.err != nil {
					return fmt.Errorf("delete %s: %w", step.name, step.err)
				}
			}
			return nil
		}), "C5-T4 共同家长 fixture 清理失败")
	})
	require.NoError(t, f.db.Unscoped().Create(&domain.User{
		BaseModel: domain.BaseModel{ID: testC5T4CoParent}, Nickname: "C5-T4共同家长",
		Phone: "13900009504", PasswordHash: "x",
	}).Error)
	require.NoError(t, f.db.Unscoped().Create(&domain.StudentParent{
		StudentID: testC5T1ChildA, UserID: testC5T4CoParent, Relation: domain.RelationFather,
	}).Error)
	return f
}

func c5T4ParentCtx(userID, studentID uint64) *ParentPortalContext {
	return &ParentPortalContext{
		UserID: userID, KindergartenID: testC5T1KG,
		CurrentStudent: &domain.Student{
			SoftDeleteModel: domain.SoftDeleteModel{BaseModel: domain.BaseModel{ID: studentID}},
			ClassID:         testC5T1Class,
		},
	}
}

func c5T4ListTask(t *testing.T, f *c5T1Fixture, taskID uint64) map[string]any {
	t.Helper()
	out, err := f.svcP.ListTasksFiltered(context.Background(), f.pc, ParentTaskListFilter{Scope: "all"}, 1, 50)
	require.NoError(t, err)
	for _, item := range out["list"].([]map[string]any) {
		if item["id"] == taskID {
			return item
		}
	}
	t.Fatalf("task %d not found in parent list", taskID)
	return nil
}

func TestTaskCheckinC5T4ListAndDetailReadFields(t *testing.T) {
	f := setupC5T4(t)
	ctx := context.Background()
	require.NoError(t, f.db.Model(&domain.User{}).Where("id = ?", testC5T1Teacher).
		Update("avatar", "https://cdn.example.com/teacher/c5.jpg").Error)
	task := f.createTeacherTask(t, 0, nil, -1, 3)
	emptyItem := c5T4ListTask(t, f, task.ID)
	assert.Nil(t, emptyItem["current_checkin"])
	assert.Equal(t, false, emptyItem["can_modify"])
	assert.Equal(t, false, emptyItem["can_withdraw"])
	assert.Equal(t, false, emptyItem["has_unread_response"])
	emptyDetail, err := f.svcP.GetTask(ctx, f.pc, task.ID)
	require.NoError(t, err)
	assert.Nil(t, emptyDetail["current_checkin"])
	assert.Equal(t, false, emptyDetail["can_modify"])
	assert.Equal(t, false, emptyDetail["can_withdraw"])
	assert.EqualValues(t, 0, emptyDetail["history_total"])
	assert.Empty(t, emptyDetail["history_summary"])

	out, err := f.svcP.CheckinTask(ctx, f.pc, task.ID, "第一次记录", 0)
	require.NoError(t, err)
	checkinID := out["id"].(uint64)
	_, err = f.svcT.RespondTask(ctx, f.tc, task.ID, checkinID, domain.TaskRitualSticker, "star", "主回应", 0)
	require.NoError(t, err)

	item := c5T4ListTask(t, f, task.ID)
	creator := item["creator"].(map[string]any)
	assert.Equal(t, testC5T1Teacher, creator["id"])
	assert.Equal(t, "C5-T1老师", creator["nickname"])
	assert.Equal(t, "https://cdn.example.com/teacher/c5.jpg", creator["avatar"])
	assert.Equal(t, true, item["can_modify"])
	assert.Equal(t, true, item["can_withdraw"])
	assert.Equal(t, true, item["has_unread_response"])
	assert.Equal(t, false, item["has_unread_supplement"])
	assert.NotContains(t, item, "history_summary", "列表只返回摘要，不返回完整历史")
	assert.NotContains(t, item, "responses", "列表不返回完整回应")
	summary := item["current_checkin"].(map[string]any)
	assert.Equal(t, checkinID, summary["id"])
	assert.EqualValues(t, 1, summary["version"])
	assert.Equal(t, false, summary["withdrawn"])
	assert.Nil(t, summary["withdrawn_at"])
	assert.NotEmpty(t, summary["created_at"])
	assert.NotEmpty(t, summary["updated_at"])

	detail, err := f.svcP.GetTask(ctx, f.pc, task.ID)
	require.NoError(t, err)
	assert.Equal(t, testC5T1Teacher, detail["creator"].(map[string]any)["id"])
	assert.Equal(t, true, detail["can_modify"])
	assert.Equal(t, true, detail["can_withdraw"])
	assert.Equal(t, true, detail["has_unread_response"])
	current := detail["current_checkin"].(map[string]any)
	assert.Equal(t, checkinID, current["id"])
	assert.Equal(t, "第一次记录", current["content"])
	assert.EqualValues(t, 1, current["version"])
	assert.Equal(t, false, current["withdrawn"])
	assert.NotEmpty(t, current["created_at"])
	assert.NotEmpty(t, current["updated_at"])
	assert.Equal(t, current["date"], summary["date"])
	assert.Equal(t, current["created_at"], summary["created_at"])
	assert.Equal(t, current["updated_at"], summary["updated_at"])
	assert.Equal(t, current["response_id"], summary["response_id"])
	assert.EqualValues(t, 1, detail["history_total"])
	history := detail["history_summary"].([]TaskCheckInHistoryItem)
	require.Len(t, history, 1)
	assert.EqualValues(t, 1, history[0].Version)
	assert.Equal(t, domain.TaskCheckInRevisionSubmitted, history[0].EventType)
	assert.Equal(t, "我", history[0].ActorDisplayName)
}

func TestTaskCheckinC5T4UnreadUsesCurrentResponseIDForLegacyRows(t *testing.T) {
	f := setupC5T4(t)
	ctx := context.Background()
	task := f.createTeacherTask(t, 0, nil, -1, 3)
	response := domain.TaskResponse{
		KindergartenID: testC5T1KG, TaskID: task.ID, TeacherID: testC5T1Teacher,
		Ritual: domain.TaskRitualSticker, StickerKey: "star", Content: "存量主回应",
		ResponseType: domain.TaskResponseSingle,
	}
	require.NoError(t, f.db.Create(&response).Error)
	checkin := domain.TaskCheckIn{
		TaskID: task.ID, StudentID: testC5T1ChildA, UserID: testC5T1Parent,
		Date: time.Now().In(shanghaiLoc()), Content: "存量提交", Version: 1, ResponseID: response.ID,
	}
	require.NoError(t, f.db.Create(&checkin).Error)

	item := c5T4ListTask(t, f, task.ID)
	assert.Equal(t, true, item["has_unread_response"], "主回应未读必须直接兼容存量 response_id")
	detail, err := f.svcP.GetTask(ctx, f.pc, task.ID)
	require.NoError(t, err)
	assert.Equal(t, true, detail["has_unread_response"])
	assert.EqualValues(t, 0, detail["history_total"], "未回填历史的存量行也不能伪造 revision")
}

func TestTaskCheckinC5T4WithdrawnAndResubmittedReadState(t *testing.T) {
	f := setupC5T4(t)
	ctx := context.Background()
	task := f.createTeacherTask(t, 0, nil, -1, 3)
	out, err := f.svcP.CheckinTask(ctx, f.pc, task.ID, "待撤回内容", 0)
	require.NoError(t, err)
	checkinID := out["id"].(uint64)
	_, err = f.svcT.RespondTask(ctx, f.tc, task.ID, checkinID, domain.TaskRitualSticker, "star", "旧主回应", 0)
	require.NoError(t, err)
	_, err = f.svcT.SupplementResponse(ctx, f.tc, task.ID, checkinID, domain.TaskRitualSticker, "flower", "旧补充回应", 0)
	require.NoError(t, err)
	_, err = f.svcP.WithdrawTaskCheckin(ctx, f.pc, checkinID, 1)
	require.NoError(t, err)

	item := c5T4ListTask(t, f, task.ID)
	assert.Equal(t, false, item["checked_in_today"])
	assert.Equal(t, false, item["submitted_current_period"])
	assert.Equal(t, false, item["responded"])
	assert.Equal(t, false, item["can_modify"])
	assert.Equal(t, false, item["can_withdraw"])
	assert.Equal(t, false, item["has_unread_response"])
	assert.Equal(t, false, item["has_unread_supplement"])
	withdrawnSummary := item["current_checkin"].(map[string]any)
	assert.EqualValues(t, 2, withdrawnSummary["version"])
	assert.Equal(t, true, withdrawnSummary["withdrawn"])
	assert.NotNil(t, withdrawnSummary["withdrawn_at"])

	detail, err := f.svcP.GetTask(ctx, f.pc, task.ID)
	require.NoError(t, err)
	assert.Equal(t, false, detail["checked_in_today"])
	assert.Equal(t, false, detail["submitted_current_period"])
	assert.Equal(t, false, detail["responded"])
	assert.Empty(t, detail["responses"], "撤回后旧主回应不再当前展示")
	assert.EqualValues(t, 2, detail["history_total"])
	history := detail["history_summary"].([]TaskCheckInHistoryItem)
	require.Len(t, history, 2)
	assert.Equal(t, domain.TaskCheckInRevisionWithdrawn, history[0].EventType)
	require.NotNil(t, history[0].ResponseSnapshot)
	assert.Equal(t, "旧主回应", history[0].ResponseSnapshot.Content)
	require.Len(t, history[0].SupplementsSnapshot, 1)
	assert.Equal(t, "旧补充回应", history[0].SupplementsSnapshot[0].Content)

	page, err := f.svcP.ListCheckinRevisionHistory(ctx, f.pc, checkinID, pagination.Query{Page: 1, PageSize: 10})
	require.NoError(t, err)
	require.Len(t, page.Items, 2)
	assert.Equal(t, "旧补充回应", page.Items[1].SupplementsSnapshot[0].Content, "历史必须读 revision 快照")

	_, err = f.svcP.ResubmitTaskCheckin(ctx, f.pc, checkinID, TaskCheckinWriteInput{Content: "重交内容", Version: 2})
	require.NoError(t, err)
	detail, err = f.svcP.GetTask(ctx, f.pc, task.ID)
	require.NoError(t, err)
	current := detail["current_checkin"].(map[string]any)
	assert.EqualValues(t, 3, current["version"])
	assert.Equal(t, false, current["withdrawn"])
	assert.Nil(t, current["withdrawn_at"])
	assert.Equal(t, true, detail["can_modify"])
	assert.Equal(t, true, detail["can_withdraw"])
	assert.Equal(t, false, detail["has_unread_response"])
	assert.Empty(t, detail["responses"])
	assert.EqualValues(t, 3, detail["history_total"])
	resubmittedHistory := detail["history_summary"].([]TaskCheckInHistoryItem)
	require.Len(t, resubmittedHistory, 3)
	assert.EqualValues(t, 3, resubmittedHistory[0].Version)
	assert.EqualValues(t, 1, resubmittedHistory[2].Version)

	_, err = f.svcT.RespondTask(ctx, f.tc, task.ID, checkinID, domain.TaskRitualSticker, "star", "新主回应", 0)
	require.NoError(t, err)
	_, err = f.svcT.SupplementResponse(ctx, f.tc, task.ID, checkinID, domain.TaskRitualSticker, "heart", "新补充回应", 0)
	require.NoError(t, err)
	detail, err = f.svcP.GetTask(ctx, f.pc, task.ID)
	require.NoError(t, err)
	responses := detail["responses"].([]map[string]any)
	require.Len(t, responses, 1)
	supplements := responses[0]["supplements"].([]map[string]any)
	require.Len(t, supplements, 1)
	assert.Equal(t, "新补充回应", supplements[0]["content"], "旧补充不得重新挂到新主回应")
}

func TestTaskCheckinC5T4UnreadIsolationSameSecondAndEndedTask(t *testing.T) {
	f := setupC5T4(t)
	ctx := context.Background()
	task := f.createTeacherTask(t, 0, nil, -1, 3)
	out, err := f.svcP.CheckinTask(ctx, f.pc, task.ID, "孩子A的记录", 0)
	require.NoError(t, err)
	checkinID := out["id"].(uint64)
	responseOut, err := f.svcT.RespondTask(ctx, f.tc, task.ID, checkinID, domain.TaskRitualSticker, "star", "主回应", 0)
	require.NoError(t, err)
	var main domain.TaskResponse
	require.NoError(t, f.db.First(&main, responseOut["id"]).Error)
	require.NoError(t, f.db.Create(&domain.TaskReadMark{
		KindergartenID: testC5T1KG, TaskID: task.ID, UserID: testC5T1Parent,
		StudentID: testC5T1ChildA, LastReadAt: &main.CreatedAt,
	}).Error)

	detail, err := f.svcP.GetTask(ctx, f.pc, task.ID)
	require.NoError(t, err)
	assert.Equal(t, true, detail["has_unread_response"], "主回应与读标记同秒仍算未读")
	coParent := c5T4ParentCtx(testC5T4CoParent, testC5T1ChildA)
	detailCo, err := f.svcP.GetTask(ctx, coParent, task.ID)
	require.NoError(t, err)
	assert.Equal(t, true, detailCo["has_unread_response"], "共同家长拥有独立读状态")

	supplementOut, err := f.svcT.SupplementResponse(ctx, f.tc, task.ID, checkinID, domain.TaskRitualSticker, "flower", "补充回应", 0)
	require.NoError(t, err)
	var supplement domain.TaskResponse
	require.NoError(t, f.db.First(&supplement, supplementOut["id"]).Error)
	require.NoError(t, f.db.Model(&domain.TaskReadMark{}).
		Where("task_id = ? AND user_id = ? AND student_id = ?", task.ID, testC5T1Parent, testC5T1ChildA).
		Update("last_read_at", supplement.CreatedAt).Error)
	detail, err = f.svcP.GetTask(ctx, f.pc, task.ID)
	require.NoError(t, err)
	assert.Equal(t, true, detail["has_unread_supplement"], "补充回应与读标记同秒仍算未读")
	assert.Equal(t, false, detail["has_unread_response"], "读标记晚于主回应时主回应已读")

	_, err = f.svcP.MarkTaskRead(ctx, f.pc, task.ID)
	require.NoError(t, err)
	detail, err = f.svcP.GetTask(ctx, f.pc, task.ID)
	require.NoError(t, err)
	assert.Equal(t, false, detail["has_unread_response"])
	assert.Equal(t, false, detail["has_unread_supplement"])
	detailCo, err = f.svcP.GetTask(ctx, coParent, task.ID)
	require.NoError(t, err)
	assert.Equal(t, true, detailCo["has_unread_response"])
	assert.Equal(t, true, detailCo["has_unread_supplement"])

	childB := c5T4ParentCtx(testC5T1Parent, testC5T1ChildB)
	outB, err := f.svcP.CheckinTask(ctx, childB, task.ID, "孩子B的记录", 0)
	require.NoError(t, err)
	_, err = f.svcT.RespondTask(ctx, f.tc, task.ID, outB["id"].(uint64), domain.TaskRitualSticker, "star", "孩子B主回应", 0)
	require.NoError(t, err)
	detailB, err := f.svcP.GetTask(ctx, childB, task.ID)
	require.NoError(t, err)
	assert.Equal(t, true, detailB["has_unread_response"], "同一家长另一个孩子的读标记独立")

	require.NoError(t, f.db.Model(&domain.ParentTask{}).Where("id = ?", task.ID).Update("status", 0).Error)
	_, err = f.svcP.MarkTaskRead(ctx, coParent, task.ID)
	require.NoError(t, err, "已结束任务仍可清除未读")
	detailCo, err = f.svcP.GetTask(ctx, coParent, task.ID)
	require.NoError(t, err)
	assert.Equal(t, false, detailCo["has_unread_response"])
	assert.Equal(t, false, detailCo["has_unread_supplement"])
	assert.Equal(t, false, detailCo["can_modify"])
	assert.Equal(t, false, detailCo["can_withdraw"])
	_, err = f.svcP.ListCheckinRevisionHistory(ctx, coParent, checkinID, pagination.Query{})
	require.NoError(t, err, "已结束任务仍可读取历史")
}

func TestTaskCheckinC5T4HistoryPaginationSnapshotsAndPermissions(t *testing.T) {
	f := setupC5T4(t)
	ctx := context.Background()
	task := f.createTeacherTask(t, 0, nil, -1, 3)
	out, err := f.svcP.CheckinTask(ctx, f.pc, task.ID, "版本一", 0)
	require.NoError(t, err)
	checkinID := out["id"].(uint64)
	_, err = f.svcT.RespondTask(ctx, f.tc, task.ID, checkinID, domain.TaskRitualSticker, "star", "旧主回应", 0)
	require.NoError(t, err)
	_, err = f.svcT.SupplementResponse(ctx, f.tc, task.ID, checkinID, domain.TaskRitualSticker, "flower", "旧补充回应", 0)
	require.NoError(t, err)

	coParent := c5T4ParentCtx(testC5T4CoParent, testC5T1ChildA)
	_, err = f.svcP.UpdateTaskCheckin(ctx, coParent, checkinID, TaskCheckinWriteInput{Content: "版本二", Version: 1})
	require.NoError(t, err)
	_, err = f.svcP.WithdrawTaskCheckin(ctx, f.pc, checkinID, 2)
	require.NoError(t, err)
	_, err = f.svcP.ResubmitTaskCheckin(ctx, coParent, checkinID, TaskCheckinWriteInput{Content: "版本四", Version: 3})
	require.NoError(t, err)

	page, err := f.svcP.ListCheckinRevisionHistory(ctx, f.pc, checkinID, pagination.Query{Page: 2, PageSize: 2})
	require.NoError(t, err)
	assert.EqualValues(t, 4, page.Total)
	assert.Equal(t, 2, page.Page)
	assert.Equal(t, 2, page.PageSize)
	require.Len(t, page.Items, 2)
	assert.EqualValues(t, 3, page.Items[0].Version)
	assert.EqualValues(t, 4, page.Items[1].Version)
	assert.Equal(t, "我", page.Items[0].ActorDisplayName)
	assert.Equal(t, "另一位家长", page.Items[1].ActorDisplayName)

	firstPage, err := f.svcP.ListCheckinRevisionHistory(ctx, coParent, checkinID, pagination.Query{Page: 1, PageSize: 2})
	require.NoError(t, err)
	require.Len(t, firstPage.Items, 2)
	assert.Equal(t, "另一位家长", firstPage.Items[0].ActorDisplayName)
	assert.Equal(t, "我", firstPage.Items[1].ActorDisplayName)
	require.NotNil(t, firstPage.Items[1].ResponseSnapshot)
	assert.Equal(t, "旧主回应", firstPage.Items[1].ResponseSnapshot.Content)
	require.Len(t, firstPage.Items[1].SupplementsSnapshot, 1)
	assert.Equal(t, "旧补充回应", firstPage.Items[1].SupplementsSnapshot[0].Content)

	detail, err := f.svcP.GetTask(ctx, f.pc, task.ID)
	require.NoError(t, err)
	assert.EqualValues(t, 4, detail["history_total"])
	summary := detail["history_summary"].([]TaskCheckInHistoryItem)
	require.Len(t, summary, 3, "详情只返回最近三条历史")
	assert.EqualValues(t, 4, summary[0].Version)
	assert.EqualValues(t, 2, summary[2].Version)

	otherChild := c5T4ParentCtx(testC5T1Parent, testC5T1ChildB)
	_, err = f.svcP.ListCheckinRevisionHistory(ctx, otherChild, checkinID, pagination.Query{})
	assert.ErrorIs(t, err, ErrParentForbidden, "跨孩子历史返回 403")
	otherKG := c5T4ParentCtx(testC5T1Parent, testC5T1ChildA)
	otherKG.KindergartenID = testC5T1KG + 1
	_, err = f.svcP.ListCheckinRevisionHistory(ctx, otherKG, checkinID, pagination.Query{})
	assert.ErrorIs(t, err, ErrParentNotFound, "跨园历史返回 404")
	otherClass := c5T4ParentCtx(testC5T1Parent, testC5T1ChildA)
	otherClass.CurrentStudent.ClassID = testC5T1OtherClass
	_, err = f.svcP.ListCheckinRevisionHistory(ctx, otherClass, checkinID, pagination.Query{})
	assert.ErrorIs(t, err, ErrParentNotFound, "转班后不可见历史返回 404")
}

func TestTaskCheckinC5T4ConcurrentReadMarksNeverMoveBackward(t *testing.T) {
	f := setupC5T4(t)
	ctx := context.Background()
	task := f.createTeacherTask(t, 0, nil, -1, 3)
	out, err := f.svcP.CheckinTask(ctx, f.pc, task.ID, "并发已读回归", 0)
	require.NoError(t, err)
	checkinID := out["id"].(uint64)

	t1 := time.Date(2026, 12, 3, 10, 0, 0, 0, shanghaiLoc())
	midpoint := t1.Add(30 * time.Minute)
	t2 := t1.Add(time.Hour)
	response := domain.TaskResponse{
		BaseModel:      domain.BaseModel{CreatedAt: midpoint},
		KindergartenID: testC5T1KG, TaskID: task.ID, TeacherID: testC5T1Teacher,
		Ritual: domain.TaskRitualSticker, StickerKey: "star", Content: "两次已读之间的主回应",
		ResponseType: domain.TaskResponseSingle,
	}
	require.NoError(t, f.db.Create(&response).Error)
	require.NoError(t, f.db.Model(&domain.TaskCheckIn{}).Where("id = ?", checkinID).Update("response_id", response.ID).Error)

	atCreate := make(chan struct{})
	release := make(chan struct{})
	released := false
	defer func() {
		if !released {
			close(release)
		}
	}()
	var blocked atomic.Bool
	const callbackName = "test:c5_t4_block_first_read_mark"
	require.NoError(t, f.db.Callback().Create().Before("gorm:create").Register(callbackName, func(tx *gorm.DB) {
		if tx.Statement.Table == "task_read_marks" && blocked.CompareAndSwap(false, true) {
			close(atCreate)
			<-release
		}
	}))
	t.Cleanup(func() { _ = f.db.Callback().Create().Remove(callbackName) })

	type markResult struct {
		out map[string]any
		err error
	}
	done := make(chan markResult, 1)
	go func() {
		mark, err := f.svcP.markTaskReadAt(ctx, f.pc, task.ID, t1)
		done <- markResult{out: mark, err: err}
	}()
	select {
	case <-atCreate:
	case result := <-done:
		t.Fatalf("首个读标记在形成并发窗口前返回: %v", result.err)
	case <-time.After(5 * time.Second):
		t.Fatal("首个读标记未进入 upsert")
	}

	second, err := f.svcP.markTaskReadAt(ctx, f.pc, task.ID, t2)
	require.NoError(t, err)
	assert.Equal(t, t2.UTC().Format(time.RFC3339), second["last_read_at"])
	close(release)
	released = true
	first := <-done
	require.NoError(t, first.err)
	assert.Equal(t, t2.UTC().Format(time.RFC3339), first.out["last_read_at"], "较早请求的响应也必须返回库内单调后的时间")

	var mark domain.TaskReadMark
	require.NoError(t, f.db.Where("task_id = ? AND user_id = ? AND student_id = ?", task.ID, testC5T1Parent, testC5T1ChildA).First(&mark).Error)
	require.NotNil(t, mark.LastReadAt)
	assert.True(t, mark.LastReadAt.Equal(t2), "并发旧请求不得覆盖较新的 last_read_at")
	detail, err := f.svcP.GetTask(ctx, f.pc, task.ID)
	require.NoError(t, err)
	assert.False(t, detail["has_unread_response"].(bool), "已读回应不得因旧请求回退而重新变红")
}

func TestTaskCheckinC5T4WithdrawReadSnapshotIsConsistent(t *testing.T) {
	for _, frequency := range []domain.TaskFrequency{
		domain.TaskFrequencyDaily,
		domain.TaskFrequencyWeekly,
		domain.TaskFrequencyOnce,
	} {
		for _, surface := range []string{"list", "detail"} {
			t.Run(string(frequency)+"/"+surface, func(t *testing.T) {
				f := setupC5T4(t)
				ctx := context.Background()
				task := f.createTeacherTask(t, 0, nil, -1, 3)
				require.NoError(t, f.db.Model(&domain.ParentTask{}).Where("id = ?", task.ID).Update("frequency", frequency).Error)
				checkinOut, err := f.svcP.CheckinTask(ctx, f.pc, task.ID, "撤回与读取竞态", 0)
				require.NoError(t, err)
				checkinID := checkinOut["id"].(uint64)
				_, err = f.svcT.RespondTask(ctx, f.tc, task.ID, checkinID, domain.TaskRitualSticker, "star", "竞态主回应", 0)
				require.NoError(t, err)

				readTask := func() (map[string]any, error) {
					if surface == "detail" {
						return f.svcP.GetTask(ctx, f.pc, task.ID)
					}
					page, err := f.svcP.ListTasksFiltered(ctx, f.pc, ParentTaskListFilter{Scope: "all"}, 1, 50)
					if err != nil {
						return nil, err
					}
					for _, item := range page["list"].([]map[string]any) {
						if item["id"] == task.ID {
							return item, nil
						}
					}
					return nil, fmt.Errorf("task %d not found", task.ID)
				}

				periodRead := make(chan struct{})
				release := make(chan struct{})
				released := false
				defer func() {
					if !released {
						close(release)
					}
				}()
				var blocked atomic.Bool
				const callbackName = "test:c5_t4_pause_after_period_read"
				require.NoError(t, f.db.Callback().Query().After("gorm:query").Register(callbackName, func(tx *gorm.DB) {
					sql := tx.Statement.SQL.String()
					if tx.Statement.Table == "task_check_ins" && strings.Contains(sql, "ORDER BY date DESC, id DESC") && blocked.CompareAndSwap(false, true) {
						close(periodRead)
						<-release
					}
				}))
				t.Cleanup(func() { _ = f.db.Callback().Query().Remove(callbackName) })

				type readResult struct {
					item map[string]any
					err  error
				}
				done := make(chan readResult, 1)
				go func() {
					item, err := readTask()
					done <- readResult{item: item, err: err}
				}()
				select {
				case <-periodRead:
				case result := <-done:
					t.Fatalf("读取在形成并发窗口前返回: %v", result.err)
				case <-time.After(5 * time.Second):
					t.Fatal("读取未进入周期提交查询")
				}

				_, err = f.svcP.WithdrawTaskCheckin(ctx, f.pc, checkinID, 1)
				require.NoError(t, err)
				close(release)
				released = true
				result := <-done
				require.NoError(t, result.err)
				current := result.item["current_checkin"].(map[string]any)
				withdrawn := current["withdrawn"].(bool)
				assert.Equal(t, !withdrawn, result.item["checked_in_today"], "提交布尔必须与 current_checkin 同一快照")
				assert.Equal(t, !withdrawn, result.item["submitted_current_period"], "周期提交布尔必须与 current_checkin 同一快照")
				if withdrawn {
					assert.False(t, result.item["responded"].(bool), "撤回快照不得同时报已回应")
				} else {
					assert.True(t, result.item["responded"].(bool), "撤回前快照应保留已回应状态")
				}

				after, err := readTask()
				require.NoError(t, err)
				assert.False(t, after["checked_in_today"].(bool))
				assert.False(t, after["submitted_current_period"].(bool))
				assert.False(t, after["responded"].(bool))
				assert.True(t, after["current_checkin"].(map[string]any)["withdrawn"].(bool))
			})
		}
	}
}

func TestTaskCheckinC5T4ListUnreadSharesCheckinSnapshot(t *testing.T) {
	for _, kind := range []string{"response", "supplement"} {
		t.Run(kind, func(t *testing.T) {
			f := setupC5T4(t)
			ctx := context.Background()
			task := f.createTeacherTask(t, 0, nil, -1, 3)
			out, err := f.svcP.CheckinTask(ctx, f.pc, task.ID, "列表未读竞态", 0)
			require.NoError(t, err)
			checkinID := out["id"].(uint64)
			_, err = f.svcT.RespondTask(ctx, f.tc, task.ID, checkinID, domain.TaskRitualSticker, "star", "当前主回应", 0)
			require.NoError(t, err)
			if kind == "supplement" {
				_, err = f.svcT.SupplementResponse(ctx, f.tc, task.ID, checkinID, domain.TaskRitualSticker, "flower", "当前补充回应", 0)
				require.NoError(t, err)
			}

			atUnread := make(chan struct{})
			release := make(chan struct{})
			released := false
			defer func() {
				if !released {
					close(release)
				}
			}()
			var blocked atomic.Bool
			needle := "FROM task_check_ins AS c INNER JOIN task_responses AS r ON r.id = c.response_id"
			if kind == "supplement" {
				needle = "FROM task_response_supplements AS s"
			}
			const callbackName = "test:c5_t4_pause_list_unread"
			require.NoError(t, f.db.Callback().Query().After("gorm:query").Register(callbackName, func(tx *gorm.DB) {
				sql := tx.Statement.SQL.String()
				if strings.Contains(sql, needle) && strings.Contains(sql, "GROUP BY") && blocked.CompareAndSwap(false, true) {
					close(atUnread)
					<-release
				}
			}))
			t.Cleanup(func() { _ = f.db.Callback().Query().Remove(callbackName) })

			type listResult struct {
				item map[string]any
				err  error
			}
			done := make(chan listResult, 1)
			go func() {
				page, err := f.svcP.ListTasksFiltered(ctx, f.pc, ParentTaskListFilter{Scope: "all"}, 1, 50)
				if err != nil {
					done <- listResult{err: err}
					return
				}
				for _, item := range page["list"].([]map[string]any) {
					if item["id"] == task.ID {
						done <- listResult{item: item}
						return
					}
				}
				done <- listResult{err: fmt.Errorf("task %d not found", task.ID)}
			}()
			select {
			case <-atUnread:
			case result := <-done:
				t.Fatalf("列表在形成未读竞态前返回: %v", result.err)
			case <-time.After(5 * time.Second):
				t.Fatal("列表未进入未读查询")
			}

			_, err = f.svcP.WithdrawTaskCheckin(ctx, f.pc, checkinID, 1)
			require.NoError(t, err)
			close(release)
			released = true
			result := <-done
			require.NoError(t, result.err)
			current := result.item["current_checkin"].(map[string]any)
			withdrawn := current["withdrawn"].(bool)
			unreadKey := "has_unread_response"
			if kind == "supplement" {
				unreadKey = "has_unread_supplement"
			}
			unread := result.item[unreadKey].(bool)
			assert.False(t, withdrawn && unread, "撤回后的 current_checkin 不得保留同一快照外的旧未读")
			if unread {
				assert.False(t, withdrawn)
				assert.True(t, result.item["responded"].(bool), "未读主/补充回应必须对应未撤回的当前回应")
			}
			var persisted domain.TaskCheckIn
			require.NoError(t, f.db.First(&persisted, checkinID).Error)
			assert.NotNil(t, persisted.WithdrawnAt, "并发写入必须已提交，回归用例不能是空窗口")
		})
	}
}

func TestTaskCheckinC5T4DetailReadsShareCheckinSnapshot(t *testing.T) {
	for _, action := range []string{"modify", "respond"} {
		t.Run(action, func(t *testing.T) {
			f := setupC5T4(t)
			ctx := context.Background()
			task := f.createTeacherTask(t, 0, nil, -1, 3)
			out, err := f.svcP.CheckinTask(ctx, f.pc, task.ID, "详情快照竞态", 0)
			require.NoError(t, err)
			checkinID := out["id"].(uint64)
			if action == "modify" {
				_, err = f.svcT.RespondTask(ctx, f.tc, task.ID, checkinID, domain.TaskRitualSticker, "star", "旧主回应", 0)
				require.NoError(t, err)
			}

			atPeriodRead := make(chan struct{})
			release := make(chan struct{})
			released := false
			defer func() {
				if !released {
					close(release)
				}
			}()
			var blocked atomic.Bool
			const callbackName = "test:c5_t4_pause_detail_period_read"
			require.NoError(t, f.db.Callback().Query().After("gorm:query").Register(callbackName, func(tx *gorm.DB) {
				sql := tx.Statement.SQL.String()
				if tx.Statement.Table == "task_check_ins" && strings.Contains(sql, "ORDER BY date DESC, id DESC") && blocked.CompareAndSwap(false, true) {
					close(atPeriodRead)
					<-release
				}
			}))
			t.Cleanup(func() { _ = f.db.Callback().Query().Remove(callbackName) })

			type detailResult struct {
				item map[string]any
				err  error
			}
			done := make(chan detailResult, 1)
			go func() {
				item, err := f.svcP.GetTask(ctx, f.pc, task.ID)
				done <- detailResult{item: item, err: err}
			}()
			select {
			case <-atPeriodRead:
			case result := <-done:
				t.Fatalf("详情在形成快照竞态前返回: %v", result.err)
			case <-time.After(5 * time.Second):
				t.Fatal("详情未进入周期提交查询")
			}

			if action == "modify" {
				_, err = f.svcP.UpdateTaskCheckin(ctx, f.pc, checkinID, TaskCheckinWriteInput{Content: "修改后的版本", Version: 1})
			} else {
				_, err = f.svcT.RespondTask(ctx, f.tc, task.ID, checkinID, domain.TaskRitualSticker, "star", "并发主回应", 0)
			}
			require.NoError(t, err)
			close(release)
			released = true
			result := <-done
			require.NoError(t, result.err)
			current := result.item["current_checkin"].(map[string]any)
			history := result.item["history_summary"].([]TaskCheckInHistoryItem)
			responses := result.item["responses"].([]map[string]any)
			require.NotEmpty(t, history)
			assert.EqualValues(t, current["version"], history[0].Version, "current_checkin 与 history_summary 必须来自同一快照")
			assert.EqualValues(t, current["version"], result.item["history_total"], "history_total 必须与 current_checkin 版本一致")
			assert.Equal(t, current["content"], history[0].Content, "当前内容与最近 revision 必须一致")
			assert.Equal(t, len(responses) > 0, result.item["responded"].(bool), "responded 与当前 responses 必须来自同一快照")
		})
	}
}

func TestTaskCheckinC5T4HistoryPaginationUsesOneSnapshot(t *testing.T) {
	f := setupC5T4(t)
	ctx := context.Background()
	task := f.createTeacherTask(t, 0, nil, -1, 3)
	out, err := f.svcP.CheckinTask(ctx, f.pc, task.ID, "分页快照版本一", 0)
	require.NoError(t, err)
	checkinID := out["id"].(uint64)

	atCount := make(chan struct{})
	release := make(chan struct{})
	released := false
	defer func() {
		if !released {
			close(release)
		}
	}()
	var blocked atomic.Bool
	const callbackName = "test:c5_t4_pause_history_count"
	require.NoError(t, f.db.Callback().Query().After("gorm:query").Register(callbackName, func(tx *gorm.DB) {
		sql := tx.Statement.SQL.String()
		if strings.Contains(sql, "FROM `task_checkin_revisions`") && strings.Contains(sql, "count(*)") && blocked.CompareAndSwap(false, true) {
			close(atCount)
			<-release
		}
	}))
	t.Cleanup(func() { _ = f.db.Callback().Query().Remove(callbackName) })

	type historyResult struct {
		page TaskCheckInHistoryPage
		err  error
	}
	done := make(chan historyResult, 1)
	go func() {
		page, err := f.svcP.ListCheckinRevisionHistory(ctx, f.pc, checkinID, pagination.Query{Page: 1, PageSize: 10})
		done <- historyResult{page: page, err: err}
	}()
	select {
	case <-atCount:
	case result := <-done:
		t.Fatalf("历史分页在形成 total/items 竞态前返回: %v", result.err)
	case <-time.After(5 * time.Second):
		t.Fatal("历史分页未进入 COUNT 查询")
	}

	_, err = f.svcP.UpdateTaskCheckin(ctx, f.pc, checkinID, TaskCheckinWriteInput{Content: "分页快照版本二", Version: 1})
	require.NoError(t, err)
	close(release)
	released = true
	result := <-done
	require.NoError(t, result.err)
	assert.EqualValues(t, len(result.page.Items), result.page.Total, "total 与 items 必须来自同一读快照")
	assert.Len(t, result.page.Items, 1, "COUNT 后提交的新 revision 不得混入旧快照的 items")

	var persisted int64
	require.NoError(t, f.db.Model(&domain.TaskCheckInRevision{}).Where("check_in_id = ?", checkinID).Count(&persisted).Error)
	assert.EqualValues(t, 2, persisted, "并发追加必须已提交，回归用例不能是空窗口")
	after, err := f.svcP.ListCheckinRevisionHistory(ctx, f.pc, checkinID, pagination.Query{Page: 1, PageSize: 10})
	require.NoError(t, err)
	assert.EqualValues(t, 2, after.Total)
	assert.Len(t, after.Items, 2)
}

func TestTaskCheckinC5T4TaskRulesShareCheckinSnapshot(t *testing.T) {
	for _, surface := range []string{"list", "detail"} {
		t.Run(surface, func(t *testing.T) {
			f := setupC5T4(t)
			ctx := context.Background()
			task := f.createTeacherTask(t, 0, nil, -2, -1)
			require.False(t, task.AllowLateSubmission)

			readTask := func() (map[string]any, error) {
				if surface == "detail" {
					return f.svcP.GetTask(ctx, f.pc, task.ID)
				}
				page, err := f.svcP.ListTasksFiltered(ctx, f.pc, ParentTaskListFilter{Scope: "all"}, 1, 50)
				if err != nil {
					return nil, err
				}
				for _, item := range page["list"].([]map[string]any) {
					if item["id"] == task.ID {
						return item, nil
					}
				}
				return nil, fmt.Errorf("task %d not found", task.ID)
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
			const callbackName = "test:c5_t4_pause_task_rule_read"
			require.NoError(t, f.db.Callback().Query().After("gorm:query").Register(callbackName, func(tx *gorm.DB) {
				sql := tx.Statement.SQL.String()
				if tx.Statement.Table == "parent_tasks" && strings.HasPrefix(sql, "SELECT * FROM `parent_tasks`") && blocked.CompareAndSwap(false, true) {
					close(atTaskRead)
					<-release
				}
			}))
			t.Cleanup(func() { _ = f.db.Callback().Query().Remove(callbackName) })

			type readResult struct {
				item map[string]any
				err  error
			}
			done := make(chan readResult, 1)
			go func() {
				item, err := readTask()
				done <- readResult{item: item, err: err}
			}()
			select {
			case <-atTaskRead:
			case result := <-done:
				t.Fatalf("读取在形成任务规则竞态前返回: %v", result.err)
			case <-time.After(5 * time.Second):
				t.Fatal("读取未进入任务行查询")
			}

			require.NoError(t, f.db.Model(&domain.ParentTask{}).Where("id = ?", task.ID).
				Update("allow_late_submission", true).Error)
			checkinOut, err := f.svcP.CheckinTask(ctx, f.pc, task.ID, "开启补交后的新提交", 0)
			require.NoError(t, err)
			checkinID := checkinOut["id"].(uint64)
			close(release)
			released = true
			result := <-done
			require.NoError(t, result.err)

			require.Nil(t, result.item["current_checkin"], "旧任务规则快照不得混入之后提交的新记录")
			assert.False(t, result.item["checked_in_today"].(bool))
			assert.False(t, result.item["submitted_current_period"].(bool))
			assert.False(t, result.item["can_modify"].(bool))
			assert.False(t, result.item["can_withdraw"].(bool))
			assert.EqualValues(t, 0, result.item["status"])
			assert.Equal(t, false, result.item["allow_late_submission"])
			if surface == "list" {
				assert.EqualValues(t, 0, result.item["checkin_count"])
			}

			var persisted domain.TaskCheckIn
			require.NoError(t, f.db.First(&persisted, checkinID).Error)
			assert.Equal(t, "开启补交后的新提交", persisted.Content, "并发提交必须已落库，回归用例不能是空窗口")
			var persistedTask domain.ParentTask
			require.NoError(t, f.db.First(&persistedTask, task.ID).Error)
			assert.True(t, persistedTask.AllowLateSubmission, "并发规则修改必须已提交")

			after, err := readTask()
			require.NoError(t, err)
			assert.Equal(t, true, after["allow_late_submission"])
			assert.EqualValues(t, 1, after["status"])
			assert.True(t, after["checked_in_today"].(bool))
			assert.True(t, after["submitted_current_period"].(bool))
			assert.True(t, after["can_modify"].(bool))
			assert.True(t, after["can_withdraw"].(bool))
			if surface == "list" {
				assert.EqualValues(t, 1, after["checkin_count"])
			}
			current := after["current_checkin"].(map[string]any)
			assert.Equal(t, checkinID, current["id"])
			assert.False(t, current["withdrawn"].(bool))
		})
	}
}

func TestTaskCheckinC5T4BusinessDateUsesFirstReadSnapshot(t *testing.T) {
	for _, surface := range []string{"list", "detail"} {
		t.Run(surface, func(t *testing.T) {
			f := setupC5T4(t)
			ctx := context.Background()
			loc := shanghaiLoc()
			beforeMidnight := time.Date(2026, 1, 1, 23, 59, 59, 999000000, loc)
			afterMidnight := beforeMidnight.Add(time.Millisecond)
			taskOut, err := f.svcT.CreateTask(ctx, f.tc, TeacherTaskInput{
				Title: "C5-T4 午夜快照", LearningLink: "延续班级主题",
				Frequency: string(domain.TaskFrequencyDaily), StartDate: "2026-01-01", EndDate: "2026-01-03",
				RecognitionRitual: domain.TaskRitualSticker,
			})
			require.NoError(t, err)
			taskID := taskOut["id"].(uint64)

			var midnight atomic.Bool
			f.svcP.taskClock = func() time.Time {
				if midnight.Load() {
					return afterMidnight
				}
				return beforeMidnight
			}

			readTask := func() (map[string]any, error) {
				if surface == "detail" {
					return f.svcP.GetTask(ctx, f.pc, taskID)
				}
				page, err := f.svcP.ListTasksFiltered(ctx, f.pc, ParentTaskListFilter{Scope: "all"}, 1, 50)
				if err != nil {
					return nil, err
				}
				for _, item := range page["list"].([]map[string]any) {
					if item["id"] == taskID {
						// 列表的业务日期在响应信封上；复制到断言对象，避免测试绕过公开响应形状。
						item["business_date"] = page["business_date"]
						return item, nil
					}
				}
				return nil, fmt.Errorf("task %d not found", taskID)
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
			const callbackName = "test:c5_t4_pause_before_first_task_read"
			require.NoError(t, f.db.Callback().Query().Before("gorm:query").Register(callbackName, func(tx *gorm.DB) {
				if tx.Statement.Table == "parent_tasks" && blocked.CompareAndSwap(false, true) {
					close(atFirstRead)
					<-release
				}
			}))
			t.Cleanup(func() { _ = f.db.Callback().Query().Remove(callbackName) })

			type readResult struct {
				item map[string]any
				err  error
			}
			done := make(chan readResult, 1)
			go func() {
				item, err := readTask()
				done <- readResult{item: item, err: err}
			}()
			select {
			case <-atFirstRead:
			case result := <-done:
				t.Fatalf("读取在形成午夜竞态前返回: %v", result.err)
			case <-time.After(5 * time.Second):
				t.Fatal("读取未进入首个任务一致性读")
			}

			midnight.Store(true)
			checkin := domain.TaskCheckIn{
				TaskID: taskID, StudentID: testC5T1ChildA, UserID: testC5T1Parent,
				Date: afterMidnight, Content: "午夜后的新提交", Version: 1,
			}
			require.NoError(t, f.db.Create(&checkin).Error)
			close(release)
			released = true
			result := <-done
			require.NoError(t, result.err)

			current, ok := result.item["current_checkin"].(map[string]any)
			require.True(t, ok, "首个一致性读后的新提交必须出现在 current_checkin 中")
			assert.Equal(t, checkin.ID, current["id"])
			assert.True(t, result.item["checked_in_today"].(bool), "业务日期必须与首个一致性读同一天")
			assert.Equal(t, "2026-01-02", result.item["business_date"], "响应必须暴露首个一致性读建立后的上海业务日期")
			assert.True(t, result.item["submitted_current_period"].(bool), "周期提交布尔不得排除同一快照中的 current_checkin")
			assert.True(t, result.item["can_modify"].(bool))
			assert.True(t, result.item["can_withdraw"].(bool))

			var persisted domain.TaskCheckIn
			require.NoError(t, f.db.First(&persisted, checkin.ID).Error)
			assert.Equal(t, "午夜后的新提交", persisted.Content, "并发提交必须已落库，回归用例不能是空窗口")
		})
	}
}

func TestTaskCheckinC5T4OldPeriodResponseIsHistoryOnly(t *testing.T) {
	for _, frequency := range []domain.TaskFrequency{domain.TaskFrequencyDaily, domain.TaskFrequencyWeekly} {
		t.Run(string(frequency), func(t *testing.T) {
			f := setupC5T4(t)
			ctx := context.Background()
			now := time.Now().In(shanghaiLoc())
			task := domain.ParentTask{
				KindergartenID: testC5T1KG, ClassID: testC5T1Class, CreatorID: testC5T1Teacher,
				Title: "旧周期回应回归", Requirements: "[]", Frequency: frequency,
				StartDate: now.AddDate(0, 0, -30), EndDate: now.AddDate(0, 0, 10), Status: 1,
				RecognitionRitual: domain.TaskRitualSticker, StarScope: domain.TaskStarScopeTask, StarGoal: 0,
			}
			require.NoError(t, f.db.Create(&task).Error)
			periodStart, periodEnd := taskPeriodRange(&task, now)
			oldDate := periodStart.AddDate(0, 0, -1)
			oldResponse := domain.TaskResponse{
				KindergartenID: testC5T1KG, TaskID: task.ID, TeacherID: testC5T1Teacher,
				Ritual: domain.TaskRitualSticker, StickerKey: "star", Content: "旧周期主回应",
				ResponseType: domain.TaskResponseSingle, BaseModel: domain.BaseModel{CreatedAt: oldDate.Add(2 * time.Hour)},
			}
			require.NoError(t, f.db.Create(&oldResponse).Error)
			oldCheckin := domain.TaskCheckIn{
				TaskID: task.ID, StudentID: testC5T1ChildA, UserID: testC5T1Parent,
				Date: oldDate, BaseModel: domain.BaseModel{CreatedAt: oldDate.Add(time.Hour)}, Content: "旧周期提交", Version: 1, ResponseID: oldResponse.ID,
			}
			require.NoError(t, f.db.Create(&oldCheckin).Error)

			item := c5T4ListTask(t, f, task.ID)
			assert.False(t, item["submitted_current_period"].(bool), "旧周期提交不是本周期提交")
			assert.False(t, item["responded"].(bool), "旧周期回应不能把本周期标成已回应")
			assert.False(t, item["has_unread_response"].(bool), "旧周期主回应不能产生当前未读")
			assert.False(t, item["has_unread_supplement"].(bool), "旧周期补充不能产生当前未读")
			assert.Equal(t, oldCheckin.ID, item["current_checkin"].(map[string]any)["id"], "最近提交摘要仍保留旧周期记录")

			detail, err := f.svcP.GetTask(ctx, f.pc, task.ID)
			require.NoError(t, err)
			assert.False(t, detail["responded"].(bool))
			assert.False(t, detail["has_unread_response"].(bool))
			assert.Empty(t, detail["responses"], "旧周期主回应只能从历史读取")

			currentCheckin := domain.TaskCheckIn{
				TaskID: task.ID, StudentID: testC5T1ChildA, UserID: testC5T1Parent,
				Date: periodEnd, BaseModel: domain.BaseModel{CreatedAt: now}, Content: "本周期提交", Version: 1,
			}
			require.NoError(t, f.db.Create(&currentCheckin).Error)
			currentOut, err := f.svcT.RespondTask(ctx, f.tc, task.ID, currentCheckin.ID, domain.TaskRitualSticker, "star", "本周期主回应", 0)
			require.NoError(t, err)
			assert.NotEqual(t, oldResponse.ID, currentOut["id"])

			item = c5T4ListTask(t, f, task.ID)
			assert.True(t, item["submitted_current_period"].(bool))
			assert.True(t, item["responded"].(bool))
			assert.True(t, item["has_unread_response"].(bool), "当前周期主回应仍必须产生未读")
			detail, err = f.svcP.GetTask(ctx, f.pc, task.ID)
			require.NoError(t, err)
			responses := detail["responses"].([]map[string]any)
			require.Len(t, responses, 1)
			assert.Equal(t, currentOut["id"], responses[0]["id"], "详情只能返回当前周期主回应")

			_, err = f.svcP.WithdrawTaskCheckin(ctx, f.pc, oldCheckin.ID, 1)
			require.NoError(t, err)
			assert.Empty(t, c5T4ListTask(t, f, task.ID)["current_period_event"], "上期撤回不得成为本期操作")
			history, err := f.svcP.ListCheckinRevisionHistory(ctx, f.pc, oldCheckin.ID, pagination.Query{Page: 1, PageSize: 10})
			require.NoError(t, err)
			require.Len(t, history.Items, 1)
			require.NotNil(t, history.Items[0].ResponseSnapshot)
			assert.Equal(t, "旧周期主回应", history.Items[0].ResponseSnapshot.Content, "旧回应仍保留为历史快照")
		})
	}
}

func TestTaskCheckinC5T4ListCheckinsUseBatchQueries(t *testing.T) {
	f := setupC5T4(t)
	ctx := context.Background()
	now := time.Now().In(shanghaiLoc())
	makeTask := func(title string) domain.ParentTask {
		task := domain.ParentTask{
			KindergartenID: testC5T1KG, ClassID: testC5T1Class, CreatorID: testC5T1Teacher,
			Title: title, Requirements: "[]", Frequency: domain.TaskFrequencyOnce,
			StartDate: now.AddDate(0, 0, -1), EndDate: now.AddDate(0, 0, 1), Status: 1,
			RecognitionRitual: domain.TaskRitualSticker, StarScope: domain.TaskStarScopeTask, StarGoal: 0,
		}
		require.NoError(t, f.db.Create(&task).Error)
		return task
	}
	makeTask("查询次数基线")
	originalDB := f.svcP.db
	t.Cleanup(func() { f.svcP.db = originalDB })
	run := func() (int, *clpSQLLogger) {
		counter := &clpSQLLogger{Interface: gormlogger.Default.LogMode(gormlogger.Silent)}
		f.svcP.db = f.db.Session(&gorm.Session{Logger: counter})
		_, err := f.svcP.ListTasksFiltered(ctx, f.pc, ParentTaskListFilter{Scope: "all"}, 1, 50)
		require.NoError(t, err)
		counter.mu.Lock()
		count := len(counter.sqls)
		counter.mu.Unlock()
		return count, counter
	}
	baseline, _ := run()
	legacy := make([]domain.ParentTask, 0, 49)
	for i := 0; i < 49; i++ {
		legacy = append(legacy, domain.ParentTask{
			KindergartenID: testC5T1KG, ClassID: testC5T1Class, CreatorID: testC5T1Teacher,
			Title: fmt.Sprintf("批量查询任务 %02d", i), Requirements: "[]", Frequency: domain.TaskFrequencyOnce,
			StartDate: now.AddDate(0, 0, -1), EndDate: now.AddDate(0, 0, 1), Status: 1,
			RecognitionRitual: domain.TaskRitualSticker, StarScope: domain.TaskStarScopeTask, StarGoal: 0,
		})
	}
	require.NoError(t, f.db.Create(&legacy).Error)
	fullPage, counter := run()
	assert.Equal(t, baseline, fullPage, "1 条与 50 条任务的查询次数必须相同，不能随任务数线性增长")
	assert.LessOrEqual(t, fullPage, 10, "整页列表只允许常数次 SQL")
	assert.Zero(t, counter.countContaining("FROM `task_check_ins` WHERE task_id = ? AND student_id = ?"), "不得逐任务查询周期提交、最近提交或数量")
	assert.GreaterOrEqual(t, counter.countContaining("task_id IN"), 1, "整页提交必须一次批量加载")
}

func TestTaskCheckinC5T4PeriodEvents(t *testing.T) {
	f := setupC5T4(t)
	ctx := context.Background()
	task := f.createTeacherTask(t, 0, nil, -1, 3)
	event := func() any { return c5T4ListTask(t, f, task.ID)["current_period_event"] }
	assert.Empty(t, event())
	out, err := f.svcP.CheckinTask(ctx, f.pc, task.ID, "首次", 0)
	require.NoError(t, err)
	id := out["id"].(uint64)
	assert.Equal(t, "submitted", event())
	_, err = f.svcP.WithdrawTaskCheckin(ctx, f.pc, id, 1)
	require.NoError(t, err)
	assert.Equal(t, "withdrawn", event())
	_, err = f.svcP.ResubmitTaskCheckin(ctx, f.pc, id, TaskCheckinWriteInput{Content: "重交", Version: 2})
	require.NoError(t, err)
	assert.Equal(t, "resubmitted", event())
	_, err = f.svcP.UpdateTaskCheckin(ctx, f.pc, id, TaskCheckinWriteInput{Content: "真实修改", Version: 3})
	require.NoError(t, err)
	assert.Equal(t, "modified", event())
}

func TestTaskCheckinC5T4HomePeriod(t *testing.T) {
	f := setupC5T4(t)
	ctx := context.Background()
	task := f.createTeacherTask(t, 0, nil, -1, 3)
	home := func(pc *ParentPortalContext, id uint64, submitted, withdrawn bool) {
		t.Helper()
		out, err := f.svcP.HomeOverview(ctx, pc)
		require.NoError(t, err)
		card := out["today_summary"].(map[string]any)["today_task"].(map[string]any)
		assert.Equal(t, id, card["id"])
		assert.Equal(t, submitted, card["submitted_current_period"])
		assert.Equal(t, withdrawn, card["withdrawn_current_period"])
		assert.Equal(t, false, card["responded"])
	}
	home(f.pc, task.ID, false, false)
	out, err := f.svcP.CheckinTask(ctx, f.pc, task.ID, "测试提交", 0)
	require.NoError(t, err)
	id := out["id"].(uint64)
	_, err = f.svcP.WithdrawTaskCheckin(ctx, f.pc, id, 1)
	require.NoError(t, err)
	home(f.pc, task.ID, false, true)
	home(c5T4ParentCtx(testC5T1Parent, testC5T1ChildB), task.ID, false, false)
	other := f.createTeacherTask(t, 0, nil, -1, 3)
	home(f.pc, other.ID, false, false)
	_, err = f.svcP.CheckinTask(ctx, f.pc, other.ID, "另一项", 0)
	require.NoError(t, err)
	home(f.pc, task.ID, false, true)
	_, err = f.svcP.ResubmitTaskCheckin(ctx, f.pc, id, TaskCheckinWriteInput{Content: "重交", Version: 2})
	require.NoError(t, err)
	home(f.pc, other.ID, true, false)
}

func TestTaskCheckinC5T4OnceWithdrawnIsNotSubmitted(t *testing.T) {
	f := setupC5T4(t)
	ctx := context.Background()
	task := f.createTeacherTask(t, 0, nil, -1, 3)
	require.NoError(t, f.db.Model(&domain.ParentTask{}).Where("id = ?", task.ID).
		Update("frequency", domain.TaskFrequencyOnce).Error)
	out, err := f.svcP.CheckinTask(ctx, f.pc, task.ID, "一次性任务待撤回", 0)
	require.NoError(t, err)
	checkinID := out["id"].(uint64)
	_, err = f.svcP.WithdrawTaskCheckin(ctx, f.pc, checkinID, 1)
	require.NoError(t, err)

	var persisted domain.TaskCheckIn
	require.NoError(t, f.db.First(&persisted, checkinID).Error)
	assert.False(t, persisted.DeletedAt.Valid, "撤回不是软删，once 必须显式排除 withdrawn 行")
	assert.NotNil(t, persisted.WithdrawnAt)

	for name, item := range map[string]map[string]any{
		"list":   c5T4ListTask(t, f, task.ID),
		"detail": mustGetC5T4Task(t, f, task.ID),
	} {
		t.Run(name, func(t *testing.T) {
			assert.False(t, item["checked_in_today"].(bool))
			assert.False(t, item["submitted_current_period"].(bool))
			assert.False(t, item["responded"].(bool))
			assert.True(t, item["current_checkin"].(map[string]any)["withdrawn"].(bool))
		})
	}
}

func mustGetC5T4Task(t *testing.T, f *c5T1Fixture, taskID uint64) map[string]any {
	t.Helper()
	out, err := f.svcP.GetTask(context.Background(), f.pc, taskID)
	require.NoError(t, err)
	return out
}

func TestTaskCheckinC5T4WithdrawnCannotRequestOrApprovePublic(t *testing.T) {
	f := setupC5T4(t)
	ctx := context.Background()
	task := f.createTeacherTask(t, 0, nil, -1, 3)
	out, err := f.svcP.CheckinTask(ctx, f.pc, task.ID, "撤回后不得重新公开", 0)
	require.NoError(t, err)
	checkinID := out["id"].(uint64)
	_, err = f.svcP.WithdrawTaskCheckin(ctx, f.pc, checkinID, 1)
	require.NoError(t, err)

	// 复现审查场景：记录型任务撤回后，老师通过安全字段重新开启公开。
	req := f.teacherInput(task)
	allowPublic := true
	req.AllowPublic = &allowPublic
	require.NoError(t, f.svcT.UpdateTask(ctx, f.tc, task.ID, legacyTeacherUpdateInput(req)))

	var withdrawn domain.TaskCheckIn
	require.NoError(t, f.db.First(&withdrawn, checkinID).Error)
	require.NotNil(t, withdrawn.WithdrawnAt)
	assert.False(t, withdrawn.IsPublicRequested)

	_, err = f.svcP.RequestPublicCheckin(ctx, f.pc, checkinID)
	assert.ErrorIs(t, err, ErrTaskPublicNotAllowed, "已撤回提交不能重新送审")
	afterRequest := f.reloadC5T4Checkin(t, checkinID)
	assert.False(t, afterRequest.IsPublicRequested)
	assert.Nil(t, afterRequest.PublicApprovedAt)
	assert.NotNil(t, afterRequest.WithdrawnAt)

	// 独立钉住审核入口：即使库里残留一条 withdrawn + pending 的脏状态，
	// 老师也不能批准它；不能依赖申请入口先把状态挡住。
	require.NoError(t, f.db.Model(&domain.TaskCheckIn{}).Where("id = ?", checkinID).Updates(map[string]any{
		"is_public_requested":    true,
		"public_scope_confirmed": false,
		"public_approved_at":     nil,
		"public_approved_by":     0,
		"public_revoked_at":      nil,
	}).Error)
	_, err = f.svcT.ReviewPublicCheckin(ctx, f.tc, task.ID, checkinID, true, true)
	assert.ErrorIs(t, err, ErrTaskPublicStateConflict, "已撤回提交不能被审核通过")
	afterReview := f.reloadC5T4Checkin(t, checkinID)
	assert.False(t, afterReview.PublicScopeConfirmed)
	assert.Nil(t, afterReview.PublicApprovedAt)
	assert.Zero(t, afterReview.PublicApprovedBy)
	assert.NotNil(t, afterReview.WithdrawnAt)

	// 权限边界仍优先于 withdrawn 判定：跨孩子 403、跨园 404、跨班老师 404。
	otherChild := c5T4ParentCtx(testC5T1Parent, testC5T1ChildB)
	_, err = f.svcP.RequestPublicCheckin(ctx, otherChild, checkinID)
	assert.ErrorIs(t, err, ErrParentForbidden)
	otherKG := c5T4ParentCtx(testC5T1Parent, testC5T1ChildA)
	otherKG.KindergartenID = testC5T1KG + 1
	_, err = f.svcP.RequestPublicCheckin(ctx, otherKG, checkinID)
	assert.ErrorIs(t, err, ErrParentNotFound)
	otherTeacher := &TeacherPortalContext{
		UserID: testC5T1Teacher, KindergartenID: testC5T1KG, ClassID: testC5T1OtherClass,
	}
	_, err = f.svcT.ReviewPublicCheckin(ctx, otherTeacher, task.ID, checkinID, true, true)
	assert.ErrorIs(t, err, ErrTeacherNotFound)
}

func TestTaskCheckinC5T4WithdrawnStaysOutOfPublicReads(t *testing.T) {
	f := setupC5T4(t)
	ctx := context.Background()
	task := f.createTeacherTask(t, 0, nil, -1, 3)
	out, err := f.svcP.CheckinTask(ctx, f.pc, task.ID, "撤回内容仅保留历史", 0)
	require.NoError(t, err)
	withdrawnID := out["id"].(uint64)
	_, err = f.svcP.WithdrawTaskCheckin(ctx, f.pc, withdrawnID, 1)
	require.NoError(t, err)

	req := f.teacherInput(task)
	allowPublic := true
	req.AllowPublic = &allowPublic
	require.NoError(t, f.svcT.UpdateTask(ctx, f.tc, task.ID, legacyTeacherUpdateInput(req)))

	// 模拟撤回前已批准字段残留：公开墙与所有 public_visible 派生必须自行排除 withdrawn。
	now := time.Now()
	require.NoError(t, f.db.Model(&domain.TaskCheckIn{}).Where("id = ?", withdrawnID).Updates(map[string]any{
		"is_public_requested":    true,
		"public_scope_confirmed": true,
		"public_approved_at":     now,
		"public_approved_by":     testC5T1Teacher,
		"public_revoked_at":      nil,
	}).Error)

	detail := mustGetC5T4Task(t, f, task.ID)
	assert.False(t, detail["current_checkin"].(map[string]any)["public_visible"].(bool),
		"家长详情不得把撤回内容标成墙上可见")

	teacherOut, err := f.svcT.TaskCheckins(ctx, f.tc, task.ID, "all")
	require.NoError(t, err)
	var teacherItem map[string]any
	for _, item := range teacherOut["list"].([]map[string]any) {
		if item["id"] == withdrawnID {
			teacherItem = item
			break
		}
	}
	require.NotNil(t, teacherItem, "老师列表必须保留 withdrawn 历史")
	assert.False(t, teacherItem["public_visible"].(bool), "老师列表必须与公开墙同口径")

	all, err := f.svcA.ListPublicCheckins(ctx, testC5T1KG, task.ID, "all",
		pagination.Query{Page: 1, PageSize: 20})
	require.NoError(t, err)
	assert.EqualValues(t, 1, all["total"], "withdrawn 历史仍保留在 status=all")
	allItem := findC5T4PublicItem(t, all["list"].([]map[string]any), withdrawnID)
	assert.False(t, allItem["public_visible"].(bool), "管理端历史条目的 public_visible 必须为 false")

	publicOnly, err := f.svcA.ListPublicCheckins(ctx, testC5T1KG, task.ID, "public",
		pagination.Query{Page: 1, PageSize: 20})
	require.NoError(t, err)
	assert.EqualValues(t, 0, publicOnly["total"], "管理端当前公开列表不得包含 withdrawn")

	// 正常未撤回提交仍应能申请、批准并上墙，守住既有公开行为。
	childB := c5T4ParentCtx(testC5T1Parent, testC5T1ChildB)
	controlOut, err := f.svcP.CheckinTask(ctx, childB, task.ID, "正常公开内容", 0)
	require.NoError(t, err)
	controlID := controlOut["id"].(uint64)
	_, err = f.svcP.RequestPublicCheckin(ctx, childB, controlID)
	require.NoError(t, err)
	_, err = f.svcT.ReviewPublicCheckin(ctx, f.tc, task.ID, controlID, true, true)
	require.NoError(t, err)

	wall, err := f.svcP.PublicWall(ctx, f.pc, 1, 50)
	require.NoError(t, err)
	wallIDs := c5T4PublicWallIDs(t, wall)
	assert.Contains(t, wallIDs, controlID)
	assert.NotContains(t, wallIDs, withdrawnID, "撤回内容不得重新出现在班级公开墙")

	otherClass := c5T4ParentCtx(testC5T1Parent, testC5T1ChildA)
	otherClass.CurrentStudent.ClassID = testC5T1OtherClass
	otherWall, err := f.svcP.PublicWall(ctx, otherClass, 1, 50)
	require.NoError(t, err)
	assert.EqualValues(t, 0, otherWall["total"], "跨班公开墙不得泄漏本班内容")
	otherKG := c5T4ParentCtx(testC5T1Parent, testC5T1ChildA)
	otherKG.KindergartenID = testC5T1KG + 1
	otherKGWall, err := f.svcP.PublicWall(ctx, otherKG, 1, 50)
	require.NoError(t, err)
	assert.EqualValues(t, 0, otherKGWall["total"], "跨园公开墙不得泄漏内容")

	publicOnly, err = f.svcA.ListPublicCheckins(ctx, testC5T1KG, task.ID, "public",
		pagination.Query{Page: 1, PageSize: 20})
	require.NoError(t, err)
	assert.EqualValues(t, 1, publicOnly["total"], "当前公开列表只保留正常提交")
	assert.Equal(t, controlID, publicOnly["list"].([]map[string]any)[0]["checkin_id"])

	all, err = f.svcA.ListPublicCheckins(ctx, testC5T1KG, task.ID, "all",
		pagination.Query{Page: 1, PageSize: 20})
	require.NoError(t, err)
	assert.EqualValues(t, 2, all["total"], "status=all 同时保留正常提交与 withdrawn 历史")
	assert.False(t, findC5T4PublicItem(t, all["list"].([]map[string]any), withdrawnID)["public_visible"].(bool))
	assert.True(t, findC5T4PublicItem(t, all["list"].([]map[string]any), controlID)["public_visible"].(bool))

	_, err = f.svcA.ListPublicCheckins(ctx, testC5T1KG+1, task.ID, "all",
		pagination.Query{Page: 1, PageSize: 20})
	assert.ErrorIs(t, err, errTaskNotFound, "管理端跨园读取必须保持 404")
}

func (f *c5T1Fixture) reloadC5T4Checkin(t *testing.T, id uint64) domain.TaskCheckIn {
	t.Helper()
	var checkin domain.TaskCheckIn
	require.NoError(t, f.db.First(&checkin, id).Error)
	return checkin
}

func findC5T4PublicItem(t *testing.T, list []map[string]any, checkinID uint64) map[string]any {
	t.Helper()
	for _, item := range list {
		if item["checkin_id"] == checkinID {
			return item
		}
	}
	t.Fatalf("checkin %d not found in public list", checkinID)
	return nil
}

func c5T4PublicWallIDs(t *testing.T, out map[string]any) []uint64 {
	t.Helper()
	list := out["list"].([]map[string]any)
	ids := make([]uint64, 0, len(list))
	for _, item := range list {
		ids = append(ids, item["checkin_id"].(uint64))
	}
	return ids
}
