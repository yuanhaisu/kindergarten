package service

import (
	"context"
	"fmt"
	"sync"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"

	"kindergarten-server/internal/domain"
	"kindergarten-server/internal/repository"
)

// OS-ALB-4：家长端班级相册（openspec class-album-parent-sharing 5.1–5.6）。
//
// 打真实 MySQL（本地 configs/app.ini），固定 9971xx 夹具，t.Cleanup 硬删 0 残留。
// 覆盖 TC-NEW-PCA-0001–0010：
//   - 0001/0002 只返回已发布、未软删、同园同班的相册；
//   - 0003/0004 「我的孩子」照片级过滤与相册级参与者兜底；
//   - 0005/0006 G1 全班视图受逐张授权限制，旧 opt-out 不再整张隐藏照片；
//   - 0007 跨班/跨园 404；0008 过滤后顺序不变；
//   - 0009/0010 毕业 90 天窗口与退学/无时间戳立即拒绝。
//
// 守卫用例（映射到同批 TC 或作为补充证据）：多监护人任一关闭、多孩按当前孩子、
// 列表查询次数不随相册数增长、清理后 0 残留。
//
// 建表走测试内 AutoMigrate：本切片不允许重启 8080，测试不能依赖后端启动时迁移。

const (
	testPCALKg      uint64 = 997101 // 目标园所
	testPCALKgOther uint64 = 997102 // 他园

	testPCALClassA uint64 = 997110 // 目标班
	testPCALClassB uint64 = 997111 // 同园别班
	testPCALClassO uint64 = 997112 // 他园班级

	testPCALParentA  uint64 = 997120 // 我的孩子 A 的家长（主视图）
	testPCALParentB  uint64 = 997121 // B 的家长
	testPCALParentC  uint64 = 997122 // C 的家长：关闭班内共享
	testPCALParentA2 uint64 = 997123 // A 的另一位监护人（未关闭）
	testPCALParentE1 uint64 = 997124 // E 的监护人 1（未关闭）
	testPCALParentE2 uint64 = 997125 // E 的监护人 2（关闭 → 任一关闭即关闭）
	testPCALParentR  uint64 = 997126 // 留存边界学生的家长
	testPCALParentO  uint64 = 997127 // 他园家长

	testPCALStudentA uint64 = 997130 // 我的孩子（班 A）
	testPCALStudentB uint64 = 997131
	testPCALStudentC uint64 = 997132 // 家长关闭班内共享
	testPCALStudentE uint64 = 997134 // 多监护人：E1 开、E2 关
	testPCALStudentF uint64 = 997135 // 同一家长的另一个孩子（班 B）
	testPCALStudentG uint64 = 997136 // 毕业 89 天
	testPCALStudentH uint64 = 997137 // 毕业 90 天（固定 now 单测）
	testPCALStudentI uint64 = 997138 // 毕业 91 天
	testPCALStudentJ uint64 = 997139 // 退学/转园
	testPCALStudentK uint64 = 997140 // 毕业但无 status_changed_at
	testPCALStudentL uint64 = 997141 // 待入学（0）：正常访问
	testPCALStudentY uint64 = 997142 // 他园幼儿

	testPCALAlbumMain            uint64 = 997150 // 已发布主相册：12 张
	testPCALAlbumDraft           uint64 = 997151
	testPCALAlbumUnpub           uint64 = 997152
	testPCALAlbumDeleted         uint64 = 997153
	testPCALAlbumClassB          uint64 = 997154
	testPCALAlbumOtherKg         uint64 = 997155
	testPCALAlbumEmpty           uint64 = 997156 // 已发布但无照片
	testPCALAlbumOptOut          uint64 = 997157 // 已发布：opt-out 合影 + 对照照片
	testPCALAlbumCrossTenantLink uint64 = 997158

	// 主相册照片 ID = testPCALMainPhotoBase + sort_num。
	testPCALMainPhotoBase uint64 = 997160
	testPCALPhotoDraft    uint64 = 997172
	testPCALPhotoUnpub    uint64 = 997173
	testPCALPhotoDeleted  uint64 = 997174
	testPCALPhotoClassB   uint64 = 997175
	testPCALPhotoOtherKg  uint64 = 997176
	// opt-out 专辑：pair 关联 {A(查看者), C(关闭共享)}，
	// multiGuardian 关联 {A(查看者), E(多监护人，E2 关闭)}，ownOnly 只关联 A。
	testPCALPhotoOptOutPair uint64 = 997177
	testPCALPhotoAOwnOnly   uint64 = 997178
	testPCALPhotoMultiGuard uint64 = 997179
)

const pcalDay = 24 * time.Hour

func pcalTimePtr(t time.Time) *time.Time { return &t }

func pcalMainPhoto(sortNum int) uint64 { return testPCALMainPhotoBase + uint64(sortNum) }

func cleanupPCALData(t *testing.T, db *gorm.DB) {
	t.Helper()
	del := func(sql string, args ...any) {
		if err := db.Exec(sql, args...).Error; err != nil {
			t.Logf("cleanup: %v", err)
		}
	}
	// 关联表先删：album_photo_students 没有 album_id，只能经照片子查询找回。
	del(`DELETE FROM album_photo_students WHERE photo_id BETWEEN ? AND ? OR photo_id IN
		(SELECT id FROM album_photos WHERE album_id BETWEEN ? AND ?)`,
		testPCALMainPhotoBase, uint64(997179), testPCALAlbumMain, uint64(997159))
	del("DELETE FROM album_students WHERE album_id BETWEEN ? AND ?",
		testPCALAlbumMain, uint64(997159))
	del("DELETE FROM album_photos WHERE id BETWEEN ? AND ? OR album_id BETWEEN ? AND ?",
		testPCALMainPhotoBase, uint64(997179), testPCALAlbumMain, uint64(997159))
	del("DELETE FROM albums WHERE id BETWEEN ? AND ?", testPCALAlbumMain, uint64(997159))
	del("DELETE FROM class_share_decisions WHERE kindergarten_id IN (?, ?)", testPCALKg, testPCALKgOther)
	del("DELETE FROM parent_settings WHERE user_id BETWEEN ? AND ?",
		testPCALParentA, uint64(997129))
	del("DELETE FROM student_parents WHERE student_id BETWEEN ? AND ? OR user_id BETWEEN ? AND ?",
		testPCALStudentA, uint64(997149), testPCALParentA, uint64(997129))
	del("DELETE FROM users WHERE id BETWEEN ? AND ?", testPCALParentA, uint64(997129))
	del("DELETE FROM students WHERE id BETWEEN ? AND ?", testPCALStudentA, uint64(997149))
	del("DELETE FROM classes WHERE id BETWEEN ? AND ?", uint64(997110), uint64(997119))
	del("DELETE FROM kindergarten_app_settings WHERE kindergarten_id IN (?, ?)",
		testPCALKg, testPCALKgOther)
	del("DELETE FROM class_share_decisions WHERE kindergarten_id IN (?, ?)", testPCALKg, testPCALKgOther)
	del("DELETE FROM kindergartens WHERE id IN (?, ?)", testPCALKg, testPCALKgOther)
}

// pcalSetClasswide 写入/覆盖园所全班视图开关。先硬删再插：软删行仍占
// kindergarten_id 唯一索引，直接 Create 会撞键（Phase 1 踩过的坑）。
func pcalSetClasswide(t *testing.T, db *gorm.DB, kgID uint64, enabled bool) {
	t.Helper()
	require.NoError(t, db.Unscoped().
		Where("kindergarten_id = ?", kgID).Delete(&domain.KindergartenAppSetting{}).Error)
	require.NoError(t, db.Create(&domain.KindergartenAppSetting{
		KindergartenID:             kgID,
		CurrentSemester:            "spring",
		ClassAlbumClasswideEnabled: enabled,
		ExtraConfig:                defaultExtraConfigJSON(),
	}).Error)
}

type pcalFixture struct {
	db  *gorm.DB
	svc *ParentPortalService

	pcA  *ParentPortalContext // 当前孩子 A（班 A）
	pcB  *ParentPortalContext // 当前孩子 B
	pcC  *ParentPortalContext // 当前孩子 C（其家长关闭班内共享）
	pcE1 *ParentPortalContext // 当前孩子 E，监护人 1
	pcE2 *ParentPortalContext // 当前孩子 E，监护人 2（关闭）
	pcF  *ParentPortalContext // 同一家长的另一个孩子 F（班 B）
	pcG  *ParentPortalContext // 毕业 89 天
	pcI  *ParentPortalContext // 毕业 91 天
	pcJ  *ParentPortalContext // 退学/转园
	pcK  *ParentPortalContext // 毕业但无时间戳
	pcL  *ParentPortalContext // 待入学
	pcO  *ParentPortalContext // 他园家长
}

// pcalMigrateOnce 每个进程只建一次表，避免每个用例重复 AutoMigrate。
var pcalMigrateOnce sync.Once

func newPCALFixture(t *testing.T) *pcalFixture {
	t.Helper()
	db := openCLPTestDB(t)
	pcalMigrateOnce.Do(func() {
		require.NoError(t, db.AutoMigrate(
			&domain.Kindergarten{}, &domain.Class{}, &domain.User{},
			&domain.Student{}, &domain.StudentParent{}, &domain.ParentSetting{}, &domain.ClassShareDecision{},
			&domain.Album{}, &domain.AlbumPhoto{}, &domain.AlbumStudent{}, &domain.AlbumPhotoStudent{},
			&domain.KindergartenAppSetting{},
		))
	})
	cleanupPCALData(t, db)
	t.Cleanup(func() { cleanupPCALData(t, db) })

	require.NoError(t, db.Create(&domain.Kindergarten{
		BaseModel: domain.BaseModel{ID: testPCALKg}, Name: "测试园所-家长班级相册",
	}).Error)
	require.NoError(t, db.Create(&domain.Kindergarten{
		BaseModel: domain.BaseModel{ID: testPCALKgOther}, Name: "测试园所-家长班级相册他园",
	}).Error)
	for _, cl := range []struct {
		id   uint64
		kg   uint64
		name string
	}{
		{testPCALClassA, testPCALKg, "相册一班"},
		{testPCALClassB, testPCALKg, "相册二班"},
		{testPCALClassO, testPCALKgOther, "他园相册班"},
	} {
		require.NoError(t, db.Create(&domain.Class{
			BaseModel: domain.BaseModel{ID: cl.id}, KindergartenID: cl.kg,
			Name: cl.name, Grade: "小班", Status: 1,
		}).Error)
	}

	parents := []uint64{
		testPCALParentA, testPCALParentB, testPCALParentC, testPCALParentA2,
		testPCALParentE1, testPCALParentE2, testPCALParentR, testPCALParentO,
	}
	for _, id := range parents {
		require.NoError(t, db.Create(&domain.User{
			BaseModel: domain.BaseModel{ID: id},
			Nickname:  fmt.Sprintf("相册家长-%d", id),
			Phone:     fmt.Sprintf("1390001%04d", id%10000),
		}).Error)
	}

	now := time.Now()
	students := []struct {
		id       uint64
		kg       uint64
		classID  uint64
		name     string
		status   int8
		changed  *time.Time
		guardian []uint64
	}{
		{testPCALStudentA, testPCALKg, testPCALClassA, "幼儿A", 1, nil, []uint64{testPCALParentA, testPCALParentA2}},
		{testPCALStudentB, testPCALKg, testPCALClassA, "幼儿B", 1, nil, []uint64{testPCALParentB}},
		{testPCALStudentC, testPCALKg, testPCALClassA, "幼儿C", 1, nil, []uint64{testPCALParentC}},
		{testPCALStudentE, testPCALKg, testPCALClassA, "幼儿E", 1, nil, []uint64{testPCALParentE1, testPCALParentE2}},
		{testPCALStudentF, testPCALKg, testPCALClassB, "幼儿F", 1, nil, []uint64{testPCALParentA}},
		{testPCALStudentG, testPCALKg, testPCALClassA, "幼儿G", 2, pcalTimePtr(now.Add(-89 * pcalDay)), []uint64{testPCALParentR}},
		{testPCALStudentH, testPCALKg, testPCALClassA, "幼儿H", 2, pcalTimePtr(now.Add(-90 * pcalDay)), []uint64{testPCALParentR}},
		{testPCALStudentI, testPCALKg, testPCALClassA, "幼儿I", 2, pcalTimePtr(now.Add(-91 * pcalDay)), []uint64{testPCALParentR}},
		{testPCALStudentJ, testPCALKg, testPCALClassA, "幼儿J", 3, pcalTimePtr(now.Add(-time.Hour)), []uint64{testPCALParentR}},
		{testPCALStudentK, testPCALKg, testPCALClassA, "幼儿K", 2, nil, []uint64{testPCALParentR}},
		{testPCALStudentL, testPCALKg, testPCALClassA, "幼儿L", 0, nil, []uint64{testPCALParentR}},
		{testPCALStudentY, testPCALKgOther, testPCALClassO, "他园幼儿", 1, nil, []uint64{testPCALParentO}},
	}
	byID := make(map[uint64]*domain.Student, len(students))
	for i := range students {
		st := students[i]
		row := domain.Student{
			SoftDeleteModel: domain.SoftDeleteModel{BaseModel: domain.BaseModel{ID: st.id}},
			KindergartenID:  st.kg, ClassID: st.classID, Name: st.name,
			Status: st.status, StatusChangedAt: st.changed,
			Birthday: time.Now().AddDate(-4, 0, 0), EnrollDate: now,
		}
		require.NoError(t, db.Create(&row).Error)
		byID[st.id] = &row
		for _, userID := range st.guardian {
			require.NoError(t, db.Create(&domain.StudentParent{
				StudentID: st.id, UserID: userID, Relation: domain.RelationMother,
			}).Error)
		}
	}

	// 只有 C 与 E2 明确关闭班内共享；其余家长没有设置行（design D6 默认开启）。
	for _, userID := range []uint64{testPCALParentC, testPCALParentE2} {
		require.NoError(t, db.Create(&domain.ParentSetting{
			UserID: userID, KindergartenID: testPCALKg,
			AllowGrowthShare: false, AllowClassShare: false, AllowExternalShare: false,
			ShowPhoneToTeacher: true,
		}).Error)
	}

	baseDate := teacherPortalDay(time.Now())
	type albumSeed struct {
		id, kg, classID uint64
		status          string
		dayOffset       int
		photoCount      int
		deleted         bool
	}
	for _, a := range []albumSeed{
		{testPCALAlbumMain, testPCALKg, testPCALClassA, domain.AlbumStatusPublished, 0, 12, false},
		{testPCALAlbumDraft, testPCALKg, testPCALClassA, domain.AlbumStatusDraft, -1, 1, false},
		{testPCALAlbumUnpub, testPCALKg, testPCALClassA, domain.AlbumStatusUnpublished, -2, 1, false},
		{testPCALAlbumDeleted, testPCALKg, testPCALClassA, domain.AlbumStatusPublished, -3, 1, true},
		{testPCALAlbumClassB, testPCALKg, testPCALClassB, domain.AlbumStatusPublished, -4, 1, false},
		{testPCALAlbumOtherKg, testPCALKgOther, testPCALClassO, domain.AlbumStatusPublished, -5, 1, false},
		{testPCALAlbumEmpty, testPCALKg, testPCALClassA, domain.AlbumStatusPublished, -6, 0, false},
		{testPCALAlbumOptOut, testPCALKg, testPCALClassA, domain.AlbumStatusPublished, -7, 3, false},
	} {
		album := domain.Album{
			SoftDeleteModel: domain.SoftDeleteModel{BaseModel: domain.BaseModel{ID: a.id}},
			KindergartenID:  a.kg, ClassID: a.classID, CreatorID: testPCALParentR,
			Title:      fmt.Sprintf("相册-%d", a.id),
			Category:   domain.AlbumCategoryActivity,
			AlbumDate:  baseDate.AddDate(0, 0, a.dayOffset),
			CoverURL:   fmt.Sprintf("https://cdn.example.com/pcal/%d.jpg", a.id),
			PhotoCount: a.photoCount,
			Status:     a.status,
		}
		if a.status == domain.AlbumStatusPublished {
			at := baseDate
			album.PublishedAt = &at
			album.PublishedBy = testPCALParentR
		}
		if a.deleted {
			album.DeletedAt = gorm.DeletedAt{Time: time.Now(), Valid: true}
		}
		require.NoError(t, db.Create(&album).Error)
	}

	// 主相册 12 张照片：6 张对 A 可见（0/2/4/5/8/10）。
	mainLinks := map[int][]uint64{
		0:  {testPCALStudentA, testPCALStudentG},
		1:  {testPCALStudentB},
		2:  {testPCALStudentA, testPCALStudentB},
		3:  {testPCALStudentB},
		4:  {testPCALStudentA, testPCALStudentC},
		6:  {testPCALStudentB},
		7:  {testPCALStudentE},
		9:  {testPCALStudentB},
		10: {testPCALStudentA},
		11: {testPCALStudentB},
	}
	for i := 0; i < 12; i++ {
		pcalCreatePhoto(t, db, pcalMainPhoto(i), testPCALAlbumMain, i)
		if ids := mainLinks[i]; len(ids) > 0 {
			pcalLinkStudents(t, db, testPCALKg, pcalMainPhoto(i), ids...)
		}
	}
	// 相册级参与者：无逐张关联的照片（5/6/8）按它兜底。
	pcalAddParticipants(t, db, testPCALKg, testPCALAlbumMain,
		testPCALStudentA, testPCALStudentB, testPCALStudentG)
	pcalAddParticipants(t, db, testPCALKg, testPCALAlbumEmpty, testPCALStudentA)

	// opt-out 专辑的反事实夹具：两张合影都把查看者 A 直接关联进来，
	// 去掉 opt-out 过滤时 A 一定会看到它们；ownOnly 是只关联 A 的对照照片。
	//   pair        {A, C}：C 自己关闭共享（任一关闭）。
	//   multiGuard  {A, E}：E 的两位监护人只关了一位（E2），任何「全部关闭才算关」
	//                        的实现都会让 A 看到它 —— 这正是多监护人口径的反事实。
	pcalCreatePhoto(t, db, testPCALPhotoOptOutPair, testPCALAlbumOptOut, 0)
	pcalLinkStudents(t, db, testPCALKg, testPCALPhotoOptOutPair, testPCALStudentA, testPCALStudentC)
	pcalCreatePhoto(t, db, testPCALPhotoMultiGuard, testPCALAlbumOptOut, 1)
	pcalLinkStudents(t, db, testPCALKg, testPCALPhotoMultiGuard, testPCALStudentA, testPCALStudentE)
	pcalCreatePhoto(t, db, testPCALPhotoAOwnOnly, testPCALAlbumOptOut, 2)
	pcalLinkStudents(t, db, testPCALKg, testPCALPhotoAOwnOnly, testPCALStudentA)
	pcalAddParticipants(t, db, testPCALKg, testPCALAlbumOptOut, testPCALStudentA)

	for _, seed := range []struct {
		albumID uint64
		photoID uint64
		student uint64
	}{
		{testPCALAlbumDraft, testPCALPhotoDraft, testPCALStudentA},
		{testPCALAlbumUnpub, testPCALPhotoUnpub, testPCALStudentA},
		{testPCALAlbumDeleted, testPCALPhotoDeleted, testPCALStudentA},
		{testPCALAlbumClassB, testPCALPhotoClassB, testPCALStudentF},
		{testPCALAlbumOtherKg, testPCALPhotoOtherKg, testPCALStudentY},
	} {
		kg := testPCALKg
		if seed.albumID == testPCALAlbumOtherKg {
			kg = testPCALKgOther
		}
		pcalCreatePhoto(t, db, seed.photoID, seed.albumID, 0)
		pcalLinkStudents(t, db, kg, seed.photoID, seed.student)
	}

	ctxFor := func(userID uint64, st *domain.Student, students []domain.Student) *ParentPortalContext {
		return &ParentPortalContext{
			UserID: userID, KindergartenID: st.KindergartenID,
			CurrentStudent: st, Students: students,
		}
	}
	a := byID[testPCALStudentA]
	f := byID[testPCALStudentF]
	multiChild := []domain.Student{*a, *f}

	svc := newParentPortalServiceWithDB(db)
	svc.SetModuleAuthorizer(&staticParentModuleAuthorizer{allowed: true})
	return &pcalFixture{
		db:  db,
		svc: svc,
		pcA: ctxFor(testPCALParentA, a, multiChild),
		pcB: ctxFor(testPCALParentB, byID[testPCALStudentB], []domain.Student{*byID[testPCALStudentB]}),
		pcC: ctxFor(testPCALParentC, byID[testPCALStudentC], []domain.Student{*byID[testPCALStudentC]}),
		pcE1: ctxFor(testPCALParentE1, byID[testPCALStudentE],
			[]domain.Student{*byID[testPCALStudentE]}),
		pcE2: ctxFor(testPCALParentE2, byID[testPCALStudentE],
			[]domain.Student{*byID[testPCALStudentE]}),
		pcF: ctxFor(testPCALParentA, f, multiChild),
		pcG: ctxFor(testPCALParentR, byID[testPCALStudentG],
			[]domain.Student{*byID[testPCALStudentG]}),
		pcI: ctxFor(testPCALParentR, byID[testPCALStudentI],
			[]domain.Student{*byID[testPCALStudentI]}),
		pcJ: ctxFor(testPCALParentR, byID[testPCALStudentJ],
			[]domain.Student{*byID[testPCALStudentJ]}),
		pcK: ctxFor(testPCALParentR, byID[testPCALStudentK],
			[]domain.Student{*byID[testPCALStudentK]}),
		pcL: ctxFor(testPCALParentR, byID[testPCALStudentL],
			[]domain.Student{*byID[testPCALStudentL]}),
		pcO: ctxFor(testPCALParentO, byID[testPCALStudentY],
			[]domain.Student{*byID[testPCALStudentY]}),
	}
}

func pcalCreatePhoto(t *testing.T, db *gorm.DB, id, albumID uint64, sortNum int) {
	t.Helper()
	require.NoError(t, db.Create(&domain.AlbumPhoto{
		SubjectsConfirmed: true,
		BaseModel:         domain.BaseModel{ID: id},
		AlbumID:           albumID,
		FileURL:           fmt.Sprintf("https://cdn.example.com/pcal/%d.jpg", id),
		ThumbURL:          fmt.Sprintf("https://cdn.example.com/pcal/%d_thumb.jpg", id),
		Width:             1200, Height: 900, SortNum: sortNum,
	}).Error)
}

func pcalLinkStudents(t *testing.T, db *gorm.DB, kg, photoID uint64, studentIDs ...uint64) {
	t.Helper()
	for _, sid := range studentIDs {
		require.NoError(t, db.Create(&domain.AlbumPhotoStudent{
			KindergartenID: kg, PhotoID: photoID, StudentID: sid,
		}).Error)
	}
}

func pcalAddParticipants(t *testing.T, db *gorm.DB, kg, albumID uint64, studentIDs ...uint64) {
	t.Helper()
	for _, sid := range studentIDs {
		require.NoError(t, db.Create(&domain.AlbumStudent{
			KindergartenID: kg, AlbumID: albumID, StudentID: sid,
		}).Error)
	}
}

func pcalListItems(t *testing.T, data map[string]any) []map[string]any {
	t.Helper()
	items, ok := data["list"].([]map[string]any)
	require.True(t, ok, "list 必须是对象数组")
	return items
}

func pcalAlbumIDs(t *testing.T, data map[string]any) []uint64 {
	t.Helper()
	ids := make([]uint64, 0)
	for _, item := range pcalListItems(t, data) {
		id, ok := item["id"].(uint64)
		require.True(t, ok, "相册 id 必须是 uint64")
		ids = append(ids, id)
	}
	return ids
}

func pcalListItem(t *testing.T, data map[string]any, albumID uint64) map[string]any {
	t.Helper()
	for _, item := range pcalListItems(t, data) {
		if id, _ := item["id"].(uint64); id == albumID {
			return item
		}
	}
	require.FailNowf(t, "列表中缺少相册", "album=%d", albumID)
	return nil
}

func pcalDetailPhotoIDs(t *testing.T, detail map[string]any) []uint64 {
	t.Helper()
	photos, ok := detail["photos"].([]map[string]any)
	require.True(t, ok, "photos 必须是对象数组")
	ids := make([]uint64, 0, len(photos))
	for _, p := range photos {
		id, ok := p["id"].(uint64)
		require.True(t, ok, "照片 id 必须是 uint64")
		ids = append(ids, id)
	}
	return ids
}

func pcalCount(t *testing.T, db *gorm.DB, model any, query string, args ...any) int64 {
	t.Helper()
	var n int64
	require.NoError(t, db.Unscoped().Model(model).Where(query, args...).Count(&n).Error)
	return n
}

// TC-NEW-PCA-0001：本班已发布相册列表与详情都可见，列表只给元信息与可见张数。
func TestParentClassAlbumPublishedVisible(t *testing.T) {
	f := newPCALFixture(t)
	ctx := context.Background()

	data, err := f.svc.ListClassAlbums(ctx, f.pcA, 1, 20, ParentAlbumScopeMine)
	require.NoError(t, err)
	require.EqualValues(t, 3, data["total"], "本班已发布相册：主相册 + 空相册 + opt-out 专辑")

	item := pcalListItem(t, data, testPCALAlbumMain)
	assert.Equal(t, 12, item["photo_count"], "photo_count 是相册总张数")
	assert.Equal(t, 1, item["visible_photo_count"])
	assert.Equal(t, []string{"https://cdn.example.com/pcal/997170.jpg"}, item["cover_urls"])
	assert.Equal(t, "活动", item["category_label"])
	assert.NotContains(t, item, "status", "家长端不暴露运营状态")

	detail, err := f.svc.GetClassAlbum(ctx, f.pcA, testPCALAlbumMain, ParentAlbumScopeMine)
	require.NoError(t, err)
	assert.EqualValues(t, testPCALAlbumMain, detail["id"])
	assert.Equal(t, 1, detail["visible_photo_count"])
	assert.Len(t, pcalDetailPhotoIDs(t, detail), 1)
}

// TC-NEW-PCA-0002：草稿、已下架、软删相册不在列表里，详情 404；空相册只给元信息。
func TestParentClassAlbumOnlyPublishedVisible(t *testing.T) {
	f := newPCALFixture(t)
	ctx := context.Background()

	data, err := f.svc.ListClassAlbums(ctx, f.pcA, 1, 20, ParentAlbumScopeMine)
	require.NoError(t, err)
	assert.ElementsMatch(t,
		[]uint64{testPCALAlbumMain, testPCALAlbumEmpty, testPCALAlbumOptOut},
		pcalAlbumIDs(t, data))

	for _, hidden := range []uint64{testPCALAlbumDraft, testPCALAlbumUnpub, testPCALAlbumDeleted} {
		_, err := f.svc.GetClassAlbum(ctx, f.pcA, hidden, ParentAlbumScopeMine)
		require.ErrorIs(t, err, ErrParentNotFound, "相册 %d 不可见", hidden)
	}

	empty := pcalListItem(t, data, testPCALAlbumEmpty)
	assert.Equal(t, 0, empty["visible_photo_count"])
	assert.Equal(t, []string{}, empty["cover_urls"], "无可见照片时封面是空数组而不是 null")
}

// TC-NEW-PCA-0003：不含自己孩子的照片被过滤；有逐张关联时以逐张为准。
func TestParentClassAlbumFiltersByMyChild(t *testing.T) {
	f := newPCALFixture(t)
	ctx := context.Background()

	detail, err := f.svc.GetClassAlbum(ctx, f.pcA, testPCALAlbumMain, ParentAlbumScopeMine)
	require.NoError(t, err)
	ids := pcalDetailPhotoIDs(t, detail)
	assert.Equal(t, []uint64{pcalMainPhoto(10)}, ids)
	assert.NotContains(t, ids, pcalMainPhoto(1), "只包含 B 的照片对 A 不可见")
	// 第 7 张只关联 E：A 看不到它是「我的孩子」过滤，不是共享开关证明。
	assert.NotContains(t, ids, pcalMainPhoto(7), "只包含 E 的照片对 A 不可见")
}

func TestParentClassAlbumRejectAlbumLevelFallback(t *testing.T) {
	f := newPCALFixture(t)
	ctx := context.Background()

	detail, err := f.svc.GetClassAlbum(ctx, f.pcA, testPCALAlbumMain, ParentAlbumScopeMine)
	require.NoError(t, err)
	ids := pcalDetailPhotoIDs(t, detail)
	for _, idx := range []int{5, 8} {
		assert.NotContains(t, ids, pcalMainPhoto(idx), "相册名单不能证明照片出镜人员")
	}
	// 逐张关联优先于相册级参与者：B 在参与者里，但第 1 张只关联 B。
	assert.NotContains(t, ids, pcalMainPhoto(1))
}

func TestParentClassAlbumNoImplicitConsent(t *testing.T) {
	f := newPCALFixture(t)
	ctx := context.Background()

	idsA := pcalDetailPhotoIDs(t, requireDetail(t, f, f.pcA))
	assert.NotContains(t, idsA, pcalMainPhoto(4))
	assert.NotContains(t, idsA, pcalMainPhoto(0))

	detailB, err := f.svc.GetClassAlbum(ctx, f.pcB, testPCALAlbumMain, ParentAlbumScopeMine)
	require.NoError(t, err)
	idsB := pcalDetailPhotoIDs(t, detailB)
	assert.Len(t, idsB, 5)

	itemB := pcalListItem(t, mustList(t, f, f.pcB), testPCALAlbumMain)
	assert.Equal(t, 5, itemB["visible_photo_count"])
	assert.NotEqual(t, 0, itemB["visible_photo_count"], "相册本身仍出现在列表里")
}

func TestParentClassAlbumHistoricalGroupsHidden(t *testing.T) {
	f := newPCALFixture(t)

	detailC, err := f.svc.GetClassAlbum(context.Background(), f.pcC, testPCALAlbumMain, ParentAlbumScopeMine)
	require.NoError(t, err)
	assert.Empty(t, pcalDetailPhotoIDs(t, detailC))

	itemC := pcalListItem(t, mustList(t, f, f.pcC), testPCALAlbumMain)
	assert.Equal(t, 0, itemC["visible_photo_count"])
}

func TestParentClassAlbumLegacyOnlyOwnPortrait(t *testing.T) {
	f := newPCALFixture(t)
	ctx := context.Background()

	detailA, err := f.svc.GetClassAlbum(ctx, f.pcA, testPCALAlbumOptOut, ParentAlbumScopeMine)
	require.NoError(t, err)
	assert.Equal(t, []uint64{testPCALPhotoAOwnOnly}, pcalDetailPhotoIDs(t, detailA))

	detailC, err := f.svc.GetClassAlbum(ctx, f.pcC, testPCALAlbumOptOut, ParentAlbumScopeMine)
	require.NoError(t, err)
	assert.Empty(t, pcalDetailPhotoIDs(t, detailC))
}

// TC-NEW-PCA-0007：跨班/跨园相册 404，列表按孩子当前班级收敛。
func TestParentClassAlbumIsolation(t *testing.T) {
	f := newPCALFixture(t)
	ctx := context.Background()

	for _, tc := range []struct {
		name  string
		pc    *ParentPortalContext
		album uint64
	}{
		{"同园别班相册", f.pcA, testPCALAlbumClassB},
		{"他班家长读本班", f.pcF, testPCALAlbumMain},
		{"他园家长读本园", f.pcO, testPCALAlbumMain},
		{"本园家长读他园", f.pcA, testPCALAlbumOtherKg},
	} {
		_, err := f.svc.GetClassAlbum(ctx, tc.pc, tc.album, ParentAlbumScopeMine)
		require.ErrorIs(t, err, ErrParentNotFound, tc.name)
	}

	assert.ElementsMatch(t,
		[]uint64{testPCALAlbumMain, testPCALAlbumEmpty, testPCALAlbumOptOut},
		pcalAlbumIDs(t, mustList(t, f, f.pcA)))
	assert.Equal(t, []uint64{testPCALAlbumOtherKg}, pcalAlbumIDs(t, mustList(t, f, f.pcO)))

	// 脏关联也不能突破租户边界：别班相册的照片/参与者即使写到本园幼儿，关联行园所必须一致。
	require.NoError(t, f.db.WithContext(ctx).Create(&domain.Album{
		SoftDeleteModel: domain.SoftDeleteModel{BaseModel: domain.BaseModel{ID: testPCALAlbumCrossTenantLink}},
		KindergartenID:  testPCALKg, ClassID: testPCALClassB, CreatorID: testPCALParentR,
		Title: "跨园脏关联", Category: domain.AlbumCategoryActivity, AlbumDate: time.Now(),
		Status: domain.AlbumStatusPublished,
	}).Error)
	pcalAddParticipants(t, f.db, testPCALKgOther, testPCALAlbumCrossTenantLink, testPCALStudentA)
	assert.NotContains(t, pcalAlbumIDs(t, mustList(t, f, f.pcA)), testPCALAlbumCrossTenantLink)
	_, err := f.svc.GetClassAlbum(ctx, f.pcA, testPCALAlbumCrossTenantLink, ParentAlbumScopeMine)
	require.ErrorIs(t, err, ErrParentNotFound)
}

func TestParentClassAlbumDetailKeepsOrder(t *testing.T) {
	f := newPCALFixture(t)

	ids := pcalDetailPhotoIDs(t, requireDetail(t, f, f.pcB))
	require.Equal(t, []uint64{pcalMainPhoto(1), pcalMainPhoto(3), pcalMainPhoto(6), pcalMainPhoto(9), pcalMainPhoto(11)}, ids)
	for i := 1; i < len(ids); i++ {
		assert.Less(t, ids[i-1], ids[i], "过滤只删减，不改变相对顺序")
	}
}

// TC-NEW-PCA-0009：毕业未满 90 天仍可查看；90 天整是窗口内、超过立即拒绝。
func TestParentClassAlbumGraduationWindow(t *testing.T) {
	f := newPCALFixture(t)
	ctx := context.Background()

	item := pcalListItem(t, mustList(t, f, f.pcG), testPCALAlbumMain)
	assert.Equal(t, 0, item["visible_photo_count"], "毕业留窗不放宽合影权限")

	detailG, err := f.svc.GetClassAlbum(ctx, f.pcG, testPCALAlbumMain, ParentAlbumScopeMine)
	require.NoError(t, err)
	assert.NotContains(t, pcalDetailPhotoIDs(t, detailG), pcalMainPhoto(0))

	now := time.Now()
	graduated := func(ago time.Duration) *domain.Student {
		return &domain.Student{Status: parentStudentStatusGraduated, StatusChangedAt: pcalTimePtr(now.Add(-ago))}
	}
	assert.True(t, parentAlbumAccessAllowed(graduated(89*pcalDay), now))
	assert.True(t, parentAlbumAccessAllowed(graduated(90*pcalDay), now), "90 天整仍在窗口内")
	assert.False(t, parentAlbumAccessAllowed(graduated(90*pcalDay+time.Nanosecond), now))
	assert.False(t, parentAlbumAccessAllowed(graduated(91*pcalDay), now))
}

// TC-NEW-PCA-0010：毕业超过 90 天、退学/转园、无 status_changed_at 一律列表为空、详情 404。
func TestParentClassAlbumRetentionDenied(t *testing.T) {
	f := newPCALFixture(t)
	ctx := context.Background()

	for _, tc := range []struct {
		name string
		pc   *ParentPortalContext
	}{
		{"毕业 91 天", f.pcI},
		{"退学/转园", f.pcJ},
		{"毕业但无时间戳", f.pcK},
	} {
		data, err := f.svc.ListClassAlbums(ctx, tc.pc, 1, 20, ParentAlbumScopeMine)
		require.NoError(t, err, tc.name)
		assert.Zero(t, data["total"], tc.name)
		assert.Empty(t, pcalListItems(t, data), tc.name)
		_, err = f.svc.GetClassAlbum(ctx, tc.pc, testPCALAlbumMain, ParentAlbumScopeMine)
		require.ErrorIs(t, err, ErrParentNotFound, tc.name)
	}

	// 待入学（0）与在读（1）不受留存窗口限制。
	assert.Contains(t, pcalAlbumIDs(t, mustList(t, f, f.pcL)), testPCALAlbumMain)

	// 状态 3 没有任何时间戳豁免；状态 2 缺时间戳不放行。
	assert.False(t, parentAlbumAccessAllowed(&domain.Student{Status: parentStudentStatusLeft}, time.Now()))
	assert.False(t, parentAlbumAccessAllowed(&domain.Student{Status: parentStudentStatusGraduated}, time.Now()))
}

func TestParentClassAlbumNoConsentFromLegacyGuardianSettings(t *testing.T) {
	f := newPCALFixture(t)
	ctx := context.Background()

	detailA, err := f.svc.GetClassAlbum(ctx, f.pcA, testPCALAlbumOptOut, ParentAlbumScopeMine)
	require.NoError(t, err)
	idsA := pcalDetailPhotoIDs(t, detailA)
	assert.NotContains(t, idsA, testPCALPhotoMultiGuard)
	assert.NotContains(t, idsA, testPCALPhotoOptOutPair)
	assert.Contains(t, idsA, testPCALPhotoAOwnOnly)

	for _, pc := range []*ParentPortalContext{f.pcE1, f.pcE2} {
		detailE, err := f.svc.GetClassAlbum(ctx, pc, testPCALAlbumOptOut, ParentAlbumScopeMine)
		require.NoError(t, err)
		assert.Empty(t, pcalDetailPhotoIDs(t, detailE))
	}
}

// 守卫：我的孩子过滤只认当前孩子，不因其他孩子的历史共享设置改变。
func TestParentClassAlbumCurrentChildFilterIndependentOfLegacySettings(t *testing.T) {
	photos := []domain.AlbumPhoto{{BaseModel: domain.BaseModel{ID: 1}}}
	links := map[uint64][]uint64{1: {10, 20}}

	require.Empty(t, visibleClassPhotos(photos, links, nil, &domain.Student{SoftDeleteModel: domain.SoftDeleteModel{BaseModel: domain.BaseModel{ID: 20}}}, 1, ParentAlbumScopeMine))
	require.Empty(t, visibleClassPhotos(photos, links, nil, &domain.Student{}, 1, ParentAlbumScopeAll))
}

// 守卫：多孩按当前孩子过滤，另一个孩子的班级相册不串。
func TestParentClassAlbumMultiChildUsesCurrentChild(t *testing.T) {
	f := newPCALFixture(t)
	ctx := context.Background()

	assert.ElementsMatch(t,
		[]uint64{testPCALAlbumMain, testPCALAlbumEmpty, testPCALAlbumOptOut},
		pcalAlbumIDs(t, mustList(t, f, f.pcA)))
	assert.Equal(t, []uint64{testPCALAlbumClassB}, pcalAlbumIDs(t, mustList(t, f, f.pcF)))

	detailF, err := f.svc.GetClassAlbum(ctx, f.pcF, testPCALAlbumClassB, ParentAlbumScopeMine)
	require.NoError(t, err)
	assert.Equal(t, []uint64{testPCALPhotoClassB}, pcalDetailPhotoIDs(t, detailF))

	_, err = f.svc.GetClassAlbum(ctx, f.pcF, testPCALAlbumMain, ParentAlbumScopeMine)
	require.ErrorIs(t, err, ErrParentNotFound)
}

// 守卫：直接访问班级相册接口也必须经过 album 读授权，不能只靠路由门禁。
func TestParentClassAlbumRequiresAlbumReadEntitlement(t *testing.T) {
	f := newPCALFixture(t)
	ctx := context.Background()
	authz := &staticParentModuleAuthorizer{allowed: false}
	f.svc.SetModuleAuthorizer(authz)

	_, err := f.svc.ListClassAlbums(ctx, f.pcA, 1, 20, ParentAlbumScopeMine)
	require.ErrorIs(t, err, ErrParentForbidden)
	_, err = f.svc.GetClassAlbum(ctx, f.pcA, testPCALAlbumMain, ParentAlbumScopeMine)
	require.ErrorIs(t, err, ErrParentForbidden)
	assert.Equal(t, 2, authz.calls)
	assert.Equal(t, "album", authz.module)
}

// 守卫：album 到期只读仍允许直接访问列表与详情。
func TestParentClassAlbumExpiredReadOnlyStillAllowed(t *testing.T) {
	f := newPCALFixture(t)
	ctx := context.Background()
	f.svc.SetModuleAuthorizer(&staticParentModuleAuthorizer{allowed: true, reason: "read_only"})

	_, err := f.svc.ListClassAlbums(ctx, f.pcA, 1, 20, ParentAlbumScopeMine)
	require.NoError(t, err)
	_, err = f.svc.GetClassAlbum(ctx, f.pcA, testPCALAlbumMain, ParentAlbumScopeMine)
	require.NoError(t, err)
}

// 守卫：未注入授权判定器时直接相册接口失败关闭。
func TestParentClassAlbumWithoutAuthorizerFailsClosed(t *testing.T) {
	f := newPCALFixture(t)
	ctx := context.Background()
	f.svc.SetModuleAuthorizer(nil)

	_, err := f.svc.ListClassAlbums(ctx, f.pcA, 1, 20, ParentAlbumScopeMine)
	require.ErrorIs(t, err, ErrParentForbidden)
	_, err = f.svc.GetClassAlbum(ctx, f.pcA, testPCALAlbumMain, ParentAlbumScopeMine)
	require.ErrorIs(t, err, ErrParentForbidden)
}

// 守卫：列表最多 5 条、详情最多 4 条查询，不随相册/照片数量增长（无 N+1）。
func TestParentClassAlbumList_NoNPlusOne(t *testing.T) {
	f := newPCALFixture(t)
	ctx := context.Background()

	counter := &noticeQueryCounter{} // SQL 计数器在 parent_notice_fields_test.go 中定义，同包复用
	svc := newParentPortalServiceWithDB(f.db.Session(&gorm.Session{Logger: counter}))
	svc.SetModuleAuthorizer(&staticParentModuleAuthorizer{allowed: true})

	_, err := svc.ListClassAlbums(ctx, f.pcA, 1, 20, ParentAlbumScopeMine)
	require.NoError(t, err)
	fullPage := counter.value()
	t.Logf("整页查询数：%d", fullPage)
	assert.LessOrEqual(t, fullPage, int64(5),
		"Count/相册/照片/照片级关联/监护人授权 各一次")

	counter.reset()
	_, err = svc.ListClassAlbums(ctx, f.pcA, 1, 1, ParentAlbumScopeMine)
	require.NoError(t, err)
	assert.Equal(t, fullPage, counter.value(), "整页与单条查询数相同 —— 没有逐相册查询")

	counter.reset()
	_, err = svc.GetClassAlbum(ctx, f.pcA, testPCALAlbumMain, ParentAlbumScopeMine)
	require.NoError(t, err)
	assert.LessOrEqual(t, counter.value(), int64(4), "相册/照片/照片级关联/监护人授权 各一次")
}

// 守卫：清理后 9971xx 夹具 0 残留。
func TestParentClassAlbum_CleanupLeavesNoResidue(t *testing.T) {
	f := newPCALFixture(t)
	ctx := context.Background()

	_, err := f.svc.ListClassAlbums(ctx, f.pcA, 1, 20, ParentAlbumScopeMine)
	require.NoError(t, err)
	_, err = f.svc.GetClassAlbum(ctx, f.pcA, testPCALAlbumMain, ParentAlbumScopeMine)
	require.NoError(t, err)

	cleanupPCALData(t, f.db)

	assert.Zero(t, pcalCount(t, f.db, &domain.Album{}, "id BETWEEN ? AND ?",
		testPCALAlbumMain, uint64(997159)), "相册残留")
	assert.Zero(t, pcalCount(t, f.db, &domain.AlbumPhoto{}, "id BETWEEN ? AND ?",
		testPCALMainPhotoBase, uint64(997179)), "照片残留")
	assert.Zero(t, pcalCount(t, f.db, &domain.AlbumStudent{}, "album_id BETWEEN ? AND ?",
		testPCALAlbumMain, uint64(997159)), "相册级参与者残留")
	assert.Zero(t, pcalCount(t, f.db, &domain.AlbumPhotoStudent{}, "photo_id BETWEEN ? AND ?",
		testPCALMainPhotoBase, uint64(997179)), "照片级关联残留")
	assert.Zero(t, pcalCount(t, f.db, &domain.ParentSetting{}, "user_id BETWEEN ? AND ?",
		testPCALParentA, uint64(997129)), "设置残留")
	assert.Zero(t, pcalCount(t, f.db, &domain.StudentParent{}, "student_id BETWEEN ? AND ?",
		testPCALStudentA, uint64(997149)), "绑定残留")
	assert.Zero(t, pcalCount(t, f.db, &domain.Student{}, "id BETWEEN ? AND ?",
		testPCALStudentA, uint64(997149)), "学生残留")
	assert.Zero(t, pcalCount(t, f.db, &domain.User{}, "id BETWEEN ? AND ?",
		testPCALParentA, uint64(997129)), "用户残留")
	assert.Zero(t, pcalCount(t, f.db, &domain.Class{}, "id BETWEEN ? AND ?",
		uint64(997110), uint64(997119)), "班级残留")
	assert.Zero(t, pcalCount(t, f.db, &domain.Kindergarten{}, "id IN (?, ?)",
		testPCALKg, testPCALKgOther), "园所残留")
}

// ===== G1 全班视图受逐张授权限制 =====
//
// 全班视图继续支持 scope=all，但不再读取园所开关，也不再应用家长 opt-out。
// classwide_enabled 保留为兼容字段，恒为 true（存量 false 视为开启）。

// TC-NEW-CAW-0003：不传 scope 与显式 mine 完全等价；兼容字段恒为 true。
func TestParentClassAlbumScopeDefaultsToMine(t *testing.T) {
	f := newPCALFixture(t)
	ctx := context.Background()

	implicit, err := f.svc.ListClassAlbums(ctx, f.pcA, 1, 20, "")
	require.NoError(t, err)
	assert.Equal(t, true, implicit["classwide_enabled"], "G1 全班视图受逐张授权限制，兼容字段恒为 true")
	assert.ElementsMatch(t,
		[]uint64{testPCALAlbumMain, testPCALAlbumEmpty, testPCALAlbumOptOut},
		pcalAlbumIDs(t, implicit))
	assert.Equal(t, 1, pcalListItem(t, implicit, testPCALAlbumMain)["visible_photo_count"])

	mine, err := f.svc.ListClassAlbums(ctx, f.pcA, 1, 20, ParentAlbumScopeMine)
	require.NoError(t, err)
	assert.Equal(t, pcalAlbumIDs(t, mine), pcalAlbumIDs(t, implicit), "缺省 scope 必须与显式 mine 一致")

	detail, err := f.svc.GetClassAlbum(ctx, f.pcA, testPCALAlbumMain, "")
	require.NoError(t, err)
	assert.Equal(t, []uint64{pcalMainPhoto(10)}, pcalDetailPhotoIDs(t, detail))
}

// TC-NEW-CAW-0004：scope=all 返回全班照片，不做 my-child 过滤，也不应用存量 opt-out。
func TestParentClassAlbumClasswideAll(t *testing.T) {
	f := newPCALFixture(t)
	ctx := context.Background()

	data, err := f.svc.ListClassAlbums(ctx, f.pcA, 1, 20, ParentAlbumScopeAll)
	require.NoError(t, err)
	assert.Equal(t, true, data["classwide_enabled"])

	item := pcalListItem(t, data, testPCALAlbumMain)
	assert.Equal(t, 1, item["visible_photo_count"])
	assert.Equal(t, []string{"https://cdn.example.com/pcal/997170.jpg"}, item["cover_urls"])

	detail, err := f.svc.GetClassAlbum(ctx, f.pcA, testPCALAlbumMain, ParentAlbumScopeAll)
	require.NoError(t, err)
	ids := pcalDetailPhotoIDs(t, detail)
	assert.Equal(t, []uint64{pcalMainPhoto(10)}, ids)
	assert.NotContains(t, ids, pcalMainPhoto(1))
	assert.NotContains(t, ids, pcalMainPhoto(4))
	assert.NotContains(t, ids, pcalMainPhoto(7))

	mine, err := f.svc.GetClassAlbum(ctx, f.pcA, testPCALAlbumMain, ParentAlbumScopeMine)
	require.NoError(t, err)
	assert.Len(t, pcalDetailPhotoIDs(t, mine), 1, "全班视图不影响 mine 的过滤")
}

// TC-NEW-CAW-0005：无设置行 / 显式 false 都按开启处理，scope=all 不再 403。
func TestParentClassAlbumLegacyClasswideFalseTreatedAsOpen(t *testing.T) {
	f := newPCALFixture(t)
	ctx := context.Background()

	_, err := f.svc.ListClassAlbums(ctx, f.pcA, 1, 20, ParentAlbumScopeAll)
	require.NoError(t, err, "无设置行按开启处理")
	_, err = f.svc.GetClassAlbum(ctx, f.pcA, testPCALAlbumMain, ParentAlbumScopeAll)
	require.NoError(t, err)

	pcalSetClasswide(t, f.db, testPCALKg, false)
	data, err := f.svc.ListClassAlbums(ctx, f.pcA, 1, 20, ParentAlbumScopeAll)
	require.NoError(t, err, "显式 false 也视为开启")
	assert.Equal(t, true, data["classwide_enabled"])
	_, err = f.svc.GetClassAlbum(ctx, f.pcA, testPCALAlbumMain, ParentAlbumScopeAll)
	require.NoError(t, err)

	_, err = f.svc.ListClassAlbums(ctx, f.pcA, 1, 20, ParentAlbumScopeMine)
	require.NoError(t, err, "我的孩子视图不受影响")
}

func TestParentClassAlbumClasswideIgnoresLegacyOptOut(t *testing.T) {
	f := newPCALFixture(t)
	ctx := context.Background()

	detail, err := f.svc.GetClassAlbum(ctx, f.pcA, testPCALAlbumOptOut, ParentAlbumScopeAll)
	require.NoError(t, err)
	assert.Equal(t, []uint64{testPCALPhotoAOwnOnly}, pcalDetailPhotoIDs(t, detail))

	main, err := f.svc.GetClassAlbum(ctx, f.pcA, testPCALAlbumMain, ParentAlbumScopeAll)
	require.NoError(t, err)
	assert.Len(t, pcalDetailPhotoIDs(t, main), 1)
}

func TestParentClassAlbumClasswideOwnChildVisible(t *testing.T) {
	f := newPCALFixture(t)
	ctx := context.Background()

	optOut, err := f.svc.GetClassAlbum(ctx, f.pcC, testPCALAlbumOptOut, ParentAlbumScopeAll)
	require.NoError(t, err)
	ids := pcalDetailPhotoIDs(t, optOut)
	assert.Empty(t, ids)

	main, err := f.svc.GetClassAlbum(ctx, f.pcC, testPCALAlbumMain, ParentAlbumScopeAll)
	require.NoError(t, err)
	assert.Empty(t, pcalDetailPhotoIDs(t, main))
}

// 兼容字段 classwide_enabled 恒为 true；园所存量 false 不改变家长端行为。
func TestParentClassAlbumListClasswideFlag(t *testing.T) {
	f := newPCALFixture(t)
	ctx := context.Background()

	flag := func() any {
		data, err := f.svc.ListClassAlbums(ctx, f.pcA, 1, 20, ParentAlbumScopeMine)
		require.NoError(t, err)
		return data["classwide_enabled"]
	}
	assert.Equal(t, true, flag(), "无设置行")

	pcalSetClasswide(t, f.db, testPCALKg, true)
	assert.Equal(t, true, flag(), "开启后仍为 true")

	pcalSetClasswide(t, f.db, testPCALKg, false)
	assert.Equal(t, true, flag(), "存量 false 视为开启")
}

// 非法 scope 由解析层拒绝（handler 回 422）；all 模式不突破班级隔离（404）。
func TestParentClassAlbumScopeValidationAndIsolation(t *testing.T) {
	f := newPCALFixture(t)
	ctx := context.Background()
	pcalSetClasswide(t, f.db, testPCALKg, true)

	for _, raw := range []string{"ALL", "Mine", "class", "0"} {
		_, ok := ParseParentAlbumScope(raw)
		assert.False(t, ok, "scope=%q 应被拒绝", raw)
	}
	scope, ok := ParseParentAlbumScope("")
	require.True(t, ok)
	assert.Equal(t, ParentAlbumScopeMine, scope)
	scope, ok = ParseParentAlbumScope(" all ")
	require.True(t, ok)
	assert.Equal(t, ParentAlbumScopeAll, scope)

	_, err := f.svc.GetClassAlbum(ctx, f.pcA, testPCALAlbumClassB, ParentAlbumScopeAll)
	require.ErrorIs(t, err, ErrParentNotFound, "全班视图仍按当前孩子班级收敛")

	_, err = f.svc.ListClassAlbums(ctx, f.pcA, 1, 20, ParentAlbumScope("week"))
	require.ErrorIs(t, err, ErrParentInvalidParams)
	_, err = f.svc.GetClassAlbum(ctx, f.pcA, testPCALAlbumMain, ParentAlbumScope("week"))
	require.ErrorIs(t, err, ErrParentInvalidParams)
}

// H12：转班不等于转园。旧班级相册按相册/照片级参与关联继续可见；新当前班级按班内共享可见。
func TestParentClassAlbumTransferKeepsHistoricalResourceAccess(t *testing.T) {
	f := newPCALFixture(t)
	ctx := context.Background()
	require.NoError(t, f.db.WithContext(ctx).Model(&domain.Student{}).
		Where("id = ?", testPCALStudentA).Update("class_id", testPCALClassB).Error)

	transferred := *f.pcA
	current := *transferred.CurrentStudent
	current.ClassID = testPCALClassB
	transferred.CurrentStudent = &current
	data, err := f.svc.ListClassAlbums(ctx, &transferred, 1, 20, ParentAlbumScopeMine)
	require.NoError(t, err)
	assert.Contains(t, pcalAlbumIDs(t, data), testPCALAlbumMain, "旧班级相册因 A 的参与关联保留")
	assert.Contains(t, pcalAlbumIDs(t, data), testPCALAlbumClassB, "转班后的当前班级按班内共享可见")

	_, err = f.svc.GetClassAlbum(ctx, &transferred, testPCALAlbumMain, ParentAlbumScopeMine)
	require.NoError(t, err, "转班后旧班级相册详情仍按资源关联可见")
	historicalAll, err := f.svc.GetClassAlbum(ctx, &transferred, testPCALAlbumMain, ParentAlbumScopeAll)
	require.NoError(t, err)
	assert.Len(t, pcalDetailPhotoIDs(t, historicalAll), 1, "历史班级即使用 all 也只返回包含当前孩子的照片")
	newClass, err := f.svc.GetClassAlbum(ctx, &transferred, testPCALAlbumClassB, ParentAlbumScopeMine)
	require.NoError(t, err, "当前班级相册元信息可见")
	assert.Empty(t, pcalDetailPhotoIDs(t, newClass), "当前班级中未点名 A 的照片仍按我的孩子过滤")
}

func TestParentClassAlbumGrowthHistoryScope(t *testing.T) {
	f := newPCALFixture(t)
	ctx := context.Background()
	tx := f.db.Begin()
	require.NoError(t, tx.Error)
	t.Cleanup(func() { require.NoError(t, tx.Rollback().Error) })
	repo := repository.NewAlbumRepo(tx)

	// In the transferred class, Empty is linked by album alone, while OptOut
	// is linked only by photographs and Main is reached by both branches.
	require.NoError(t, tx.Where("album_id = ?", testPCALAlbumOptOut).Delete(&domain.AlbumStudent{}).Error)
	var sameDate domain.Album
	require.NoError(t, tx.Select("album_date").Take(&sameDate, testPCALAlbumEmpty).Error)
	require.NoError(t, tx.Model(&domain.Album{}).Where("id = ?", testPCALAlbumOptOut).
		Update("album_date", sameDate.AlbumDate.Format(time.DateOnly)).Error)

	// A malformed link from the correct tenant to a foreign album cannot expose it.
	pcalAddParticipants(t, tx, testPCALKg, testPCALAlbumOtherKg, testPCALStudentA)
	pcalLinkStudents(t, tx, testPCALKg, testPCALPhotoOtherKg, testPCALStudentA)

	// Links from the wrong tenant and links to missing or deleted photos are
	// insufficient to make an album from another class visible.
	require.NoError(t, tx.Create(&domain.Album{
		SoftDeleteModel: domain.SoftDeleteModel{BaseModel: domain.BaseModel{ID: testPCALAlbumCrossTenantLink}},
		KindergartenID:  testPCALKg, ClassID: testPCALClassO, CreatorID: testPCALParentR,
		Title: "非授权相册", Category: domain.AlbumCategoryDaily,
		AlbumDate: time.Date(2026, time.March, 1, 0, 0, 0, 0, time.Local), Status: domain.AlbumStatusPublished,
	}).Error)
	pcalAddParticipants(t, tx, testPCALKgOther, testPCALAlbumCrossTenantLink, testPCALStudentA)
	const missingPhoto, deletedPhoto = uint64(997181), uint64(997182)
	pcalLinkStudents(t, tx, testPCALKg, missingPhoto, testPCALStudentA)
	pcalCreatePhoto(t, tx, deletedPhoto, testPCALAlbumCrossTenantLink, 0)
	pcalLinkStudents(t, tx, testPCALKg, deletedPhoto, testPCALStudentA)
	require.NoError(t, tx.Exec("UPDATE album_photos SET deleted_at = CURRENT_TIMESTAMP(3) WHERE id = ?", deletedPhoto).Error)

	var reference []domain.Album
	require.NoError(t, repo.StudentAlbumQuery(ctx, testPCALKg, testPCALClassB, testPCALStudentA).
		Order("album_date DESC, id DESC").Find(&reference).Error)
	rows, err := repo.ListAllForStudent(ctx, testPCALKg, testPCALClassB, testPCALStudentA)
	require.NoError(t, err)
	require.Equal(t, reference, rows)
	var ids []uint64
	for _, row := range rows {
		ids = append(ids, row.ID)
	}
	assert.Equal(t, []uint64{testPCALAlbumMain, testPCALAlbumClassB, testPCALAlbumOptOut, testPCALAlbumEmpty}, ids)

	canceled, cancel := context.WithCancel(ctx)
	cancel()
	_, err = repo.ListAllForStudent(canceled, testPCALKg, testPCALClassB, testPCALStudentA)
	require.ErrorIs(t, err, context.Canceled)
}

func mustList(t *testing.T, f *pcalFixture, pc *ParentPortalContext) map[string]any {
	t.Helper()
	data, err := f.svc.ListClassAlbums(context.Background(), pc, 1, 20, ParentAlbumScopeMine)
	require.NoError(t, err)
	return data
}

func requireDetail(t *testing.T, f *pcalFixture, pc *ParentPortalContext) map[string]any {
	t.Helper()
	detail, err := f.svc.GetClassAlbum(context.Background(), pc, testPCALAlbumMain, ParentAlbumScopeMine)
	require.NoError(t, err)
	return detail
}
