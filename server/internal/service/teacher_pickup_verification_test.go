package service

import (
	"context"
	"fmt"
	"os"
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
	"kindergarten-server/internal/testutil/testdb"
)

// 新接送核验测试只接受显式测试 DSN；未设置时明确 pending，绝不回退开发库。
func openPickupVerificationTestDB(t *testing.T) *gorm.DB {
	t.Helper()
	if strings.TrimSpace(os.Getenv("KDG_TEST_MYSQL_DSN")) == "" {
		if testdb.RequireMySQL() {
			t.Fatal("pending: KDG_TEST_MYSQL_DSN is required while KDG_TEST_REQUIRE_MYSQL is set")
		}
		t.Skip("pending: set KDG_TEST_MYSQL_DSN to an isolated MySQL test database")
	}
	return testdb.Open(t)
}

type pickupVerificationFixture struct {
	db                *gorm.DB
	svc               *TeacherPortalService
	tc                *TeacherPortalContext
	now               time.Time
	kindergartenID    uint64
	classID           uint64
	studentID         uint64
	operatorID        uint64
	dropoffOperatorID uint64
}

func newPickupVerificationFixture(t *testing.T, deadline string) *pickupVerificationFixture {
	t.Helper()
	db := openPickupVerificationTestDB(t)
	ctx := context.Background()
	now := time.Date(2026, 12, 12, 10, 0, 0, 0, shanghaiLoc())
	suffix := time.Now().UnixNano() % 1_000_000_000

	kg := &domain.Kindergarten{Name: fmt.Sprintf("接送核验测试园-%d", suffix)}
	require.NoError(t, db.WithContext(ctx).Create(kg).Error)
	operator := &domain.User{Phone: fmt.Sprintf("139%08d", suffix%100_000_000), Nickname: "核验老师"}
	require.NoError(t, db.WithContext(ctx).Create(operator).Error)
	dropoffOperator := &domain.User{Phone: fmt.Sprintf("138%08d", suffix%100_000_000), Nickname: "入园登记老师"}
	require.NoError(t, db.WithContext(ctx).Create(dropoffOperator).Error)
	class := &domain.Class{
		KindergartenID: kg.ID,
		Name:           "核验测试班",
		Status:         1,
		PickupDeadline: deadline,
	}
	require.NoError(t, db.WithContext(ctx).Create(class).Error)
	student := &domain.Student{
		KindergartenID: kg.ID,
		ClassID:        class.ID,
		Name:           "核验测试幼儿",
		Birthday:       time.Date(2021, 6, 1, 0, 0, 0, 0, time.UTC),
		EnrollDate:     time.Date(2021, 6, 1, 0, 0, 0, 0, time.UTC),
		Status:         1,
	}
	require.NoError(t, db.WithContext(ctx).Create(student).Error)

	svc := NewTeacherPortalService(db, nil, repository.NewPickupRepo(db), repository.NewMessageRepo(db), repository.NewNoticeRepo(db), nil, config.FaceConfig{})
	f := &pickupVerificationFixture{
		db:                db,
		svc:               svc,
		tc:                &TeacherPortalContext{UserID: operator.ID, KindergartenID: kg.ID, ClassID: class.ID, ClassName: class.Name},
		now:               now,
		kindergartenID:    kg.ID,
		classID:           class.ID,
		studentID:         student.ID,
		operatorID:        operator.ID,
		dropoffOperatorID: dropoffOperator.ID,
	}
	svc.pickupClock = func() time.Time { return f.now }

	t.Cleanup(func() {
		cleanupPickupVerificationFixture(t, db, f)
	})
	return f
}

func cleanupPickupVerificationFixture(t *testing.T, db *gorm.DB, f *pickupVerificationFixture) {
	t.Helper()
	ctx := context.Background()
	statements := []struct {
		sql  string
		args []any
	}{
		{"DELETE FROM pickup_verifications WHERE student_id = ?", []any{f.studentID}},
		{"DELETE FROM morning_health_checks WHERE student_id = ?", []any{f.studentID}},
		{"DELETE FROM pickup_records WHERE student_id = ?", []any{f.studentID}},
		{"DELETE FROM pickup_qr_codes WHERE student_id = ?", []any{f.studentID}},
		{"DELETE FROM pickup_daily_designations WHERE student_id = ?", []any{f.studentID}},
		{"DELETE FROM pickup_authorizations WHERE student_id = ?", []any{f.studentID}},
		{"DELETE FROM students WHERE id = ?", []any{f.studentID}},
		{"DELETE FROM classes WHERE id = ?", []any{f.classID}},
		{"DELETE FROM users WHERE id IN ?", []any{[]uint64{f.operatorID, f.dropoffOperatorID}}},
		{"DELETE FROM kindergartens WHERE id = ?", []any{f.kindergartenID}},
	}
	for _, statement := range statements {
		if err := db.WithContext(ctx).Exec(statement.sql, statement.args...).Error; err != nil {
			t.Logf("cleanup pickup verification fixture: %v", err)
		}
	}
}

func (f *pickupVerificationFixture) makeDropOff(t *testing.T) {
	t.Helper()
	_, err := f.svc.CreatePickupRecord(context.Background(), f.tc, TeacherPickupInput{
		StudentID: f.studentID,
		Type:      1,
	}, domain.PickupMethodManual)
	require.NoError(t, err)
}

func (f *pickupVerificationFixture) makeAuthorization(t *testing.T) uint64 {
	t.Helper()
	auth := &domain.PickupAuthorization{
		StudentID:    f.studentID,
		Name:         "奶奶（张三）",
		Phone:        "13800000000",
		Relation:     "grandmother",
		Avatar:       "https://cdn.example.com/pickup/person/3.jpg",
		Status:       1,
		ReviewStatus: 1,
		AuthType:     "permanent",
		AllowPickup:  true,
	}
	require.NoError(t, f.svc.pickup.CreateAuthorization(context.Background(), auth))
	return auth.ID
}

func (f *pickupVerificationFixture) makeQR(t *testing.T, authID uint64, code string) {
	t.Helper()
	require.NoError(t, f.svc.pickup.CreateQRCode(context.Background(), &domain.PickupQRCode{
		StudentID:       f.studentID,
		AuthorizationID: authID,
		Code:            code,
		ExpireAt:        f.now.Add(12 * time.Hour),
		IsActive:        true,
	}))
	require.NoError(t, f.svc.pickup.UpsertDailyDesignation(context.Background(), f.kindergartenID, f.studentID, authID, f.now))
}

func TestTeacherPickupVerification_VerifyDoesNotCreateRecord(t *testing.T) {
	f := newPickupVerificationFixture(t, "09:00")
	f.makeDropOff(t)
	authID := f.makeAuthorization(t)
	f.makeQR(t, authID, "Q-VERIFY-001")

	resp, err := f.svc.VerifyPickup(context.Background(), f.tc, TeacherPickupVerifyInput{QRCode: "Q-VERIFY-001"})
	require.NoError(t, err)
	assert.Equal(t, "pending", resp["status"])
	assert.NotZero(t, resp["verification_id"])
	assert.Equal(t, false, resp["remark_required"])
	person, ok := resp["person"].(map[string]any)
	require.True(t, ok)
	assert.Equal(t, "奶奶（张三）", person["name"])
	assert.Equal(t, "138****0000", person["phone"])

	var records int64
	require.NoError(t, f.db.Model(&domain.PickupRecord{}).
		Where("student_id = ? AND type = ?", f.studentID, domain.PickupTypePickUp).
		Count(&records).Error)
	assert.Zero(t, records, "verify 阶段不得创建接走记录")

	qr, err := f.svc.pickup.FindQRCodeByCode(context.Background(), "Q-VERIFY-001")
	require.NoError(t, err)
	require.NotNil(t, qr)
	assert.True(t, qr.IsActive, "verify 阶段不得作废二维码")
}

func TestTeacherPickupVerification_ConfirmCreatesRecordAndBurnsQR(t *testing.T) {
	f := newPickupVerificationFixture(t, "09:00")
	f.makeDropOff(t)
	authID := f.makeAuthorization(t)
	f.makeQR(t, authID, "Q-CONFIRM-001")

	verified, err := f.svc.VerifyPickup(context.Background(), f.tc, TeacherPickupVerifyInput{QRCode: "Q-CONFIRM-001"})
	require.NoError(t, err)
	verificationID := verified["verification_id"].(uint64)

	confirmed, err := f.svc.ConfirmPickup(context.Background(), f.tc, TeacherPickupConfirmInput{VerificationID: verificationID})
	require.NoError(t, err)
	assert.Equal(t, "confirmed", confirmed["verification_status"])
	assert.NotZero(t, confirmed["record_id"])

	var records int64
	require.NoError(t, f.db.Model(&domain.PickupRecord{}).
		Where("student_id = ? AND type = ?", f.studentID, domain.PickupTypePickUp).
		Count(&records).Error)
	assert.Equal(t, int64(1), records)

	qr, err := f.svc.pickup.FindQRCodeByCode(context.Background(), "Q-CONFIRM-001")
	require.NoError(t, err)
	require.NotNil(t, qr)
	assert.False(t, qr.IsActive, "confirm 后二维码必须失效")

	var verification domain.PickupVerification
	require.NoError(t, f.db.Where("id = ?", verificationID).First(&verification).Error)
	assert.Equal(t, domain.PickupVerificationConfirmed, verification.Status)
	require.NotNil(t, verification.PickupRecordID)
	assert.Equal(t, confirmed["record_id"], *verification.PickupRecordID)
	assert.Nil(t, verification.ActiveQRCodeID)
}

func TestTeacherPickupVerification_CancelReleasesQRAndRejectsConfirm(t *testing.T) {
	f := newPickupVerificationFixture(t, "09:00")
	f.makeDropOff(t)
	authID := f.makeAuthorization(t)
	f.makeQR(t, authID, "Q-CANCEL-001")

	verified, err := f.svc.VerifyPickup(context.Background(), f.tc, TeacherPickupVerifyInput{QRCode: "Q-CANCEL-001"})
	require.NoError(t, err)
	verificationID := verified["verification_id"].(uint64)

	cancelled, err := f.svc.CancelPickupVerification(context.Background(), f.tc, verificationID)
	require.NoError(t, err)
	assert.Equal(t, "cancelled", cancelled["status"])

	_, err = f.svc.ConfirmPickup(context.Background(), f.tc, TeacherPickupConfirmInput{VerificationID: verificationID})
	assert.ErrorIs(t, err, ErrTeacherVerificationCancelled)

	qr, err := f.svc.pickup.FindQRCodeByCode(context.Background(), "Q-CANCEL-001")
	require.NoError(t, err)
	require.NotNil(t, qr)
	assert.True(t, qr.IsActive, "取消后二维码应恢复可重新核验")

	reverified, err := f.svc.VerifyPickup(context.Background(), f.tc, TeacherPickupVerifyInput{QRCode: "Q-CANCEL-001"})
	require.NoError(t, err)
	assert.NotEqual(t, verificationID, reverified["verification_id"])
}

func TestTeacherPickupVerification_ConfirmIsIdempotent(t *testing.T) {
	f := newPickupVerificationFixture(t, "09:00")
	f.makeDropOff(t)
	authID := f.makeAuthorization(t)
	f.makeQR(t, authID, "Q-IDEMPOTENT-001")

	verified, err := f.svc.VerifyPickup(context.Background(), f.tc, TeacherPickupVerifyInput{QRCode: "Q-IDEMPOTENT-001"})
	require.NoError(t, err)
	verificationID := verified["verification_id"].(uint64)

	first, err := f.svc.ConfirmPickup(context.Background(), f.tc, TeacherPickupConfirmInput{VerificationID: verificationID})
	require.NoError(t, err)
	second, err := f.svc.ConfirmPickup(context.Background(), f.tc, TeacherPickupConfirmInput{VerificationID: verificationID})
	require.NoError(t, err)
	assert.Equal(t, first["record_id"], second["record_id"])

	var records int64
	require.NoError(t, f.db.Model(&domain.PickupRecord{}).
		Where("student_id = ? AND type = ?", f.studentID, domain.PickupTypePickUp).
		Count(&records).Error)
	assert.Equal(t, int64(1), records, "重复确认不得创建第二条接走记录")
}

func TestTeacherPickupVerification_ExpiredCannotConfirmAndCanReverify(t *testing.T) {
	f := newPickupVerificationFixture(t, "09:00")
	f.makeDropOff(t)
	authID := f.makeAuthorization(t)
	f.makeQR(t, authID, "Q-EXPIRED-001")

	verified, err := f.svc.VerifyPickup(context.Background(), f.tc, TeacherPickupVerifyInput{QRCode: "Q-EXPIRED-001"})
	require.NoError(t, err)
	verificationID := verified["verification_id"].(uint64)
	f.now = f.now.Add(pickupVerificationTTL + time.Second)

	_, err = f.svc.ConfirmPickup(context.Background(), f.tc, TeacherPickupConfirmInput{VerificationID: verificationID})
	assert.ErrorIs(t, err, ErrTeacherVerificationExpired)

	var verification domain.PickupVerification
	require.NoError(t, f.db.Where("id = ?", verificationID).First(&verification).Error)
	assert.Equal(t, domain.PickupVerificationExpired, verification.Status)
	assert.Nil(t, verification.ActiveQRCodeID)

	var records int64
	require.NoError(t, f.db.Model(&domain.PickupRecord{}).
		Where("student_id = ? AND type = ?", f.studentID, domain.PickupTypePickUp).
		Count(&records).Error)
	assert.Zero(t, records)

	reverified, err := f.svc.VerifyPickup(context.Background(), f.tc, TeacherPickupVerifyInput{QRCode: "Q-EXPIRED-001"})
	require.NoError(t, err)
	assert.NotEqual(t, verificationID, reverified["verification_id"])
}

func TestTeacherPickupVerification_UnauthorizedDoesNotExposePerson(t *testing.T) {
	f := newPickupVerificationFixture(t, "09:00")
	f.makeDropOff(t)
	authID := f.makeAuthorization(t)
	f.makeQR(t, authID, "Q-UNAUTHORIZED-001")
	require.NoError(t, f.db.Model(&domain.PickupAuthorization{}).
		Where("id = ?", authID).Update("status", 0).Error)

	resp, err := f.svc.VerifyPickup(context.Background(), f.tc, TeacherPickupVerifyInput{QRCode: "Q-UNAUTHORIZED-001"})
	assert.ErrorIs(t, err, ErrTeacherAuthorizationInvalid)
	assert.Nil(t, resp)
	assert.NotContains(t, err.Error(), "奶奶")
	assert.NotContains(t, err.Error(), "张三")

	var verifications int64
	require.NoError(t, f.db.Model(&domain.PickupVerification{}).
		Where("student_id = ?", f.studentID).Count(&verifications).Error)
	assert.Zero(t, verifications, "未授权核验不得创建待确认记录")
}

func TestTeacherPickupVerification_ConfirmRevalidatesAuthorization(t *testing.T) {
	f := newPickupVerificationFixture(t, "09:00")
	f.makeDropOff(t)
	authID := f.makeAuthorization(t)
	f.makeQR(t, authID, "Q-REVALIDATE-001")

	verified, err := f.svc.VerifyPickup(context.Background(), f.tc, TeacherPickupVerifyInput{QRCode: "Q-REVALIDATE-001"})
	require.NoError(t, err)
	verificationID := verified["verification_id"].(uint64)
	require.NoError(t, f.db.Model(&domain.PickupAuthorization{}).
		Where("id = ?", authID).Update("status", 0).Error)

	_, err = f.svc.ConfirmPickup(context.Background(), f.tc, TeacherPickupConfirmInput{VerificationID: verificationID})
	assert.ErrorIs(t, err, ErrTeacherAuthorizationInvalid)

	var records int64
	require.NoError(t, f.db.Model(&domain.PickupRecord{}).
		Where("student_id = ? AND type = ?", f.studentID, domain.PickupTypePickUp).
		Count(&records).Error)
	assert.Zero(t, records)
	qr, err := f.svc.pickup.FindQRCodeByCode(context.Background(), "Q-REVALIDATE-001")
	require.NoError(t, err)
	require.NotNil(t, qr)
	assert.True(t, qr.IsActive, "确认失败不得作废二维码")
}

func TestTeacherPickupVerification_RemarkRequiredBeforeConfirm(t *testing.T) {
	f := newPickupVerificationFixture(t, "16:00")
	f.makeDropOff(t)
	authID := f.makeAuthorization(t)
	f.makeQR(t, authID, "Q-REMARK-001")

	verified, err := f.svc.VerifyPickup(context.Background(), f.tc, TeacherPickupVerifyInput{QRCode: "Q-REMARK-001"})
	require.NoError(t, err)
	assert.Equal(t, true, verified["remark_required"])
	assert.Equal(t, "early", verified["remark_reason"])
	verificationID := verified["verification_id"].(uint64)

	_, err = f.svc.ConfirmPickup(context.Background(), f.tc, TeacherPickupConfirmInput{VerificationID: verificationID})
	assert.ErrorIs(t, err, ErrTeacherRemarkRequired)

	var verification domain.PickupVerification
	require.NoError(t, f.db.Where("id = ?", verificationID).First(&verification).Error)
	assert.Equal(t, domain.PickupVerificationPending, verification.Status, "缺理由时保留待确认核验")

	confirmed, err := f.svc.ConfirmPickup(context.Background(), f.tc, TeacherPickupConfirmInput{
		VerificationID: verificationID,
		Remark:         "家长临时提前接走",
	})
	require.NoError(t, err)
	assert.NotZero(t, confirmed["record_id"])
}

func TestTeacherPickupVerification_ConcurrentConfirmCreatesOneRecord(t *testing.T) {
	f := newPickupVerificationFixture(t, "09:00")
	f.makeDropOff(t)
	authID := f.makeAuthorization(t)
	f.makeQR(t, authID, "Q-CONCURRENT-001")

	verified, err := f.svc.VerifyPickup(context.Background(), f.tc, TeacherPickupVerifyInput{QRCode: "Q-CONCURRENT-001"})
	require.NoError(t, err)
	verificationID := verified["verification_id"].(uint64)

	type confirmResult struct {
		data map[string]any
		err  error
	}
	results := make(chan confirmResult, 2)
	var wg sync.WaitGroup
	for i := 0; i < 2; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			data, err := f.svc.ConfirmPickup(context.Background(), f.tc, TeacherPickupConfirmInput{VerificationID: verificationID})
			results <- confirmResult{data: data, err: err}
		}()
	}
	wg.Wait()
	close(results)

	var recordIDs []any
	for result := range results {
		require.NoError(t, result.err)
		recordIDs = append(recordIDs, result.data["record_id"])
	}
	require.Len(t, recordIDs, 2)
	assert.Equal(t, recordIDs[0], recordIDs[1])

	var records int64
	require.NoError(t, f.db.Model(&domain.PickupRecord{}).
		Where("student_id = ? AND type = ?", f.studentID, domain.PickupTypePickUp).
		Count(&records).Error)
	assert.Equal(t, int64(1), records)
}

func TestTeacherPickupVerification_LegacyScanStillCommitsImmediately(t *testing.T) {
	f := newPickupVerificationFixture(t, "09:00")
	f.makeDropOff(t)
	authID := f.makeAuthorization(t)
	f.makeQR(t, authID, "Q-LEGACY-001")

	resp, err := f.svc.CreatePickupRecord(context.Background(), f.tc, TeacherPickupInput{QRCode: "Q-LEGACY-001"}, domain.PickupMethodScan)
	require.NoError(t, err)
	assert.NotZero(t, resp["record_id"])

	var records int64
	require.NoError(t, f.db.Model(&domain.PickupRecord{}).
		Where("student_id = ? AND type = ?", f.studentID, domain.PickupTypePickUp).
		Count(&records).Error)
	assert.Equal(t, int64(1), records)
	var verifications int64
	require.NoError(t, f.db.Model(&domain.PickupVerification{}).
		Where("student_id = ?", f.studentID).Count(&verifications).Error)
	assert.Zero(t, verifications, "旧客户端 scan 不得创建两阶段核验")
}

func TestTeacherPickupVerification_CrossTenantIsNotFound(t *testing.T) {
	f := newPickupVerificationFixture(t, "09:00")
	f.makeDropOff(t)
	authID := f.makeAuthorization(t)
	f.makeQR(t, authID, "Q-CROSS-TENANT-001")

	verified, err := f.svc.VerifyPickup(context.Background(), f.tc, TeacherPickupVerifyInput{QRCode: "Q-CROSS-TENANT-001"})
	require.NoError(t, err)
	verificationID := verified["verification_id"].(uint64)
	other := &TeacherPortalContext{
		UserID:         f.operatorID,
		KindergartenID: f.kindergartenID + 1,
		ClassID:        f.classID + 1,
	}

	_, err = f.svc.ConfirmPickup(context.Background(), other, TeacherPickupConfirmInput{VerificationID: verificationID})
	assert.ErrorIs(t, err, ErrTeacherNotFound)
	_, err = f.svc.CancelPickupVerification(context.Background(), other, verificationID)
	assert.ErrorIs(t, err, ErrTeacherNotFound)
}

func TestTeacherPickupVerification_ConfirmFailureRollsBack(t *testing.T) {
	f := newPickupVerificationFixture(t, "09:00")
	f.makeDropOff(t)
	authID := f.makeAuthorization(t)
	f.makeQR(t, authID, "Q-ROLLBACK-001")

	verified, err := f.svc.VerifyPickup(context.Background(), f.tc, TeacherPickupVerifyInput{QRCode: "Q-ROLLBACK-001"})
	require.NoError(t, err)
	verificationID := verified["verification_id"].(uint64)

	// 让既有入园记录改由另一老师登记，再删除核验老师：confirm 写记录时触发外键失败。
	require.NoError(t, f.db.Model(&domain.PickupRecord{}).
		Where("student_id = ? AND type = ?", f.studentID, domain.PickupTypeDropOff).
		Update("operator_id", f.dropoffOperatorID).Error)
	require.NoError(t, f.db.Unscoped().Where("id = ?", f.operatorID).Delete(&domain.User{}).Error)

	_, err = f.svc.ConfirmPickup(context.Background(), f.tc, TeacherPickupConfirmInput{VerificationID: verificationID})
	require.Error(t, err)

	var verification domain.PickupVerification
	require.NoError(t, f.db.Where("id = ?", verificationID).First(&verification).Error)
	assert.Equal(t, domain.PickupVerificationPending, verification.Status)
	require.NotNil(t, verification.ActiveQRCodeID)
	assert.Equal(t, verification.QRCodeID, *verification.ActiveQRCodeID)
	assert.Nil(t, verification.PickupRecordID)

	var records int64
	require.NoError(t, f.db.Model(&domain.PickupRecord{}).
		Where("student_id = ? AND type = ?", f.studentID, domain.PickupTypePickUp).
		Count(&records).Error)
	assert.Zero(t, records)
	qr, err := f.svc.pickup.FindQRCodeByCode(context.Background(), "Q-ROLLBACK-001")
	require.NoError(t, err)
	require.NotNil(t, qr)
	assert.True(t, qr.IsActive, "事务回滚后二维码仍有效")
}

func TestTeacherPickupVerification_RepeatedVerifyReplaysPending(t *testing.T) {
	f := newPickupVerificationFixture(t, "09:00")
	f.makeDropOff(t)
	authID := f.makeAuthorization(t)
	f.makeQR(t, authID, "Q-REPLAY-VERIFY-001")

	first, err := f.svc.VerifyPickup(context.Background(), f.tc, TeacherPickupVerifyInput{QRCode: "Q-REPLAY-VERIFY-001"})
	require.NoError(t, err)
	second, err := f.svc.VerifyPickup(context.Background(), f.tc, TeacherPickupVerifyInput{QRCode: "Q-REPLAY-VERIFY-001"})
	require.NoError(t, err)
	assert.Equal(t, first["verification_id"], second["verification_id"])

	otherTeacher := &TeacherPortalContext{
		UserID:         f.dropoffOperatorID,
		KindergartenID: f.kindergartenID,
		ClassID:        f.classID,
		ClassName:      f.tc.ClassName,
	}
	_, err = f.svc.VerifyPickup(context.Background(), otherTeacher, TeacherPickupVerifyInput{QRCode: "Q-REPLAY-VERIFY-001"})
	assert.ErrorIs(t, err, ErrTeacherVerificationInProgress)

	var verifications int64
	require.NoError(t, f.db.Model(&domain.PickupVerification{}).
		Where("student_id = ? AND status = ?", f.studentID, domain.PickupVerificationPending).
		Count(&verifications).Error)
	assert.Equal(t, int64(1), verifications)
}

func TestTeacherPickupVerification_ExpiredOtherTeacherPendingCanBeTakenOver(t *testing.T) {
	f := newPickupVerificationFixture(t, "09:00")
	f.makeDropOff(t)
	authID := f.makeAuthorization(t)
	f.makeQR(t, authID, "Q-TAKEOVER-001")

	first, err := f.svc.VerifyPickup(context.Background(), f.tc, TeacherPickupVerifyInput{QRCode: "Q-TAKEOVER-001"})
	require.NoError(t, err)
	expiredID := first["verification_id"].(uint64)

	// 老师 A 扫码后未确认直接离开；超过 TTL 后老师 B 扫同一二维码。
	// 过期占位必须一视同仁地释放，否则 B 会拿到 40913，直到二维码当日失效。
	f.now = f.now.Add(pickupVerificationTTL + time.Second)
	otherTeacher := &TeacherPortalContext{
		UserID:         f.dropoffOperatorID,
		KindergartenID: f.kindergartenID,
		ClassID:        f.classID,
		ClassName:      f.tc.ClassName,
	}
	taken, err := f.svc.VerifyPickup(context.Background(), otherTeacher, TeacherPickupVerifyInput{QRCode: "Q-TAKEOVER-001"})
	require.NoError(t, err)
	assert.NotEqual(t, expiredID, taken["verification_id"])

	var stale domain.PickupVerification
	require.NoError(t, f.db.Where("id = ?", expiredID).First(&stale).Error)
	assert.Equal(t, domain.PickupVerificationExpired, stale.Status)
	assert.Nil(t, stale.ActiveQRCodeID, "过期占位必须释放唯一 active_qr_code_id")

	var fresh domain.PickupVerification
	require.NoError(t, f.db.Where("id = ?", taken["verification_id"].(uint64)).First(&fresh).Error)
	assert.Equal(t, domain.PickupVerificationPending, fresh.Status)
	assert.Equal(t, f.dropoffOperatorID, fresh.CreatedBy)
	require.NotNil(t, fresh.ActiveQRCodeID)

	confirmed, err := f.svc.ConfirmPickup(context.Background(), otherTeacher, TeacherPickupConfirmInput{VerificationID: fresh.ID})
	require.NoError(t, err)
	assert.NotZero(t, confirmed["record_id"])
}

func TestTeacherPickupVerification_ConfirmRejectsChangedDesignation(t *testing.T) {
	f := newPickupVerificationFixture(t, "09:00")
	f.makeDropOff(t)
	authID := f.makeAuthorization(t)
	f.makeQR(t, authID, "Q-DESIGNATION-001")

	verified, err := f.svc.VerifyPickup(context.Background(), f.tc, TeacherPickupVerifyInput{QRCode: "Q-DESIGNATION-001"})
	require.NoError(t, err)
	verificationID := verified["verification_id"].(uint64)

	otherAuth := &domain.PickupAuthorization{
		StudentID:    f.studentID,
		Name:         "爸爸（李四）",
		Phone:        "13900000000",
		Relation:     "father",
		Status:       1,
		ReviewStatus: 1,
		AuthType:     "permanent",
		AllowPickup:  true,
	}
	require.NoError(t, f.svc.pickup.CreateAuthorization(context.Background(), otherAuth))
	require.NoError(t, f.db.Model(&domain.PickupDailyDesignation{}).
		Where("student_id = ? AND date = ?", f.studentID, f.now.Format("2006-01-02")).
		Update("authorization_id", otherAuth.ID).Error)

	_, err = f.svc.ConfirmPickup(context.Background(), f.tc, TeacherPickupConfirmInput{VerificationID: verificationID})
	assert.ErrorIs(t, err, ErrTeacherInvalidQRCode)
	var records int64
	require.NoError(t, f.db.Model(&domain.PickupRecord{}).
		Where("student_id = ? AND type = ?", f.studentID, domain.PickupTypePickUp).
		Count(&records).Error)
	assert.Zero(t, records)
}

func TestTeacherPickupVerification_ConcurrentVerifyAndConfirmDoNotDeadlock(t *testing.T) {
	f := newPickupVerificationFixture(t, "09:00")
	f.makeDropOff(t)
	authID := f.makeAuthorization(t)
	f.makeQR(t, authID, "Q-VERIFY-CONFIRM-001")

	verified, err := f.svc.VerifyPickup(context.Background(), f.tc, TeacherPickupVerifyInput{QRCode: "Q-VERIFY-CONFIRM-001"})
	require.NoError(t, err)
	verificationID := verified["verification_id"].(uint64)

	type result struct {
		data map[string]any
		err  error
	}
	results := make(chan result, 2)
	var wg sync.WaitGroup
	wg.Add(2)
	go func() {
		defer wg.Done()
		data, err := f.svc.VerifyPickup(context.Background(), f.tc, TeacherPickupVerifyInput{QRCode: "Q-VERIFY-CONFIRM-001"})
		results <- result{data: data, err: err}
	}()
	go func() {
		defer wg.Done()
		data, err := f.svc.ConfirmPickup(context.Background(), f.tc, TeacherPickupConfirmInput{VerificationID: verificationID})
		results <- result{data: data, err: err}
	}()
	wg.Wait()
	close(results)

	var confirmed bool
	for item := range results {
		if item.err == nil && item.data != nil && item.data["record_id"] != nil {
			confirmed = true
		}
		if item.err != nil {
			assert.ErrorIs(t, item.err, ErrTeacherInvalidQRCode)
		}
	}
	assert.True(t, confirmed, "confirm 必须成功；verify 可重放或在该二维码焚毁后失败")
}
