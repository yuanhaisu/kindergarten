package service

// W2-2 老师回执（G-14 + W2-1 P2）：列表/详情计数、status=unconfirmed 过滤、
// 批量统计去 N+1、read-status 名单四态与分页、多孩按家长去重、非枚举职务码归一。
// TC-NEW-NTC-0021..0028。夹具复用 notice_multitarget_test.go（园所 990201）。

import (
	"context"
	"fmt"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"

	"kindergarten-server/internal/config"
	"kindergarten-server/internal/domain"
	"kindergarten-server/internal/repository"
)

// teacherNoticeRowByID 从列表结果里按通知 id 取行。
func teacherNoticeRowByID(t *testing.T, result map[string]any, id uint64) map[string]any {
	t.Helper()
	rows, ok := result["list"].([]map[string]any)
	require.True(t, ok)
	for _, row := range rows {
		if row["id"] == id {
			return row
		}
	}
	t.Fatalf("列表中没有通知 %d", id)
	return nil
}

// teacherReceiptRoster 建三名小一班家长：已读未确认、已确认、未读。
func teacherReceiptRoster(t *testing.T, f *nmtFixture) {
	t.Helper()
	addNMTExtraParent(t, f, nmtParentReadOnly, nmtStudentReadOnly, f.classA, "已读未确认家长", "mother")
	addNMTExtraParent(t, f, nmtParentConfirmed, nmtStudentConfirmed, f.classA, "已确认家长", "father")
}

// TC-NEW-NTC-0021：列表行与详情 read_stats 的 confirmed/unconfirmed 一致；
// need_confirm=false 时确认类计数恒为 0。
func TestTeacherNoticeReceipt_ListAndDetailCounts(t *testing.T) {
	f := newNMTFixture(t)
	ctx := context.Background()
	teacherReceiptRoster(t, f)

	id := createParentNotice(t, f, TeacherNoticeInput{
		Category: "homework", Title: "回执计数", Content: "正文", NeedConfirm: true,
	})
	readAt := time.Now()
	confirmAt := readAt.Add(time.Minute)
	insertNoticeReadLog(t, f, id, nmtParentReadOnly, readAt, nil)
	insertNoticeReadLog(t, f, id, nmtParentConfirmed, readAt, &confirmAt)

	list, err := f.svcT.ListNotices(ctx, f.tc, TeacherNoticeListFilter{}, 1, 20)
	require.NoError(t, err)
	row := teacherNoticeRowByID(t, list, id)
	assert.EqualValues(t, 2, row["read_count"])
	assert.EqualValues(t, 3, row["total_count"], "分母=目标范围去重家长数（990210/990212/990213）")
	assert.Equal(t, "66%", row["read_rate"])
	assert.EqualValues(t, 1, row["confirmed_count"])
	assert.EqualValues(t, 1, row["unconfirmed_count"])

	detail, err := f.svcT.GetNotice(ctx, f.tc, id)
	require.NoError(t, err)
	stats, ok := detail["read_stats"].(map[string]any)
	require.True(t, ok)
	assert.EqualValues(t, row["read_count"], stats["read_count"])
	assert.EqualValues(t, row["total_count"], stats["total_count"])
	assert.EqualValues(t, row["confirmed_count"], stats["confirmed_count"])
	assert.EqualValues(t, row["unconfirmed_count"], stats["unconfirmed_count"])

	// need_confirm=false：历史脏确认日志不得让「无需确认」的通知显示确认数。
	plainID := createParentNotice(t, f, TeacherNoticeInput{
		Category: "other", Title: "无需确认", Content: "正文",
	})
	insertNoticeReadLog(t, f, plainID, nmtParentReadOnly, readAt, &confirmAt)

	listPlain, err := f.svcT.ListNotices(ctx, f.tc, TeacherNoticeListFilter{}, 1, 20)
	require.NoError(t, err)
	plainRow := teacherNoticeRowByID(t, listPlain, plainID)
	assert.EqualValues(t, 1, plainRow["read_count"])
	assert.EqualValues(t, 0, plainRow["confirmed_count"])
	assert.EqualValues(t, 0, plainRow["unconfirmed_count"])

	plainDetail, err := f.svcT.GetNotice(ctx, f.tc, plainID)
	require.NoError(t, err)
	plainStats := plainDetail["read_stats"].(map[string]any)
	assert.EqualValues(t, 0, plainStats["confirmed_count"])
	assert.EqualValues(t, 0, plainStats["unconfirmed_count"])
}

// TC-NEW-NTC-0022：status=unconfirmed 只返回「已发布 + need_confirm + 存在已读未确认家长」，
// 与 category / 分页组合的 total 正确；未读家长与已确认家长不进入该筛选。
func TestTeacherNoticeReceipt_UnconfirmedListFilter(t *testing.T) {
	f := newNMTFixture(t)
	ctx := context.Background()
	teacherReceiptRoster(t, f)
	readAt := time.Now()
	confirmAt := readAt.Add(time.Minute)

	matchHomework := createParentNotice(t, f, TeacherNoticeInput{
		Category: "homework", Title: "命中-作业", Content: "正文", NeedConfirm: true,
	})
	matchOther := createParentNotice(t, f, TeacherNoticeInput{
		Category: "other", Title: "命中-其他", Content: "正文", NeedConfirm: true,
	})
	unread := createParentNotice(t, f, TeacherNoticeInput{
		Category: "other", Title: "全员未读", Content: "正文", NeedConfirm: true,
	})
	confirmedOnly := createParentNotice(t, f, TeacherNoticeInput{
		Category: "other", Title: "已全部确认", Content: "正文", NeedConfirm: true,
	})
	noNeed := createParentNotice(t, f, TeacherNoticeInput{
		Category: "other", Title: "无需确认", Content: "正文",
	})
	insertNoticeReadLog(t, f, matchHomework, nmtParentReadOnly, readAt, nil)
	insertNoticeReadLog(t, f, matchOther, nmtParentReadOnly, readAt, nil)
	insertNoticeReadLog(t, f, confirmedOnly, nmtParentConfirmed, readAt, &confirmAt)
	insertNoticeReadLog(t, f, noNeed, nmtParentReadOnly, readAt, nil)
	_ = unread

	all, err := f.svcT.ListNotices(ctx, f.tc, TeacherNoticeListFilter{Unconfirmed: true}, 1, 20)
	require.NoError(t, err)
	assert.Equal(t, int64(2), all["total"])
	allRows := all["list"].([]map[string]any)
	ids := make([]uint64, 0, len(allRows))
	for _, row := range allRows {
		ids = append(ids, row["id"].(uint64))
	}
	assert.ElementsMatch(t, []uint64{matchHomework, matchOther}, ids,
		"只有「已读未确认」的已发布待确认通知入列")

	byCategory, err := f.svcT.ListNotices(ctx, f.tc,
		TeacherNoticeListFilter{Unconfirmed: true, Category: "homework"}, 1, 20)
	require.NoError(t, err)
	assert.Equal(t, int64(1), byCategory["total"])
	assert.Equal(t, matchHomework, teacherNoticeRowByID(t, byCategory, matchHomework)["id"])

	page1, err := f.svcT.ListNotices(ctx, f.tc, TeacherNoticeListFilter{Unconfirmed: true}, 1, 1)
	require.NoError(t, err)
	assert.Equal(t, int64(2), page1["total"], "total 是筛选后的全量，不随分页变化")
	page1Rows := page1["list"].([]map[string]any)
	require.Len(t, page1Rows, 1)
	page2, err := f.svcT.ListNotices(ctx, f.tc, TeacherNoticeListFilter{Unconfirmed: true}, 2, 1)
	require.NoError(t, err)
	assert.Equal(t, int64(2), page2["total"])
	page2Rows := page2["list"].([]map[string]any)
	require.Len(t, page2Rows, 1)
	assert.NotEqual(t, page1Rows[0]["id"], page2Rows[0]["id"], "两页不应重复同一行")
}

// TC-NEW-NTC-0023：列表批量统计无 N+1——1 条与 20 条的查询数相同。
func TestTeacherNoticeReceipt_ListStatsBatchNoNPlusOne(t *testing.T) {
	f := newNMTFixture(t)
	ctx := context.Background()
	for i := 0; i < 20; i++ {
		createParentNotice(t, f, TeacherNoticeInput{
			Category: "other", Title: fmt.Sprintf("批量通知 %d", i), Content: "正文", NeedConfirm: true,
		})
	}

	counter := &noticeQueryCounter{}
	counted := f.db.Session(&gorm.Session{Logger: counter})
	svc := NewTeacherPortalService(counted, nil,
		repository.NewPickupRepo(counted), repository.NewMessageRepo(counted),
		repository.NewNoticeRepo(counted), nil, config.FaceConfig{})

	_, err := svc.ListNotices(ctx, f.tc, TeacherNoticeListFilter{}, 1, 1)
	require.NoError(t, err)
	single := counter.value()

	counter.reset()
	_, err = svc.ListNotices(ctx, f.tc, TeacherNoticeListFilter{}, 1, 20)
	require.NoError(t, err)
	full := counter.value()

	t.Logf("1 条查询数=%d，20 条查询数=%d", single, full)
	assert.Equal(t, single, full, "查询数不随行数增长")
	assert.LessOrEqual(t, full, int64(8), "Count/Find/班级名/附件数/统计聚合等常数查询")
}

// TC-NEW-NTC-0024：NoticeReadStats 的 confirmed 与 read 同为目标范围口径，
// 无关班家长与不存在用户的脏日志不计入。
func TestNoticeReadStats_TargetScopeExcludesDirtyLogs(t *testing.T) {
	f := newNMTFixture(t)
	ctx := context.Background()
	id := createParentNotice(t, f, TeacherNoticeInput{
		Category: "other", Title: "目标范围统计", Content: "正文", NeedConfirm: true,
	})
	teacherReceiptRoster(t, f)
	readAt := time.Now()
	confirmAt := readAt.Add(time.Minute)
	insertNoticeReadLog(t, f, id, nmtParentReadOnly, readAt, nil)
	insertNoticeReadLog(t, f, id, nmtParentConfirmed, readAt, &confirmAt)
	// 目标范围外：990211 的孩子只在无关班 C；990217 没有任何幼儿关系。
	insertNoticeReadLog(t, f, id, testNMTParent2, readAt, &confirmAt)
	insertNoticeReadLog(t, f, id, nmtUserNoChildren, readAt, &confirmAt)

	readUsers, confirmed, total, err := f.repo.NoticeReadStats(ctx, testNMTKG, id)
	require.NoError(t, err)
	assert.EqualValues(t, 2, readUsers)
	assert.EqualValues(t, 1, confirmed)
	assert.EqualValues(t, 3, total, "分母=目标范围去重家长数")
	assert.LessOrEqual(t, confirmed, readUsers, "confirmed 必须是 read 的子集")
}

// TC-NEW-NTC-0025：read-status 四态过滤——unread 无读日志、unconfirmed 已读未确认、
// confirmed 已确认、read 含已确认；默认 unread。
func TestTeacherNoticeReceipt_ReadStatusFourStates(t *testing.T) {
	f := newNMTFixture(t)
	ctx := context.Background()
	id := createParentNotice(t, f, TeacherNoticeInput{
		Category: "other", Title: "回执四态", Content: "正文", NeedConfirm: true,
	})
	teacherReceiptRoster(t, f) // 990212 已读未确认、990213 已确认；990210 未读
	readAt := time.Now()
	confirmAt := readAt.Add(time.Minute)
	insertNoticeReadLog(t, f, id, nmtParentReadOnly, readAt, nil)
	insertNoticeReadLog(t, f, id, nmtParentConfirmed, readAt, &confirmAt)

	cases := []struct {
		status string
		want   []uint64
	}{
		{"", []uint64{testNMTParent}},
		{"unread", []uint64{testNMTParent}},
		{"unconfirmed", []uint64{nmtParentReadOnly}},
		{"confirmed", []uint64{nmtParentConfirmed}},
		{"read", []uint64{nmtParentReadOnly, nmtParentConfirmed}},
	}
	for _, tc := range cases {
		t.Run("status="+tc.status, func(t *testing.T) {
			res, err := f.svcT.NoticeReadStatus(ctx, f.tc, id, tc.status, 1, 20)
			require.NoError(t, err)
			rows := res["list"].([]map[string]any)
			got := make([]uint64, 0, len(rows))
			for _, row := range rows {
				got = append(got, row["user_id"].(uint64))
				assert.Equal(t, row["is_read"], row["read_at"] != nil, "is_read 与 read_at 应一致")
				assert.Equal(t, row["is_confirmed"], row["confirmed_at"] != nil, "is_confirmed 与 confirmed_at 应一致")
			}
			assert.ElementsMatch(t, tc.want, got)
			// 四个计数是全量口径，不随 status 变化。
			assert.EqualValues(t, 2, res["read_count"])
			assert.EqualValues(t, 1, res["unread_count"])
			assert.EqualValues(t, 1, res["confirmed_count"])
			assert.EqualValues(t, 1, res["unconfirmed_count"])
			assert.EqualValues(t, 3, res["total_count"])
		})
	}

	_, err := f.svcT.NoticeReadStatus(ctx, f.tc, id, "bogus", 1, 20)
	assert.ErrorIs(t, err, ErrTeacherInvalidParams, "非法 status 应拒绝")
}

// TC-NEW-NTC-0026：read-status 分页与计数独立；不可见通知 404；
// need_confirm=false 的确认类状态返回空名单且计数归 0。
func TestTeacherNoticeReceipt_ReadStatusPaginationAndScope(t *testing.T) {
	f := newNMTFixture(t)
	ctx := context.Background()
	id := createParentNotice(t, f, TeacherNoticeInput{
		Category: "other", Title: "分页与计数", Content: "正文", NeedConfirm: true,
	})
	teacherReceiptRoster(t, f)
	addNMTExtraParent(t, f, nmtParentUnread2, nmtStudentUnread2, f.classA, "第二位未读家长", "mother")
	readAt := time.Now()
	confirmAt := readAt.Add(time.Minute)
	insertNoticeReadLog(t, f, id, nmtParentReadOnly, readAt, nil)
	insertNoticeReadLog(t, f, id, nmtParentConfirmed, readAt, &confirmAt)
	// 990210、990214 未读 → unread=2；990212 已读未确认；990213 已确认。
	wantCounts := map[string]int64{
		"read_count": 2, "unread_count": 2, "confirmed_count": 1, "unconfirmed_count": 1, "total_count": 4,
	}

	page1, err := f.svcT.NoticeReadStatus(ctx, f.tc, id, "unread", 1, 1)
	require.NoError(t, err)
	assert.Equal(t, int64(2), page1["total"], "total 是筛选后的行数")
	assert.Len(t, page1["list"].([]map[string]any), 1)
	for key, want := range wantCounts {
		assert.EqualValues(t, want, page1[key], key)
	}

	page2, err := f.svcT.NoticeReadStatus(ctx, f.tc, id, "unread", 2, 1)
	require.NoError(t, err)
	assert.Equal(t, int64(2), page2["total"])
	page2Rows := page2["list"].([]map[string]any)
	require.Len(t, page2Rows, 1)
	for key, want := range wantCounts {
		assert.EqualValues(t, want, page2[key], "翻页不改变 "+key)
	}
	page1Rows := page1["list"].([]map[string]any)
	assert.NotEqual(t, page1Rows[0]["user_id"], page2Rows[0]["user_id"])

	readPage, err := f.svcT.NoticeReadStatus(ctx, f.tc, id, "read", 1, 1)
	require.NoError(t, err)
	assert.Equal(t, int64(2), readPage["total"], "read 含已确认")
	for key, want := range wantCounts {
		assert.EqualValues(t, want, readPage[key], "切换 status 不改变 "+key)
	}

	// 不可见：同园但不在目标班任教、也不是草稿作者。
	otherTeacher := &TeacherPortalContext{UserID: 990299, KindergartenID: testNMTKG, ClassID: f.classC}
	_, err = f.svcT.NoticeReadStatus(ctx, otherTeacher, id, "", 1, 20)
	assert.ErrorIs(t, err, ErrTeacherNotFound)

	// need_confirm=false：即使有历史脏确认日志也不出名单、不计数。
	plainID := createParentNotice(t, f, TeacherNoticeInput{
		Category: "other", Title: "无需确认-回执", Content: "正文",
	})
	insertNoticeReadLog(t, f, plainID, nmtParentReadOnly, readAt, &confirmAt)
	plain, err := f.svcT.NoticeReadStatus(ctx, f.tc, plainID, "confirmed", 1, 20)
	require.NoError(t, err)
	assert.Equal(t, int64(0), plain["total"])
	assert.Empty(t, plain["list"].([]map[string]any))
	assert.EqualValues(t, 0, plain["confirmed_count"])
	assert.EqualValues(t, 0, plain["unconfirmed_count"])
	assert.EqualValues(t, 1, plain["read_count"])
}

// TC-NEW-NTC-0027：多孩按家长去重——同一家长在同一目标班有两个孩子时只出一行，
// 取目标范围内最小 student_id 作代表；total=去重家长数。
func TestTeacherNoticeReceipt_RosterDedupesParentAcrossChildren(t *testing.T) {
	f := newNMTFixture(t)
	ctx := context.Background()
	// 给双孩家长 990210 在小一班再挂一个孩子（原 990220 也在小一班）。
	addNMTExtraParent(t, f, testNMTParent, nmtStudentDualA, f.classA, "双孩家长", "mother")
	id := createParentNotice(t, f, TeacherNoticeInput{
		Category: "other", Title: "同班多孩", Content: "正文", NeedConfirm: true,
	})
	insertNoticeReadLog(t, f, id, testNMTParent, time.Now(), nil)

	res, err := f.svcT.NoticeReadStatus(ctx, f.tc, id, "read", 1, 20)
	require.NoError(t, err)
	rows := res["list"].([]map[string]any)
	require.Len(t, rows, 1, "同一家长只出一行")
	assert.EqualValues(t, testNMTParent, rows[0]["user_id"])
	assert.Equal(t, "测试学生990220", rows[0]["student_name"], "取目标范围内最小 student_id 作代表")
	assert.Equal(t, int64(1), res["total"], "total=去重家长数")
	assert.EqualValues(t, 1, res["total_count"])
}

// TC-NEW-NTC-0028：非枚举职务码（volunteer）在家长端 creator 中归一为空 role/role_label，
// class_name 仍按目标班与任教班交集返回。
func TestParentNoticeCreator_NonEnumeratedTitleNormalized(t *testing.T) {
	f := newNMTFixture(t)
	ctx := context.Background()
	var users int64
	require.NoError(t, f.db.Model(&domain.User{}).Where("id = ?", nmtTeacherVolunteer).Count(&users).Error)
	if users == 0 {
		require.NoError(t, f.db.Create(&domain.User{
			BaseModel: domain.BaseModel{ID: nmtTeacherVolunteer}, Phone: "13900990216", Nickname: "志愿老师",
		}).Error)
	}
	require.NoError(t, f.db.Create(&domain.ClassTeacher{
		ClassID: f.classA, UserID: nmtTeacherVolunteer, Title: domain.TeacherTitle("volunteer"), Status: 1,
	}).Error)
	volunteerTC := &TeacherPortalContext{
		UserID: nmtTeacherVolunteer, KindergartenID: testNMTKG, ClassID: f.classA,
	}

	out, err := f.svcT.CreateNotice(ctx, volunteerTC, TeacherNoticeInput{
		Category: "other", Title: "枚举外职务", Content: "正文", ClassIDs: []uint64{f.classA},
	})
	require.NoError(t, err)
	id := out["id"].(uint64)

	list, err := f.svcP.ListNotices(ctx, f.pcMulti, "", 1, 20)
	require.NoError(t, err)
	item := parentNoticeListItems(t, list)[id]
	creator := item["creator"].(map[string]any)
	assert.Equal(t, "志愿老师", creator["nickname"])
	assert.Equal(t, "", creator["role"], "枚举外职务码不得原样透传")
	assert.Equal(t, "", creator["role_label"])
	assert.Equal(t, "测试小一班", creator["class_name"], "班级归属仍保留")

	detail, err := f.svcP.GetNotice(ctx, f.pcMulti, id)
	require.NoError(t, err)
	detailCreator := detail["creator"].(map[string]any)
	assert.Equal(t, "", detailCreator["role"])
	assert.Equal(t, "", detailCreator["role_label"])
	assert.Equal(t, "测试小一班", detailCreator["class_name"])
}
