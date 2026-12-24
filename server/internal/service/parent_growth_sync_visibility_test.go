package service

// sync_to_feed 可见性收口回归（TC-GRW-072 / TC-PRN-GRW-010 / TC-NEW-VIS-0003/0006/0007）。
//
// 语义：
//   - target_type=1（全班记录）：sync_to_feed=1 才对家长可见（feed/详情/相册一致）；
//   - target_type=2（个体记录）：不受 sync_to_feed 影响，始终对目标孩子可见；
//   - 老师创建/编辑传 false 必须落库为 false（GORM default:true 零值陷阱）。
//
// 全部断言走真实 MySQL 夹具；清理一律 Unscoped 硬删。

import (
	"context"
	"encoding/json"
	"errors"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"

	"kindergarten-server/internal/config"
	"kindergarten-server/internal/domain"
	"kindergarten-server/internal/repository"
	"kindergarten-server/internal/testutil/testdb"
	"kindergarten-server/pkg/response"
)

const (
	testSyncKG       uint64 = 990401
	testSyncClassA   uint64 = 990402
	testSyncClassB   uint64 = 990403
	testSyncStudentA uint64 = 990404
	testSyncStudentB uint64 = 990405
	testSyncStudentC uint64 = 990406
	testSyncParent   uint64 = 990407
	testSyncTeacher  uint64 = 990408

	testSyncLogClassOn  uint64 = 990410 // A 班全班，已同步
	testSyncLogClassOff uint64 = 990411 // A 班全班，未同步
	testSyncLogClassB   uint64 = 990412 // B 班全班，已同步（非当前孩子班级）
	testSyncLogIndOnA   uint64 = 990413 // 发给 A，已同步
	testSyncLogIndOffA  uint64 = 990414 // 发给 A，未同步（个体豁免）
	testSyncLogIndOnC   uint64 = 990415 // 发给 C（非家长孩子）

	testSyncMediaClassOn  uint64 = 990420
	testSyncMediaClassOff uint64 = 990421
	testSyncMediaClassB   uint64 = 990422
	testSyncMediaIndOnA   uint64 = 990423
	testSyncMediaIndOffA  uint64 = 990424
	testSyncMediaIndOnC   uint64 = 990425
)

func cleanSyncFixture(db *gorm.DB) {
	logIDs := []uint64{
		testSyncLogClassOn, testSyncLogClassOff, testSyncLogClassB,
		testSyncLogIndOnA, testSyncLogIndOffA, testSyncLogIndOnC,
	}
	db.Unscoped().Where("log_id IN ?", logIDs).Delete(&domain.GrowthComment{})
	db.Unscoped().Where("log_id IN ?", logIDs).Delete(&domain.GrowthLike{})
	db.Unscoped().Where("log_id IN ?", logIDs).Delete(&domain.GrowthMedia{})
	db.Unscoped().Where("media_id IN ?", []uint64{
		testSyncMediaClassOn, testSyncMediaClassOff, testSyncMediaClassB,
		testSyncMediaIndOnA, testSyncMediaIndOffA, testSyncMediaIndOnC,
	}).Delete(&domain.GrowthMediaStudent{})
	db.Unscoped().Where("log_id IN ?", logIDs).Delete(&domain.GrowthLogStudent{})
	db.Unscoped().Where("id IN ?", logIDs).Delete(&domain.GrowthDailyLog{})
	studentIDs := []uint64{testSyncStudentA, testSyncStudentB, testSyncStudentC}
	db.Unscoped().Where("student_id IN ?", studentIDs).Delete(&domain.StudentParent{})
	db.Unscoped().Where("user_id = ? AND kindergarten_id = ?", testSyncParent, testSyncKG).Delete(&domain.UserRole{})
	db.Unscoped().Where("id IN ?", studentIDs).Delete(&domain.Student{})
	db.Unscoped().Where("id IN ?", []uint64{testSyncClassA, testSyncClassB}).Delete(&domain.Class{})
	db.Unscoped().Where("id IN ?", []uint64{testSyncParent, testSyncTeacher}).Delete(&domain.User{})
	db.Unscoped().Where("id = ?", testSyncKG).Delete(&domain.Kindergarten{})
}

// createSyncLog 用 Select 无法绕过 GORM 的 default:true 零值替换，这里创建后显式回写，
// 保证夹具表达的是「库里的真实值」。
func createSyncLog(t *testing.T, db *gorm.DB, l domain.GrowthDailyLog) {
	t.Helper()
	want := l.SyncToFeed
	require.NoError(t, db.Create(&l).Error)
	require.NoError(t, db.Model(&domain.GrowthDailyLog{}).Where("id = ?", l.ID).
		UpdateColumn("sync_to_feed", want).Error)
}

func boolPtr(v bool) *bool { return &v }

func createSyncMediaForLog(t *testing.T, db *gorm.DB, logID uint64) domain.GrowthMedia {
	t.Helper()
	id := logID
	row := domain.GrowthMedia{
		KindergartenID: testSyncKG, ClassID: testSyncClassA, LogID: &id, UploaderID: testSyncTeacher,
		FileURL: "https://cdn.test/sync-created-media.jpg", ThumbURL: "https://cdn.test/sync-created-media-thumb.jpg", FileType: "image",
	}
	require.NoError(t, db.Create(&row).Error)
	return row
}

func setupSyncFixture(t *testing.T) (*gorm.DB, *ParentPortalService) {
	t.Helper()
	db := testdb.Open(t)
	cleanSyncFixture(db)
	t.Cleanup(func() { cleanSyncFixture(db) })

	require.NoError(t, db.Create(&domain.User{
		BaseModel: domain.BaseModel{ID: testSyncTeacher}, Nickname: "同步可见性老师",
		Avatar: "https://cdn.test/avatar/teacher.png", PasswordHash: "x",
	}).Error)
	require.NoError(t, db.Create(&domain.User{
		BaseModel: domain.BaseModel{ID: testSyncParent}, Nickname: "同步可见性家长", PasswordHash: "x",
	}).Error)
	require.NoError(t, db.Create(&domain.Kindergarten{
		BaseModel: domain.BaseModel{ID: testSyncKG}, Name: "测试园所-同步可见性",
	}).Error)
	for _, cls := range []domain.Class{
		{BaseModel: domain.BaseModel{ID: testSyncClassA}, KindergartenID: testSyncKG, Name: "同步A班", Grade: "小班", Status: 1},
		{BaseModel: domain.BaseModel{ID: testSyncClassB}, KindergartenID: testSyncKG, Name: "同步B班", Grade: "大班", Status: 1},
	} {
		require.NoError(t, db.Create(&cls).Error)
	}

	birthday := time.Date(2020, 3, 1, 0, 0, 0, 0, time.Local)
	for _, st := range []domain.Student{
		{SoftDeleteModel: domain.SoftDeleteModel{BaseModel: domain.BaseModel{ID: testSyncStudentA}},
			KindergartenID: testSyncKG, ClassID: testSyncClassA, Name: "同步学生A", Status: 1,
			Avatar: "https://cdn.test/avatar/student-a.png", Birthday: birthday, EnrollDate: birthday},
		{SoftDeleteModel: domain.SoftDeleteModel{BaseModel: domain.BaseModel{ID: testSyncStudentB}},
			KindergartenID: testSyncKG, ClassID: testSyncClassB, Name: "同步学生B", Status: 1,
			Birthday: birthday, EnrollDate: birthday},
		{SoftDeleteModel: domain.SoftDeleteModel{BaseModel: domain.BaseModel{ID: testSyncStudentC}},
			KindergartenID: testSyncKG, ClassID: testSyncClassA, Name: "同步学生C", Status: 1,
			Birthday: birthday, EnrollDate: birthday},
	} {
		require.NoError(t, db.Create(&st).Error)
	}
	for _, sp := range []domain.StudentParent{
		{StudentID: testSyncStudentA, UserID: testSyncParent, Relation: domain.RelationMother, IsPrimary: true},
		{StudentID: testSyncStudentB, UserID: testSyncParent, Relation: domain.RelationFather},
	} {
		require.NoError(t, db.Create(&sp).Error)
	}
	kgID := testSyncKG
	require.NoError(t, db.Create(&domain.UserRole{
		UserID: testSyncParent, Role: "parent", KindergartenID: &kgID,
	}).Error)

	april := func(day int) time.Time { return time.Date(2026, 4, day, 0, 0, 0, 0, time.Local) }
	for _, l := range []domain.GrowthDailyLog{
		{SoftDeleteModel: domain.SoftDeleteModel{BaseModel: domain.BaseModel{ID: testSyncLogClassOn}},
			KindergartenID: testSyncKG, ClassID: testSyncClassA, CreatorID: testSyncTeacher,
			Date: time.Date(2026, 5, 10, 0, 0, 0, 0, time.Local), TargetType: 1, SyncToFeed: true,
			Content: "A班已同步全班记录"},
		{SoftDeleteModel: domain.SoftDeleteModel{BaseModel: domain.BaseModel{ID: testSyncLogClassOff}},
			KindergartenID: testSyncKG, ClassID: testSyncClassA, CreatorID: testSyncTeacher,
			Date: april(10), TargetType: 1, SyncToFeed: false, Content: "A班未同步全班记录"},
		{SoftDeleteModel: domain.SoftDeleteModel{BaseModel: domain.BaseModel{ID: testSyncLogClassB}},
			KindergartenID: testSyncKG, ClassID: testSyncClassB, CreatorID: testSyncTeacher,
			Date: april(22), TargetType: 1, SyncToFeed: true, Content: "B班全班记录"},
		{SoftDeleteModel: domain.SoftDeleteModel{BaseModel: domain.BaseModel{ID: testSyncLogIndOnA}},
			KindergartenID: testSyncKG, ClassID: testSyncClassA, CreatorID: testSyncTeacher,
			Date: april(20), TargetType: 2, SyncToFeed: true, Content: "发给A的个体记录"},
		{SoftDeleteModel: domain.SoftDeleteModel{BaseModel: domain.BaseModel{ID: testSyncLogIndOffA}},
			KindergartenID: testSyncKG, ClassID: testSyncClassA, CreatorID: testSyncTeacher,
			Date: april(21), TargetType: 2, SyncToFeed: false, Content: "关闭同步仍发给A的个体记录"},
		{SoftDeleteModel: domain.SoftDeleteModel{BaseModel: domain.BaseModel{ID: testSyncLogIndOnC}},
			KindergartenID: testSyncKG, ClassID: testSyncClassA, CreatorID: testSyncTeacher,
			Date: april(23), TargetType: 2, SyncToFeed: true, Content: "发给C的个体记录"},
	} {
		createSyncLog(t, db, l)
	}
	for _, ls := range []domain.GrowthLogStudent{
		{LogID: testSyncLogIndOnA, StudentID: testSyncStudentA},
		{LogID: testSyncLogIndOffA, StudentID: testSyncStudentA},
		{LogID: testSyncLogIndOnC, StudentID: testSyncStudentC},
	} {
		require.NoError(t, db.Create(&ls).Error)
	}

	logID := func(v uint64) *uint64 { return &v }
	media := []domain.GrowthMedia{
		{BaseModel: domain.BaseModel{ID: testSyncMediaClassOn}, KindergartenID: testSyncKG, ClassID: testSyncClassA,
			LogID: logID(testSyncLogClassOn), UploaderID: testSyncTeacher,
			FileURL: "https://cdn.test/sync-class-on.jpg", ThumbURL: "https://cdn.test/sync-class-on-thumb.jpg", FileType: "image"},
		{BaseModel: domain.BaseModel{ID: testSyncMediaClassOff}, KindergartenID: testSyncKG, ClassID: testSyncClassA,
			LogID: logID(testSyncLogClassOff), UploaderID: testSyncTeacher,
			FileURL: "https://cdn.test/sync-class-off.jpg", ThumbURL: "https://cdn.test/sync-class-off-thumb.jpg", FileType: "image"},
		{BaseModel: domain.BaseModel{ID: testSyncMediaClassB}, KindergartenID: testSyncKG, ClassID: testSyncClassB,
			LogID: logID(testSyncLogClassB), UploaderID: testSyncTeacher,
			FileURL: "https://cdn.test/sync-class-b.jpg", ThumbURL: "https://cdn.test/sync-class-b-thumb.jpg", FileType: "image"},
		{BaseModel: domain.BaseModel{ID: testSyncMediaIndOnA}, KindergartenID: testSyncKG, ClassID: testSyncClassA,
			LogID: logID(testSyncLogIndOnA), UploaderID: testSyncTeacher,
			FileURL: "https://cdn.test/sync-ind-a.jpg", ThumbURL: "https://cdn.test/sync-ind-a-thumb.jpg", FileType: "image"},
		{BaseModel: domain.BaseModel{ID: testSyncMediaIndOffA}, KindergartenID: testSyncKG, ClassID: testSyncClassA,
			LogID: logID(testSyncLogIndOffA), UploaderID: testSyncTeacher,
			FileURL: "https://cdn.test/sync-ind-off-a.jpg", ThumbURL: "https://cdn.test/sync-ind-off-a-thumb.jpg", FileType: "image"},
		{BaseModel: domain.BaseModel{ID: testSyncMediaIndOnC}, KindergartenID: testSyncKG, ClassID: testSyncClassA,
			LogID: logID(testSyncLogIndOnC), UploaderID: testSyncTeacher,
			FileURL: "https://cdn.test/sync-ind-c.jpg", ThumbURL: "https://cdn.test/sync-ind-c-thumb.jpg", FileType: "image"},
	}
	for _, md := range media {
		require.NoError(t, db.Create(&md).Error)
	}
	confirmed := domain.MediaStudentStatusConfirmed
	for _, mid := range []uint64{testSyncMediaClassOn, testSyncMediaIndOnA, testSyncMediaIndOffA} {
		require.NoError(t, db.Create(&domain.GrowthMediaStudent{
			MediaID: mid, StudentID: testSyncStudentA, ManualConfirmed: true, Status: &confirmed,
		}).Error)
	}

	svc := NewParentPortalService(db,
		repository.NewParentRepo(db), repository.NewUserRoleRepo(db),
		repository.NewStudentRepo(db), repository.NewClassRepo(db),
		repository.NewPickupRepo(db), repository.NewCalendarRepo(db),
		repository.NewNoticeRepo(db))
	return db, svc
}

func syncParentCtx(t *testing.T, svc *ParentPortalService) *ParentPortalContext {
	t.Helper()
	pc, err := svc.ResolveContext(context.Background(), testSyncParent, testSyncKG, ptrU64(testSyncStudentA))
	require.NoError(t, err)
	return pc
}

func syncFeedIDs(t *testing.T, feed map[string]any) []uint64 {
	t.Helper()
	list, ok := feed["list"].([]map[string]any)
	require.True(t, ok, "feed.list 类型应为 []map[string]any")
	ids := make([]uint64, 0, len(list))
	for _, item := range list {
		id, ok := item["id"].(uint64)
		require.True(t, ok, "feed item id 应为 uint64")
		ids = append(ids, id)
	}
	return ids
}

// AC1/AC2（feed）：全班记录关同步不可见；个体记录关同步仍对目标孩子可见。
func TestGrowthSyncToFeed_FeedVisibility(t *testing.T) {
	// TC-GRW-072 / TC-PRN-GRW-010 / TC-NEW-VIS-0014
	_, svc := setupSyncFixture(t)
	pc := syncParentCtx(t, svc)
	ctx := context.Background()

	// 指定当前孩子 A：只含 A 班可见的全班记录 + 发给 A 的个体记录。
	feedA, err := svc.ListGrowthFeed(ctx, pc, ptrU64(testSyncStudentA), 0, 0, 1, 50)
	require.NoError(t, err)
	idsA := syncFeedIDs(t, feedA)
	assert.Contains(t, idsA, testSyncLogClassOn, "已同步的全班记录必须可见")
	assert.NotContains(t, idsA, testSyncLogClassOff, "未同步的全班记录不得出现在 feed")
	assert.NotContains(t, idsA, testSyncLogClassB, "非当前孩子班级的全班记录不得出现")
	assert.Contains(t, idsA, testSyncLogIndOnA, "发给当前孩子的个体记录必须可见")
	assert.Contains(t, idsA, testSyncLogIndOffA, "个体记录不受 sync_to_feed 影响，必须仍可见")
	assert.NotContains(t, idsA, testSyncLogIndOnC, "发给其他孩子的个体记录不得出现")

	// 家庭级（不带 student_id）：A、B 两个班级的记录都可见，但未同步的全班记录仍不可见。
	feedFamily, err := svc.ListGrowthFeed(ctx, pc, nil, 0, 0, 1, 50)
	require.NoError(t, err)
	idsFamily := syncFeedIDs(t, feedFamily)
	assert.Contains(t, idsFamily, testSyncLogClassOn)
	assert.Contains(t, idsFamily, testSyncLogClassB, "家庭级 feed 应含另一个孩子班级的全班记录")
	assert.NotContains(t, idsFamily, testSyncLogClassOff, "未同步的全班记录对家庭级 feed 同样不可见")
	assert.Contains(t, idsFamily, testSyncLogIndOffA)
	assert.NotContains(t, idsFamily, testSyncLogIndOnC)
}

// AC1/AC2/AC5（详情）：未同步的全班记录 403；个体记录关同步仍可见；他人孩子个体记录越权 403。
func TestGrowthSyncToFeed_DetailAccess(t *testing.T) {
	_, svc := setupSyncFixture(t)
	pc := syncParentCtx(t, svc)
	ctx := context.Background()

	if _, err := svc.GrowthFeedDetail(ctx, pc, testSyncLogClassOn); err != nil {
		t.Fatalf("已同步的全班记录详情应可见：%v", err)
	}

	_, err := svc.GrowthFeedDetail(ctx, pc, testSyncLogClassOff)
	assert.ErrorIs(t, err, ErrParentForbidden, "未同步的全班记录详情必须拒绝访问")

	if _, err := svc.GrowthFeedDetail(ctx, pc, testSyncLogIndOffA); err != nil {
		t.Fatalf("个体记录不受 sync_to_feed 影响，详情应可见：%v", err)
	}

	_, err = svc.GrowthFeedDetail(ctx, pc, testSyncLogIndOnC)
	assert.ErrorIs(t, err, ErrParentForbidden, "他人孩子的个体记录按 ID 直取必须拒绝（越权）")
}

// AC1/AC4（相册）：月份过滤、非本班、他人孩子个体记录媒体全部排除（VIS-0003/0006/0007）。
func TestGrowthSyncToFeed_AlbumVisibility(t *testing.T) {
	_, svc := setupSyncFixture(t)
	pc := syncParentCtx(t, svc)
	ctx := context.Background()

	april, err := svc.ListGrowthMedia(ctx, pc, 2026, 4)
	require.NoError(t, err)
	aprilIDs := albumMediaIDs(t, albumGroups(t, april))
	assert.ElementsMatch(t, []uint64{testSyncMediaIndOnA, testSyncMediaIndOffA}, aprilIDs,
		"4 月只应含发给 A 的两条个体记录媒体")
	assert.NotContains(t, aprilIDs, testSyncMediaClassOff, "未同步全班记录的媒体不得出现")
	assert.NotContains(t, aprilIDs, testSyncMediaClassB, "其他班级的媒体不得出现")
	assert.NotContains(t, aprilIDs, testSyncMediaIndOnC, "其他孩子个体记录的媒体不得出现")
	assert.Equal(t, 2, april["total"])

	may, err := svc.ListGrowthMedia(ctx, pc, 2026, 5)
	require.NoError(t, err)
	mayIDs := albumMediaIDs(t, albumGroups(t, may))
	assert.Equal(t, []uint64{testSyncMediaClassOn}, mayIDs, "已同步的全班记录媒体按月正常返回")
	assert.Equal(t, 1, may["total"])
}

// AC3：创建/编辑传 false 必须落库为 false；并通过家长端读回验证（跨端一致）。
func TestGrowthSyncToFeed_CreateAndUpdatePersistFalse(t *testing.T) {
	db, svc := setupSyncFixture(t)
	pc := syncParentCtx(t, svc)
	ctx := context.Background()
	ts := NewTeacherPortalService(db, nil, nil, nil, nil, nil, config.FaceConfig{})
	tc := &TeacherPortalContext{UserID: testSyncTeacher, KindergartenID: testSyncKG, ClassID: testSyncClassA}

	var createdIDs []uint64
	t.Cleanup(func() {
		if len(createdIDs) > 0 {
			db.Unscoped().Where("id IN ?", createdIDs).Delete(&domain.GrowthDailyLog{})
		}
	})

	create := func(sync bool) uint64 {
		data, err := ts.CreateGrowthLog(ctx, tc, TeacherGrowthInput{
			Content: "同步落库回归", SyncToFeed: boolPtr(sync), TargetType: 1,
		})
		require.NoError(t, err)
		id, ok := data["id"].(uint64)
		require.True(t, ok)
		createdIDs = append(createdIDs, id)
		var stored bool
		require.NoError(t, db.Raw("SELECT sync_to_feed FROM growth_daily_logs WHERE id = ?", id).Scan(&stored).Error)
		assert.Equal(t, sync, stored, "创建传入 sync_to_feed=%v 必须落库为 %v", sync, sync)
		return id
	}

	offID := create(false)
	onID := create(true)

	// 跨端：老师创建为 false 的全班记录，家长 feed/详情均不可见；true 的可见。
	feed, err := svc.ListGrowthFeed(ctx, pc, ptrU64(testSyncStudentA), 0, 0, 1, 100)
	require.NoError(t, err)
	feedIDs := syncFeedIDs(t, feed)
	assert.Contains(t, feedIDs, onID, "老师发布 sync_to_feed=true 后家长 feed 应可见")
	assert.NotContains(t, feedIDs, offID, "老师发布 sync_to_feed=false 后家长 feed 不应可见")

	_, err = svc.GrowthFeedDetail(ctx, pc, offID)
	assert.ErrorIs(t, err, ErrParentForbidden)
	if _, err := svc.GrowthFeedDetail(ctx, pc, onID); err != nil {
		t.Fatalf("sync_to_feed=true 的记录详情应可见：%v", err)
	}

	// 编辑路径：true → false 必须落库，并立即对家长不可见。
	require.NoError(t, ts.UpdateGrowthLog(ctx, tc, onID, TeacherGrowthInput{
		Content: "同步落库回归-编辑", SyncToFeed: boolPtr(false), TargetType: 1,
	}))
	var afterUpdate bool
	require.NoError(t, db.Raw("SELECT sync_to_feed FROM growth_daily_logs WHERE id = ?", onID).Scan(&afterUpdate).Error)
	assert.False(t, afterUpdate, "编辑传 false 必须落库为 false")
	_, err = svc.GrowthFeedDetail(ctx, pc, onID)
	assert.ErrorIs(t, err, ErrParentForbidden, "编辑关闭同步后详情必须对家长不可见")

	// 编辑请求缺省 sync_to_feed 时不得把已有 false 改回 true。
	require.NoError(t, ts.UpdateGrowthLog(ctx, tc, onID, TeacherGrowthInput{
		Content: "同步落库回归-缺省字段", TargetType: 1,
	}))
	var afterOmitted bool
	require.NoError(t, db.Raw("SELECT sync_to_feed FROM growth_daily_logs WHERE id = ?", onID).Scan(&afterOmitted).Error)
	assert.False(t, afterOmitted, "编辑缺省 sync_to_feed 时必须保留原值")
}

// P1 回归：个体记录编辑目标后，旧目标的软删关联不得继续命中 feed/相册。
// TC-NEW-VIS-0015
func TestGrowthSyncToFeed_RemovedTargetHiddenAfterEdit(t *testing.T) {
	db, svc := setupSyncFixture(t)
	pc := syncParentCtx(t, svc)
	ctx := context.Background()
	ts := NewTeacherPortalService(db, nil, nil, nil, nil, nil, config.FaceConfig{})
	tc := &TeacherPortalContext{UserID: testSyncTeacher, KindergartenID: testSyncKG, ClassID: testSyncClassA}

	data, err := ts.CreateGrowthLog(ctx, tc, TeacherGrowthInput{
		Content: "个体目标编辑回收回归", Date: "2026-04-24", SyncToFeed: boolPtr(false), TargetType: 2,
		StudentIDs: []uint64{testSyncStudentA},
	})
	require.NoError(t, err)
	logID := data["id"].(uint64)
	t.Cleanup(func() {
		db.Unscoped().Where("log_id = ?", logID).Delete(&domain.GrowthMedia{})
		db.Unscoped().Where("log_id = ?", logID).Delete(&domain.GrowthLogStudent{})
		db.Unscoped().Where("id = ?", logID).Delete(&domain.GrowthDailyLog{})
	})
	media := createSyncMediaForLog(t, db, logID)

	require.NoError(t, ts.UpdateGrowthLog(ctx, tc, logID, TeacherGrowthInput{
		Content: "个体目标编辑回收回归-改为C", SyncToFeed: boolPtr(false), TargetType: 2,
		StudentIDs: []uint64{testSyncStudentC},
	}))

	feed, err := svc.ListGrowthFeed(ctx, pc, ptrU64(testSyncStudentA), 2026, 4, 1, 100)
	require.NoError(t, err)
	assert.NotContains(t, syncFeedIDs(t, feed), logID, "旧目标被移除后不得继续出现在 feed")

	album, err := svc.ListGrowthMedia(ctx, pc, 2026, 4)
	require.NoError(t, err)
	assert.NotContains(t, albumMediaIDs(t, albumGroups(t, album)), media.ID, "旧目标被移除后不得继续出现在相册")

	_, err = svc.GrowthFeedDetail(ctx, pc, logID)
	assert.ErrorIs(t, err, ErrParentForbidden, "旧目标被移除后详情必须拒绝")
}

// P2 回归：个体记录部分移除目标后，详情只返回仍有效的目标学生。
// TC-NEW-VIS-0018
func TestGrowthSyncToFeed_DetailExcludesRemovedTarget(t *testing.T) {
	db, svc := setupSyncFixture(t)
	pc := syncParentCtx(t, svc)
	ctx := context.Background()
	ts := NewTeacherPortalService(db, nil, nil, nil, nil, nil, config.FaceConfig{})
	tc := &TeacherPortalContext{UserID: testSyncTeacher, KindergartenID: testSyncKG, ClassID: testSyncClassA}

	data, err := ts.CreateGrowthLog(ctx, tc, TeacherGrowthInput{
		Content: "个体详情旧目标回归", SyncToFeed: boolPtr(false), TargetType: 2,
		StudentIDs: []uint64{testSyncStudentA, testSyncStudentC},
	})
	require.NoError(t, err)
	logID := data["id"].(uint64)
	t.Cleanup(func() {
		db.Unscoped().Where("log_id = ?", logID).Delete(&domain.GrowthLogStudent{})
		db.Unscoped().Where("id = ?", logID).Delete(&domain.GrowthDailyLog{})
	})

	require.NoError(t, ts.UpdateGrowthLog(ctx, tc, logID, TeacherGrowthInput{
		Content: "个体详情旧目标回归-仅保留A", SyncToFeed: boolPtr(false), TargetType: 2,
		StudentIDs: []uint64{testSyncStudentA},
	}))

	detail, err := svc.GrowthFeedDetail(ctx, pc, logID)
	require.NoError(t, err)
	related, ok := detail["related_students"].([]map[string]any)
	require.True(t, ok, "related_students 类型应为 []map[string]any")
	ids := make([]uint64, 0, len(related))
	for _, item := range related {
		ids = append(ids, item["id"].(uint64))
	}
	assert.ElementsMatch(t, []uint64{testSyncStudentA}, ids, "详情不得返回已软删移除的旧目标学生")
}

// P2 回归：学生转班后，历史个体记录仍按目标学生关联对家长可见。
// TC-NEW-VIS-0016
func TestGrowthSyncToFeed_TransferredStudentKeepsIndividualHistory(t *testing.T) {
	db, svc := setupSyncFixture(t)
	ctx := context.Background()
	ts := NewTeacherPortalService(db, nil, nil, nil, nil, nil, config.FaceConfig{})
	tc := &TeacherPortalContext{UserID: testSyncTeacher, KindergartenID: testSyncKG, ClassID: testSyncClassA}

	data, err := ts.CreateGrowthLog(ctx, tc, TeacherGrowthInput{
		Content: "转班个体历史回归", Date: "2026-04-25", SyncToFeed: boolPtr(false), TargetType: 2,
		StudentIDs: []uint64{testSyncStudentA},
	})
	require.NoError(t, err)
	logID := data["id"].(uint64)
	t.Cleanup(func() {
		db.Unscoped().Where("log_id = ?", logID).Delete(&domain.GrowthMedia{})
		db.Unscoped().Where("log_id = ?", logID).Delete(&domain.GrowthLogStudent{})
		db.Unscoped().Where("id = ?", logID).Delete(&domain.GrowthDailyLog{})
	})
	media := createSyncMediaForLog(t, db, logID)
	confirmed := domain.MediaStudentStatusConfirmed
	require.NoError(t, db.Create(&domain.GrowthMediaStudent{MediaID: media.ID, StudentID: testSyncStudentA, ManualConfirmed: true, Status: &confirmed}).Error)
	t.Cleanup(func() { db.Unscoped().Where("media_id = ?", media.ID).Delete(&domain.GrowthMediaStudent{}) })

	require.NoError(t, db.Model(&domain.Student{}).Where("id = ?", testSyncStudentA).
		Update("class_id", testSyncClassB).Error)
	pc, err := svc.ResolveContext(ctx, testSyncParent, testSyncKG, ptrU64(testSyncStudentA))
	require.NoError(t, err)

	feed, err := svc.ListGrowthFeed(ctx, pc, ptrU64(testSyncStudentA), 2026, 4, 1, 100)
	require.NoError(t, err)
	assert.Contains(t, syncFeedIDs(t, feed), logID, "转班不应让历史个体记录从 feed 消失")

	album, err := svc.ListGrowthMedia(ctx, pc, 2026, 4)
	require.NoError(t, err)
	assert.Contains(t, albumMediaIDs(t, albumGroups(t, album)), media.ID, "转班不应让历史个体记录媒体从相册消失")

	_, err = svc.GrowthFeedDetail(ctx, pc, logID)
	require.NoError(t, err, "转班后个体记录详情仍应可访问")
}

// P2 回归：创建请求缺省 sync_to_feed 时保持原默认值 true，显式 false 才关闭同步。
// TC-NEW-VIS-0017
func TestGrowthSyncToFeed_CreateDefaultsTrueWhenOmitted(t *testing.T) {
	db, svc := setupSyncFixture(t)
	pc := syncParentCtx(t, svc)
	ctx := context.Background()
	ts := NewTeacherPortalService(db, nil, nil, nil, nil, nil, config.FaceConfig{})
	tc := &TeacherPortalContext{UserID: testSyncTeacher, KindergartenID: testSyncKG, ClassID: testSyncClassA}

	data, err := ts.CreateGrowthLog(ctx, tc, TeacherGrowthInput{
		Content: "缺省同步开关回归", TargetType: 1,
	})
	require.NoError(t, err)
	logID := data["id"].(uint64)
	t.Cleanup(func() { db.Unscoped().Where("id = ?", logID).Delete(&domain.GrowthDailyLog{}) })

	var stored bool
	require.NoError(t, db.Raw("SELECT sync_to_feed FROM growth_daily_logs WHERE id = ?", logID).Scan(&stored).Error)
	assert.True(t, stored, "未传 sync_to_feed 时必须保持默认 true")

	feed, err := svc.ListGrowthFeed(ctx, pc, ptrU64(testSyncStudentA), 0, 0, 1, 100)
	require.NoError(t, err)
	assert.Contains(t, syncFeedIDs(t, feed), logID)
	_, err = svc.GrowthFeedDetail(ctx, pc, logID)
	require.NoError(t, err)
}

// P2 回归：sync_to_feed 回写失败必须连同主记录一起回滚，不能留下对家长可见的半状态。
func TestGrowthSyncToFeed_CreateRollbackOnSyncUpdateFailure(t *testing.T) {
	db, _ := setupSyncFixture(t)
	ctx := context.Background()
	ts := NewTeacherPortalService(db, nil, nil, nil, nil, nil, config.FaceConfig{})
	tc := &TeacherPortalContext{UserID: testSyncTeacher, KindergartenID: testSyncKG, ClassID: testSyncClassA}

	const content = "sync_to_feed 回写失败回滚回归"
	t.Cleanup(func() {
		db.Unscoped().Where("kindergarten_id = ? AND class_id = ? AND content = ?", testSyncKG, testSyncClassA, content).
			Delete(&domain.GrowthDailyLog{})
	})
	updateErr := errors.New("injected sync_to_feed update failure")
	const callbackName = "test:fail_growth_sync_to_feed_update"
	require.NoError(t, db.Callback().Update().Before("gorm:update").Register(callbackName, func(tx *gorm.DB) {
		if tx.Statement.Table == "growth_daily_logs" {
			_ = tx.AddError(updateErr)
		}
	}))
	t.Cleanup(func() { _ = db.Callback().Update().Remove(callbackName) })

	_, err := ts.CreateGrowthLog(ctx, tc, TeacherGrowthInput{
		Content: content, SyncToFeed: boolPtr(false), TargetType: 2,
		StudentIDs: []uint64{testSyncStudentA},
	})
	require.ErrorIs(t, err, updateErr)

	var count int64
	require.NoError(t, db.Model(&domain.GrowthDailyLog{}).
		Where("kindergarten_id = ? AND class_id = ? AND content = ?", testSyncKG, testSyncClassA, content).
		Count(&count).Error)
	assert.Zero(t, count, "回写失败时主记录必须回滚，不能留下半状态")
}

// AC5：响应层签名对 feed/detail/album 的 file_url/thumb_url/avatar 生效；未注入时保持原值。
func TestGrowthMediaSigning_FeedDetailAlbum(t *testing.T) {
	_, svc := setupSyncFixture(t)
	pc := syncParentCtx(t, svc)
	ctx := context.Background()

	response.SetMediaSigner(func(ref string, thumb bool) string {
		if thumb {
			return "signed-thumb:" + ref
		}
		return "signed:" + ref
	})
	defer response.SetMediaSigner(nil)

	feed, err := svc.ListGrowthFeed(ctx, pc, ptrU64(testSyncStudentA), 0, 0, 1, 50)
	require.NoError(t, err)
	feedData := envelopeData(t, feed)
	feedItem := jsonItemByID(t, feedData["list"], testSyncLogIndOnA)
	creator := feedItem["creator"].(map[string]any)
	assert.Equal(t, "signed:https://cdn.test/avatar/teacher.png", creator["avatar"], "feed 作者头像必须签名")
	feedMedia := jsonItems(feedItem["media"])
	require.NotEmpty(t, feedMedia, "feed 卡片应带媒体")
	assert.Equal(t, "signed:https://cdn.test/sync-ind-a.jpg", feedMedia[0]["file_url"])
	assert.Equal(t, "signed-thumb:https://cdn.test/sync-ind-a-thumb.jpg", feedMedia[0]["thumb_url"])

	detail, err := svc.GrowthFeedDetail(ctx, pc, testSyncLogIndOffA)
	require.NoError(t, err)
	detailData := envelopeData(t, detail)
	assert.Equal(t, "signed:https://cdn.test/avatar/teacher.png",
		detailData["creator"].(map[string]any)["avatar"], "detail 作者头像必须签名")
	related := jsonItems(detailData["related_students"])
	require.NotEmpty(t, related)
	assert.Equal(t, "signed:https://cdn.test/avatar/student-a.png", related[0]["avatar"], "详情相关孩子头像必须签名")
	detailMedia := jsonItems(detailData["media"])
	require.NotEmpty(t, detailMedia)
	assert.Equal(t, "signed:https://cdn.test/sync-ind-off-a.jpg", detailMedia[0]["file_url"])
	assert.Equal(t, "signed-thumb:https://cdn.test/sync-ind-off-a-thumb.jpg", detailMedia[0]["thumb_url"])

	album, err := svc.ListGrowthMedia(ctx, pc, 2026, 5)
	require.NoError(t, err)
	albumData := envelopeData(t, album)
	var albumFileURL, albumThumbURL string
	for _, group := range jsonItems(albumData["groups"]) {
		for _, md := range jsonItems(group["media"]) {
			albumFileURL = md["file_url"].(string)
			albumThumbURL = md["thumb_url"].(string)
		}
	}
	assert.Equal(t, "signed:https://cdn.test/sync-class-on.jpg", albumFileURL, "album file_url 必须签名")
	assert.Equal(t, "signed-thumb:https://cdn.test/sync-class-on-thumb.jpg", albumThumbURL, "album thumb_url 必须签名")

	// 未注入 signer：保持原值。
	response.SetMediaSigner(nil)
	rawDetail, err := svc.GrowthFeedDetail(ctx, pc, testSyncLogIndOffA)
	require.NoError(t, err)
	rawData := envelopeData(t, rawDetail)
	rawMedia := jsonItems(rawData["media"])
	require.NotEmpty(t, rawMedia)
	assert.Equal(t, "https://cdn.test/sync-ind-off-a.jpg", rawMedia[0]["file_url"], "未注入 signer 时 URL 保持原值")
	assert.Equal(t, "https://cdn.test/sync-ind-off-a-thumb.jpg", rawMedia[0]["thumb_url"])
}

// envelopeData 走真实的 response.OK 序列化路径（与 handler 相同），返回解码后的 data。
func envelopeData(t *testing.T, data any) map[string]any {
	t.Helper()
	gin.SetMode(gin.TestMode)
	w := httptest.NewRecorder()
	c, _ := gin.CreateTestContext(w)
	response.OK(c, data)
	var env struct {
		Data map[string]any `json:"data"`
	}
	require.NoError(t, json.Unmarshal(w.Body.Bytes(), &env), "响应必须是合法 JSON：%s", w.Body.String())
	return env.Data
}

func jsonItems(v any) []map[string]any {
	arr, _ := v.([]any)
	out := make([]map[string]any, 0, len(arr))
	for _, it := range arr {
		if m, ok := it.(map[string]any); ok {
			out = append(out, m)
		}
	}
	return out
}

func jsonItemByID(t *testing.T, v any, id uint64) map[string]any {
	t.Helper()
	for _, m := range jsonItems(v) {
		if fid, ok := m["id"].(float64); ok && uint64(fid) == id {
			return m
		}
	}
	t.Fatalf("JSON 数组缺少 id=%d 的条目", id)
	return nil
}

func TestGrowthPublicationReview(t *testing.T) {
	db, svc := setupSyncFixture(t)
	pc := syncParentCtx(t, svc)
	ctx := context.Background()
	ts := NewTeacherPortalService(db, nil, nil, nil, nil, nil, config.FaceConfig{})
	tc := &TeacherPortalContext{UserID: testSyncTeacher, KindergartenID: testSyncKG, ClassID: testSyncClassA}
	settings := domain.KindergartenAppSetting{KindergartenID: testSyncKG, ExtraConfig: `{"growth":{"need_audit":false}}`}
	require.NoError(t, db.Create(&settings).Error)
	var ids []uint64
	t.Cleanup(func() {
		db.Unscoped().Delete(&settings)
		if len(ids) > 0 {
			db.Unscoped().Where("kindergarten_id = ? AND target_type = ? AND target_id IN ?", testSyncKG, "growth", ids).Delete(&domain.ContentAudit{})
			db.Unscoped().Where("id IN ?", ids).Delete(&domain.GrowthDailyLog{})
		}
	})
	create := func(status string) uint64 {
		out, err := ts.CreateGrowthLog(ctx, tc, TeacherGrowthInput{Content: "审核测试", SyncToFeed: boolPtr(true), TargetType: 1})
		require.NoError(t, err)
		id := out["id"].(uint64)
		ids = append(ids, id)
		require.Equal(t, status, out["audit_status"])
		return id
	}
	check := func(id uint64, visible bool) {
		feed, err := svc.ListGrowthFeed(ctx, pc, ptrU64(testSyncStudentA), 0, 0, 1, 100)
		require.NoError(t, err)
		_, err = svc.GrowthFeedDetail(ctx, pc, id)
		if visible {
			require.NoError(t, err)
			assert.Contains(t, syncFeedIDs(t, feed), id)
		} else {
			require.ErrorIs(t, err, ErrParentNotFound)
			assert.NotContains(t, syncFeedIDs(t, feed), id)
		}
	}
	legacy := create("exempt")
	require.NoError(t, db.Model(&settings).Update("extra_config", `{"growth":{"need_audit":true}}`).Error)
	pending := create("pending")
	rejected := create("pending")
	audits := NewAuditService(repository.NewAuditRepo(db), repository.NewOperationLogRepo(db))
	_, err := audits.GetAuditStats(ctx, testSyncKG)
	require.NoError(t, err)
	check(legacy, true)
	check(pending, false)
	require.NoError(t, db.Model(&settings).Update("extra_config", `{"growth":{"need_audit":false}}`).Error)
	check(create("exempt"), true)
	check(pending, false)
	school := NewGrowthService(repository.NewGrowthRepo(db), repository.NewOperationLogRepo(db))
	_, err = school.AuditGrowthLog(ctx, testSyncKG, testSyncTeacher, rejected, AuditGrowthLogReq{Action: "reject", Remark: "退回"}, "", "")
	require.NoError(t, err)
	check(rejected, false)
	for _, id := range []uint64{rejected, legacy} {
		_, err = school.AuditGrowthLog(ctx, testSyncKG, testSyncTeacher, id, AuditGrowthLogReq{Action: "pass"}, "", "")
		require.ErrorIs(t, err, errGrowthNotFound)
	}
	check(rejected, false)
	check(legacy, true)
	_, err = school.AuditGrowthLog(ctx, testSyncKG, testSyncTeacher, pending, AuditGrowthLogReq{Action: "pass"}, "", "")
	require.NoError(t, err)
	check(pending, true)
}
