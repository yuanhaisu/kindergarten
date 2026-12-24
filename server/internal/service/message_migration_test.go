package service

import (
	"context"
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"fmt"
	"os"
	"strconv"
	"strings"
	"testing"
	"time"

	mysqldrv "github.com/go-sql-driver/mysql"
	"github.com/pressly/goose/v3"
	"github.com/stretchr/testify/require"
	"gorm.io/driver/mysql"
	"gorm.io/gorm"

	"kindergarten-server/internal/domain"
	"kindergarten-server/internal/testutil/testdb"
	migrations "kindergarten-server/migrations"
)

// TC-NEW-MSG-0007：在独立干净库验证 00020 的 Up/Down/Up、权威回填与 unknown 保留。
// 本测试从干净库全量 Up（00019 与 00020 同时在场时按版本顺序执行），不覆盖
// 「00020 先于 #319 的 00019 落地」的跨版本发布顺序；该约束见 migrations/README.md。
func TestMessageContextMigrationBackfillAndDown(t *testing.T) {
	info := testdb.OpenInfo(t)
	if !info.FromEnv {
		t.Skip("迁移隔离库测试需要显式 KDG_TEST_MYSQL_DSN；CI 必须提供")
	}
	cfg, err := mysqldrv.ParseDSN(os.Getenv("KDG_TEST_MYSQL_DSN"))
	require.NoError(t, err)
	database := info.Database
	processTag := fmt.Sprintf("%d:%d", os.Getpid(), time.Now().UnixNano())
	sum := sha256.Sum256([]byte(processTag))
	suffix := "_msg" + hex.EncodeToString(sum[:4])
	if len(database)+len(suffix) > 64 {
		database = database[:64-len(suffix)]
	}
	database += suffix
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
	// 24 保留监护人审计，禁止降级。先在可逆版本验证回滚，最后再升级到最新版本。
	require.NoError(t, goose.UpToContext(ctx, sqlDB, ".", 23))
	require.NoError(t, goose.DownToContext(ctx, sqlDB, ".", 19))

	db, err := gorm.Open(mysql.Open(migrationCfg.FormatDSN()), &gorm.Config{})
	require.NoError(t, err)
	closeServiceTestDB(t, db)
	require.False(t, db.Migrator().HasColumn(&domain.Message{}, "context"))

	const (
		kg         uint64 = 997600
		classID    uint64 = 997601
		parent     uint64 = 997602
		teacher    uint64 = 997603
		childA     uint64 = 997604
		childB     uint64 = 997605
		otherClass uint64 = 997606
		childC     uint64 = 997607
	)
	now := time.Now().In(shanghaiLoc())
	today := time.Date(now.Year(), now.Month(), now.Day(), 0, 0, 0, 0, shanghaiLoc())
	require.NoError(t, db.Create(&domain.Kindergarten{BaseModel: domain.BaseModel{ID: kg}, Name: "消息迁移园"}).Error)
	require.NoError(t, db.Create(&domain.Class{BaseModel: domain.BaseModel{ID: classID}, KindergartenID: kg, Name: "迁移班", Grade: "小班", Status: 1}).Error)
	require.NoError(t, db.Create(&domain.Class{BaseModel: domain.BaseModel{ID: otherClass}, KindergartenID: kg, Name: "同园别班", Grade: "小班", Status: 1}).Error)
	for _, user := range []domain.User{
		{BaseModel: domain.BaseModel{ID: parent}, Nickname: "迁移家长", Phone: "13800099760"},
		{BaseModel: domain.BaseModel{ID: teacher}, Nickname: "迁移老师", Phone: "13800099761"},
	} {
		require.NoError(t, db.Create(&user).Error)
	}
	for _, student := range []domain.Student{
		{SoftDeleteModel: domain.SoftDeleteModel{BaseModel: domain.BaseModel{ID: childA}}, KindergartenID: kg, ClassID: classID, Name: "迁移甲", Status: 1, Birthday: today.AddDate(-4, 0, 0), EnrollDate: today.AddDate(-1, 0, 0)},
		{SoftDeleteModel: domain.SoftDeleteModel{BaseModel: domain.BaseModel{ID: childB}}, KindergartenID: kg, ClassID: classID, Name: "迁移乙", Status: 1, Birthday: today.AddDate(-4, 0, 0), EnrollDate: today.AddDate(-1, 0, 0)},
		{SoftDeleteModel: domain.SoftDeleteModel{BaseModel: domain.BaseModel{ID: childC}}, KindergartenID: kg, ClassID: otherClass, Name: "同园别班孩子", Status: 1, Birthday: today.AddDate(-4, 0, 0), EnrollDate: today.AddDate(-1, 0, 0)},
	} {
		require.NoError(t, db.Create(&student).Error)
		require.NoError(t, db.Create(&domain.StudentParent{StudentID: student.ID, UserID: parent, Relation: domain.RelationFather}).Error)
	}

	pickup := domain.PickupRecord{
		KindergartenID: kg, ClassID: classID, StudentID: childA, Date: today,
		Type: domain.PickupTypeDropOff, Method: domain.PickupMethodManual, OperatorID: teacher, RecordedAt: now,
	}
	require.NoError(t, db.Create(&pickup).Error)
	check := domain.MorningHealthCheck{
		KindergartenID: kg, ClassID: classID, StudentID: childA, PickupRecordID: pickup.ID,
		Date: today.Format("2006-01-02"), CheckStatus: domain.HealthCheckCompleted,
	}
	require.NoError(t, db.Create(&check).Error)
	task := domain.ParentTask{
		KindergartenID: kg, ClassID: classID, CreatorID: teacher, Title: "迁移任务",
		Frequency: domain.TaskFrequencyDaily, StartDate: today, EndDate: today, Status: 1,
		RecognitionRitual: domain.TaskRitualSticker, StarScope: domain.TaskStarScopeTask,
	}
	require.NoError(t, db.Create(&task).Error)
	individualTask := domain.ParentTask{
		KindergartenID: kg, ClassID: classID, TargetStudentID: childA, CreatorID: teacher, Title: "迁移个体任务",
		Frequency: domain.TaskFrequencyDaily, StartDate: today, EndDate: today, Status: 1,
		RecognitionRitual: domain.TaskRitualSticker, StarScope: domain.TaskStarScopeTask,
	}
	require.NoError(t, db.Create(&individualTask).Error)
	response := domain.TaskResponse{
		KindergartenID: kg, TaskID: task.ID, TeacherID: teacher, Ritual: domain.TaskRitualSticker,
		StickerKey: "star", Content: "迁移回应", ResponseType: domain.TaskResponseSingle,
	}
	require.NoError(t, db.Create(&response).Error)
	checkin := domain.TaskCheckIn{TaskID: task.ID, StudentID: childA, UserID: parent, Date: today, Content: "迁移提交", ResponseID: response.ID}
	require.NoError(t, db.Create(&checkin).Error)

	// 修改/撤回会把当前提交的 response_id 清空；历史回应只能从追加式 revision 恢复。
	modifiedResponse := domain.TaskResponse{
		KindergartenID: kg, TaskID: task.ID, TeacherID: teacher, Ritual: domain.TaskRitualSticker,
		StickerKey: "star", Content: "已修改提交的旧回应", ResponseType: domain.TaskResponseSingle,
	}
	require.NoError(t, db.Create(&modifiedResponse).Error)
	modifiedCheckin := domain.TaskCheckIn{
		TaskID: task.ID, StudentID: childB, UserID: parent, Date: today,
		Content: "修改前提交", ResponseID: modifiedResponse.ID, Version: 2,
	}
	require.NoError(t, db.Create(&modifiedCheckin).Error)
	require.NoError(t, db.Create(&domain.TaskCheckInRevision{
		KindergartenID: kg, TaskID: task.ID, CheckInID: modifiedCheckin.ID, StudentID: childB,
		Version: 2, Content: "修改后提交", ResponseID: modifiedResponse.ID,
		EventType: domain.TaskCheckInRevisionModified, ActorUserID: parent, EventAt: now,
	}).Error)
	require.NoError(t, db.Model(&domain.TaskCheckIn{}).Where("id = ?", modifiedCheckin.ID).UpdateColumn("response_id", 0).Error)

	withdrawnResponse := domain.TaskResponse{
		KindergartenID: kg, TaskID: task.ID, TeacherID: teacher, Ritual: domain.TaskRitualSticker,
		StickerKey: "star", Content: "已撤回提交的旧回应", ResponseType: domain.TaskResponseSingle,
	}
	require.NoError(t, db.Create(&withdrawnResponse).Error)
	withdrawnCheckin := domain.TaskCheckIn{
		TaskID: task.ID, StudentID: childA, UserID: parent, Date: today.AddDate(0, 0, -1),
		Content: "撤回前提交", ResponseID: withdrawnResponse.ID, Version: 2,
	}
	require.NoError(t, db.Create(&withdrawnCheckin).Error)
	require.NoError(t, db.Create(&domain.TaskCheckInRevision{
		KindergartenID: kg, TaskID: task.ID, CheckInID: withdrawnCheckin.ID, StudentID: childA,
		Version: 2, Content: "撤回前提交", ResponseID: withdrawnResponse.ID,
		EventType: domain.TaskCheckInRevisionWithdrawn, ActorUserID: parent, EventAt: now,
	}).Error)
	require.NoError(t, db.Model(&domain.TaskCheckIn{}).Where("id = ?", withdrawnCheckin.ID).UpdateColumn("response_id", 0).Error)

	album := domain.Album{
		KindergartenID: kg, ClassID: classID, CreatorID: teacher, Title: "迁移相册",
		Category: domain.AlbumCategoryDaily, AlbumDate: today, Status: domain.AlbumStatusPublished,
	}
	require.NoError(t, db.Create(&album).Error)
	require.NoError(t, db.Create(&domain.AlbumStudent{KindergartenID: kg, AlbumID: album.ID, StudentID: childA}).Error)

	insertMessage := func(msgType, title, path string, referenceID uint64, deleted bool) {
		t.Helper()
		var deletedAt any
		if deleted {
			deletedAt = now
		}
		require.NoError(t, db.Exec(
			"INSERT INTO messages (created_at, updated_at, deleted_at, user_id, type, title, content, reference_id, action_path, is_read) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
			now, now, deletedAt, parent, msgType, title, title+"正文", referenceID, path, false,
		).Error)
	}
	insertMessage("pickup", "孩子已被接走", "", pickup.ID, false)
	insertMessage("pickup", "孩子尚未被接走", "", childA, false)
	insertMessage("system", "晨检提醒：迁移甲", "", check.ID, false)
	insertMessage("task", "新亲子任务：迁移任务", "/pages/tasks/detail?id="+strconv.FormatUint(task.ID, 10)+"&student_id="+strconv.FormatUint(childA, 10), task.ID, false)
	insertMessage("task", "新亲子任务：迁移任务（同园别班深链）", "/pages/tasks/detail?id="+strconv.FormatUint(task.ID, 10)+"&student_id="+strconv.FormatUint(childC, 10), task.ID, false)
	insertMessage("task", "新亲子任务：迁移个体任务", "/pages/tasks/detail?id="+strconv.FormatUint(individualTask.ID, 10)+"&student_id="+strconv.FormatUint(childA, 10), individualTask.ID, false)
	insertMessage("task", "新亲子任务：迁移个体任务（错配深链）", "/pages/tasks/detail?id="+strconv.FormatUint(individualTask.ID, 10)+"&student_id="+strconv.FormatUint(childB, 10), individualTask.ID, false)
	insertMessage("task", "老师回应了：迁移任务", "/pages/tasks/detail?id="+strconv.FormatUint(task.ID, 10)+"&student_id="+strconv.FormatUint(childA, 10), response.ID, false)
	insertMessage("task", "老师回应了：迁移任务（已修改）", "/pages/tasks/detail?id="+strconv.FormatUint(task.ID, 10)+"&student_id="+strconv.FormatUint(childB, 10), modifiedResponse.ID, false)
	insertMessage("task", "老师回应了：迁移任务（已撤回）", "/pages/tasks/detail?id="+strconv.FormatUint(task.ID, 10)+"&student_id="+strconv.FormatUint(childA, 10), withdrawnResponse.ID, false)
	insertMessage("task", "老师回应了：迁移任务（深链无效）", "/pages/tasks/detail?id="+strconv.FormatUint(task.ID, 10)+"&student_id="+strconv.FormatUint(childA, 10), modifiedResponse.ID, false)
	insertMessage("album", "班级相册已更新", "/pages/album/detail?id="+strconv.FormatUint(album.ID, 10)+"&student_id="+strconv.FormatUint(childA, 10), album.ID, false)
	insertMessage("notice", "未知", "", 0, false)
	insertMessage("task", "无效任务深链", "/pages/tasks/detail?id="+strconv.FormatUint(task.ID, 10)+"&student_id=999999", task.ID, false)
	insertMessage("notice", "已删除未知", "", 0, true)

	assertBackfill := func() {
		t.Helper()
		require.True(t, db.Migrator().HasColumn(&domain.Message{}, "context"))
		require.True(t, db.Migrator().HasIndex(&domain.Message{}, "idx_messages_scope"))
		var rows []domain.Message
		require.NoError(t, db.Unscoped().Order("id ASC").Find(&rows).Error)
		require.Len(t, rows, 15)
		byTitle := make(map[string]domain.Message, len(rows))
		for _, row := range rows {
			byTitle[row.Title] = row
		}
		for title, source := range map[string]domain.MessageContextSource{
			"孩子已被接走": domain.MessageContextSourcePickup, "孩子尚未被接走": domain.MessageContextSourcePickup,
			"晨检提醒：迁移甲":   domain.MessageContextSourceHealthCheck,
			"新亲子任务：迁移任务": domain.MessageContextSourceTask, "老师回应了：迁移任务": domain.MessageContextSourceTask,
			"新亲子任务：迁移个体任务":    domain.MessageContextSourceTask,
			"老师回应了：迁移任务（已撤回）": domain.MessageContextSourceTask,
			"班级相册已更新":         domain.MessageContextSourceAlbum,
		} {
			row := byTitle[title]
			require.Equal(t, domain.MessageContextChild, row.Context, title)
			require.Equal(t, kg, row.KindergartenID, title)
			require.Equal(t, childA, row.StudentID, title)
			require.Equal(t, source, row.ContextSource, title)
		}
		modifiedRow := byTitle["老师回应了：迁移任务（已修改）"]
		require.Equal(t, domain.MessageContextChild, modifiedRow.Context)
		require.Equal(t, kg, modifiedRow.KindergartenID)
		require.Equal(t, childB, modifiedRow.StudentID)
		require.Equal(t, domain.MessageContextSourceTask, modifiedRow.ContextSource)
		for _, title := range []string{"未知", "无效任务深链", "新亲子任务：迁移任务（同园别班深链）", "新亲子任务：迁移个体任务（错配深链）", "老师回应了：迁移任务（深链无效）", "已删除未知"} {
			row := byTitle[title]
			require.Equal(t, domain.MessageContextUnknown, row.Context, title)
			require.Zero(t, row.KindergartenID, title)
			require.Zero(t, row.StudentID, title)
			require.Equal(t, domain.MessageContextSourceUnknown, row.ContextSource, title)
		}
	}

	require.NoError(t, goose.UpToContext(ctx, sqlDB, ".", 23))
	assertBackfill()
	require.NoError(t, goose.DownToContext(ctx, sqlDB, ".", 19))
	require.False(t, db.Migrator().HasColumn(&domain.Message{}, "context"))
	require.False(t, db.Migrator().HasIndex(&domain.Message{}, "idx_messages_scope"))
	require.NoError(t, goose.UpContext(ctx, sqlDB, "."))
	assertBackfill()
}
