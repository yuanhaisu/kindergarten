package service

// W2-1 家长通知读侧：pending 筛选 / 家庭级计数 / creator byline / 已读越权与幂等。
// 复用 notice_multitarget_test.go 的真实 MySQL 夹具（园所 990201，双孩家长 pcMulti）。
// 对应 brief 的 TC-W2-01..05 与 TC-W2-08，以及 NoticeReadStats 的脏日志隔离（G-11）。

import (
	"context"
	"sync"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"

	"kindergarten-server/internal/config"
	"kindergarten-server/internal/domain"
	"kindergarten-server/internal/repository"
)

func parentNoticeReadLogs(t *testing.T, f *nmtFixture, noticeID uint64) int64 {
	t.Helper()
	var n int64
	require.NoError(t, f.db.Model(&domain.NoticeReadLog{}).
		Where("notice_id = ?", noticeID).Count(&n).Error)
	return n
}

// setNoticePublishedAt 让同批创建的通知有确定的时间顺序：列表只按 published_at DESC 排，
// 秒级同值时 MySQL 的顺序不稳定，分页断言会假失败。
func setNoticePublishedAt(t *testing.T, f *nmtFixture, noticeID uint64, at time.Time) {
	t.Helper()
	require.NoError(t, f.db.Model(&domain.Notice{}).
		Where("id = ?", noticeID).Update("published_at", at).Error)
}

// TC-W2-01：pending=true 只返回待确认通知；分页 total 为筛选后总数，翻页无重复/遗漏。
func TestParentNoticePending_Pagination(t *testing.T) {
	f := newParentNoticeFieldsFixture(t)
	ctx := context.Background()
	base := time.Now().Add(-time.Hour)

	pendingIDs := make([]uint64, 0, 3)
	for i := 0; i < 3; i++ {
		id := createParentNotice(t, f, TeacherNoticeInput{
			Category: "other", Title: "待确认", Content: "正文", NeedConfirm: true,
		})
		setNoticePublishedAt(t, f, id, base.Add(-time.Duration(i)*time.Minute))
		pendingIDs = append(pendingIDs, id)
	}
	for i := 0; i < 2; i++ {
		id := createParentNotice(t, f, TeacherNoticeInput{
			Category: "other", Title: "普通通知", Content: "正文",
		})
		setNoticePublishedAt(t, f, id, base.Add(-time.Duration(10+i)*time.Minute))
	}

	seen := make(map[uint64]bool, len(pendingIDs))
	for page := 1; page <= 3; page++ {
		result, err := f.svcP.ListNoticesFiltered(ctx, f.pcMulti,
			ParentNoticeListFilter{Pending: parentNoticeBoolPtr(true)}, page, 1)
		require.NoError(t, err)
		assert.Equal(t, int64(3), result["total"], "total 是筛选后总数，不随页变化")
		items, ok := result["list"].([]map[string]any)
		require.True(t, ok)
		require.Len(t, items, 1)
		id := items[0]["id"].(uint64)
		assert.False(t, seen[id], "同一通知不应重复出现")
		seen[id] = true
		assert.True(t, items[0]["need_confirm"].(bool))
		assert.False(t, items[0]["is_read"].(bool))
	}
	require.Len(t, seen, len(pendingIDs), "翻页应覆盖全部待确认通知")
	for _, id := range pendingIDs {
		assert.True(t, seen[id], "待确认通知 %d 不应遗漏", id)
	}

	// 越界页返回空列表而不是报错。
	result, err := f.svcP.ListNoticesFiltered(ctx, f.pcMulti,
		ParentNoticeListFilter{Pending: parentNoticeBoolPtr(true)}, 4, 1)
	require.NoError(t, err)
	assert.Equal(t, int64(3), result["total"])
	assert.Empty(t, result["list"].([]map[string]any))

	// pending=false 取补集：只返回无需确认或已确认的通知。
	notPending, err := f.svcP.ListNoticesFiltered(ctx, f.pcMulti,
		ParentNoticeListFilter{Pending: parentNoticeBoolPtr(false)}, 1, 20)
	require.NoError(t, err)
	assert.Equal(t, int64(2), notPending["total"])
}

// TC-W2-02：pending_count / unread_count 是家庭级全量，不随 category / is_read / pending / 分页变化；
// 多孩同一通知只计 1。
func TestParentNoticeCounts_FamilyWideAndFilterIndependent(t *testing.T) {
	f := newParentNoticeFieldsFixture(t)
	ctx := context.Background()

	dual := createParentNotice(t, f, TeacherNoticeInput{
		Category: "homework", Title: "双班待确认", Content: "正文", NeedConfirm: true,
		ClassIDs: []uint64{f.classA, f.classB},
	})
	createParentNotice(t, f, TeacherNoticeInput{
		Category: "other", Title: "小一待确认", Content: "正文", NeedConfirm: true,
	})
	createParentNotice(t, f, TeacherNoticeInput{
		Category: "other", Title: "小二待确认", Content: "正文", NeedConfirm: true,
	})
	createParentNotice(t, f, TeacherNoticeInput{Category: "other", Title: "普通一", Content: "正文"})
	createParentNotice(t, f, TeacherNoticeInput{Category: "other", Title: "普通二", Content: "正文"})

	all, err := f.svcP.ListNotices(ctx, f.pcMulti, "", 1, 20)
	require.NoError(t, err)
	assert.Equal(t, int64(5), all["total"], "双班通知对双孩家长只出一行")
	assert.EqualValues(t, 3, all["pending_count"], "双班通知只计 1 次 pending")
	assert.EqualValues(t, 5, all["unread_count"])

	cases := []struct {
		name   string
		filter ParentNoticeListFilter
		page   int
		size   int
	}{
		{"category", ParentNoticeListFilter{Category: "homework"}, 1, 20},
		{"is_read true", ParentNoticeListFilter{IsRead: parentNoticeBoolPtr(true)}, 1, 20},
		{"is_read false", ParentNoticeListFilter{IsRead: parentNoticeBoolPtr(false)}, 1, 20},
		{"pending true", ParentNoticeListFilter{Pending: parentNoticeBoolPtr(true)}, 1, 20},
		{"pending false", ParentNoticeListFilter{Pending: parentNoticeBoolPtr(false)}, 1, 20},
		{"second page", ParentNoticeListFilter{}, 2, 2},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			result, err := f.svcP.ListNoticesFiltered(ctx, f.pcMulti, tc.filter, tc.page, tc.size)
			require.NoError(t, err)
			assert.EqualValues(t, 3, result["pending_count"], "counts 不受过滤条件影响")
			assert.EqualValues(t, 5, result["unread_count"], "counts 不受过滤条件影响")
		})
	}

	// 确认双班通知：pending/unread 各降 1（确认同时写读记录），仍按通知去重。
	_, err = f.svcP.ConfirmNotice(ctx, f.pcMulti, dual)
	require.NoError(t, err)
	after, err := f.svcP.ListNotices(ctx, f.pcMulti, "", 1, 20)
	require.NoError(t, err)
	assert.EqualValues(t, 2, after["pending_count"])
	assert.EqualValues(t, 4, after["unread_count"])
}

// TC-W2-03：creator 的 role / role_label / class_name 来自「目标班 ∩ 任教班」稳定排序第一条。
func TestParentNoticeCreator_RoleAndClassFromTargetIntersection(t *testing.T) {
	f := newParentNoticeFieldsFixture(t)
	ctx := context.Background()

	// 夹具：作者在 classA 是主班、classB 是副班。
	toA := createParentNotice(t, f, TeacherNoticeInput{
		Category: "other", Title: "只发小一", Content: "正文", ClassIDs: []uint64{f.classA},
	})
	toB := createParentNotice(t, f, TeacherNoticeInput{
		Category: "other", Title: "只发小二", Content: "正文", ClassIDs: []uint64{f.classB},
	})
	toBoth := createParentNotice(t, f, TeacherNoticeInput{
		Category: "other", Title: "两班都发", Content: "正文", ClassIDs: []uint64{f.classB, f.classA},
	})

	list, err := f.svcP.ListNotices(ctx, f.pcMulti, "", 1, 20)
	require.NoError(t, err)
	items := parentNoticeListItems(t, list)
	cases := []struct {
		id        uint64
		role      string
		roleLabel string
		className string
	}{
		{toA, "head", "主班老师", "测试小一班"},
		{toB, "assistant", "副班老师", "测试小二班"},
		{toBoth, "head", "主班老师", "测试小一班"}, // class_id 升序第一条
	}
	for _, tc := range cases {
		creator, ok := items[tc.id]["creator"].(map[string]any)
		require.True(t, ok)
		assert.Equal(t, tc.role, creator["role"])
		assert.Equal(t, tc.roleLabel, creator["role_label"])
		assert.Equal(t, tc.className, creator["class_name"])

		detail, err := f.svcP.GetNotice(ctx, f.pcMulti, tc.id)
		require.NoError(t, err)
		dCreator, ok := detail["creator"].(map[string]any)
		require.True(t, ok)
		assert.Equal(t, tc.role, dCreator["role"], "详情与列表同源")
		assert.Equal(t, tc.roleLabel, dCreator["role_label"])
		assert.Equal(t, tc.className, dCreator["class_name"])
	}
}

// TC-W2-04：PUT /read 的可见性校验——无关班 / 未发布 / 不存在 / 跨园一律 ErrParentNotFound 且不写日志。
func TestParentNoticeMarkRead_RejectsInvisibleAndWritesNoLog(t *testing.T) {
	f := newParentNoticeFieldsFixture(t)
	ctx := context.Background()

	visible := createParentNotice(t, f, TeacherNoticeInput{
		Category: "other", Title: "小一通知", Content: "正文", ClassIDs: []uint64{f.classA},
	})
	draft := createParentNotice(t, f, TeacherNoticeInput{
		Category: "other", Title: "草稿", Content: "正文", Status: noticeStatusPtr(0),
	})

	assert.ErrorIs(t, f.svcP.MarkNoticeRead(ctx, f.pcMiss, visible), ErrParentNotFound,
		"无关班家长不可标记已读")
	assert.ErrorIs(t, f.svcP.MarkNoticeRead(ctx, f.pcMulti, draft), ErrParentNotFound,
		"草稿不可标记已读")
	assert.ErrorIs(t, f.svcP.MarkNoticeRead(ctx, f.pcMulti, 999999999), ErrParentNotFound,
		"不存在的通知不可标记已读")

	crossKG := &ParentPortalContext{
		UserID:         testNMTParent,
		KindergartenID: 990299,
		Students:       f.pcMulti.Students,
	}
	assert.ErrorIs(t, f.svcP.MarkNoticeRead(ctx, crossKG, visible), ErrParentNotFound,
		"跨园家长不可标记已读")

	assert.Zero(t, parentNoticeReadLogs(t, f, visible), "越权调用不得写读日志")
	assert.Zero(t, parentNoticeReadLogs(t, f, draft), "草稿调用不得写读日志")

	// 合法调用才落日志。
	require.NoError(t, f.svcP.MarkNoticeRead(ctx, f.pcMulti, visible))
	assert.EqualValues(t, 1, parentNoticeReadLogs(t, f, visible))
}

// TC-W2-05：GET 详情是只读接口——首次打开不写已读，只有显式 PUT /read 才改变状态。
func TestParentNoticeDetail_DoesNotMarkRead(t *testing.T) {
	f := newParentNoticeFieldsFixture(t)
	ctx := context.Background()
	id := createParentNotice(t, f, TeacherNoticeInput{
		Category: "other", Title: "只读详情", Content: "正文",
	})

	for i := 0; i < 2; i++ {
		detail, err := f.svcP.GetNotice(ctx, f.pcMulti, id)
		require.NoError(t, err)
		assert.False(t, detail["is_read"].(bool), "GET 不得隐式标记已读")
		assert.Nil(t, detail["read_at"])
	}
	assert.Zero(t, parentNoticeReadLogs(t, f, id), "GET 不应产生读日志")

	require.NoError(t, f.svcP.MarkNoticeRead(ctx, f.pcMulti, id))
	detail, err := f.svcP.GetNotice(ctx, f.pcMulti, id)
	require.NoError(t, err)
	assert.True(t, detail["is_read"].(bool))
	assert.NotNil(t, detail["read_at"])
}

// TC-W2-08：读日志软删后 unread / pending 回归；重复已读幂等（不刷新 read_at）。
func TestParentNoticeReadLog_SoftDeleteRestoresUnreadAndIdempotent(t *testing.T) {
	f := newParentNoticeFieldsFixture(t)
	ctx := context.Background()
	id := createParentNotice(t, f, TeacherNoticeInput{
		Category: "other", Title: "软删回归", Content: "正文", NeedConfirm: true,
	})

	require.NoError(t, f.svcP.MarkNoticeRead(ctx, f.pcMulti, id))
	readState, err := f.svcP.ListNotices(ctx, f.pcMulti, "", 1, 20)
	require.NoError(t, err)
	assert.EqualValues(t, 0, readState["unread_count"])
	assert.EqualValues(t, 1, readState["pending_count"])

	// 重复已读不刷新 read_at。
	var first domain.NoticeReadLog
	require.NoError(t, f.db.Where("notice_id = ? AND user_id = ?", id, testNMTParent).First(&first).Error)
	require.NoError(t, f.svcP.MarkNoticeRead(ctx, f.pcMulti, id))
	var second domain.NoticeReadLog
	require.NoError(t, f.db.Where("notice_id = ? AND user_id = ?", id, testNMTParent).First(&second).Error)
	assert.Equal(t, first.ReadAt, second.ReadAt, "重复已读不得刷新 read_at")

	// 软删读日志：计数回到未读，pending 回到待确认。
	require.NoError(t, f.db.Where("id = ?", first.ID).Delete(&domain.NoticeReadLog{}).Error)
	unread, err := f.svcP.ListNotices(ctx, f.pcMulti, "", 1, 20)
	require.NoError(t, err)
	assert.EqualValues(t, 1, unread["unread_count"], "软删的读日志不算已读")
	assert.EqualValues(t, 1, unread["pending_count"])
	item := parentNoticeListItems(t, unread)[id]
	assert.False(t, item["is_read"].(bool))

	// 再次已读：复活软删记录（软删行占用唯一索引，直接插入会撞键）。
	require.NoError(t, f.svcP.MarkNoticeRead(ctx, f.pcMulti, id))
	revived, err := f.svcP.ListNotices(ctx, f.pcMulti, "", 1, 20)
	require.NoError(t, err)
	assert.EqualValues(t, 0, revived["unread_count"])
	var resurrected domain.NoticeReadLog
	require.NoError(t, f.db.Where("notice_id = ? AND user_id = ?", id, testNMTParent).First(&resurrected).Error)
	assert.False(t, resurrected.DeletedAt.Valid, "软删记录应被复活而不是新建")
}

// G-11：NoticeReadStats 的已读分子只统计目标范围内（本园目标班的家长）的读日志。
func TestParentNoticeReadStats_IgnoresOutOfTargetReadLogs(t *testing.T) {
	f := newParentNoticeFieldsFixture(t)
	ctx := context.Background()
	id := createParentNotice(t, f, TeacherNoticeInput{
		Category: "other", Title: "脏日志隔离", Content: "正文", ClassIDs: []uint64{f.classA},
	})
	require.NoError(t, f.svcP.MarkNoticeRead(ctx, f.pcMulti, id))

	// 脏数据：无关班家长 + 非本园用户直接写读日志（模拟修复前无校验的写入）。
	now := time.Now()
	require.NoError(t, f.db.Create(&domain.NoticeReadLog{NoticeID: id, UserID: testNMTParent2, ReadAt: now}).Error)
	require.NoError(t, f.db.Create(&domain.NoticeReadLog{NoticeID: id, UserID: 990299, ReadAt: now}).Error)

	readUsers, _, parentTotal, err := f.repo.NoticeReadStats(ctx, testNMTKG, id)
	require.NoError(t, err)
	assert.EqualValues(t, 1, readUsers, "非目标范围内的读日志不得计入已读人数")
	assert.EqualValues(t, 1, parentTotal, "分母（目标范围家长数）仍为 1")
}

// TC-NEW-NTC-0042：G7 存量撤回通知只读展示；列表不返回，读/确认仍拒绝。
func TestParentNoticeRevoked_DetailReadOnly(t *testing.T) {
	f := newNMTFixture(t)
	ctx := context.Background()
	id := createParentNotice(t, f, TeacherNoticeInput{
		Category: "other", Title: "撤回只读", Content: "撤回前正文", NeedConfirm: true,
	})
	require.NoError(t, f.svcT.RevokeNotice(ctx, f.tc, id))

	detail, err := f.svcP.GetNotice(ctx, f.pcMulti, id)
	require.NoError(t, err)
	assert.EqualValues(t, domain.NoticeStatusRevoked, detail["status"])
	assert.Equal(t, "撤回前正文", detail["content"])
	assert.False(t, detail["is_read"].(bool))
	assert.False(t, detail["is_confirmed"].(bool))

	list, err := f.svcP.ListNotices(ctx, f.pcMulti, "", 1, 20)
	require.NoError(t, err)
	assert.Equal(t, int64(0), list["total"], "撤回通知不进入家长通知列表")
	assert.ErrorIs(t, f.svcP.MarkNoticeRead(ctx, f.pcMulti, id), ErrParentNotFound)
	_, err = f.svcP.ConfirmNotice(ctx, f.pcMulti, id)
	assert.ErrorIs(t, err, ErrParentInvalidParams)
	assert.Zero(t, parentNoticeReadLogs(t, f, id), "只读详情与拒绝动作均不得写读日志")
}

func runParentNoticeRevokeRace(t *testing.T, confirm bool) {
	t.Helper()
	f := newNMTFixture(t)
	ctx := context.Background()
	id := createParentNotice(t, f, TeacherNoticeInput{
		Category: "other", Title: "撤回与写回执并发", Content: "正文", NeedConfirm: true,
	})

	parentDB := openIndependentConfirmDB(t, f.db)
	parentSvc := newParentPortalServiceWithDB(parentDB)
	teacherDB := openIndependentConfirmDB(t, f.db)
	teacherSvc := NewTeacherPortalService(teacherDB, nil, nil, nil, repository.NewNoticeRepo(teacherDB), nil, config.FaceConfig{})

	parentLocked := make(chan struct{})
	releaseParent := make(chan struct{})
	var lockOnce, releaseOnce sync.Once
	release := func() { releaseOnce.Do(func() { close(releaseParent) }) }
	const callbackName = "test:parent_notice_revoke_race"
	require.NoError(t, parentDB.Callback().Query().After("gorm:query").Register(callbackName, func(tx *gorm.DB) {
		if tx.Statement.Table != "notices" {
			return
		}
		lockOnce.Do(func() {
			close(parentLocked)
			<-releaseParent
		})
	}))
	t.Cleanup(func() {
		release()
		_ = parentDB.Callback().Query().Remove(callbackName)
	})

	parentDone := make(chan error, 1)
	go func() {
		if confirm {
			_, err := parentSvc.ConfirmNotice(ctx, f.pcMulti, id)
			parentDone <- err
			return
		}
		parentDone <- parentSvc.MarkNoticeRead(ctx, f.pcMulti, id)
	}()
	select {
	case <-parentLocked:
	case <-time.After(5 * time.Second):
		t.Fatal("家长写回执未进入 notice 校验/锁阶段")
	}

	revokeDone := make(chan error, 1)
	go func() { revokeDone <- teacherSvc.RevokeNotice(ctx, f.tc, id) }()
	select {
	case err := <-revokeDone:
		release()
		parentErr := <-parentDone
		require.NoError(t, err)
		assert.Error(t, parentErr, "撤回先提交时，家长写回执必须失败")
		assert.Zero(t, parentNoticeReadLogs(t, f, id), "撤回后不得写读/确认记录")
	case <-time.After(2 * time.Second):
		// 新实现持有 notice FOR UPDATE：撤回必须等待家长写回执提交。
		release()
		require.NoError(t, <-parentDone)
		require.NoError(t, <-revokeDone)
		assert.EqualValues(t, 1, parentNoticeReadLogs(t, f, id), "家长先线性化时允许写一条回执")
	}
}

func TestParentNoticeRevokeVsRead_SerializesBeforeWrite(t *testing.T) {
	runParentNoticeRevokeRace(t, false)
}

func TestParentNoticeRevokeVsConfirm_SerializesBeforeWrite(t *testing.T) {
	runParentNoticeRevokeRace(t, true)
}
