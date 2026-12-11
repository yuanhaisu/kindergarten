package service

import (
	"context"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"kindergarten-server/internal/domain"
)

func TestResolveMediaContext_ExplicitChildNeverFallsBack(t *testing.T) {
	f := newStudentProfileFixture(t)
	ctx := context.Background()
	childB := uint64(testStudentProfileChildB)
	unbound := uint64(testStudentProfileChildC)
	foreign := uint64(testStudentProfileForeign)
	zero := uint64(0)

	pc, err := f.svc.ResolveMediaContext(ctx, testStudentProfileParent, testStudentProfileKG, &childB)
	require.NoError(t, err)
	assert.Equal(t, testStudentProfileChildB, pc.CurrentStudent.ID)

	_, err = f.svc.ResolveMediaContext(ctx, testStudentProfileParent, testStudentProfileKG, &unbound)
	assert.ErrorIs(t, err, ErrParentForbidden)
	_, err = f.svc.ResolveMediaContext(ctx, testStudentProfileParent, testStudentProfileKG, &foreign)
	assert.ErrorIs(t, err, ErrParentForbidden)
	_, err = f.svc.ResolveMediaContext(ctx, testStudentProfileParent, testStudentProfileKG, &zero)
	assert.ErrorIs(t, err, ErrParentInvalidParams)
	_, err = f.svc.ResolveMediaContext(ctx, testStudentProfileParent, testStudentProfileKG, nil)
	assert.ErrorIs(t, err, ErrParentInvalidParams, "多孩家庭省略 student_id 必须失败关闭")
}

func TestResolveMediaContext_SingleChildCanOmitID(t *testing.T) {
	f := newStudentProfileFixture(t)
	ctx := context.Background()
	require.NoError(t, f.db.WithContext(ctx).Where("student_id = ?", testStudentProfileChildB).Delete(&domain.StudentParent{}).Error)

	pc, err := f.svc.ResolveMediaContext(ctx, testStudentProfileParent, testStudentProfileKG, nil)
	require.NoError(t, err)
	assert.Equal(t, testStudentProfileChildA, pc.CurrentStudent.ID)
}

func TestResolveMediaContext_TransferKeepsResourceHistoryAccess(t *testing.T) {
	f := newStudentProfileFixture(t)
	ctx := context.Background()
	const newClassID uint64 = 997311
	require.NoError(t, f.db.WithContext(ctx).Create(&domain.Class{
		BaseModel: domain.BaseModel{ID: newClassID}, KindergartenID: testStudentProfileKG,
		Name: "转班后的班级", Grade: "中班", Status: 1,
	}).Error)
	t.Cleanup(func() {
		require.NoError(t, f.db.Unscoped().Model(&domain.Student{}).
			Where("id = ?", testStudentProfileChildA).Update("class_id", testStudentProfileClass).Error)
		require.NoError(t, f.db.Unscoped().Where("id = ?", newClassID).Delete(&domain.Class{}).Error)
	})
	require.NoError(t, f.db.WithContext(ctx).Model(&domain.Student{}).
		Where("id = ?", testStudentProfileChildA).Update("class_id", newClassID).Error)

	childA := uint64(testStudentProfileChildA)
	pc, err := f.svc.ResolveMediaContext(ctx, testStudentProfileParent, testStudentProfileKG, &childA)
	require.NoError(t, err)
	assert.Equal(t, newClassID, pc.CurrentStudent.ClassID)
}

func TestResolveMediaContext_LifecycleWindow(t *testing.T) {
	f := newStudentProfileFixture(t)
	ctx := context.Background()
	childA := uint64(testStudentProfileChildA)
	now := time.Now()

	require.NoError(t, f.db.WithContext(ctx).Model(&domain.Student{}).Where("id = ?", childA).Updates(map[string]any{
		"status": parentStudentStatusGraduated, "status_changed_at": now.Add(-89 * pcalDay),
	}).Error)
	_, err := f.svc.ResolveMediaContext(ctx, testStudentProfileParent, testStudentProfileKG, &childA)
	require.NoError(t, err, "毕业 90 天窗口内仍可只读访问媒体")

	require.NoError(t, f.db.WithContext(ctx).Model(&domain.Student{}).Where("id = ?", childA).Updates(map[string]any{
		"status": parentStudentStatusGraduated, "status_changed_at": now.Add(-91 * pcalDay),
	}).Error)
	_, err = f.svc.ResolveMediaContext(ctx, testStudentProfileParent, testStudentProfileKG, &childA)
	assert.ErrorIs(t, err, ErrParentForbidden, "毕业超窗不得回退或继续返回媒体")

	require.NoError(t, f.db.WithContext(ctx).Model(&domain.Student{}).Where("id = ?", childA).Updates(map[string]any{
		"status": parentStudentStatusLeft, "status_changed_at": now,
	}).Error)
	_, err = f.svc.ResolveMediaContext(ctx, testStudentProfileParent, testStudentProfileKG, &childA)
	assert.ErrorIs(t, err, ErrParentForbidden, "退学/转园立即失去媒体访问")
}
