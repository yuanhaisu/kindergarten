package service

import (
	"context"
	"testing"
	"time"

	"github.com/stretchr/testify/require"
	"gorm.io/gorm"

	"kindergarten-server/internal/domain"
	"kindergarten-server/internal/repository"
	"kindergarten-server/internal/testutil/testdb"
)

const (
	testMessageScopeKG      uint64 = 997500
	testMessageScopeClass   uint64 = 997501
	testMessageScopeParent  uint64 = 997502
	testMessageScopeChildA  uint64 = 997503
	testMessageScopeChildB  uint64 = 997504
	testMessageScopeOtherKG uint64 = 997505
)

type messageScopeFixture struct {
	db   *gorm.DB
	svc  *MessageService
	repo *repository.MessageRepo
}

func newMessageScopeFixture(t *testing.T) *messageScopeFixture {
	t.Helper()
	db := testdb.Open(t)
	cleanMessageScopeFixture(t, db)
	t.Cleanup(func() { cleanMessageScopeFixture(t, db) })

	require.NoError(t, db.Create(&domain.Kindergarten{BaseModel: domain.BaseModel{ID: testMessageScopeKG}, Name: "消息作用域园"}).Error)
	require.NoError(t, db.Create(&domain.Kindergarten{BaseModel: domain.BaseModel{ID: testMessageScopeOtherKG}, Name: "跨园消息"}).Error)
	require.NoError(t, db.Create(&domain.Class{
		BaseModel: domain.BaseModel{ID: testMessageScopeClass}, KindergartenID: testMessageScopeKG,
		Name: "消息班", Grade: "小班", AcademicYear: "2026-2027", Status: 1,
	}).Error)
	require.NoError(t, db.Create(&domain.User{
		BaseModel: domain.BaseModel{ID: testMessageScopeParent},
		Nickname:  "消息作用域家长",
		Phone:     "13800099750",
	}).Error)
	kg := testMessageScopeKG
	require.NoError(t, db.Create(&domain.UserRole{UserID: testMessageScopeParent, Role: "parent", KindergartenID: &kg}).Error)
	for _, student := range []domain.Student{
		{SoftDeleteModel: domain.SoftDeleteModel{BaseModel: domain.BaseModel{ID: testMessageScopeChildA}}, KindergartenID: testMessageScopeKG, ClassID: testMessageScopeClass, Name: "消息甲", Status: 1, Birthday: time.Now().AddDate(-4, 0, 0), EnrollDate: time.Now().AddDate(-1, 0, 0)},
		{SoftDeleteModel: domain.SoftDeleteModel{BaseModel: domain.BaseModel{ID: testMessageScopeChildB}}, KindergartenID: testMessageScopeKG, ClassID: testMessageScopeClass, Name: "消息乙", Status: 1, Birthday: time.Now().AddDate(-4, 0, 0), EnrollDate: time.Now().AddDate(-1, 0, 0)},
	} {
		require.NoError(t, db.Create(&student).Error)
		require.NoError(t, db.Create(&domain.StudentParent{StudentID: student.ID, UserID: testMessageScopeParent, Relation: domain.RelationFather}).Error)
	}

	repo := repository.NewMessageRepo(db)
	return &messageScopeFixture{db: db, svc: NewMessageService(repo), repo: repo}
}

func cleanMessageScopeFixture(t *testing.T, db *gorm.DB) {
	t.Helper()
	require.NoError(t, db.Unscoped().Where("user_id = ?", testMessageScopeParent).Delete(&domain.Message{}).Error)
	require.NoError(t, db.Unscoped().Where("user_id = ? AND kindergarten_id = ?", testMessageScopeParent, testMessageScopeKG).Delete(&domain.UserRole{}).Error)
	require.NoError(t, db.Unscoped().Where("user_id = ?", testMessageScopeParent).Delete(&domain.StudentParent{}).Error)
	require.NoError(t, db.Unscoped().Where("id IN ?", []uint64{testMessageScopeChildA, testMessageScopeChildB}).Delete(&domain.Student{}).Error)
	require.NoError(t, db.Unscoped().Where("id = ?", testMessageScopeClass).Delete(&domain.Class{}).Error)
	require.NoError(t, db.Unscoped().Where("id = ?", testMessageScopeParent).Delete(&domain.User{}).Error)
	require.NoError(t, db.Unscoped().Where("id IN ?", []uint64{testMessageScopeKG, testMessageScopeOtherKG}).Delete(&domain.Kindergarten{}).Error)
}

func (f *messageScopeFixture) scope(studentID uint64) domain.MessageScope {
	return domain.MessageScope{KindergartenID: testMessageScopeKG, StudentID: studentID, RequireChild: true}
}

func (f *messageScopeFixture) createMessage(t *testing.T, msg *domain.Message) *domain.Message {
	t.Helper()
	require.NoError(t, f.repo.Create(context.Background(), msg))
	return msg
}

// TC-NEW-MSG-0003：没有权威上下文的存量消息必须保持 unknown，不能因为“账号收过”
// 就冒充成全部孩子消息。
func TestMessageServiceListExcludesUnknownLegacyRows(t *testing.T) {
	f := newMessageScopeFixture(t)
	f.createMessage(t, &domain.Message{
		UserID: testMessageScopeParent, Type: string(domain.MessageTypeNotice),
		Title: "无法判断孩子的旧通知", Content: "这条消息没有权威孩子上下文",
	})

	result, err := f.svc.List(context.Background(), testMessageScopeParent, f.scope(testMessageScopeChildA), "", nil, 1, 20)
	require.NoError(t, err)
	require.Zero(t, result.Total)
	require.Empty(t, result.List)
}

// TC-NEW-MSG-0004/0005/0006：五个读写成套使用当前孩子作用域，global 与 child 分开计数，
// read-all 不碰另一个孩子；详情读取本身不改变已读状态。
func TestMessageServiceScopeAcrossListDetailUnreadAndReadAll(t *testing.T) {
	f := newMessageScopeFixture(t)
	ctx := context.Background()
	tiedTime := time.Date(2026, time.January, 1, 0, 0, 0, 0, time.UTC)
	global := f.createMessage(t, &domain.Message{
		BaseModel: domain.BaseModel{CreatedAt: tiedTime},
		UserID:    testMessageScopeParent, Type: string(domain.MessageTypeNotice),
		Context: domain.MessageContextGlobal, KindergartenID: testMessageScopeKG,
		ContextSource: domain.MessageContextSourceExplicit, Title: "园所通知", Content: "全局正文",
	})
	childPickup := f.createMessage(t, &domain.Message{
		BaseModel: domain.BaseModel{CreatedAt: tiedTime},
		UserID:    testMessageScopeParent, Type: string(domain.MessageTypePickup),
		Context: domain.MessageContextChild, KindergartenID: testMessageScopeKG, StudentID: testMessageScopeChildA,
		ContextSource: domain.MessageContextSourcePickup, Title: "甲接送", Content: "甲完整正文",
	})
	childTask := f.createMessage(t, &domain.Message{
		BaseModel: domain.BaseModel{CreatedAt: tiedTime},
		UserID:    testMessageScopeParent, Type: string(domain.MessageTypeTask),
		Context: domain.MessageContextChild, KindergartenID: testMessageScopeKG, StudentID: testMessageScopeChildA,
		ContextSource: domain.MessageContextSourceTask, Title: "甲任务", Content: "任务正文",
	})
	otherChild := f.createMessage(t, &domain.Message{
		BaseModel: domain.BaseModel{CreatedAt: tiedTime},
		UserID:    testMessageScopeParent, Type: string(domain.MessageTypePickup),
		Context: domain.MessageContextChild, KindergartenID: testMessageScopeKG, StudentID: testMessageScopeChildB,
		ContextSource: domain.MessageContextSourcePickup, Title: "乙接送", Content: "乙正文",
	})
	unknown := f.createMessage(t, &domain.Message{
		BaseModel: domain.BaseModel{CreatedAt: tiedTime},
		UserID:    testMessageScopeParent, Type: string(domain.MessageTypeSystem),
		Title: "未知系统消息", Content: "不得读取",
	})
	otherKG := f.createMessage(t, &domain.Message{
		BaseModel: domain.BaseModel{CreatedAt: tiedTime},
		UserID:    testMessageScopeParent, Type: string(domain.MessageTypeNotice),
		Context: domain.MessageContextGlobal, KindergartenID: testMessageScopeOtherKG,
		ContextSource: domain.MessageContextSourceExplicit, Title: "别园通知", Content: "不得读取",
	})

	scopeA := f.scope(testMessageScopeChildA)
	list, err := f.svc.List(ctx, testMessageScopeParent, scopeA, "", nil, 1, 20)
	require.NoError(t, err)
	require.EqualValues(t, 3, list.Total)
	require.Len(t, list.List, 3)
	require.Equal(t, testMessageScopeKG, list.Context.KindergartenID)
	require.Equal(t, testMessageScopeChildA, list.Context.CurrentStudentID)
	for _, item := range list.List {
		require.NotEqual(t, domain.MessageContextUnknown, item.Context)
		require.Equal(t, testMessageScopeKG, item.KindergartenID)
	}

	detail, err := f.svc.Get(ctx, childPickup.ID, testMessageScopeParent, scopeA)
	require.NoError(t, err)
	require.NotNil(t, detail)
	require.Equal(t, "甲完整正文", detail.Content)
	require.False(t, detail.IsRead, "读取详情不得自动已读")
	var persisted domain.Message
	require.NoError(t, f.db.First(&persisted, childPickup.ID).Error)
	require.False(t, persisted.IsRead)

	for _, id := range []uint64{otherChild.ID, unknown.ID, otherKG.ID} {
		hidden, err := f.svc.Get(ctx, id, testMessageScopeParent, scopeA)
		require.NoError(t, err)
		require.Nil(t, hidden)
	}

	unread, err := f.svc.UnreadCount(ctx, testMessageScopeParent, scopeA)
	require.NoError(t, err)
	require.EqualValues(t, 3, unread.Total)
	require.EqualValues(t, 1, unread.GlobalUnread)
	require.EqualValues(t, 2, unread.ChildUnread)
	require.EqualValues(t, 1, unread.ByType["notice"])
	require.EqualValues(t, 1, unread.ChildByType["pickup"])
	require.EqualValues(t, 1, unread.GlobalByType["notice"])

	unreadOnly := false
	for page, wantID := range []uint64{childPickup.ID, global.ID, 0} {
		pageList, err := f.svc.List(ctx, testMessageScopeParent, scopeA, "", &unreadOnly, page+2, 1)
		require.NoError(t, err)
		require.EqualValues(t, 3, pageList.Total)
		if wantID == 0 {
			require.Empty(t, pageList.List)
			continue
		}
		require.Len(t, pageList.List, 1)
		require.Equal(t, wantID, pageList.List[0].ID)
	}
	pickups, err := f.svc.List(ctx, testMessageScopeParent, scopeA, "pickup", &unreadOnly, 1, 20)
	require.NoError(t, err)
	require.EqualValues(t, 1, pickups.Total)
	require.Len(t, pickups.List, 1)
	require.Equal(t, childPickup.ID, pickups.List[0].ID)

	read, err := f.svc.MarkRead(ctx, childPickup.ID, testMessageScopeParent, scopeA)
	require.NoError(t, err)
	require.NotNil(t, read)
	require.True(t, read.IsRead)

	marked, err := f.svc.MarkAllRead(ctx, testMessageScopeParent, scopeA, "", domain.MessageReadScopeAll)
	require.NoError(t, err)
	require.EqualValues(t, 2, marked.MarkedCount)
	require.EqualValues(t, 1, marked.GlobalMarkedCount)
	require.EqualValues(t, 1, marked.ChildMarkedCount)

	remaining, err := f.svc.UnreadCount(ctx, testMessageScopeParent, scopeA)
	require.NoError(t, err)
	require.Zero(t, remaining.Total)
	otherUnread, err := f.svc.UnreadCount(ctx, testMessageScopeParent, f.scope(testMessageScopeChildB))
	require.NoError(t, err)
	require.EqualValues(t, 1, otherUnread.Total)
	require.EqualValues(t, 1, otherUnread.ChildUnread)

	for _, row := range []struct {
		id    uint64
		title string
		read  bool
	}{
		{global.ID, global.Title, true},
		{childPickup.ID, childPickup.Title, true},
		{childTask.ID, childTask.Title, true},
		{otherChild.ID, otherChild.Title, false},
		{unknown.ID, unknown.Title, false},
		{otherKG.ID, otherKG.Title, false},
	} {
		persisted = domain.Message{}
		require.NoError(t, f.db.Unscoped().First(&persisted, row.id).Error, "message %d (%s)", row.id, row.title)
		require.Equal(t, row.read, persisted.IsRead, row.title)
	}
}

func TestMessageServiceReadAllScopeCanTargetGlobalOrChild(t *testing.T) {
	f := newMessageScopeFixture(t)
	ctx := context.Background()
	global := f.createMessage(t, &domain.Message{
		UserID: testMessageScopeParent, Type: string(domain.MessageTypeNotice), Context: domain.MessageContextGlobal,
		KindergartenID: testMessageScopeKG, ContextSource: domain.MessageContextSourceExplicit, Title: "全局", Content: "全局",
	})
	child := f.createMessage(t, &domain.Message{
		UserID: testMessageScopeParent, Type: string(domain.MessageTypeTask), Context: domain.MessageContextChild,
		KindergartenID: testMessageScopeKG, StudentID: testMessageScopeChildA, ContextSource: domain.MessageContextSourceTask, Title: "孩子", Content: "孩子",
	})

	marked, err := f.svc.MarkAllRead(ctx, testMessageScopeParent, f.scope(testMessageScopeChildA), "", domain.MessageReadScopeGlobal)
	require.NoError(t, err)
	require.EqualValues(t, 1, marked.GlobalMarkedCount)
	require.Zero(t, marked.ChildMarkedCount)
	unread, err := f.svc.UnreadCount(ctx, testMessageScopeParent, f.scope(testMessageScopeChildA))
	require.NoError(t, err)
	require.EqualValues(t, 1, unread.ChildUnread)

	marked, err = f.svc.MarkAllRead(ctx, testMessageScopeParent, f.scope(testMessageScopeChildA), string(domain.MessageTypeTask), domain.MessageReadScopeChild)
	require.NoError(t, err)
	require.Zero(t, marked.GlobalMarkedCount)
	require.EqualValues(t, 1, marked.ChildMarkedCount)
	unread, err = f.svc.UnreadCount(ctx, testMessageScopeParent, f.scope(testMessageScopeChildA))
	require.NoError(t, err)
	require.Zero(t, unread.Total)

	var globalRow, childRow domain.Message
	require.NoError(t, f.db.First(&globalRow, global.ID).Error)
	require.NoError(t, f.db.First(&childRow, child.ID).Error)
	require.True(t, globalRow.IsRead)
	require.True(t, childRow.IsRead)
}

func TestMessageWriterRejectsChildWithoutAuthoritativeScope(t *testing.T) {
	f := newMessageScopeFixture(t)
	sent, failed := sendMessageToRecipients(context.Background(), f.repo,
		[]messageRecipient{{UserID: testMessageScopeParent, Context: domain.MessageContextChild}},
		domain.MessageTypeNotice, "缺少孩子上下文", "不得落库", 0, false)
	require.Zero(t, sent)
	require.Equal(t, 1, failed)
	var count int64
	require.NoError(t, f.db.Model(&domain.Message{}).Where("user_id = ?", testMessageScopeParent).Count(&count).Error)
	require.Zero(t, count)
}

func TestMessageWriterRejectsMissingOrUnknownContext(t *testing.T) {
	f := newMessageScopeFixture(t)
	sent, failed := sendMessageToRecipients(context.Background(), f.repo,
		[]messageRecipient{
			{UserID: testMessageScopeParent},
			{UserID: testMessageScopeParent, Context: domain.MessageContextUnknown},
			{UserID: testMessageScopeParent, Context: domain.MessageContext("typo")},
		},
		domain.MessageTypeNotice, "缺少权威上下文", "不得落库", 0, false)
	require.Zero(t, sent)
	require.Equal(t, 3, failed)
	var count int64
	require.NoError(t, f.db.Model(&domain.Message{}).Where("user_id = ?", testMessageScopeParent).Count(&count).Error)
	require.Zero(t, count)
}

func TestMessageServiceDedupeIgnoresUnknownAndOtherChild(t *testing.T) {
	f := newMessageScopeFixture(t)
	ctx := context.Background()
	const referenceID uint64 = 998801
	f.createMessage(t, &domain.Message{
		UserID: testMessageScopeParent, Type: string(domain.MessageTypeNotice),
		Context: domain.MessageContextUnknown, ContextSource: domain.MessageContextSourceUnknown,
		Title: "同一标题", ReferenceID: referenceID,
	})

	exists, err := f.repo.Exists(ctx, testMessageScopeParent, string(domain.MessageTypeNotice), referenceID, "同一标题",
		domain.MessageContextChild, testMessageScopeKG, testMessageScopeChildA)
	require.NoError(t, err)
	require.False(t, exists, "unknown 旧行不能阻断新的 child 消息")

	f.createMessage(t, &domain.Message{
		UserID: testMessageScopeParent, Type: string(domain.MessageTypeNotice),
		Context: domain.MessageContextChild, KindergartenID: testMessageScopeKG, StudentID: testMessageScopeChildA,
		ContextSource: domain.MessageContextSourceExplicit, Title: "同一标题", ReferenceID: referenceID,
	})
	exists, err = f.repo.Exists(ctx, testMessageScopeParent, string(domain.MessageTypeNotice), referenceID, "同一标题",
		domain.MessageContextChild, testMessageScopeKG, testMessageScopeChildA)
	require.NoError(t, err)
	require.True(t, exists)
	exists, err = f.repo.Exists(ctx, testMessageScopeParent, string(domain.MessageTypeNotice), referenceID, "同一标题",
		domain.MessageContextChild, testMessageScopeKG, testMessageScopeChildB)
	require.NoError(t, err)
	require.False(t, exists, "另一个孩子的同业务消息不能互相判重")
}

// TC-NEW-MSG-0002：system 晨检消息只要权威关联到孩子，就必须计入 child 而不是 global。
func TestMessageServiceSystemHealthCheckCountsAsChild(t *testing.T) {
	f := newMessageScopeFixture(t)
	f.createMessage(t, &domain.Message{
		UserID: testMessageScopeParent, Type: string(domain.MessageTypeSystem), Context: domain.MessageContextChild,
		KindergartenID: testMessageScopeKG, StudentID: testMessageScopeChildA,
		ContextSource: domain.MessageContextSourceHealthCheck, Title: "晨检提醒", Content: "晨检正文",
	})

	unread, err := f.svc.UnreadCount(context.Background(), testMessageScopeParent, f.scope(testMessageScopeChildA))
	require.NoError(t, err)
	require.EqualValues(t, 1, unread.ChildUnread)
	require.Zero(t, unread.GlobalUnread)
	require.EqualValues(t, 1, unread.ChildByType["system"])
}
