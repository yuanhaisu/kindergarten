package service

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"strings"
	"testing"
	"time"

	"github.com/stretchr/testify/require"
	"gorm.io/gorm"
	"gorm.io/gorm/logger"

	"kindergarten-server/internal/domain"
	"kindergarten-server/internal/repository"
)

func addActivityGuardianFamilies(t *testing.T, f *c2Fixture) []uint64 {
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
	for i := range 4 {
		parent := domain.User{Nickname: "活动测试家长", Phone: fmt.Sprintf("139009937%02d", i), PasswordHash: "x"}
		require.NoError(t, f.db.Create(&parent).Error)
		users = append(users, parent.ID)
		for _, classID := range []uint64{testC2Class, testC2ClassB} {
			student := domain.Student{KindergartenID: testC2KG, ClassID: classID, Name: "活动测试幼儿", Status: 1,
				Birthday: f.today.AddDate(-4, 0, 0), EnrollDate: f.today.AddDate(-1, 0, 0)}
			require.NoError(t, f.db.Create(&student).Error)
			students = append(students, student.ID)
			require.NoError(t, f.db.Create(&domain.StudentParent{UserID: parent.ID, StudentID: student.ID,
				Relation: domain.RelationMother, IsPrimary: true}).Error)
		}
	}
	return users
}

func TestMessageWriterActivityPublishKeepsRecipientOrderAndScope(t *testing.T) {
	for _, channel := range []string{domain.AppChannelShared, domain.AppChannelDedicated} {
		t.Run(channel, func(t *testing.T) {
			f := setupC2(t)
			users := addActivityGuardianFamilies(t, f)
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
	addActivityGuardianFamilies(t, f)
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
			task, recipients := activityUnpublishedTask(t, f)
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
	addActivityGuardianFamilies(t, f)
	task, recipients := activityUnpublishedTask(t, f)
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
	addActivityGuardianFamilies(t, f)
	task, recipients := activityUnpublishedTask(t, f)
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

func activityUnpublishedTask(t *testing.T, f *c2Fixture) (*domain.ParentTask, []messageRecipient) {
	t.Helper()
	task := &domain.ParentTask{
		KindergartenID: testC2KG, ClassID: testC2Class, CreatorID: testC2Admin,
		Title: "活动测试", LearningLink: "活动测试", Requirements: "[]", Frequency: domain.TaskFrequencyDaily,
		StartDate: f.today, EndDate: f.today, Status: 1,
	}
	require.NoError(t, f.db.Create(task).Error)
	recipients, err := taskNotifyTargets(f.ctx, f.db, task)
	require.NoError(t, err)
	require.Len(t, recipients, 5)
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
	finish := tx.Tx.Rollback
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
	addActivityGuardianFamilies(t, f)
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
			task, recipients := activityUnpublishedTask(t, f)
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
