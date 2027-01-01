package service

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/stretchr/testify/require"
	"gorm.io/gorm"
	"gorm.io/gorm/logger"

	"kindergarten-server/internal/domain"
	"kindergarten-server/internal/repository"
)

func addActivityGuardianFamilies(t *testing.T, f *c2Fixture, count int) []uint64 {
	t.Helper()
	var users, students []uint64
	t.Cleanup(func() {
		if len(users) > 0 {
			require.NoError(t, f.db.Unscoped().Where("user_id IN ?", users).Delete(&domain.Message{}).Error)
		}
		if len(students) > 0 {
			require.NoError(t, f.db.Unscoped().Where("student_id IN ?", students).Delete(&domain.StudentParent{}).Error)
			require.NoError(t, f.db.Unscoped().Where("id IN ?", students).Delete(&domain.Student{}).Error)
		}
		if len(users) > 0 {
			require.NoError(t, f.db.Unscoped().Where("id IN ?", users).Delete(&domain.User{}).Error)
		}
	})
	parents := make([]domain.User, count)
	for i := range parents {
		parents[i] = domain.User{Nickname: "活动测试家长", Phone: fmt.Sprintf("1390099%04d", i), PasswordHash: "x"}
	}
	require.NoError(t, f.db.CreateInBatches(&parents, 100).Error)
	children := make([]domain.Student, 0, count*2)
	for _, parent := range parents {
		users = append(users, parent.ID)
		for _, classID := range []uint64{testC2Class, testC2ClassB} {
			children = append(children, domain.Student{KindergartenID: testC2KG, ClassID: classID, Name: "活动测试幼儿", Status: 1,
				Birthday: f.today.AddDate(-4, 0, 0), EnrollDate: f.today.AddDate(-1, 0, 0)})
		}
	}
	require.NoError(t, f.db.CreateInBatches(&children, 100).Error)
	links := make([]domain.StudentParent, 0, len(children))
	for i, child := range children {
		students = append(students, child.ID)
		links = append(links, domain.StudentParent{UserID: parents[i/2].ID, StudentID: child.ID, Relation: domain.RelationMother, IsPrimary: true})
	}
	require.NoError(t, f.db.CreateInBatches(&links, 100).Error)
	return users
}

func TestMessageWriterActivityPublishKeepsRecipientOrderAndScope(t *testing.T) {
	for _, channel := range []string{domain.AppChannelShared, domain.AppChannelDedicated} {
		t.Run(channel, func(t *testing.T) {
			f := setupC2(t)
			users := addActivityGuardianFamilies(t, f, 4)
			if channel == domain.AppChannelDedicated {
				require.NoError(t, f.db.Model(&domain.Kindergarten{}).Where("id = ?", testC2KG).Update("app_channel", channel).Error)
				seedMessageGuardians(t, f.db, testC2KG, append(users, testC2Parent, testC2ParentB)...)
			}
			out, err := f.svc.CreateActivity(f.ctx, testC2KG, testC2Admin, f.activityReq(testC2ClassB, testC2Class), "", "")
			require.NoError(t, err)
			require.Equal(t, 10, out["notified_count"])
			require.Zero(t, out["notify_failed_count"])
			tasks := f.tasksOfActivity(t, out["activity_id"].(string))
			require.Len(t, tasks, 2)
			var messages []domain.Message
			require.NoError(t, f.db.Where("kindergarten_id = ? AND reference_id IN ?", testC2KG, out["task_ids"]).Order("id ASC").Find(&messages).Error)
			require.Len(t, messages, 10)
			for i, task := range tasks {
				targets, err := taskNotifyTargets(f.ctx, f.db, &task)
				require.NoError(t, err)
				require.Len(t, targets, 5)
				require.Equal(t, 5, *task.NotifyTargetCount)
				for j, target := range targets {
					message := messages[i*5+j]
					require.Equal(t, task.ID, message.ReferenceID)
					require.Equal(t, target.UserID, message.UserID)
					require.Equal(t, target.StudentID, message.StudentID)
					require.Equal(t, domain.MessageContextChild, message.Context)
					require.Equal(t, domain.MessageContextSourceTask, message.ContextSource)
					require.Equal(t, taskActionPath(task.ID, target.StudentID), message.ActionPath)
					if target.UserID == testC2Parent {
						require.Equal(t, testC2Student, target.StudentID)
					}
					if channel == domain.AppChannelDedicated {
						require.NotZero(t, target.Grant.ContactID)
					}
				}
			}
		})
	}
}

func TestMessageWriterActivityPublishRetriesWithoutDuplicateMessages(t *testing.T) {
	f := setupC2(t)
	addActivityGuardianFamilies(t, f, 4)
	db, err := f.db.DB()
	require.NoError(t, err)
	for _, scenario := range []struct {
		name      string
		failures  int
		committed bool
	}{
		{"committed", 1, true},
		{"rolled_back", 1, false},
		{"two_missing_acknowledgments", 2, true},
	} {
		t.Run(scenario.name, func(t *testing.T) {
			task, recipients := activityUnpublishedTask(t, f, 5)
			fault := &activityCommitPool{DB: db, remaining: scenario.failures, committed: scenario.committed}
			measured := f.db.Session(&gorm.Session{Context: f.ctx})
			measured.Statement.ConnPool = fault
			sent, failed := sendActivityTaskMessages(f.ctx, repository.NewMessageRepo(measured), task, recipients, "活动测试", "活动测试")
			if scenario.failures == 2 {
				require.Zero(t, sent)
				require.Equal(t, 5, failed)
			} else {
				require.Equal(t, 5, sent)
				require.Zero(t, failed)
			}
			require.Zero(t, fault.remaining)
			require.EqualValues(t, 5, activityMessageCount(t, f, task.ID))
			sent, failed = sendActivityTaskMessages(f.ctx, repository.NewMessageRepo(f.db), task, recipients, "活动测试", "活动测试")
			require.Equal(t, 5, sent)
			require.Zero(t, failed)
			require.EqualValues(t, 5, activityMessageCount(t, f, task.ID))
		})
	}
}

func TestMessageWriterActivityPublishFallsBackAfterBatchWriteFailure(t *testing.T) {
	f := setupC2(t)
	addActivityGuardianFamilies(t, f, 4)
	task, recipients := activityUnpublishedTask(t, f, 5)
	blocked := recipients[2].UserID
	const callback = "test:activity_message_partial_failure"
	fail := func(tx *gorm.DB) {
		rejected := func(message domain.Message) bool { return message.ReferenceID == task.ID && message.UserID == blocked }
		switch dest := tx.Statement.Dest.(type) {
		case *[]domain.Message:
			for _, message := range *dest {
				if rejected(message) {
					_ = tx.AddError(errors.New("injected batch message insertion failure"))
					return
				}
			}
		case *domain.Message:
			if rejected(*dest) {
				_ = tx.AddError(errors.New("injected individual message insertion failure"))
			}
		}
	}
	require.NoError(t, f.db.Callback().Create().Before("gorm:create").Register(callback, fail))
	t.Cleanup(func() { require.NoError(t, f.db.Callback().Create().Remove(callback)) })
	sent, failed := sendActivityTaskMessages(f.ctx, repository.NewMessageRepo(f.db), task, recipients, "活动测试", "活动测试")
	require.Equal(t, 4, sent)
	require.Equal(t, 1, failed)
	require.EqualValues(t, 4, activityMessageCount(t, f, task.ID))
}

func TestMessageWriterActivityPublishMatchesLegacyDedupeScope(t *testing.T) {
	f := setupC2(t)
	addActivityGuardianFamilies(t, f, 4)
	task, recipients := activityUnpublishedTask(t, f, 5)
	for i, recipient := range recipients[:3] {
		message := domain.Message{UserID: recipient.UserID, StudentID: recipient.StudentID, KindergartenID: testC2KG,
			Type: string(domain.MessageTypeTask), Context: domain.MessageContextChild, ContextSource: domain.MessageContextSourceTask,
			Title: "活动测试", Content: "活动测试", ReferenceID: task.ID, ActionPath: recipient.ActionPath}
		if i == 2 {
			message.Context = domain.MessageContextUnknown
		}
		require.NoError(t, f.db.Create(&message).Error)
		if i == 1 {
			require.NoError(t, f.db.Delete(&message).Error)
		}
	}
	deadline, cancel := context.WithDeadline(f.ctx, time.Now().Add(-time.Second))
	defer cancel()
	msg := repository.NewMessageRepo(f.db)
	sent, failed := sendActivityTaskMessages(deadline, msg, task, recipients, "活动测试", "活动测试")
	require.Zero(t, sent)
	require.Equal(t, 5, failed)
	require.EqualValues(t, 2, activityMessageCount(t, f, task.ID))
	sent, failed = sendActivityTaskMessages(f.ctx, msg, task, recipients, "活动测试", "活动测试")
	require.Equal(t, 5, sent)
	require.Zero(t, failed)
	require.EqualValues(t, 6, activityMessageCount(t, f, task.ID))
}

func activityUnpublishedTask(t *testing.T, f *c2Fixture, count int) (*domain.ParentTask, []messageRecipient) {
	t.Helper()
	task := &domain.ParentTask{
		KindergartenID: testC2KG, ClassID: testC2Class, CreatorID: testC2Admin,
		Title: "活动测试", LearningLink: "活动测试", Requirements: "[]", Frequency: domain.TaskFrequencyDaily,
		StartDate: f.today, EndDate: f.today, Status: 1,
	}
	require.NoError(t, f.db.Create(task).Error)
	recipients, err := taskNotifyTargets(f.ctx, f.db, task)
	require.NoError(t, err)
	require.Len(t, recipients, count)
	return task, taskMessageRecipients(task, recipients)
}

func activityMessageCount(t *testing.T, f *c2Fixture, taskID uint64) int64 {
	t.Helper()
	var count int64
	require.NoError(t, f.db.Model(&domain.Message{}).Where("kindergarten_id = ? AND reference_id = ?", testC2KG, taskID).Count(&count).Error)
	return count
}

type activityCommitPool struct {
	*sql.DB
	remaining int
	committed bool
}

func (p *activityCommitPool) BeginTx(ctx context.Context, opts *sql.TxOptions) (gorm.ConnPool, error) {
	tx, err := p.DB.BeginTx(ctx, opts)
	if err != nil {
		return nil, err
	}
	return &activityCommitTx{Tx: tx, pool: p}, nil
}

type activityCommitTx struct {
	*sql.Tx
	pool *activityCommitPool
}

func (tx *activityCommitTx) Commit() error {
	if tx.pool.remaining == 0 {
		return tx.Tx.Commit()
	}
	tx.pool.remaining--
	finish := tx.Rollback
	if tx.pool.committed {
		finish = tx.Tx.Commit
	}
	if err := finish(); err != nil {
		return err
	}
	return context.DeadlineExceeded
}

// Malformed inputs must retain the single-recipient validation and counting rules.
func TestMessageWriterActivityPublishKeepsLegacyRecipientValidation(t *testing.T) {
	f := setupC2(t)
	addActivityGuardianFamilies(t, f, 4)
	for _, scenario := range []struct {
		name         string
		change       func(*messageRecipient)
		sent, failed int
	}{
		{"missing user", func(r *messageRecipient) { r.UserID = 0 }, 4, 0},
		{"missing student", func(r *messageRecipient) { r.StudentID = 0 }, 4, 1},
		{"other kindergarten", func(r *messageRecipient) { r.KindergartenID = testC2OtherKG }, 5, 0},
		{"non-child context", func(r *messageRecipient) { r.Context = domain.MessageContextGlobal }, 4, 1},
		{"different context source", func(r *messageRecipient) { r.ContextSource = domain.MessageContextSourceExplicit }, 5, 0},
		{"invalid path", func(r *messageRecipient) { r.ActionPath = "https://invalid.example/" }, 4, 1},
	} {
		t.Run(scenario.name, func(t *testing.T) {
			task, recipients := activityUnpublishedTask(t, f, 5)
			scenario.change(&recipients[2])
			counter := &activityBatchQueryCounter{Interface: logger.Default.LogMode(logger.Silent)}
			measured := f.db.Session(&gorm.Session{Logger: counter})
			sent, failed := sendActivityTaskMessages(f.ctx, repository.NewMessageRepo(measured), task, recipients, "活动测试", "活动测试")
			require.Equal(t, scenario.sent, sent)
			require.Equal(t, scenario.failed, failed)
			require.Zero(t, counter.taskLocks)
		})
	}
}

type activityBatchQueryCounter struct {
	logger.Interface
	taskLocks int
}

func (l *activityBatchQueryCounter) Trace(_ context.Context, _ time.Time, query func() (string, int64), _ error) {
	statement, _ := query()
	if strings.Contains(statement, "FOR UPDATE") {
		l.taskLocks++
	}
}

// Exercise a class that needs two transactions, including replay across the boundary.
func TestMessageWriterActivityPublishAcrossBatchBoundary(t *testing.T) {
	f := setupC2(t)
	addActivityGuardianFamilies(t, f, 104)
	task, recipients := activityUnpublishedTask(t, f, 105)
	counter := &activityBatchQueryCounter{Interface: logger.Default.LogMode(logger.Silent)}
	measured := f.db.Session(&gorm.Session{Logger: counter})
	msg := repository.NewMessageRepo(measured)
	for pass := 1; pass <= 2; pass++ {
		sent, failed := sendActivityTaskMessages(f.ctx, msg, task, recipients, "活动测试", "活动测试")
		require.Equal(t, 105, sent)
		require.Zero(t, failed)
		require.Equal(t, 2*pass, counter.taskLocks)
		var messages []domain.Message
		require.NoError(t, f.db.Where("kindergarten_id = ? AND reference_id = ?", testC2KG, task.ID).Order("id ASC").Find(&messages).Error)
		require.Len(t, messages, len(recipients))
		for i, message := range messages {
			require.Equal(t, recipients[i].UserID, message.UserID)
			require.Equal(t, recipients[i].StudentID, message.StudentID)
		}
	}
}

func TestMessageWriterActivityPublishRetryWaitsForCommit(t *testing.T) {
	f := setupC2(t)
	addActivityGuardianFamilies(t, f, 4)
	task, recipients := activityUnpublishedTask(t, f, 5)
	db, err := f.db.DB()
	require.NoError(t, err)
	if db.Stats().MaxOpenConnections == 1 {
		db.SetMaxOpenConns(2)
		t.Cleanup(func() { db.SetMaxOpenConns(1) })
	}

	ctx, cancel := context.WithTimeout(f.ctx, 10*time.Second)
	defer cancel()
	pool := &activityDelayedCommitPool{
		DB: db, retryLockRead: make(chan struct{}), allowCommit: make(chan struct{}), commitDone: make(chan error, 1),
	}
	release := sync.OnceFunc(func() { close(pool.allowCommit) })
	defer release()
	measured := f.db.Session(&gorm.Session{Context: ctx})
	measured.Statement.ConnPool = pool

	result := make(chan [2]int, 1)
	go func() {
		sent, failed := sendActivityTaskMessages(ctx, repository.NewMessageRepo(measured), task, recipients, "活动测试", "活动测试")
		result <- [2]int{sent, failed}
	}()
	select {
	case <-pool.retryLockRead:
	case <-ctx.Done():
		t.Fatal("retry never reached the task row lock")
	}
	select {
	case early := <-result:
		t.Fatalf("retry finished while the previous transaction still held the lock: %v", early)
	case <-time.After(200 * time.Millisecond):
	}
	release()
	select {
	case err := <-pool.commitDone:
		require.NoError(t, err)
	case <-ctx.Done():
		t.Fatal("initial transaction did not commit")
	}
	select {
	case got := <-result:
		require.Equal(t, [2]int{5, 0}, got)
	case <-ctx.Done():
		t.Fatal("retry did not finish after the initial commit released its lock")
	}
	require.EqualValues(t, 5, activityMessageCount(t, f, task.ID))
}

type activityDelayedCommitPool struct {
	*sql.DB
	attempts      int
	retryLockRead chan struct{}
	allowCommit   chan struct{}
	commitDone    chan error
}

func (p *activityDelayedCommitPool) BeginTx(ctx context.Context, opts *sql.TxOptions) (gorm.ConnPool, error) {
	txn, err := p.DB.BeginTx(ctx, opts)
	if err != nil {
		return nil, err
	}
	p.attempts++
	return &activityDelayedCommitTx{Tx: txn, pool: p, attempt: p.attempts}, nil
}

type activityDelayedCommitTx struct {
	*sql.Tx
	pool    *activityDelayedCommitPool
	attempt int
}

func (tx *activityDelayedCommitTx) QueryContext(ctx context.Context, statement string, args ...any) (*sql.Rows, error) {
	if tx.attempt == 2 && strings.Contains(statement, "FOR UPDATE") {
		close(tx.pool.retryLockRead)
	}
	return tx.Tx.QueryContext(ctx, statement, args...)
}

func (tx *activityDelayedCommitTx) Commit() error {
	if tx.attempt != 1 {
		return tx.Tx.Commit()
	}
	// Leave the first physical transaction alive after returning a lost acknowledgment.
	go func() {
		<-tx.pool.allowCommit
		tx.pool.commitDone <- tx.Tx.Commit()
	}()
	return context.DeadlineExceeded
}
