package service

import (
	"context"
	"testing"

	"github.com/stretchr/testify/require"

	"kindergarten-server/internal/domain"
)

func TestGrowthDetailOnlyNamesCurrentBoundRecipient(t *testing.T) {
	db, svc := setupSyncFixture(t)
	ctx := context.Background()
	// A 和同班的 C 同收一条个体记录，家长起初只绑定了其中的 A。
	require.NoError(t, db.Create(&domain.GrowthLogStudent{
		LogID: testSyncLogIndOnA, StudentID: testSyncStudentC,
	}).Error)
	check := func(pc *ParentPortalContext, want []map[string]any) {
		t.Helper()
		detail, err := svc.GrowthFeedDetail(ctx, pc, testSyncLogIndOnA)
		require.NoError(t, err)
		require.Equal(t, want, detail["related_students"])
	}
	onlyA := []map[string]any{{"id": testSyncStudentA, "name": "同步学生A", "avatar": "https://cdn.test/avatar/student-a.png"}}
	check(syncParentCtx(t, svc), onlyA)

	// 多孩家长仍只显示当前孩子。解绑后即使请求上下文尚未刷新，也不能再展示其资料。
	binding := domain.StudentParent{StudentID: testSyncStudentC, UserID: testSyncParent, Relation: domain.RelationMother}
	require.NoError(t, db.Create(&binding).Error)
	check(syncParentCtx(t, svc), onlyA)
	pc, err := svc.ResolveContext(ctx, testSyncParent, testSyncKG, ptrU64(testSyncStudentC))
	require.NoError(t, err)
	check(pc, []map[string]any{{"id": testSyncStudentC, "name": "同步学生C", "avatar": ""}})
	require.NoError(t, db.Delete(&binding).Error)
	detail, err := svc.GrowthFeedDetail(ctx, pc, testSyncLogIndOnA)
	require.ErrorIs(t, err, ErrParentForbidden)
	require.Nil(t, detail, "撤销当前孩子后即使其他孩子仍有权，也不能返回资料或正文")
}
