package service

import (
	"context"
	"fmt"
	"testing"
	"time"

	"github.com/go-sql-driver/mysql"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"

	"kindergarten-server/internal/auth"
	"kindergarten-server/internal/config"
	"kindergarten-server/internal/domain"
	"kindergarten-server/internal/repository"
)

// 旧共享夹具只建立幼儿关联。专属园补齐已核实的预录，特意不绑定微信身份。
func seedMessageGuardians(t *testing.T, db *gorm.DB, kg uint64, users ...uint64) {
	t.Helper()
	for i, uid := range users {
		role := domain.UserRole{UserID: uid, KindergartenID: &kg, Role: domain.ClientRoleParent}
		profile := domain.ParentProfile{UserID: uid, KindergartenID: kg, Status: 1}
		contact := domain.DedicatedContact{UserID: uid, KindergartenID: kg, Role: domain.ClientRoleParent,
			Phone: fmt.Sprintf("136%08d", i+1), Active: true, Confirmed: true, AuthVersion: 1}
		for _, row := range []any{&role, &profile, &contact} {
			require.NoError(t, db.Create(row).Error)
			t.Cleanup(func() { require.NoError(t, db.Unscoped().Delete(row).Error) })
		}
	}
}

func TestDedicatedTaskNotifyParentStatus(t *testing.T) {
	f := setupContacts(t)
	kg, admin := f.kgA.ID, f.actor.AdminUserID
	const phone = "13600000019"
	child, err := f.students.CreateStudent(f.ctx, kg, admin, studentForm(f.classA.ID, "共读", phone), "", "")
	require.NoError(t, err)
	st, err := f.students.GetStudent(f.ctx, kg, child.ID)
	require.NoError(t, err)
	require.Len(t, st.Parents, 1)
	uid := st.Parents[0].UserID
	// 合法的同角色多园账号，不得因为另一园的资料而漏发，也不能借另一园补权。
	seedMessageGuardians(t, f.db, f.kgB.ID, uid)
	teacher, err := f.teachers.CreateTeacher(f.ctx, kg, admin, teacherForm(f.classA.ID, "13600000020"), "", "")
	require.NoError(t, err)
	msg := repository.NewMessageRepo(f.db)
	svc := NewTeacherPortalService(f.db, nil, nil, msg, nil, nil, config.FaceConfig{})
	tc := &TeacherPortalContext{UserID: teacher.ID, KindergartenID: kg, ClassID: f.classA.ID}
	tasks := NewTaskService(repository.NewTaskRepo(f.db), repository.NewOperationLogRepo(f.db), msg, f.db)
	publish := func(want int) uint64 {
		t.Helper()
		out, err := svc.CreateTask(f.ctx, tc, TeacherTaskInput{Title: "共读", LearningLink: "亲子阅读"})
		require.NoError(t, err)
		assert.Equal(t, want, out["notified_count"])
		assert.Equal(t, 0, out["notify_failed_count"])
		id := out["id"].(uint64)
		detail, err := tasks.GetTaskDetail(f.ctx, kg, id)
		require.NoError(t, err)
		require.NotNil(t, detail["notify_target_count"])
		assert.Equal(t, want, *detail["notify_target_count"].(*int))
		return id
	}
	// 预录且尚未绑定微信的家长能收站内消息。
	before := publish(1)
	checkin := domain.TaskCheckIn{TaskID: before, StudentID: child.ID, UserID: uid, Date: time.Now(), Content: "共读完成"}
	require.NoError(t, f.db.Create(&checkin).Error)
	_, err = f.parents.UpdateParentStatus(f.ctx, kg, admin, uid, UpdateParentStatusReq{Status: 2}, "", "")
	require.NoError(t, err)
	publish(0)
	response, err := svc.RespondTask(f.ctx, tc, before, checkin.ID, "sticker", "star", "收到", 0)
	require.NoError(t, err)
	assert.Equal(t, 0, response["notified_count"])
	assert.Equal(t, 0, response["notify_failed_count"])
	_, err = f.parents.UpdateParentStatus(f.ctx, kg, admin, uid, UpdateParentStatusReq{Status: 1}, "", "")
	require.NoError(t, err)
	publish(0) // 重新启用档案后仍须重新核实联系方式。
	parent, err := f.parents.GetParent(f.ctx, kg, uid)
	require.NoError(t, err)
	require.NoError(t, f.support.ConfirmDedicatedContact(f.ctx, f.actor, domain.ClientRoleParent, uid,
		ConfirmDedicatedContactReq{Phone: phone, AuthVersion: &parent.Contact.AuthVersion, Reason: "records_checked"}))
	after := publish(1)
	scope := domain.MessageScope{KindergartenID: kg, StudentID: child.ID, RequireChild: true}
	list, err := NewMessageService(msg).List(context.Background(), uid, scope, "task", nil, 1, 20)
	require.NoError(t, err)
	require.Len(t, list.List, 2)
	assert.ElementsMatch(t, []uint64{before, after}, []uint64{list.List[0].ReferenceID, list.List[1].ReferenceID})
}

func TestDedicatedTaskNotifyRevokedMessageScope(t *testing.T) {
	f := setupTaskNotifyChannel(t, domain.AppChannelDedicated)
	ctx := context.Background()
	msg := NewMessageService(repository.NewMessageRepo(f.db))
	const uid = testB3ParentA
	scope := domain.MessageScope{KindergartenID: testB3KG, StudentID: testB3StudentA2, RequireChild: true}
	f.createTask(t, scope.StudentID, "第一条")
	f.createTask(t, scope.StudentID, "第二条")
	before := taskMessagesForSibling(t, f, scope.StudentID)
	require.Len(t, before, 2)
	var contact domain.DedicatedContact
	require.NoError(t, f.db.Where("user_id = ?", uid).Take(&contact).Error)
	request := func(version uint64) context.Context {
		return (miniSession{uid: uid, app: LiveMiniapp{KindergartenID: scope.KindergartenID},
			proof: auth.DedicatedSession{Role: domain.ClientRoleParent, ContactID: contact.ID, MemberVersion: version}}).context(ctx)
	}
	original := request(contact.AuthVersion)
	current, err := msg.Get(original, before[0].ID, uid, scope)
	require.NoError(t, err)
	require.NotNil(t, current)

	assertReads := func(requestContext context.Context, want int) {
		t.Helper()
		list, err := msg.List(requestContext, uid, scope, "task", nil, 1, 20)
		require.NoError(t, err)
		require.EqualValues(t, want, list.Total)
		require.Len(t, list.List, want)
		counts, err := msg.UnreadCount(requestContext, uid, scope)
		require.NoError(t, err)
		require.EqualValues(t, want, counts.Total)
		require.EqualValues(t, want, counts.ChildByType["task"])
	}
	assertReads(original, 2)

	// 请求已解析到当前孩子，实际访问前本园取消授权。账号、角色和关系仍在。
	confirm := func(allowed bool) {
		t.Helper()
		require.NoError(t, f.db.Model(&domain.DedicatedContact{}).Where("user_id = ?", uid).
			Updates(map[string]any{"confirmed": allowed, "auth_version": gorm.Expr("auth_version + 1")}).Error)
	}
	confirm(false)
	list, err := msg.List(ctx, uid, scope, "", nil, 1, 20)
	require.NoError(t, err)
	assert.Zero(t, list.Total)
	assert.Empty(t, list.List)
	detail, err := msg.Get(ctx, before[0].ID, uid, scope)
	require.NoError(t, err)
	assert.Nil(t, detail)
	counts, err := msg.UnreadCount(ctx, uid, scope)
	require.NoError(t, err)
	assert.Zero(t, counts.Total)
	mark, err := msg.MarkRead(ctx, before[0].ID, uid, scope)
	require.NoError(t, err)
	assert.Nil(t, mark)
	all, err := msg.MarkAllRead(ctx, uid, scope, "", domain.MessageReadScopeAll)
	require.NoError(t, err)
	assert.Zero(t, all.MarkedCount)

	confirm(true)
	assert.Equal(t, before, taskMessagesForSibling(t, f, scope.StudentID), "撤权期间不能更改历史消息或已读状态")
	stale, err := msg.Get(original, before[0].ID, uid, scope)
	require.NoError(t, err)
	assert.Nil(t, stale, "重新核实不会恢复旧请求的访问权")
	assertReads(original, 0)
	assertReads(request(contact.AuthVersion+2), 2)
	renewed, err := msg.Get(request(contact.AuthVersion+2), before[0].ID, uid, scope)
	require.NoError(t, err)
	assert.Equal(t, current, renewed)
}

// 在义务人数提交后、实际写入前插入另一次已提交的变更，不靠 sleep 卡时序。
func beforeTaskDelivery(t *testing.T, f *b3Fixture, change func() error) {
	t.Helper()
	const key = "test:task_delivery_change"
	called := false
	var changeErr error
	require.NoError(t, f.db.Callback().Update().After("gorm:commit_or_rollback_transaction").Register(key, func(q *gorm.DB) {
		if called || q.Error != nil || q.Statement.Table != "parent_tasks" {
			return
		}
		updates, _ := q.Statement.Dest.(map[string]any)
		if _, ok := updates["notify_target_count"]; !ok {
			return
		}
		called = true
		changeErr = change()
	}))
	t.Cleanup(func() {
		require.NoError(t, f.db.Callback().Update().Remove(key))
		assert.True(t, called)
		assert.NoError(t, changeErr)
	})
}

func TestDedicatedTaskNotifyChangedDuringDelivery(t *testing.T) {
	for _, tc := range []struct {
		name, change  string
		target        uint64
		planned, sent int
	}{
		{"revoked", "UPDATE dedicated_contacts SET confirmed = 0 WHERE user_id = ?", testB3StudentA2, 1, 0},
		{"renewed", "UPDATE dedicated_contacts SET auth_version = auth_version + 2 WHERE user_id = ?", testB3StudentA2, 1, 0},
		{"moved out of class", "UPDATE students SET class_id = ? WHERE id = ?", 0, 3, 2},
		// 只改班级字段、授权版本不变，个体任务仍属原幼儿。真实转班另测。
		{"moved individual with unchanged grant", "UPDATE students SET class_id = ? WHERE id = ?", testB3StudentB, 1, 1},
	} {
		t.Run(tc.name, func(t *testing.T) {
			f := setupTaskNotifyChannel(t, domain.AppChannelDedicated)
			beforeTaskDelivery(t, f, func() error {
				if tc.target == testB3StudentA2 {
					return f.db.Exec(tc.change, testB3ParentA).Error
				}
				return f.db.Exec(tc.change, testB3ClassOther, testB3StudentB).Error
			})
			out := f.createTask(t, tc.target, "投递时复核")
			assert.Equal(t, tc.sent, out["notified_count"])
			assert.Equal(t, 0, out["notify_failed_count"])
			task := f.taskFor(t, out["id"].(uint64))
			require.NotNil(t, task.NotifyTargetCount)
			assert.Equal(t, tc.planned, *task.NotifyTargetCount, "保留已记录的原始义务人数")
			var actual int64
			require.NoError(t, f.db.Model(&domain.Message{}).Where("kindergarten_id = ? AND type = ? AND reference_id = ?",
				testB3KG, domain.MessageTypeTask, task.ID).Count(&actual).Error)
			assert.Equal(t, int64(tc.sent), actual, "不得留下恢复资格后可读的误投行")
		})
	}
}

func TestDedicatedTaskNotifyTransferRenewsGrant(t *testing.T) {
	f := setupTaskNotifyChannel(t, domain.AppChannelDedicated)
	beforeTaskDelivery(t, f, func() error {
		_, err := repository.NewClassRepo(f.db).UpdateStudentsClass(context.Background(), testB3KG,
			testB3Class, testB3ClassOther, []uint64{testB3StudentB})
		return err
	})
	out := f.createTask(t, testB3StudentB, "转班前选中的个体任务")
	var contact domain.DedicatedContact
	require.NoError(t, f.db.Where("kindergarten_id = ? AND user_id = ?", testB3KG, testB3ParentB).Take(&contact).Error)
	require.EqualValues(t, 2, contact.AuthVersion, "真实转班应更新监护人的授权版本")
	task := f.taskFor(t, out["id"].(uint64))
	require.NotNil(t, task.NotifyTargetCount)
	assert.Equal(t, 1, *task.NotifyTargetCount)
	assert.Equal(t, 0, out["notified_count"])
	assert.Equal(t, 0, out["notify_failed_count"])
	assert.Empty(t, f.messagesTo(t, testB3ParentB))
}

func TestDedicatedTaskNotifyLocksGuardianAccountAndRoles(t *testing.T) {
	f := setupTaskNotifyChannel(t, domain.AppChannelDedicated)
	// 另一园可以调整同一账号的角色，不受本园园所锁约束。
	other := domain.Kindergarten{Name: "另一园", AppChannel: domain.AppChannelDedicated}
	require.NoError(t, f.db.Create(&other).Error)
	t.Cleanup(func() { require.NoError(t, f.db.Unscoped().Delete(&other).Error) })
	seedMessageGuardians(t, f.db, other.ID, testB3ParentA)
	var roles []uint64
	require.NoError(t, f.db.Model(&domain.UserRole{}).Where("user_id = ?", testB3ParentA).
		Order("id").Pluck("id", &roles).Error)
	require.Len(t, roles, 2)
	var unrelated domain.UserRole
	require.NoError(t, f.db.Where("user_id = ?", testB3ParentB).Take(&unrelated).Error)

	// 从原连接池另起事务，逐个用主键探测，排除找不到行及连接池超时。
	contend := func(query string, id uint64) error {
		ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
		defer cancel()
		return f.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
			var got uint64
			err := tx.Raw(query+" FOR UPDATE NOWAIT", id).Row().Scan(&got)
			if err == nil && got != id {
				return fmt.Errorf("unexpected locked row %d, want %d", got, id)
			}
			return err
		})
	}
	probe := func() []error {
		return []error{
			contend("SELECT id FROM users WHERE id = ?", testB3ParentA),
			contend("SELECT id FROM user_roles WHERE id = ?", roles[0]),
			contend("SELECT id FROM user_roles WHERE id = ?", roles[1]),
		}
	}
	for _, err := range probe() {
		require.NoError(t, err)
	}
	const hook = "test:task_guardian_locks_before_insert"
	cb := f.db.Callback().Create()
	var attempts int
	var conflicts []error
	var unrelatedErr error
	require.NoError(t, cb.Before("gorm:create").Register(hook, func(q *gorm.DB) {
		if q.Statement.Table == "messages" && q.Error == nil {
			attempts++
			if attempts == 1 {
				conflicts = probe()
				unrelatedErr = contend("SELECT id FROM user_roles WHERE id = ?", unrelated.ID)
			}
		}
	}))
	t.Cleanup(func() { require.NoError(t, cb.Remove(hook)) })
	out := f.createTask(t, testB3StudentA2, "投递期间的全局账号与角色")
	require.Equal(t, 1, attempts)
	require.Equal(t, 1, out["notified_count"])
	require.Equal(t, 0, out["notify_failed_count"])
	require.NoError(t, unrelatedErr, "不应锁住其他账号的角色")
	for _, err := range probe() {
		require.NoError(t, err)
	}
	require.Len(t, conflicts, 3)
	assertLocked := func(row string, err error) {
		t.Helper()
		var busy *mysql.MySQLError
		if assert.ErrorAs(t, err, &busy, "%s must be locked", row) {
			assert.EqualValues(t, 3572, busy.Number, "%s must reject NOWAIT", row)
		}
	}
	assertLocked("account", conflicts[0])
	assertLocked("local role", conflicts[1])
	assertLocked("other garden role", conflicts[2])
}

func TestDedicatedTaskNotifyDeliveryDedupe(t *testing.T) {
	for _, channel := range []string{domain.AppChannelDedicated, domain.AppChannelShared} {
		t.Run(channel, func(t *testing.T) {
			f := setupTaskNotifyChannel(t, channel)
			beforeTaskDelivery(t, f, func() error {
				var task domain.ParentTask
				if err := f.db.Where("kindergarten_id = ?", testB3KG).Take(&task).Error; err != nil {
					return err
				}
				return f.db.Create(&domain.Message{UserID: testB3ParentA, Context: domain.MessageContextChild,
					KindergartenID: testB3KG, StudentID: testB3StudentA2, ContextSource: domain.MessageContextSourceTask,
					Type: string(domain.MessageTypeTask), ReferenceID: task.ID, Title: "新亲子任务：" + task.Title}).Error
			})
			out := f.createTask(t, testB3StudentA2, "重复投递")
			want := 0
			if channel == domain.AppChannelShared {
				want = 1
			}
			assert.Equal(t, want, out["notified_count"])
			assert.Equal(t, 0, out["notify_failed_count"])
			assert.Len(t, taskMessagesForSibling(t, f, testB3StudentA2), 1)
		})
	}
}

func TestDedicatedTaskNotifySenderGuard(t *testing.T) {
	f := setupTaskNotifyChannel(t, domain.AppChannelDedicated)
	// 只安装生产环境的创建保护，避免修改本包其他用例的读写回调。
	const key = "test:guardian_message_sender"
	cb := f.db.Callback().Create()
	require.NoError(t, cb.Before("gorm:before_create").After("gorm:begin_transaction").Register(key, guardDedicatedCreate))
	t.Cleanup(func() { require.NoError(t, cb.Remove(key)) })
	var contact domain.DedicatedContact
	require.NoError(t, f.db.Where("user_id = ?", testB3ParentA).Take(&contact).Error)
	grant := repository.MessageGuardianGrant{ContactID: contact.ID, MemberVersion: contact.AuthVersion}
	msg := &domain.Message{UserID: testB3ParentA, Type: string(domain.MessageTypeTask),
		Context: domain.MessageContextChild, KindergartenID: testB3KG, StudentID: testB3StudentA2,
		ContextSource: domain.MessageContextSourceTask, Title: "发送老师已失去授权"}
	ctx := (miniSession{uid: testB3Teacher, write: &writeScope{},
		proof: auth.DedicatedSession{Role: domain.ClientRoleTeacher}}).context(context.Background())
	sent, err := repository.NewMessageRepo(f.db).CreateGuardianMessage(ctx, msg, grant, testB3Class)
	assert.ErrorIs(t, err, ErrTokenRevoked)
	assert.ErrorIs(t, DedicatedWriteDenial(ctx), ErrTokenRevoked)
	assert.False(t, sent)
	assert.Empty(t, f.messagesTo(t, testB3ParentA))
}

func TestDedicatedTaskNotifyGuardianGrant(t *testing.T) {
	for _, tc := range []struct{ name, change string }{
		{"deleted account", "UPDATE users SET deleted_at = NOW() WHERE id = ?"},
		{"disabled profile", "UPDATE parent_profiles SET status = 2 WHERE user_id = ?"},
		{"deleted profile", "UPDATE parent_profiles SET deleted_at = NOW() WHERE user_id = ?"},
		{"removed role", "UPDATE user_roles SET deleted_at = NOW() WHERE user_id = ?"},
		{"missing contact", "DELETE FROM dedicated_contacts WHERE user_id = ?"},
		{"unconfirmed contact", "UPDATE dedicated_contacts SET confirmed = 0 WHERE user_id = ?"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			f := setupTaskNotifyChannel(t, domain.AppChannelDedicated)
			require.NoError(t, f.db.Exec(tc.change, testB3CoParentA).Error)
			out := f.createTask(t, testB3StudentA1, "两位监护人")
			assert.Equal(t, 1, out["notified_count"])
			assert.Equal(t, 0, out["notify_failed_count"])
			assert.Len(t, taskMessagesForSibling(t, f, testB3StudentA1), 1)
		})
	}
	kg := testB3KG
	for _, tc := range []struct {
		name, role string
		garden     *uint64
	}{
		{"duplicate parent", "parent", &kg},
		{"mixed role", "teacher", &kg},
		{"unscoped parent", "parent", nil},
	} {
		t.Run(tc.name, func(t *testing.T) {
			f := setupTaskNotifyChannel(t, domain.AppChannelDedicated)
			extra := domain.UserRole{UserID: testB3CoParentA, Role: tc.role, KindergartenID: tc.garden}
			require.NoError(t, f.db.Create(&extra).Error)
			t.Cleanup(func() { require.NoError(t, f.db.Unscoped().Delete(&extra).Error) })
			out := f.createTask(t, testB3StudentA1, "角色冲突")
			assert.Equal(t, 1, out["notified_count"])
			assert.Len(t, taskMessagesForSibling(t, f, testB3StudentA1), 1)
		})
	}
}

func TestDedicatedPickupNotifyCurrentGuardian(t *testing.T) {
	f := newPickupFixture(t, "00:00", testPickupClass)
	db, uid := f.svc.db, f.makeParent(t)
	setChannel := func(channel string) {
		require.NoError(t, db.Model(&domain.Kindergarten{}).Where("id = ?", testPickupKG).Update("app_channel", channel).Error)
	}
	setChannel(domain.AppChannelDedicated)
	t.Cleanup(func() { setChannel(domain.AppChannelShared) })
	seedMessageGuardians(t, db, testPickupKG, uid)
	ctx := context.Background()
	_, err := f.svc.CreatePickupRecord(ctx, f.tc, TeacherPickupInput{StudentID: f.studentID, Type: 1}, domain.PickupMethodManual)
	require.NoError(t, err)
	notify := func(want int) {
		t.Helper()
		out, err := f.svc.NotifyOverdueParents(ctx, f.tc, f.studentID)
		require.NoError(t, err)
		assert.Equal(t, want, out["sent_count"])
		admin, err := newAdminPickupService(f).NotifyOverdueParents(ctx, testPickupKG, f.studentID)
		require.NoError(t, err)
		assert.Equal(t, want, admin["sent_count"])
	}
	notify(1)
	require.NoError(t, db.Model(&domain.DedicatedContact{}).Where("user_id = ?", uid).Update("confirmed", false).Error)
	notify(0)
	_, err = f.svc.CreatePickupRecord(ctx, f.tc, TeacherPickupInput{StudentID: f.studentID, Type: 2,
		IsAuthorizedOverride: true, OverrideName: "临时接送人", Remark: "家长临时委托"}, domain.PickupMethodManual)
	require.NoError(t, err)
	require.NoError(t, db.Model(&domain.DedicatedContact{}).Where("user_id = ?", uid).Update("confirmed", true).Error)
	scope := domain.MessageScope{KindergartenID: testPickupKG, StudentID: f.studentID, RequireChild: true}
	list, err := NewMessageService(repository.NewMessageRepo(db)).List(ctx, uid, scope, "pickup", nil, 1, 20)
	require.NoError(t, err)
	assert.Len(t, list.List, 2, "撤权期间的滞留和接走均不应补发")
}

func TestDedicatedHealthNotifyCurrentGuardian(t *testing.T) {
	for _, tc := range []struct {
		name    string
		profile int8
		want    int
	}{{"active", 1, 1}, {"disabled", 2, 0}} {
		t.Run(tc.name, func(t *testing.T) {
			f := newHealthFixture(t)
			require.NoError(t, f.db.Model(&domain.Kindergarten{}).Where("id = ?", hcTestKG).
				Update("app_channel", domain.AppChannelDedicated).Error)
			seedMessageGuardians(t, f.db, hcTestKG, hcTestParent)
			require.NoError(t, f.db.Model(&domain.ParentProfile{}).Where("user_id = ?", hcTestParent).Update("status", tc.profile).Error)
			result, err := f.svc.SubmitCheck(context.Background(), hcTestKG, hcTestDoctor, hcTestCheck,
				SubmitHealthCheckReq{OverallStatus: int8(domain.HealthOverallObserve)})
			require.NoError(t, err)
			assert.Equal(t, tc.want, result.NotifiedCount)
			assert.Equal(t, 0, result.NotifyFailedCount)
		})
	}
}

func TestDedicatedHealthNotifyDoesNotFollowTransfer(t *testing.T) {
	f := newHealthFixture(t)
	db := f.db.Begin()
	require.NoError(t, db.Error)
	t.Cleanup(func() { require.NoError(t, db.Rollback().Error) })
	require.NoError(t, db.Model(&domain.Kindergarten{}).Where("id = ?", hcTestKG).
		Update("app_channel", domain.AppChannelDedicated).Error)
	other := domain.Kindergarten{Name: "转入园", AppChannel: domain.AppChannelDedicated}
	require.NoError(t, db.Create(&other).Error)
	class := domain.Class{KindergartenID: other.ID, Name: "转入班", Status: 1}
	require.NoError(t, db.Create(&class).Error)
	seedMessageGuardians(t, db, other.ID, hcTestParent)
	require.NoError(t, db.Model(&domain.Student{}).Where("id = ?", hcTestStudent).
		Updates(map[string]any{"kindergarten_id": other.ID, "class_id": class.ID}).Error)

	// 即使新园已有有效预录，原园的晨检记录也不能投给新园家长。
	svc := (&healthFixture{db: db}).withPolicy(HealthPolicy{FeverThreshold: DefaultFeverThreshold})
	result, err := svc.SubmitCheck(context.Background(), hcTestKG, hcTestDoctor, hcTestCheck,
		SubmitHealthCheckReq{OverallStatus: int8(domain.HealthOverallObserve)})
	require.NoError(t, err)
	assert.Zero(t, result.NotifiedCount)
	assert.Zero(t, result.NotifyFailedCount)
}
