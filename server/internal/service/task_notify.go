package service

import (
	"context"
	"fmt"

	"gorm.io/gorm"

	"kindergarten-server/internal/domain"
	"kindergarten-server/internal/repository"
	"kindergarten-server/pkg/log"
)

// 亲子任务的站内通知（B3 5.1-5.3）。
//
// 口径（design D9）：
//   - 任务发布：按「家庭」投递，班级任务覆盖该班全部家长，个体任务只覆盖目标孩子；
//   - 老师主回应：按回应覆盖的孩子 → 家长聚合，一次主回应里同一家长只收一条；
//   - 计数一律按家长用户去重，不是按提交条数；
//   - 补充回应不单独发通知（家长靠任务红点发现）；
//   - 通知失败只记日志与失败计数，绝不回滚任务/回应。

// taskNotifyTarget 一条通知的对象：家长 + 消息深链要落到哪个孩子。
type taskNotifyTarget struct {
	UserID    uint64
	StudentID uint64
}

// taskActionPath 任务详情的内部深链。家长端按它跳转，并据此切换到对应孩子。
func taskActionPath(taskID, studentID uint64) string {
	return fmt.Sprintf("/pages/tasks/detail?id=%d&student_id=%d", taskID, studentID)
}

// taskNotifyTargets 取任务发布要通知的家长（已按家长去重）。
//
// 同一家长在该范围内有多个孩子时固定取 student_id 最小的那个：
// 消息深链必须稳定，否则同一个家长每次点同一条消息可能落到不同孩子。
func taskNotifyTargets(ctx context.Context, db *gorm.DB, task *domain.ParentTask) ([]taskNotifyTarget, error) {
	type row struct {
		UserID    uint64 `gorm:"column:user_id"`
		StudentID uint64 `gorm:"column:student_id"`
	}
	q := db.WithContext(ctx).Table("student_parents AS sp").
		Select("sp.user_id AS user_id, MIN(sp.student_id) AS student_id").
		Joins("INNER JOIN students AS st ON st.id = sp.student_id").
		Scopes(eligibleMessageStudents).
		Where("sp.deleted_at IS NULL AND st.kindergarten_id = ?", task.KindergartenID)
	if task.TargetStudentID > 0 {
		q = q.Where("st.id = ?", task.TargetStudentID)
	} else {
		q = q.Where("st.class_id = ?", task.ClassID)
	}
	var rows []row
	if err := q.Group("sp.user_id").Order("sp.user_id ASC").Scan(&rows).Error; err != nil {
		return nil, err
	}
	out := make([]taskNotifyTarget, 0, len(rows))
	for _, r := range rows {
		if r.UserID != 0 {
			out = append(out, taskNotifyTarget(r))
		}
	}
	return out, nil
}

// taskResponseNotifyTargets 取主回应要通知的家长：被回应覆盖且可收件的孩子 → 其全部家长。
// 一次回应覆盖同一家长多个孩子时，深链固定取**第一个仍有收件资格的被覆盖提交**所属的孩子
// （按提交 id 升序）——design D9「回应消息用覆盖提交中的第一个孩子」。
func taskResponseNotifyTargets(
	ctx context.Context,
	db *gorm.DB,
	task *domain.ParentTask,
	checkins []domain.TaskCheckIn,
) ([]taskNotifyTarget, error) {
	if len(checkins) == 0 {
		return nil, nil
	}
	// 每个孩子最早被覆盖的提交 id：用来决定同一位家长的消息落到哪个孩子。
	earliest := make(map[uint64]uint64, len(checkins))
	studentIDs := make([]uint64, 0, len(checkins))
	for _, c := range checkins {
		if prev, ok := earliest[c.StudentID]; !ok {
			earliest[c.StudentID] = c.ID
			studentIDs = append(studentIDs, c.StudentID)
		} else if c.ID < prev {
			earliest[c.StudentID] = c.ID
		}
	}

	type row struct {
		UserID    uint64 `gorm:"column:user_id"`
		StudentID uint64 `gorm:"column:student_id"`
	}
	var rows []row
	q := db.WithContext(ctx).Table("student_parents AS sp").
		Select("sp.user_id AS user_id, sp.student_id AS student_id").
		Joins("INNER JOIN students AS st ON st.id = sp.student_id").
		Scopes(eligibleMessageStudents).
		Where("sp.deleted_at IS NULL AND st.kindergarten_id = ? AND st.id IN ?", task.KindergartenID, studentIDs)
	// 与家长端 taskScopeWhere 对齐。转班后仍能打开个体任务，原班的班级任务已不可见。
	if task.TargetStudentID == 0 {
		q = q.Where("BINARY msg_kg.app_channel = 'shared' OR st.class_id = ?", task.ClassID)
	} else {
		q = q.Where("BINARY msg_kg.app_channel = 'shared' OR st.id = ?", task.TargetStudentID)
	}
	if err := q.Order("sp.user_id ASC, sp.student_id ASC").Scan(&rows).Error; err != nil {
		return nil, err
	}

	// 同一家长（可能同一孩子的父母双方、或多个孩子）只保留一个深链目标：
	// 取「最早被覆盖的提交」最小的那个孩子。
	picked := make(map[uint64]uint64, len(rows))
	order := make([]uint64, 0, len(rows))
	for _, r := range rows {
		if r.UserID == 0 {
			continue
		}
		cur, ok := picked[r.UserID]
		if !ok {
			picked[r.UserID] = r.StudentID
			order = append(order, r.UserID)
			continue
		}
		if earliest[r.StudentID] < earliest[cur] {
			picked[r.UserID] = r.StudentID
		}
	}
	out := make([]taskNotifyTarget, 0, len(order))
	for _, uid := range order {
		out = append(out, taskNotifyTarget{UserID: uid, StudentID: picked[uid]})
	}
	return out, nil
}

// notifyTaskPublished 任务发布后给目标家庭写站内消息，返回按家长去重的投递计数。
// 失败只记日志并计数：通知是附带信息，不能把已创建的任务拖回事务。
func (s *TeacherPortalService) notifyTaskPublished(ctx context.Context, task *domain.ParentTask) (sent, failed int) {
	return notifyTaskPublishedFor(ctx, s.db, s.msg, task)
}

// recordTaskNotifyTargetCount 把发布通知的「义务集」大小落库。
//
// 调用点必须在投递**之前**（decision §20.10-6）：若发完再记数量，进程崩在发送中途
// 计数就永远写不上，任务会被静默排除在指标外且无人察觉。义务在承诺那一刻落库。
// n == nil 表示未知（收件人查询失败），写 NULL 而不是 0。
func recordTaskNotifyTargetCount(ctx context.Context, db *gorm.DB, taskID uint64, n *int) {
	if db == nil || taskID == 0 {
		return
	}
	updates := map[string]any{"notify_target_count": nil}
	if n != nil {
		updates["notify_target_count"] = *n
	}
	if err := db.WithContext(ctx).Model(&domain.ParentTask{}).
		Where("id = ?", taskID).Updates(updates).Error; err != nil {
		// 计数写失败不阻断投递：指标缺一格，比把通知丢掉好。
		log.L(ctx).Error("task notify: record target count failed", "task", taskID, "err", err)
	}
}

// recordResponseNotifyTargetCount 同 recordTaskNotifyTargetCount，作用于单次主回应。
func recordResponseNotifyTargetCount(ctx context.Context, db *gorm.DB, responseID uint64, n *int) {
	if db == nil || responseID == 0 {
		return
	}
	updates := map[string]any{"notify_target_count": nil}
	if n != nil {
		updates["notify_target_count"] = *n
	}
	if err := db.WithContext(ctx).Model(&domain.TaskResponse{}).
		Where("id = ?", responseID).Updates(updates).Error; err != nil {
		log.L(ctx).Error("task notify: record response target count failed",
			"response", responseID, "err", err)
	}
}

// notifyTaskPublishedFor 老师端与管理端创建任务共用的发布通知（handoff §20.7-2）。
//
// 抽成自由函数而不是各写一份：两个入口的收件人口径、文案、深链、判重必须完全一致。
// 消息判重带完整标题，标题前缀一变就会重复打扰家长，所以文案只能有一个出处。
func notifyTaskPublishedFor(ctx context.Context, db *gorm.DB, msg *repository.MessageRepo, task *domain.ParentTask) (sent, failed int) {
	targets, err := taskNotifyTargets(ctx, db, task)
	if err != nil {
		log.L(ctx).Error("task publish notify: load targets failed", "task", task.ID, "err", err)
		// 义务未知：写 NULL（不是 0），统计把它排除并单独计数。
		recordTaskNotifyTargetCount(ctx, db, task.ID, nil)
		return 0, 0
	}
	// 先写义务再投递（decision §20.10-6）。
	count := len(targets)
	recordTaskNotifyTargetCount(ctx, db, task.ID, &count)

	recipients := make([]messageRecipient, 0, len(targets))
	for _, t := range targets {
		recipients = append(recipients, messageRecipient{
			UserID:         t.UserID,
			ActionPath:     taskActionPath(task.ID, t.StudentID),
			Context:        domain.MessageContextChild,
			KindergartenID: task.KindergartenID,
			StudentID:      t.StudentID,
			ContextSource:  domain.MessageContextSourceTask,
		})
	}
	sent, failed = sendMessageToRecipients(ctx, msg, recipients, domain.MessageTypeTask,
		"新亲子任务："+task.Title,
		fmt.Sprintf("老师发布了亲子任务「%s」，点击查看并陪孩子一起完成。", task.Title),
		task.ID, true)
	if failed > 0 {
		log.L(ctx).Warn("task publish notify: partial failure", "task", task.ID, "sent", sent, "failed", failed)
	}
	return sent, failed
}

// notifyTaskResponse 老师主回应后按家长聚合投递一条消息。
// checkins 只能是**本次回应真正覆盖成功**的提交（批量回应里失败的提交不通知）。
// reference_id 用 response_id：同一回应重试不会重复打扰（dedupe）。
func (s *TeacherPortalService) notifyTaskResponse(
	ctx context.Context,
	task *domain.ParentTask,
	responseID uint64,
	checkins []domain.TaskCheckIn,
) (sent, failed int) {
	targets, err := taskResponseNotifyTargets(ctx, s.db, task, checkins)
	if err != nil {
		log.L(ctx).Error("task response notify: load targets failed",
			"task", task.ID, "response", responseID, "err", err)
		recordResponseNotifyTargetCount(ctx, s.db, responseID, nil)
		return 0, 0
	}
	// 先写义务再投递；补充回应不投递，这条路不会被调用，其计数保持 NULL。
	count := len(targets)
	recordResponseNotifyTargetCount(ctx, s.db, responseID, &count)

	recipients := make([]messageRecipient, 0, len(targets))
	for _, t := range targets {
		recipients = append(recipients, messageRecipient{
			UserID:         t.UserID,
			ActionPath:     taskActionPath(task.ID, t.StudentID),
			Context:        domain.MessageContextChild,
			KindergartenID: task.KindergartenID,
			StudentID:      t.StudentID,
			ContextSource:  domain.MessageContextSourceTask,
		})
	}
	sent, failed = sendMessageToRecipients(ctx, s.msg, recipients, domain.MessageTypeTask,
		"老师回应了："+task.Title,
		fmt.Sprintf("老师在亲子任务「%s」中回应了孩子的打卡，点击查看。", task.Title),
		responseID, true)
	if failed > 0 {
		log.L(ctx).Warn("task response notify: partial failure",
			"task", task.ID, "response", responseID, "sent", sent, "failed", failed)
	}
	return sent, failed
}
