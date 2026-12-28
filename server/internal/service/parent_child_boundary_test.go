package service

import (
	"context"
	"testing"

	"github.com/stretchr/testify/require"
	"gorm.io/gorm"

	"kindergarten-server/internal/domain"
)

func TestParentChildExplicitSelectionNeverFallsBack(t *testing.T) {
	f := newStudentProfileFixture(t)
	ctx := context.Background()
	const uid, kg = testStudentProfileParent, testStudentProfileKG

	for _, resolve := range []func(context.Context, uint64, uint64, *uint64) (*ParentPortalContext, error){
		f.svc.ResolveContext, f.svc.ResolveContextAllowEmpty, f.svc.ResolvePickupContext,
	} {
		for _, id := range []uint64{testStudentProfileChildC, testStudentProfileForeign, 0} {
			pc, err := resolve(ctx, uid, kg, &id)
			if id == 0 {
				require.ErrorIs(t, err, ErrParentInvalidParams)
			} else {
				require.ErrorIs(t, err, ErrParentForbidden)
			}
			require.Nil(t, pc)
		}
	}

	b := testStudentProfileChildB
	pc, err := f.svc.ResolveContext(ctx, uid, kg, &b)
	require.NoError(t, err)
	require.Equal(t, b, pc.CurrentStudent.ID)
	require.NoError(t, f.db.Where("user_id = ? AND student_id = ?", uid, b).Delete(&domain.StudentParent{}).Error)
	pc, err = f.svc.ResolveContext(ctx, uid, kg, &b)
	require.ErrorIs(t, err, ErrParentForbidden)
	require.Nil(t, pc, "撤销乙后不得回退到甲")
}

func TestParentChildDedicatedSelectionRequiresChoice(t *testing.T) {
	f := newStudentProfileFixture(t)
	ctx := context.Background()
	const uid, kg = testStudentProfileParent, testStudentProfileKG

	shared, err := f.svc.ResolveContext(ctx, uid, kg, nil)
	require.NoError(t, err)
	require.Equal(t, testStudentProfileChildA, shared.CurrentStudent.ID, "共享版保留首页缺省约定")
	require.NoError(t, f.db.Model(&domain.Kindergarten{}).Where("id = ?", kg).Update("app_channel", domain.AppChannelDedicated).Error)
	pc, err := f.svc.ResolveContext(ctx, uid, kg, nil)
	require.ErrorIs(t, err, ErrParentInvalidParams)
	require.Nil(t, pc)
	list, err := f.svc.ResolveContextAllowEmpty(ctx, uid, kg, nil)
	require.NoError(t, err)
	require.Len(t, list.Students, 2)
	require.Nil(t, list.CurrentStudent)
	require.Empty(t, list.Relation)
	require.Nil(t, list.Class)

	b := testStudentProfileChildB
	selected, err := f.svc.ResolveContext(ctx, uid, kg, &b)
	require.NoError(t, err)
	require.Equal(t, b, selected.CurrentStudent.ID)
	require.NoError(t, f.db.Delete(&domain.Student{}, b).Error)
	only, err := f.svc.ResolveContext(ctx, uid, kg, nil)
	require.NoError(t, err)
	require.Equal(t, testStudentProfileChildA, only.CurrentStudent.ID)
	require.NotContains(t, only.Relations, b)
	require.NotContains(t, only.Relations, testStudentProfileForeign)
}

func TestParentChildGrowthRechecksSelectedChild(t *testing.T) {
	db, svc := setupSyncFixture(t)
	ctx := context.Background()
	shared, err := svc.ResolveContext(ctx, testSyncParent, testSyncKG, nil)
	require.NoError(t, err)
	_, err = svc.GrowthFeedDetail(ctx, shared, testSyncLogClassB)
	require.NoError(t, err, "共享家庭动态的合法详情仍可打开")

	a := syncParentCtx(t, svc)
	b, err := svc.ResolveContext(ctx, testSyncParent, testSyncKG, ptrU64(testSyncStudentB))
	require.NoError(t, err)
	for _, tc := range []struct {
		pc *ParentPortalContext
		id uint64
	}{
		{a, testSyncLogClassB},
		{b, testSyncLogIndOnA},
	} {
		got, err := svc.GrowthFeedDetail(ctx, tc.pc, tc.id)
		require.ErrorIs(t, err, ErrParentForbidden)
		require.Nil(t, got)
	}
	require.NoError(t, db.Where("student_id = ? AND user_id = ?", testSyncStudentA, testSyncParent).Delete(&domain.StudentParent{}).Error)
	for _, id := range []uint64{testSyncLogClassOn, testSyncLogIndOnA} {
		got, err := svc.GrowthFeedDetail(ctx, a, id)
		require.ErrorIs(t, err, ErrParentForbidden)
		require.Nil(t, got)
		_, err = svc.LikeGrowth(ctx, a, id)
		require.ErrorIs(t, err, ErrParentForbidden)
	}
	_, err = svc.GrowthFeedDetail(ctx, b, testSyncLogClassB)
	require.NoError(t, err, "撤销甲不能影响乙")
}

func TestParentChildDedicatedDisablesSelfBinding(t *testing.T) {
	f := newStudentProfileFixture(t)
	ctx := context.Background()
	const uid, kg, child = testStudentProfileParent, testStudentProfileKG, testStudentProfileChildC
	require.NoError(t, f.db.Model(&domain.Student{}).Where("id = ?", child).Update("student_no", "C-TEST").Error)
	// 解析之后园所切换到专属，不能再用旧上下文自助新增或恢复关系。
	pc, err := f.svc.ResolveBindContext(ctx, uid, kg)
	require.NoError(t, err)
	setChannel := func(channel string) {
		t.Helper()
		require.NoError(t, f.db.Model(&domain.Kindergarten{}).Where("id = ?", kg).Update("app_channel", channel).Error)
	}
	setChannel(domain.AppChannelDedicated)
	for _, number := range []string{"C-TEST", "NO-MATCH"} {
		got, err := f.svc.BindStudent(ctx, pc, number)
		require.ErrorIs(t, err, ErrParentForbidden)
		require.Nil(t, got, "专属端不暴露学号是否存在")
	}
	var rows int64
	require.NoError(t, f.db.Unscoped().Model(&domain.StudentParent{}).Where("user_id = ? AND student_id = ?", uid, child).Count(&rows).Error)
	require.Zero(t, rows)

	setChannel(domain.AppChannelShared)
	_, err = f.svc.BindStudent(ctx, pc, "C-TEST")
	require.NoError(t, err)
	require.NoError(t, f.svc.UnbindStudent(ctx, pc, child))
	setChannel(domain.AppChannelDedicated)
	_, err = f.svc.BindStudent(ctx, pc, "C-TEST")
	require.ErrorIs(t, err, ErrParentForbidden)
	var sp domain.StudentParent
	require.NoError(t, f.db.Unscoped().Where("user_id = ? AND student_id = ?", uid, child).First(&sp).Error)
	require.True(t, sp.DeletedAt.Valid, "专属学号入口不能复活已撤销的绑定")

	setChannel(domain.AppChannelShared)
	_, err = f.svc.BindStudent(ctx, pc, "C-TEST")
	require.NoError(t, err)
	var restored domain.StudentParent
	require.NoError(t, f.db.Where("user_id = ? AND student_id = ?", uid, child).First(&restored).Error)
	require.Equal(t, sp.ID, restored.ID, "共享版按原约定恢复原行")
	require.NoError(t, f.db.Where("user_id = ? AND kindergarten_id = ?", uid, kg).Delete(&domain.UserRole{}).Error)
	_, err = f.svc.BindStudent(ctx, pc, "C-TEST")
	require.ErrorIs(t, err, ErrParentForbidden, "园方撤销家长角色后，旧上下文不能继续自助绑定")
}

func TestParentChildConcurrentNumberBinding(t *testing.T) {
	f := newStudentProfileFixture(t)
	ctx := context.Background()
	const uid, kg, child = testStudentProfileParent, testStudentProfileKG, testStudentProfileChildC
	require.NoError(t, f.db.Model(&domain.Student{}).Where("id = ?", child).Update("student_no", "SYNTH-C").Error)
	pc, err := f.svc.ResolveBindContext(ctx, uid, kg)
	require.NoError(t, err)
	for _, channel := range []string{domain.AppChannelDedicated, domain.AppChannelShared} {
		require.NoError(t, f.db.Model(&domain.Kindergarten{}).Where("id = ?", kg).Update("app_channel", channel).Error)
		start, results := make(chan struct{}), make(chan error, 3)
		for range cap(results) {
			go func() {
				<-start
				_, err := f.svc.BindStudent(ctx, pc, "SYNTH-C")
				results <- err
			}()
		}
		close(start)
		var outcome []error
		for range cap(results) {
			outcome = append(outcome, <-results)
		}
		var count int64
		require.NoError(t, f.db.Unscoped().Model(&domain.StudentParent{}).
			Where("user_id = ? AND student_id = ?", uid, child).Count(&count).Error)
		if channel == domain.AppChannelDedicated {
			require.Zero(t, count)
			for _, err := range outcome {
				require.ErrorIs(t, err, ErrParentForbidden)
			}
			continue
		}
		require.EqualValues(t, 1, count)
		success := 0
		for _, err := range outcome {
			if err == nil {
				success++
			} else {
				require.ErrorIs(t, err, ErrParentStudentAlreadyBound)
			}
		}
		require.Equal(t, 1, success)
	}
}

func TestParentChildMessageRoleRevocation(t *testing.T) {
	f := newMessageScopeFixture(t)
	ctx := context.Background()
	kg := testMessageScopeKG
	msg := f.createMessage(t, &domain.Message{
		UserID: testMessageScopeParent, KindergartenID: kg, Context: domain.MessageContextGlobal,
		Type: string(domain.MessageTypeNotice), Title: "仅本园成员可见",
	})
	scope := f.scope(testMessageScopeChildA)
	got, err := f.repo.FindByID(ctx, msg.ID, testMessageScopeParent, scope)
	require.NoError(t, err)
	require.NotNil(t, got)
	require.NoError(t, f.db.Where("user_id = ? AND kindergarten_id = ?", testMessageScopeParent, kg).Delete(&domain.UserRole{}).Error)
	got, err = f.repo.FindByID(ctx, msg.ID, testMessageScopeParent, scope)
	require.NoError(t, err)
	require.Nil(t, got, "成员被撤销后，残留学生关系也不能放行消息")
}

func TestParentChildReadAndMessageRevocation(t *testing.T) {
	f := newMessageScopeFixture(t)
	ctx := context.Background()
	const uid, kg, child = testMessageScopeParent, testMessageScopeKG, testMessageScopeChildA
	scope := f.scope(child)
	msg := f.createMessage(t, &domain.Message{
		UserID: uid, KindergartenID: kg, StudentID: child, Context: domain.MessageContextChild,
		Type: string(domain.MessageTypeGrowth), Title: "测试消息", Content: "仅绑定期间可见",
	})
	initial, err := f.repo.FindByID(ctx, msg.ID, uid, scope)
	require.NoError(t, err)
	require.NotNil(t, initial)
	require.NoError(t, f.db.Where("student_id = ? AND user_id = ?", child, uid).Delete(&domain.StudentParent{}).Error)
	after, err := f.repo.FindByID(ctx, msg.ID, uid, scope)
	require.NoError(t, err)
	require.Nil(t, after, "已解析的过期消息作用域不得继续读详情")
	list, count, err := f.repo.List(ctx, uid, scope, "", nil, 1, 20)
	require.NoError(t, err)
	require.Zero(t, count)
	require.Empty(t, list)
	unread, err := f.repo.UnreadCounts(ctx, uid, scope)
	require.NoError(t, err)
	require.Empty(t, unread)
	read, err := f.repo.MarkAllRead(ctx, uid, scope, "", domain.MessageReadScopeAll)
	require.NoError(t, err)
	require.Zero(t, read.Child)
	require.NoError(t, f.repo.MarkRead(ctx, msg.ID, uid, scope))
	var saved domain.Message
	require.NoError(t, f.db.First(&saved, msg.ID).Error)
	require.False(t, saved.IsRead)
}

func TestParentChildDepartedNumberCannotBind(t *testing.T) {
	for _, state := range []string{"new", "previously-unlinked"} {
		t.Run(state, func(t *testing.T) {
			db, svc := setupBindFixture(t)
			ctx := context.Background()
			pc, err := svc.ResolveBindContext(ctx, testBindParent, testBindKG)
			require.NoError(t, err)
			if state == "previously-unlinked" {
				_, err = svc.BindStudent(ctx, pc, "2025001")
				require.NoError(t, err)
				require.NoError(t, svc.UnbindStudent(ctx, pc, testBindStudent))
			}
			require.NoError(t, db.Model(&domain.Student{}).Where("id=?", testBindStudent).
				Update("status", parentStudentStatusLeft).Error)
			relations := func() []domain.StudentParent {
				var rows []domain.StudentParent
				require.NoError(t, db.Unscoped().Where("user_id=? AND student_id=?", testBindParent, testBindStudent).Find(&rows).Error)
				return rows
			}
			before := relations()
			result, err := svc.BindStudent(ctx, pc, "2025001")
			require.ErrorIs(t, err, ErrParentStudentNotFound)
			require.Nil(t, result)
			require.Equal(t, before, relations())
			require.NoError(t, db.Model(&domain.Student{}).Where("id=?", testBindStudent).Update("status", 1).Error)
			target := testBindStudent
			_, err = svc.ResolveContext(ctx, testBindParent, testBindKG, &target)
			require.ErrorIs(t, err, ErrParentForbidden, "恢复在读不应激活被拒绝的关系")
		})
	}
}

func TestParentChildMarkReadRechecksRevokedScope(t *testing.T) {
	f := newMessageScopeFixture(t)
	ctx := context.Background()
	const uid, kg, child = testMessageScopeParent, testMessageScopeKG, testMessageScopeChildA
	scope := f.scope(child)
	msg := f.createMessage(t, &domain.Message{
		UserID: uid, KindergartenID: kg, StudentID: child, Context: domain.MessageContextChild,
		Type: string(domain.MessageTypeGrowth), Title: "已读写入前撤销",
	})
	// Move the revocation to the exact boundary before the scoped UPDATE.
	hook := "test:revoke_before_mark_read"
	revoked := false
	require.NoError(t, f.db.Callback().Update().Before("gorm:update").Register(hook, func(tx *gorm.DB) {
		if tx.Statement.Table == "messages" && !revoked {
			change := tx.Session(&gorm.Session{NewDB: true}).Where("student_id=? AND user_id=?", child, uid).
				Delete(&domain.StudentParent{})
			if change.Error != nil {
				_ = tx.AddError(change.Error)
			}
			revoked = change.RowsAffected == 1
		}
	}))
	defer func() { require.NoError(t, f.db.Callback().Update().Remove(hook)) }()
	result, err := f.svc.MarkRead(ctx, msg.ID, uid, scope)
	require.NoError(t, err)
	require.True(t, revoked)
	require.Nil(t, result, "未能标记该消息时不能返回已读成功")
	var after domain.Message
	require.NoError(t, f.db.First(&after, msg.ID).Error)
	require.False(t, after.IsRead)
	require.Nil(t, after.ReadAt)
	// A legitimate replay keeps the first persisted timestamp.
	other := f.createMessage(t, &domain.Message{
		UserID: uid, KindergartenID: kg, StudentID: testMessageScopeChildB, Context: domain.MessageContextChild,
		Type: string(domain.MessageTypeGrowth), Title: "同胞已读",
	})
	first, err := f.svc.MarkRead(ctx, other.ID, uid, f.scope(testMessageScopeChildB))
	require.NoError(t, err)
	require.NotNil(t, first)
	require.NotNil(t, first.ReadAt)
	again, err := f.svc.MarkRead(ctx, other.ID, uid, f.scope(testMessageScopeChildB))
	require.NoError(t, err)
	require.Equal(t, first, again)
}

func TestParentChildUnbindRechecksParentRole(t *testing.T) {
	db, svc := setupBindFixture(t)
	ctx := context.Background()
	pc, err := svc.ResolveBindContext(ctx, testBindParent, testBindKG)
	require.NoError(t, err)
	_, err = svc.BindStudent(ctx, pc, "2025001")
	require.NoError(t, err)
	selected, err := svc.ResolveUnbindContext(ctx, testBindParent, testBindKG, testBindStudent)
	require.NoError(t, err)
	require.NotNil(t, selected.CurrentStudent)
	change := db.Where("user_id=? AND kindergarten_id=? AND role='parent'", testBindParent, testBindKG).Delete(&domain.UserRole{})
	require.NoError(t, change.Error)
	require.EqualValues(t, 1, change.RowsAffected)
	require.ErrorIs(t, svc.UnbindStudent(ctx, selected, testBindStudent), ErrParentNotFound)
	var remaining int64
	require.NoError(t, db.Model(&domain.StudentParent{}).
		Where("user_id=? AND student_id=?", testBindParent, testBindStudent).
		Count(&remaining).Error)
	require.EqualValues(t, 1, remaining)
}
