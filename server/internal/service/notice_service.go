package service

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"time"

	"gorm.io/gorm/clause"

	"kindergarten-server/internal/domain"
	"kindergarten-server/internal/repository"
	"kindergarten-server/pkg/pagination"
)

type NoticeService struct {
	notices *repository.NoticeRepo
	oplog   *repository.OperationLogRepo
}

func NewNoticeService(notices *repository.NoticeRepo, oplog *repository.OperationLogRepo) *NoticeService {
	return &NoticeService{notices: notices, oplog: oplog}
}

var errNoticeNotFound = errors.New("NOTICE_NOT_FOUND")

func IsNoticeNotFound(err error) bool {
	return errors.Is(err, errNoticeNotFound)
}

func noticeCategoryLabel(c domain.NoticeCategory) string {
	switch c {
	case domain.NoticeCategoryHomework:
		return "作业"
	case domain.NoticeCategoryBring:
		return "带物"
	case domain.NoticeCategoryActivity:
		return "活动"
	case domain.NoticeCategoryHealth:
		return "健康"
	case domain.NoticeCategoryOther:
		return "其他"
	default:
		return string(c)
	}
}

func noticeStatusLabel(st domain.NoticeStatus) string {
	switch st {
	case domain.NoticeStatusPending:
		return "待审核"
	case domain.NoticeStatusDraft:
		return "草稿"
	case domain.NoticeStatusScheduled:
		return "定时"
	case domain.NoticeStatusPublished:
		return "已发布"
	case domain.NoticeStatusRevoked:
		return "已撤回"
	default:
		return fmt.Sprintf("状态%d", st)
	}
}

func parseNoticeCategory(s string) (domain.NoticeCategory, error) {
	c := domain.NoticeCategory(strings.TrimSpace(s))
	switch c {
	case domain.NoticeCategoryHomework, domain.NoticeCategoryBring, domain.NoticeCategoryActivity,
		domain.NoticeCategoryHealth, domain.NoticeCategoryOther:
		return c, nil
	default:
		return "", errors.New("BAD_CATEGORY")
	}
}

func (s *NoticeService) ListNotices(
	ctx context.Context,
	kindergartenID uint64,
	pq pagination.Query,
	classID *uint64,
	category string,
	status *int8,
) ([]map[string]interface{}, int64, int, int, error) {
	if kindergartenID == 0 {
		return nil, 0, 0, 0, errors.New("NO_KINDERGARTEN")
	}
	pn := pq
	pn.Normalize()
	offset := pn.Offset()
	rows, total, err := s.notices.ListNotices(ctx, kindergartenID, classID, strings.TrimSpace(category), status, pn.Keyword, offset, pn.PageSize)
	if err != nil {
		return nil, 0, 0, 0, err
	}
	needReview, _, err := loadNeedAuditFlags(ctx, s.notices.AppSettings(), kindergartenID)
	if err != nil {
		return nil, 0, 0, 0, err
	}
	out := make([]map[string]interface{}, 0, len(rows))
	for _, row := range rows {
		cat := domain.NoticeCategory(row.Category)
		st := domain.NoticeStatus(row.Status)
		item := map[string]interface{}{
			"id":             row.ID,
			"category":       row.Category,
			"category_label": noticeCategoryLabel(cat),
			"title":          row.Title,
			"class_names":    row.ClassNames,
			"creator": map[string]interface{}{
				"id":       row.CreatorID,
				"nickname": row.CreatorNick,
			},
			"status":       int(row.Status),
			"status_label": noticeStatusLabel(st),
			"can_edit":     st == domain.NoticeStatusDraft || st == domain.NoticeStatusScheduled || (st == domain.NoticeStatusPublished && !needReview),
			"read_rate":    formatPercent(row.ReadUsers, row.ParentTotal),
			"created_at":   row.CreatedAt.UTC().Format(time.RFC3339),
		}
		if row.PublishedAt != nil {
			item["published_at"] = row.PublishedAt.UTC().Format(time.RFC3339)
		}
		out = append(out, item)
	}
	return out, total, pn.Page, pn.PageSize, nil
}

func (s *NoticeService) GetNoticeDetail(ctx context.Context, kindergartenID, noticeID uint64) (map[string]interface{}, error) {
	if kindergartenID == 0 {
		return nil, errors.New("NO_KINDERGARTEN")
	}
	n, err := s.notices.FindNoticeByID(ctx, kindergartenID, noticeID)
	if err != nil {
		return nil, err
	}
	if n == nil {
		return nil, errNoticeNotFound
	}
	atts, err := s.notices.ListAttachmentsByNoticeID(ctx, noticeID)
	if err != nil {
		return nil, err
	}
	attachments := make([]map[string]interface{}, 0, len(atts))
	for _, a := range atts {
		attachments = append(attachments, map[string]interface{}{
			"id":        a.ID,
			"file_url":  a.FileURL,
			"file_type": a.FileType,
			"file_name": a.FileName,
		})
	}
	readUsers, confirmed, parentTotal, err := s.notices.NoticeReadStats(ctx, kindergartenID, noticeID)
	if err != nil {
		return nil, err
	}
	unread := parentTotal - readUsers
	if unread < 0 {
		unread = 0
	}
	readRate := formatPercent(readUsers, parentTotal)
	ca, err := s.notices.FindLatestAudit(ctx, kindergartenID, noticeID)
	if err != nil {
		return nil, err
	}
	auditLabel := "not_required"
	if n.Status == domain.NoticeStatusPending {
		auditLabel = "pending"
	} else if ca != nil && ca.Status != domain.AuditStatusPending {
		raw := int8(ca.Status)
		auditLabel = auditStatusString(&raw)
	}
	classNames, err := s.notices.ClassNamesByNoticeIDs(ctx, kindergartenID, []uint64{noticeID})
	if err != nil {
		return nil, err
	}
	creatorNick := ""
	creatorAvatar := ""
	if n.Creator != nil {
		creatorNick = n.Creator.Nickname
		creatorAvatar = n.Creator.Avatar
	}
	out := map[string]interface{}{
		"id":             n.ID,
		"category":       string(n.Category),
		"category_label": noticeCategoryLabel(n.Category),
		"title":          n.Title,
		"content":        n.Content,
		"class_names":    classNames[noticeID],
		"need_confirm":   n.NeedConfirm,
		"status":         int(n.Status),
		"attachments":    attachments,
		"read_stats": map[string]interface{}{
			"read_count":      readUsers,
			"unread_count":    unread,
			"confirmed_count": confirmed,
			"total_count":     parentTotal,
			"read_rate":       readRate,
		},
		"creator": map[string]interface{}{
			"id":       n.CreatorID,
			"nickname": creatorNick,
			"avatar":   creatorAvatar,
		},
		"audit_status": auditLabel,
		"created_at":   n.CreatedAt.UTC().Format(time.RFC3339),
	}
	if n.PublishedAt != nil {
		out["published_at"] = n.PublishedAt.UTC().Format(time.RFC3339)
	}
	if ca != nil && ca.ReviewerID != nil && *ca.ReviewerID > 0 {
		nick, av, ok := s.notices.FindUserDisplay(ctx, kindergartenID, *ca.ReviewerID)
		if ok {
			out["auditor"] = map[string]interface{}{
				"id":       *ca.ReviewerID,
				"nickname": nick,
				"avatar":   av,
			}
		}
	}
	if ca != nil && ca.ReviewedAt != nil {
		out["audited_at"] = ca.ReviewedAt.UTC().Format(time.RFC3339)
	}
	return out, nil
}

func (s *NoticeService) DeleteNotice(
	ctx context.Context,
	kindergartenID, adminUserID, noticeID uint64,
	ip, ua string,
) error {
	if kindergartenID == 0 {
		return errors.New("NO_KINDERGARTEN")
	}
	n, err := s.notices.FindNoticeByID(ctx, kindergartenID, noticeID)
	if err != nil {
		return err
	}
	if n == nil {
		return errNoticeNotFound
	}
	affected, err := s.notices.SoftDeleteNotice(ctx, kindergartenID, noticeID)
	if err != nil {
		return err
	}
	if affected == 0 {
		return errNoticeNotFound
	}
	_ = s.oplog.Create(ctx, &domain.OperationLog{
		KindergartenID: kindergartenID,
		UserID:         adminUserID,
		Module:         "notices",
		Action:         "delete",
		TargetType:     "notice",
		TargetID:       noticeID,
		Detail:         fmt.Sprintf("class_id=%d", n.ClassID),
		IP:             ip,
		UserAgent:      truncateUA(ua),
	})
	return nil
}

// AuditNoticeReq PUT /admin/notices/:id/audit
type AuditNoticeReq struct {
	Action string `json:"action" binding:"required"`
	Remark string `json:"remark"`
}

func (s *NoticeService) AuditNotice(
	ctx context.Context,
	kindergartenID, adminUserID, noticeID uint64,
	req AuditNoticeReq,
	ip, ua string,
) (map[string]interface{}, error) {
	if kindergartenID == 0 {
		return nil, errors.New("NO_KINDERGARTEN")
	}
	n, err := s.notices.FindNoticeByID(ctx, kindergartenID, noticeID)
	if err != nil {
		return nil, err
	}
	if n == nil {
		return nil, errNoticeNotFound
	}
	var st domain.AuditStatus
	switch strings.TrimSpace(strings.ToLower(req.Action)) {
	case "pass":
		st = domain.AuditStatusApproved
	case "reject":
		st = domain.AuditStatusRejected
	default:
		return nil, errors.New("BAD_AUDIT_ACTION")
	}
	now := time.Now().UTC()
	reviewerID := adminUserID
	ca := &domain.ContentAudit{
		KindergartenID: kindergartenID,
		TargetType:     domain.AuditTargetNotice,
		TargetID:       noticeID,
		SubmitterID:    n.CreatorID,
		ReviewerID:     &reviewerID,
		Status:         st,
		ReviewedAt:     &now,
		RejectReason:   strings.TrimSpace(req.Remark),
	}
	if err := s.notices.DecideNotice(ctx, ca); err != nil {
		return nil, err
	}
	raw := int8(st)
	_ = s.oplog.Create(ctx, &domain.OperationLog{
		KindergartenID: kindergartenID,
		UserID:         adminUserID,
		Module:         "notices",
		Action:         "audit",
		TargetType:     "notice",
		TargetID:       noticeID,
		Detail:         fmt.Sprintf("action=%s", req.Action),
		IP:             ip,
		UserAgent:      truncateUA(ua),
	})
	return map[string]interface{}{
		"id":           noticeID,
		"audit_status": auditStatusString(&raw),
		"audited_at":   now.Format(time.RFC3339),
	}, nil
}

// NoticeAttachmentInput 创建/更新通知时的附件项。
type NoticeAttachmentInput struct {
	FileURL  string `json:"file_url"`
	FileType string `json:"file_type"`
	FileName string `json:"file_name"`
}

// CreateNoticeReq POST /admin/notices
type CreateNoticeReq struct {
	ClassIDs    []uint64                `json:"class_ids"`
	Grades      []string                `json:"grades"`
	Category    string                  `json:"category" binding:"required"`
	Title       string                  `json:"title" binding:"required"`
	Content     string                  `json:"content"`
	NeedConfirm bool                    `json:"need_confirm"`
	ScheduledAt *string                 `json:"scheduled_at"`
	Attachments []NoticeAttachmentInput `json:"attachments"`
}

// noticeGrades 年级取值溯源 class_service.validateGrade（小班/中班/大班），不新增枚举。
var noticeGrades = map[string]struct{}{"小班": {}, "中班": {}, "大班": {}}

// expandNoticeTargets 把 class_ids 与 grades 并集去重为目标班级集。
// 年级展开是快照语义（D2）：只取当下该年级的班级，之后新开班级不卷入已发布通知。
func (s *NoticeService) expandNoticeTargets(ctx context.Context, kindergartenID uint64, classIDs []uint64, grades []string) ([]uint64, error) {
	seen := make(map[uint64]struct{}, len(classIDs))
	out := make([]uint64, 0, len(classIDs))
	add := func(id uint64) {
		if id == 0 {
			return
		}
		if _, ok := seen[id]; ok {
			return
		}
		seen[id] = struct{}{}
		out = append(out, id)
	}
	gradeNames := make([]string, 0, len(grades))
	for _, g := range grades {
		g = strings.TrimSpace(g)
		if g == "" {
			continue
		}
		if _, ok := noticeGrades[g]; !ok {
			return nil, errors.New("BAD_GRADE")
		}
		gradeNames = append(gradeNames, g)
	}
	for _, id := range classIDs {
		ok, err := s.notices.IsClassInKindergarten(ctx, kindergartenID, id)
		if err != nil {
			return nil, err
		}
		if !ok {
			return nil, errors.New("CLASS_NOT_FOUND")
		}
		add(id)
	}
	if len(gradeNames) > 0 {
		ids, err := s.notices.ListClassIDsByGrades(ctx, kindergartenID, gradeNames)
		if err != nil {
			return nil, err
		}
		for _, id := range ids {
			add(id)
		}
	}
	if len(out) == 0 {
		return nil, errors.New("EMPTY_NOTICE_TARGETS")
	}
	return out, nil
}

func (s *NoticeService) CreateNotice(
	ctx context.Context,
	kindergartenID, adminUserID uint64,
	req CreateNoticeReq,
	ip, ua string,
) (map[string]interface{}, error) {
	if kindergartenID == 0 {
		return nil, errors.New("NO_KINDERGARTEN")
	}
	targets, err := s.expandNoticeTargets(ctx, kindergartenID, req.ClassIDs, req.Grades)
	if err != nil {
		return nil, err
	}
	cat, err := parseNoticeCategory(req.Category)
	if err != nil {
		return nil, err
	}
	title := strings.TrimSpace(req.Title)
	if title == "" {
		return nil, errors.New("BAD_TITLE")
	}
	var status domain.NoticeStatus
	var publishedAt *time.Time
	var scheduledAt *time.Time
	now := time.Now().UTC()
	if req.ScheduledAt != nil && strings.TrimSpace(*req.ScheduledAt) != "" {
		t, e := time.Parse(time.RFC3339, strings.TrimSpace(*req.ScheduledAt))
		if e != nil {
			return nil, errors.New("BAD_SCHEDULED_AT")
		}
		t = t.UTC()
		scheduledAt = &t
		if t.After(now) {
			status = domain.NoticeStatusScheduled
		} else {
			status = domain.NoticeStatusPublished
			publishedAt = &t
		}
	} else {
		status = domain.NoticeStatusPublished
		publishedAt = &now
	}
	n := &domain.Notice{
		KindergartenID: kindergartenID,
		ClassID:        targets[0], // 弃用列：冗余首个目标供回滚降级，新代码不读
		CreatorID:      adminUserID,
		Category:       cat,
		Title:          title,
		Content:        req.Content,
		NeedConfirm:    req.NeedConfirm,
		ScheduledAt:    scheduledAt,
		PublishedAt:    publishedAt,
		Status:         status,
	}
	_, err = submitNotice(withNoticeAdmin(ctx, adminUserID), s.notices, n, nil, func(tx *repository.NoticeRepo) error {
		if err := tx.CreateNotice(ctx, n); err != nil {
			return err
		}
		if err := tx.ReplaceNoticeTargets(ctx, kindergartenID, n.ID, targets); err != nil {
			return err
		}
		var attRows []domain.NoticeAttachment
		for i, a := range req.Attachments {
			url, err := adminMediaReference(ctx, tx.SubmissionDB(), kindergartenID, adminUserID, "notice", a.FileURL)
			if err != nil {
				return err
			}
			if url == "" {
				continue
			}
			ft := strings.TrimSpace(a.FileType)
			if ft == "" {
				ft = "image"
			}
			attRows = append(attRows, domain.NoticeAttachment{
				NoticeID: n.ID,
				FileURL:  url,
				FileType: ft,
				FileName: strings.TrimSpace(a.FileName),
				SortNum:  i,
			})
		}
		if len(attRows) > 0 {
			if err := tx.CreateAttachments(ctx, attRows); err != nil {
				return err
			}
		}
		return nil
	})
	if err != nil {
		return nil, err
	}
	_ = s.oplog.Create(ctx, &domain.OperationLog{
		KindergartenID: kindergartenID,
		UserID:         adminUserID,
		Module:         "notices",
		Action:         "create",
		TargetType:     "notice",
		TargetID:       n.ID,
		Detail:         fmt.Sprintf("class_ids=%v grades=%v", req.ClassIDs, req.Grades),
		IP:             ip,
		UserAgent:      truncateUA(ua),
	})
	return map[string]interface{}{
		"id":         n.ID,
		"status":     int(n.Status),
		"created_at": n.CreatedAt.UTC().Format(time.RFC3339),
	}, nil
}

// UpdateNoticeReq PUT /admin/notices/:id
// ClassIDs/Grades 传了即为显式重选目标集（整体替换，不做增量）。
type UpdateNoticeReq struct {
	ClassIDs    *[]uint64                `json:"class_ids"`
	Grades      *[]string                `json:"grades"`
	Category    *string                  `json:"category"`
	Title       *string                  `json:"title"`
	Content     *string                  `json:"content"`
	NeedConfirm *bool                    `json:"need_confirm"`
	ScheduledAt *string                  `json:"scheduled_at"`
	Status      *int8                    `json:"status"`
	Attachments *[]NoticeAttachmentInput `json:"attachments"`
}

func (s *NoticeService) UpdateNotice(
	ctx context.Context,
	kindergartenID, adminUserID, noticeID uint64,
	req UpdateNoticeReq,
	ip, ua string,
) error {
	if kindergartenID == 0 {
		return errors.New("NO_KINDERGARTEN")
	}
	n, err := s.notices.FindNoticeByID(ctx, kindergartenID, noticeID)
	if err != nil {
		return err
	}
	if n == nil {
		return errNoticeNotFound
	}
	patch := map[string]interface{}{}
	var newTargets []uint64
	if req.ClassIDs != nil || req.Grades != nil {
		var classIDs []uint64
		var grades []string
		if req.ClassIDs != nil {
			classIDs = *req.ClassIDs
		}
		if req.Grades != nil {
			grades = *req.Grades
		}
		t, err := s.expandNoticeTargets(ctx, kindergartenID, classIDs, grades)
		if err != nil {
			return err
		}
		newTargets = t
	}
	if req.Category != nil {
		cat, err := parseNoticeCategory(*req.Category)
		if err != nil {
			return err
		}
		patch["category"] = cat
	}
	if req.Title != nil {
		t := strings.TrimSpace(*req.Title)
		if t == "" {
			return errors.New("BAD_TITLE")
		}
		patch["title"] = t
	}
	if req.Content != nil {
		patch["content"] = *req.Content
	}
	if req.NeedConfirm != nil {
		patch["need_confirm"] = *req.NeedConfirm
	}
	if req.ScheduledAt != nil {
		sa := strings.TrimSpace(*req.ScheduledAt)
		if sa == "" {
			patch["scheduled_at"] = nil
		} else {
			t, e := time.Parse(time.RFC3339, sa)
			if e != nil {
				return errors.New("BAD_SCHEDULED_AT")
			}
			tu := t.UTC()
			patch["scheduled_at"] = &tu
		}
	}
	if req.Status != nil {
		st := domain.NoticeStatus(*req.Status)
		switch st {
		case domain.NoticeStatusDraft, domain.NoticeStatusScheduled, domain.NoticeStatusPublished, domain.NoticeStatusRevoked:
			patch["status"] = st
			if st == domain.NoticeStatusPublished {
				now := time.Now().UTC()
				patch["published_at"] = &now
				patch["scheduled_at"] = nil
			}
		default:
			return errors.New("BAD_STATUS")
		}
	}
	if len(patch) == 0 && req.Attachments == nil && newTargets == nil {
		return errors.New("EMPTY_UPDATE")
	}
	_, err = submitNotice(withNoticeAdmin(ctx, adminUserID), s.notices, n, patch, func(tx *repository.NoticeRepo) error {
		if len(patch) > 0 {
			if _, err := tx.UpdateNoticeFields(ctx, kindergartenID, noticeID, patch); err != nil {
				return err
			}
		}
		if newTargets != nil {
			// 显式重选目标集：整体替换
			if err := tx.ReplaceNoticeTargets(ctx, kindergartenID, noticeID, newTargets); err != nil {
				return err
			}
		}
		if req.Attachments != nil {
			// Submission 已锁定本园和本通知。只按当前有效关联的次数保留，
			// 超出的副本和新文件仍须由本次管理员上传。
			scope := mediaFrom(ctx)
			remaining := make(map[string]int)
			if scope.admin && len(*req.Attachments) > 0 {
				var keys []string
				if err := tx.SubmissionDB().Model(&domain.NoticeAttachment{}).
					Clauses(clause.Locking{Strength: "UPDATE"}).
					Where("notice_id = ?", noticeID).Pluck("file_url", &keys).Error; err != nil {
					return ErrAuthStorageUnavailable
				}
				for _, key := range keys {
					remaining[key]++
				}
			}
			var attRows []domain.NoticeAttachment
			for i, a := range *req.Attachments {
				var current string
				if scope.admin {
					if key, ok := scope.storage.ManagedKey(a.FileURL); ok && remaining[key] > 0 {
						current = key
						remaining[key]--
					}
				}
				url, err := adminMediaReferenceForUpdate(ctx, tx.SubmissionDB(), kindergartenID, adminUserID, "notice", a.FileURL, current)
				if err != nil {
					return err
				}
				if url == "" {
					continue
				}
				ft := strings.TrimSpace(a.FileType)
				if ft == "" {
					ft = "image"
				}
				attRows = append(attRows, domain.NoticeAttachment{
					NoticeID: noticeID,
					FileURL:  url,
					FileType: ft,
					FileName: strings.TrimSpace(a.FileName),
					SortNum:  i,
				})
			}
			if err := tx.DeleteAttachmentsByNoticeID(ctx, noticeID); err != nil {
				return err
			}
			if len(attRows) > 0 {
				if err := tx.CreateAttachments(ctx, attRows); err != nil {
					return err
				}
			}
		}
		return nil
	})
	if err != nil {
		return err
	}
	_ = s.oplog.Create(ctx, &domain.OperationLog{
		KindergartenID: kindergartenID,
		UserID:         adminUserID,
		Module:         "notices",
		Action:         "update",
		TargetType:     "notice",
		TargetID:       noticeID,
		Detail:         "",
		IP:             ip,
		UserAgent:      truncateUA(ua),
	})
	return nil
}
