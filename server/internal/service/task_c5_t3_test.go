package service

import (
	"context"
	"fmt"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/driver/mysql"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"

	"kindergarten-server/internal/domain"
)

// C5-T3（#280）：家长修改、撤回与重交。事务、版本、幂等与租户/孩子权限
// 均通过真实 MySQL 验证，不用内存桩替代。

// 锁等待可能跨午夜；用固定「锁后业务时间」钉住首次提交的有效期与周期判定，
// 不依赖真实时钟，也不替换 time.Now。
func TestTaskCheckinC5T3FirstSubmitUsesPostLockBusinessTime(t *testing.T) {
	loc := shanghaiLoc()
	at := func(day, hour, minute, second, nano int) time.Time {
		return time.Date(2026, time.December, day, hour, minute, second, nano, loc)
	}
	start := at(1, 0, 0, 0, 0)
	end := at(3, 0, 0, 0, 0)
	tests := []struct {
		name      string
		frequency domain.TaskFrequency
		allowLate bool
		now       time.Time
		wantDate  time.Time
		wantErr   error
	}{
		{
			name: "daily last second", frequency: domain.TaskFrequencyDaily,
			now: at(3, 23, 59, 59, 999000000), wantDate: end,
		},
		{
			name: "daily after midnight", frequency: domain.TaskFrequencyDaily,
			now: at(4, 0, 0, 0, 100000000), wantErr: ErrParentInvalidParams,
		},
		{
			name: "weekly last second", frequency: domain.TaskFrequencyWeekly,
			now: at(3, 23, 59, 59, 999000000), wantDate: end,
		},
		{
			name: "weekly after midnight", frequency: domain.TaskFrequencyWeekly,
			now: at(4, 0, 0, 0, 100000000), wantErr: ErrParentInvalidParams,
		},
		{
			name: "late daily next day", frequency: domain.TaskFrequencyDaily, allowLate: true,
			now: at(4, 0, 0, 0, 100000000), wantDate: at(4, 0, 0, 0, 0),
		},
		{
			name: "once last second", frequency: domain.TaskFrequencyOnce,
			now: at(3, 23, 59, 59, 999000000), wantDate: end,
		},
		{
			name: "once after midnight", frequency: domain.TaskFrequencyOnce,
			now: at(4, 0, 0, 0, 100000000), wantErr: ErrParentInvalidParams,
		},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			task := domain.ParentTask{
				Status: 1, Frequency: tt.frequency, StartDate: start, EndDate: end,
				AllowLateSubmission: tt.allowLate,
			}
			got, err := taskCheckinDateAt(&task, tt.now)
			if tt.wantErr != nil {
				require.ErrorIs(t, err, tt.wantErr)
				return
			}
			require.NoError(t, err)
			assert.True(t, tt.wantDate.Equal(got), "want %s, got %s", tt.wantDate, got)
		})
	}
}

func TestTaskCheckinC5T3UpdatePreservesMediaAndMovesResponseToHistory(t *testing.T) {
	f := setupC5T1(t)
	ctx := context.Background()
	task := f.createTeacherTask(t, 0, nil, -1, 3)
	media := createC5T3TaskFile(t, f, testC5T1Parent, "image")
	out, err := f.svcP.CheckinTask(ctx, f.pc, task.ID, "旧内容", media.ID)
	require.NoError(t, err)
	checkinID := out["id"].(uint64)

	responseOut, err := f.svcT.RespondTask(ctx, f.tc, task.ID, checkinID, domain.TaskRitualSticker, "star", "旧主回应", 0)
	require.NoError(t, err)
	oldResponseID := responseOut["id"].(uint64)
	_, err = f.svcT.SupplementResponse(ctx, f.tc, task.ID, checkinID, domain.TaskRitualSticker, "flower", "旧补充回应", 0)
	require.NoError(t, err)

	var before domain.TaskCheckIn
	require.NoError(t, f.db.First(&before, checkinID).Error)
	result, err := f.svcP.UpdateTaskCheckin(ctx, f.pc, checkinID, TaskCheckinWriteInput{
		Content: "修改后内容",
		Version: before.Version,
	})
	require.NoError(t, err)
	assert.Equal(t, checkinID, result["checkin_id"])
	assert.EqualValues(t, 2, result["version"])

	var current domain.TaskCheckIn
	require.NoError(t, f.db.First(&current, checkinID).Error)
	assert.Equal(t, "修改后内容", current.Content)
	assert.Equal(t, media.ID, current.MediaFileID, "省略 media_file_id 必须保留原媒体")
	assert.Equal(t, media.FileURL, current.MediaURL)
	assert.Zero(t, current.ResponseID, "修改后必须回到待回应")
	assert.Nil(t, current.WithdrawnAt)
	assert.True(t, current.Date.Equal(before.Date), "修改不得改变首次提交日期")

	var revision domain.TaskCheckInRevision
	require.NoError(t, f.db.Where("check_in_id = ? AND version = ?", checkinID, 2).First(&revision).Error)
	assert.Equal(t, domain.TaskCheckInRevisionModified, revision.EventType)
	assert.Equal(t, "修改后内容", revision.Content)
	assert.Equal(t, oldResponseID, revision.ResponseID)
	assert.Equal(t, testC5T1Parent, revision.ActorUserID)
	require.NotNil(t, revision.ResponseSnapshot)
	assert.Equal(t, "旧主回应", revision.ResponseSnapshot.Content)
	require.Len(t, revision.SupplementsSnapshot, 1)
	assert.Equal(t, "旧补充回应", revision.SupplementsSnapshot[0].Content)
}

func TestTaskCheckinC5T3WithdrawSnapshotsResponseAndIsIdempotentAfterEnd(t *testing.T) {
	f := setupC5T1(t)
	ctx := context.Background()
	task := f.createTeacherTask(t, 0, nil, -1, 3)
	out, err := f.svcP.CheckinTask(ctx, f.pc, task.ID, "待撤回内容", 0)
	require.NoError(t, err)
	checkinID := out["id"].(uint64)
	responseOut, err := f.svcT.RespondTask(ctx, f.tc, task.ID, checkinID, domain.TaskRitualSticker, "star", "撤回前主回应", 0)
	require.NoError(t, err)
	oldResponseID := responseOut["id"].(uint64)
	_, err = f.svcT.SupplementResponse(ctx, f.tc, task.ID, checkinID, domain.TaskRitualSticker, "flower", "撤回前补充", 0)
	require.NoError(t, err)

	result, err := f.svcP.WithdrawTaskCheckin(ctx, f.pc, checkinID, 1)
	require.NoError(t, err)
	assert.EqualValues(t, 2, result["version"])
	assert.Equal(t, false, result["already_withdrawn"])
	assert.NotNil(t, result["withdrawn_at"])

	var current domain.TaskCheckIn
	require.NoError(t, f.db.First(&current, checkinID).Error)
	assert.EqualValues(t, 2, current.Version)
	require.NotNil(t, current.WithdrawnAt)
	assert.Zero(t, current.ResponseID)
	assert.Equal(t, "待撤回内容", current.Content)

	var revision domain.TaskCheckInRevision
	require.NoError(t, f.db.Where("check_in_id = ? AND version = ?", checkinID, 2).First(&revision).Error)
	assert.Equal(t, domain.TaskCheckInRevisionWithdrawn, revision.EventType)
	assert.Equal(t, "待撤回内容", revision.Content)
	assert.Equal(t, oldResponseID, revision.ResponseID)
	require.NotNil(t, revision.ResponseSnapshot)
	assert.Equal(t, "撤回前主回应", revision.ResponseSnapshot.Content)
	require.Len(t, revision.SupplementsSnapshot, 1)
	assert.Equal(t, "撤回前补充", revision.SupplementsSnapshot[0].Content)

	require.NoError(t, f.db.Model(&domain.ParentTask{}).Where("id = ?", task.ID).Update("status", 0).Error)
	retry, err := f.svcP.WithdrawTaskCheckin(ctx, f.pc, checkinID, 1)
	require.NoError(t, err, "已结束后重复撤回必须幂等成功")
	assert.Equal(t, true, retry["already_withdrawn"])
	assert.EqualValues(t, 2, retry["version"])
	var revisions int64
	require.NoError(t, f.db.Model(&domain.TaskCheckInRevision{}).Where("check_in_id = ?", checkinID).Count(&revisions).Error)
	assert.EqualValues(t, 2, revisions, "重复撤回不得写第二条历史")

	_, err = f.svcP.WithdrawTaskCheckin(ctx, f.pc, checkinID, 3)
	assert.ErrorIs(t, err, ErrTaskCheckinVersionConflict, "高于当前版本的撤回不是幂等请求")
}

func TestTaskCheckinC5T3ResubmitReusesRowAndRejectsStaleWithdraw(t *testing.T) {
	f := setupC5T1(t)
	ctx := context.Background()
	task := f.createTeacherTask(t, 0, nil, -1, 3)
	media := createC5T3TaskFile(t, f, testC5T1Parent, "image")
	out, err := f.svcP.CheckinTask(ctx, f.pc, task.ID, "首次内容", media.ID)
	require.NoError(t, err)
	checkinID := out["id"].(uint64)
	_, err = f.svcT.RespondTask(ctx, f.tc, task.ID, checkinID, domain.TaskRitualSticker, "star", "旧主回应", 0)
	require.NoError(t, err)
	_, err = f.svcP.WithdrawTaskCheckin(ctx, f.pc, checkinID, 1)
	require.NoError(t, err)
	var before domain.TaskCheckIn
	require.NoError(t, f.db.First(&before, checkinID).Error)

	result, err := f.svcP.ResubmitTaskCheckin(ctx, f.pc, checkinID, TaskCheckinWriteInput{
		Content: "重交内容", MediaFileID: ptrTo(uint64(0)), Version: 2,
	})
	require.NoError(t, err)
	assert.Equal(t, checkinID, result["checkin_id"])
	assert.EqualValues(t, 3, result["version"])
	assert.Nil(t, result["withdrawn_at"])

	var current domain.TaskCheckIn
	require.NoError(t, f.db.First(&current, checkinID).Error)
	assert.EqualValues(t, 3, current.Version)
	assert.Nil(t, current.WithdrawnAt)
	assert.Zero(t, current.ResponseID)
	assert.Zero(t, current.MediaFileID)
	assert.Empty(t, current.MediaURL)
	assert.True(t, current.Date.Equal(before.Date), "重交必须保留首次提交日期")
	var count int64
	require.NoError(t, f.db.Model(&domain.TaskCheckIn{}).Where("id = ?", checkinID).Count(&count).Error)
	assert.EqualValues(t, 1, count, "重交复用原行，不得插入新提交")

	var revision domain.TaskCheckInRevision
	require.NoError(t, f.db.Where("check_in_id = ? AND version = ?", checkinID, 3).First(&revision).Error)
	assert.Equal(t, domain.TaskCheckInRevisionResubmitted, revision.EventType)
	assert.Equal(t, "重交内容", revision.Content)
	assert.Zero(t, revision.ResponseID)
	assert.Nil(t, revision.ResponseSnapshot)
	assert.Empty(t, revision.SupplementsSnapshot)

	_, err = f.svcP.WithdrawTaskCheckin(ctx, f.pc, checkinID, 1)
	assert.ErrorIs(t, err, ErrTaskCheckinVersionConflict, "重交后到达的旧 DELETE 不得撤回新版本")
	require.NoError(t, f.db.First(&current, checkinID).Error)
	assert.Nil(t, current.WithdrawnAt)
	assert.EqualValues(t, 3, current.Version)

	_, err = f.svcP.ResubmitTaskCheckin(ctx, f.pc, checkinID, TaskCheckinWriteInput{Content: "重复重交", Version: 3})
	assert.ErrorIs(t, err, ErrTaskCheckinStateConflict, "未撤回提交不能重交")

	_, err = f.svcT.RespondTask(ctx, f.tc, task.ID, checkinID, domain.TaskRitualSticker, "star", "重交后的新回应", 0)
	require.NoError(t, err, "重交后老师应能重新回应")
	require.NoError(t, f.db.First(&current, checkinID).Error)
	assert.NotZero(t, current.ResponseID)
}

func TestTaskCheckinC5T3UpdateMediaSemanticsAndStrictValidation(t *testing.T) {
	f := setupC5T1(t)
	ctx := context.Background()
	task := f.createTeacherTask(t, 0, nil, -1, 3)
	firstMedia := createC5T3TaskFile(t, f, testC5T1Parent, "image")
	out, err := f.svcP.CheckinTask(ctx, f.pc, task.ID, "初始图片", firstMedia.ID)
	require.NoError(t, err)
	checkinID := out["id"].(uint64)

	_, err = f.svcP.UpdateTaskCheckin(ctx, f.pc, checkinID, TaskCheckinWriteInput{
		Content: "清空媒体", MediaFileID: ptrTo(uint64(0)), Version: 1,
	})
	require.NoError(t, err)
	var current domain.TaskCheckIn
	require.NoError(t, f.db.First(&current, checkinID).Error)
	assert.Zero(t, current.MediaFileID)
	assert.Empty(t, current.MediaURL)

	secondMedia := createC5T3TaskFile(t, f, testC5T1Parent, "image")
	_, err = f.svcP.UpdateTaskCheckin(ctx, f.pc, checkinID, TaskCheckinWriteInput{
		Content: "替换媒体", MediaFileID: &secondMedia.ID, Version: 2,
	})
	require.NoError(t, err)
	require.NoError(t, f.db.First(&current, checkinID).Error)
	assert.Equal(t, secondMedia.ID, current.MediaFileID)
	assert.Equal(t, secondMedia.FileURL, current.MediaURL)

	_, err = f.svcP.UpdateTaskCheckin(ctx, f.pc, checkinID, TaskCheckinWriteInput{Content: "", Version: 3})
	require.NoError(t, err, "有图片时允许清空文字")
	require.NoError(t, f.db.First(&current, checkinID).Error)
	assert.Equal(t, secondMedia.ID, current.MediaFileID)

	_, err = f.svcP.UpdateTaskCheckin(ctx, f.pc, checkinID, TaskCheckinWriteInput{
		Content: strings.Repeat("字", 200), Version: 4,
	})
	require.NoError(t, err, "200 字边界必须放行")
	require.NoError(t, f.db.First(&current, checkinID).Error)
	beforeVersion := current.Version
	beforeContent := current.Content
	beforeMedia := current.MediaFileID

	audio := createC5T3TaskFile(t, f, testC5T1Parent, "audio")
	otherParent := createC5T3TaskFile(t, f, testC5T1Teacher, "image")
	wrongBiz := createC5T3TaskFile(t, f, testC5T1Parent, "image")
	require.NoError(t, f.db.Model(&domain.File{}).Where("id = ?", wrongBiz.ID).Update("biz_type", "growth").Error)
	deleted := createC5T3TaskFile(t, f, testC5T1Parent, "image")
	require.NoError(t, f.db.Delete(&deleted).Error)

	cases := []struct {
		name  string
		input TaskCheckinWriteInput
	}{
		{name: "empty", input: TaskCheckinWriteInput{MediaFileID: ptrTo(uint64(0))}},
		{name: "too long", input: TaskCheckinWriteInput{Content: strings.Repeat("字", 201)}},
		{name: "whitespace padded 200", input: TaskCheckinWriteInput{Content: " " + strings.Repeat("字", 200) + " "}},
		{name: "audio", input: TaskCheckinWriteInput{Content: "语音不支持", MediaFileID: &audio.ID}},
		{name: "other parent", input: TaskCheckinWriteInput{Content: "越权图片", MediaFileID: &otherParent.ID}},
		{name: "wrong biz", input: TaskCheckinWriteInput{Content: "错误业务", MediaFileID: &wrongBiz.ID}},
		{name: "deleted", input: TaskCheckinWriteInput{Content: "已删图片", MediaFileID: &deleted.ID}},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			tc.input.Version = beforeVersion
			_, err := f.svcP.UpdateTaskCheckin(ctx, f.pc, checkinID, tc.input)
			assert.ErrorIs(t, err, ErrParentInvalidParams)
			var after domain.TaskCheckIn
			require.NoError(t, f.db.First(&after, checkinID).Error)
			assert.Equal(t, beforeVersion, after.Version)
			assert.Equal(t, beforeContent, after.Content)
			assert.Equal(t, beforeMedia, after.MediaFileID)
		})
	}
	require.NoError(t, f.db.Delete(&secondMedia).Error)
	_, err = f.svcP.UpdateTaskCheckin(ctx, f.pc, checkinID, TaskCheckinWriteInput{Content: "保留已删图片", Version: beforeVersion})
	assert.ErrorIs(t, err, ErrParentInvalidParams, "省略媒体也必须拒绝已删除的旧图片")

	var revisions int64
	require.NoError(t, f.db.Model(&domain.TaskCheckInRevision{}).Where("check_in_id = ?", checkinID).Count(&revisions).Error)
	assert.EqualValues(t, beforeVersion, revisions, "非法写入不得产生历史")
}

func TestTaskCheckinC5T3RejectsPreservedLegacyAudioOnModifyAndResubmit(t *testing.T) {
	f := setupC5T1(t)
	ctx := context.Background()
	task := f.createTeacherTask(t, 0, nil, -1, 3)
	audio := createC5T3TaskFile(t, f, testC5T1Parent, "audio")
	out, err := f.svcP.CheckinTask(ctx, f.pc, task.ID, "legacy 语音", audio.ID)
	require.NoError(t, err)
	checkinID := out["id"].(uint64)

	_, err = f.svcP.UpdateTaskCheckin(ctx, f.pc, checkinID, TaskCheckinWriteInput{Content: "修改文字", Version: 1})
	assert.ErrorIs(t, err, ErrParentInvalidParams, "省略媒体不得把 legacy 音频带入 C5 修改版本")
	_, err = f.svcP.WithdrawTaskCheckin(ctx, f.pc, checkinID, 1)
	require.NoError(t, err, "撤回不允许携带新媒体，但应能移除 legacy 内容")
	_, err = f.svcP.ResubmitTaskCheckin(ctx, f.pc, checkinID, TaskCheckinWriteInput{Content: "重交文字", Version: 2})
	assert.ErrorIs(t, err, ErrParentInvalidParams, "重交省略媒体同样必须是图片")
	var current domain.TaskCheckIn
	require.NoError(t, f.db.First(&current, checkinID).Error)
	assert.EqualValues(t, 2, current.Version)
	assert.NotNil(t, current.WithdrawnAt)
}

func TestTaskCheckinC5T3RejectsPublicAndLegacyTasksWithoutChangingLegacyPost(t *testing.T) {
	f := setupC5T1(t)
	ctx := context.Background()
	now := time.Now().In(shanghaiLoc())
	cases := []struct {
		name   string
		ritual string
		public bool
		scope  string
		goal   int
	}{
		{name: "public record", ritual: domain.TaskRitualSticker, public: true, scope: domain.TaskStarScopeTask},
		{name: "voice", ritual: domain.TaskRitualVoice, scope: domain.TaskStarScopeTask},
		{name: "class star", ritual: domain.TaskRitualClassStar, scope: domain.TaskStarScopeTask, goal: 5},
		{name: "class scope", ritual: domain.TaskRitualSticker, scope: domain.TaskStarScopeClass},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			task := domain.ParentTask{
				KindergartenID: testC5T1KG, ClassID: testC5T1Class, CreatorID: testC5T1Teacher,
				Title: "C5-T3 legacy " + tc.name, Frequency: domain.TaskFrequencyDaily,
				StartDate: now.AddDate(0, 0, -1), EndDate: now.AddDate(0, 0, 3), Status: 1,
				AllowPublic: tc.public, RecognitionRitual: tc.ritual, StarScope: tc.scope, StarGoal: tc.goal,
			}
			require.NoError(t, f.db.Create(&task).Error)
			var mediaID uint64
			if tc.ritual == domain.TaskRitualVoice {
				audio := createC5T3TaskFile(t, f, testC5T1Parent, "audio")
				mediaID = audio.ID
			}
			out, err := f.svcP.CheckinTask(ctx, f.pc, task.ID, "legacy 提交", mediaID)
			require.NoError(t, err, "旧 POST 的语音/公开提交行为必须保持")
			checkinID := out["id"].(uint64)
			withdrawnAt := now
			require.NoError(t, f.db.Model(&domain.TaskCheckIn{}).Where("id = ?", checkinID).Update("withdrawn_at", &withdrawnAt).Error)

			_, err = f.svcP.UpdateTaskCheckin(ctx, f.pc, checkinID, TaskCheckinWriteInput{Content: "修改", Version: 1})
			assert.ErrorIs(t, err, ErrTaskCheckinNotRecord)
			_, err = f.svcP.WithdrawTaskCheckin(ctx, f.pc, checkinID, 1)
			assert.ErrorIs(t, err, ErrTaskCheckinNotRecord, "已撤回的 legacy 提交也不能借幂等 DELETE 绕过类型限制")
			_, err = f.svcP.ResubmitTaskCheckin(ctx, f.pc, checkinID, TaskCheckinWriteInput{Content: "重交", Version: 1})
			assert.ErrorIs(t, err, ErrTaskCheckinNotRecord)

			var current domain.TaskCheckIn
			require.NoError(t, f.db.First(&current, checkinID).Error)
			assert.EqualValues(t, 1, current.Version)
			assert.Equal(t, "legacy 提交", current.Content)
			var revisions int64
			require.NoError(t, f.db.Model(&domain.TaskCheckInRevision{}).Where("check_in_id = ?", checkinID).Count(&revisions).Error)
			assert.EqualValues(t, 1, revisions)
		})
	}
}

func TestTaskCheckinC5T3CoParentActorAndPermissionBoundaries(t *testing.T) {
	f := setupC5T1(t)
	ctx := context.Background()
	const coParentID uint64 = 995309
	require.NoError(t, f.db.Unscoped().Where("user_id = ?", coParentID).Delete(&domain.Message{}).Error)
	require.NoError(t, f.db.Unscoped().Where("user_id = ?", coParentID).Delete(&domain.StudentParent{}).Error)
	require.NoError(t, f.db.Unscoped().Where("id = ?", coParentID).Delete(&domain.User{}).Error)
	require.NoError(t, f.db.Unscoped().Create(&domain.User{
		BaseModel: domain.BaseModel{ID: coParentID}, Nickname: "C5-T3共同家长", Phone: "13900009509", PasswordHash: "x",
	}).Error)
	require.NoError(t, f.db.Create(&domain.StudentParent{
		StudentID: testC5T1ChildA, UserID: coParentID, Relation: domain.RelationFather,
	}).Error)
	t.Cleanup(func() {
		require.NoError(t, f.db.Unscoped().Where("user_id = ?", coParentID).Delete(&domain.Message{}).Error)
		require.NoError(t, f.db.Unscoped().Where("user_id = ?", coParentID).Delete(&domain.StudentParent{}).Error)
		require.NoError(t, f.db.Unscoped().Where("id = ?", coParentID).Delete(&domain.User{}).Error)
	})
	coParentPC := &ParentPortalContext{
		UserID: coParentID, KindergartenID: testC5T1KG,
		CurrentStudent: &domain.Student{SoftDeleteModel: domain.SoftDeleteModel{BaseModel: domain.BaseModel{ID: testC5T1ChildA}}, ClassID: testC5T1Class},
	}
	task := f.createTeacherTask(t, 0, nil, -1, 3)
	media := createC5T3TaskFile(t, f, testC5T1Parent, "image")
	out, err := f.svcP.CheckinTask(ctx, f.pc, task.ID, "共同家长闭环", media.ID)
	require.NoError(t, err)
	checkinID := out["id"].(uint64)

	_, err = f.svcP.UpdateTaskCheckin(ctx, coParentPC, checkinID, TaskCheckinWriteInput{Content: "共同家长修改", Version: 1})
	require.NoError(t, err, "共同家长省略媒体时应保留原家长上传的有效图片")
	_, err = f.svcP.WithdrawTaskCheckin(ctx, coParentPC, checkinID, 2)
	require.NoError(t, err)
	_, err = f.svcP.ResubmitTaskCheckin(ctx, f.pc, checkinID, TaskCheckinWriteInput{Content: "另一位家长重交", Version: 3})
	require.NoError(t, err)
	var revisions []domain.TaskCheckInRevision
	require.NoError(t, f.db.Where("check_in_id = ?", checkinID).Order("version ASC").Find(&revisions).Error)
	require.Len(t, revisions, 4)
	assert.Equal(t, testC5T1Parent, revisions[0].ActorUserID)
	assert.Equal(t, coParentID, revisions[1].ActorUserID)
	assert.Equal(t, coParentID, revisions[2].ActorUserID)
	assert.Equal(t, testC5T1Parent, revisions[3].ActorUserID)

	childB := *f.pc
	studentB := *f.pc.CurrentStudent
	studentB.ID = testC5T1ChildB
	childB.CurrentStudent = &studentB
	out, err = f.svcP.CheckinTask(ctx, &childB, task.ID, "另一个孩子", 0)
	require.NoError(t, err)
	otherCheckinID := out["id"].(uint64)
	_, err = f.svcP.UpdateTaskCheckin(ctx, f.pc, otherCheckinID, TaskCheckinWriteInput{Content: "跨孩子", Version: 1})
	assert.ErrorIs(t, err, ErrParentForbidden)
	_, err = f.svcP.WithdrawTaskCheckin(ctx, f.pc, otherCheckinID, 1)
	assert.ErrorIs(t, err, ErrParentForbidden)

	otherKG := *f.pc
	otherKG.KindergartenID = testC5T1KG + 1
	_, err = f.svcP.UpdateTaskCheckin(ctx, &otherKG, checkinID, TaskCheckinWriteInput{Content: "跨园", Version: 4})
	assert.ErrorIs(t, err, ErrParentNotFound)

	transferred := *f.pc
	studentTransferred := *f.pc.CurrentStudent
	studentTransferred.ClassID = testC5T1OtherClass
	transferred.CurrentStudent = &studentTransferred
	_, err = f.svcP.UpdateTaskCheckin(ctx, &transferred, checkinID, TaskCheckinWriteInput{Content: "转班后不可见", Version: 4})
	assert.ErrorIs(t, err, ErrParentNotFound)
}

func TestTaskCheckinC5T3ResubmitPeriodBoundaries(t *testing.T) {
	f := setupC5T1(t)
	ctx := context.Background()
	loc := shanghaiLoc()
	today := time.Now().In(loc)
	day := func(off int) time.Time {
		d := today.AddDate(0, 0, off)
		return time.Date(d.Year(), d.Month(), d.Day(), 0, 0, 0, 0, loc)
	}
	newTask := func(frequency domain.TaskFrequency, startOff, endOff int, allowLate bool) domain.ParentTask {
		task := domain.ParentTask{
			KindergartenID: testC5T1KG, ClassID: testC5T1Class, CreatorID: testC5T1Teacher,
			Title: "C5-T3 period " + string(frequency), Frequency: frequency,
			StartDate: day(startOff), EndDate: day(endOff), Status: 1, AllowLateSubmission: allowLate,
			RecognitionRitual: domain.TaskRitualSticker, StarScope: domain.TaskStarScopeTask,
		}
		require.NoError(t, f.db.Create(&task).Error)
		return task
	}
	withdrawnCheckin := func(task domain.ParentTask, date *time.Time) uint64 {
		out, err := f.svcP.CheckinTask(ctx, f.pc, task.ID, "周期测试", 0)
		require.NoError(t, err)
		id := out["id"].(uint64)
		if date != nil {
			require.NoError(t, f.db.Model(&domain.TaskCheckIn{}).Where("id = ?", id).Update("date", date).Error)
		}
		_, err = f.svcP.WithdrawTaskCheckin(ctx, f.pc, id, 1)
		require.NoError(t, err)
		return id
	}

	t.Run("daily same day", func(t *testing.T) {
		id := withdrawnCheckin(newTask(domain.TaskFrequencyDaily, -10, 10, false), nil)
		_, err := f.svcP.ResubmitTaskCheckin(ctx, f.pc, id, TaskCheckinWriteInput{Content: "同日重交", Version: 2})
		require.NoError(t, err)
	})
	t.Run("daily previous day", func(t *testing.T) {
		yesterday := day(-1)
		id := withdrawnCheckin(newTask(domain.TaskFrequencyDaily, -10, 10, false), &yesterday)
		_, err := f.svcP.ResubmitTaskCheckin(ctx, f.pc, id, TaskCheckinWriteInput{Content: "跨日重交", Version: 2})
		assert.ErrorIs(t, err, ErrTaskCheckinPeriodConflict)
	})
	t.Run("weekly inside rolling window", func(t *testing.T) {
		threeDaysAgo := day(-3)
		id := withdrawnCheckin(newTask(domain.TaskFrequencyWeekly, -20, 10, false), &threeDaysAgo)
		_, err := f.svcP.ResubmitTaskCheckin(ctx, f.pc, id, TaskCheckinWriteInput{Content: "周内重交", Version: 2})
		require.NoError(t, err)
	})
	t.Run("weekly outside rolling window", func(t *testing.T) {
		sevenDaysAgo := day(-7)
		id := withdrawnCheckin(newTask(domain.TaskFrequencyWeekly, -20, 10, false), &sevenDaysAgo)
		_, err := f.svcP.ResubmitTaskCheckin(ctx, f.pc, id, TaskCheckinWriteInput{Content: "跨周重交", Version: 2})
		assert.ErrorIs(t, err, ErrTaskCheckinPeriodConflict)
	})
	t.Run("once late submission remains in effective period", func(t *testing.T) {
		id := withdrawnCheckin(newTask(domain.TaskFrequencyOnce, -10, -1, true), nil)
		_, err := f.svcP.ResubmitTaskCheckin(ctx, f.pc, id, TaskCheckinWriteInput{Content: "一次性补交重交", Version: 2})
		require.NoError(t, err)
	})
	t.Run("once before start is outside period", func(t *testing.T) {
		beforeStart := day(-2)
		id := withdrawnCheckin(newTask(domain.TaskFrequencyOnce, -1, 10, false), &beforeStart)
		_, err := f.svcP.ResubmitTaskCheckin(ctx, f.pc, id, TaskCheckinWriteInput{Content: "周期外重交", Version: 2})
		assert.ErrorIs(t, err, ErrTaskCheckinPeriodConflict)
	})
	t.Run("admin ended overrides late resubmit", func(t *testing.T) {
		task := newTask(domain.TaskFrequencyOnce, -10, -1, true)
		id := withdrawnCheckin(task, nil)
		require.NoError(t, f.db.Model(&domain.ParentTask{}).Where("id = ?", task.ID).Update("status", 0).Error)
		_, err := f.svcP.ResubmitTaskCheckin(ctx, f.pc, id, TaskCheckinWriteInput{Content: "结束后重交", Version: 2})
		assert.ErrorIs(t, err, ErrTaskCheckinStateConflict)
	})
}

func TestTaskCheckinC5T3VersionAndEffectiveEndConflicts(t *testing.T) {
	f := setupC5T1(t)
	ctx := context.Background()
	task := f.createTeacherTask(t, 0, nil, -1, 3)
	out, err := f.svcP.CheckinTask(ctx, f.pc, task.ID, "版本冲突基线", 0)
	require.NoError(t, err)
	checkinID := out["id"].(uint64)

	_, err = f.svcP.UpdateTaskCheckin(ctx, f.pc, checkinID, TaskCheckinWriteInput{Content: "旧版本", Version: 2})
	assert.ErrorIs(t, err, ErrTaskCheckinVersionConflict)
	_, err = f.svcP.WithdrawTaskCheckin(ctx, f.pc, checkinID, 2)
	assert.ErrorIs(t, err, ErrTaskCheckinVersionConflict)
	_, err = f.svcP.UpdateTaskCheckin(ctx, f.pc, checkinID, TaskCheckinWriteInput{Content: "缺少版本"})
	assert.ErrorIs(t, err, ErrParentInvalidParams)
	_, err = f.svcP.WithdrawTaskCheckin(ctx, f.pc, checkinID, 0)
	assert.ErrorIs(t, err, ErrParentInvalidParams)

	require.NoError(t, f.db.Model(&domain.ParentTask{}).Where("id = ?", task.ID).Update("status", 0).Error)
	_, err = f.svcP.UpdateTaskCheckin(ctx, f.pc, checkinID, TaskCheckinWriteInput{Content: "结束后修改", Version: 1})
	assert.ErrorIs(t, err, ErrTaskCheckinStateConflict)
	_, err = f.svcP.WithdrawTaskCheckin(ctx, f.pc, checkinID, 1)
	assert.ErrorIs(t, err, ErrTaskCheckinStateConflict)

	var current domain.TaskCheckIn
	require.NoError(t, f.db.First(&current, checkinID).Error)
	assert.EqualValues(t, 1, current.Version)
	assert.Nil(t, current.WithdrawnAt)
	assert.Equal(t, "版本冲突基线", current.Content)
	var revisions int64
	require.NoError(t, f.db.Model(&domain.TaskCheckInRevision{}).Where("check_in_id = ?", checkinID).Count(&revisions).Error)
	assert.EqualValues(t, 1, revisions)
}

func TestTaskCheckinC5T3SnapshotUsesCurrentReadAfterConcurrentResponse(t *testing.T) {
	f := setupC5T1(t)
	ctx := context.Background()
	task := f.createTeacherTask(t, 0, nil, -1, 3)
	out, err := f.svcP.CheckinTask(ctx, f.pc, task.ID, "快照竞态", 0)
	require.NoError(t, err)
	checkinID := out["id"].(uint64)

	sqlDB, err := f.db.DB()
	require.NoError(t, err)
	conn, err := sqlDB.Conn(ctx)
	require.NoError(t, err)
	defer func() { _ = conn.Close() }()
	parentDB, err := gorm.Open(mysql.New(mysql.Config{Conn: conn}), &gorm.Config{})
	require.NoError(t, err)
	parentTx := parentDB.WithContext(ctx).Begin()
	require.NoError(t, parentTx.Error)
	defer func() { _ = parentTx.Rollback() }()
	_, err = locateCheckin(ctx, parentTx, checkinID)
	require.NoError(t, err, "先建立 RR 快照，模拟家长定位后等待老师回应")

	teacherTx := f.db.WithContext(ctx).Begin()
	require.NoError(t, teacherTx.Error)
	var locked domain.ParentTask
	require.NoError(t, teacherTx.Clauses(clause.Locking{Strength: "UPDATE"}).Where("id = ?", task.ID).First(&locked).Error)
	response := domain.TaskResponse{
		KindergartenID: testC5T1KG, TaskID: task.ID, TeacherID: testC5T1Teacher,
		Ritual: domain.TaskRitualSticker, StickerKey: "star", Content: "并发主回应", ResponseType: domain.TaskResponseSingle,
	}
	require.NoError(t, teacherTx.Create(&response).Error)
	supplement := domain.TaskResponse{
		KindergartenID: testC5T1KG, TaskID: task.ID, TeacherID: testC5T1Teacher,
		Ritual: domain.TaskRitualSticker, StickerKey: "flower", Content: "并发补充回应", ResponseType: domain.TaskResponseSingle,
	}
	require.NoError(t, teacherTx.Create(&supplement).Error)
	require.NoError(t, teacherTx.Create(&domain.TaskResponseSupplement{
		KindergartenID: testC5T1KG, ResponseID: supplement.ID, CheckInID: checkinID,
	}).Error)
	require.NoError(t, teacherTx.Model(&domain.TaskCheckIn{}).Where("id = ?", checkinID).Update("response_id", response.ID).Error)
	require.NoError(t, teacherTx.Commit().Error)

	var current domain.TaskCheckIn
	require.NoError(t, parentTx.Clauses(clause.Locking{Strength: "UPDATE"}).Where("id = ?", checkinID).First(&current).Error)
	require.Equal(t, response.ID, current.ResponseID)
	responseSnapshot, supplementsSnapshot, err := captureTaskCheckInResponseSnapshot(ctx, parentTx, &current)
	require.NoError(t, err)
	require.NotNil(t, responseSnapshot, "RR 旧快照不得漏掉锁后刚提交的主回应")
	assert.Equal(t, "并发主回应", responseSnapshot.Content)
	require.Len(t, supplementsSnapshot, 1)
	assert.Equal(t, "并发补充回应", supplementsSnapshot[0].Content)
	require.NoError(t, parentTx.Commit().Error)
}

func TestTaskCheckinC5T3CurrentReadsExcludeHistoricalSupplements(t *testing.T) {
	f := setupC5T1(t)
	ctx := context.Background()
	task := f.createTeacherTask(t, 0, nil, -1, 3)
	out, err := f.svcP.CheckinTask(ctx, f.pc, task.ID, "旧补充隔离", 0)
	require.NoError(t, err)
	checkinID := out["id"].(uint64)
	_, err = f.svcT.RespondTask(ctx, f.tc, task.ID, checkinID, domain.TaskRitualSticker, "star", "旧主回应", 0)
	require.NoError(t, err)
	_, err = f.svcT.SupplementResponse(ctx, f.tc, task.ID, checkinID, domain.TaskRitualSticker, "flower", "旧补充回应", 0)
	require.NoError(t, err)
	_, err = f.svcP.UpdateTaskCheckin(ctx, f.pc, checkinID, TaskCheckinWriteInput{Content: "修改后内容", Version: 1})
	require.NoError(t, err)

	detail, err := f.svcP.GetTask(ctx, f.pc, task.ID)
	require.NoError(t, err)
	assert.Empty(t, detail["responses"], "修改后旧主回应不再当前展示")
	assert.Equal(t, false, detail["has_unread_supplement"], "旧补充不得在新版本继续制造未读")
	teacherCheckins, err := f.svcT.TaskCheckins(ctx, f.tc, task.ID, "pending")
	require.NoError(t, err)
	items := teacherCheckins["list"].([]map[string]any)
	require.Len(t, items, 1)
	assert.Empty(t, items[0]["supplements"], "待回应队列不得挂旧补充")

	_, err = f.svcT.RespondTask(ctx, f.tc, task.ID, checkinID, domain.TaskRitualSticker, "star", "新主回应", 0)
	require.NoError(t, err)
	_, err = f.svcT.SupplementResponse(ctx, f.tc, task.ID, checkinID, domain.TaskRitualSticker, "heart", "新补充回应", 0)
	require.NoError(t, err)
	detail, err = f.svcP.GetTask(ctx, f.pc, task.ID)
	require.NoError(t, err)
	responses := detail["responses"].([]map[string]any)
	require.Len(t, responses, 1)
	supplements := responses[0]["supplements"].([]map[string]any)
	require.Len(t, supplements, 1)
	assert.Equal(t, "新补充回应", supplements[0]["content"])
	teacherCheckins, err = f.svcT.TaskCheckins(ctx, f.tc, task.ID, "responded")
	require.NoError(t, err)
	items = teacherCheckins["list"].([]map[string]any)
	require.Len(t, items, 1)
	teacherSupplements := items[0]["supplements"].([]map[string]any)
	require.Len(t, teacherSupplements, 1)
	assert.Equal(t, "新补充回应", teacherSupplements[0]["content"])

	var revision domain.TaskCheckInRevision
	require.NoError(t, f.db.Where("check_in_id = ? AND version = ?", checkinID, 2).First(&revision).Error)
	require.Len(t, revision.SupplementsSnapshot, 1)
	assert.Equal(t, "旧补充回应", revision.SupplementsSnapshot[0].Content, "旧补充仍只存在于历史快照")
}

func TestTaskCheckinC5T3ConcurrentDoubleWithdrawIsIdempotent(t *testing.T) {
	f := setupC5T1(t)
	ctx := context.Background()
	task := f.createTeacherTask(t, 0, nil, -1, 3)
	out, err := f.svcP.CheckinTask(ctx, f.pc, task.ID, "双击撤回", 0)
	require.NoError(t, err)
	checkinID := out["id"].(uint64)

	errs := make([]error, 2)
	var wg sync.WaitGroup
	for i := 0; i < 2; i++ {
		wg.Add(1)
		go func(i int) {
			defer wg.Done()
			_, errs[i] = f.svcP.WithdrawTaskCheckin(ctx, f.pc, checkinID, 1)
		}(i)
	}
	wg.Wait()
	for _, err := range errs {
		require.NoError(t, err, "双击撤回必须都以幂等成功收口")
	}
	var current domain.TaskCheckIn
	require.NoError(t, f.db.First(&current, checkinID).Error)
	assert.EqualValues(t, 2, current.Version)
	assert.NotNil(t, current.WithdrawnAt)
	var revisions int64
	require.NoError(t, f.db.Model(&domain.TaskCheckInRevision{}).Where("check_in_id = ?", checkinID).Count(&revisions).Error)
	assert.EqualValues(t, 2, revisions, "双击只能产生一条 withdrawn 历史")
}

func TestTaskCheckinC5T3ConcurrentModifyAllowsOneVersion(t *testing.T) {
	f := setupC5T1(t)
	ctx := context.Background()
	task := f.createTeacherTask(t, 0, nil, -1, 3)
	out, err := f.svcP.CheckinTask(ctx, f.pc, task.ID, "并发修改基线", 0)
	require.NoError(t, err)
	checkinID := out["id"].(uint64)

	errs := make([]error, 2)
	var wg sync.WaitGroup
	for i, content := range []string{"并发甲", "并发乙"} {
		wg.Add(1)
		go func(i int, content string) {
			defer wg.Done()
			_, errs[i] = f.svcP.UpdateTaskCheckin(ctx, f.pc, checkinID, TaskCheckinWriteInput{Content: content, Version: 1})
		}(i, content)
	}
	wg.Wait()
	successes := 0
	for _, err := range errs {
		if err == nil {
			successes++
		} else {
			assert.ErrorIs(t, err, ErrTaskCheckinVersionConflict)
		}
	}
	assert.Equal(t, 1, successes)
	var current domain.TaskCheckIn
	require.NoError(t, f.db.First(&current, checkinID).Error)
	assert.EqualValues(t, 2, current.Version)
	assert.Contains(t, []string{"并发甲", "并发乙"}, current.Content)
	var revisions int64
	require.NoError(t, f.db.Model(&domain.TaskCheckInRevision{}).Where("check_in_id = ?", checkinID).Count(&revisions).Error)
	assert.EqualValues(t, 2, revisions)
}

func TestTaskCheckinC5T3ConcurrentResubmitAndStaleWithdraw(t *testing.T) {
	f := setupC5T1(t)
	ctx := context.Background()
	task := f.createTeacherTask(t, 0, nil, -1, 3)
	out, err := f.svcP.CheckinTask(ctx, f.pc, task.ID, "并发重交", 0)
	require.NoError(t, err)
	checkinID := out["id"].(uint64)
	_, err = f.svcP.WithdrawTaskCheckin(ctx, f.pc, checkinID, 1)
	require.NoError(t, err)

	var wg sync.WaitGroup
	errs := make([]error, 2)
	wg.Add(2)
	go func() {
		defer wg.Done()
		_, errs[0] = f.svcP.ResubmitTaskCheckin(ctx, f.pc, checkinID, TaskCheckinWriteInput{Content: "重交后的新版本", Version: 2})
	}()
	go func() {
		defer wg.Done()
		_, errs[1] = f.svcP.WithdrawTaskCheckin(ctx, f.pc, checkinID, 1)
	}()
	wg.Wait()
	require.NoError(t, errs[0])
	if errs[1] != nil {
		assert.ErrorIs(t, errs[1], ErrTaskCheckinVersionConflict, "重交先落地时旧 DELETE 必须冲突")
	}
	var current domain.TaskCheckIn
	require.NoError(t, f.db.First(&current, checkinID).Error)
	assert.EqualValues(t, 3, current.Version)
	assert.Nil(t, current.WithdrawnAt, "旧 DELETE 不得撤回重交后的新版本")
	assert.Equal(t, "重交后的新版本", current.Content)
	var revisions int64
	require.NoError(t, f.db.Model(&domain.TaskCheckInRevision{}).Where("check_in_id = ?", checkinID).Count(&revisions).Error)
	assert.EqualValues(t, 3, revisions)
}

func TestTaskCheckinC5T3ConcurrentModifyAndTeacherResponse(t *testing.T) {
	f := setupC5T1(t)
	ctx := context.Background()
	task := f.createTeacherTask(t, 0, nil, -1, 3)
	out, err := f.svcP.CheckinTask(ctx, f.pc, task.ID, "修改与回应竞态", 0)
	require.NoError(t, err)
	checkinID := out["id"].(uint64)

	var wg sync.WaitGroup
	errs := make([]error, 2)
	wg.Add(2)
	go func() {
		defer wg.Done()
		_, errs[0] = f.svcP.UpdateTaskCheckin(ctx, f.pc, checkinID, TaskCheckinWriteInput{Content: "家长修改后的内容", Version: 1})
	}()
	go func() {
		defer wg.Done()
		_, errs[1] = f.svcT.RespondTask(ctx, f.tc, task.ID, checkinID, domain.TaskRitualSticker, "star", "老师回应", 0)
	}()
	wg.Wait()
	require.NoError(t, errs[0])
	require.NoError(t, errs[1])

	var current domain.TaskCheckIn
	require.NoError(t, f.db.First(&current, checkinID).Error)
	assert.EqualValues(t, 2, current.Version)
	var responses, revisions int64
	require.NoError(t, f.db.Model(&domain.TaskResponse{}).Where("task_id = ?", task.ID).Count(&responses).Error)
	require.NoError(t, f.db.Model(&domain.TaskCheckInRevision{}).Where("check_in_id = ?", checkinID).Count(&revisions).Error)
	assert.EqualValues(t, 1, responses, "并发生成且只生成一条老师回应")
	assert.EqualValues(t, 2, revisions, "修改只追加一条历史")
	if current.ResponseID == 0 {
		var revision domain.TaskCheckInRevision
		require.NoError(t, f.db.Where("check_in_id = ? AND version = ?", checkinID, 2).First(&revision).Error)
		assert.NotZero(t, revision.ResponseID, "老师先回应时，旧回应必须进入修改历史")
	}
}

func TestTaskCheckinC5T3RevisionFailureRollsBackCurrentState(t *testing.T) {
	for _, tc := range []struct {
		name      string
		condition string
		run       func(*c5T1Fixture, uint64) error
		assert    func(*testing.T, *c5T1Fixture, uint64)
	}{
		{
			name: "update", condition: "NEW.content = 'force rollback'",
			run: func(f *c5T1Fixture, id uint64) error {
				_, err := f.svcP.UpdateTaskCheckin(context.Background(), f.pc, id, TaskCheckinWriteInput{Content: "force rollback", Version: 1})
				return err
			},
			assert: func(t *testing.T, f *c5T1Fixture, id uint64) {
				var current domain.TaskCheckIn
				require.NoError(t, f.db.First(&current, id).Error)
				assert.EqualValues(t, 1, current.Version)
				assert.Equal(t, "事务前内容", current.Content)
				assert.Nil(t, current.WithdrawnAt)
			},
		},
		{
			name: "withdraw", condition: "NEW.event_type = 'withdrawn'",
			run: func(f *c5T1Fixture, id uint64) error {
				_, err := f.svcP.WithdrawTaskCheckin(context.Background(), f.pc, id, 1)
				return err
			},
			assert: func(t *testing.T, f *c5T1Fixture, id uint64) {
				var current domain.TaskCheckIn
				require.NoError(t, f.db.First(&current, id).Error)
				assert.EqualValues(t, 1, current.Version)
				assert.Nil(t, current.WithdrawnAt)
			},
		},
		{
			name: "resubmit", condition: "NEW.event_type = 'resubmitted'",
			run: func(f *c5T1Fixture, id uint64) error {
				_, err := f.svcP.ResubmitTaskCheckin(context.Background(), f.pc, id, TaskCheckinWriteInput{Content: "force rollback", Version: 2})
				return err
			},
			assert: func(t *testing.T, f *c5T1Fixture, id uint64) {
				var current domain.TaskCheckIn
				require.NoError(t, f.db.First(&current, id).Error)
				assert.EqualValues(t, 2, current.Version)
				assert.NotNil(t, current.WithdrawnAt)
				assert.Equal(t, "事务前内容", current.Content)
			},
		},
	} {
		t.Run(tc.name, func(t *testing.T) {
			f := setupC5T1(t)
			task := f.createTeacherTask(t, 0, nil, -1, 3)
			out, err := f.svcP.CheckinTask(context.Background(), f.pc, task.ID, "事务前内容", 0)
			require.NoError(t, err)
			checkinID := out["id"].(uint64)
			if tc.name == "resubmit" {
				_, err = f.svcP.WithdrawTaskCheckin(context.Background(), f.pc, checkinID, 1)
				require.NoError(t, err)
			}
			trigger := "trg_c5_t3_fail_" + tc.name
			require.NoError(t, f.db.Exec("DROP TRIGGER IF EXISTS "+trigger).Error)
			require.NoError(t, f.db.Exec(fmt.Sprintf(
				"CREATE TRIGGER %s BEFORE INSERT ON task_checkin_revisions FOR EACH ROW BEGIN IF %s THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'force rollback'; END IF; END",
				trigger, tc.condition,
			)).Error)
			t.Cleanup(func() { require.NoError(t, f.db.Exec("DROP TRIGGER IF EXISTS "+trigger).Error) })

			err = tc.run(f, checkinID)
			require.Error(t, err, "revision 写入失败必须让整个事务失败")
			tc.assert(t, f, checkinID)
			expectedRevisions := int64(1)
			if tc.name == "resubmit" {
				expectedRevisions = 2
			}
			var revisions int64
			require.NoError(t, f.db.Model(&domain.TaskCheckInRevision{}).Where("check_in_id = ?", checkinID).Count(&revisions).Error)
			assert.Equal(t, expectedRevisions, revisions, "失败事件不得留下半条历史")
		})
	}
}

func TestTaskCheckinC5T3BatchRespondSkipsWithdrawnSubmission(t *testing.T) {
	f := setupC5T1(t)
	ctx := context.Background()
	task := f.createTeacherTask(t, 0, nil, -1, 3)
	out, err := f.svcP.CheckinTask(ctx, f.pc, task.ID, "撤回孩子", 0)
	require.NoError(t, err)
	withdrawnID := out["id"].(uint64)
	_, err = f.svcP.WithdrawTaskCheckin(ctx, f.pc, withdrawnID, 1)
	require.NoError(t, err)

	childB := *f.pc
	studentB := *f.pc.CurrentStudent
	studentB.ID = testC5T1ChildB
	childB.CurrentStudent = &studentB
	out, err = f.svcP.CheckinTask(ctx, &childB, task.ID, "有效孩子", 0)
	require.NoError(t, err)
	activeID := out["id"].(uint64)

	result, err := f.svcT.BatchRespondTask(ctx, f.tc, task.ID, domain.TaskRitualSticker, "star", "批量回应", 0)
	require.NoError(t, err)
	assert.EqualValues(t, 1, result["responded_count"])
	var withdrawn, active domain.TaskCheckIn
	require.NoError(t, f.db.First(&withdrawn, withdrawnID).Error)
	require.NoError(t, f.db.First(&active, activeID).Error)
	assert.NotNil(t, withdrawn.WithdrawnAt)
	assert.Zero(t, withdrawn.ResponseID)
	assert.Nil(t, active.WithdrawnAt)
	assert.NotZero(t, active.ResponseID)
}

func TestTaskCheckinC5T3CrossTenantCheckinIsNotFound(t *testing.T) {
	f := setupC5T1(t)
	ctx := context.Background()
	const (
		foreignKG    uint64 = testC5T1KG + 1
		foreignClass uint64 = 995310
	)
	require.NoError(t, f.db.Create(&domain.Kindergarten{BaseModel: domain.BaseModel{ID: foreignKG}, Name: "C5-T3 外园"}).Error)
	require.NoError(t, f.db.Create(&domain.Class{
		BaseModel: domain.BaseModel{ID: foreignClass}, KindergartenID: foreignKG,
		Name: "C5-T3 外园班级", Grade: "小班", Status: 1,
	}).Error)
	task := domain.ParentTask{
		KindergartenID: foreignKG, ClassID: foreignClass, CreatorID: testC5T1Teacher,
		Title: "C5-T3 跨园提交", Frequency: domain.TaskFrequencyDaily,
		StartDate: time.Now().AddDate(0, 0, -1), EndDate: time.Now().AddDate(0, 0, 3), Status: 1,
		RecognitionRitual: domain.TaskRitualSticker, StarScope: domain.TaskStarScopeTask,
	}
	require.NoError(t, f.db.Create(&task).Error)
	checkin := domain.TaskCheckIn{
		TaskID: task.ID, StudentID: testC5T1ChildB, UserID: testC5T1Parent,
		Date: time.Now(), Content: "外园内容", Version: 1,
	}
	require.NoError(t, f.db.Create(&checkin).Error)
	t.Cleanup(func() {
		require.NoError(t, f.db.Unscoped().Where("id = ?", checkin.ID).Delete(&domain.TaskCheckIn{}).Error)
		require.NoError(t, f.db.Unscoped().Where("id = ?", task.ID).Delete(&domain.ParentTask{}).Error)
		require.NoError(t, f.db.Unscoped().Where("id = ?", foreignClass).Delete(&domain.Class{}).Error)
		require.NoError(t, f.db.Unscoped().Where("id = ?", foreignKG).Delete(&domain.Kindergarten{}).Error)
	})

	_, err := f.svcP.UpdateTaskCheckin(ctx, f.pc, checkin.ID, TaskCheckinWriteInput{Content: "跨园修改", Version: 1})
	assert.ErrorIs(t, err, ErrParentNotFound, "跨园存在性不能在孩子归属比较前泄露")
	_, err = f.svcP.WithdrawTaskCheckin(ctx, f.pc, checkin.ID, 1)
	assert.ErrorIs(t, err, ErrParentNotFound)
	_, err = f.svcP.ResubmitTaskCheckin(ctx, f.pc, checkin.ID, TaskCheckinWriteInput{Content: "跨园重交", Version: 1})
	assert.ErrorIs(t, err, ErrParentNotFound)
}

func TestTaskCheckinC5T3TeacherWritesRejectWithdrawn(t *testing.T) {
	f := setupC5T1(t)
	ctx := context.Background()
	task := f.createTeacherTask(t, 0, nil, -1, 3)
	out, err := f.svcP.CheckinTask(ctx, f.pc, task.ID, "撤回后不可回应", 0)
	require.NoError(t, err)
	checkinID := out["id"].(uint64)
	_, err = f.svcP.WithdrawTaskCheckin(ctx, f.pc, checkinID, 1)
	require.NoError(t, err)

	_, err = f.svcT.RespondTask(ctx, f.tc, task.ID, checkinID, domain.TaskRitualSticker, "star", "单条回应", 0)
	assert.ErrorIs(t, err, ErrTaskRespondConflict)
	_, err = f.svcT.SupplementResponse(ctx, f.tc, task.ID, checkinID, domain.TaskRitualSticker, "flower", "补充回应", 0)
	assert.ErrorIs(t, err, ErrTaskRespondConflict)
	_, err = f.svcT.BatchRespondTask(ctx, f.tc, task.ID, domain.TaskRitualSticker, "star", "批量回应", 0)
	assert.ErrorIs(t, err, ErrTaskRespondConflict, "只有撤回提交时批量回应必须拒绝，不能伪装成无待回应")

	var responses int64
	require.NoError(t, f.db.Model(&domain.TaskResponse{}).Where("task_id = ?", task.ID).Count(&responses).Error)
	assert.Zero(t, responses, "被拒绝的老师写路径不得留下回应")
}

func createC5T3TaskFile(t *testing.T, f *c5T1Fixture, userID uint64, fileType string) domain.File {
	t.Helper()
	file := domain.File{
		UserID: userID, BizType: "task", FileName: "c5-t3." + fileType,
		FileURL: "https://example.com/c5-t3/" + fileType, FileType: fileType,
	}
	require.NoError(t, f.db.Create(&file).Error)
	t.Cleanup(func() {
		require.NoError(t, f.db.Unscoped().Where("id = ?", file.ID).Delete(&domain.File{}).Error)
	})
	return file
}
