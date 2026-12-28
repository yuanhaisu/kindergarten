package service

import (
	"context"
	"encoding/json"
	"errors"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"

	"kindergarten-server/internal/domain"
)

// 覆盖家长侧「今日接走人指定」与「凭证绑人」（spec 4+5 场景），
// 以及 ListPickupRecords 的 is_abnormal 修漂移。真 DB 跑，复用 teacher_pickup_create_test.go 的 fixture。

type parentPickupFixture struct {
	pf        *pickupFixture
	svc       *ParentPortalService
	pc        *ParentPortalContext
	studentID uint64
}

type qrResult struct {
	resp map[string]any
	err  error
}

func newParentPickupFixture(t *testing.T, deadline string, classID uint64) *parentPickupFixture {
	t.Helper()
	pf := newPickupFixture(t, deadline, classID)
	svc := NewParentPortalService(pf.svc.db, nil, nil, nil, nil, pf.svc.pickup, nil, nil)
	st := &domain.Student{
		SoftDeleteModel: domain.SoftDeleteModel{BaseModel: domain.BaseModel{ID: pf.studentID}},
		KindergartenID:  testPickupKG,
		ClassID:         classID,
		Name:            "测试学生",
		Avatar:          "https://cdn.example.com/student/1.jpg",
		Status:          1,
	}
	pc := &ParentPortalContext{
		UserID:         880001,
		KindergartenID: testPickupKG,
		CurrentStudent: st,
		Students:       []domain.Student{*st},
	}
	return &parentPickupFixture{pf: pf, svc: svc, pc: pc, studentID: pf.studentID}
}

// ==================== 指定今日接走人（4 场景）====================

// TC-NEW-PKU-001 指定成功
func TestDesignate_Success(t *testing.T) {
	f := newParentPickupFixture(t, "00:00", testPickupClass)
	authID := f.pf.makeAuthorization(t, "奶奶（张三）", 1, 1, nil)

	resp, err := f.svc.DesignatePickupPerson(ctx(), f.pc, DesignatePickupInput{AuthorizationID: authID})
	require.NoError(t, err, "指定有效授权人必须成功")

	assert.Equal(t, authID, resp["authorization_id"])
	person, ok := resp["person"].(map[string]any)
	require.True(t, ok, "应回显接走人")
	assert.Equal(t, "奶奶（张三）", person["name"])

	// 落库：指定记录存在且绑对人
	desig, err := f.pf.svc.pickup.FindDailyDesignation(ctx(), f.studentID, time.Now())
	require.NoError(t, err)
	require.NotNil(t, desig, "指定记录必须落库")
	assert.Equal(t, authID, desig.AuthorizationID)
}

// TC-NEW-PKU-002 指定未审核通过者被拒
func TestDesignate_RejectsUnreviewed(t *testing.T) {
	f := newParentPickupFixture(t, "00:00", testPickupClass)
	// review_status=0 待审核
	authID := f.pf.makeAuthorization(t, "奶奶（张三）", 0, 1, nil)

	_, err := f.svc.DesignatePickupPerson(ctx(), f.pc, DesignatePickupInput{AuthorizationID: authID})
	assert.ErrorIs(t, err, ErrParentForbidden, "未审核通过者必须被拒")

	desig, err := f.pf.svc.pickup.FindDailyDesignation(ctx(), f.studentID, time.Now())
	require.NoError(t, err)
	assert.Nil(t, desig, "被拒后不得产生指定记录")
}

// TC-NEW-PKU-003 指定已撤销或已过期者被拒
func TestDesignate_RejectsRevokedOrExpired(t *testing.T) {
	f := newParentPickupFixture(t, "00:00", testPickupClass)

	// 已撤销 status=0
	revoked := f.pf.makeAuthorization(t, "奶奶（张三）", 1, 0, nil)
	_, err := f.svc.DesignatePickupPerson(ctx(), f.pc, DesignatePickupInput{AuthorizationID: revoked})
	assert.ErrorIs(t, err, ErrParentForbidden, "已撤销必须被拒")

	// 已过期
	past := time.Now().Add(-time.Hour)
	expired := f.pf.makeAuthorization(t, "爷爷（李四）", 1, 1, &past)
	_, err = f.svc.DesignatePickupPerson(ctx(), f.pc, DesignatePickupInput{AuthorizationID: expired})
	assert.ErrorIs(t, err, ErrParentForbidden, "已过期必须被拒")
}

// TC-NEW-PKU-004 重复指定覆盖旧值
func TestDesignate_Overrides(t *testing.T) {
	f := newParentPickupFixture(t, "00:00", testPickupClass)
	a := f.pf.makeAuthorization(t, "奶奶（张三）", 1, 1, nil)
	b := f.pf.makeAuthorization(t, "爷爷（李四）", 1, 1, nil)

	// 先指定 A 并取码
	_, err := f.svc.DesignatePickupPerson(ctx(), f.pc, DesignatePickupInput{AuthorizationID: a})
	require.NoError(t, err)
	qr1, err := f.svc.GetQRCode(ctx(), f.pc)
	require.NoError(t, err)
	require.NotEmpty(t, qr1["qr_code"])

	// 改指定为 B
	_, err = f.svc.DesignatePickupPerson(ctx(), f.pc, DesignatePickupInput{AuthorizationID: b})
	require.NoError(t, err)

	desig, err := f.pf.svc.pickup.FindDailyDesignation(ctx(), f.studentID, time.Now())
	require.NoError(t, err)
	require.NotNil(t, desig)
	assert.Equal(t, b, desig.AuthorizationID, "指定必须被覆盖为后者")

	// 旧凭证必须失效（绑的是 A）
	var oldQR domain.PickupQRCode
	require.NoError(t, f.pf.svc.db.Where("code = ?", qr1["qr_code"]).First(&oldQR).Error)
	assert.False(t, oldQR.IsActive, "换人后旧凭证必须作废")

	// 新码应绑 B
	qr2, err := f.svc.GetQRCode(ctx(), f.pc)
	require.NoError(t, err)
	person := qr2["person"].(map[string]any)
	assert.Equal(t, "爷爷（李四）", person["name"], "新凭证应绑新指定的接走人")
}

// TC-NEW-PKU-005 已接走终态后不得覆盖当日指定
func TestDesignate_RejectsAfterPickup(t *testing.T) {
	f := newParentPickupFixture(t, "00:00", testPickupClass)
	authID := f.pf.makeAuthorization(t, "奶奶（张三）", 1, 1, nil)

	_, err := f.pf.svc.CreatePickupRecord(ctx(), f.pf.tc, TeacherPickupInput{
		StudentID: f.studentID, Type: 1,
	}, domain.PickupMethodManual)
	require.NoError(t, err)
	_, err = f.pf.svc.CreatePickupRecord(ctx(), f.pf.tc, TeacherPickupInput{
		StudentID: f.studentID, Type: 2, AuthorizationID: &authID,
	}, domain.PickupMethodManual)
	require.NoError(t, err)

	_, err = f.svc.DesignatePickupPerson(ctx(), f.pc, DesignatePickupInput{AuthorizationID: authID})
	assert.ErrorIs(t, err, ErrParentPickupCompleted, "已接走后不得再覆盖当日指定")

	desig, err := f.pf.svc.pickup.FindDailyDesignation(ctx(), f.studentID, time.Now())
	require.NoError(t, err)
	assert.Nil(t, desig, "被拒后不得产生或覆盖指定记录")
}

func TestDesignate_PickedUpTakesPrecedenceOverInvalidAuthorization(t *testing.T) {
	for _, tc := range []struct {
		name   string
		revoke bool
		delete bool
	}{
		{name: "revoked", revoke: true},
		{name: "deleted", delete: true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			f := newParentPickupFixture(t, "00:00", testPickupClass)
			authID := f.pf.makeAuthorization(t, "奶奶（张三）", 1, 1, nil)

			_, err := f.pf.svc.CreatePickupRecord(ctx(), f.pf.tc, TeacherPickupInput{
				StudentID: f.studentID, Type: 1,
			}, domain.PickupMethodManual)
			require.NoError(t, err)
			_, err = f.pf.svc.CreatePickupRecord(ctx(), f.pf.tc, TeacherPickupInput{
				StudentID: f.studentID, Type: 2, AuthorizationID: &authID,
			}, domain.PickupMethodManual)
			require.NoError(t, err)

			if tc.revoke {
				require.NoError(t, f.pf.svc.db.Model(&domain.PickupAuthorization{}).
					Where("id = ?", authID).Update("status", 0).Error)
			}
			if tc.delete {
				require.NoError(t, f.pf.svc.db.Where("id = ?", authID).
					Delete(&domain.PickupAuthorization{}).Error)
			}

			_, err = f.svc.DesignatePickupPerson(ctx(), f.pc, DesignatePickupInput{AuthorizationID: authID})
			assert.ErrorIs(t, err, ErrParentPickupCompleted, "已接走终态必须优先于授权失效")
		})
	}
}

func TestDesignate_SerializesWithConcurrentPickup(t *testing.T) {
	f := newParentPickupFixture(t, "00:00", testPickupClass)
	authID := f.pf.makeAuthorization(t, "奶奶（张三）", 1, 1, nil)

	_, err := f.pf.svc.CreatePickupRecord(ctx(), f.pf.tc, TeacherPickupInput{
		StudentID: f.studentID, Type: 1,
	}, domain.PickupMethodManual)
	require.NoError(t, err)

	// 先锁住学生行，模拟老师接走事务已进入关键区。designate 必须等待，
	// 锁释放后重新看到接走记录并拒绝，而不是把指定写进终态之后。
	tx := f.pf.svc.db.Begin()
	require.NoError(t, tx.Error)
	t.Cleanup(func() { _ = tx.Rollback().Error })
	require.NoError(t, tx.Exec("SELECT id FROM students WHERE id = ? FOR UPDATE", f.studentID).Error)

	done := make(chan error, 1)
	go func() {
		_, completed, err := f.pf.svc.pickup.DesignateDailyUnlessPickedUp(
			ctx(), testPickupKG, f.studentID, authID, time.Now,
		)
		if err == nil && !completed {
			err = errors.New("expected concurrent pickup to block designation")
		}
		done <- err
	}()

	select {
	case err := <-done:
		t.Fatalf("designate 应在学生行锁释放前等待，却提前返回: %v", err)
	case <-time.After(150 * time.Millisecond):
	}

	now := time.Now()
	require.NoError(t, tx.Create(&domain.PickupRecord{
		KindergartenID: testPickupKG,
		ClassID:        testPickupClass,
		StudentID:      f.studentID,
		Date:           now,
		Type:           domain.PickupTypePickUp,
		Method:         domain.PickupMethodManual,
		PickupPersonID: &authID,
		OperatorID:     testPickupOperatorID,
		RecordedAt:     now,
	}).Error)
	require.NoError(t, tx.Commit().Error)

	err = <-done
	assert.NoError(t, err, "并发接走提交后 designate 必须返回 completed=true")
}

func TestDesignate_RetriesNewBusinessDayAfterMidnight(t *testing.T) {
	f := newParentPickupFixture(t, "00:00", testPickupClass)
	authID := f.pf.makeAuthorization(t, "奶奶（张三）", 1, 1, nil)
	loc := shanghaiLoc()
	yesterday := time.Date(2026, 12, 8, 23, 59, 59, 0, loc)
	today := time.Date(2026, 12, 9, 0, 0, 1, 0, loc)
	require.NoError(t, f.pf.svc.pickup.UpsertDailyDesignation(ctx(), testPickupKG, f.studentID, authID, yesterday))

	var clock atomic.Value
	clock.Store(yesterday)
	f.svc.pickupClock = func() time.Time { return clock.Load().(time.Time) }

	tx := f.pf.svc.db.Begin()
	require.NoError(t, tx.Error)
	t.Cleanup(func() { _ = tx.Rollback().Error })
	require.NoError(t, tx.Exec("SELECT id FROM pickup_daily_designations WHERE student_id = ? AND date = ? FOR UPDATE",
		f.studentID, yesterday.Format("2006-01-02")).Error)

	done := make(chan error, 1)
	go func() {
		_, err := f.svc.DesignatePickupPerson(ctx(), f.pc, DesignatePickupInput{AuthorizationID: authID})
		done <- err
	}()
	select {
	case err := <-done:
		t.Fatalf("指定应在昨日指定行锁释放前等待，却提前返回: %v", err)
	case <-time.After(150 * time.Millisecond):
	}

	clock.Store(today)
	require.NoError(t, tx.Commit().Error)
	require.NoError(t, <-done)

	desig, err := f.pf.svc.pickup.FindDailyDesignation(ctx(), f.studentID, today)
	require.NoError(t, err)
	require.NotNil(t, desig, "跨午夜后必须写入新业务日")
	assert.Equal(t, today.Format("2006-01-02"), desig.Date.Format("2006-01-02"))
	assert.Equal(t, authID, desig.AuthorizationID)
}

func TestQRCode_RetriesNewBusinessDayAfterMidnight(t *testing.T) {
	f := newParentPickupFixture(t, "00:00", testPickupClass)
	authID := f.pf.makeAuthorization(t, "奶奶（张三）", 1, 1, nil)
	loc := shanghaiLoc()
	yesterday := time.Date(2026, 12, 8, 23, 59, 59, 0, loc)
	today := time.Date(2026, 12, 9, 0, 0, 1, 0, loc)
	require.NoError(t, f.pf.svc.pickup.UpsertDailyDesignation(ctx(), testPickupKG, f.studentID, authID, yesterday))
	require.NoError(t, f.pf.svc.db.Create(&domain.PickupDailyDesignation{
		KindergartenID: testPickupKG, StudentID: f.studentID, AuthorizationID: authID, Date: today,
	}).Error)

	var clock atomic.Value
	clock.Store(yesterday)
	f.svc.pickupClock = func() time.Time { return clock.Load().(time.Time) }

	tx := f.pf.svc.db.Begin()
	require.NoError(t, tx.Error)
	t.Cleanup(func() { _ = tx.Rollback().Error })
	require.NoError(t, tx.Exec("SELECT id FROM pickup_authorizations WHERE id = ? FOR UPDATE", authID).Error)

	done := make(chan qrResult, 1)
	go func() {
		resp, err := f.svc.GetQRCode(ctx(), f.pc)
		done <- qrResult{resp: resp, err: err}
	}()
	select {
	case result := <-done:
		t.Fatalf("取码应在授权行锁释放前等待，却提前返回: resp=%v err=%v", result.resp, result.err)
	case <-time.After(150 * time.Millisecond):
	}

	clock.Store(today)
	require.NoError(t, tx.Commit().Error)

	result := <-done
	require.NoError(t, result.err)
	assert.Equal(t, "active", result.resp["state"])
	code, _ := result.resp["qr_code"].(string)
	require.NotEmpty(t, code)
	var qr domain.PickupQRCode
	require.NoError(t, f.pf.svc.db.Where("code = ?", code).First(&qr).Error)
	assert.Equal(t, today.Format("2006-01-02"), qr.ExpireAt.In(loc).Format("2006-01-02"), "跨午夜后必须签发新业务日的码")
}

// TC-NEW-PKU-006 取码与并发换指定串行化，不保留旧接走人的 active 凭证
func TestQRCode_SerializesWithDesignationChange(t *testing.T) {
	f := newParentPickupFixture(t, "00:00", testPickupClass)
	authA := f.pf.makeAuthorization(t, "奶奶（张三）", 1, 1, nil)
	authB := f.pf.makeAuthorization(t, "爷爷（李四）", 1, 1, nil)
	_, err := f.svc.DesignatePickupPerson(ctx(), f.pc, DesignatePickupInput{AuthorizationID: authA})
	require.NoError(t, err)

	// 锁住学生行并更换指定，模拟 GetQRCode 与 designate 的交错。
	// GetQRCode 必须等待锁释放，并在锁内重读到新指定 B。
	tx := f.pf.svc.db.Begin()
	require.NoError(t, tx.Error)
	t.Cleanup(func() { _ = tx.Rollback().Error })
	require.NoError(t, tx.Exec("SELECT id FROM students WHERE id = ? FOR UPDATE", f.studentID).Error)

	type qrResult struct {
		resp map[string]any
		err  error
	}
	done := make(chan qrResult, 1)
	go func() {
		resp, err := f.svc.GetQRCode(ctx(), f.pc)
		done <- qrResult{resp: resp, err: err}
	}()

	select {
	case result := <-done:
		t.Fatalf("GetQRCode 应在学生行锁释放前等待，却提前返回: resp=%v err=%v", result.resp, result.err)
	case <-time.After(150 * time.Millisecond):
	}

	require.NoError(t, tx.Model(&domain.PickupDailyDesignation{}).
		Where("student_id = ? AND date = ?", f.studentID, time.Now().Format("2006-01-02")).
		Update("authorization_id", authB).Error)
	require.NoError(t, tx.Commit().Error)

	result := <-done
	require.NoError(t, result.err)
	assert.Equal(t, "active", result.resp["state"])
	person, ok := result.resp["person"].(map[string]any)
	require.True(t, ok)
	assert.Equal(t, "爷爷（李四）", person["name"], "并发换指定后不得返回旧接走人的凭证")

	qr, err := f.pf.svc.pickup.FindActiveQRCodeByStudent(ctx(), f.studentID)
	require.NoError(t, err)
	require.NotNil(t, qr)
	assert.Equal(t, authB, qr.AuthorizationID, "active 凭证必须绑定锁内重读到的新指定")
}

func TestDesignate_RejectsAuthorizationRevokedBeforeLock(t *testing.T) {
	f := newParentPickupFixture(t, "00:00", testPickupClass)
	authID := f.pf.makeAuthorization(t, "奶奶（张三）", 1, 1, nil)

	// 先锁住授权行，再发起指定。指定必须等待锁释放，并重读已被撤销的授权，
	// 而不是使用事务外读到的旧快照成功落库。
	tx := f.pf.svc.db.Begin()
	require.NoError(t, tx.Error)
	t.Cleanup(func() { _ = tx.Rollback().Error })
	require.NoError(t, tx.Exec("SELECT id FROM pickup_authorizations WHERE id = ? FOR UPDATE", authID).Error)

	done := make(chan error, 1)
	go func() {
		_, err := f.svc.DesignatePickupPerson(ctx(), f.pc, DesignatePickupInput{AuthorizationID: authID})
		done <- err
	}()

	select {
	case err := <-done:
		t.Fatalf("designate 应在授权行锁释放前等待，却提前返回: %v", err)
	case <-time.After(150 * time.Millisecond):
	}

	require.NoError(t, tx.Model(&domain.PickupAuthorization{}).
		Where("id = ?", authID).Update("status", 0).Error)
	require.NoError(t, tx.Commit().Error)

	err := <-done
	assert.ErrorIs(t, err, ErrParentForbidden, "并发撤销授权后指定必须被拒")
	desig, err := f.pf.svc.pickup.FindDailyDesignation(ctx(), f.studentID, time.Now())
	require.NoError(t, err)
	assert.Nil(t, desig, "被拒后不得留下失效授权人的指定")
}

func TestDesignate_RevivesSoftDeletedDesignation(t *testing.T) {
	f := newParentPickupFixture(t, "00:00", testPickupClass)
	authA := f.pf.makeAuthorization(t, "奶奶（张三）", 1, 1, nil)
	authB := f.pf.makeAuthorization(t, "爷爷（李四）", 1, 1, nil)
	_, err := f.svc.DesignatePickupPerson(ctx(), f.pc, DesignatePickupInput{AuthorizationID: authA})
	require.NoError(t, err)

	// BaseModel 允许软删指定行；唯一键仍由该行占用。
	require.NoError(t, f.pf.svc.db.Where("student_id = ? AND date = ?", f.studentID, time.Now().Format("2006-01-02")).
		Delete(&domain.PickupDailyDesignation{}).Error)
	_, err = f.svc.DesignatePickupPerson(ctx(), f.pc, DesignatePickupInput{AuthorizationID: authB})
	require.NoError(t, err)

	desig, err := f.pf.svc.pickup.FindDailyDesignation(ctx(), f.studentID, time.Now())
	require.NoError(t, err)
	require.NotNil(t, desig, "upsert 必须复活软删指定行")
	assert.False(t, desig.DeletedAt.Valid, "复活后 deleted_at 必须为空")
	assert.Equal(t, authB, desig.AuthorizationID)
}

func TestDesignate_SerializesWithConcurrentDesignationDelete(t *testing.T) {
	f := newParentPickupFixture(t, "00:00", testPickupClass)
	authA := f.pf.makeAuthorization(t, "奶奶（张三）", 1, 1, nil)
	authB := f.pf.makeAuthorization(t, "爷爷（李四）", 1, 1, nil)
	_, err := f.svc.DesignatePickupPerson(ctx(), f.pc, DesignatePickupInput{AuthorizationID: authA})
	require.NoError(t, err)

	// 指定事务先读到旧指定行；删除级联随后硬删该行。指定必须通过原子 upsert
	// 在缺失时插入，不能按旧主键 UPDATE 0 行却返回成功。
	tx := f.pf.svc.db.Begin()
	require.NoError(t, tx.Error)
	t.Cleanup(func() { _ = tx.Rollback().Error })
	require.NoError(t, tx.Exec("SELECT id FROM pickup_daily_designations WHERE student_id = ? AND date = ? FOR UPDATE",
		f.studentID, time.Now().Format("2006-01-02")).Error)

	done := make(chan error, 1)
	go func() {
		_, err := f.svc.DesignatePickupPerson(ctx(), f.pc, DesignatePickupInput{AuthorizationID: authB})
		done <- err
	}()

	select {
	case err := <-done:
		t.Fatalf("designate 应在指定行锁释放前等待，却提前返回: %v", err)
	case <-time.After(150 * time.Millisecond):
	}

	require.NoError(t, tx.Unscoped().
		Where("student_id = ? AND date = ?", f.studentID, time.Now().Format("2006-01-02")).
		Delete(&domain.PickupDailyDesignation{}).Error)
	require.NoError(t, tx.Commit().Error)

	require.NoError(t, <-done, "并发硬删后指定 B 必须重新插入并成功")
	desig, err := f.pf.svc.pickup.FindDailyDesignation(ctx(), f.studentID, time.Now())
	require.NoError(t, err)
	require.NotNil(t, desig, "不得出现 API 成功但指定行丢失")
	assert.Equal(t, authB, desig.AuthorizationID)
}

func TestDesignate_RejectsAuthorizationExpiredWhileWaiting(t *testing.T) {
	f := newParentPickupFixture(t, "00:00", testPickupClass)
	expires := time.Now().Add(500 * time.Millisecond)
	authID := f.pf.makeAuthorization(t, "奶奶（张三）", 1, 1, &expires)

	tx := f.pf.svc.db.Begin()
	require.NoError(t, tx.Error)
	t.Cleanup(func() { _ = tx.Rollback().Error })
	require.NoError(t, tx.Exec("SELECT id FROM pickup_authorizations WHERE id = ? FOR UPDATE", authID).Error)

	done := make(chan error, 1)
	go func() {
		_, err := f.svc.DesignatePickupPerson(ctx(), f.pc, DesignatePickupInput{AuthorizationID: authID})
		done <- err
	}()

	time.Sleep(800 * time.Millisecond)
	require.NoError(t, tx.Commit().Error)

	err := <-done
	assert.ErrorIs(t, err, ErrParentForbidden, "锁等待期间过期后必须按锁内当前时间拒绝")
	desig, err := f.pf.svc.pickup.FindDailyDesignation(ctx(), f.studentID, time.Now())
	require.NoError(t, err)
	assert.Nil(t, desig)
}

func TestDesignate_RejectsAuthorizationExpiredWhileWaitingOnDesignationRow(t *testing.T) {
	f := newParentPickupFixture(t, "00:00", testPickupClass)
	authID := f.pf.makeAuthorization(t, "奶奶（张三）", 1, 1, nil)
	_, err := f.svc.DesignatePickupPerson(ctx(), f.pc, DesignatePickupInput{AuthorizationID: authID})
	require.NoError(t, err)
	require.NoError(t, f.pf.svc.db.Model(&domain.PickupAuthorization{}).
		Where("id = ?", authID).Update("expire_at", time.Now().Add(500*time.Millisecond)).Error)

	tx := f.pf.svc.db.Begin()
	require.NoError(t, tx.Error)
	t.Cleanup(func() { _ = tx.Rollback().Error })
	require.NoError(t, tx.Exec("SELECT id FROM pickup_daily_designations WHERE student_id = ? AND date = ? FOR UPDATE",
		f.studentID, time.Now().Format("2006-01-02")).Error)

	done := make(chan error, 1)
	go func() {
		_, err := f.svc.DesignatePickupPerson(ctx(), f.pc, DesignatePickupInput{AuthorizationID: authID})
		done <- err
	}()

	select {
	case err := <-done:
		t.Fatalf("designate 应在指定行锁释放前等待，却提前返回: %v", err)
	case <-time.After(150 * time.Millisecond):
	}

	time.Sleep(800 * time.Millisecond)
	require.NoError(t, tx.Commit().Error)

	err = <-done
	assert.ErrorIs(t, err, ErrParentForbidden, "指定行锁等待期间授权过期后必须按拿锁时间拒绝")
}

func TestPickupScan_RejectsAuthorizationExpiredWhileWaitingOnDesignationRow(t *testing.T) {
	f := newParentPickupFixture(t, "00:00", testPickupClass)
	authID := f.pf.makeAuthorization(t, "奶奶（张三）", 1, 1, nil)
	_, err := f.svc.DesignatePickupPerson(ctx(), f.pc, DesignatePickupInput{AuthorizationID: authID})
	require.NoError(t, err)
	_, err = f.pf.svc.CreatePickupRecord(ctx(), f.pf.tc, TeacherPickupInput{
		StudentID: f.studentID, Type: 1,
	}, domain.PickupMethodManual)
	require.NoError(t, err)
	qr, err := f.svc.GetQRCode(ctx(), f.pc)
	require.NoError(t, err)
	code, _ := qr["qr_code"].(string)
	require.NotEmpty(t, code)
	require.NoError(t, f.pf.svc.db.Model(&domain.PickupAuthorization{}).
		Where("id = ?", authID).Update("expire_at", time.Now().Add(500*time.Millisecond)).Error)

	tx := f.pf.svc.db.Begin()
	require.NoError(t, tx.Error)
	t.Cleanup(func() { _ = tx.Rollback().Error })
	require.NoError(t, tx.Exec("SELECT id FROM pickup_daily_designations WHERE student_id = ? AND date = ? FOR UPDATE",
		f.studentID, time.Now().Format("2006-01-02")).Error)

	done := make(chan error, 1)
	go func() {
		_, err := f.pf.svc.CreatePickupRecord(ctx(), f.pf.tc, TeacherPickupInput{
			QRCode: code,
		}, domain.PickupMethodScan)
		done <- err
	}()

	select {
	case err := <-done:
		t.Fatalf("扫码应在指定行锁释放前等待，却提前返回: %v", err)
	case <-time.After(150 * time.Millisecond):
	}
	time.Sleep(800 * time.Millisecond)
	require.NoError(t, tx.Commit().Error)

	err = <-done
	assert.ErrorIs(t, err, ErrTeacherAuthorizationInvalid, "指定行锁等待期间授权过期后必须拒绝")
	var count int64
	require.NoError(t, f.pf.svc.db.Model(&domain.PickupRecord{}).
		Where("student_id = ? AND type = ?", f.studentID, domain.PickupTypePickUp).
		Count(&count).Error)
	assert.Zero(t, count)
}

func TestQRCode_DoesNotReuseLegacyActiveCodeAfterManualPickup(t *testing.T) {
	f := newParentPickupFixture(t, "00:00", testPickupClass)
	authID := f.pf.makeAuthorization(t, "奶奶（张三）", 1, 1, nil)
	_, err := f.svc.DesignatePickupPerson(ctx(), f.pc, DesignatePickupInput{AuthorizationID: authID})
	require.NoError(t, err)
	_, err = f.pf.svc.CreatePickupRecord(ctx(), f.pf.tc, TeacherPickupInput{
		StudentID: f.studentID, Type: 1,
	}, domain.PickupMethodManual)
	require.NoError(t, err)
	first, err := f.svc.GetQRCode(ctx(), f.pc)
	require.NoError(t, err)
	oldCode, _ := first["qr_code"].(string)
	require.NotEmpty(t, oldCode)

	_, err = f.pf.svc.CreatePickupRecord(ctx(), f.pf.tc, TeacherPickupInput{
		StudentID: f.studentID, Type: 2, AuthorizationID: &authID,
	}, domain.PickupMethodManual)
	require.NoError(t, err)
	// 模拟旧版手动接走未作废的 active 码。
	require.NoError(t, f.pf.svc.db.Model(&domain.PickupQRCode{}).
		Where("code = ?", oldCode).Update("is_active", true).Error)
	_, err = f.pf.svc.CreatePickupRecord(ctx(), f.pf.tc, TeacherPickupInput{
		StudentID: f.studentID, Type: 1,
	}, domain.PickupMethodManual)
	require.NoError(t, err)

	next, err := f.svc.GetQRCode(ctx(), f.pc)
	require.NoError(t, err)
	require.Equal(t, "active", next["state"])
	assert.NotEqual(t, oldCode, next["qr_code"], "返园后不得复用早于手动接走的遗留 active 码")
}

func TestPickupScan_RejectsLegacyActiveCodeAfterManualPickup(t *testing.T) {
	f := newParentPickupFixture(t, "00:00", testPickupClass)
	authID := f.pf.makeAuthorization(t, "奶奶（张三）", 1, 1, nil)
	_, err := f.svc.DesignatePickupPerson(ctx(), f.pc, DesignatePickupInput{AuthorizationID: authID})
	require.NoError(t, err)
	_, err = f.pf.svc.CreatePickupRecord(ctx(), f.pf.tc, TeacherPickupInput{
		StudentID: f.studentID, Type: 1,
	}, domain.PickupMethodManual)
	require.NoError(t, err)
	first, err := f.svc.GetQRCode(ctx(), f.pc)
	require.NoError(t, err)
	oldCode, _ := first["qr_code"].(string)
	require.NotEmpty(t, oldCode)

	_, err = f.pf.svc.CreatePickupRecord(ctx(), f.pf.tc, TeacherPickupInput{
		StudentID: f.studentID, Type: 2, AuthorizationID: &authID,
	}, domain.PickupMethodManual)
	require.NoError(t, err)
	require.NoError(t, f.pf.svc.db.Model(&domain.PickupQRCode{}).
		Where("code = ?", oldCode).Update("is_active", true).Error)
	_, err = f.pf.svc.CreatePickupRecord(ctx(), f.pf.tc, TeacherPickupInput{
		StudentID: f.studentID, Type: 1,
	}, domain.PickupMethodManual)
	require.NoError(t, err)

	_, err = f.pf.svc.CreatePickupRecord(ctx(), f.pf.tc, TeacherPickupInput{
		QRCode: oldCode,
	}, domain.PickupMethodScan)
	assert.ErrorIs(t, err, ErrTeacherInvalidQRCode, "返园后不得再次使用早于手动接走的遗留 active 码")
}

func TestPickupScan_RejectsLegacyActiveCodeForOldDesignee(t *testing.T) {
	f := newParentPickupFixture(t, "00:00", testPickupClass)
	authA := f.pf.makeAuthorization(t, "奶奶（张三）", 1, 1, nil)
	authB := f.pf.makeAuthorization(t, "爷爷（李四）", 1, 1, nil)
	_, err := f.svc.DesignatePickupPerson(ctx(), f.pc, DesignatePickupInput{AuthorizationID: authA})
	require.NoError(t, err)
	_, err = f.pf.svc.CreatePickupRecord(ctx(), f.pf.tc, TeacherPickupInput{
		StudentID: f.studentID, Type: 1,
	}, domain.PickupMethodManual)
	require.NoError(t, err)
	qrA, err := f.svc.GetQRCode(ctx(), f.pc)
	require.NoError(t, err)
	codeA, _ := qrA["qr_code"].(string)
	require.NotEmpty(t, codeA)

	// 模拟升级前遗留：今日指定已改为 B，但绑定 A 的旧 active 码未清理。
	require.NoError(t, f.pf.svc.db.Model(&domain.PickupDailyDesignation{}).
		Where("student_id = ? AND date = ?", f.studentID, time.Now().Format("2006-01-02")).
		Update("authorization_id", authB).Error)
	now := time.Now()
	require.NoError(t, f.pf.svc.pickup.CreateQRCode(ctx(), &domain.PickupQRCode{
		StudentID:       f.studentID,
		AuthorizationID: authB,
		Code:            "legacy-active-code-b",
		ExpireAt:        time.Date(now.Year(), now.Month(), now.Day(), 23, 59, 59, 0, now.Location()),
		IsActive:        true,
	}))

	_, err = f.pf.svc.CreatePickupRecord(ctx(), f.pf.tc, TeacherPickupInput{
		QRCode: codeA,
	}, domain.PickupMethodScan)
	assert.ErrorIs(t, err, ErrTeacherInvalidQRCode, "旧指定人的遗留 active 码不得接走孩子")
	var count int64
	require.NoError(t, f.pf.svc.db.Model(&domain.PickupRecord{}).
		Where("student_id = ? AND type = ?", f.studentID, domain.PickupTypePickUp).
		Count(&count).Error)
	assert.Zero(t, count)
}

func TestPickupScan_RejectsAuthorizationExpiredWhileWaiting(t *testing.T) {
	f := newParentPickupFixture(t, "00:00", testPickupClass)
	authID := f.pf.makeAuthorization(t, "奶奶（张三）", 1, 1, nil)
	_, err := f.svc.DesignatePickupPerson(ctx(), f.pc, DesignatePickupInput{AuthorizationID: authID})
	require.NoError(t, err)
	_, err = f.pf.svc.CreatePickupRecord(ctx(), f.pf.tc, TeacherPickupInput{
		StudentID: f.studentID, Type: 1,
	}, domain.PickupMethodManual)
	require.NoError(t, err)
	qr, err := f.svc.GetQRCode(ctx(), f.pc)
	require.NoError(t, err)
	code, _ := qr["qr_code"].(string)
	require.NotEmpty(t, code)
	require.NoError(t, f.pf.svc.db.Model(&domain.PickupAuthorization{}).
		Where("id = ?", authID).Update("expire_at", time.Now().Add(500*time.Millisecond)).Error)

	tx := f.pf.svc.db.Begin()
	require.NoError(t, tx.Error)
	t.Cleanup(func() { _ = tx.Rollback().Error })
	require.NoError(t, tx.Exec("SELECT id FROM pickup_authorizations WHERE id = ? FOR UPDATE", authID).Error)

	done := make(chan error, 1)
	go func() {
		_, err := f.pf.svc.CreatePickupRecord(ctx(), f.pf.tc, TeacherPickupInput{
			QRCode: code,
		}, domain.PickupMethodScan)
		done <- err
	}()

	time.Sleep(800 * time.Millisecond)
	require.NoError(t, tx.Commit().Error)

	err = <-done
	assert.ErrorIs(t, err, ErrTeacherAuthorizationInvalid, "扫码等待授权锁期间过期后必须拒绝")
	var count int64
	require.NoError(t, f.pf.svc.db.Model(&domain.PickupRecord{}).
		Where("student_id = ? AND type = ?", f.studentID, domain.PickupTypePickUp).
		Count(&count).Error)
	assert.Zero(t, count)
}

func TestPickupScan_RejectsQRExpiredWhileWaiting(t *testing.T) {
	f := newParentPickupFixture(t, "00:00", testPickupClass)
	authID := f.pf.makeAuthorization(t, "奶奶（张三）", 1, 1, nil)
	_, err := f.svc.DesignatePickupPerson(ctx(), f.pc, DesignatePickupInput{AuthorizationID: authID})
	require.NoError(t, err)
	_, err = f.pf.svc.CreatePickupRecord(ctx(), f.pf.tc, TeacherPickupInput{
		StudentID: f.studentID, Type: 1,
	}, domain.PickupMethodManual)
	require.NoError(t, err)
	qr, err := f.svc.GetQRCode(ctx(), f.pc)
	require.NoError(t, err)
	code, _ := qr["qr_code"].(string)
	require.NotEmpty(t, code)
	require.NoError(t, f.pf.svc.db.Model(&domain.PickupQRCode{}).
		Where("code = ?", code).Update("expire_at", time.Now().Add(500*time.Millisecond)).Error)

	tx := f.pf.svc.db.Begin()
	require.NoError(t, tx.Error)
	t.Cleanup(func() { _ = tx.Rollback().Error })
	require.NoError(t, tx.Exec("SELECT id FROM students WHERE id = ? FOR UPDATE", f.studentID).Error)

	done := make(chan error, 1)
	go func() {
		_, err := f.pf.svc.CreatePickupRecord(ctx(), f.pf.tc, TeacherPickupInput{
			QRCode: code,
		}, domain.PickupMethodScan)
		done <- err
	}()

	time.Sleep(800 * time.Millisecond)
	require.NoError(t, tx.Commit().Error)

	err = <-done
	assert.ErrorIs(t, err, ErrTeacherInvalidQRCode, "扫码等待学生锁期间凭证过期后必须拒绝")
	var count int64
	require.NoError(t, f.pf.svc.db.Model(&domain.PickupRecord{}).
		Where("student_id = ? AND type = ?", f.studentID, domain.PickupTypePickUp).
		Count(&count).Error)
	assert.Zero(t, count)
}

func TestQRCode_RejectsAuthorizationExpiredWhileWaiting(t *testing.T) {
	f := newParentPickupFixture(t, "00:00", testPickupClass)
	authID := f.pf.makeAuthorization(t, "奶奶（张三）", 1, 1, nil)
	_, err := f.svc.DesignatePickupPerson(ctx(), f.pc, DesignatePickupInput{AuthorizationID: authID})
	require.NoError(t, err)
	_, err = f.pf.svc.CreatePickupRecord(ctx(), f.pf.tc, TeacherPickupInput{
		StudentID: f.studentID, Type: 1,
	}, domain.PickupMethodManual)
	require.NoError(t, err)
	require.NoError(t, f.pf.svc.db.Model(&domain.PickupAuthorization{}).
		Where("id = ?", authID).Update("expire_at", time.Now().Add(500*time.Millisecond)).Error)

	tx := f.pf.svc.db.Begin()
	require.NoError(t, tx.Error)
	t.Cleanup(func() { _ = tx.Rollback().Error })
	require.NoError(t, tx.Exec("SELECT id FROM pickup_authorizations WHERE id = ? FOR UPDATE", authID).Error)

	done := make(chan qrResult, 1)
	go func() {
		resp, err := f.svc.GetQRCode(ctx(), f.pc)
		done <- qrResult{resp: resp, err: err}
	}()

	time.Sleep(800 * time.Millisecond)
	require.NoError(t, tx.Commit().Error)

	result := <-done
	require.NoError(t, result.err)
	assert.Equal(t, "auth_invalid", result.resp["state"], "取码等待授权锁期间过期后不得发码")
	assert.Nil(t, result.resp["qr_code"])
}

func TestQRCode_RefreshesTimeAfterAuthorizationLock(t *testing.T) {
	f := newParentPickupFixture(t, "00:00", testPickupClass)
	authID := f.pf.makeAuthorization(t, "奶奶（张三）", 1, 1, nil)
	_, err := f.svc.DesignatePickupPerson(ctx(), f.pc, DesignatePickupInput{AuthorizationID: authID})
	require.NoError(t, err)
	_, err = f.pf.svc.CreatePickupRecord(ctx(), f.pf.tc, TeacherPickupInput{
		StudentID: f.studentID, Type: 1,
	}, domain.PickupMethodManual)
	require.NoError(t, err)
	first, err := f.svc.GetQRCode(ctx(), f.pc)
	require.NoError(t, err)
	oldCode, _ := first["qr_code"].(string)
	require.NotEmpty(t, oldCode)
	require.NoError(t, f.pf.svc.db.Model(&domain.PickupQRCode{}).
		Where("code = ?", oldCode).Update("expire_at", time.Now().Add(500*time.Millisecond)).Error)

	tx := f.pf.svc.db.Begin()
	require.NoError(t, tx.Error)
	t.Cleanup(func() { _ = tx.Rollback().Error })
	require.NoError(t, tx.Exec("SELECT id FROM pickup_authorizations WHERE id = ? FOR UPDATE", authID).Error)

	done := make(chan qrResult, 1)
	go func() {
		resp, err := f.svc.GetQRCode(ctx(), f.pc)
		done <- qrResult{resp: resp, err: err}
	}()

	time.Sleep(800 * time.Millisecond)
	require.NoError(t, tx.Commit().Error)

	result := <-done
	require.NoError(t, result.err)
	require.Equal(t, "active", result.resp["state"])
	assert.NotEqual(t, oldCode, result.resp["qr_code"], "等待期间过期的旧码必须轮换为新码")
	expireAt, err := time.Parse(time.RFC3339, result.resp["expire_at"].(string))
	require.NoError(t, err)
	assert.True(t, expireAt.After(time.Now()), "新码到期时间必须按锁内当前时间计算")
}

func TestPickupScan_RejectsCodeInvalidatedBeforeStudentLock(t *testing.T) {
	f := newParentPickupFixture(t, "00:00", testPickupClass)
	authA := f.pf.makeAuthorization(t, "奶奶（张三）", 1, 1, nil)
	authB := f.pf.makeAuthorization(t, "爷爷（李四）", 1, 1, nil)
	_, err := f.svc.DesignatePickupPerson(ctx(), f.pc, DesignatePickupInput{AuthorizationID: authA})
	require.NoError(t, err)
	_, err = f.pf.svc.CreatePickupRecord(ctx(), f.pf.tc, TeacherPickupInput{
		StudentID: f.studentID, Type: 1,
	}, domain.PickupMethodManual)
	require.NoError(t, err)
	qr, err := f.svc.GetQRCode(ctx(), f.pc)
	require.NoError(t, err)
	oldCode, _ := qr["qr_code"].(string)
	require.NotEmpty(t, oldCode)

	// 老师已在锁外读到旧码 A，随后在等待学生行锁时家长改指定 B 并作废旧码。
	// 老师拿到锁后必须重读码状态并拒绝，不能把 A 写成实际接走人。
	tx := f.pf.svc.db.Begin()
	require.NoError(t, tx.Error)
	t.Cleanup(func() { _ = tx.Rollback().Error })
	require.NoError(t, tx.Exec("SELECT id FROM students WHERE id = ? FOR UPDATE", f.studentID).Error)

	done := make(chan error, 1)
	go func() {
		_, err := f.pf.svc.CreatePickupRecord(ctx(), f.pf.tc, TeacherPickupInput{
			QRCode: oldCode,
		}, domain.PickupMethodScan)
		done <- err
	}()

	select {
	case err := <-done:
		t.Fatalf("扫码应在学生行锁释放前等待，却提前返回: %v", err)
	case <-time.After(150 * time.Millisecond):
	}

	require.NoError(t, tx.Model(&domain.PickupDailyDesignation{}).
		Where("student_id = ? AND date = ?", f.studentID, time.Now().Format("2006-01-02")).
		Update("authorization_id", authB).Error)
	require.NoError(t, tx.Model(&domain.PickupQRCode{}).
		Where("student_id = ? AND is_active = ?", f.studentID, true).
		Update("is_active", false).Error)
	require.NoError(t, tx.Commit().Error)

	err = <-done
	assert.ErrorIs(t, err, ErrTeacherInvalidQRCode, "锁内重读发现旧码已作废后必须拒绝")
	var count int64
	require.NoError(t, f.pf.svc.db.Model(&domain.PickupRecord{}).
		Where("student_id = ? AND type = ?", f.studentID, domain.PickupTypePickUp).
		Count(&count).Error)
	assert.Zero(t, count, "旧码被拒后不得留下接走记录")
	desig, err := f.pf.svc.pickup.FindDailyDesignation(ctx(), f.studentID, time.Now())
	require.NoError(t, err)
	require.NotNil(t, desig)
	assert.Equal(t, authB, desig.AuthorizationID, "并发的家长新指定不得被旧码覆盖")
}

func TestCreatePickupRecord_DoesNotAcquireSecondConnection(t *testing.T) {
	f := newParentPickupFixture(t, "00:00", testPickupClass)
	sqlDB, err := f.pf.svc.db.DB()
	require.NoError(t, err)
	previousLimit := sqlDB.Stats().MaxOpenConnections
	sqlDB.SetMaxOpenConns(1)
	t.Cleanup(func() { sqlDB.SetMaxOpenConns(previousLimit) })

	// 事务已占用唯一连接时，事务内任何辅助查询都必须复用 tx，不能再次向池借连接。
	reqCtx, cancel := context.WithTimeout(ctx(), 3*time.Second)
	defer cancel()
	_, err = f.pf.svc.CreatePickupRecord(reqCtx, f.pf.tc, TeacherPickupInput{
		StudentID: f.studentID, Type: 1,
	}, domain.PickupMethodManual)
	require.NoError(t, err, "单连接池下接走登记不得等待第二条连接")
}

func TestQRCode_RejectsAuthorizationRevokedBeforeLock(t *testing.T) {
	f := newParentPickupFixture(t, "00:00", testPickupClass)
	authID := f.pf.makeAuthorization(t, "奶奶（张三）", 1, 1, nil)
	_, err := f.svc.DesignatePickupPerson(ctx(), f.pc, DesignatePickupInput{AuthorizationID: authID})
	require.NoError(t, err)
	_, err = f.pf.svc.CreatePickupRecord(ctx(), f.pf.tc, TeacherPickupInput{
		StudentID: f.studentID, Type: 1,
	}, domain.PickupMethodManual)
	require.NoError(t, err)

	// 取码锁住学生后还必须锁授权行；否则撤销事务可先提交，取码仍按旧快照发码。
	tx := f.pf.svc.db.Begin()
	require.NoError(t, tx.Error)
	t.Cleanup(func() { _ = tx.Rollback().Error })
	require.NoError(t, tx.Exec("SELECT id FROM pickup_authorizations WHERE id = ? FOR UPDATE", authID).Error)

	// 读到今日指定后才会请求授权行锁。从这里开始计时，避免慢机上先撤销再读取指定。
	lockRequested := make(chan struct{})
	notify := sync.OnceFunc(func() { close(lockRequested) })
	const hook = "test:qr_authorization_lock"
	queries := f.svc.db.Callback().Query()
	require.NoError(t, queries.Before("gorm:query").Register(hook, func(q *gorm.DB) {
		lock, ok := q.Statement.Clauses["FOR"].Expression.(clause.Locking)
		if q.Statement.Table == "pickup_authorizations" && ok && lock.Strength == "UPDATE" {
			notify()
		}
	}))

	done := make(chan qrResult, 1)
	t.Cleanup(func() {
		_ = tx.Rollback().Error // 断言中断时先解除阻塞，已提交时不产生额外写入。
		<-done                  // 失败路径也要等查询退出，才能移除回调。
		require.NoError(t, queries.Remove(hook))
	})
	go func() {
		defer close(done)
		resp, err := f.svc.GetQRCode(t.Context(), f.pc)
		done <- qrResult{resp: resp, err: err}
	}()

	select {
	case <-lockRequested:
	case result := <-done:
		t.Fatalf("GetQRCode 未请求授权行锁就返回: state=%v err=%v", result.resp["state"], result.err)
	case <-time.After(10 * time.Second):
		t.Fatal("等待 GetQRCode 请求授权行锁超时")
	}
	select {
	case result := <-done:
		t.Fatalf("GetQRCode 应在授权行锁释放前等待，却提前返回: resp=%v err=%v", result.resp, result.err)
	case <-time.After(150 * time.Millisecond):
	}

	require.NoError(t, tx.Model(&domain.PickupAuthorization{}).
		Where("id = ?", authID).Update("status", 0).Error)
	require.NoError(t, tx.Unscoped().
		Where("student_id = ? AND date = ?", f.studentID, time.Now().Format("2006-01-02")).
		Delete(&domain.PickupDailyDesignation{}).Error)
	require.NoError(t, tx.Model(&domain.PickupQRCode{}).
		Where("student_id = ? AND is_active = ?", f.studentID, true).
		Update("is_active", false).Error)
	require.NoError(t, tx.Commit().Error)

	result := <-done
	require.NoError(t, result.err)
	assert.Equal(t, "auth_invalid", result.resp["state"], "并发撤销后不得返回 active 码")
	assert.Nil(t, result.resp["qr_code"])
	var active int64
	require.NoError(t, f.pf.svc.db.Model(&domain.PickupQRCode{}).
		Where("student_id = ? AND is_active = ?", f.studentID, true).
		Count(&active).Error)
	assert.Zero(t, active, "并发撤销后不得残留新建 active 码")
}

// ==================== 凭证（5 场景）====================

// TC-NEW-PKU-010 凭证携带接走人可读信息
func TestQR_CarriesPersonInfo(t *testing.T) {
	f := newParentPickupFixture(t, "00:00", testPickupClass)
	authID := f.pf.makeAuthorization(t, "奶奶（张三）", 1, 1, nil)
	_, err := f.svc.DesignatePickupPerson(ctx(), f.pc, DesignatePickupInput{AuthorizationID: authID})
	require.NoError(t, err)

	qr, err := f.svc.GetQRCode(ctx(), f.pc)
	require.NoError(t, err)

	person, ok := qr["person"].(map[string]any)
	require.True(t, ok, "凭证响应必须含 person")
	assert.Equal(t, "奶奶（张三）", person["name"])
	assert.NotEmpty(t, person["photo"], "person.photo 必须有值，供老师人证对照")

	student, ok := qr["student"].(map[string]any)
	require.True(t, ok)
	assert.NotEmpty(t, student["photo"], "student.photo 必须有值")
}

// TC-NEW-PKU-011 生成时校验接走人资格：已失效返回 auth_invalid 态（200），不发码
func TestQR_GenerationValidatesAuthorization(t *testing.T) {
	f := newParentPickupFixture(t, "00:00", testPickupClass)
	authID := f.pf.makeAuthorization(t, "奶奶（张三）", 1, 1, nil)
	_, err := f.svc.DesignatePickupPerson(ctx(), f.pc, DesignatePickupInput{AuthorizationID: authID})
	require.NoError(t, err)

	// 指定后撤销授权 → 取码返回 auth_invalid，而不是 4xx
	require.NoError(t, f.pf.svc.db.Model(&domain.PickupAuthorization{}).
		Where("id = ?", authID).Update("status", 0).Error)

	qr, err := f.svc.GetQRCode(ctx(), f.pc)
	require.NoError(t, err, "授权失效属业务状态，不应报错")
	assert.Equal(t, "auth_invalid", qr["state"])
	assert.Equal(t, "接走人授权已失效", qr["state_label"])
	assert.Nil(t, qr["qr_code"], "失效态不得发码")
	assert.Nil(t, qr["person"])
	assert.Nil(t, qr["expire_at"])
	require.NotNil(t, qr["student"], "四态都必须回显学生")
}

// TC-NEW-PKU-012 凭证不泄露可枚举学生标识
func TestQR_TokenDoesNotLeakStudentID(t *testing.T) {
	f := newParentPickupFixture(t, "00:00", testPickupClass)
	authID := f.pf.makeAuthorization(t, "奶奶（张三）", 1, 1, nil)
	_, err := f.svc.DesignatePickupPerson(ctx(), f.pc, DesignatePickupInput{AuthorizationID: authID})
	require.NoError(t, err)

	qr, err := f.svc.GetQRCode(ctx(), f.pc)
	require.NoError(t, err)
	code, _ := qr["qr_code"].(string)
	require.NotEmpty(t, code)

	assert.False(t, strings.Contains(code, "PKUP"), "不得沿用内嵌 studentID 的旧 token 格式")
	assert.NotContains(t, code, "990001", "凭证串不得含学生 ID")
	assert.NotContains(t, code, "990002", "凭证串不得含班级 ID")
}

// TC-NEW-PKU-013 凭证当日过期
func TestQR_ExpiresEndOfDay(t *testing.T) {
	f := newParentPickupFixture(t, "00:00", testPickupClass)
	authID := f.pf.makeAuthorization(t, "奶奶（张三）", 1, 1, nil)
	_, err := f.svc.DesignatePickupPerson(ctx(), f.pc, DesignatePickupInput{AuthorizationID: authID})
	require.NoError(t, err)

	qr, err := f.svc.GetQRCode(ctx(), f.pc)
	require.NoError(t, err)
	expireStr, _ := qr["expire_at"].(string)
	require.NotEmpty(t, expireStr)

	expire, err := time.Parse(time.RFC3339, expireStr)
	require.NoError(t, err)
	now := time.Now()
	assert.Equal(t, now.Year(), expire.In(now.Location()).Year(), "须当日过期")
	assert.Equal(t, now.YearDay(), expire.In(now.Location()).YearDay(), "须当日过期")
}

// TC-NEW-PKU-014 凭证一次有效
func TestQR_OneTimeUse(t *testing.T) {
	f := newParentPickupFixture(t, "00:00", testPickupClass)
	authID := f.pf.makeAuthorization(t, "奶奶（张三）", 1, 1, nil)
	_, err := f.svc.DesignatePickupPerson(ctx(), f.pc, DesignatePickupInput{AuthorizationID: authID})
	require.NoError(t, err)

	// 先送入，否则接走被「须先送入」拒
	_, err = f.pf.svc.CreatePickupRecord(ctx(), f.pf.tc, TeacherPickupInput{
		StudentID: f.studentID, Type: 1,
	}, domain.PickupMethodManual)
	require.NoError(t, err)

	qr, err := f.svc.GetQRCode(ctx(), f.pc)
	require.NoError(t, err)
	code, _ := qr["qr_code"].(string)

	// 第一次扫码成功
	_, err = f.pf.svc.CreatePickupRecord(ctx(), f.pf.tc, TeacherPickupInput{QRCode: code}, domain.PickupMethodScan)
	require.NoError(t, err)

	// 再次返园 + 第二次扫码同一凭证 → 必须被拒
	_, err = f.pf.svc.CreatePickupRecord(ctx(), f.pf.tc, TeacherPickupInput{
		StudentID: f.studentID, Type: 1,
	}, domain.PickupMethodManual)
	require.NoError(t, err)

	_, err = f.pf.svc.CreatePickupRecord(ctx(), f.pf.tc, TeacherPickupInput{QRCode: code}, domain.PickupMethodScan)
	assert.ErrorIs(t, err, ErrTeacherInvalidQRCode, "凭证一次有效，二次使用必须被拒")
}

func TestQR_ManualPickupInvalidatesCodeBeforeReturn(t *testing.T) {
	f := newParentPickupFixture(t, "00:00", testPickupClass)
	authID := f.pf.makeAuthorization(t, "奶奶（张三）", 1, 1, nil)
	_, err := f.svc.DesignatePickupPerson(ctx(), f.pc, DesignatePickupInput{AuthorizationID: authID})
	require.NoError(t, err)
	_, err = f.pf.svc.CreatePickupRecord(ctx(), f.pf.tc, TeacherPickupInput{
		StudentID: f.studentID, Type: 1,
	}, domain.PickupMethodManual)
	require.NoError(t, err)
	qr, err := f.svc.GetQRCode(ctx(), f.pc)
	require.NoError(t, err)
	oldCode, _ := qr["qr_code"].(string)
	require.NotEmpty(t, oldCode)

	// 手动接走没有扫码凭证可焚，但同样必须结束该张接送码的生命周期。
	_, err = f.pf.svc.CreatePickupRecord(ctx(), f.pf.tc, TeacherPickupInput{
		StudentID: f.studentID, Type: 2, AuthorizationID: &authID,
	}, domain.PickupMethodManual)
	require.NoError(t, err)
	var oldQR domain.PickupQRCode
	require.NoError(t, f.pf.svc.db.Where("code = ?", oldCode).First(&oldQR).Error)
	assert.False(t, oldQR.IsActive, "手动接走后旧码必须失效")

	// 当日返园后可以重新取码，但绝不能复用刚刚作废的码。
	_, err = f.pf.svc.CreatePickupRecord(ctx(), f.pf.tc, TeacherPickupInput{
		StudentID: f.studentID, Type: 1,
	}, domain.PickupMethodManual)
	require.NoError(t, err)
	next, err := f.svc.GetQRCode(ctx(), f.pc)
	require.NoError(t, err)
	require.Equal(t, "active", next["state"])
	assert.NotEqual(t, oldCode, next["qr_code"], "返园后应生成新码，而不是复活旧码")
	_, err = f.pf.svc.CreatePickupRecord(ctx(), f.pf.tc, TeacherPickupInput{
		QRCode: oldCode,
	}, domain.PickupMethodScan)
	assert.ErrorIs(t, err, ErrTeacherInvalidQRCode, "已作废旧码不得再次使用")
}

// TC-NEW-PKU-135 未指定今日接走人 → not_designated，不发码
func TestParentPickupQR_StateNotDesignated(t *testing.T) {
	f := newParentPickupFixture(t, "00:00", testPickupClass)

	qr, err := f.svc.GetQRCode(ctx(), f.pc)
	require.NoError(t, err)
	assert.Equal(t, "not_designated", qr["state"])
	assert.Equal(t, "未指定接走人", qr["state_label"])
	assert.Nil(t, qr["qr_code"])
	assert.Nil(t, qr["person"])
	student, ok := qr["student"].(map[string]any)
	require.True(t, ok)
	assert.Equal(t, f.studentID, student["id"])
}

// TC-NEW-PKU-136 当日已完成接走 → verified，不再发新码
func TestParentPickupQR_StateVerifiedAfterPickup(t *testing.T) {
	f := newParentPickupFixture(t, "00:00", testPickupClass)
	authID := f.pf.makeAuthorization(t, "奶奶（张三）", 1, 1, nil)
	_, err := f.svc.DesignatePickupPerson(ctx(), f.pc, DesignatePickupInput{AuthorizationID: authID})
	require.NoError(t, err)

	_, err = f.pf.svc.CreatePickupRecord(ctx(), f.pf.tc, TeacherPickupInput{
		StudentID: f.studentID, Type: 1,
	}, domain.PickupMethodManual)
	require.NoError(t, err)

	qr, err := f.svc.GetQRCode(ctx(), f.pc)
	require.NoError(t, err)
	require.Equal(t, "active", qr["state"])
	code, _ := qr["qr_code"].(string)
	require.NotEmpty(t, code)

	_, err = f.pf.svc.CreatePickupRecord(ctx(), f.pf.tc, TeacherPickupInput{QRCode: code}, domain.PickupMethodScan)
	require.NoError(t, err)

	verified, err := f.svc.GetQRCode(ctx(), f.pc)
	require.NoError(t, err)
	assert.Equal(t, "verified", verified["state"])
	assert.Equal(t, "已核验", verified["state_label"])
	assert.Nil(t, verified["qr_code"], "已核验后不得再发码")
	assert.Nil(t, verified["person"])
	assert.Nil(t, verified["expire_at"])
}

// TC-NEW-PKU-137 同一接走人刷新复用同一张码（不轮换）
func TestParentPickupQR_RefreshReusesCode(t *testing.T) {
	f := newParentPickupFixture(t, "00:00", testPickupClass)
	authID := f.pf.makeAuthorization(t, "奶奶（张三）", 1, 1, nil)
	_, err := f.svc.DesignatePickupPerson(ctx(), f.pc, DesignatePickupInput{AuthorizationID: authID})
	require.NoError(t, err)

	first, err := f.svc.GetQRCode(ctx(), f.pc)
	require.NoError(t, err)
	require.Equal(t, "active", first["state"])
	second, err := f.svc.GetQRCode(ctx(), f.pc)
	require.NoError(t, err)
	require.Equal(t, "active", second["state"])
	assert.Equal(t, first["qr_code"], second["qr_code"], "同一接走人刷新必须复用同一张码")
	assert.Equal(t, first["person"], second["person"])
}

// ==================== is_abnormal 修漂移 ====================

// 契约已列 is_abnormal 但实现此前未返回（既存漂移）。
// 覆盖有/无异常两种情形，确认列表响应真的带上该字段。
func TestListPickupRecords_IsAbnormalReturned(t *testing.T) {
	f := newParentPickupFixture(t, "00:00", testPickupClass)

	_, err := f.pf.svc.CreatePickupRecord(ctx(), f.pf.tc, TeacherPickupInput{
		StudentID: f.studentID, Type: 1,
	}, domain.PickupMethodManual)
	require.NoError(t, err)

	// 无异常时：字段存在且为 false
	resp, err := f.svc.ListPickupRecords(ctx(), f.pc, 1, 20)
	require.NoError(t, err)
	s, err := json.Marshal(resp["list"])
	require.NoError(t, err)
	assert.Contains(t, string(s), `"is_abnormal":false`, "无异常时 is_abnormal 必须在响应中且为 false")

	// 标异常后：为 true
	require.NoError(t, f.pf.svc.db.Model(&domain.PickupRecord{}).
		Where("student_id = ?", f.studentID).Update("is_abnormal", true).Error)

	resp, err = f.svc.ListPickupRecords(ctx(), f.pc, 1, 20)
	require.NoError(t, err)
	s, err = json.Marshal(resp["list"])
	require.NoError(t, err)
	assert.Contains(t, string(s), `"is_abnormal":true`, "有异常时 is_abnormal 必须为 true")
}
