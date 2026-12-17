package service

import (
	"context"
	"errors"
	"fmt"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/driver/mysql"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"

	"kindergarten-server/internal/config"
	"kindergarten-server/internal/domain"
	"kindergarten-server/internal/repository"
	"kindergarten-server/internal/testutil/testdb"
	"kindergarten-server/pkg/pagination"
)

// C5-T1（#278）：任务字段、有效结束、补交与编辑冻结。
// 所有用例走 testdb.Open：CI 显式测试 DSN 下使用派生库并执行 goose，缺库失败关闭。
const (
	testC5T1KG         uint64 = 995301
	testC5T1Class      uint64 = 995302
	testC5T1Teacher    uint64 = 995303
	testC5T1Admin      uint64 = 995304
	testC5T1Parent     uint64 = 995305
	testC5T1ChildA     uint64 = 995306
	testC5T1ChildB     uint64 = 995307
	testC5T1OtherClass uint64 = 995308
)

type c5T1Fixture struct {
	db   *gorm.DB
	svcT *TeacherPortalService
	svcP *ParentPortalService
	svcA *TaskService
	tc   *TeacherPortalContext
	pc   *ParentPortalContext
}

func cleanupC5T1Fixture(db *gorm.DB) error {
	if db == nil {
		return errors.New("C5-T1 cleanup: nil database")
	}
	return db.Transaction(func(tx *gorm.DB) error {
		var taskIDs []uint64
		if err := tx.Unscoped().Model(&domain.ParentTask{}).
			Where("kindergarten_id = ?", testC5T1KG).Pluck("id", &taskIDs).Error; err != nil {
			return fmt.Errorf("query tasks: %w", err)
		}
		if len(taskIDs) > 0 {
			var responseIDs []uint64
			if err := tx.Unscoped().Model(&domain.TaskResponse{}).
				Where("task_id IN ?", taskIDs).Pluck("id", &responseIDs).Error; err != nil {
				return fmt.Errorf("query responses: %w", err)
			}
			if len(responseIDs) > 0 {
				if err := tx.Unscoped().Where("response_id IN ?", responseIDs).
					Delete(&domain.TaskResponseReaction{}).Error; err != nil {
					return fmt.Errorf("delete reactions: %w", err)
				}
				if err := tx.Unscoped().Where("response_id IN ?", responseIDs).
					Delete(&domain.TaskResponseSupplement{}).Error; err != nil {
					return fmt.Errorf("delete supplements by response: %w", err)
				}
			}
			if err := tx.Unscoped().Where("check_in_id IN (SELECT id FROM task_check_ins WHERE task_id IN ?)", taskIDs).
				Delete(&domain.TaskResponseSupplement{}).Error; err != nil {
				return fmt.Errorf("delete supplements by checkin: %w", err)
			}
			// append-only 触发器只允许任务软删后的显式历史清理；生产约束保持不变。
			if err := tx.Unscoped().Model(&domain.ParentTask{}).
				Where("id IN ?", taskIDs).Update("deleted_at", time.Now()).Error; err != nil {
				return fmt.Errorf("soft delete tasks: %w", err)
			}
			for _, step := range []struct {
				name string
				err  error
			}{
				{"revisions", tx.Unscoped().Where("task_id IN ?", taskIDs).Delete(&domain.TaskCheckInRevision{}).Error},
				{"checkins", tx.Unscoped().Where("task_id IN ?", taskIDs).Delete(&domain.TaskCheckIn{}).Error},
				{"responses", tx.Unscoped().Where("task_id IN ?", taskIDs).Delete(&domain.TaskResponse{}).Error},
				{"states", tx.Unscoped().Where("task_id IN ?", taskIDs).Delete(&domain.TaskCheckInState{}).Error},
				{"read_marks", tx.Unscoped().Where("task_id IN ?", taskIDs).Delete(&domain.TaskReadMark{}).Error},
				{"tasks", tx.Unscoped().Where("id IN ?", taskIDs).Delete(&domain.ParentTask{}).Error},
			} {
				if step.err != nil {
					return fmt.Errorf("delete %s: %w", step.name, step.err)
				}
			}
		}
		userIDs := []uint64{testC5T1Teacher, testC5T1Admin, testC5T1Parent}
		for _, step := range []struct {
			name string
			err  error
		}{
			{"messages", tx.Unscoped().Where("user_id IN ?", userIDs).Delete(&domain.Message{}).Error},
			{"operation_logs", tx.Unscoped().Where("user_id IN ?", userIDs).Delete(&domain.OperationLog{}).Error},
			{"student_parents", tx.Unscoped().Where("student_id IN ?", []uint64{testC5T1ChildA, testC5T1ChildB}).Delete(&domain.StudentParent{}).Error},
			{"students", tx.Unscoped().Where("id IN ?", []uint64{testC5T1ChildA, testC5T1ChildB}).Delete(&domain.Student{}).Error},
			{"classes", tx.Unscoped().Where("id IN ?", []uint64{testC5T1Class, testC5T1OtherClass}).Delete(&domain.Class{}).Error},
			{"users", tx.Unscoped().Where("id IN ?", userIDs).Delete(&domain.User{}).Error},
			{"kindergarten", tx.Unscoped().Where("id = ?", testC5T1KG).Delete(&domain.Kindergarten{}).Error},
		} {
			if step.err != nil {
				return fmt.Errorf("delete %s: %w", step.name, step.err)
			}
		}
		return nil
	})
}

func setupC5T1(t *testing.T) *c5T1Fixture {
	t.Helper()
	db := testdb.Open(t)
	clean := func() {
		require.NoError(t, cleanupC5T1Fixture(db), "C5-T1 fixture 清理失败")
	}
	clean()
	t.Cleanup(clean)

	require.NoError(t, db.Unscoped().Create(&domain.Kindergarten{
		BaseModel: domain.BaseModel{ID: testC5T1KG}, Name: "C5-T1 测试园所",
	}).Error)
	for _, u := range []struct {
		id   uint64
		name string
		ph   string
	}{
		{testC5T1Teacher, "C5-T1老师", "13900009501"},
		{testC5T1Admin, "C5-T1管理员", "13900009502"},
		{testC5T1Parent, "C5-T1家长", "13900009503"},
	} {
		require.NoError(t, db.Unscoped().Create(&domain.User{
			BaseModel: domain.BaseModel{ID: u.id}, Nickname: u.name, Phone: u.ph, PasswordHash: "x",
		}).Error)
	}
	require.NoError(t, db.Unscoped().Create(&domain.Class{
		BaseModel: domain.BaseModel{ID: testC5T1Class}, KindergartenID: testC5T1KG,
		Name: "C5-T1班级", Grade: "小班", Status: 1,
	}).Error)
	for _, id := range []uint64{testC5T1ChildA, testC5T1ChildB} {
		require.NoError(t, db.Unscoped().Create(&domain.Student{
			SoftDeleteModel: domain.SoftDeleteModel{BaseModel: domain.BaseModel{ID: id}},
			KindergartenID:  testC5T1KG, ClassID: testC5T1Class, Name: "C5-T1孩子", Status: 1,
			Birthday: time.Date(2021, 5, 1, 0, 0, 0, 0, shanghaiLoc()), EnrollDate: time.Date(2024, 9, 1, 0, 0, 0, 0, shanghaiLoc()),
		}).Error)
		require.NoError(t, db.Unscoped().Create(&domain.StudentParent{
			StudentID: id, UserID: testC5T1Parent, Relation: domain.RelationMother,
		}).Error)
	}

	return &c5T1Fixture{
		db:   db,
		svcT: NewTeacherPortalService(db, nil, nil, repository.NewMessageRepo(db), nil, nil, config.FaceConfig{}),
		svcP: NewParentPortalService(db, repository.NewParentRepo(db), repository.NewUserRoleRepo(db),
			repository.NewStudentRepo(db), repository.NewClassRepo(db), nil, nil, repository.NewNoticeRepo(db)),
		svcA: NewTaskService(repository.NewTaskRepo(db), repository.NewOperationLogRepo(db), repository.NewMessageRepo(db), db),
		tc:   &TeacherPortalContext{UserID: testC5T1Teacher, KindergartenID: testC5T1KG, ClassID: testC5T1Class},
		pc: &ParentPortalContext{UserID: testC5T1Parent, KindergartenID: testC5T1KG,
			CurrentStudent: &domain.Student{SoftDeleteModel: domain.SoftDeleteModel{BaseModel: domain.BaseModel{ID: testC5T1ChildA}}, ClassID: testC5T1Class}},
	}
}

func (f *c5T1Fixture) createTeacherTask(t *testing.T, target uint64, allowLate *bool, startOff, endOff int) domain.ParentTask {
	t.Helper()
	loc := shanghaiLoc()
	now := time.Now().In(loc)
	day := func(off int) string { return now.AddDate(0, 0, off).Format("2006-01-02") }
	out, err := f.svcT.CreateTask(context.Background(), f.tc, TeacherTaskInput{
		Title: "C5-T1 任务", LearningLink: "延续班级主题", TargetStudentID: target,
		Frequency: string(domain.TaskFrequencyDaily), StartDate: day(startOff), EndDate: day(endOff),
		AllowLateSubmission: allowLate, RecognitionRitual: domain.TaskRitualSticker,
	})
	require.NoError(t, err)
	var task domain.ParentTask
	require.NoError(t, f.db.First(&task, out["id"]).Error)
	return task
}

func (f *c5T1Fixture) adminUpdateReq(task domain.ParentTask) UpdateTaskReq {
	return UpdateTaskReq{
		Title: task.Title, LearningLink: task.LearningLink, ClassID: task.ClassID,
		TargetStudentID: &task.TargetStudentID, Frequency: string(task.Frequency),
		StartDate: task.StartDate.Format("2006-01-02"), EndDate: task.EndDate.Format("2006-01-02"),
	}
}

func c5T1TeacherList(t *testing.T, f *c5T1Fixture, scope string) map[uint64]map[string]any {
	t.Helper()
	out, err := f.svcT.ListTasksFiltered(context.Background(), f.tc, 1, 50, scope)
	require.NoError(t, err)
	return tksIndex(out["list"].([]map[string]any))
}

func c5T1ParentList(t *testing.T, f *c5T1Fixture, scope string) map[uint64]map[string]any {
	t.Helper()
	out, err := f.svcP.ListTasksFiltered(context.Background(), f.pc, ParentTaskListFilter{Scope: scope}, 1, 50)
	require.NoError(t, err)
	items := out["list"].([]map[string]any)
	byID := make(map[uint64]map[string]any, len(items))
	for _, item := range items {
		byID[item["id"].(uint64)] = item
	}
	return byID
}

func TestTaskC5T1DefaultFalseAndIndividualLateSubmission(t *testing.T) {
	f := setupC5T1(t)
	ctx := context.Background()

	closed := f.createTeacherTask(t, 0, nil, -2, -1)
	assert.False(t, closed.AllowLateSubmission, "未传补交开关时默认 false")
	assert.Contains(t, c5T1TeacherList(t, f, teacherTaskScopeEnded), closed.ID)
	assert.NotContains(t, c5T1TeacherList(t, f, teacherTaskScopeActive), closed.ID)
	assert.NotContains(t, c5T1ParentList(t, f, "active"), closed.ID)
	detail, err := f.svcP.GetTask(ctx, f.pc, closed.ID)
	require.NoError(t, err)
	assert.Equal(t, false, detail["allow_late_submission"])
	assert.EqualValues(t, 0, detail["status"])
	_, err = f.svcP.CheckinTask(ctx, f.pc, closed.ID, "默认不允许补交", 0)
	assert.Error(t, err)

	allowLate := true
	individual := f.createTeacherTask(t, testC5T1ChildA, &allowLate, -2, -1)
	assert.Contains(t, c5T1ParentList(t, f, "active"), individual.ID, "个体任务同样允许截止后补交")
	_, err = f.svcP.CheckinTask(ctx, f.pc, individual.ID, "个体任务补交", 0)
	require.NoError(t, err)
}

func TestTaskC5T1EffectiveEndTimezoneBoundary(t *testing.T) {
	f := setupC5T1(t)
	ctx := context.Background()
	loc := shanghaiLoc()
	endDay := time.Date(2026, 12, 2, 0, 0, 0, 0, loc)
	task := domain.ParentTask{
		KindergartenID: testC5T1KG, ClassID: testC5T1Class, CreatorID: testC5T1Teacher,
		Title: "C5-T1 时区边界", Frequency: domain.TaskFrequencyDaily,
		StartDate: endDay, EndDate: endDay, Status: 1,
		RecognitionRitual: domain.TaskRitualSticker, StarScope: domain.TaskStarScopeTask,
	}
	require.NoError(t, f.db.Create(&task).Error)

	// UTC 15:59:59 = 上海 23:59:59，仍处于结束日；UTC 16:00:00 已是次日。
	before := time.Date(2026, 12, 2, 15, 59, 59, 0, time.UTC)
	after := time.Date(2026, 12, 2, 16, 0, 0, 0, time.UTC)
	assert.False(t, taskEffectiveEnded(&task, before))
	assert.True(t, taskEffectiveEnded(&task, after))

	stats, err := f.svcT.taskListStats(ctx, f.tc, teacherPortalDateString(before))
	require.NoError(t, err)
	assert.EqualValues(t, 1, stats["active"])
	assert.EqualValues(t, 0, stats["ended"])
	stats, err = f.svcT.taskListStats(ctx, f.tc, teacherPortalDateString(after))
	require.NoError(t, err)
	assert.EqualValues(t, 0, stats["active"])
	assert.EqualValues(t, 1, stats["ended"], "真实 MySQL 查询必须按上海日期跨零点切换")

	task.AllowLateSubmission = true
	assert.False(t, taskEffectiveEnded(&task, after), "允许补交时跨午夜仍有效")
}

func (f *c5T1Fixture) teacherInput(task domain.ParentTask) TeacherTaskInput {
	return TeacherTaskInput{
		Title: task.Title, LearningLink: task.LearningLink, TargetStudentID: task.TargetStudentID,
		Frequency: string(task.Frequency), StartDate: task.StartDate.Format("2006-01-02"),
		EndDate: task.EndDate.Format("2006-01-02"), RecognitionRitual: task.RecognitionRitual,
		StarScope: task.StarScope,
	}
}

// legacyTeacherUpdateInput 让既有全字段测试继续表达「显式回传」；生产 HTTP 走指针 DTO。
func legacyTeacherUpdateInput(in TeacherTaskInput) UpdateTeacherTaskInput {
	return UpdateTeacherTaskInput{
		Title: ptrTo(in.Title), Description: in.Description, Intro: in.Intro, Requirements: in.Requirements,
		TargetStudentID: ptrTo(in.TargetStudentID), LearningLink: ptrTo(in.LearningLink), Frequency: in.Frequency,
		StartDate: in.StartDate, EndDate: in.EndDate, AllowPublic: in.AllowPublic,
		AllowLateSubmission: in.AllowLateSubmission, RecognitionRitual: in.RecognitionRitual,
		StarScope: in.StarScope, StarGoal: in.StarGoal, Status: in.Status,
	}
}

func TestTaskC5T1TeacherEditFreeze(t *testing.T) {
	f := setupC5T1(t)
	ctx := context.Background()
	allowLate := true
	task := f.createTeacherTask(t, 0, &allowLate, -1, 3)

	// 无提交时结构字段仍可纠正，包括目标幼儿来回调整。
	req := f.teacherInput(task)
	req.Title = "C5-T1 改标题"
	req.LearningLink = "新的学习关联"
	req.Frequency = string(domain.TaskFrequencyWeekly)
	req.StartDate = task.StartDate.AddDate(0, 0, -1).Format("2006-01-02")
	req.TargetStudentID = testC5T1ChildA
	require.NoError(t, f.svcT.UpdateTask(ctx, f.tc, task.ID, legacyTeacherUpdateInput(req)))
	req.TargetStudentID = 0
	require.NoError(t, f.svcT.UpdateTask(ctx, f.tc, task.ID, legacyTeacherUpdateInput(req)))
	var current domain.ParentTask
	require.NoError(t, f.db.First(&current, task.ID).Error)
	assert.Equal(t, "C5-T1 改标题", current.Title)
	assert.Equal(t, domain.TaskFrequencyWeekly, current.Frequency)

	_, err := f.svcP.CheckinTask(ctx, f.pc, task.ID, "提交后冻结结构", 0)
	require.NoError(t, err)
	require.NoError(t, f.db.First(&current, task.ID).Error)
	before := current

	mutations := map[string]func(*TeacherTaskInput){
		"title":             func(in *TeacherTaskInput) { in.Title = "提交后改标题" },
		"learning_link":     func(in *TeacherTaskInput) { in.LearningLink = "提交后改学习关联" },
		"frequency":         func(in *TeacherTaskInput) { in.Frequency = string(domain.TaskFrequencyDaily) },
		"start_date":        func(in *TeacherTaskInput) { in.StartDate = current.StartDate.AddDate(0, 0, -1).Format("2006-01-02") },
		"end_date":          func(in *TeacherTaskInput) { in.EndDate = current.EndDate.AddDate(0, 0, 1).Format("2006-01-02") },
		"target_student_id": func(in *TeacherTaskInput) { in.TargetStudentID = testC5T1ChildB },
	}
	for name, mutate := range mutations {
		t.Run(name, func(t *testing.T) {
			req := f.teacherInput(before)
			mutate(&req)
			assert.ErrorIs(t, f.svcT.UpdateTask(ctx, f.tc, task.ID, legacyTeacherUpdateInput(req)), ErrTaskStructuralLocked)
			var after domain.ParentTask
			require.NoError(t, f.db.First(&after, task.ID).Error)
			assert.Equal(t, before, after, "被拒绝的结构修改不得部分落库")
		})
	}

	// 有提交后内容与规则字段可改；requirements 必须真正落库而不是被忽略。
	req = f.teacherInput(before)
	description := "提交后更新说明"
	req.Description = &description
	requirements := []string{"记录一句话", "上传一张照片"}
	req.Requirements = &requirements
	public := true
	req.AllowPublic = &public
	allowLate = false
	req.AllowLateSubmission = &allowLate
	require.NoError(t, f.svcT.UpdateTask(ctx, f.tc, task.ID, legacyTeacherUpdateInput(req)))
	require.NoError(t, f.db.First(&current, task.ID).Error)
	assert.Equal(t, description, current.Description)
	assert.JSONEq(t, `["记录一句话","上传一张照片"]`, current.Requirements)
	assert.True(t, current.AllowPublic)
	assert.False(t, current.AllowLateSubmission)
	teacherDetail, err := f.svcT.GetTask(ctx, f.tc, task.ID)
	require.NoError(t, err)
	assert.Equal(t, requirements, teacherDetail["requirements"])

	// 软删提交不构成“已有提交”；活动任务仍沿用更严格的单条编辑限制。
	other := f.createTeacherTask(t, 0, nil, 0, 3)
	checkin := domain.TaskCheckIn{TaskID: other.ID, StudentID: testC5T1ChildA, UserID: testC5T1Parent,
		Date: time.Now().In(shanghaiLoc()), Content: "随后软删"}
	require.NoError(t, f.db.Create(&checkin).Error)
	require.NoError(t, f.db.Delete(&checkin).Error)
	req = f.teacherInput(other)
	req.Title = "软删后可改标题"
	require.NoError(t, f.svcT.UpdateTask(ctx, f.tc, other.ID, legacyTeacherUpdateInput(req)))

	activity := f.createTeacherTask(t, 0, nil, 0, 3)
	require.NoError(t, f.db.Model(&domain.ParentTask{}).Where("id = ?", activity.ID).Update("activity_id", "act_c5_t1").Error)
	req = f.teacherInput(activity)
	requirements = []string{"活动提交要求"}
	req.Requirements = &requirements
	require.NoError(t, f.svcT.UpdateTask(ctx, f.tc, activity.ID, legacyTeacherUpdateInput(req)), "活动任务的内容字段仍可修改")
	allowLate = true
	req.AllowLateSubmission = &allowLate
	assert.ErrorIs(t, f.svcT.UpdateTask(ctx, f.tc, activity.ID, legacyTeacherUpdateInput(req)), ErrTaskActivityEditForbidden)
}

func TestTaskC5T1TeacherStructuralEditRacesFirstSubmission(t *testing.T) {
	f := setupC5T1(t)
	ctx := context.Background()
	task := f.createTeacherTask(t, 0, nil, -1, 3)

	sqlDB, err := f.db.DB()
	require.NoError(t, err)
	conn, err := sqlDB.Conn(ctx)
	require.NoError(t, err)
	defer func() { _ = conn.Close() }()
	teacherDB, err := gorm.Open(mysql.New(mysql.Config{Conn: conn}), &gorm.Config{})
	require.NoError(t, err)
	svcT := *f.svcT
	svcT.db = teacherDB
	var teacherConnID uint64
	require.NoError(t, teacherDB.Raw("SELECT CONNECTION_ID()").Scan(&teacherConnID).Error)

	// 模拟家长已锁住任务行并插入首条提交，但事务尚未提交。
	parentTx := f.db.WithContext(ctx).Begin()
	require.NoError(t, parentTx.Error)
	done := make(chan error, 1)
	defer func() {
		_ = parentTx.Rollback()
		select {
		case err, ok := <-done:
			if ok {
				assert.ErrorIs(t, err, ErrTaskStructuralLocked, "清理阶段观察到老师更新时也必须拒绝结构修改")
			}
		case <-time.After(5 * time.Second):
			t.Error("老师更新 goroutine 未在清理阶段结束")
		}
	}()
	var locked domain.ParentTask
	require.NoError(t, parentTx.Clauses(clause.Locking{Strength: "UPDATE"}).Where("id = ?", task.ID).First(&locked).Error)
	require.NoError(t, parentTx.Create(&domain.TaskCheckIn{
		TaskID: task.ID, StudentID: testC5T1ChildA, UserID: testC5T1Parent,
		Date: time.Now().In(shanghaiLoc()), Content: "首次提交",
	}).Error)

	req := f.teacherInput(task)
	req.Title = "竞态改标题"
	go func() {
		done <- svcT.UpdateTask(ctx, f.tc, task.ID, legacyTeacherUpdateInput(req))
		close(done)
	}()

	// 等老师连接真正进入行锁等待，再让家长提交落地；顺序不能靠 sleep 猜。
	deadline := time.Now().Add(10 * time.Second)
	for {
		var waiting int64
		require.NoError(t, f.db.Raw(
			"SELECT COUNT(*) FROM information_schema.processlist WHERE ID = ? AND (INFO LIKE 'UPDATE %' OR INFO LIKE '%FOR UPDATE%')",
			teacherConnID,
		).Scan(&waiting).Error)
		if waiting > 0 {
			break
		}
		select {
		case err := <-done:
			t.Fatalf("老师更新在家长提交前返回，未形成预期竞态: %v", err)
		default:
		}
		if time.Now().After(deadline) {
			t.Fatal("老师更新未进入行锁等待")
		}
		time.Sleep(10 * time.Millisecond)
	}

	require.NoError(t, parentTx.Commit().Error)
	assert.ErrorIs(t, <-done, ErrTaskStructuralLocked, "家长首条提交落地后，结构编辑必须被拒绝")
	var current domain.ParentTask
	require.NoError(t, f.db.First(&current, task.ID).Error)
	assert.Equal(t, task.Title, current.Title, "被拒绝的结构修改不得落库")
}

func TestTaskC5T1TeacherUpdateMinimalSafeFields(t *testing.T) {
	f := setupC5T1(t)
	ctx := context.Background()
	task := f.createTeacherTask(t, testC5T1ChildA, nil, -1, 3)
	description := "按契约最小字段更新"
	requirements := []string{"只更新安全字段"}
	allowLate := true

	err := f.svcT.UpdateTask(ctx, f.tc, task.ID, UpdateTeacherTaskInput{
		Description: &description, Requirements: &requirements, AllowLateSubmission: &allowLate,
	})
	require.NoError(t, err, "契约最小安全字段示例不应被 title/learning_link 必填挡住")
	var current domain.ParentTask
	require.NoError(t, f.db.First(&current, task.ID).Error)
	assert.Equal(t, task.Title, current.Title)
	assert.Equal(t, task.LearningLink, current.LearningLink)
	assert.Equal(t, testC5T1ChildA, current.TargetStudentID, "省略 target_student_id 必须保留个体任务")
	assert.Equal(t, description, current.Description)
	assert.JSONEq(t, `["只更新安全字段"]`, current.Requirements)
	assert.True(t, current.AllowLateSubmission)

	zero := uint64(0)
	require.NoError(t, f.svcT.UpdateTask(ctx, f.tc, task.ID, UpdateTeacherTaskInput{TargetStudentID: &zero}))
	require.NoError(t, f.db.First(&current, task.ID).Error)
	assert.Zero(t, current.TargetStudentID, "显式 target_student_id=0 才改为班级任务")
}

func TestTaskC5T1BatchRespondRecomputesPeriodAfterTaskLock(t *testing.T) {
	f := setupC5T1(t)
	ctx := context.Background()
	allowLate := true
	task := f.createTeacherTask(t, 0, &allowLate, -10, -1)
	_, err := f.svcP.CheckinTask(ctx, f.pc, task.ID, "今天的补交", 0)
	require.NoError(t, err)

	sqlDB, err := f.db.DB()
	require.NoError(t, err)
	conn, err := sqlDB.Conn(ctx)
	require.NoError(t, err)
	defer func() { _ = conn.Close() }()
	teacherDB, err := gorm.Open(mysql.New(mysql.Config{Conn: conn}), &gorm.Config{})
	require.NoError(t, err)
	svcT := *f.svcT
	svcT.db = teacherDB
	var teacherConnID uint64
	require.NoError(t, teacherDB.Raw("SELECT CONNECTION_ID()").Scan(&teacherConnID).Error)

	// 管理端已锁任务并准备置为结束，但尚未提交；批量回应会先读到旧的 late=1/status=1。
	adminTx := f.db.WithContext(ctx).Begin()
	require.NoError(t, adminTx.Error)
	type batchResult struct {
		out map[string]any
		err error
	}
	done := make(chan batchResult, 1)
	defer func() {
		_ = adminTx.Rollback()
		select {
		case <-done:
		case <-time.After(5 * time.Second):
			t.Error("批量回应 goroutine 未在清理阶段结束")
		}
	}()
	var locked domain.ParentTask
	require.NoError(t, adminTx.Clauses(clause.Locking{Strength: "UPDATE"}).Where("id = ?", task.ID).First(&locked).Error)
	require.NoError(t, adminTx.Model(&domain.ParentTask{}).Where("id = ?", task.ID).Update("status", 0).Error)
	go func() {
		out, err := svcT.BatchRespondTask(ctx, f.tc, task.ID, domain.TaskRitualSticker, "star", "并发汇总", 0)
		done <- batchResult{out: out, err: err}
		close(done)
	}()

	deadline := time.Now().Add(10 * time.Second)
	for {
		var waiting int64
		require.NoError(t, f.db.Raw(
			"SELECT COUNT(*) FROM information_schema.processlist WHERE ID = ? AND (INFO LIKE 'UPDATE %' OR INFO LIKE '%FOR UPDATE%')",
			teacherConnID,
		).Scan(&waiting).Error)
		if waiting > 0 {
			break
		}
		select {
		case result := <-done:
			t.Fatalf("批量回应在管理端提交前返回: %+v", result)
		default:
		}
		if time.Now().After(deadline) {
			t.Fatal("批量回应未进入任务行锁等待")
		}
		time.Sleep(10 * time.Millisecond)
	}

	require.NoError(t, adminTx.Commit().Error)
	result := <-done
	require.NoError(t, result.err)
	assert.EqualValues(t, 0, result.out["responded_count"], "管理端结束后必须按 end_date 重算周期，不能沿用锁前的今天")
	var checkin domain.TaskCheckIn
	require.NoError(t, f.db.Where("task_id = ? AND student_id = ?", task.ID, testC5T1ChildA).First(&checkin).Error)
	assert.Zero(t, checkin.ResponseID)
	var responses int64
	require.NoError(t, f.db.Model(&domain.TaskResponse{}).Where("task_id = ?", task.ID).Count(&responses).Error)
	assert.Zero(t, responses)
}

func TestTaskC5T1OnceLateSubmissionVisibleAcrossParentSurfaces(t *testing.T) {
	f := setupC5T1(t)
	ctx := context.Background()
	allowLate := true
	today := teacherPortalDay(time.Now())
	out, err := f.svcT.CreateTask(ctx, f.tc, TeacherTaskInput{
		Title: "C5-T1 一次性补交", LearningLink: "延续班级主题", TargetStudentID: 0,
		Frequency: string(domain.TaskFrequencyOnce), StartDate: today.AddDate(0, 0, -10).Format("2006-01-02"),
		EndDate:             today.AddDate(0, 0, -1).Format("2006-01-02"),
		AllowLateSubmission: &allowLate, RecognitionRitual: domain.TaskRitualSticker,
	})
	require.NoError(t, err)
	taskID := out["id"].(uint64)
	_, err = f.svcP.CheckinTask(ctx, f.pc, taskID, "截止后一次性补交", 0)
	require.NoError(t, err)

	parentItem := c5T1ParentList(t, f, "active")[taskID]
	require.Contains(t, c5T1ParentList(t, f, "active"), taskID)
	assert.Equal(t, true, parentItem["submitted_current_period"])
	assert.Equal(t, true, parentItem["checked_in_today"])
	parentDetail, err := f.svcP.GetTask(ctx, f.pc, taskID)
	require.NoError(t, err)
	assert.Equal(t, true, parentDetail["submitted_current_period"])

	overview, err := f.svcP.HomeOverview(ctx, f.pc)
	require.NoError(t, err)
	summary := overview["today_summary"].(map[string]any)
	assert.EqualValues(t, 0, summary["pending_tasks"])
	todayTask := summary["today_task"].(map[string]any)
	assert.EqualValues(t, taskID, todayTask["id"])
	assert.Equal(t, true, todayTask["submitted_current_period"])

	teacherItem := c5T1TeacherList(t, f, teacherTaskScopeActive)[taskID]
	require.Contains(t, c5T1TeacherList(t, f, teacherTaskScopeActive), taskID)
	assert.EqualValues(t, 1, teacherItem["pending_responses"])
}

func TestTaskC5T1AdminHistoricalWhitespaceDoesNotLockSafeUpdates(t *testing.T) {
	f := setupC5T1(t)
	ctx := context.Background()
	now := time.Now().In(shanghaiLoc())
	out, err := f.svcA.CreateTask(ctx, testC5T1KG, testC5T1Admin, CreateTaskReq{
		Title: "C5-T1 历史空白", LearningLink: "班级主题", ClassID: testC5T1Class,
		Frequency: string(domain.TaskFrequencyDaily), StartDate: now.Format("2006-01-02"),
		EndDate: now.AddDate(0, 0, 3).Format("2006-01-02"),
	}, "", "")
	require.NoError(t, err)
	taskID := out["id"].(uint64)
	require.NoError(t, f.db.Model(&domain.ParentTask{}).Where("id = ?", taskID).Updates(map[string]any{
		"title": "  历史标题  ", "learning_link": "  历史关联  ",
	}).Error)
	var task domain.ParentTask
	require.NoError(t, f.db.First(&task, taskID).Error)
	require.NoError(t, f.db.Create(&domain.TaskCheckIn{
		TaskID: taskID, StudentID: testC5T1ChildA, UserID: testC5T1Parent, Date: now, Content: "已有提交",
	}).Error)

	description := "只改说明"
	update := f.adminUpdateReq(task)
	update.Description = &description
	require.NoError(t, f.svcA.UpdateTask(ctx, testC5T1KG, testC5T1Admin, taskID, update, "", ""))
	require.NoError(t, f.db.First(&task, taskID).Error)
	assert.Equal(t, "  历史标题  ", task.Title, "未实际修改标题时保留历史原值")
	assert.Equal(t, "  历史关联  ", task.LearningLink, "未实际修改学习关联时保留历史原值")
	assert.Equal(t, description, task.Description)

	status := int8(0)
	update = f.adminUpdateReq(task)
	update.LearningLink = ""
	update.Status = &status
	require.NoError(t, f.svcA.UpdateTask(ctx, testC5T1KG, testC5T1Admin, taskID, update, "", ""))
	require.NoError(t, f.db.First(&task, taskID).Error)
	assert.Zero(t, task.Status)
	assert.Equal(t, "  历史标题  ", task.Title)
	assert.Equal(t, "  历史关联  ", task.LearningLink)
}

func TestTaskC5T1TeacherMinimalUpdateAllowsInactiveHistoricalTarget(t *testing.T) {
	f := setupC5T1(t)
	ctx := context.Background()
	task := f.createTeacherTask(t, testC5T1ChildA, nil, -1, 3)
	require.NoError(t, f.db.Create(&domain.TaskCheckIn{
		TaskID: task.ID, StudentID: testC5T1ChildA, UserID: testC5T1Parent,
		Date: time.Now().In(shanghaiLoc()), Content: "已有提交",
	}).Error)
	require.NoError(t, f.db.Model(&domain.Student{}).Where("id = ?", testC5T1ChildA).Update("status", 0).Error)

	description := "目标离园后仍可改说明"
	err := f.svcT.UpdateTask(ctx, f.tc, task.ID, UpdateTeacherTaskInput{Description: &description})
	require.NoError(t, err, "省略 target_student_id 时不得重新校验历史目标")
	var current domain.ParentTask
	require.NoError(t, f.db.First(&current, task.ID).Error)
	assert.Equal(t, testC5T1ChildA, current.TargetStudentID)
	assert.Equal(t, description, current.Description)
}

func TestTaskC5T1TeacherOmittedTitleAndLinkPreserveHistoricalWhitespace(t *testing.T) {
	f := setupC5T1(t)
	ctx := context.Background()
	task := f.createTeacherTask(t, 0, nil, -1, 3)
	require.NoError(t, f.db.Model(&domain.ParentTask{}).Where("id = ?", task.ID).Updates(map[string]any{
		"title": "  历史标题  ", "learning_link": "  历史关联  ",
	}).Error)
	require.NoError(t, f.db.Create(&domain.TaskCheckIn{
		TaskID: task.ID, StudentID: testC5T1ChildA, UserID: testC5T1Parent,
		Date: time.Now().In(shanghaiLoc()), Content: "已有提交",
	}).Error)

	description := "省略标题与学习关联，只改说明"
	err := f.svcT.UpdateTask(ctx, f.tc, task.ID, UpdateTeacherTaskInput{Description: &description})
	require.NoError(t, err)
	var current domain.ParentTask
	require.NoError(t, f.db.First(&current, task.ID).Error)
	assert.Equal(t, "  历史标题  ", current.Title)
	assert.Equal(t, "  历史关联  ", current.LearningLink)
	assert.Equal(t, description, current.Description)
}

func TestTaskC5T1TeacherUpdateMapsLockConflict(t *testing.T) {
	f := setupC5T1(t)
	ctx := context.Background()
	task := f.createTeacherTask(t, 0, nil, -1, 3)

	sqlDB, err := f.db.DB()
	require.NoError(t, err)
	conn, err := sqlDB.Conn(ctx)
	require.NoError(t, err)
	defer func() { _ = conn.Close() }()
	teacherDB, err := gorm.Open(mysql.New(mysql.Config{Conn: conn}), &gorm.Config{})
	require.NoError(t, err)
	svcT := *f.svcT
	svcT.db = teacherDB
	require.NoError(t, teacherDB.Exec("SET SESSION innodb_lock_wait_timeout = 1").Error)

	parentTx := f.db.WithContext(ctx).Begin()
	require.NoError(t, parentTx.Error)
	defer func() { _ = parentTx.Rollback() }()
	var locked domain.ParentTask
	require.NoError(t, parentTx.Clauses(clause.Locking{Strength: "UPDATE"}).Where("id = ?", task.ID).First(&locked).Error)

	description := "锁冲突时应映射为可重试错误"
	err = svcT.UpdateTask(ctx, f.tc, task.ID, UpdateTeacherTaskInput{Description: &description})
	assert.ErrorIs(t, err, ErrTaskBusy)
}

func TestTaskC5T1AdminRejectsClassChangeWithOmittedIndividualTarget(t *testing.T) {
	f := setupC5T1(t)
	ctx := context.Background()
	require.NoError(t, f.db.Create(&domain.Class{
		BaseModel: domain.BaseModel{ID: testC5T1OtherClass}, KindergartenID: testC5T1KG,
		Name: "C5-T1其他班级", Grade: "小班", Status: 1,
	}).Error)

	now := time.Now().In(shanghaiLoc())
	out, err := f.svcA.CreateTask(ctx, testC5T1KG, testC5T1Admin, CreateTaskReq{
		Title: "C5-T1 改班保留个体目标", LearningLink: "班级主题", ClassID: testC5T1Class,
		TargetStudentID: testC5T1ChildA, Frequency: string(domain.TaskFrequencyDaily),
		StartDate: now.Format("2006-01-02"), EndDate: now.AddDate(0, 0, 3).Format("2006-01-02"),
	}, "", "")
	require.NoError(t, err)
	var before domain.ParentTask
	require.NoError(t, f.db.First(&before, out["id"]).Error)
	var submissions int64
	require.NoError(t, f.db.Model(&domain.TaskCheckIn{}).Where("task_id = ?", before.ID).Count(&submissions).Error)
	require.Zero(t, submissions)

	update := f.adminUpdateReq(before)
	update.ClassID = testC5T1OtherClass
	update.TargetStudentID = nil
	err = f.svcA.UpdateTask(ctx, testC5T1KG, testC5T1Admin, before.ID, update, "", "")
	require.ErrorIs(t, err, ErrTaskTargetInvalid, "改班且省略目标时必须校验保留的个体目标归属")
	var after domain.ParentTask
	require.NoError(t, f.db.First(&after, before.ID).Error)
	assert.Equal(t, before, after, "被拒绝的改班不得部分落库")
}

func TestTaskC5T1AdminEndIndividualLateTaskWithInactiveTarget(t *testing.T) {
	f := setupC5T1(t)
	ctx := context.Background()
	allowLate := true
	task := f.createTeacherTask(t, testC5T1ChildA, &allowLate, -10, -1)
	require.NoError(t, f.db.Create(&domain.TaskCheckIn{
		TaskID: task.ID, StudentID: testC5T1ChildA, UserID: testC5T1Parent,
		Date: time.Now().In(shanghaiLoc()), Content: "个体补交已有提交",
	}).Error)
	require.NoError(t, f.db.Model(&domain.Student{}).Where("id = ?", testC5T1ChildA).Update("status", 0).Error)

	update := f.adminUpdateReq(task)
	update.TargetStudentID = nil
	status := int8(0)
	update.Status = &status
	require.NoError(t, f.svcA.UpdateTask(ctx, testC5T1KG, testC5T1Admin, task.ID, update, "", ""))
	var current domain.ParentTask
	require.NoError(t, f.db.First(&current, task.ID).Error)
	assert.Zero(t, current.Status)
	assert.Equal(t, testC5T1ChildA, current.TargetStudentID, "省略目标幼儿时保留历史目标")
}

func TestTaskC5T1ActivityAllowLateSubmission(t *testing.T) {
	f := setupC5T1(t)
	ctx := context.Background()
	loc := shanghaiLoc()
	now := time.Now().In(loc)
	out, err := f.svcA.CreateActivity(ctx, testC5T1KG, testC5T1Admin, CreateActivityReq{
		Title: "C5-T1 活动", LearningLink: "班级主题", ClassIDs: []uint64{testC5T1Class},
		Frequency: string(domain.TaskFrequencyDaily), StartDate: now.Format("2006-01-02"),
		EndDate: now.AddDate(0, 0, 3).Format("2006-01-02"), AllowLateSubmission: true,
	}, "", "")
	require.NoError(t, err)
	var task domain.ParentTask
	require.NoError(t, f.db.First(&task, out["task_ids"].([]uint64)[0]).Error)
	assert.True(t, task.AllowLateSubmission)

	allowLate := false
	_, err = f.svcA.UpdateActivity(ctx, testC5T1KG, testC5T1Admin, out["activity_id"].(string), UpdateActivityReq{
		AllowLateSubmission: &allowLate,
	}, "", "")
	require.NoError(t, err)
	require.NoError(t, f.db.First(&task, task.ID).Error)
	assert.False(t, task.AllowLateSubmission)

	// 管理端可整组维护补交开关；老师端单条编辑仍不能改活动规则字段。
	req := f.teacherInput(task)
	allowLate = true
	req.AllowLateSubmission = &allowLate
	assert.ErrorIs(t, f.svcT.UpdateTask(ctx, f.tc, task.ID, legacyTeacherUpdateInput(req)), ErrTaskActivityEditForbidden)
}

func TestTaskC5T1ActivityRequirementsRoundTrip(t *testing.T) {
	f := setupC5T1(t)
	ctx := context.Background()
	now := time.Now().In(shanghaiLoc())
	requirements := []string{"活动要求一", "活动要求二"}
	out, err := f.svcA.CreateActivity(ctx, testC5T1KG, testC5T1Admin, CreateActivityReq{
		Title: "C5-T1 活动提交要求", LearningLink: "班级主题", ClassIDs: []uint64{testC5T1Class},
		Frequency: string(domain.TaskFrequencyDaily), StartDate: now.Format("2006-01-02"),
		EndDate: now.AddDate(0, 0, 3).Format("2006-01-02"), Requirements: requirements,
	}, "", "")
	require.NoError(t, err)
	var task domain.ParentTask
	require.NoError(t, f.db.First(&task, out["task_ids"].([]uint64)[0]).Error)
	assert.JSONEq(t, `["活动要求一","活动要求二"]`, task.Requirements)

	allowLate := true
	_, err = f.svcA.UpdateActivity(ctx, testC5T1KG, testC5T1Admin, out["activity_id"].(string), UpdateActivityReq{
		AllowLateSubmission: &allowLate,
	}, "", "")
	require.NoError(t, err)
	require.NoError(t, f.db.First(&task, task.ID).Error)
	assert.JSONEq(t, `["活动要求一","活动要求二"]`, task.Requirements, "省略 requirements 必须保留原值")

	empty := []string{}
	_, err = f.svcA.UpdateActivity(ctx, testC5T1KG, testC5T1Admin, out["activity_id"].(string), UpdateActivityReq{
		Requirements: &empty,
	}, "", "")
	require.NoError(t, err)
	require.NoError(t, f.db.First(&task, task.ID).Error)
	assert.JSONEq(t, `[]`, task.Requirements, "空数组必须清空活动提交要求")

	invalid := []string{" "}
	_, err = f.svcA.UpdateActivity(ctx, testC5T1KG, testC5T1Admin, out["activity_id"].(string), UpdateActivityReq{
		Requirements: &invalid,
	}, "", "")
	assert.Error(t, err, "空白要求必须拒绝")
	require.NoError(t, f.db.First(&task, task.ID).Error)
	assert.JSONEq(t, `[]`, task.Requirements, "非法要求不得部分落库")
}

func TestTaskC5T1AdminCreateRequirementsAndLateSubmission(t *testing.T) {
	f := setupC5T1(t)
	ctx := context.Background()
	now := time.Now().In(shanghaiLoc())
	out, err := f.svcA.CreateTask(ctx, testC5T1KG, testC5T1Admin, CreateTaskReq{
		Title: "C5-T1 管理端创建", LearningLink: "班级主题", ClassID: testC5T1Class,
		Frequency: string(domain.TaskFrequencyDaily), StartDate: now.Format("2006-01-02"),
		EndDate:      now.AddDate(0, 0, 3).Format("2006-01-02"),
		Requirements: []string{"记录一句话"}, AllowLateSubmission: true,
	}, "", "")
	require.NoError(t, err)
	var task domain.ParentTask
	require.NoError(t, f.db.First(&task, out["id"]).Error)
	assert.JSONEq(t, `["记录一句话"]`, task.Requirements)
	assert.True(t, task.AllowLateSubmission)

	_, err = f.svcA.CreateTask(ctx, testC5T1KG, testC5T1Admin, CreateTaskReq{
		Title: "非法要求", LearningLink: "班级主题", ClassID: testC5T1Class,
		Frequency: string(domain.TaskFrequencyDaily), StartDate: now.Format("2006-01-02"),
		EndDate: now.AddDate(0, 0, 3).Format("2006-01-02"), Requirements: []string{" "},
	}, "", "")
	assert.Error(t, err, "创建路径也必须拒绝空白提交要求")
}

func TestTaskC5T1AdminRequirementsPointerSemantics(t *testing.T) {
	f := setupC5T1(t)
	ctx := context.Background()
	now := time.Now().In(shanghaiLoc())
	out, err := f.svcA.CreateTask(ctx, testC5T1KG, testC5T1Admin, CreateTaskReq{
		Title: "C5-T1 管理端提交要求", LearningLink: "班级主题", ClassID: testC5T1Class,
		Frequency: string(domain.TaskFrequencyDaily), StartDate: now.Format("2006-01-02"),
		EndDate: now.AddDate(0, 0, 3).Format("2006-01-02"),
	}, "", "")
	require.NoError(t, err)
	taskID := out["id"].(uint64)
	var task domain.ParentTask
	require.NoError(t, f.db.First(&task, taskID).Error)

	initial := []string{"记录一句话", "上传一张照片"}
	update := f.adminUpdateReq(task)
	update.Requirements = &initial
	require.NoError(t, f.svcA.UpdateTask(ctx, testC5T1KG, testC5T1Admin, taskID, update, "", ""))
	require.NoError(t, f.db.First(&task, taskID).Error)
	assert.JSONEq(t, `["记录一句话","上传一张照片"]`, task.Requirements)

	description := "只改说明，不传 requirements"
	update = f.adminUpdateReq(task)
	update.Description = &description
	require.NoError(t, f.svcA.UpdateTask(ctx, testC5T1KG, testC5T1Admin, taskID, update, "", ""))
	require.NoError(t, f.db.First(&task, taskID).Error)
	assert.JSONEq(t, `["记录一句话","上传一张照片"]`, task.Requirements, "省略 requirements 必须保留原值")

	empty := []string{}
	update = f.adminUpdateReq(task)
	update.Requirements = &empty
	require.NoError(t, f.svcA.UpdateTask(ctx, testC5T1KG, testC5T1Admin, taskID, update, "", ""))
	require.NoError(t, f.db.First(&task, taskID).Error)
	assert.JSONEq(t, `[]`, task.Requirements, "空数组必须清空提交要求")

	invalid := []string{"合法要求", "   "}
	update = f.adminUpdateReq(task)
	update.Requirements = &invalid
	assert.Error(t, f.svcA.UpdateTask(ctx, testC5T1KG, testC5T1Admin, taskID, update, "", ""))
	require.NoError(t, f.db.First(&task, taskID).Error)
	assert.JSONEq(t, `[]`, task.Requirements, "非法要求不得部分落库")

	require.NoError(t, f.db.Create(&domain.TaskCheckIn{
		TaskID: taskID, StudentID: testC5T1ChildA, UserID: testC5T1Parent, Date: now, Content: "已有提交",
	}).Error)
	afterSubmission := []string{"提交后仍可维护要求"}
	update = f.adminUpdateReq(task)
	update.Requirements = &afterSubmission
	require.NoError(t, f.svcA.UpdateTask(ctx, testC5T1KG, testC5T1Admin, taskID, update, "", ""))
	require.NoError(t, f.db.First(&task, taskID).Error)
	assert.JSONEq(t, `["提交后仍可维护要求"]`, task.Requirements)
}

func TestTaskC5T1ActivityEndIgnoresUnchangedStructure(t *testing.T) {
	f := setupC5T1(t)
	ctx := context.Background()
	now := time.Now().In(shanghaiLoc())
	out, err := f.svcA.CreateActivity(ctx, testC5T1KG, testC5T1Admin, CreateActivityReq{
		Title: "C5-T1 活动结束", LearningLink: "班级主题", ClassIDs: []uint64{testC5T1Class},
		Frequency: string(domain.TaskFrequencyDaily), StartDate: now.Format("2006-01-02"),
		EndDate: now.AddDate(0, 0, 3).Format("2006-01-02"),
	}, "", "")
	require.NoError(t, err)
	activityID := out["activity_id"].(string)
	var task domain.ParentTask
	require.NoError(t, f.db.Where("activity_id = ?", activityID).First(&task).Error)
	require.NoError(t, f.db.Create(&domain.TaskCheckIn{
		TaskID: task.ID, StudentID: testC5T1ChildA, UserID: testC5T1Parent, Date: now, Content: "活动已有提交",
	}).Error)

	title, learningLink := task.Title, task.LearningLink
	status := int8(0)
	_, err = f.svcA.UpdateActivity(ctx, testC5T1KG, testC5T1Admin, activityID, UpdateActivityReq{
		Title: &title, LearningLink: &learningLink, Status: &status,
	}, "", "")
	require.NoError(t, err, "未变化的标题/学习关联不能挡住整组结束")
	require.NoError(t, f.db.First(&task, task.ID).Error)
	assert.Zero(t, task.Status)
	assert.Equal(t, title, task.Title)
	assert.Equal(t, learningLink, task.LearningLink)
}

func TestTaskC5T1AdminEditFreeze(t *testing.T) {
	f := setupC5T1(t)
	ctx := context.Background()
	loc := shanghaiLoc()
	now := time.Now().In(loc)
	day := func(off int) string { return now.AddDate(0, 0, off).Format("2006-01-02") }
	create := CreateTaskReq{
		Title: "C5-T1 管理端任务", LearningLink: "班级主题", ClassID: testC5T1Class,
		Frequency: string(domain.TaskFrequencyDaily), StartDate: day(0), EndDate: day(3),
		AllowLateSubmission: true,
	}
	out, err := f.svcA.CreateTask(ctx, testC5T1KG, testC5T1Admin, create, "", "")
	require.NoError(t, err)
	taskID := out["id"].(uint64)
	var task domain.ParentTask
	require.NoError(t, f.db.First(&task, taskID).Error)
	assert.True(t, task.AllowLateSubmission)
	adminDetail, err := f.svcA.GetTaskDetail(ctx, testC5T1KG, taskID)
	require.NoError(t, err)
	assert.Equal(t, true, adminDetail["allow_late_submission"])
	adminList, _, _, _, err := f.svcA.ListTasks(ctx, testC5T1KG, pagination.Query{Page: 1, PageSize: 20}, nil, nil)
	require.NoError(t, err)
	require.Len(t, adminList, 1)
	assert.Equal(t, true, adminList[0]["allow_late_submission"])
	assert.Equal(t, []string{}, adminList[0]["requirements"], "管理端列表也必须返回 requirements 数组")

	// 无提交时管理端仍可修改结构字段。
	update := f.adminUpdateReq(task)
	update.Title = "C5-T1 管理端改标题"
	update.LearningLink = "新的学习关联"
	update.Frequency = string(domain.TaskFrequencyWeekly)
	update.StartDate = day(-1)
	target := testC5T1ChildA
	update.TargetStudentID = &target
	require.NoError(t, f.svcA.UpdateTask(ctx, testC5T1KG, testC5T1Admin, taskID, update, "", ""))
	target = 0
	require.NoError(t, f.svcA.UpdateTask(ctx, testC5T1KG, testC5T1Admin, taskID, update, "", ""))
	require.NoError(t, f.db.First(&task, taskID).Error)

	checkin := domain.TaskCheckIn{TaskID: taskID, StudentID: testC5T1ChildA, UserID: testC5T1Parent,
		Date: now, Content: "管理端冻结测试"}
	require.NoError(t, f.db.Create(&checkin).Error)
	before := task
	mutations := map[string]func(*UpdateTaskReq){
		"title":             func(in *UpdateTaskReq) { in.Title = "提交后改标题" },
		"learning_link":     func(in *UpdateTaskReq) { in.LearningLink = "提交后改学习关联" },
		"frequency":         func(in *UpdateTaskReq) { in.Frequency = string(domain.TaskFrequencyDaily) },
		"start_date":        func(in *UpdateTaskReq) { in.StartDate = day(-2) },
		"end_date":          func(in *UpdateTaskReq) { in.EndDate = day(4) },
		"target_student_id": func(in *UpdateTaskReq) { other := testC5T1ChildB; in.TargetStudentID = &other },
	}
	for name, mutate := range mutations {
		t.Run(name, func(t *testing.T) {
			req := f.adminUpdateReq(before)
			mutate(&req)
			assert.ErrorIs(t, f.svcA.UpdateTask(ctx, testC5T1KG, testC5T1Admin, taskID, req, "", ""), ErrTaskStructuralLocked)
			var after domain.ParentTask
			require.NoError(t, f.db.First(&after, taskID).Error)
			assert.Equal(t, before, after)
		})
	}

	description := "提交后更新说明"
	update = f.adminUpdateReq(before)
	update.Description = &description
	allowLate := false
	update.AllowLateSubmission = &allowLate
	status := int8(0)
	update.Status = &status
	require.NoError(t, f.svcA.UpdateTask(ctx, testC5T1KG, testC5T1Admin, taskID, update, "", ""))
	require.NoError(t, f.db.First(&task, taskID).Error)
	assert.Equal(t, description, task.Description)
	assert.False(t, task.AllowLateSubmission)
	assert.Zero(t, task.Status, "有提交后仍可复用管理端状态更新结束任务")
}

func TestTaskC5T1LatePeriodAnchorAcrossEndpoints(t *testing.T) {
	f := setupC5T1(t)
	ctx := context.Background()
	allowLate := true
	today := teacherPortalDay(time.Now())

	for _, frequency := range []domain.TaskFrequency{domain.TaskFrequencyDaily, domain.TaskFrequencyWeekly} {
		t.Run(string(frequency), func(t *testing.T) {
			out, err := f.svcT.CreateTask(ctx, f.tc, TeacherTaskInput{
				Title: "C5-T1 补交周期", LearningLink: "延续班级主题", TargetStudentID: 0,
				Frequency: string(frequency), StartDate: today.AddDate(0, 0, -10).Format("2006-01-02"),
				EndDate:             today.AddDate(0, 0, -1).Format("2006-01-02"),
				AllowLateSubmission: &allowLate, RecognitionRitual: domain.TaskRitualSticker,
			})
			require.NoError(t, err)
			taskID := out["id"].(uint64)

			_, err = f.svcP.CheckinTask(ctx, f.pc, taskID, "截止后补交", 0)
			require.NoError(t, err)
			var checkin domain.TaskCheckIn
			require.NoError(t, f.db.Where("task_id = ? AND student_id = ?", taskID, testC5T1ChildA).First(&checkin).Error)
			assert.True(t, sameTaskDay(checkin.Date, today), "补交日期必须是当前业务日期")

			parentList := c5T1ParentList(t, f, "active")
			require.Contains(t, parentList, taskID)
			parentItem := parentList[taskID]
			assert.Equal(t, true, parentItem["submitted_current_period"])
			assert.Equal(t, true, parentItem["checked_in_today"])
			assert.Equal(t, false, parentItem["responded"])
			parentDetail, err := f.svcP.GetTask(ctx, f.pc, taskID)
			require.NoError(t, err)
			assert.Equal(t, true, parentDetail["submitted_current_period"])

			expectedStart := today
			if frequency == domain.TaskFrequencyWeekly {
				expectedStart = today.AddDate(0, 0, -6)
			}
			teacherList := c5T1TeacherList(t, f, teacherTaskScopeActive)
			require.Contains(t, teacherList, taskID)
			teacherItem := teacherList[taskID]
			assert.Equal(t, expectedStart.Format("2006-01-02"), teacherItem["period_start"])
			assert.Equal(t, today.Format("2006-01-02"), teacherItem["period_end"])
			assert.EqualValues(t, 1, teacherItem["pending_period"])
			teacherDetail, err := f.svcT.GetTask(ctx, f.tc, taskID)
			require.NoError(t, err)
			assert.Equal(t, expectedStart.Format("2006-01-02"), teacherDetail["period_start"])
			assert.Equal(t, today.Format("2006-01-02"), teacherDetail["period_end"])

			batch, err := f.svcT.BatchRespondTask(ctx, f.tc, taskID, domain.TaskRitualSticker, "star", "本周期汇总", 0)
			require.NoError(t, err)
			assert.EqualValues(t, 1, batch["responded_count"])
			var response domain.TaskResponse
			require.NoError(t, f.db.First(&response, batch["id"]).Error)
			require.NotNil(t, response.PeriodStart)
			require.NotNil(t, response.PeriodEnd)
			assert.True(t, sameTaskDay(*response.PeriodStart, expectedStart))
			assert.True(t, sameTaskDay(*response.PeriodEnd, today))

			assert.Equal(t, true, c5T1ParentList(t, f, "active")[taskID]["responded"])
			assert.EqualValues(t, 0, c5T1TeacherList(t, f, teacherTaskScopeActive)[taskID]["pending_period"])
		})
	}
}

func TestTaskC5T1PublicWallBehaviorUnchanged(t *testing.T) {
	f := setupC5T1(t)
	ctx := context.Background()
	allowLate := true
	task := f.createTeacherTask(t, 0, &allowLate, -3, -1)
	require.NoError(t, f.db.Model(&domain.ParentTask{}).Where("id = ?", task.ID).Update("allow_public", true).Error)
	_, err := f.svcP.CheckinTask(ctx, f.pc, task.ID, "补交内容不自动公开", 0)
	require.NoError(t, err)
	var checkin domain.TaskCheckIn
	require.NoError(t, f.db.Where("task_id = ? AND student_id = ?", task.ID, testC5T1ChildA).First(&checkin).Error)

	_, err = f.svcP.RequestPublicCheckin(ctx, f.pc, checkin.ID)
	assert.ErrorIs(t, err, ErrTaskPublicNotAllowed, "补交放宽提交边界，不放宽公开申请的原日期窗口")

	// 即使残留一条已批准状态，公开墙仍按原有 end_date 条件隐藏。
	now := time.Now().In(shanghaiLoc())
	require.NoError(t, f.db.Model(&domain.TaskCheckIn{}).Where("id = ?", checkin.ID).Updates(map[string]any{
		"is_public_requested": true, "public_scope_confirmed": true,
		"public_approved_at": now, "public_approved_by": testC5T1Teacher,
	}).Error)
	wall, err := f.svcP.PublicWall(ctx, f.pc, 1, 20)
	require.NoError(t, err)
	assert.Empty(t, wall["list"], "允许补交不改变公开墙行为")
}

func TestTaskC5T1FixtureCleanupFailureIsReturned(t *testing.T) {
	f := setupC5T1(t)
	sqlDB, err := f.db.DB()
	require.NoError(t, err)
	conn, err := sqlDB.Conn(context.Background())
	require.NoError(t, err)
	isolatedDB, err := gorm.Open(mysql.New(mysql.Config{Conn: conn}), &gorm.Config{})
	require.NoError(t, err)
	require.NoError(t, conn.Close())
	require.Error(t, cleanupC5T1Fixture(isolatedDB), "清理错误必须向上返回，由 setup 的 require.NoError 终止测试")
}

func TestTaskC5T1FixtureCleanupIsRepeatable(t *testing.T) {
	setup := func(t *testing.T) {
		f := setupC5T1(t)
		task := f.createTeacherTask(t, 0, nil, -1, 3)
		_, err := f.svcP.CheckinTask(context.Background(), f.pc, task.ID, "清理回归", 0)
		require.NoError(t, err)
	}
	t.Run("first", setup)
	t.Run("second", setup)
}

func TestTaskC5T1AllowLateSubmissionRoundTrip(t *testing.T) {
	f := setupC5T1(t)
	ctx := context.Background()
	allowLate := true
	task := f.createTeacherTask(t, 0, &allowLate, -3, -1)
	assert.True(t, task.AllowLateSubmission, "创建必须落库补交开关")

	assert.Contains(t, c5T1TeacherList(t, f, teacherTaskScopeActive), task.ID)
	assert.NotContains(t, c5T1TeacherList(t, f, teacherTaskScopeEnded), task.ID)
	teacherDetail, err := f.svcT.GetTask(ctx, f.tc, task.ID)
	require.NoError(t, err)
	assert.Equal(t, true, teacherDetail["allow_late_submission"])

	parentActive := c5T1ParentList(t, f, "active")
	require.Contains(t, parentActive, task.ID)
	assert.Equal(t, true, parentActive[task.ID]["allow_late_submission"])
	assert.EqualValues(t, 1, parentActive[task.ID]["status"])
	parentDetail, err := f.svcP.GetTask(ctx, f.pc, task.ID)
	require.NoError(t, err)
	assert.Equal(t, true, parentDetail["allow_late_submission"])
	assert.EqualValues(t, 1, parentDetail["status"])

	_, err = f.svcP.CheckinTask(ctx, f.pc, task.ID, "截止后补交", 0)
	require.NoError(t, err, "允许补交且未手动结束时，截止后仍可提交")

	// 复用管理端既有编辑/状态更新终止补交，不新增老师结束入口。
	req := f.adminUpdateReq(task)
	status := int8(0)
	req.Status = &status
	require.NoError(t, f.svcA.UpdateTask(ctx, testC5T1KG, testC5T1Admin, task.ID, req, "", ""))
	assert.NotContains(t, c5T1TeacherList(t, f, teacherTaskScopeActive), task.ID)
	assert.Contains(t, c5T1TeacherList(t, f, teacherTaskScopeEnded), task.ID)
	assert.NotContains(t, c5T1ParentList(t, f, "active"), task.ID)
	parentDetail, err = f.svcP.GetTask(ctx, f.pc, task.ID)
	require.NoError(t, err)
	assert.EqualValues(t, 0, parentDetail["status"])

	// 补交开关不能把 status=0 的任务重新开放。
	allowLate = false
	teacherReq := TeacherTaskInput{
		Title: task.Title, LearningLink: task.LearningLink, Frequency: string(task.Frequency),
		StartDate: task.StartDate.Format("2006-01-02"), EndDate: task.EndDate.Format("2006-01-02"),
		AllowLateSubmission: &allowLate,
	}
	require.NoError(t, f.svcT.UpdateTask(ctx, f.tc, task.ID, legacyTeacherUpdateInput(teacherReq)))
	var ended domain.ParentTask
	require.NoError(t, f.db.First(&ended, task.ID).Error)
	assert.Zero(t, ended.Status)
	_, err = f.svcP.CheckinTask(ctx, f.pc, task.ID, "结束后不得补交", 0)
	assert.Error(t, err, "管理端结束后不得再提交")
}

func TestTaskC5T1RecordPredicateMissingStarGoal(t *testing.T) {
	assert.True(t, isC5RecordTask(&domain.ParentTask{
		RecognitionRitual: domain.TaskRitualSticker,
		StarScope:         domain.TaskStarScopeTask,
	}), "Go 零值 star_goal 必须按 0 处理")
	assert.False(t, isC5RecordTask(&domain.ParentTask{
		RecognitionRitual: domain.TaskRitualSticker,
		StarScope:         domain.TaskStarScopeTask,
		StarGoal:          1,
	}))
}

func TestTaskC5T1ParentRecordOnlyFiltersBeforePagination(t *testing.T) {
	f := setupC5T1(t)
	ctx := context.Background()
	now := time.Now().In(shanghaiLoc())
	record := domain.ParentTask{
		KindergartenID: testC5T1KG, ClassID: testC5T1Class, CreatorID: testC5T1Teacher,
		Title: "较旧的记录型任务", Requirements: "[]", Frequency: domain.TaskFrequencyOnce,
		StartDate: now.AddDate(0, 0, -20), EndDate: now.AddDate(0, 0, -10), Status: 1,
		RecognitionRitual: domain.TaskRitualSticker, StarScope: domain.TaskStarScopeTask, StarGoal: 0,
	}
	require.NoError(t, f.db.Create(&record).Error)
	legacy := make([]domain.ParentTask, 0, 50)
	for i := 0; i < 50; i++ {
		legacy = append(legacy, domain.ParentTask{
			KindergartenID: testC5T1KG, ClassID: testC5T1Class, CreatorID: testC5T1Teacher,
			Title: fmt.Sprintf("较新的 legacy 任务 %02d", i), Requirements: "[]", Frequency: domain.TaskFrequencyOnce,
			StartDate: now, EndDate: now.AddDate(0, 0, 10), Status: 1,
			RecognitionRitual: domain.TaskRitualVoice, StarScope: domain.TaskStarScopeTask, StarGoal: 0,
		})
	}
	require.NoError(t, f.db.Create(&legacy).Error)

	unfiltered, err := f.svcP.ListTasksFiltered(ctx, f.pc, ParentTaskListFilter{Scope: "all"}, 2, 50)
	require.NoError(t, err)
	assert.EqualValues(t, 51, unfiltered["total"])
	require.Len(t, unfiltered["list"], 1)
	assert.Equal(t, record.ID, unfiltered["list"].([]map[string]any)[0]["id"], "回归夹具：记录型任务确实位于未过滤分页的 page 2")

	filtered, err := f.svcP.ListTasksFiltered(ctx, f.pc, ParentTaskListFilter{Scope: "all", RecordOnly: true}, 1, 50)
	require.NoError(t, err)
	assert.EqualValues(t, 1, filtered["total"], "record_only 必须在 SQL 分页前过滤")
	require.Len(t, filtered["list"], 1)
	assert.Equal(t, record.ID, filtered["list"].([]map[string]any)[0]["id"], "较旧记录型任务不能因前端丢 legacy 而不可达")
}

func TestAdminTaskEffectiveStatus(t *testing.T) {
	f := setupC5T1(t)
	ctx := context.Background()
	late := true
	expired := f.createTeacherTask(t, 0, nil, -3, -1)
	f.createTeacherTask(t, 0, &late, -3, -1)
	f.createTeacherTask(t, 0, nil, -3, 0)
	closed := f.createTeacherTask(t, 0, &late, -3, 1)
	require.NoError(t, f.db.Model(&closed).Update("status", 0).Error)
	d, err := f.svcA.GetTaskDetail(ctx, testC5T1KG, expired.ID)
	require.NoError(t, err)
	assert.Equal(t, 1, d["status"])
	assert.Equal(t, 0, d["effective_status"])
	for _, status := range []int8{0, 1} {
		rows, total, _, _, err := f.svcA.ListTasks(ctx, testC5T1KG, pagination.Query{Page: 1, PageSize: 20}, nil, &status)
		require.NoError(t, err)
		assert.EqualValues(t, 2, total)
		require.Len(t, rows, 2)
		for _, row := range rows {
			assert.Equal(t, int(status), row["effective_status"])
		}
	}
	now := time.Now().In(shanghaiLoc())
	stats, err := f.svcA.GetTaskStats(ctx, testC5T1KG, now.AddDate(0, 0, -5).Format("2006-01-02"), now.Format("2006-01-02"))
	require.NoError(t, err)
	assert.EqualValues(t, 2, stats["active_tasks"])
	assert.EqualValues(t, 2, stats["completed_tasks"])
}
