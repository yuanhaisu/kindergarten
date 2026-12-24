package service

import (
	"context"
	"database/sql"
	"errors"
	"os"
	"strings"
	"sync"
	"testing"
	"time"

	mysqldrv "github.com/go-sql-driver/mysql"
	"github.com/pressly/goose/v3"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/driver/mysql"
	"gorm.io/gorm"

	"kindergarten-server/internal/domain"
	"kindergarten-server/internal/repository"
	"kindergarten-server/internal/testutil/testdb"
	migrations "kindergarten-server/migrations"
	"kindergarten-server/pkg/pagination"
)

// C5-T2（#279）：提交版本与 append-only 历史底座。
// 与 C5-T1 一样走真实 MySQL；事务、唯一键和权限过滤不能用内存桩替代。
func TestTaskCheckinC5T2InitialSubmissionCreatesRevision(t *testing.T) {
	f := setupC5T1(t)
	ctx := context.Background()
	task := f.createTeacherTask(t, 0, nil, -1, 3)

	out, err := f.svcP.CheckinTask(ctx, f.pc, task.ID, "第一次记录", 0)
	require.NoError(t, err)
	checkinID := out["id"].(uint64)

	var checkin domain.TaskCheckIn
	require.NoError(t, f.db.First(&checkin, checkinID).Error)
	assert.EqualValues(t, 1, checkin.Version)
	assert.Nil(t, checkin.WithdrawnAt)

	var revisions []domain.TaskCheckInRevision
	require.NoError(t, f.db.Where("check_in_id = ?", checkinID).Order("version ASC").Find(&revisions).Error)
	require.Len(t, revisions, 1)
	revision := revisions[0]
	assert.Equal(t, domain.TaskCheckInRevisionSubmitted, revision.EventType)
	assert.EqualValues(t, 1, revision.Version)
	assert.Equal(t, checkinID, revision.CheckInID)
	assert.Equal(t, task.ID, revision.TaskID)
	assert.Equal(t, testC5T1ChildA, revision.StudentID)
	assert.Equal(t, testC5T1KG, revision.KindergartenID)
	assert.Equal(t, testC5T1Parent, revision.ActorUserID)
	assert.Equal(t, "第一次记录", revision.Content)
	assert.Zero(t, revision.ResponseID)
	assert.Nil(t, revision.ResponseSnapshot)
	assert.Empty(t, revision.SupplementsSnapshot)
	assert.True(t, revision.EventAt.Equal(checkin.CreatedAt))
}

func TestTaskCheckinC5T2HistoryPagination(t *testing.T) {
	f := setupC5T1(t)
	ctx := context.Background()
	task := f.createTeacherTask(t, 0, nil, -1, 3)
	out, err := f.svcP.CheckinTask(ctx, f.pc, task.ID, "版本一", 0)
	require.NoError(t, err)
	checkinID := out["id"].(uint64)

	for _, revision := range []*domain.TaskCheckInRevision{
		{
			KindergartenID: testC5T1KG, TaskID: task.ID, CheckInID: checkinID, StudentID: testC5T1ChildA,
			Version: 2, Content: "版本二", EventType: domain.TaskCheckInRevisionModified,
			ActorUserID: testC5T1Parent, EventAt: time.Now(), SupplementsSnapshot: []domain.TaskResponseSnapshot{},
		},
		{
			KindergartenID: testC5T1KG, TaskID: task.ID, CheckInID: checkinID, StudentID: testC5T1ChildA,
			Version: 3, Content: "版本二", EventType: domain.TaskCheckInRevisionWithdrawn,
			ActorUserID: testC5T1Parent, EventAt: time.Now(), SupplementsSnapshot: []domain.TaskResponseSnapshot{},
		},
	} {
		inserted, err := repository.AppendTaskCheckInRevision(ctx, f.db, revision)
		require.NoError(t, err)
		require.True(t, inserted)
	}

	parentPage, err := f.svcP.ListCheckinRevisionHistory(ctx, f.pc, checkinID, pagination.Query{Page: 2, PageSize: 2})
	require.NoError(t, err)
	assert.EqualValues(t, 3, parentPage.Total)
	assert.Equal(t, 2, parentPage.Page)
	assert.Equal(t, 2, parentPage.PageSize)
	require.Len(t, parentPage.Items, 1)
	assert.EqualValues(t, 3, parentPage.Items[0].Version)
	assert.Equal(t, domain.TaskCheckInRevisionWithdrawn, parentPage.Items[0].EventType)
	assert.Equal(t, "我", parentPage.Items[0].ActorDisplayName)

	teacherPage, err := f.svcT.ListCheckinRevisionHistory(ctx, f.tc, task.ID, checkinID, pagination.Query{Page: 1, PageSize: 2})
	require.NoError(t, err)
	assert.EqualValues(t, 3, teacherPage.Total)
	require.Len(t, teacherPage.Items, 2)
	assert.EqualValues(t, 1, teacherPage.Items[0].Version)
	assert.EqualValues(t, 2, teacherPage.Items[1].Version)
	assert.Equal(t, "C5-T1家长", teacherPage.Items[0].ActorDisplayName)
}

func TestTaskCheckinC5T2HistoryPermissionFiltering(t *testing.T) {
	f := setupC5T1(t)
	ctx := context.Background()
	task := f.createTeacherTask(t, 0, nil, -1, 3)
	out, err := f.svcP.CheckinTask(ctx, f.pc, task.ID, "权限边界", 0)
	require.NoError(t, err)
	checkinID := out["id"].(uint64)

	otherChild := *f.pc
	studentB := *f.pc.CurrentStudent
	studentB.ID = testC5T1ChildB
	otherChild.CurrentStudent = &studentB
	_, err = f.svcP.ListCheckinRevisionHistory(ctx, &otherChild, checkinID, pagination.Query{})
	assert.ErrorIs(t, err, ErrParentForbidden, "另一个孩子不能读取该提交历史")

	otherClass := *f.pc
	studentOtherClass := *f.pc.CurrentStudent
	studentOtherClass.ClassID = testC5T1OtherClass
	otherClass.CurrentStudent = &studentOtherClass
	_, err = f.svcP.ListCheckinRevisionHistory(ctx, &otherClass, checkinID, pagination.Query{})
	assert.ErrorIs(t, err, ErrParentNotFound, "转班后原班级任务按现有可见性规则拒绝")

	otherKG := *f.pc
	otherKG.KindergartenID = testC5T1KG + 1
	_, err = f.svcP.ListCheckinRevisionHistory(ctx, &otherKG, checkinID, pagination.Query{})
	assert.ErrorIs(t, err, ErrParentNotFound, "跨园不能读取历史")

	wrongTeacherClass := &TeacherPortalContext{UserID: testC5T1Teacher, KindergartenID: testC5T1KG, ClassID: testC5T1OtherClass}
	_, err = f.svcT.ListCheckinRevisionHistory(ctx, wrongTeacherClass, task.ID, checkinID, pagination.Query{})
	assert.ErrorIs(t, err, ErrTeacherNotFound, "别班老师不能读取历史")

	otherTask := f.createTeacherTask(t, 0, nil, -1, 3)
	_, err = f.svcT.ListCheckinRevisionHistory(ctx, f.tc, otherTask.ID, checkinID, pagination.Query{})
	assert.ErrorIs(t, err, ErrTeacherNotFound, "提交不属于任务时不能借任务权限读取")
}

func TestTaskCheckinC5T2ResponseSnapshotIsolation(t *testing.T) {
	f := setupC5T1(t)
	ctx := context.Background()
	task := f.createTeacherTask(t, 0, nil, -1, 3)
	out, err := f.svcP.CheckinTask(ctx, f.pc, task.ID, "旧内容", 0)
	require.NoError(t, err)
	checkinID := out["id"].(uint64)

	oldMain := domain.TaskResponse{
		BaseModel:      domain.BaseModel{CreatedAt: time.Date(2026, 12, 3, 10, 0, 0, 100000000, shanghaiLoc())},
		KindergartenID: testC5T1KG, TaskID: task.ID, TeacherID: testC5T1Teacher,
		Ritual: domain.TaskRitualSticker, StickerKey: "star", Content: "旧主回应",
		ResponseType: domain.TaskResponseSingle,
	}
	require.NoError(t, f.db.Create(&oldMain).Error)
	oldSupplement := domain.TaskResponse{
		BaseModel:      domain.BaseModel{CreatedAt: oldMain.CreatedAt},
		KindergartenID: testC5T1KG, TaskID: task.ID, TeacherID: testC5T1Teacher,
		Ritual: domain.TaskRitualSticker, StickerKey: "flower", Content: "旧补充回应",
		ResponseType: domain.TaskResponseSingle,
	}
	require.NoError(t, f.db.Create(&oldSupplement).Error)
	require.NoError(t, f.db.Create(&domain.TaskResponseSupplement{
		KindergartenID: testC5T1KG, ResponseID: oldSupplement.ID, CheckInID: checkinID,
	}).Error)
	require.NoError(t, f.db.Model(&domain.TaskCheckIn{}).Where("id = ?", checkinID).Update("response_id", oldMain.ID).Error)

	var checkin domain.TaskCheckIn
	require.NoError(t, f.db.First(&checkin, checkinID).Error)
	responseSnapshot, supplementsSnapshot, err := captureTaskCheckInResponseSnapshot(ctx, f.db, &checkin)
	require.NoError(t, err)
	require.NotNil(t, responseSnapshot)
	assert.Equal(t, oldMain.ID, responseSnapshot.ID)
	assert.Equal(t, "旧主回应", responseSnapshot.Content)
	require.Len(t, supplementsSnapshot, 1)
	assert.Equal(t, oldSupplement.ID, supplementsSnapshot[0].ID)

	inserted, err := repository.AppendTaskCheckInRevision(ctx, f.db, &domain.TaskCheckInRevision{
		KindergartenID: testC5T1KG, TaskID: task.ID, CheckInID: checkinID, StudentID: testC5T1ChildA,
		Version: 2, Content: "旧内容", ResponseID: oldMain.ID,
		ResponseSnapshot: responseSnapshot, SupplementsSnapshot: supplementsSnapshot,
		EventType: domain.TaskCheckInRevisionModified, ActorUserID: testC5T1Parent, EventAt: time.Now(),
	})
	require.NoError(t, err)
	require.True(t, inserted)

	newMain := domain.TaskResponse{
		BaseModel:      domain.BaseModel{CreatedAt: oldMain.CreatedAt},
		KindergartenID: testC5T1KG, TaskID: task.ID, TeacherID: testC5T1Teacher,
		Ritual: domain.TaskRitualSticker, StickerKey: "heart", Content: "新主回应",
		ResponseType: domain.TaskResponseSingle,
	}
	require.NoError(t, f.db.Create(&newMain).Error)
	newSupplement := domain.TaskResponse{
		BaseModel:      domain.BaseModel{CreatedAt: oldMain.CreatedAt},
		KindergartenID: testC5T1KG, TaskID: task.ID, TeacherID: testC5T1Teacher,
		Ritual: domain.TaskRitualSticker, StickerKey: "star", Content: "新补充回应",
		ResponseType: domain.TaskResponseSingle,
	}
	require.NoError(t, f.db.Create(&newSupplement).Error)
	require.NoError(t, f.db.Create(&domain.TaskResponseSupplement{
		KindergartenID: testC5T1KG, ResponseID: newSupplement.ID, CheckInID: checkinID,
	}).Error)
	require.NoError(t, f.db.Model(&domain.TaskCheckIn{}).Where("id = ?", checkinID).Update("response_id", newMain.ID).Error)

	require.NoError(t, f.db.First(&checkin, checkinID).Error)
	_, currentSupplements, err := captureTaskCheckInResponseSnapshot(ctx, f.db, &checkin)
	require.NoError(t, err)
	require.Len(t, currentSupplements, 1, "同毫秒旧补充不得混入新主回应快照")
	assert.Equal(t, newSupplement.ID, currentSupplements[0].ID)

	page, err := f.svcP.ListCheckinRevisionHistory(ctx, f.pc, checkinID, pagination.Query{})
	require.NoError(t, err)
	require.Len(t, page.Items, 2)
	historical := page.Items[1]
	assert.Equal(t, oldMain.ID, historical.ResponseID)
	require.NotNil(t, historical.ResponseSnapshot)
	assert.Equal(t, "旧主回应", historical.ResponseSnapshot.Content)
	require.Len(t, historical.SupplementsSnapshot, 1)
	assert.Equal(t, "旧补充回应", historical.SupplementsSnapshot[0].Content, "历史不能混入当前版本新增的补充回应")
}

func TestTaskCheckinC5T2RevisionIsAppendOnly(t *testing.T) {
	f := setupC5T1(t)
	ctx := context.Background()
	task := f.createTeacherTask(t, 0, nil, -1, 3)
	out, err := f.svcP.CheckinTask(ctx, f.pc, task.ID, "不可覆盖", 0)
	require.NoError(t, err)
	checkinID := out["id"].(uint64)

	err = f.db.Model(&domain.TaskCheckInRevision{}).
		Where("check_in_id = ? AND version = ?", checkinID, 1).Update("content", "篡改历史").Error
	assert.Error(t, err, "数据库必须拒绝更新已追加的历史")

	var revision domain.TaskCheckInRevision
	require.NoError(t, f.db.Where("check_in_id = ? AND version = ?", checkinID, 1).First(&revision).Error)
	assert.Equal(t, "不可覆盖", revision.Content)
}

func TestTaskCheckinC5T2RevisionRejectsDeleteAndReplace(t *testing.T) {
	for _, tc := range []struct {
		name string
		run  func(*gorm.DB, uint64) error
	}{
		{
			name: "delete",
			run: func(db *gorm.DB, id uint64) error {
				return db.Exec("DELETE FROM task_checkin_revisions WHERE id = ?", id).Error
			},
		},
		{
			name: "replace",
			run: func(db *gorm.DB, id uint64) error {
				return db.Exec("REPLACE INTO task_checkin_revisions SELECT * FROM task_checkin_revisions WHERE id = ?", id).Error
			},
		},
	} {
		t.Run(tc.name, func(t *testing.T) {
			f := setupC5T1(t)
			ctx := context.Background()
			task := f.createTeacherTask(t, 0, nil, -1, 3)
			out, err := f.svcP.CheckinTask(ctx, f.pc, task.ID, "不可删除", 0)
			require.NoError(t, err)
			checkinID := out["id"].(uint64)

			var revision domain.TaskCheckInRevision
			require.NoError(t, f.db.Where("check_in_id = ? AND version = 1", checkinID).First(&revision).Error)
			err = tc.run(f.db, revision.ID)
			assert.ErrorContains(t, err, "task_checkin_revisions is append-only")

			var retained domain.TaskCheckInRevision
			require.NoError(t, f.db.First(&retained, revision.ID).Error)
			assert.Equal(t, "不可删除", retained.Content, "历史行必须仍然存在")
		})
	}
}

func TestTaskCheckinC5T2ParentHardDeleteRejectsHistoryLoss(t *testing.T) {
	for _, tc := range []struct {
		name string
		run  func(*gorm.DB, uint64, uint64) error
	}{
		{
			name: "checkin",
			run: func(db *gorm.DB, _, checkinID uint64) error {
				return db.Exec("DELETE FROM task_check_ins WHERE id = ?", checkinID).Error
			},
		},
		{
			name: "task",
			run: func(db *gorm.DB, taskID, _ uint64) error {
				return db.Exec("DELETE FROM parent_tasks WHERE id = ?", taskID).Error
			},
		},
	} {
		t.Run(tc.name, func(t *testing.T) {
			f := setupC5T1(t)
			ctx := context.Background()
			task := f.createTeacherTask(t, 0, nil, -1, 3)
			out, err := f.svcP.CheckinTask(ctx, f.pc, task.ID, "历史不能随父行硬删消失", 0)
			require.NoError(t, err)
			checkinID := out["id"].(uint64)

			err = tc.run(f.db, task.ID, checkinID)
			require.Error(t, err, "直接硬删父行必须被外键拒绝")
			var mysqlErr *mysqldrv.MySQLError
			require.ErrorAs(t, err, &mysqlErr)
			assert.EqualValues(t, 1451, mysqlErr.Number, "失败必须来自 RESTRICT 外键而不是业务软删")

			var taskCount, checkinCount, revisionCount int64
			require.NoError(t, f.db.Unscoped().Model(&domain.ParentTask{}).Where("id = ?", task.ID).Count(&taskCount).Error)
			require.NoError(t, f.db.Unscoped().Model(&domain.TaskCheckIn{}).Where("id = ?", checkinID).Count(&checkinCount).Error)
			require.NoError(t, f.db.Unscoped().Model(&domain.TaskCheckInRevision{}).Where("check_in_id = ?", checkinID).Count(&revisionCount).Error)
			assert.EqualValues(t, 1, taskCount)
			assert.EqualValues(t, 1, checkinCount)
			assert.EqualValues(t, 1, revisionCount, "拒绝硬删后历史必须仍然存在")
		})
	}
}

func TestTaskCheckinC5T2SoftDeleteKeepsRevision(t *testing.T) {
	f := setupC5T1(t)
	ctx := context.Background()
	task := f.createTeacherTask(t, 0, nil, -1, 3)
	out, err := f.svcP.CheckinTask(ctx, f.pc, task.ID, "软删不抹历史", 0)
	require.NoError(t, err)
	checkinID := out["id"].(uint64)

	var checkin domain.TaskCheckIn
	require.NoError(t, f.db.First(&checkin, checkinID).Error)
	require.NoError(t, f.db.Delete(&checkin).Error)

	var retained domain.TaskCheckIn
	require.NoError(t, f.db.Unscoped().First(&retained, checkinID).Error)
	assert.True(t, retained.DeletedAt.Valid)
	var revisionCount int64
	require.NoError(t, f.db.Unscoped().Model(&domain.TaskCheckInRevision{}).Where("check_in_id = ?", checkinID).Count(&revisionCount).Error)
	assert.EqualValues(t, 1, revisionCount, "正常软删提交不得级联删除历史")
}

func TestTaskCheckinC5T2RevisionRejectsInvalidEventSnapshot(t *testing.T) {
	f := setupC5T1(t)
	ctx := context.Background()
	task := f.createTeacherTask(t, 0, nil, -1, 3)
	out, err := f.svcP.CheckinTask(ctx, f.pc, task.ID, "事件校验", 0)
	require.NoError(t, err)
	checkinID := out["id"].(uint64)

	inserted, err := repository.AppendTaskCheckInRevision(ctx, f.db, &domain.TaskCheckInRevision{
		KindergartenID: testC5T1KG, TaskID: task.ID, CheckInID: checkinID, StudentID: testC5T1ChildA,
		Version: 2, Content: "非法 submitted", ResponseID: 99,
		EventType: domain.TaskCheckInRevisionSubmitted, ActorUserID: testC5T1Parent, EventAt: time.Now(),
	})
	assert.Error(t, err, "submitted 不得携带被移出的旧主回应")
	assert.False(t, inserted)

	for _, tc := range []struct {
		name      string
		eventType string
		snapshot  *domain.TaskResponseSnapshot
	}{
		{name: "modified missing response snapshot", eventType: domain.TaskCheckInRevisionModified},
		{name: "modified missing supplements snapshot", eventType: domain.TaskCheckInRevisionModified, snapshot: &domain.TaskResponseSnapshot{ID: 99}},
		{name: "withdrawn missing response snapshot", eventType: domain.TaskCheckInRevisionWithdrawn},
		{name: "withdrawn missing supplements snapshot", eventType: domain.TaskCheckInRevisionWithdrawn, snapshot: &domain.TaskResponseSnapshot{ID: 99}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			inserted, err := repository.AppendTaskCheckInRevision(ctx, f.db, &domain.TaskCheckInRevision{
				KindergartenID: testC5T1KG, TaskID: task.ID, CheckInID: checkinID, StudentID: testC5T1ChildA,
				Version: 2, Content: "非法快照", ResponseID: 99, ResponseSnapshot: tc.snapshot,
				EventType: tc.eventType, ActorUserID: testC5T1Parent, EventAt: time.Now(),
			})
			assert.Error(t, err, "modified/withdrawn 移出主回应时必须同时保留主回应与补充回应快照")
			assert.False(t, inserted)
		})
	}

	inserted, err = repository.AppendTaskCheckInRevision(ctx, f.db, &domain.TaskCheckInRevision{
		KindergartenID: testC5T1KG, TaskID: task.ID, CheckInID: checkinID, StudentID: testC5T1ChildA,
		Version: 2, Content: "非法事件", EventType: "unknown", ActorUserID: testC5T1Parent, EventAt: time.Now(),
	})
	assert.Error(t, err, "未知事件类型必须拒绝")
	assert.False(t, inserted)

	var count int64
	require.NoError(t, f.db.Model(&domain.TaskCheckInRevision{}).Where("check_in_id = ?", checkinID).Count(&count).Error)
	assert.EqualValues(t, 1, count)
}

func TestTaskCheckinC5T2RevisionTransactionRollback(t *testing.T) {
	f := setupC5T1(t)
	ctx := context.Background()
	task := f.createTeacherTask(t, 0, nil, -1, 3)
	out, err := f.svcP.CheckinTask(ctx, f.pc, task.ID, "事务前内容", 0)
	require.NoError(t, err)
	checkinID := out["id"].(uint64)

	rollback := errors.New("force rollback")
	err = f.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		if err := tx.Model(&domain.TaskCheckIn{}).Where("id = ?", checkinID).
			Updates(map[string]any{"version": 2, "content": "事务内内容"}).Error; err != nil {
			return err
		}
		inserted, err := repository.AppendTaskCheckInRevision(ctx, tx, &domain.TaskCheckInRevision{
			KindergartenID: testC5T1KG, TaskID: task.ID, CheckInID: checkinID, StudentID: testC5T1ChildA,
			Version: 2, Content: "事务内内容", EventType: domain.TaskCheckInRevisionModified,
			ActorUserID: testC5T1Parent, EventAt: time.Now(), SupplementsSnapshot: []domain.TaskResponseSnapshot{},
		})
		if err != nil {
			return err
		}
		if !inserted {
			return errors.New("revision not inserted")
		}
		return rollback
	})
	assert.ErrorIs(t, err, rollback)

	var checkin domain.TaskCheckIn
	require.NoError(t, f.db.First(&checkin, checkinID).Error)
	assert.EqualValues(t, 1, checkin.Version)
	assert.Equal(t, "事务前内容", checkin.Content)
	var count int64
	require.NoError(t, f.db.Model(&domain.TaskCheckInRevision{}).Where("check_in_id = ?", checkinID).Count(&count).Error)
	assert.EqualValues(t, 1, count, "当前提交回滚时历史必须一起回滚")
}

func TestTaskCheckinC5T2RevisionUniqueUnderConcurrency(t *testing.T) {
	f := setupC5T1(t)
	ctx := context.Background()
	task := f.createTeacherTask(t, 0, nil, -1, 3)
	out, err := f.svcP.CheckinTask(ctx, f.pc, task.ID, "并发版本", 0)
	require.NoError(t, err)
	checkinID := out["id"].(uint64)

	var wg sync.WaitGroup
	errs := make(chan error, 2)
	for _, content := range []string{"并发甲", "并发乙"} {
		wg.Add(1)
		go func(content string) {
			defer wg.Done()
			_, err := repository.AppendTaskCheckInRevision(ctx, f.db, &domain.TaskCheckInRevision{
				KindergartenID: testC5T1KG, TaskID: task.ID, CheckInID: checkinID, StudentID: testC5T1ChildA,
				Version: 2, Content: content, EventType: domain.TaskCheckInRevisionModified,
				ActorUserID: testC5T1Parent, EventAt: time.Now(), SupplementsSnapshot: []domain.TaskResponseSnapshot{},
			})
			errs <- err
		}(content)
	}
	wg.Wait()
	close(errs)
	for err := range errs {
		require.NoError(t, err, "唯一键冲突应被幂等忽略，而不是 500")
	}

	var count int64
	require.NoError(t, f.db.Model(&domain.TaskCheckInRevision{}).
		Where("check_in_id = ? AND version = ?", checkinID, 2).Count(&count).Error)
	assert.EqualValues(t, 1, count, "并发重复事件只能留下一条历史")
}

func taskCheckinRevisionBackfillSQL(t *testing.T) string {
	t.Helper()
	raw, err := migrations.FS.ReadFile("00017_task_checkin_revisions.sql")
	require.NoError(t, err)
	migrationSQL := string(raw)
	const insertMarker = "INSERT INTO task_checkin_revisions ("
	start := strings.Index(migrationSQL, insertMarker)
	require.NotEqual(t, -1, start, "00017 必须包含提交历史回填 INSERT")
	end := strings.Index(migrationSQL[start:], ";")
	require.NotEqual(t, -1, end, "提交历史回填 INSERT 必须以分号结束")
	return migrationSQL[start : start+end+1]
}

func TestTaskCheckinC5T2MigrationBackfillAndDown(t *testing.T) {
	info := testdb.OpenInfo(t)
	if !info.FromEnv {
		t.Skip("迁移隔离库测试需要显式 KDG_TEST_MYSQL_DSN；CI 必须提供")
	}
	dsn := os.Getenv("KDG_TEST_MYSQL_DSN")
	cfg, err := mysqldrv.ParseDSN(dsn)
	require.NoError(t, err)
	database := info.Database + "_c5t2_migration"
	if !strings.Contains(database, "_test_") || strings.ContainsAny(database, "`;") {
		t.Fatalf("派生迁移库名不安全: %q", database)
	}

	adminCfg := *cfg
	adminCfg.DBName = ""
	adminDB, err := sql.Open("mysql", adminCfg.FormatDSN())
	require.NoError(t, err)
	require.NoError(t, adminDB.Ping())
	_, err = adminDB.Exec("DROP DATABASE IF EXISTS `" + database + "`")
	require.NoError(t, err)
	_, err = adminDB.Exec("CREATE DATABASE `" + database + "` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci")
	require.NoError(t, err)

	migrationCfg := *cfg
	migrationCfg.DBName = database
	sqlDB, err := sql.Open("mysql", migrationCfg.FormatDSN())
	require.NoError(t, err)
	t.Cleanup(func() {
		_ = sqlDB.Close()
		_, _ = adminDB.Exec("DROP DATABASE IF EXISTS `" + database + "`")
		_ = adminDB.Close()
	})

	ctx := context.Background()
	goose.SetLogger(goose.NopLogger())
	goose.SetBaseFS(migrations.FS)
	require.NoError(t, goose.SetDialect("mysql"))
	// 回滚只覆盖可逆版本，24 的监护人审计禁止回退。
	require.NoError(t, goose.UpToContext(ctx, sqlDB, ".", 23))

	db, err := gorm.Open(mysql.Open(migrationCfg.FormatDSN()), &gorm.Config{})
	require.NoError(t, err)
	closeServiceTestDB(t, db)
	now := time.Now().In(shanghaiLoc())
	today := time.Date(now.Year(), now.Month(), now.Day(), 0, 0, 0, 0, shanghaiLoc())
	require.NoError(t, db.Create(&domain.Kindergarten{BaseModel: domain.BaseModel{ID: 996401}, Name: "C5-T2 迁移园"}).Error)
	require.NoError(t, db.Create(&domain.User{BaseModel: domain.BaseModel{ID: 996402}, Nickname: "迁移家长", Phone: "13900009641", PasswordHash: "x"}).Error)
	require.NoError(t, db.Create(&domain.User{BaseModel: domain.BaseModel{ID: 996403}, Nickname: "迁移老师", Phone: "13900009642", PasswordHash: "x"}).Error)
	require.NoError(t, db.Create(&domain.Class{BaseModel: domain.BaseModel{ID: 996404}, KindergartenID: 996401, Name: "迁移班", Grade: "小班", Status: 1}).Error)
	require.NoError(t, db.Create(&domain.Student{
		SoftDeleteModel: domain.SoftDeleteModel{BaseModel: domain.BaseModel{ID: 996405}},
		KindergartenID:  996401, ClassID: 996404, Name: "迁移孩子", Status: 1,
		Birthday: today.AddDate(-4, 0, 0), EnrollDate: today.AddDate(-1, 0, 0),
	}).Error)
	task := domain.ParentTask{
		KindergartenID: 996401, ClassID: 996404, CreatorID: 996403, Title: "迁移任务",
		Frequency: domain.TaskFrequencyDaily, StartDate: today, EndDate: today, Status: 1,
		RecognitionRitual: domain.TaskRitualSticker, StarScope: domain.TaskStarScopeTask,
	}
	require.NoError(t, db.Create(&task).Error)
	active := domain.TaskCheckIn{TaskID: task.ID, StudentID: 996405, UserID: 996402, Date: today, Content: "存量提交", Version: 1}
	require.NoError(t, db.Create(&active).Error)
	deleted := domain.TaskCheckIn{TaskID: task.ID, StudentID: 996405, UserID: 996402, Date: today.AddDate(0, 0, -1), Content: "已删除提交", Version: 1}
	require.NoError(t, db.Create(&deleted).Error)
	require.NoError(t, db.Delete(&deleted).Error)
	sameAt := time.Date(2026, 12, 3, 10, 0, 0, 100000000, shanghaiLoc())
	staleSupplement := domain.TaskResponse{
		BaseModel:      domain.BaseModel{CreatedAt: sameAt},
		KindergartenID: 996401, TaskID: task.ID, TeacherID: 996403, Ritual: domain.TaskRitualSticker,
		StickerKey: "flower", Content: "同毫秒旧补充回应", ResponseType: domain.TaskResponseSingle,
	}
	require.NoError(t, db.Create(&staleSupplement).Error)
	require.NoError(t, db.Create(&domain.TaskResponseSupplement{KindergartenID: 996401, ResponseID: staleSupplement.ID, CheckInID: active.ID}).Error)
	response := domain.TaskResponse{
		BaseModel:      domain.BaseModel{CreatedAt: sameAt},
		KindergartenID: 996401, TaskID: task.ID, TeacherID: 996403, Ritual: domain.TaskRitualSticker,
		StickerKey: "star", Content: "存量主回应", ResponseType: domain.TaskResponseSingle,
	}
	require.NoError(t, db.Create(&response).Error)
	supplement := domain.TaskResponse{
		BaseModel:      domain.BaseModel{CreatedAt: sameAt},
		KindergartenID: 996401, TaskID: task.ID, TeacherID: 996403, Ritual: domain.TaskRitualSticker,
		StickerKey: "flower", Content: "存量补充回应", ResponseType: domain.TaskResponseSingle,
	}
	require.NoError(t, db.Create(&supplement).Error)
	require.NoError(t, db.Create(&domain.TaskResponseSupplement{KindergartenID: 996401, ResponseID: supplement.ID, CheckInID: active.ID}).Error)
	require.NoError(t, db.Model(&domain.TaskCheckIn{}).Where("id = ?", active.ID).Update("response_id", response.ID).Error)

	require.NoError(t, goose.DownToContext(ctx, sqlDB, ".", 16))
	assert.False(t, db.Migrator().HasTable("task_checkin_revisions"))
	assert.False(t, db.Migrator().HasColumn(&domain.TaskCheckIn{}, "version"))
	assert.False(t, db.Migrator().HasColumn(&domain.TaskCheckIn{}, "withdrawn_at"))

	require.NoError(t, goose.UpToContext(ctx, sqlDB, ".", 23))
	var backfilled domain.TaskCheckIn
	require.NoError(t, db.First(&backfilled, active.ID).Error)
	assert.EqualValues(t, 1, backfilled.Version)
	assert.Nil(t, backfilled.WithdrawnAt)
	assert.Equal(t, response.ID, backfilled.ResponseID)

	var revisions []domain.TaskCheckInRevision
	require.NoError(t, db.Where("check_in_id = ?", active.ID).Find(&revisions).Error)
	require.Len(t, revisions, 1)
	revision := revisions[0]
	assert.Equal(t, domain.TaskCheckInRevisionSubmitted, revision.EventType)
	assert.EqualValues(t, 1, revision.Version)
	assert.EqualValues(t, 996402, revision.ActorUserID)
	assert.Equal(t, response.ID, revision.ResponseID)
	assert.True(t, revision.EventAt.Equal(active.CreatedAt))
	require.NotNil(t, revision.ResponseSnapshot)
	assert.Equal(t, "存量主回应", revision.ResponseSnapshot.Content)
	require.Len(t, revision.SupplementsSnapshot, 1)
	assert.Equal(t, "存量补充回应", revision.SupplementsSnapshot[0].Content)

	var deletedCheckin domain.TaskCheckIn
	require.NoError(t, db.Unscoped().First(&deletedCheckin, deleted.ID).Error)
	assert.True(t, deletedCheckin.DeletedAt.Valid)
	var deletedRevisions int64
	require.NoError(t, db.Model(&domain.TaskCheckInRevision{}).Where("check_in_id = ?", deleted.ID).Count(&deletedRevisions).Error)
	assert.Zero(t, deletedRevisions, "软删提交保持删除且不生成历史")

	// goose.Up 在版本已应用时是 no-op；直接重放嵌入迁移中的真实 INSERT，
	// 才能证明回填语句本身幂等，而不是只证明 goose 的版本记录有效。
	replay := domain.TaskCheckIn{
		TaskID: task.ID, StudentID: 996405, UserID: 996402, Date: today.AddDate(0, 0, -2),
		Content: "重放存量提交", Version: 1,
	}
	require.NoError(t, db.Create(&replay).Error)
	backfillSQL := taskCheckinRevisionBackfillSQL(t)
	first := db.Exec(backfillSQL)
	require.NoError(t, first.Error, "首次执行实际回填 INSERT 必须成功")
	assert.EqualValues(t, 1, first.RowsAffected, "首次执行必须回填尚无历史的新提交")

	second := db.Exec(backfillSQL)
	require.NoError(t, second.Error, "重复执行实际回填 INSERT 必须幂等")
	assert.Zero(t, second.RowsAffected, "重复执行不得再次写入历史")

	var count int64
	require.NoError(t, db.Model(&domain.TaskCheckInRevision{}).
		Where("check_in_id = ? AND version = ?", replay.ID, 1).Count(&count).Error)
	assert.EqualValues(t, 1, count, "实际回填 INSERT 连续执行两次不得写双历史")

	duplicate := revision
	duplicate.ID = 0
	duplicate.CreatedAt = time.Time{}
	duplicate.UpdatedAt = time.Time{}
	assert.Error(t, db.Create(&duplicate).Error, "唯一键必须拒绝重复版本")

	require.NoError(t, goose.DownToContext(ctx, sqlDB, ".", 16))
	assert.False(t, db.Migrator().HasTable("task_checkin_revisions"))
	assert.False(t, db.Migrator().HasColumn(&domain.TaskCheckIn{}, "version"))
	assert.False(t, db.Migrator().HasColumn(&domain.TaskCheckIn{}, "withdrawn_at"))
	require.NoError(t, goose.UpToContext(ctx, sqlDB, ".", 24))
	assert.True(t, db.Migrator().HasTable("task_checkin_revisions"))
	require.ErrorContains(t, goose.DownToContext(ctx, sqlDB, ".", 23), "Class share audit and visibility require forward migration")
	assert.True(t, db.Migrator().HasTable("class_share_decisions"))

	// 每个不可逆边界分别验证，后续版本不得遮蔽前一版本的保护。
	require.NoError(t, db.Exec("INSERT INTO growth_media_students (media_id, student_id, is_auto, status) VALUES (987655431, 987655430, 0, 1)").Error)
	require.NoError(t, goose.UpToContext(ctx, sqlDB, ".", 25))
	require.ErrorContains(t, goose.DownToContext(ctx, sqlDB, ".", 24), "Growth photo confirmation provenance requires forward migration")
	var manual int
	require.NoError(t, db.Raw("SELECT manual_confirmed FROM growth_media_students WHERE media_id = 987655431").Row().Scan(&manual))
	require.Zero(t, manual)
	require.NoError(t, goose.UpContext(ctx, sqlDB, "."))
}

func TestTaskCheckinC5T2TaskDeleteCascadesRevisions(t *testing.T) {
	f := setupC5T1(t)
	ctx := context.Background()
	task := f.createTeacherTask(t, 0, nil, -1, 3)
	out, err := f.svcP.CheckinTask(ctx, f.pc, task.ID, "随任务删除", 0)
	require.NoError(t, err)
	checkinID := out["id"].(uint64)

	require.NoError(t, f.svcT.DeleteTask(ctx, f.tc, task.ID))
	var count int64
	require.NoError(t, f.db.Unscoped().Model(&domain.TaskCheckInRevision{}).
		Where("check_in_id = ?", checkinID).Count(&count).Error)
	assert.Zero(t, count, "任务删除时历史必须随提交级联删除")
	var checkin domain.TaskCheckIn
	require.NoError(t, f.db.Unscoped().First(&checkin, checkinID).Error)
	assert.True(t, checkin.DeletedAt.Valid)
}
