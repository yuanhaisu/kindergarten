package service

// W2-2 家长确认增强（G-12）：confirm 端点的 5 个缺陷回归。
// TC-NEW-NTC-0014..0020、0029。夹具复用 notice_multitarget_test.go / parent_notice_fields_test.go
// （园所 990201，双孩家长 990210，无关班家长 990211），所有行由 newNMTCleanup 硬删。

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"strings"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/driver/mysql"
	"gorm.io/gorm"
	gormlogger "gorm.io/gorm/logger"

	"kindergarten-server/internal/domain"
)

// 回执 / 确认用例共用的额外家长与幼儿 ID（9902xx 区间）。
// newNMTCleanup 会按 user_id 区间删读日志与 student_parents、按园所删 students。
const (
	nmtParentReadOnly   uint64 = 990212 // 小一班，已读未确认
	nmtParentConfirmed  uint64 = 990213 // 小一班，已确认
	nmtParentUnread2    uint64 = 990214 // 小一班，未读
	nmtTeacherVolunteer uint64 = 990216 // 职务码 volunteer（枚举外）
	nmtUserNoChildren   uint64 = 990217 // 无任何幼儿关系的用户（脏日志来源）

	nmtStudentReadOnly  uint64 = 990224
	nmtStudentConfirmed uint64 = 990225
	nmtStudentUnread2   uint64 = 990226
	nmtStudentDualA     uint64 = 990228 // 双孩家长 990210 在小一班的第二个孩子
)

// addNMTExtraParent 追加一个「用户 + 幼儿 + 家长关系」三元组。
// 用户行不在 newNMTCleanup 的删除范围（用户表跨域共享），因此按 id 幂等创建。
func addNMTExtraParent(t *testing.T, f *nmtFixture, userID, studentID, classID uint64, nickname string, relation domain.ParentRelation) {
	t.Helper()
	ctx := context.Background()
	var users int64
	require.NoError(t, f.db.WithContext(ctx).Model(&domain.User{}).Where("id = ?", userID).Count(&users).Error)
	if users == 0 {
		require.NoError(t, f.db.WithContext(ctx).Create(&domain.User{
			BaseModel: domain.BaseModel{ID: userID}, Phone: fmt.Sprintf("139%08d", userID), Nickname: nickname,
		}).Error)
	}
	validDate := time.Date(2021, 6, 1, 0, 0, 0, 0, time.UTC)
	require.NoError(t, f.db.WithContext(ctx).Create(&domain.Student{
		SoftDeleteModel: domain.SoftDeleteModel{BaseModel: domain.BaseModel{ID: studentID}},
		KindergartenID:  testNMTKG, ClassID: classID,
		Name: fmt.Sprintf("测试学生%d", studentID), Birthday: validDate, EnrollDate: validDate, Status: 1,
	}).Error)
	require.NoError(t, f.db.WithContext(ctx).Create(&domain.StudentParent{
		StudentID: studentID, UserID: userID, Relation: relation,
	}).Error)
}

// insertNoticeReadLog 直接种一条读日志，用于构造「已读未确认 / 已确认」等精确状态。
func insertNoticeReadLog(t *testing.T, f *nmtFixture, noticeID, userID uint64, readAt time.Time, confirmedAt *time.Time) {
	t.Helper()
	var confirmed any
	if confirmedAt != nil {
		confirmed = *confirmedAt
	}
	require.NoError(t, f.db.Exec(
		`INSERT INTO notice_read_logs (notice_id, user_id, read_at, confirmed_at, deleted_at, created_at, updated_at)
		 VALUES (?, ?, ?, ?, NULL, ?, ?)`,
		noticeID, userID, readAt, confirmed, readAt, readAt).Error)
}

// openIndependentConfirmDB 从 NMT 夹具已派生的测试 DSN 开一条独立连接：并发用例必须绕开
// 连接池可能复用同一连接造成的「串行假通过」。helper 本身不读取任何配置文件。
func openIndependentConfirmDB(t *testing.T, base *gorm.DB) *gorm.DB {
	t.Helper()
	requireNMTTestDSN(t)
	require.NotNil(t, base, "独立确认连接必须来自 NMT 测试夹具")
	dialector, ok := base.Dialector.(*mysql.Dialector)
	require.True(t, ok, "NMT 测试夹具必须使用 MySQL dialector")
	db, err := gorm.Open(mysql.Open(dialector.DSN), &gorm.Config{
		Logger: gormlogger.Default.LogMode(gormlogger.Silent),
	})
	require.NoError(t, err)
	closeServiceTestDB(t, db)
	return db
}

func TestOpenIndependentConfirmDB_UsesNMTTestDatabase(t *testing.T) {
	f := newNMTFixture(t)
	independent := openIndependentConfirmDB(t, f.db)

	var fixtureDB, independentDB string
	require.NoError(t, f.db.Raw("SELECT DATABASE()").Scan(&fixtureDB).Error)
	require.NoError(t, independent.Raw("SELECT DATABASE()").Scan(&independentDB).Error)
	assert.Equal(t, fixtureDB, independentDB, "并发确认必须使用同一派生测试库")
}

// TC-NEW-NTC-0014：need_confirm=false 的通知不可确认，且不写任何读/确认行。
func TestParentConfirm_RejectsNoticeWithoutNeedConfirm(t *testing.T) {
	f := newNMTFixture(t)
	ctx := context.Background()
	id := createParentNotice(t, f, TeacherNoticeInput{
		Category: "other", Title: "无需确认", Content: "正文",
	})

	_, err := f.svcP.ConfirmNotice(ctx, f.pcMulti, id)
	assert.ErrorIs(t, err, ErrParentInvalidParams)

	var logs int64
	require.NoError(t, f.db.Unscoped().Model(&domain.NoticeReadLog{}).
		Where("notice_id = ? AND user_id = ?", id, f.pcMulti.UserID).Count(&logs).Error)
	assert.Zero(t, logs, "被拒绝的确认不得写入任何行")
}

// TC-NEW-NTC-0015：确认隐含已读——没有读日志时同时写 read_at 与 confirmed_at。
func TestParentConfirm_CreatesReadLogImplicitly(t *testing.T) {
	f := newNMTFixture(t)
	ctx := context.Background()
	id := createParentNotice(t, f, TeacherNoticeInput{
		Category: "other", Title: "确认即已读", Content: "正文", NeedConfirm: true,
	})

	res, err := f.svcP.ConfirmNotice(ctx, f.pcMulti, id)
	require.NoError(t, err)
	assert.Equal(t, true, res["is_confirmed"])
	raw, ok := res["confirmed_at"].(string)
	require.True(t, ok, "确认响应应带 confirmed_at")
	parsed, err := time.Parse(time.RFC3339, raw)
	require.NoError(t, err)

	var log domain.NoticeReadLog
	require.NoError(t, f.db.WithContext(ctx).
		Where("notice_id = ? AND user_id = ?", id, f.pcMulti.UserID).First(&log).Error)
	assert.False(t, log.ReadAt.IsZero(), "确认应补写 read_at")
	require.NotNil(t, log.ConfirmedAt)
	assert.True(t, log.ReadAt.Equal(*log.ConfirmedAt), "同一语句写入，两个时间应一致")
	assert.WithinDuration(t, parsed, *log.ConfirmedAt, 2*time.Second)
}

// TC-NEW-NTC-0016：已有读日志时确认只补 confirmed_at，保留首次 read_at。
func TestParentConfirm_PreservesExistingReadAt(t *testing.T) {
	f := newNMTFixture(t)
	ctx := context.Background()
	id := createParentNotice(t, f, TeacherNoticeInput{
		Category: "other", Title: "保留已读时间", Content: "正文", NeedConfirm: true,
	})
	require.NoError(t, f.svcP.MarkNoticeRead(ctx, f.pcMulti, id))

	past := time.Now().Add(-2 * time.Hour).Truncate(time.Millisecond)
	require.NoError(t, f.db.Exec(
		"UPDATE notice_read_logs SET read_at = ? WHERE notice_id = ? AND user_id = ?",
		past, id, f.pcMulti.UserID).Error)

	_, err := f.svcP.ConfirmNotice(ctx, f.pcMulti, id)
	require.NoError(t, err)

	var log domain.NoticeReadLog
	require.NoError(t, f.db.WithContext(ctx).
		Where("notice_id = ? AND user_id = ?", id, f.pcMulti.UserID).First(&log).Error)
	assert.True(t, log.ReadAt.Equal(past), "确认不得刷新已有 read_at")
	require.NotNil(t, log.ConfirmedAt)
}

// TC-NEW-NTC-0017：重复确认幂等——返回同一首次 confirmed_at，read_at 不刷新，库中仅一行。
func TestParentConfirm_RepeatIsIdempotent(t *testing.T) {
	f := newNMTFixture(t)
	ctx := context.Background()
	id := createParentNotice(t, f, TeacherNoticeInput{
		Category: "other", Title: "重复确认", Content: "正文", NeedConfirm: true,
	})

	first, err := f.svcP.ConfirmNotice(ctx, f.pcMulti, id)
	require.NoError(t, err)
	var afterFirst domain.NoticeReadLog
	require.NoError(t, f.db.WithContext(ctx).
		Where("notice_id = ? AND user_id = ?", id, f.pcMulti.UserID).First(&afterFirst).Error)

	// 睡过 datetime(3) 精度，若第二次刷新时间必能观察到差异。
	time.Sleep(5 * time.Millisecond)
	second, err := f.svcP.ConfirmNotice(ctx, f.pcMulti, id)
	require.NoError(t, err)
	assert.Equal(t, first["confirmed_at"], second["confirmed_at"], "重复确认应返回首次 confirmed_at")

	var afterSecond domain.NoticeReadLog
	require.NoError(t, f.db.WithContext(ctx).
		Where("notice_id = ? AND user_id = ?", id, f.pcMulti.UserID).First(&afterSecond).Error)
	assert.True(t, afterFirst.ReadAt.Equal(afterSecond.ReadAt), "重复确认不得刷新 read_at")
	require.NotNil(t, afterSecond.ConfirmedAt)
	assert.True(t, afterFirst.ConfirmedAt.Equal(*afterSecond.ConfirmedAt), "重复确认不得刷新 confirmed_at")

	var logs int64
	require.NoError(t, f.db.Unscoped().Model(&domain.NoticeReadLog{}).
		Where("notice_id = ? AND user_id = ?", id, f.pcMulti.UserID).Count(&logs).Error)
	assert.Equal(t, int64(1), logs, "库中恰一行")
}

// TC-NEW-NTC-0018：软删读日志后确认——复活为一行，deleted_at IS NULL，两个时间均为本次。
func TestParentConfirm_RevivesSoftDeletedLog(t *testing.T) {
	f := newNMTFixture(t)
	ctx := context.Background()
	id := createParentNotice(t, f, TeacherNoticeInput{
		Category: "other", Title: "软删复活", Content: "正文", NeedConfirm: true,
	})
	old := time.Now().Add(-24 * time.Hour).Truncate(time.Millisecond)
	// 软删行仍占用 (notice_id, user_id) 唯一键，只能靠 upsert 复活。
	require.NoError(t, f.db.Exec(
		`INSERT INTO notice_read_logs (notice_id, user_id, read_at, confirmed_at, deleted_at, created_at, updated_at)
		 VALUES (?, ?, ?, NULL, ?, ?, ?)`,
		id, f.pcMulti.UserID, old, old, old, old).Error)

	_, err := f.svcP.ConfirmNotice(ctx, f.pcMulti, id)
	require.NoError(t, err)

	var rows []domain.NoticeReadLog
	require.NoError(t, f.db.Unscoped().WithContext(ctx).
		Where("notice_id = ? AND user_id = ?", id, f.pcMulti.UserID).Find(&rows).Error)
	require.Len(t, rows, 1, "复活后恰一行")
	assert.False(t, rows[0].DeletedAt.Valid, "deleted_at 应被清空")
	assert.True(t, rows[0].ReadAt.After(old), "复活应写入本次 read_at")
	require.NotNil(t, rows[0].ConfirmedAt)
}

// TC-NEW-NTC-0019：并发双击——独立连接下库中恰一行，两次返回同一 confirmed_at。
func TestParentConfirm_ConcurrentDoubleClickIdempotent(t *testing.T) {
	f := newNMTFixture(t)
	ctx := context.Background()
	id := createParentNotice(t, f, TeacherNoticeInput{
		Category: "other", Title: "并发确认", Content: "正文", NeedConfirm: true,
	})
	svc1 := newParentPortalServiceWithDB(openIndependentConfirmDB(t, f.db))
	svc2 := newParentPortalServiceWithDB(openIndependentConfirmDB(t, f.db))

	type confirmResult struct {
		res map[string]any
		err error
	}
	results := make(chan confirmResult, 2)
	start := make(chan struct{})
	go func() {
		<-start
		res, err := svc1.ConfirmNotice(ctx, f.pcMulti, id)
		results <- confirmResult{res: res, err: err}
	}()
	go func() {
		<-start
		res, err := svc2.ConfirmNotice(ctx, f.pcMulti, id)
		results <- confirmResult{res: res, err: err}
	}()
	close(start)

	first, second := <-results, <-results
	require.NoError(t, first.err)
	require.NoError(t, second.err)
	assert.Equal(t, first.res["confirmed_at"], second.res["confirmed_at"], "并发的两次确认应返回同一首次时间")

	var logs int64
	require.NoError(t, f.db.Unscoped().Model(&domain.NoticeReadLog{}).
		Where("notice_id = ? AND user_id = ?", id, f.pcMulti.UserID).Count(&logs).Error)
	assert.Equal(t, int64(1), logs, "并发确认库中恰一行")
}

// TC-NEW-NTC-0020：可见性回归——无关班 / 草稿 / 跨园均拒绝且不落任何行。
func TestParentConfirm_VisibilityRegressionsWriteNothing(t *testing.T) {
	f := newNMTFixture(t)
	ctx := context.Background()
	published := createParentNotice(t, f, TeacherNoticeInput{
		Category: "other", Title: "正常通知", Content: "正文", NeedConfirm: true,
	})
	draft := createParentNotice(t, f, TeacherNoticeInput{
		Category: "other", Title: "草稿", Content: "正文", NeedConfirm: true, Status: noticeStatusPtr(0),
	})

	// 无关班家长：目标集未命中 → 404
	_, err := f.svcP.ConfirmNotice(ctx, f.pcMiss, published)
	assert.ErrorIs(t, err, ErrParentNotFound)

	// 草稿：可见但非 status=2 → 参数错
	_, err = f.svcP.ConfirmNotice(ctx, f.pcMulti, draft)
	assert.ErrorIs(t, err, ErrParentInvalidParams)

	// 跨园：同一用户、不同 kindergarten_id → 404
	otherKG := &ParentPortalContext{
		UserID: f.pcMulti.UserID, KindergartenID: testNMTKG + 1, Students: f.pcMulti.Students,
	}
	otherKG.CurrentStudent = &otherKG.Students[0]
	_, err = f.svcP.ConfirmNotice(ctx, otherKG, published)
	assert.ErrorIs(t, err, ErrParentNotFound)

	var logs int64
	require.NoError(t, f.db.Unscoped().Model(&domain.NoticeReadLog{}).
		Where("user_id = ? AND notice_id IN ?", f.pcMulti.UserID, []uint64{published, draft}).Count(&logs).Error)
	assert.Zero(t, logs, "被拒绝的确认不得写入任何行")
}

// failingExecPool 在真实连接之上注入 Exec 失败，并保留事务能力。
// 只嵌 gorm.ConnPool 不满足 TxBeginner/ConnPoolBeginner，gorm.Begin 会直接返回
// ErrInvalidTransaction，事务根本不会开启，回滚断言也就从未真正执行。
type failingExecPool struct {
	gorm.ConnPool
	fail func(upperQuery string) bool
	err  error
}

func (p failingExecPool) ExecContext(ctx context.Context, query string, args ...any) (sql.Result, error) {
	if p.fail(strings.ToUpper(query)) {
		return nil, p.err
	}
	return p.ConnPool.ExecContext(ctx, query, args...)
}

func (p failingExecPool) BeginTx(ctx context.Context, opts *sql.TxOptions) (gorm.ConnPool, error) {
	beginner, ok := p.ConnPool.(gorm.TxBeginner)
	if !ok {
		return nil, fmt.Errorf("test pool: underlying ConnPool %T does not implement gorm.TxBeginner", p.ConnPool)
	}
	tx, err := beginner.BeginTx(ctx, opts)
	if err != nil {
		return nil, err
	}
	// 必须返回指针：gorm 的 Commit/Rollback 会对 ConnPool 做 reflect IsNil 判断，
	// 值类型会在提交/回滚时 panic，真实事务无法收尾并泄漏行锁。
	return &failingExecTx{Tx: tx, fail: p.fail, err: p.err}, nil
}

type failingExecTx struct {
	*sql.Tx
	fail func(upperQuery string) bool
	err  error
}

func (t failingExecTx) ExecContext(ctx context.Context, query string, args ...any) (sql.Result, error) {
	if t.fail(strings.ToUpper(query)) {
		return nil, t.err
	}
	return t.Tx.ExecContext(ctx, query, args...)
}

// failingNoticeReadLogPool 只让 notice_read_logs 的 INSERT 失败，读查询透传：
// 用来证明确认写库失败时 ConfirmNotice 上抛真实错误，而不是返回假的 is_confirmed=true。
type failingNoticeReadLogPool = failingExecPool

func noticeReadLogInsertFailure(query string) bool {
	// 原始 Exec 不经过 GORM 的语句构建，SQL 里没有反引号；统一去掉反引号再比较。
	return strings.Contains(strings.ReplaceAll(strings.ToUpper(query), "`", ""), "INSERT INTO NOTICE_READ_LOGS")
}

// TC-NEW-NTC-0029：确认写库失败必须上抛错误，不得返回假成功，也不得落行。
func TestParentConfirm_WriteFailureReturnsError(t *testing.T) {
	f := newNMTFixture(t)
	ctx := context.Background()
	id := createParentNotice(t, f, TeacherNoticeInput{
		Category: "other", Title: "写库失败", Content: "正文", NeedConfirm: true,
	})

	injected := errors.New("injected notice_read_logs write failure")
	// Session 持有自己的 Statement：只替换连接池，f.db 不受影响，
	// 后置断言仍走真实连接核对「确实没落行」。
	session := f.db.Session(&gorm.Session{Context: ctx})
	pool := failingNoticeReadLogPool{
		ConnPool: session.Statement.ConnPool,
		fail:     noticeReadLogInsertFailure,
		err:      injected,
	}
	session.ConnPool = pool
	session.Statement.ConnPool = pool
	svc := newParentPortalServiceWithDB(session)

	res, err := svc.ConfirmNotice(ctx, f.pcMulti, id)
	require.Error(t, err)
	assert.ErrorIs(t, err, injected, "确认失败应原样上抛 DB 错误")
	assert.Nil(t, res, "写失败不得返回假成功")

	var logs int64
	require.NoError(t, f.db.Unscoped().Model(&domain.NoticeReadLog{}).
		Where("notice_id = ? AND user_id = ?", id, f.pcMulti.UserID).Count(&logs).Error)
	assert.Zero(t, logs, "写失败不得留下确认行")
}

// TC-PRN-NOTI-003/007：确认成功在同一事务内回写该家长的同通知未读消息；
// 已读消息保留首次 read_at，其他通知/类型/用户不受影响。
func TestParentConfirm_MarksRelatedNoticeMessagesRead(t *testing.T) {
	f := newNMTFixture(t)
	ctx := context.Background()
	id := createParentNotice(t, f, TeacherNoticeInput{
		Category: "other", Title: "确认回写消息", Content: "正文", NeedConfirm: true,
	})
	oldReadAt := time.Now().Add(-2 * time.Hour).Truncate(time.Millisecond)
	matching := domain.Message{
		UserID: testNMTParent, Type: string(domain.MessageTypeNotice), ReferenceID: id,
		Title: "未读通知提醒", Content: "请查看通知", ActionPath: fmt.Sprintf("/pages/notice/detail?id=%d", id),
	}
	alreadyRead := domain.Message{
		UserID: testNMTParent, Type: string(domain.MessageTypeNotice), ReferenceID: id,
		Title: "已读提醒", IsRead: true, ReadAt: &oldReadAt,
	}
	otherNotice := domain.Message{
		UserID: testNMTParent, Type: string(domain.MessageTypeNotice), ReferenceID: id + 1,
		Title: "另一通知",
	}
	otherType := domain.Message{
		UserID: testNMTParent, Type: string(domain.MessageTypeTask), ReferenceID: id,
		Title: "同 id 的任务消息",
	}
	otherUser := domain.Message{
		UserID: testNMTParent2, Type: string(domain.MessageTypeNotice), ReferenceID: id,
		Title: "其他家长的消息",
	}
	for _, msg := range []*domain.Message{&matching, &alreadyRead, &otherNotice, &otherType, &otherUser} {
		require.NoError(t, f.db.WithContext(ctx).Create(msg).Error)
	}

	_, err := f.svcP.ConfirmNotice(ctx, f.pcMulti, id)
	require.NoError(t, err)

	var got domain.Message
	require.NoError(t, f.db.WithContext(ctx).First(&got, matching.ID).Error)
	assert.True(t, got.IsRead, "同通知未读消息应被确认动作标为已读")
	require.NotNil(t, got.ReadAt)
	firstReadAt := *got.ReadAt

	// GORM 会把非零 destination 的主键并入 WHERE；复用 got 前必须清零，否则查的是旧行。
	got = domain.Message{}
	require.NoError(t, f.db.WithContext(ctx).First(&got, alreadyRead.ID).Error)
	require.NotNil(t, got.ReadAt)
	assert.True(t, got.ReadAt.Equal(oldReadAt), "已读消息不得刷新首次 read_at")
	for _, msg := range []domain.Message{otherNotice, otherType, otherUser} {
		got = domain.Message{}
		require.NoError(t, f.db.WithContext(ctx).First(&got, msg.ID).Error)
		assert.False(t, got.IsRead, "无关消息不得被标为已读")
	}

	time.Sleep(5 * time.Millisecond)
	_, err = f.svcP.ConfirmNotice(ctx, f.pcMulti, id)
	require.NoError(t, err)
	got = domain.Message{}
	require.NoError(t, f.db.WithContext(ctx).First(&got, matching.ID).Error)
	require.NotNil(t, got.ReadAt)
	assert.True(t, got.ReadAt.Equal(firstReadAt), "重复确认不得刷新消息 read_at")
}

type failingNoticeMessageUpdatePool = failingExecPool

func noticeMessageUpdateFailure(query string) bool {
	return strings.Contains(strings.ReplaceAll(strings.ToUpper(query), "`", ""), "UPDATE MESSAGES")
}

// TC-PRN-NOTI-003：消息回写失败时整笔确认回滚，家长可重试且不会留下半成功状态。
func TestParentConfirm_MessageWriteFailureRollsBackConfirmation(t *testing.T) {
	f := newNMTFixture(t)
	ctx := context.Background()
	id := createParentNotice(t, f, TeacherNoticeInput{
		Category: "other", Title: "消息回写失败", Content: "正文", NeedConfirm: true,
	})
	msg := domain.Message{
		UserID: testNMTParent, Type: string(domain.MessageTypeNotice), ReferenceID: id,
		Title: "未读通知提醒",
	}
	require.NoError(t, f.db.WithContext(ctx).Create(&msg).Error)

	injected := errors.New("injected notice message update failure")
	session := f.db.Session(&gorm.Session{Context: ctx})
	pool := failingNoticeMessageUpdatePool{
		ConnPool: session.Statement.ConnPool,
		fail:     noticeMessageUpdateFailure,
		err:      injected,
	}
	session.ConnPool = pool
	session.Statement.ConnPool = pool
	svc := newParentPortalServiceWithDB(session)

	res, err := svc.ConfirmNotice(ctx, f.pcMulti, id)
	require.ErrorIs(t, err, injected)
	assert.Nil(t, res)

	var logs int64
	require.NoError(t, f.db.Unscoped().Model(&domain.NoticeReadLog{}).
		Where("notice_id = ? AND user_id = ?", id, f.pcMulti.UserID).Count(&logs).Error)
	assert.Zero(t, logs, "消息回写失败必须回滚确认记录")
	var got domain.Message
	require.NoError(t, f.db.WithContext(ctx).First(&got, msg.ID).Error)
	assert.False(t, got.IsRead, "失败事务不得留下消息已读状态")

	_, err = f.svcP.ConfirmNotice(ctx, f.pcMulti, id)
	require.NoError(t, err, "回滚后同一确认必须可重试")
}
