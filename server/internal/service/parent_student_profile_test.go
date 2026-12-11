package service

import (
	"context"
	"strings"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"

	"kindergarten-server/internal/domain"
	"kindergarten-server/internal/repository"
	"kindergarten-server/internal/testutil/testdb"
)

const (
	testStudentProfileKG      uint64 = 997300
	testStudentProfileClass   uint64 = 997310
	testStudentProfileParent  uint64 = 997390
	testStudentProfileOther   uint64 = 997391
	testStudentProfileChildA  uint64 = 997100
	testStudentProfileChildB  uint64 = 997101
	testStudentProfileChildC  uint64 = 997102
	testStudentProfileForeign uint64 = 997103
)

type studentProfileFixture struct {
	db  *gorm.DB
	svc *ParentPortalService
}

func newStudentProfileFixture(t *testing.T) *studentProfileFixture {
	t.Helper()
	db := testdb.Open(t)
	ctx := context.Background()
	cleanStudentProfileFixture(t, db)
	t.Cleanup(func() { cleanStudentProfileFixture(t, db) })

	require.NoError(t, db.WithContext(ctx).Create(&domain.Kindergarten{
		BaseModel: domain.BaseModel{ID: testStudentProfileKG}, Name: "测试园所-幼儿档案",
	}).Error)
	require.NoError(t, db.WithContext(ctx).Create(&domain.Kindergarten{
		BaseModel: domain.BaseModel{ID: testStudentProfileKG + 1}, Name: "测试园所-跨园隔离",
	}).Error)
	require.NoError(t, db.WithContext(ctx).Create(&domain.Class{
		BaseModel: domain.BaseModel{ID: testStudentProfileClass}, KindergartenID: testStudentProfileKG,
		Name: "测试档案班", Grade: "小班", AcademicYear: "2025-2026", Status: 1,
	}).Error)
	require.NoError(t, db.WithContext(ctx).Create(&domain.User{
		BaseModel: domain.BaseModel{ID: testStudentProfileParent}, Nickname: "爸爸-王明",
		Phone: "13800099701", Avatar: "https://cdn.example.com/parent.jpg",
	}).Error)
	require.NoError(t, db.WithContext(ctx).Create(&domain.User{
		BaseModel: domain.BaseModel{ID: testStudentProfileOther}, Nickname: "妈妈-李丽",
		Phone: "13900099702",
	}).Error)
	kgID := testStudentProfileKG
	require.NoError(t, db.WithContext(ctx).Create(&domain.UserRole{
		UserID: testStudentProfileParent, Role: "parent", KindergartenID: &kgID,
	}).Error)

	for _, st := range []domain.Student{
		{SoftDeleteModel: domain.SoftDeleteModel{BaseModel: domain.BaseModel{ID: testStudentProfileChildA}}, KindergartenID: testStudentProfileKG, ClassID: testStudentProfileClass, Name: "档案甲", HealthNote: "甲的原备注", Birthday: time.Date(2022, 9, 8, 0, 0, 0, 0, time.UTC), EnrollDate: time.Date(2025, 9, 1, 0, 0, 0, 0, time.UTC), Status: 1},
		{SoftDeleteModel: domain.SoftDeleteModel{BaseModel: domain.BaseModel{ID: testStudentProfileChildB}}, KindergartenID: testStudentProfileKG, ClassID: testStudentProfileClass, Name: "档案乙", HealthNote: "乙的原备注", Birthday: time.Date(2021, 3, 5, 0, 0, 0, 0, time.UTC), EnrollDate: time.Date(2024, 9, 1, 0, 0, 0, 0, time.UTC), Status: 1},
		{SoftDeleteModel: domain.SoftDeleteModel{BaseModel: domain.BaseModel{ID: testStudentProfileChildC}}, KindergartenID: testStudentProfileKG, ClassID: testStudentProfileClass, Name: "未绑定丙", HealthNote: "丙的原备注", Birthday: time.Date(2022, 1, 1, 0, 0, 0, 0, time.UTC), EnrollDate: time.Date(2025, 9, 1, 0, 0, 0, 0, time.UTC), Status: 1},
		{SoftDeleteModel: domain.SoftDeleteModel{BaseModel: domain.BaseModel{ID: testStudentProfileForeign}}, KindergartenID: testStudentProfileKG + 1, ClassID: testStudentProfileClass, Name: "跨园丁", HealthNote: "丁的原备注", Birthday: time.Date(2022, 1, 1, 0, 0, 0, 0, time.UTC), EnrollDate: time.Date(2025, 9, 1, 0, 0, 0, 0, time.UTC), Status: 1},
	} {
		require.NoError(t, db.WithContext(ctx).Create(&st).Error)
	}
	require.NoError(t, db.WithContext(ctx).Create(&domain.StudentParent{
		StudentID: testStudentProfileChildA, UserID: testStudentProfileParent,
		Relation: domain.RelationFather, IsPrimary: true,
	}).Error)
	require.NoError(t, db.WithContext(ctx).Create(&domain.StudentParent{
		StudentID: testStudentProfileChildB, UserID: testStudentProfileParent,
		Relation: domain.RelationFather, IsPrimary: true,
	}).Error)
	require.NoError(t, db.WithContext(ctx).Create(&domain.StudentParent{
		StudentID: testStudentProfileChildA, UserID: testStudentProfileOther,
		Relation: domain.RelationMother,
	}).Error)
	// 脏关系也必须被严格解析拒绝：孩子属于其他园所。
	require.NoError(t, db.WithContext(ctx).Create(&domain.StudentParent{
		StudentID: testStudentProfileForeign, UserID: testStudentProfileParent,
		Relation: domain.RelationFather,
	}).Error)

	f := &studentProfileFixture{db: db}
	f.svc = NewParentPortalService(db, repository.NewParentRepo(db), repository.NewUserRoleRepo(db),
		repository.NewStudentRepo(db), repository.NewClassRepo(db), repository.NewPickupRepo(db),
		repository.NewCalendarRepo(db), repository.NewNoticeRepo(db))
	return f
}

func cleanStudentProfileFixture(t *testing.T, db *gorm.DB) {
	t.Helper()
	ctx := context.Background()
	clean := func(model any, where string, args ...any) {
		require.NoError(t, db.WithContext(ctx).Unscoped().Where(where, args...).Delete(model).Error)
	}
	clean(&domain.StudentParent{}, "student_id BETWEEN ? AND ?", testStudentProfileChildA, testStudentProfileForeign)
	clean(&domain.UserRole{}, "user_id IN ?", []uint64{testStudentProfileParent, testStudentProfileOther})
	clean(&domain.Student{}, "id BETWEEN ? AND ?", testStudentProfileChildA, testStudentProfileForeign)
	clean(&domain.Class{}, "id BETWEEN ? AND ?", testStudentProfileClass, testStudentProfileClass+1)
	clean(&domain.User{}, "id IN ?", []uint64{testStudentProfileParent, testStudentProfileOther})
	clean(&domain.Kindergarten{}, "id IN ?", []uint64{testStudentProfileKG, testStudentProfileKG + 1})
}

func TestResolveStudentProfileContext_ExplicitChildNeverFallsBack(t *testing.T) {
	f := newStudentProfileFixture(t)
	ctx := context.Background()
	childB := uint64(testStudentProfileChildB)
	unbound := uint64(testStudentProfileChildC)
	foreign := uint64(testStudentProfileForeign)
	zero := uint64(0)

	pc, err := f.svc.ResolveStudentProfileContext(ctx, testStudentProfileParent, testStudentProfileKG, &childB)
	require.NoError(t, err)
	require.NotNil(t, pc.CurrentStudent)
	assert.Equal(t, testStudentProfileChildB, pc.CurrentStudent.ID)

	_, err = f.svc.ResolveStudentProfileContext(ctx, testStudentProfileParent, testStudentProfileKG, &unbound)
	assert.ErrorIs(t, err, ErrParentForbidden)
	_, err = f.svc.ResolveStudentProfileContext(ctx, testStudentProfileParent, testStudentProfileKG, &foreign)
	assert.ErrorIs(t, err, ErrParentForbidden)
	_, err = f.svc.ResolveStudentProfileContext(ctx, testStudentProfileParent, testStudentProfileKG, &zero)
	assert.ErrorIs(t, err, ErrParentInvalidParams)
	_, err = f.svc.ResolveStudentProfileContext(ctx, testStudentProfileParent, testStudentProfileKG, nil)
	assert.ErrorIs(t, err, ErrParentInvalidParams, "多孩家庭省略 student_id 必须失败关闭")
}

func TestResolveStudentProfileContext_SingleChildCanOmitID(t *testing.T) {
	f := newStudentProfileFixture(t)
	ctx := context.Background()
	require.NoError(t, f.db.WithContext(ctx).Where("student_id = ?", testStudentProfileChildB).Delete(&domain.StudentParent{}).Error)

	pc, err := f.svc.ResolveStudentProfileContext(ctx, testStudentProfileParent, testStudentProfileKG, nil)
	require.NoError(t, err)
	require.NotNil(t, pc.CurrentStudent)
	assert.Equal(t, testStudentProfileChildA, pc.CurrentStudent.ID)
}

func TestResolveStudentProfileContext_RejectsMissingRoleAndInvisibleChild(t *testing.T) {
	f := newStudentProfileFixture(t)
	ctx := context.Background()
	childA := uint64(testStudentProfileChildA)

	_, err := f.svc.ResolveStudentProfileContext(ctx, 999999, testStudentProfileKG, &childA)
	assert.ErrorIs(t, err, ErrParentContext)

	require.NoError(t, f.db.WithContext(ctx).Delete(&domain.Student{}, childA).Error)
	_, err = f.svc.ResolveStudentProfileContext(ctx, testStudentProfileParent, testStudentProfileKG, &childA)
	assert.ErrorIs(t, err, ErrParentForbidden)
}

func TestUpdateStudentProfile_ChildBIsolation(t *testing.T) {
	f := newStudentProfileFixture(t)
	ctx := context.Background()
	childB := uint64(testStudentProfileChildB)
	pc, err := f.svc.ResolveStudentProfileContext(ctx, testStudentProfileParent, testStudentProfileKG, &childB)
	require.NoError(t, err)

	note := "乙的新备注"
	updated, err := f.svc.UpdateStudentProfile(ctx, pc, map[string]any{"health_note": note})
	require.NoError(t, err)
	assert.Equal(t, testStudentProfileChildB, updated["id"])
	assert.Equal(t, note, updated["health_note"])
	assert.NotEmpty(t, updated["updated_at"])

	var childA, childBRow domain.Student
	require.NoError(t, f.db.WithContext(ctx).First(&childA, testStudentProfileChildA).Error)
	require.NoError(t, f.db.WithContext(ctx).First(&childBRow, testStudentProfileChildB).Error)
	assert.Equal(t, "甲的原备注", childA.HealthNote)
	assert.Equal(t, note, childBRow.HealthNote)
}

func TestUpdateStudentProfile_RejectsInvalidHealthNoteWithoutWrite(t *testing.T) {
	f := newStudentProfileFixture(t)
	ctx := context.Background()
	childA := uint64(testStudentProfileChildA)
	pc, err := f.svc.ResolveStudentProfileContext(ctx, testStudentProfileParent, testStudentProfileKG, &childA)
	require.NoError(t, err)

	_, err = f.svc.UpdateStudentProfile(ctx, pc, map[string]any{"health_note": 123})
	assert.ErrorIs(t, err, ErrParentInvalidParams)
	_, err = f.svc.UpdateStudentProfile(ctx, pc, map[string]any{"health_note": strings.Repeat("长", 501)})
	assert.ErrorIs(t, err, ErrParentInvalidParams)

	var row domain.Student
	require.NoError(t, f.db.WithContext(ctx).First(&row, testStudentProfileChildA).Error)
	assert.Equal(t, "甲的原备注", row.HealthNote)
}

func TestGetStudentProfile_ReturnsRealMaskedContacts(t *testing.T) {
	f := newStudentProfileFixture(t)
	ctx := context.Background()
	childA := uint64(testStudentProfileChildA)
	pc, err := f.svc.ResolveStudentProfileContext(ctx, testStudentProfileParent, testStudentProfileKG, &childA)
	require.NoError(t, err)

	profile, err := f.svc.GetStudentProfile(ctx, pc)
	require.NoError(t, err)
	assert.Equal(t, "ok", profile["contacts_status"])
	parents, ok := profile["parents"].([]map[string]any)
	require.True(t, ok)
	require.Len(t, parents, 2)
	assert.Equal(t, "爸爸-王明", parents[0]["name"])
	assert.Equal(t, "爸爸-王明", parents[0]["nickname"])
	assert.Equal(t, "138****9701", parents[0]["phone"])
	assert.Equal(t, "妈妈-李丽", parents[1]["name"])
	assert.Equal(t, "139****9702", parents[1]["phone"])

	childB := uint64(testStudentProfileChildB)
	pcB, err := f.svc.ResolveStudentProfileContext(ctx, testStudentProfileParent, testStudentProfileKG, &childB)
	require.NoError(t, err)
	profileB, err := f.svc.GetStudentProfile(ctx, pcB)
	require.NoError(t, err)
	parentsB, ok := profileB["parents"].([]map[string]any)
	require.True(t, ok)
	assert.Len(t, parentsB, 1, "B 只能看到自己的真实联系人")
	assert.Equal(t, "爸爸-王明", parentsB[0]["name"])
}
