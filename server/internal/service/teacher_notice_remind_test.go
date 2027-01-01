package service

// #317 老师通知共享契约：发布预览、未读提醒与回执搜索。
// TC-NEW-NTC-0037..0048。夹具复用 notice_multitarget_test.go（园所 990201）。

import (
	"context"
	"database/sql"
	"errors"
	"strings"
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

// teacherNoticeMessages 直接按用户读取全部通知消息，不叠加孩子作用域，
// 用于断言提醒实际写了几条；作用域可见性由 TestTeacherNoticeRemind_WritesChildContext 单独验证。
func teacherNoticeMessages(t *testing.T, f *nmtFixture, userID uint64) []domain.Message {
	t.Helper()
	var list []domain.Message
	require.NoError(t, f.db.WithContext(context.Background()).
		Where("user_id = ? AND type = ?", userID, string(domain.MessageTypeNotice)).
		Order("id ASC").Find(&list).Error)
	return list
}

// failingNoticeMessagePool 只让 messages 的 INSERT 失败，其余语句透传。
// GORM 的 Transaction 只认 TxBeginner / ConnPoolBeginner；只包装 ConnPool 的实现
// 会让 Begin 直接报 invalid transaction，永远走不到消息写入。因此实现
// ConnPoolBeginner，并把事务连接再包一层继续拦截消息 INSERT。
type failingNoticeMessagePool struct {
	gorm.ConnPool
	err error
}

func (p failingNoticeMessagePool) ExecContext(ctx context.Context, query string, args ...any) (sql.Result, error) {
	if isNoticeMessageInsert(query) {
		return nil, p.err
	}
	return p.ConnPool.ExecContext(ctx, query, args...)
}

func (p failingNoticeMessagePool) BeginTx(ctx context.Context, opts *sql.TxOptions) (gorm.ConnPool, error) {
	beginner, ok := p.ConnPool.(gorm.TxBeginner)
	if !ok {
		return nil, gorm.ErrInvalidTransaction
	}
	tx, err := beginner.BeginTx(ctx, opts)
	if err != nil {
		return nil, err
	}
	return &failingNoticeMessageTxPool{ConnPool: tx, err: p.err}, nil
}

// failingNoticeMessageTxPool 透传事务的提交/回滚，只在消息 INSERT 上注入失败，
// 让「消息写失败 → 整个提醒事务回滚」走真实的事务路径。
type failingNoticeMessageTxPool struct {
	gorm.ConnPool
	err error
}

func (p *failingNoticeMessageTxPool) ExecContext(ctx context.Context, query string, args ...any) (sql.Result, error) {
	if isNoticeMessageInsert(query) {
		return nil, p.err
	}
	return p.ConnPool.ExecContext(ctx, query, args...)
}

func (p *failingNoticeMessageTxPool) Commit() error {
	committer, ok := p.ConnPool.(gorm.TxCommitter)
	if !ok {
		return gorm.ErrInvalidTransaction
	}
	return committer.Commit()
}

func (p *failingNoticeMessageTxPool) Rollback() error {
	committer, ok := p.ConnPool.(gorm.TxCommitter)
	if !ok {
		return gorm.ErrInvalidTransaction
	}
	return committer.Rollback()
}

func isNoticeMessageInsert(query string) bool {
	return strings.Contains(strings.ToUpper(query), "INSERT INTO `MESSAGES`")
}

// TC-NEW-NTC-0037：预览按服务端目标范围去重家长；need_confirm 省略时为 false；
// 预览不落通知。
func TestTeacherNoticePreview_DedupesParentsAndDefaultsToReadOnly(t *testing.T) {
	f := newNMTFixture(t)
	ctx := context.Background()

	before, err := f.svcT.ListNotices(ctx, f.tc, TeacherNoticeListFilter{}, 1, 20)
	require.NoError(t, err)

	preview, err := f.svcT.PreviewNotice(ctx, f.tc, TeacherNoticeInput{
		Category: "activity", Title: "秋季运动会", Content: "请家长按安排到场。",
		ClassIDs: []uint64{f.classA, f.classB},
	})
	require.NoError(t, err)
	assert.EqualValues(t, 1, preview["recipient_count"], "同一家长两个孩子在目标班只计一人")
	assert.EqualValues(t, 2, preview["class_count"])
	assert.Equal(t, []string{"测试小一班", "测试小二班"}, preview["class_names"])
	assert.Equal(t, false, preview["need_confirm"])
	assert.Equal(t, "秋季运动会", preview["title"])

	after, err := f.svcT.ListNotices(ctx, f.tc, TeacherNoticeListFilter{}, 1, 20)
	require.NoError(t, err)
	assert.Equal(t, before["total"], after["total"], "预览不得创建通知")
}

func TestTeacherNoticePreview_RejectsSameInvalidStatusAndScheduleAsCreate(t *testing.T) {
	f := newNMTFixture(t)
	ctx := context.Background()
	base := TeacherNoticeInput{
		Category: "activity", Title: "秋季运动会", Content: "请家长按安排到场。",
		ClassIDs: []uint64{f.classA},
	}
	cases := []struct {
		name   string
		mutate func(*TeacherNoticeInput)
	}{
		{name: "非法状态", mutate: func(req *TeacherNoticeInput) { req.Status = noticeStatusPtr(99) }},
		{name: "定时缺少时间", mutate: func(req *TeacherNoticeInput) { req.Status = noticeStatusPtr(1) }},
		{name: "定时时间已过期", mutate: func(req *TeacherNoticeInput) {
			req.Status = noticeStatusPtr(1)
			req.ScheduledAt = time.Now().Add(-time.Hour).Format(time.RFC3339)
		}},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			req := base
			tc.mutate(&req)
			_, previewErr := f.svcT.PreviewNotice(ctx, f.tc, req)
			_, createErr := f.svcT.CreateNotice(ctx, f.tc, req)
			assert.ErrorIs(t, previewErr, ErrTeacherInvalidParams)
			assert.ErrorIs(t, createErr, ErrTeacherInvalidParams)
		})
	}
}

func TestTeacherNoticeDetail_CreatorContainsOnlyDisplayFields(t *testing.T) {
	f := newNMTFixture(t)
	ctx := context.Background()
	const avatar = "https://example.com/teacher-avatar.png"
	require.NoError(t, f.db.Model(&domain.User{}).Where("id = ?", testNMTTeacher).
		Update("avatar", avatar).Error)
	id := createParentNotice(t, f, TeacherNoticeInput{
		Category: "other", Title: "作者展示", Content: "正文",
	})

	detail, err := f.svcT.GetNotice(ctx, f.tc, id)
	require.NoError(t, err)
	creator, ok := detail["creator"].(map[string]any)
	require.True(t, ok)
	assert.EqualValues(t, testNMTTeacher, creator["id"])
	assert.Equal(t, "测试多班老师", creator["nickname"])
	assert.Equal(t, avatar, creator["avatar"])
	assert.NotContains(t, creator, "phone")
	assert.NotContains(t, creator, "phone_active")
}

// TC-NEW-NTC-0038：提醒只发未读家长；同一家长 24 小时内重复点击不重复写消息；
// 满 24 小时后可再次提醒。
func TestTeacherNoticeRemind_OnlyUnreadAndPersistent24hDedupe(t *testing.T) {
	f := newNMTFixture(t)
	ctx := context.Background()
	teacherReceiptRoster(t, f)
	id := createParentNotice(t, f, TeacherNoticeInput{
		Category: "other", Title: "未读提醒", Content: "正文", NeedConfirm: true,
	})
	readAt := time.Date(2026, 12, 11, 8, 0, 0, 0, time.UTC)
	confirmAt := readAt.Add(time.Minute)
	insertNoticeReadLog(t, f, id, nmtParentReadOnly, readAt, nil)
	insertNoticeReadLog(t, f, id, nmtParentConfirmed, readAt, &confirmAt)

	now := readAt.Add(10 * time.Minute)
	f.svcT.noticeClock = func() time.Time { return now }

	first, err := f.svcT.RemindNotice(ctx, f.tc, id)
	require.NoError(t, err)
	assert.EqualValues(t, 1, first["reminded_count"])
	assert.EqualValues(t, 0, first["skipped_count"])
	assert.EqualValues(t, 1, first["unread_count"])
	assert.Len(t, teacherNoticeMessages(t, f, testNMTParent), 1)
	assert.Empty(t, teacherNoticeMessages(t, f, nmtParentReadOnly), "已读未确认家长不在提醒范围")
	assert.Empty(t, teacherNoticeMessages(t, f, nmtParentConfirmed), "已确认家长不在提醒范围")

	repeat, err := f.svcT.RemindNotice(ctx, f.tc, id)
	require.NoError(t, err)
	assert.EqualValues(t, 0, repeat["reminded_count"])
	assert.EqualValues(t, 1, repeat["skipped_count"])
	assert.Len(t, teacherNoticeMessages(t, f, testNMTParent), 1, "24h 内重复点击不得重复写消息")

	now = now.Add(24*time.Hour + time.Second)
	afterWindow, err := f.svcT.RemindNotice(ctx, f.tc, id)
	require.NoError(t, err)
	assert.EqualValues(t, 1, afterWindow["reminded_count"])
	assert.EqualValues(t, 0, afterWindow["skipped_count"])
	assert.Len(t, teacherNoticeMessages(t, f, testNMTParent), 2, "满 24h 后允许再次提醒")
}

func TestGroupNoticeRecipientChildren_DedupesPerChild(t *testing.T) {
	order, children := groupNoticeRecipientChildren([]repository.NoticeRecipientChild{
		{UserID: 11, StudentID: 101},
		{UserID: 11, StudentID: 102},
		{UserID: 11, StudentID: 101}, // 同一孩子重复出现只保留一次
		{UserID: 12, StudentID: 201},
	})
	assert.Equal(t, []uint64{11, 12}, order, "家长顺序按首现顺序稳定")
	assert.Equal(t, []uint64{101, 102}, children[11], "同一家长多孩子逐孩去重")
	assert.Equal(t, []uint64{201}, children[12])
}

// TC-NEW-NTC-0038：提醒消息按「家长在目标班的孩子」写 child 作用域并带 student_id；
// 多孩家长每孩一条且逐孩去重；global 仅限全园广播，提醒不得占用。
func TestTeacherNoticeRemind_WritesChildContextPerTargetChild(t *testing.T) {
	f := newNMTFixture(t)
	kg := uint64(testNMTKG)
	role := domain.UserRole{UserID: testNMTParent, Role: "parent", KindergartenID: &kg}
	require.NoError(t, f.db.Create(&role).Error)
	t.Cleanup(func() { require.NoError(t, f.db.Unscoped().Delete(&role).Error) })
	ctx := context.Background()
	now := time.Date(2026, 12, 11, 8, 0, 0, 0, time.UTC)
	f.svcT.noticeClock = func() time.Time { return now }

	// 单班目标：双孩家长只有小一班的孩子在范围内，小二班孩子不提醒。
	idA := createParentNotice(t, f, TeacherNoticeInput{
		Category: "other", Title: "单班作用域", Content: "正文", ClassIDs: []uint64{f.classA},
	})
	_, err := f.svcT.RemindNotice(ctx, f.tc, idA)
	require.NoError(t, err)
	msgsA := teacherNoticeMessages(t, f, testNMTParent)
	require.Len(t, msgsA, 1, "目标班之外的孩子不应收到提醒")
	assert.EqualValues(t, 990220, msgsA[0].StudentID)
	assert.Equal(t, domain.MessageContextChild, msgsA[0].Context)
	assert.Equal(t, domain.MessageContextSourceExplicit, msgsA[0].ContextSource)
	assert.EqualValues(t, testNMTKG, msgsA[0].KindergartenID)

	// 双班目标：两名孩子都在范围内，每孩一条。
	idAB := createParentNotice(t, f, TeacherNoticeInput{
		Category: "other", Title: "双班作用域", Content: "正文", ClassIDs: []uint64{f.classA, f.classB},
	})
	_, err = f.svcT.RemindNotice(ctx, f.tc, idAB)
	require.NoError(t, err)
	msgsAB := teacherNoticeMessages(t, f, testNMTParent)
	require.Len(t, msgsAB, 3, "双孩家长在双班目标下每孩一条")
	byStudent := map[uint64]domain.Message{}
	for _, msg := range msgsAB {
		if msg.ReferenceID != idAB {
			continue
		}
		byStudent[msg.StudentID] = msg
		assert.Equal(t, domain.MessageContextChild, msg.Context)
		assert.Equal(t, domain.MessageContextSourceExplicit, msg.ContextSource)
		assert.EqualValues(t, testNMTKG, msg.KindergartenID)
	}
	require.Len(t, byStudent, 2, "同一孩子只写一条")
	assert.Contains(t, byStudent, uint64(990220))
	assert.Contains(t, byStudent, uint64(990221))

	// 家长端作用域：每个孩子只看到自己的提醒；global 作用域看不到任何提醒。
	repo := repository.NewMessageRepo(f.db)
	for _, studentID := range []uint64{990220, 990221} {
		list, total, err := repo.List(ctx, testNMTParent,
			domain.MessageScope{KindergartenID: testNMTKG, StudentID: studentID, RequireChild: true}, "notice", nil, 1, 100)
		require.NoError(t, err)
		assert.EqualValues(t, len(list), total)
		require.NotEmpty(t, list)
		for _, msg := range list {
			assert.EqualValues(t, studentID, msg.StudentID)
		}
	}
	globalList, globalTotal, err := repo.List(ctx, testNMTParent,
		domain.MessageScope{KindergartenID: testNMTKG}, "notice", nil, 1, 100)
	require.NoError(t, err)
	assert.Zero(t, globalTotal, "提醒不得写成 global")
	assert.Empty(t, globalList)

	// 24h 内重复点击：每个孩子都不新增消息。
	repeat, err := f.svcT.RemindNotice(ctx, f.tc, idAB)
	require.NoError(t, err)
	assert.EqualValues(t, 0, repeat["reminded_count"])
	assert.EqualValues(t, 1, repeat["skipped_count"])
	assert.Len(t, teacherNoticeMessages(t, f, testNMTParent), 3, "逐孩去重，重复提醒不新增")
}

// TC-NEW-NTC-0039：并发提醒由持久化唯一键串行化，所有响应合计只写一次消息。
func TestTeacherNoticeRemind_ConcurrentCallsAreIdempotent(t *testing.T) {
	f := newNMTFixture(t)
	ctx := context.Background()
	addNMTExtraParent(t, f, nmtParentUnread2, nmtStudentUnread2, f.classA, "第二位未读家长", "mother")
	id := createParentNotice(t, f, TeacherNoticeInput{
		Category: "other", Title: "并发提醒", Content: "正文",
		ClassIDs: []uint64{f.classA, f.classB},
	})
	now := time.Date(2026, 12, 11, 8, 0, 0, 0, time.UTC)
	const callers = 8
	services := make([]*TeacherPortalService, callers)
	for i := range services {
		db := openIndependentConfirmDB(t, f.db)
		services[i] = NewTeacherPortalService(db, nil, repository.NewPickupRepo(db), repository.NewMessageRepo(db), repository.NewNoticeRepo(db), nil, config.FaceConfig{})
		services[i].noticeClock = func() time.Time { return now }
	}

	start := make(chan struct{})
	results := make(chan struct {
		reminded int64
		skipped  int64
		err      error
	}, callers)
	var wg sync.WaitGroup
	for i := 0; i < callers; i++ {
		wg.Add(1)
		svc := services[i]
		go func() {
			defer wg.Done()
			<-start
			res, err := svc.RemindNotice(ctx, f.tc, id)
			if err != nil {
				results <- struct {
					reminded int64
					skipped  int64
					err      error
				}{err: err}
				return
			}
			results <- struct {
				reminded int64
				skipped  int64
				err      error
			}{reminded: res["reminded_count"].(int64), skipped: res["skipped_count"].(int64)}
		}()
	}
	close(start)
	wg.Wait()
	close(results)

	var reminded, skipped int64
	for result := range results {
		require.NoError(t, result.err)
		reminded += result.reminded
		skipped += result.skipped
	}
	assert.EqualValues(t, 2, reminded, "两名未读家长各只写一次")
	assert.EqualValues(t, (callers-1)*2, skipped)
	assert.Len(t, teacherNoticeMessages(t, f, testNMTParent), 2, "双孩家长在目标班有两个孩子，每孩一条")
	assert.Len(t, teacherNoticeMessages(t, f, nmtParentUnread2), 1)
}

// TC-NEW-NTC-0038：老师提醒与家长已读通过 notice 行锁线性化。
// 老师先拿到锁时，家长必须等待提醒事务完成；不能出现「已读后才写提醒」。
func TestTeacherNoticeRemind_ReadSerializesOnNoticeRowLock(t *testing.T) {
	f := newNMTFixture(t)
	ctx := context.Background()
	id := createParentNotice(t, f, TeacherNoticeInput{
		Category: "other", Title: "提醒与已读并发", Content: "正文",
	})

	teacherDB := openIndependentConfirmDB(t, f.db)
	teacherSvc := NewTeacherPortalService(teacherDB, nil, repository.NewPickupRepo(teacherDB),
		repository.NewMessageRepo(teacherDB), repository.NewNoticeRepo(teacherDB), nil, config.FaceConfig{})
	parentSvc := newParentPortalServiceWithDB(openIndependentConfirmDB(t, f.db))

	teacherLocked := make(chan struct{})
	releaseTeacher := make(chan struct{})
	var lockOnce, releaseOnce sync.Once
	release := func() { releaseOnce.Do(func() { close(releaseTeacher) }) }
	const callbackName = "test:notice_remind_read_row_lock"
	require.NoError(t, teacherDB.Callback().Query().After("gorm:query").Register(callbackName, func(tx *gorm.DB) {
		if tx.Statement.Table == "notices" && strings.Contains(strings.ToUpper(tx.Statement.SQL.String()), "FOR UPDATE") {
			lockOnce.Do(func() {
				close(teacherLocked)
				<-releaseTeacher
			})
		}
	}))
	t.Cleanup(func() {
		release()
		_ = teacherDB.Callback().Query().Remove(callbackName)
	})

	teacherDone := make(chan error, 1)
	go func() {
		_, err := teacherSvc.RemindNotice(ctx, f.tc, id)
		teacherDone <- err
	}()
	select {
	case <-teacherLocked:
	case <-time.After(5 * time.Second):
		t.Fatal("老师提醒事务未取得 notice 行锁")
	}

	parentDone := make(chan error, 1)
	go func() { parentDone <- parentSvc.MarkNoticeRead(ctx, f.pcMulti, id) }()
	parentCompletedEarly := false
	var parentErr error
	select {
	case parentErr = <-parentDone:
		parentCompletedEarly = true
	case <-time.After(300 * time.Millisecond):
	}

	release()
	require.NoError(t, <-teacherDone)
	if !parentCompletedEarly {
		parentErr = <-parentDone
	}
	require.NoError(t, parentErr)
	assert.False(t, parentCompletedEarly, "家长已读不能绕过老师持有的 notice 行锁")
	assert.Len(t, teacherNoticeMessages(t, f, testNMTParent), 1, "线性化后只写一次提醒")
}

// TC-NEW-NTC-0043：消息写失败回滚提醒窗口；同一 24h 窗口内重试仍可成功。
func TestTeacherNoticeRemind_MessageFailureRollsBackWindow(t *testing.T) {
	f := newNMTFixture(t)
	ctx := context.Background()
	id := createParentNotice(t, f, TeacherNoticeInput{
		Category: "other", Title: "失败回滚", Content: "正文",
	})
	injected := errors.New("injected notice message write failure")
	session := f.db.Session(&gorm.Session{Context: ctx})
	pool := failingNoticeMessagePool{ConnPool: session.Statement.ConnPool, err: injected}
	session.ConnPool = pool
	session.Statement.ConnPool = pool
	svc := NewTeacherPortalService(session, nil, repository.NewPickupRepo(session), repository.NewMessageRepo(session), repository.NewNoticeRepo(session), nil, config.FaceConfig{})

	_, err := svc.RemindNotice(ctx, f.tc, id)
	require.ErrorIs(t, err, injected)
	assert.Empty(t, teacherNoticeMessages(t, f, testNMTParent), "写失败不得留下消息")

	retry, err := f.svcT.RemindNotice(ctx, f.tc, id)
	require.NoError(t, err)
	assert.EqualValues(t, 1, retry["reminded_count"], "回滚后的提醒窗口必须可重试")
	assert.Len(t, teacherNoticeMessages(t, f, testNMTParent), 1)
}

// TC-NEW-NTC-0048：工作台通知待办只负责导航到 08b 未读 tab；
// 兼容动作端点不得再发送提醒或伪造成功，真正提醒只发生在 08b。
func TestTeacherNoticeHomeTodo_RemindActionUsesUnreadRoute(t *testing.T) {
	f := newNMTFixture(t)
	ctx := context.Background()
	id := createParentNotice(t, f, TeacherNoticeInput{
		Category: "other", Title: "工作台提醒", Content: "正文",
	})
	todos, err := f.svcT.HomeTodos(ctx, f.tc, 1, 20)
	require.NoError(t, err)
	var noticeTodo map[string]any
	for _, item := range todos["list"].([]map[string]any) {
		if item["type"] == "notice_unread_remind" {
			noticeTodo = item
			break
		}
	}
	require.NotNil(t, noticeTodo)
	assert.EqualValues(t, id, noticeTodo["id"])
	assert.Equal(t, []string{"remind"}, noticeTodo["actions"])

	result, err := f.svcT.TodoAction(ctx, f.tc, id, "remind", "")
	require.NoError(t, err)
	assert.Equal(t, "pending", result["status"])
	assert.Equal(t, "请前往通知回执提醒未读家长", result["message"])
	assert.Empty(t, teacherNoticeMessages(t, f, testNMTParent), "工作台动作不得直接发送站内提醒")
}

// TC-NEW-NTC-0048：工作台概览与待办共用目标班 + 已读统计口径；
// 不再依赖 need_confirm 或废弃的 notices.class_id。
func TestTeacherNoticeHomeTodo_OverviewUsesTargetScopeAndReadStats(t *testing.T) {
	f := newNMTFixture(t)
	ctx := context.Background()
	id := createParentNotice(t, f, TeacherNoticeInput{
		Category: "other", Title: "多班工作台提醒", Content: "正文", NeedConfirm: false,
		ClassIDs: []uint64{f.classB, f.classA},
	})

	overview, err := f.svcT.HomeOverview(ctx, f.tc)
	require.NoError(t, err)
	assert.EqualValues(t, 1, overview["unread_notices"], "目标班命中且有未读家长时只产生一个通知待办")
	assert.EqualValues(t, 1, overview["todo_count"])

	todos, err := f.svcT.HomeTodos(ctx, f.tc, 1, 20)
	require.NoError(t, err)
	var found bool
	for _, item := range todos["list"].([]map[string]any) {
		if item["type"] == "notice_unread_remind" {
			found = true
			assert.EqualValues(t, id, item["id"])
			assert.Equal(t, []string{"remind"}, item["actions"])
		}
	}
	assert.True(t, found, "概览与待办必须看到同一条通知")

	insertNoticeReadLog(t, f, id, testNMTParent, time.Now(), nil)
	overview, err = f.svcT.HomeOverview(ctx, f.tc)
	require.NoError(t, err)
	assert.EqualValues(t, 0, overview["unread_notices"], "目标家长全部已读后不能继续显示提醒待办")
	assert.EqualValues(t, 0, overview["todo_count"])
}

func TestTeacherNoticeHomeTodo_OverviewCountsBeyondLatest50(t *testing.T) {
	f := newNMTFixture(t)
	ctx := context.Background()
	base := time.Now().Add(-3 * time.Hour)
	ids := make([]uint64, 0, 52)
	for i := 0; i < 52; i++ {
		id := createParentNotice(t, f, TeacherNoticeInput{
			Category: "other", Title: "完整未读统计", Content: "正文",
		})
		setNoticePublishedAt(t, f, id, base.Add(time.Duration(i)*time.Minute))
		ids = append(ids, id)
	}
	setNoticePublishedAt(t, f, ids[1], base)
	now := time.Now()
	notTargeted := domain.Notice{
		KindergartenID: f.tc.KindergartenID, ClassID: f.tc.ClassID, CreatorID: f.tc.UserID,
		Category: domain.NoticeCategoryOther, Title: "无目标通知", Status: domain.NoticeStatusPublished, PublishedAt: &now,
	}
	require.NoError(t, f.db.Create(&notTargeted).Error)
	for _, id := range ids[2:] {
		insertNoticeReadLog(t, f, id, testNMTParent, time.Now(), nil)
	}

	overview, err := f.svcT.HomeOverview(ctx, f.tc)
	require.NoError(t, err)
	assert.EqualValues(t, 2, overview["unread_notices"], "最新 50 条之外的两条未读通知也必须计数")
	assert.EqualValues(t, 1, overview["todo_count"], "通知待办仍只产生一条")

	todos, err := f.svcT.HomeTodos(ctx, f.tc, 1, 20)
	require.NoError(t, err)
	var noticeTodo map[string]any
	for _, item := range todos["list"].([]map[string]any) {
		if item["type"] == "notice_unread_remind" {
			noticeTodo = item
			break
		}
	}
	require.NotNil(t, noticeTodo, "最新 50 条之外存在未读通知时仍须生成待办")
	assert.EqualValues(t, ids[1], noticeTodo["id"], "发布时间相同取 ID 更大的未读通知")

	newest := ids[len(ids)-1]
	require.NoError(t, f.db.Where("notice_id = ? AND user_id = ?", newest, testNMTParent).Delete(&domain.NoticeReadLog{}).Error)
	classes := []uint64{f.classA}
	count, err := f.repo.CountUnreadNoticesForClasses(ctx, f.tc.KindergartenID, classes)
	require.NoError(t, err)
	require.EqualValues(t, 3, count)
	latest, unread, err := f.repo.LatestUnreadNoticeForClasses(ctx, f.tc.KindergartenID, classes)
	require.NoError(t, err)
	require.NotNil(t, latest)
	require.Equal(t, newest, latest.ID, "软删除的已读记录不能排除这条通知")
	require.EqualValues(t, 1, unread)

	secondClassChild := f.pcMulti.Students[1].ID
	require.NoError(t, f.db.Create(&domain.StudentParent{
		StudentID: secondClassChild, UserID: testNMTParent2, Relation: domain.RelationFather,
	}).Error)
	crossClassNotice := createParentNotice(t, f, TeacherNoticeInput{
		Category: "other", Title: "两班待办", Content: "正文", ClassIDs: []uint64{f.classA, f.classB},
	})
	latest, unread, err = f.repo.LatestUnreadNoticeForClasses(ctx, f.tc.KindergartenID, classes)
	require.NoError(t, err)
	require.NotNil(t, latest)
	require.Equal(t, crossClassNotice, latest.ID)
	require.EqualValues(t, 2, unread, "跨班双孩家长只计一次")

	insertNoticeReadLog(t, f, crossClassNotice, testNMTParent, time.Now(), nil)
	latest, unread, err = f.repo.LatestUnreadNoticeForClasses(ctx, f.tc.KindergartenID, classes)
	require.NoError(t, err)
	require.NotNil(t, latest)
	require.Equal(t, crossClassNotice, latest.ID, "本班全已读时仍需统计另一目标班")
	require.EqualValues(t, 1, unread)
	count, err = f.repo.CountUnreadNoticesForClasses(ctx, f.tc.KindergartenID, classes)
	require.NoError(t, err)
	require.EqualValues(t, 4, count)
}

func TestTeacherNoticeList_OverviewStatsUseFullPublishedSet(t *testing.T) {
	f := newNMTFixture(t)
	ctx := context.Background()
	published := make([]uint64, 0, 3)
	for i := 0; i < 3; i++ {
		id := createParentNotice(t, f, TeacherNoticeInput{
			Category: "other", Title: "已发布统计", Content: "正文",
		})
		published = append(published, id)
	}
	insertNoticeReadLog(t, f, published[0], testNMTParent, time.Now(), nil)
	revoked := createParentNotice(t, f, TeacherNoticeInput{
		Category: "other", Title: "撤回统计", Content: "正文",
	})
	insertNoticeReadLog(t, f, revoked, testNMTParent, time.Now(), nil)
	require.NoError(t, f.svcT.RevokeNotice(ctx, f.tc, revoked))
	createParentNotice(t, f, TeacherNoticeInput{
		Category: "other", Title: "草稿统计", Content: "正文", Status: noticeStatusPtr(0),
	})
	createParentNotice(t, f, TeacherNoticeInput{
		Category: "other", Title: "定时统计", Content: "正文", Status: noticeStatusPtr(1),
		ScheduledAt: time.Now().Add(time.Hour).Format(time.RFC3339),
	})

	result, err := f.svcT.ListNotices(ctx, f.tc, TeacherNoticeListFilter{Status: noticeStatusPtr(3)}, 1, 1)
	require.NoError(t, err)
	assert.Equal(t, int64(1), result["total"], "列表 total 仍是当前筛选总数")
	stats, ok := result["stats"].(map[string]any)
	require.True(t, ok)
	assert.EqualValues(t, 6, stats["total_count"], "概览基于完整可见通知集，不随筛选/分页变化")
	assert.EqualValues(t, 3, stats["published_count"])
	assert.Equal(t, "33%", stats["avg_read_rate"], "撤回通知即使 100% 已读也不得混入平均已读")
}

// TC-NEW-NTC-0040：回执搜索同时匹配家长昵称与代表幼儿姓名。
func TestTeacherNoticeReceipt_SearchesParentAndStudent(t *testing.T) {
	f := newNMTFixture(t)
	ctx := context.Background()
	teacherReceiptRoster(t, f)
	id := createParentNotice(t, f, TeacherNoticeInput{
		Category: "other", Title: "回执搜索", Content: "正文", NeedConfirm: true,
	})
	readAt := time.Now()
	confirmAt := readAt.Add(time.Minute)
	insertNoticeReadLog(t, f, id, nmtParentReadOnly, readAt, nil)
	insertNoticeReadLog(t, f, id, nmtParentConfirmed, readAt, &confirmAt)

	byParent, err := f.svcT.NoticeReadStatus(ctx, f.tc, id, "confirmed", 1, 20, "已确认家长")
	require.NoError(t, err)
	require.Len(t, byParent["list"].([]map[string]any), 1)
	assert.EqualValues(t, nmtParentConfirmed, byParent["list"].([]map[string]any)[0]["user_id"])

	byStudent, err := f.svcT.NoticeReadStatus(ctx, f.tc, id, "unconfirmed", 1, 20, "测试学生990224")
	require.NoError(t, err)
	require.Len(t, byStudent["list"].([]map[string]any), 1)
	assert.EqualValues(t, nmtParentReadOnly, byStudent["list"].([]map[string]any)[0]["user_id"])
}

// TC-NEW-NTC-0041：v1 不为草稿/定时通知提供提醒入口。
func TestTeacherNoticeRemind_RejectsUnpublished(t *testing.T) {
	f := newNMTFixture(t)
	ctx := context.Background()
	draft := createParentNotice(t, f, TeacherNoticeInput{
		Category: "other", Title: "草稿", Content: "正文", Status: noticeStatusPtr(0),
	})
	_, err := f.svcT.RemindNotice(ctx, f.tc, draft)
	assert.ErrorIs(t, err, ErrTeacherNoticeState)
}

func TestTeacherNoticeStatusAndScheduleValidation(t *testing.T) {
	future := time.Now().Add(2 * time.Hour).Format(time.RFC3339)
	past := time.Now().Add(-2 * time.Hour).Format(time.RFC3339)
	cases := []struct {
		name       string
		req        TeacherNoticeInput
		wantStatus domain.NoticeStatus
		wantErr    bool
	}{
		{name: "省略状态按发布", req: TeacherNoticeInput{}, wantStatus: domain.NoticeStatusPublished},
		{name: "草稿忽略定时时间", req: TeacherNoticeInput{Status: noticeStatusPtr(0), ScheduledAt: past}, wantStatus: domain.NoticeStatusDraft},
		{name: "发布忽略定时时间", req: TeacherNoticeInput{Status: noticeStatusPtr(2), ScheduledAt: past}, wantStatus: domain.NoticeStatusPublished},
		{name: "定时要求未来时间", req: TeacherNoticeInput{Status: noticeStatusPtr(1), ScheduledAt: future}, wantStatus: domain.NoticeStatusScheduled},
		{name: "定时拒绝缺失时间", req: TeacherNoticeInput{Status: noticeStatusPtr(1)}, wantErr: true},
		{name: "定时拒绝过期时间", req: TeacherNoticeInput{Status: noticeStatusPtr(1), ScheduledAt: past}, wantErr: true},
		{name: "拒绝非法状态", req: TeacherNoticeInput{Status: noticeStatusPtr(99)}, wantErr: true},
		{name: "拒绝撤回状态", req: TeacherNoticeInput{Status: noticeStatusPtr(3)}, wantErr: true},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			status, _, err := validateTeacherNoticeStatusAndSchedule(tc.req, domain.NoticeStatusPublished)
			if tc.wantErr {
				assert.ErrorIs(t, err, ErrTeacherInvalidParams)
				return
			}
			require.NoError(t, err)
			assert.Equal(t, tc.wantStatus, status)
		})
	}
}
