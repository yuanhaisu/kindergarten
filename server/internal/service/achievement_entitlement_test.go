package service

import (
	"bytes"
	"context"
	"fmt"
	"log/slog"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"

	"kindergarten-server/internal/domain"
	"kindergarten-server/internal/repository"
	"kindergarten-server/internal/testutil/fakeredis"
)

type achievementGrantFixture struct {
	db          *gorm.DB
	svc         *AchievementService
	redisServer *fakeredis.Server
	now         *time.Time
	kgID        uint64
	classID     uint64
	userID      uint64
	achievement uint64
	logID       uint64
	studentIDs  []uint64
}

func newAchievementGrantFixture(t *testing.T, state string) *achievementGrantFixture {
	t.Helper()
	return newAchievementGrantFixtureWithEnforcement(t, state, true)
}

func newAchievementGrantFixtureWithEnforcement(t *testing.T, state string, enforce bool) *achievementGrantFixture {
	t.Helper()
	db := openPlatformTestDB(t)
	ctx := context.Background()
	now := time.Date(2026, 12, 11, 12, 0, 0, 0, time.UTC)

	kg := &domain.Kindergarten{Name: "A19徽章授权测试-" + state, Status: domain.KindergartenStatusActive}
	require.NoError(t, db.Create(kg).Error)
	class := &domain.Class{KindergartenID: kg.ID, Name: "A19授权班", Grade: "小班", Status: 1}
	require.NoError(t, db.Create(class).Error)
	user := &domain.User{Nickname: "A19授权老师"}
	require.NoError(t, db.Create(user).Error)
	students := make([]domain.Student, 3)
	for i := range students {
		students[i] = domain.Student{
			KindergartenID: kg.ID,
			ClassID:        class.ID,
			Name:           "A19授权学生",
			Birthday:       now.AddDate(-4, 0, 0),
			EnrollDate:     now.AddDate(-1, 0, 0),
			Status:         1,
		}
		require.NoError(t, db.Create(&students[i]).Error)
	}
	achievement := &domain.Achievement{
		KindergartenID: kg.ID,
		Name:           "A19成长徽章",
		Category:       "growth",
		Status:         1,
	}
	require.NoError(t, db.Create(achievement).Error)
	log := &domain.GrowthDailyLog{
		KindergartenID: kg.ID,
		ClassID:        class.ID,
		CreatorID:      user.ID,
		Date:           now,
		Content:        "A19获奖见证",
		SyncToFeed:     true,
		TargetType:     1,
	}
	require.NoError(t, db.Create(log).Error)

	redisServer := fakeredis.New(t)
	ent := NewEntitlementService(
		repository.NewEntitlementRepo(db),
		repository.NewOrderRepo(db),
		repository.NewKindergartenRepo(db),
		NewEntitlementCache(redisServer.Client(t)),
		enforce,
	)
	ent.now = func() time.Time { return now }
	if state != "unpurchased" {
		expiresAt := now.Add(time.Hour)
		switch state {
		case "grace":
			expiresAt = now.Add(-time.Hour)
		case "expired":
			expiresAt = now.Add(-20 * 24 * time.Hour)
		}
		require.NoError(t, repository.NewEntitlementRepo(db).CreateBatch(ctx, []domain.Entitlement{{
			KindergartenID: kg.ID,
			ModuleCode:     "growth",
			Source:         domain.EntitlementSourceSubscription,
			StartsAt:       now.Add(-48 * time.Hour),
			ExpiresAt:      expiresAt,
		}}))
	}

	fixture := &achievementGrantFixture{
		db:          db,
		svc:         NewAchievementService(repository.NewAchievementRepo(db), repository.NewOperationLogRepo(db), db, ent),
		redisServer: redisServer,
		now:         &now,
		kgID:        kg.ID,
		classID:     class.ID,
		userID:      user.ID,
		achievement: achievement.ID,
		logID:       log.ID,
		studentIDs:  []uint64{students[0].ID, students[1].ID, students[2].ID},
	}
	t.Cleanup(func() {
		cleanupAchievementGrantFixture(t, fixture)
	})
	return fixture
}

func cleanupAchievementGrantFixture(t *testing.T, f *achievementGrantFixture) {
	t.Helper()
	db := f.db
	del := func(model any, query string, args ...any) {
		require.NoError(t, db.Unscoped().Where(query, args...).Delete(model).Error)
	}
	del(&domain.StudentAchievement{}, "achievement_id = ?", f.achievement)
	del(&domain.GrowthLogStudent{}, "log_id = ?", f.logID)
	del(&domain.GrowthDailyLog{}, "id = ?", f.logID)
	del(&domain.Achievement{}, "id = ?", f.achievement)
	del(&domain.Student{}, "kindergarten_id = ?", f.kgID)
	del(&domain.User{}, "id = ?", f.userID)
	del(&domain.Class{}, "id = ?", f.classID)
	del(&domain.Entitlement{}, "kindergarten_id = ?", f.kgID)
	del(&domain.Kindergarten{}, "id = ?", f.kgID)
}

func (f *achievementGrantFixture) grant(studentIDs []uint64) ([]uint64, error) {
	return f.svc.GrantToStudent(context.Background(), f.kgID, f.classID, f.userID, f.achievement, studentIDs, &f.logID)
}

func (f *achievementGrantFixture) grantCount(t *testing.T, studentID uint64) int64 {
	t.Helper()
	var count int64
	require.NoError(t, f.db.Unscoped().Model(&domain.StudentAchievement{}).
		Where("achievement_id = ? AND student_id = ?", f.achievement, studentID).
		Count(&count).Error)
	return count
}

// A19 critical P1：授予徽章会永久关联见证记录，只有成长模块在期内才允许写。
func TestAchievementGrantRequiresActiveGrowthEntitlement(t *testing.T) {
	for _, state := range []string{"active", "grace", "expired", "unpurchased"} {
		t.Run(state, func(t *testing.T) {
			fixture := newAchievementGrantFixture(t, state)
			studentID := fixture.studentIDs[0]

			granted, err := fixture.grant([]uint64{studentID})
			if state == "active" {
				require.NoError(t, err)
				assert.Equal(t, []uint64{studentID}, granted)
				assert.Equal(t, int64(1), fixture.grantCount(t, studentID))

				var row domain.StudentAchievement
				require.NoError(t, fixture.db.Where("achievement_id = ? AND student_id = ?", fixture.achievement, studentID).First(&row).Error)
				require.NotNil(t, row.LogID, "active 授予必须绑定见证记录")
				assert.Equal(t, fixture.logID, *row.LogID)
				return
			}

			require.ErrorIs(t, err, ErrGrantModuleUnavailable, "%s 园所不得授予徽章", state)
			assert.Empty(t, granted)
			assert.Zero(t, fixture.grantCount(t, studentID), "拒绝时不得写入 student_achievements，也不得绑定 log_id")
		})
	}
}

// D11 shadow mode 与 ModuleGate 一致：本应拒绝时记录 would_deny，但不阻断写入。
func TestAchievementGrantHonorsBillingShadowMode(t *testing.T) {
	for _, state := range []string{"grace", "expired", "unpurchased"} {
		t.Run(state, func(t *testing.T) {
			fixture := newAchievementGrantFixtureWithEnforcement(t, state, false)
			var logs bytes.Buffer
			previous := slog.Default()
			slog.SetDefault(slog.New(slog.NewTextHandler(&logs, &slog.HandlerOptions{Level: slog.LevelDebug})))
			t.Cleanup(func() { slog.SetDefault(previous) })

			studentID := fixture.studentIDs[0]
			granted, err := fixture.grant([]uint64{studentID})
			require.NoError(t, err, "enforcement=0 时 shadow mode 必须放行")
			assert.Equal(t, []uint64{studentID}, granted)
			assert.Equal(t, int64(1), fixture.grantCount(t, studentID))
			assert.Contains(t, logs.String(), "achievement grant would deny")
			assert.Contains(t, logs.String(), fmt.Sprintf("state=%s", state))
			assert.Contains(t, logs.String(), fmt.Sprintf("kindergarten_id=%d", fixture.kgID))
		})
	}
}

// 首次授予命中并缓存授权窗口后，时钟跨越 expiry 与 grace 边界仍必须拒绝。
func TestAchievementGrantCacheCannotBypassExpiryBoundaries(t *testing.T) {
	fixture := newAchievementGrantFixture(t, "active")
	expiresAt := fixture.now.Add(time.Hour)
	*fixture.now = expiresAt.Add(-time.Minute)

	firstStudentID := fixture.studentIDs[0]
	granted, err := fixture.grant([]uint64{firstStudentID})
	require.NoError(t, err)
	assert.Equal(t, []uint64{firstStudentID}, granted)
	cached, ttl := fixture.redisServer.Exists(entitlementCacheKey(fixture.kgID))
	require.True(t, cached, "首次授予必须缓存原始授权窗口，后续用例才覆盖缓存命中路径")
	assert.Positive(t, ttl)

	for _, tc := range []struct {
		name      string
		at        time.Time
		studentID uint64
	}{
		{"expiry 后宽限期", expiresAt.Add(time.Minute), fixture.studentIDs[1]},
		{"grace 结束后", expiresAt.Add(graceDuration + time.Minute), fixture.studentIDs[2]},
	} {
		t.Run(tc.name, func(t *testing.T) {
			*fixture.now = tc.at
			granted, err := fixture.grant([]uint64{tc.studentID})
			require.ErrorIs(t, err, ErrGrantModuleUnavailable)
			assert.Empty(t, granted)
			assert.Zero(t, fixture.grantCount(t, tc.studentID))
		})
	}

	var first domain.StudentAchievement
	require.NoError(t, fixture.db.Where("achievement_id = ? AND student_id = ?", fixture.achievement, firstStudentID).First(&first).Error)
	require.NotNil(t, first.LogID)
	assert.Equal(t, fixture.logID, *first.LogID, "已成功的授予记录保持不变")
}
