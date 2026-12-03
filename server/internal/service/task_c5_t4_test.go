package service

import (
	"context"
	"fmt"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"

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
