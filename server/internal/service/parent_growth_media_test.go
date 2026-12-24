package service

// 成长相册（家长端）的按孩子隔离与分组回归。
//
// 修复前 ListGrowthMedia 返回 {list,total}，家长端读的是 groups —— 相册页永远走
// 「本月暂无照片」；且可见性用「家庭全部孩子」的班级集合，切到孩子 B 会看到 A 班照片。
// 这里用两个孩子两班级的真实库夹具把契约形状（groups[].date / groups[].media）与
// 「多孩不串」同时钉死。

import (
	"context"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"gorm.io/gorm"

	"kindergarten-server/internal/domain"
	"kindergarten-server/internal/repository"
)

// 独立 ID 段，避开 B05 的 9902xx 与开发库既有数据。
const (
	testAlbumKG        uint64 = 990301
	testAlbumClassA    uint64 = 990302
	testAlbumClassB    uint64 = 990303
	testAlbumStudentA  uint64 = 990304
	testAlbumStudentB  uint64 = 990305
	testAlbumParent    uint64 = 990306
	testAlbumTeacher   uint64 = 990307
	testAlbumLogA      uint64 = 990308
	testAlbumLogB      uint64 = 990309
	testAlbumLogAInd   uint64 = 990310
	testAlbumLogBInd   uint64 = 990311
	testAlbumMediaA1   uint64 = 990312
	testAlbumMediaA2   uint64 = 990313
	testAlbumMediaB1   uint64 = 990314
	testAlbumMediaAInd uint64 = 990315
	testAlbumMediaBInd uint64 = 990316
	testAlbumComment   uint64 = 990317
	testAlbumPhotoA    uint64 = 990318
	testAlbumPhotoB    uint64 = 990319
	testAlbumID        uint64 = 990320
	testAlbumYear      uint64 = 990321
	testAlbumSetting   uint64 = 990322
)

// cleanAlbumFixture 按 ID 硬删。软删行会占住唯一索引并污染重跑，一律 Unscoped。
func cleanAlbumFixture(db *gorm.DB) {
	logIDs := []uint64{testAlbumLogA, testAlbumLogB, testAlbumLogAInd, testAlbumLogBInd}
	db.Unscoped().Where("log_id IN ?", logIDs).Delete(&domain.GrowthComment{})
	db.Unscoped().Where("log_id IN ?", logIDs).Delete(&domain.GrowthMedia{})
	db.Unscoped().Where("log_id IN ?", logIDs).Delete(&domain.GrowthLogStudent{})
	db.Unscoped().Where("id IN ?", logIDs).Delete(&domain.GrowthDailyLog{})
	mediaIDs := []uint64{testAlbumMediaA1, testAlbumMediaA2, testAlbumMediaB1, testAlbumMediaAInd, testAlbumMediaBInd}
	db.Unscoped().Where("media_id IN ?", mediaIDs).Delete(&domain.GrowthMediaStudent{})
	db.Unscoped().Where("photo_id IN ?", []uint64{testAlbumPhotoA, testAlbumPhotoB}).Delete(&domain.AlbumPhotoStudent{})
	db.Unscoped().Where("id IN ?", []uint64{testAlbumPhotoA, testAlbumPhotoB}).Delete(&domain.AlbumPhoto{})
	db.Unscoped().Where("album_id = ?", testAlbumID).Delete(&domain.AlbumStudent{})
	db.Unscoped().Where("id = ?", testAlbumID).Delete(&domain.Album{})
	db.Unscoped().Where("id = ?", testAlbumSetting).Delete(&domain.KindergartenAppSetting{})
	db.Unscoped().Where("id = ?", testAlbumYear).Delete(&domain.AcademicYear{})
	studentIDs := []uint64{testAlbumStudentA, testAlbumStudentB}
	db.Unscoped().Where("student_id IN ?", studentIDs).Delete(&domain.StudentParent{})
	db.Unscoped().Where("user_id = ? AND kindergarten_id = ?", testAlbumParent, testAlbumKG).Delete(&domain.UserRole{})
	db.Unscoped().Where("id IN ?", studentIDs).Delete(&domain.Student{})
	db.Unscoped().Where("id IN ?", []uint64{testAlbumClassA, testAlbumClassB}).Delete(&domain.Class{})
	db.Unscoped().Where("id IN ?", []uint64{testAlbumParent, testAlbumTeacher}).Delete(&domain.User{})
	db.Unscoped().Where("id = ?", testAlbumKG).Delete(&domain.Kindergarten{})
}

type staticParentModuleAuthorizer struct {
	allowed bool
	reason  string
	calls   int
	module  string
}

func (a *staticParentModuleAuthorizer) Decide(_ context.Context, _ uint64, module string, _ bool) (ModuleDecision, error) {
	a.calls += 1
	a.module = module
	reason := a.reason
	if reason == "" {
		reason = "test"
	}
	return ModuleDecision{Allowed: a.allowed, Reason: reason}, nil
}

func setupAlbumFixture(t *testing.T) (*gorm.DB, *ParentPortalService) {
	t.Helper()
	return setupAlbumFixtureInDB(t, openHomeFeedTestDB(t))
}

func setupAlbumFixtureInDB(t *testing.T, db *gorm.DB) (*gorm.DB, *ParentPortalService) {
	t.Helper()
	require.NoError(t, db.AutoMigrate(
		&domain.Album{}, &domain.AlbumPhoto{}, &domain.AlbumStudent{}, &domain.AlbumPhotoStudent{}, &domain.ClassShareDecision{},
	))
	cleanAlbumFixture(db)
	t.Cleanup(func() { cleanAlbumFixture(db) })

	require.NoError(t, db.Create(&domain.User{
		BaseModel: domain.BaseModel{ID: testAlbumTeacher}, Nickname: "相册回归老师", PasswordHash: "x",
	}).Error)
	require.NoError(t, db.Create(&domain.User{
		BaseModel: domain.BaseModel{ID: testAlbumParent}, Nickname: "相册回归家长", PasswordHash: "x",
	}).Error)
	require.NoError(t, db.Create(&domain.Kindergarten{
		BaseModel: domain.BaseModel{ID: testAlbumKG}, Name: "测试园所-相册回归",
	}).Error)
	for _, cls := range []domain.Class{
		{BaseModel: domain.BaseModel{ID: testAlbumClassA}, KindergartenID: testAlbumKG, Name: "相册回归A班", Grade: "小班", Status: 1},
		{BaseModel: domain.BaseModel{ID: testAlbumClassB}, KindergartenID: testAlbumKG, Name: "相册回归B班", Grade: "大班", Status: 1},
	} {
		require.NoError(t, db.Create(&cls).Error)
	}

	// 开发库是严格模式：time.Time 零值会被 MySQL 拒绝，生日/入园日必须给真值。
	birthday := time.Date(2020, 3, 1, 0, 0, 0, 0, time.Local)
	for _, st := range []domain.Student{
		{SoftDeleteModel: domain.SoftDeleteModel{BaseModel: domain.BaseModel{ID: testAlbumStudentA}},
			KindergartenID: testAlbumKG, ClassID: testAlbumClassA, Name: "相册学生A", Status: 1,
			Birthday: birthday, EnrollDate: birthday},
		{SoftDeleteModel: domain.SoftDeleteModel{BaseModel: domain.BaseModel{ID: testAlbumStudentB}},
			KindergartenID: testAlbumKG, ClassID: testAlbumClassB, Name: "相册学生B", Status: 1,
			Birthday: birthday, EnrollDate: birthday},
	} {
		require.NoError(t, db.Create(&st).Error)
	}
	for _, sp := range []domain.StudentParent{
		{StudentID: testAlbumStudentA, UserID: testAlbumParent, Relation: domain.RelationMother, IsPrimary: true},
		{StudentID: testAlbumStudentB, UserID: testAlbumParent, Relation: domain.RelationFather},
	} {
		require.NoError(t, db.Create(&sp).Error)
	}
	kgID := testAlbumKG
	require.NoError(t, db.Create(&domain.UserRole{
		UserID: testAlbumParent, Role: "parent", KindergartenID: &kgID,
	}).Error)

	logs := []domain.GrowthDailyLog{
		{SoftDeleteModel: domain.SoftDeleteModel{BaseModel: domain.BaseModel{ID: testAlbumLogA}},
			KindergartenID: testAlbumKG, ClassID: testAlbumClassA, CreatorID: testAlbumTeacher,
			Date: time.Date(2026, 3, 19, 0, 0, 0, 0, time.Local), TargetType: 1, Content: "A班全班记录"},
		{SoftDeleteModel: domain.SoftDeleteModel{BaseModel: domain.BaseModel{ID: testAlbumLogB}},
			KindergartenID: testAlbumKG, ClassID: testAlbumClassB, CreatorID: testAlbumTeacher,
			Date: time.Date(2026, 3, 20, 0, 0, 0, 0, time.Local), TargetType: 1, Content: "B班全班记录"},
		{SoftDeleteModel: domain.SoftDeleteModel{BaseModel: domain.BaseModel{ID: testAlbumLogAInd}},
			KindergartenID: testAlbumKG, ClassID: testAlbumClassA, CreatorID: testAlbumTeacher,
			Date: time.Date(2026, 3, 5, 0, 0, 0, 0, time.Local), TargetType: 2, Content: "只发给A的个体记录"},
		{SoftDeleteModel: domain.SoftDeleteModel{BaseModel: domain.BaseModel{ID: testAlbumLogBInd}},
			KindergartenID: testAlbumKG, ClassID: testAlbumClassB, CreatorID: testAlbumTeacher,
			Date: time.Date(2026, 3, 4, 0, 0, 0, 0, time.Local), TargetType: 2, Content: "只发给B的个体记录"},
	}
	for _, l := range logs {
		require.NoError(t, db.Create(&l).Error)
	}
	for _, ls := range []domain.GrowthLogStudent{
		{LogID: testAlbumLogAInd, StudentID: testAlbumStudentA},
		{LogID: testAlbumLogBInd, StudentID: testAlbumStudentB},
	} {
		require.NoError(t, db.Create(&ls).Error)
	}

	// created_at 刻意落在 4 月：相册按「记录所属日期」归月，而不是按上传时刻。
	uploaded := time.Date(2026, 4, 2, 9, 0, 0, 0, time.Local)
	logID := func(v uint64) *uint64 { return &v }
	for _, md := range []domain.GrowthMedia{
		{BaseModel: domain.BaseModel{ID: testAlbumMediaA1, CreatedAt: uploaded},
			KindergartenID: testAlbumKG, ClassID: testAlbumClassA, LogID: logID(testAlbumLogA),
			UploaderID: testAlbumTeacher, FileURL: "https://cdn.test/a1.jpg", ThumbURL: "https://cdn.test/a1_thumb.jpg",
			FileType: "image"},
		{BaseModel: domain.BaseModel{ID: testAlbumMediaA2, CreatedAt: uploaded.Add(time.Minute)},
			KindergartenID: testAlbumKG, ClassID: testAlbumClassA, LogID: logID(testAlbumLogA),
			UploaderID: testAlbumTeacher, FileURL: "https://cdn.test/a2.jpg", ThumbURL: "https://cdn.test/a2_thumb.jpg",
			FileType: "image"},
		{BaseModel: domain.BaseModel{ID: testAlbumMediaB1, CreatedAt: uploaded},
			KindergartenID: testAlbumKG, ClassID: testAlbumClassB, LogID: logID(testAlbumLogB),
			UploaderID: testAlbumTeacher, FileURL: "https://cdn.test/b1.jpg", ThumbURL: "https://cdn.test/b1_thumb.jpg",
			FileType: "image"},
		{BaseModel: domain.BaseModel{ID: testAlbumMediaAInd, CreatedAt: uploaded},
			KindergartenID: testAlbumKG, ClassID: testAlbumClassA, LogID: logID(testAlbumLogAInd),
			UploaderID: testAlbumTeacher, FileURL: "https://cdn.test/aind.jpg", ThumbURL: "https://cdn.test/aind_thumb.jpg",
			FileType: "image"},
		{BaseModel: domain.BaseModel{ID: testAlbumMediaBInd, CreatedAt: uploaded},
			KindergartenID: testAlbumKG, ClassID: testAlbumClassB, LogID: logID(testAlbumLogBInd),
			UploaderID: testAlbumTeacher, FileURL: "https://cdn.test/bind.jpg", ThumbURL: "https://cdn.test/bind_thumb.jpg",
			FileType: "image"},
	} {
		require.NoError(t, db.Create(&md).Error)
	}

	// 个体记录的正例也必须有逐图人工点名，仅指定收件人不构成确认。
	confirmed := domain.MediaStudentStatusConfirmed
	for mid, sid := range map[uint64]uint64{testAlbumMediaAInd: testAlbumStudentA, testAlbumMediaBInd: testAlbumStudentB} {
		require.NoError(t, db.Create(&domain.GrowthMediaStudent{MediaID: mid, StudentID: sid, ManualConfirmed: true, Status: &confirmed}).Error)
	}
	svc := NewParentPortalService(db,
		repository.NewParentRepo(db), repository.NewUserRoleRepo(db),
		repository.NewStudentRepo(db), repository.NewClassRepo(db),
		repository.NewPickupRepo(db), repository.NewCalendarRepo(db),
		repository.NewNoticeRepo(db))
	svc.SetModuleAuthorizer(&staticParentModuleAuthorizer{allowed: true})
	return db, svc
}

// albumGroups 取出 groups 并断言契约形状：每组含 date(string) 与 media([])。
func albumGroups(t *testing.T, data map[string]any) []map[string]any {
	t.Helper()
	raw, ok := data["groups"]
	require.True(t, ok, "相册响应必须含 groups（契约 GET /parent/growth/album）")
	groups, ok := raw.([]map[string]any)
	require.True(t, ok, "groups 必须是对象数组")
	for _, g := range groups {
		_, ok := g["date"].(string)
		require.True(t, ok, "group.date 必须是 YYYY-MM-DD 字符串")
		_, ok = g["media"].([]map[string]any)
		require.True(t, ok, "group.media 必须是对象数组")
	}
	return groups
}

func albumMediaIDs(t *testing.T, groups []map[string]any) []uint64 {
	t.Helper()
	ids := make([]uint64, 0)
	for _, g := range groups {
		for _, m := range g["media"].([]map[string]any) {
			id, ok := m["id"].(uint64)
			require.True(t, ok, "media.id 必须是 uint64")
			ids = append(ids, id)
		}
	}
	return ids
}

// 核心回归：切到孩子 A 只看到 A 班全班记录与发给 A 的个体记录，B 的照片不得混入。
func TestParentGrowthAlbum_GroupsScopedToCurrentStudent(t *testing.T) {
	db, svc := setupAlbumFixture(t)
	ctx := context.Background()
	confirmed := domain.MediaStudentStatusConfirmed
	for _, mediaID := range []uint64{testAlbumMediaA1, testAlbumMediaA2} {
		require.NoError(t, db.Create(&domain.GrowthMediaStudent{
			MediaID: mediaID, StudentID: testAlbumStudentA, ManualConfirmed: true, Status: &confirmed,
		}).Error)
	}
	require.NoError(t, db.Create(&domain.GrowthMediaStudent{
		MediaID: testAlbumMediaB1, StudentID: testAlbumStudentB, ManualConfirmed: true, Status: &confirmed,
	}).Error)

	pcA, err := svc.ResolveContext(ctx, testAlbumParent, testAlbumKG, ptrU64(testAlbumStudentA))
	require.NoError(t, err)
	dataA, err := svc.ListGrowthMedia(ctx, pcA, 2026, 3)
	require.NoError(t, err)

	groupsA := albumGroups(t, dataA)
	idsA := albumMediaIDs(t, groupsA)
	assert.ElementsMatch(t, []uint64{testAlbumMediaA1, testAlbumMediaA2, testAlbumMediaAInd}, idsA,
		"A 应看到 A 班全班记录媒体与发给 A 的个体记录媒体")
	assert.NotContains(t, idsA, testAlbumMediaB1, "B 班全班记录媒体不得出现在 A 的相册")
	assert.NotContains(t, idsA, testAlbumMediaBInd, "发给 B 的个体记录媒体不得出现在 A 的相册")
	assert.Equal(t, 3, dataA["total"], "total 应为本次返回的媒体条数")

	// 分组键是记录日期（日志 date），不是上传时刻（媒体 created_at 落在 4 月）。
	require.Len(t, groupsA, 2, "A 的两条记录分属两天，应有两个日期分组")
	assert.Equal(t, "2026-03-19", groupsA[0]["date"], "分组按日期倒序，最新在前")
	assert.ElementsMatch(t, []uint64{testAlbumMediaA1, testAlbumMediaA2}, albumMediaIDs(t, groupsA[:1]))
	assert.Equal(t, "2026-03-05", groupsA[1]["date"])
	assert.ElementsMatch(t, []uint64{testAlbumMediaAInd}, albumMediaIDs(t, groupsA[1:]))

	// 媒体项字段符合契约。
	first := groupsA[0]["media"].([]map[string]any)[0]
	for _, key := range []string{"id", "file_url", "thumb_url", "file_type", "log_id"} {
		_, ok := first[key]
		assert.True(t, ok, "媒体项缺少契约字段 %s", key)
	}

	pcB, err := svc.ResolveContext(ctx, testAlbumParent, testAlbumKG, ptrU64(testAlbumStudentB))
	require.NoError(t, err)
	dataB, err := svc.ListGrowthMedia(ctx, pcB, 2026, 3)
	require.NoError(t, err)
	idsB := albumMediaIDs(t, albumGroups(t, dataB))
	assert.ElementsMatch(t, []uint64{testAlbumMediaB1, testAlbumMediaBInd}, idsB,
		"B 只应看到 B 班与发给 B 的个体记录媒体")
	assert.NotContains(t, idsB, testAlbumMediaA1)
	assert.NotContains(t, idsB, testAlbumMediaAInd)
}

// 月份过滤按记录日期生效；空月份返回空数组而不是 null。
func TestParentGrowthAlbum_MonthFilterAndEmptyGroups(t *testing.T) {
	_, svc := setupAlbumFixture(t)
	ctx := context.Background()

	pc, err := svc.ResolveContext(ctx, testAlbumParent, testAlbumKG, ptrU64(testAlbumStudentA))
	require.NoError(t, err)

	// 媒体是 4 月上传的，但记录属于 3 月，因此 4 月查询不应命中。
	april, err := svc.ListGrowthMedia(ctx, pc, 2026, 4)
	require.NoError(t, err)
	groups := albumGroups(t, april)
	assert.Empty(t, groups)
	assert.Equal(t, 0, april["total"])
	assert.Equal(t, 2026, april["year"])
	assert.Equal(t, 4, april["month"])

	march, err := svc.ListGrowthMedia(ctx, pc, 2026, 3)
	require.NoError(t, err)
	assert.NotEmpty(t, albumMediaIDs(t, albumGroups(t, march)))
}

// 同一文件同时出现在成长记录与班级相册时只返回一次，成长记录优先。
func TestParentGrowthAlbum_DedupesSharedFileURL(t *testing.T) {
	db, svc := setupAlbumFixture(t)
	ctx := context.Background()
	confirmed := domain.MediaStudentStatusConfirmed
	require.NoError(t, db.Create(&domain.GrowthMediaStudent{
		MediaID: testAlbumMediaA1, StudentID: testAlbumStudentA, ManualConfirmed: true, Status: &confirmed,
	}).Error)
	require.NoError(t, db.Create(&domain.Album{
		SoftDeleteModel: domain.SoftDeleteModel{BaseModel: domain.BaseModel{ID: testAlbumID}},
		KindergartenID:  testAlbumKG, ClassID: testAlbumClassA, CreatorID: testAlbumTeacher,
		Title: "同图相册", Category: domain.AlbumCategoryActivity,
		AlbumDate: time.Date(2026, 3, 18, 0, 0, 0, 0, time.Local), Status: domain.AlbumStatusPublished,
	}).Error)
	require.NoError(t, db.Create(&domain.AlbumPhoto{
		SubjectsConfirmed: true,
		BaseModel:         domain.BaseModel{ID: testAlbumPhotoA}, AlbumID: testAlbumID,
		FileURL: "https://cdn.test/a1.jpg", ThumbURL: "https://cdn.test/a1_thumb.jpg",
	}).Error)
	pcalAddParticipants(t, db, testAlbumKG, testAlbumID, testAlbumStudentA)

	pc, err := svc.ResolveContext(ctx, testAlbumParent, testAlbumKG, ptrU64(testAlbumStudentA))
	require.NoError(t, err)
	data, err := svc.ListGrowthMedia(ctx, pc, 0, 0)
	require.NoError(t, err)
	assert.ElementsMatch(t, []uint64{testAlbumMediaA1, testAlbumMediaAInd},
		albumMediaIDs(t, albumGroups(t, data)), "重复文件只保留成长记录条目")
	assert.Equal(t, map[string]any{"photos": 2, "videos": 0}, data["album_summary"])
}

// H12：转班后旧班级的全班记录不再进入当前相册，但明确发给孩子的个体记录保持可见。
func TestParentGrowthAlbum_TransferKeepsIndividualHistory(t *testing.T) {
	db, svc := setupAlbumFixture(t)
	ctx := context.Background()
	require.NoError(t, db.WithContext(ctx).Model(&domain.Student{}).
		Where("id = ?", testAlbumStudentA).Update("class_id", testAlbumClassB).Error)

	pc, err := svc.ResolveContext(ctx, testAlbumParent, testAlbumKG, ptrU64(testAlbumStudentA))
	require.NoError(t, err)
	data, err := svc.ListGrowthMedia(ctx, pc, 2026, 3)
	require.NoError(t, err)
	assert.ElementsMatch(t, []uint64{testAlbumMediaAInd}, albumMediaIDs(t, albumGroups(t, data)),
		"转班后只保留明确关联当前孩子的历史个体记录")
}

// 旧客户端仍可查询当前学期之外的历史月份；album_summary 保持当前学期口径。
func TestParentGrowthAlbum_LegacyMonthOutsideCurrentSemesterStillWorks(t *testing.T) {
	db, svc := setupAlbumFixture(t)
	ctx := context.Background()
	svc.mediaClock = func() time.Time {
		return time.Date(2026, 12, 11, 12, 0, 0, 0, time.Local)
	}
	require.NoError(t, db.Create(&domain.AcademicYear{
		BaseModel: domain.BaseModel{ID: testAlbumYear}, KindergartenID: testAlbumKG, Year: "2026-2027",
		SemesterSpringStart: "2027-03-01", SemesterSpringEnd: "2027-06-30",
		SemesterFallStart: "2026-09-01", SemesterFallEnd: "2027-01-31", IsCurrent: true,
	}).Error)
	require.NoError(t, db.Create(&domain.KindergartenAppSetting{
		BaseModel: domain.BaseModel{ID: testAlbumSetting}, KindergartenID: testAlbumKG, CurrentSemester: "fall",
		ExtraConfig: defaultExtraConfigJSON(),
	}).Error)
	confirmed := domain.MediaStudentStatusConfirmed
	for _, mediaID := range []uint64{testAlbumMediaA1, testAlbumMediaA2} {
		require.NoError(t, db.Create(&domain.GrowthMediaStudent{
			MediaID: mediaID, StudentID: testAlbumStudentA, ManualConfirmed: true, Status: &confirmed,
		}).Error)
	}

	pc, err := svc.ResolveContext(ctx, testAlbumParent, testAlbumKG, ptrU64(testAlbumStudentA))
	require.NoError(t, err)
	march, err := svc.ListGrowthMedia(ctx, pc, 2026, 3)
	require.NoError(t, err)
	assert.ElementsMatch(t, []uint64{testAlbumMediaA1, testAlbumMediaA2, testAlbumMediaAInd},
		albumMediaIDs(t, albumGroups(t, march)), "旧客户端历史月查询不得被当前学期范围截断")
	assert.Equal(t, map[string]any{"photos": 0, "videos": 0}, march["album_summary"])

	current, err := svc.ListGrowthMedia(ctx, pc, 0, 0)
	require.NoError(t, err)
	assert.Empty(t, albumGroups(t, current), "默认聚合仍只返回当前学期")
	assert.Equal(t, map[string]any{"photos": 0, "videos": 0}, current["album_summary"])
}

// 上一学年即使仍标记 is_current，也不能在 2026-12-11 被当成当前学期。
func TestParentGrowthAlbum_PreviousAcademicYearMarkedCurrentIsNotCurrentSemester(t *testing.T) {
	db, svc := setupAlbumFixture(t)
	ctx := context.Background()
	svc.mediaClock = func() time.Time {
		return time.Date(2026, 12, 11, 12, 0, 0, 0, time.Local)
	}
	require.NoError(t, db.Model(&domain.GrowthDailyLog{}).
		Where("id IN ?", []uint64{testAlbumLogA, testAlbumLogAInd}).
		Update("date", time.Date(2026, 11, 18, 0, 0, 0, 0, time.Local)).Error)
	require.NoError(t, db.Create(&domain.AcademicYear{
		BaseModel: domain.BaseModel{ID: testAlbumYear}, KindergartenID: testAlbumKG, Year: "2025-2026",
		SemesterSpringStart: "2026-03-01", SemesterSpringEnd: "2026-06-30",
		SemesterFallStart: "2025-09-01", SemesterFallEnd: "2026-01-31", IsCurrent: true,
	}).Error)
	require.NoError(t, db.Create(&domain.KindergartenAppSetting{
		BaseModel: domain.BaseModel{ID: testAlbumSetting}, KindergartenID: testAlbumKG, CurrentSemester: "fall",
		ExtraConfig: defaultExtraConfigJSON(),
	}).Error)
	confirmed := domain.MediaStudentStatusConfirmed
	for _, mediaID := range []uint64{testAlbumMediaA1, testAlbumMediaA2} {
		require.NoError(t, db.Create(&domain.GrowthMediaStudent{
			MediaID: mediaID, StudentID: testAlbumStudentA, ManualConfirmed: true, Status: &confirmed,
		}).Error)
	}

	pc, err := svc.ResolveContext(ctx, testAlbumParent, testAlbumKG, ptrU64(testAlbumStudentA))
	require.NoError(t, err)
	data, err := svc.ListGrowthMedia(ctx, pc, 0, 0)
	require.NoError(t, err)
	assert.ElementsMatch(t, []uint64{testAlbumMediaA1, testAlbumMediaA2, testAlbumMediaAInd},
		albumMediaIDs(t, albumGroups(t, data)),
		"上一学年不覆盖当前日期时应回退全量可读，不能按 2025 秋季过滤 2026-11 媒体")
}

// 学期结束日按整天包含；不能用午夜时刻把结束日中午的媒体排除。
func TestParentGrowthAlbum_SemesterEndDateIncludesWholeDay(t *testing.T) {
	db, svc := setupAlbumFixture(t)
	ctx := context.Background()
	svc.mediaClock = func() time.Time {
		return time.Date(2026, 12, 11, 12, 0, 0, 0, time.Local)
	}
	require.NoError(t, db.Model(&domain.GrowthDailyLog{}).
		Where("id = ?", testAlbumLogA).
		Update("date", time.Date(2026, 12, 11, 0, 0, 0, 0, time.Local)).Error)
	require.NoError(t, db.Create(&domain.AcademicYear{
		BaseModel: domain.BaseModel{ID: testAlbumYear}, KindergartenID: testAlbumKG, Year: "2026-2027",
		SemesterSpringStart: "2027-03-01", SemesterSpringEnd: "2027-06-30",
		SemesterFallStart: "2026-09-01", SemesterFallEnd: "2026-12-11", IsCurrent: true,
	}).Error)
	require.NoError(t, db.Create(&domain.KindergartenAppSetting{
		BaseModel: domain.BaseModel{ID: testAlbumSetting}, KindergartenID: testAlbumKG, CurrentSemester: "fall",
		ExtraConfig: defaultExtraConfigJSON(),
	}).Error)
	confirmed := domain.MediaStudentStatusConfirmed
	for _, mediaID := range []uint64{testAlbumMediaA1, testAlbumMediaA2} {
		require.NoError(t, db.Create(&domain.GrowthMediaStudent{
			MediaID: mediaID, StudentID: testAlbumStudentA, ManualConfirmed: true, Status: &confirmed,
		}).Error)
	}

	pc, err := svc.ResolveContext(ctx, testAlbumParent, testAlbumKG, ptrU64(testAlbumStudentA))
	require.NoError(t, err)
	data, err := svc.ListGrowthMedia(ctx, pc, 0, 0)
	require.NoError(t, err)
	assert.ElementsMatch(t, []uint64{testAlbumMediaA1, testAlbumMediaA2},
		albumMediaIDs(t, albumGroups(t, data)),
		"结束日中午仍属于本学期；学期外的三月个体媒体不得被带回")
}

// 过期学年配置不是“当前学期”；未明确配置当前学期时保留全量可读，避免把媒体全部隐藏。
func TestParentGrowthAlbum_StaleAcademicYearDoesNotHideAllMedia(t *testing.T) {
	db, svc := setupAlbumFixture(t)
	ctx := context.Background()
	svc.mediaClock = func() time.Time {
		return time.Date(2026, 12, 11, 12, 0, 0, 0, time.Local)
	}
	require.NoError(t, db.Create(&domain.AcademicYear{
		BaseModel: domain.BaseModel{ID: testAlbumYear}, KindergartenID: testAlbumKG, Year: "2020-2021",
		SemesterSpringStart: "2021-03-01", SemesterSpringEnd: "2021-06-30",
		SemesterFallStart: "2020-09-01", SemesterFallEnd: "2021-01-31", IsCurrent: true,
	}).Error)
	confirmed := domain.MediaStudentStatusConfirmed
	for _, mediaID := range []uint64{testAlbumMediaA1, testAlbumMediaA2} {
		require.NoError(t, db.Create(&domain.GrowthMediaStudent{
			MediaID: mediaID, StudentID: testAlbumStudentA, ManualConfirmed: true, Status: &confirmed,
		}).Error)
	}

	pc, err := svc.ResolveContext(ctx, testAlbumParent, testAlbumKG, ptrU64(testAlbumStudentA))
	require.NoError(t, err)
	data, err := svc.ListGrowthMedia(ctx, pc, 0, 0)
	require.NoError(t, err)
	assert.ElementsMatch(t, []uint64{testAlbumMediaA1, testAlbumMediaA2, testAlbumMediaAInd},
		albumMediaIDs(t, albumGroups(t, data)), "过期学年不得被猜测为当前学期并隐藏全部媒体")
}

// 月度兼容查询只过滤 groups，album_summary 仍统计当前学期全量。
func TestParentGrowthAlbum_MonthQueryKeepsSemesterSummary(t *testing.T) {
	db, svc := setupAlbumFixture(t)
	ctx := context.Background()
	svc.mediaClock = func() time.Time {
		return time.Date(2026, 4, 18, 12, 0, 0, 0, time.Local)
	}
	require.NoError(t, db.Create(&domain.AcademicYear{
		BaseModel: domain.BaseModel{ID: testAlbumYear}, KindergartenID: testAlbumKG, Year: "2025-2026",
		SemesterSpringStart: "2026-03-01", SemesterSpringEnd: "2026-06-30",
		SemesterFallStart: "2025-09-01", SemesterFallEnd: "2026-01-31", IsCurrent: true,
	}).Error)
	require.NoError(t, db.Create(&domain.KindergartenAppSetting{
		BaseModel: domain.BaseModel{ID: testAlbumSetting}, KindergartenID: testAlbumKG, CurrentSemester: "spring",
		ExtraConfig: defaultExtraConfigJSON(),
	}).Error)
	confirmed := domain.MediaStudentStatusConfirmed
	for _, mediaID := range []uint64{testAlbumMediaA1, testAlbumMediaA2} {
		require.NoError(t, db.Create(&domain.GrowthMediaStudent{
			MediaID: mediaID, StudentID: testAlbumStudentA, ManualConfirmed: true, Status: &confirmed,
		}).Error)
	}
	require.NoError(t, db.Create(&domain.Album{
		SoftDeleteModel: domain.SoftDeleteModel{BaseModel: domain.BaseModel{ID: testAlbumID}},
		KindergartenID:  testAlbumKG, ClassID: testAlbumClassA, CreatorID: testAlbumTeacher,
		Title: "四月相册", Category: domain.AlbumCategoryActivity,
		AlbumDate: time.Date(2026, 4, 18, 0, 0, 0, 0, time.Local), Status: domain.AlbumStatusPublished,
	}).Error)
	require.NoError(t, db.Create(&domain.AlbumPhoto{
		SubjectsConfirmed: true,
		BaseModel:         domain.BaseModel{ID: testAlbumPhotoA}, AlbumID: testAlbumID,
		FileURL: "https://cdn.test/april.jpg", ThumbURL: "https://cdn.test/april-thumb.jpg",
	}).Error)
	pcalLinkStudents(t, db, testAlbumKG, testAlbumPhotoA, testAlbumStudentA)
	pcalAddParticipants(t, db, testAlbumKG, testAlbumID, testAlbumStudentA)

	pc, err := svc.ResolveContext(ctx, testAlbumParent, testAlbumKG, ptrU64(testAlbumStudentA))
	require.NoError(t, err)
	data, err := svc.ListGrowthMedia(ctx, pc, 2026, 3)
	require.NoError(t, err)
	assert.ElementsMatch(t, []uint64{testAlbumMediaA1, testAlbumMediaA2, testAlbumMediaAInd},
		albumMediaIDs(t, albumGroups(t, data)), "三月查询不返回四月相册照片")
	assert.Equal(t, map[string]any{"photos": 4, "videos": 0}, data["album_summary"],
		"summary 仍包含当前学期四月的班级相册照片")
}

// 夹具清理证据：按固定 ID 硬删后，各表不得残留（软删行会占唯一索引并污染重跑）。
func TestParentGrowthFixture_CleanupByIDLeavesNoResidue(t *testing.T) {
	db, _ := setupAlbumFixture(t)
	require.NoError(t, db.Create(&domain.GrowthComment{
		SoftDeleteModel: domain.SoftDeleteModel{BaseModel: domain.BaseModel{ID: testAlbumComment}},
		LogID:           testAlbumLogA, UserID: testAlbumParent, Content: "清理证据用评论",
	}).Error)

	count := func(model any, q string, args ...any) int64 {
		var n int64
		require.NoError(t, db.Unscoped().Model(model).Where(q, args...).Count(&n).Error)
		return n
	}
	mediaIDs := []uint64{testAlbumMediaA1, testAlbumMediaA2, testAlbumMediaB1, testAlbumMediaAInd, testAlbumMediaBInd}
	logIDs := []uint64{testAlbumLogA, testAlbumLogB, testAlbumLogAInd, testAlbumLogBInd}
	studentIDs := []uint64{testAlbumStudentA, testAlbumStudentB}

	before := map[string]int64{
		"growth_media":        count(&domain.GrowthMedia{}, "id IN ?", mediaIDs),
		"growth_daily_logs":   count(&domain.GrowthDailyLog{}, "id IN ?", logIDs),
		"growth_log_students": count(&domain.GrowthLogStudent{}, "log_id IN ?", logIDs),
		"growth_comments":     count(&domain.GrowthComment{}, "log_id IN ?", logIDs),
		"student_parents":     count(&domain.StudentParent{}, "student_id IN ?", studentIDs),
		"students":            count(&domain.Student{}, "id IN ?", studentIDs),
		"users":               count(&domain.User{}, "id IN ?", []uint64{testAlbumParent, testAlbumTeacher}),
		"kindergartens":       count(&domain.Kindergarten{}, "id = ?", testAlbumKG),
	}
	cleanAlbumFixture(db)
	after := map[string]int64{
		"growth_media":        count(&domain.GrowthMedia{}, "id IN ?", mediaIDs),
		"growth_daily_logs":   count(&domain.GrowthDailyLog{}, "id IN ?", logIDs),
		"growth_log_students": count(&domain.GrowthLogStudent{}, "log_id IN ?", logIDs),
		"growth_comments":     count(&domain.GrowthComment{}, "log_id IN ?", logIDs),
		"student_parents":     count(&domain.StudentParent{}, "student_id IN ?", studentIDs),
		"students":            count(&domain.Student{}, "id IN ?", studentIDs),
		"users":               count(&domain.User{}, "id IN ?", []uint64{testAlbumParent, testAlbumTeacher}),
		"kindergartens":       count(&domain.Kindergarten{}, "id = ?", testAlbumKG),
	}
	t.Logf("cleanup before=%v after=%v", before, after)
	for table, n := range after {
		assert.Zero(t, n, "%s 清理后不应残留", table)
	}
}

func TestParentGrowthAlbum_ClasswideMediaRequiresConfirmedCurrentChild(t *testing.T) {
	db, svc := setupAlbumFixture(t)
	ctx := context.Background()
	confirmed := domain.MediaStudentStatusConfirmed
	suggested := domain.MediaStudentStatusSuggested
	for _, row := range []domain.GrowthMediaStudent{
		{MediaID: testAlbumMediaA1, StudentID: testAlbumStudentA, ManualConfirmed: true, Status: &confirmed},
		{MediaID: testAlbumMediaA2, StudentID: testAlbumStudentB, ManualConfirmed: true, Status: &confirmed},
		{MediaID: testAlbumMediaA2, StudentID: testAlbumStudentA, Status: &suggested},
	} {
		require.NoError(t, db.Create(&row).Error)
	}

	pc, err := svc.ResolveContext(ctx, testAlbumParent, testAlbumKG, ptrU64(testAlbumStudentA))
	require.NoError(t, err)
	data, err := svc.ListGrowthMedia(ctx, pc, 2026, 3)
	require.NoError(t, err)
	ids := albumMediaIDs(t, albumGroups(t, data))
	assert.ElementsMatch(t, []uint64{testAlbumMediaA1, testAlbumMediaAInd}, ids,
		"全班记录只返回已确认点名当前孩子的媒体；AI 建议与其他孩子媒体不得进入相册")
}

func TestParentGrowthAlbum_AggregatesClassAlbumPhotosAndSemesterSummary(t *testing.T) {
	db, svc := setupAlbumFixture(t)
	ctx := context.Background()
	confirmed := domain.MediaStudentStatusConfirmed
	require.NoError(t, db.Create(&domain.GrowthMediaStudent{
		MediaID: testAlbumMediaA1, StudentID: testAlbumStudentA, ManualConfirmed: true, Status: &confirmed,
	}).Error)
	require.NoError(t, db.Model(&domain.GrowthMedia{}).Where("id = ?", testAlbumMediaAInd).
		Update("file_type", "video").Error)

	albumDate := time.Date(2026, 3, 18, 0, 0, 0, 0, time.Local)
	require.NoError(t, db.Create(&domain.Album{
		SoftDeleteModel: domain.SoftDeleteModel{BaseModel: domain.BaseModel{ID: testAlbumID}},
		KindergartenID:  testAlbumKG, ClassID: testAlbumClassA, CreatorID: testAlbumTeacher,
		Title: "融合相册", Category: domain.AlbumCategoryActivity, AlbumDate: albumDate,
		PhotoCount: 2, Status: domain.AlbumStatusPublished,
	}).Error)
	for _, row := range []domain.AlbumPhoto{
		{SubjectsConfirmed: true, BaseModel: domain.BaseModel{ID: testAlbumPhotoA}, AlbumID: testAlbumID, FileURL: "https://cdn.test/album-a.jpg", ThumbURL: "https://cdn.test/album-a-thumb.jpg", SortNum: 0},
		{SubjectsConfirmed: true, BaseModel: domain.BaseModel{ID: testAlbumPhotoB}, AlbumID: testAlbumID, FileURL: "https://cdn.test/album-b.jpg", ThumbURL: "https://cdn.test/album-b-thumb.jpg", SortNum: 1},
	} {
		require.NoError(t, db.Create(&row).Error)
	}
	require.NoError(t, db.Create(&domain.AlbumStudent{
		KindergartenID: testAlbumKG, AlbumID: testAlbumID, StudentID: testAlbumStudentA,
	}).Error)
	require.NoError(t, db.Create(&domain.AlbumPhotoStudent{
		KindergartenID: testAlbumKG, PhotoID: testAlbumPhotoA, StudentID: testAlbumStudentA,
	}).Error)
	require.NoError(t, db.Create(&domain.AlbumPhotoStudent{
		KindergartenID: testAlbumKG, PhotoID: testAlbumPhotoB, StudentID: testAlbumStudentB,
	}).Error)

	pc, err := svc.ResolveContext(ctx, testAlbumParent, testAlbumKG, ptrU64(testAlbumStudentA))
	require.NoError(t, err)
	data, err := svc.ListGrowthMedia(ctx, pc, 0, 0)
	require.NoError(t, err)
	ids := albumMediaIDs(t, albumGroups(t, data))
	assert.ElementsMatch(t, []uint64{testAlbumMediaA1, testAlbumPhotoA}, ids,
		"成长相册应聚合成长媒体与包含当前孩子的班级相册照片，并排除其他孩子照片")
	summary, ok := data["album_summary"].(map[string]any)
	require.True(t, ok, "响应必须包含 album_summary")
	assert.Equal(t, 2, summary["photos"])
	assert.Equal(t, 0, summary["videos"], "独立成长视频不属于已确认单人照片")
}

func TestParentGrowthAlbum_DoesNotAggregateClassAlbumsWithoutAlbumEntitlement(t *testing.T) {
	db, svc := setupAlbumFixture(t)
	ctx := context.Background()
	confirmed := domain.MediaStudentStatusConfirmed
	require.NoError(t, db.Create(&domain.GrowthMediaStudent{
		MediaID: testAlbumMediaA1, StudentID: testAlbumStudentA, ManualConfirmed: true, Status: &confirmed,
	}).Error)
	require.NoError(t, db.Create(&domain.Album{
		SoftDeleteModel: domain.SoftDeleteModel{BaseModel: domain.BaseModel{ID: testAlbumID}},
		KindergartenID:  testAlbumKG, ClassID: testAlbumClassA, CreatorID: testAlbumTeacher,
		Title: "未授权班级相册", Category: domain.AlbumCategoryActivity,
		AlbumDate: time.Date(2026, 3, 18, 0, 0, 0, 0, time.Local), Status: domain.AlbumStatusPublished,
	}).Error)
	require.NoError(t, db.Create(&domain.AlbumPhoto{
		SubjectsConfirmed: true,
		BaseModel:         domain.BaseModel{ID: testAlbumPhotoA}, AlbumID: testAlbumID,
		FileURL: "https://cdn.test/unauthorized-album.jpg", ThumbURL: "https://cdn.test/unauthorized-album-thumb.jpg",
	}).Error)
	pcalAddParticipants(t, db, testAlbumKG, testAlbumID, testAlbumStudentA)
	authz := &staticParentModuleAuthorizer{allowed: false}
	svc.SetModuleAuthorizer(authz)

	pc, err := svc.ResolveContext(ctx, testAlbumParent, testAlbumKG, ptrU64(testAlbumStudentA))
	require.NoError(t, err)
	data, err := svc.ListGrowthMedia(ctx, pc, 0, 0)
	require.NoError(t, err)
	ids := albumMediaIDs(t, albumGroups(t, data))
	assert.ElementsMatch(t, []uint64{testAlbumMediaA1, testAlbumMediaAInd}, ids,
		"仅购 growth 未购 album 时不得通过成长相册聚合读取班级相册照片")
	assert.NotContains(t, ids, testAlbumPhotoA)
	assert.Equal(t, map[string]any{"photos": 2, "videos": 0}, data["album_summary"])
	assert.Equal(t, 1, authz.calls)
	assert.Equal(t, "album", authz.module)
}
