package service

import (
	"context"
	"fmt"
	"log/slog"

	"kindergarten-server/internal/domain"
	"kindergarten-server/internal/repository"
)

// albumNotifyTitle 固定标题是幂等键的一部分：老师修改相册标题后重发，
// 不能让家长再收一条「新」消息（design D3）。
const albumNotifyTitle = "班级相册已更新"

// notifyAlbumPublished 在相册发布成功后向参与者家长投递站内消息。
//
// 铁律同 pickup_notify：通知是附带信息，任何失败只记日志，绝不回滚或阻断发布。
// G1 起班内共享常开，收件人按「相册参与者 → 监护人」收敛：
//   - 只通知参与者家庭，不向非参与者广播；
//   - 旧 allow_class_share=false 不再拦截通知；
//   - 同一家长关联多个参与孩子时只发一条，action_path 取第一个仍有普通消息资格的孩子。
func (s *TeacherPortalService) notifyAlbumPublished(
	ctx context.Context,
	tc *TeacherPortalContext,
	album *domain.Album,
	photoCount int,
) {
	if s == nil || s.db == nil || s.msg == nil || tc == nil || album == nil {
		return
	}

	var participants []domain.AlbumStudent
	if err := s.db.WithContext(ctx).
		Where("album_id = ? AND kindergarten_id = ?", album.ID, tc.KindergartenID).
		Find(&participants).Error; err != nil {
		slog.Default().Error("album notify: load participants failed",
			"album_id", album.ID, "error", err)
		return
	}
	if len(participants) == 0 {
		return
	}
	studentIDs := make([]uint64, 0, len(participants))
	for _, p := range participants {
		if p.StudentID > 0 {
			studentIDs = append(studentIDs, p.StudentID)
		}
	}
	if len(studentIDs) == 0 {
		return
	}

	var links []messageRecipient
	if err := s.db.WithContext(ctx).Table("students AS s").
		Select(guardianMessageColumns).
		Scopes(repository.EligibleMessageGuardians).
		Where("s.kindergarten_id = ? AND s.id IN ?", tc.KindergartenID, studentIDs).
		Order("sp.student_id ASC, sp.user_id ASC").
		Scan(&links).Error; err != nil {
		slog.Default().Error("album notify: load guardians failed",
			"album_id", album.ID, "error", err)
		return
	}
	if len(links) == 0 {
		return
	}

	// 一个家长可能关联多个参与孩子：只保留第一个，避免一次发布收多条。
	seen := make(map[uint64]bool, len(links))
	recipients := make([]messageRecipient, 0, len(links))
	for _, l := range links {
		if l.UserID == 0 || seen[l.UserID] {
			continue
		}
		seen[l.UserID] = true
		l.ActionPath = fmt.Sprintf("/pages/album/detail?id=%d&student_id=%d", album.ID, l.StudentID)
		l.Context = domain.MessageContextChild
		l.KindergartenID = album.KindergartenID
		l.ContextSource = domain.MessageContextSourceAlbum
		recipients = append(recipients, l)
	}
	if len(recipients) == 0 {
		return
	}

	content := fmt.Sprintf("老师发布了《%s》，共 %d 张照片", album.Title, photoCount)
	sent, failed := sendMessageToRecipients(
		ctx, s.msg, recipients, domain.MessageTypeAlbum, albumNotifyTitle, content, album.ID, true)
	if failed > 0 {
		slog.Default().Error("album notify: delivery partially failed",
			"album_id", album.ID, "sent", sent, "failed", failed)
	}
}
