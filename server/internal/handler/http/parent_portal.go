package handler

import (
	"encoding/json"
	"errors"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"time"

	"github.com/gin-gonic/gin"

	"kindergarten-server/internal/middleware"
	"kindergarten-server/internal/service"
	"kindergarten-server/pkg/log"
	"kindergarten-server/pkg/pagination"
	"kindergarten-server/pkg/response"
)

// parentStudentID 区分真正省略和无效的显式值，拒绝重复参数以及前后不一致的目标。
func parentStudentID(c *gin.Context, target *uint64) (*uint64, bool) {
	query, err := url.ParseQuery(c.Request.URL.RawQuery)
	if err != nil || (target != nil && *target == 0) {
		response.ErrValidation(c, "无效的 student_id")
		return nil, false
	}
	values, exists := query["student_id"]
	if !exists {
		return target, true
	}
	if len(values) != 1 {
		response.ErrValidation(c, "请只指定一个 student_id")
		return nil, false
	}
	id, err := strconv.ParseUint(values[0], 10, 64)
	if err != nil || id == 0 {
		response.ErrValidation(c, "无效的 student_id")
		return nil, false
	}
	if target != nil && id != *target {
		response.ErrValidation(c, "请求中的 student_id 不一致")
		return nil, false
	}
	return &id, true
}

func (h *Handler) parentCtx(c *gin.Context) (*service.ParentPortalContext, bool) {
	sid, ok := parentStudentID(c, nil)
	if !ok {
		return nil, false
	}
	return h.resolveParentCtx(c, sid)
}

func (h *Handler) resolveParentCtx(c *gin.Context, sid *uint64) (*service.ParentPortalContext, bool) {
	pc, err := h.parentPortalSvc.ResolveContext(c.Request.Context(), middleware.GetUserID(c), middleware.GetKindergartenID(c), sid)
	if err != nil {
		switch {
		case errors.Is(err, service.ErrParentInvalidParams):
			response.ErrValidation(c, "请选择本园孩子")
		case errors.Is(err, service.ErrParentContext):
			response.ErrForbidden(c, "未绑定孩子信息,请联系管理员")
		case errors.Is(err, service.ErrParentForbidden):
			response.ErrForbidden(c, "无权访问该孩子，请重新选择")
		default:
			response.ErrInternal(c, "孩子信息加载失败")
		}
		return nil, false
	}
	return pc, true
}

// parentStudentProfileCtx 只服务于幼儿档案读写：query/body 同时出现时必须一致，
// 显式孩子必须通过严格解析，任何失败都不能回退首孩。
func (h *Handler) parentStudentProfileCtx(c *gin.Context, bodyID *uint64) (*service.ParentPortalContext, bool) {
	studentID, ok := parentStudentID(c, bodyID)
	if !ok {
		return nil, false
	}
	pc, err := h.parentPortalSvc.ResolveStudentProfileContext(
		c.Request.Context(), middleware.GetUserID(c), middleware.GetKindergartenID(c), studentID)
	if err != nil {
		switch {
		case errors.Is(err, service.ErrParentInvalidParams):
			response.ErrValidation(c, "请选择有效的孩子")
		case errors.Is(err, service.ErrParentForbidden), errors.Is(err, service.ErrParentContext):
			response.ErrForbidden(c, "无权访问该孩子的档案")
		default:
			log.L(c.Request.Context()).Error("parent student profile context resolve failed",
				"user_id", middleware.GetUserID(c), "kindergarten_id", middleware.GetKindergartenID(c), "error", err)
			response.ErrInternal(c, "孩子信息加载失败")
		}
		return nil, false
	}
	return pc, true
}

// parentClassCtx 只服务于班级信息与班级日历：student_id 必须显式且通过严格解析，
// 任何缺失、非法或不属于当前家长的孩子都不能回退首孩。
func (h *Handler) parentClassCtx(c *gin.Context) (*service.ParentPortalContext, bool) {
	id, ok := parentStudentID(c, nil)
	if !ok {
		return nil, false
	}
	if id == nil {
		response.ErrValidation(c, "无效的 student_id")
		return nil, false
	}
	pc, err := h.parentPortalSvc.ResolveStudentProfileContext(
		c.Request.Context(), middleware.GetUserID(c), middleware.GetKindergartenID(c), id)
	if err != nil {
		switch {
		case errors.Is(err, service.ErrParentInvalidParams):
			response.ErrValidation(c, "请选择有效的孩子")
		case errors.Is(err, service.ErrParentForbidden), errors.Is(err, service.ErrParentContext):
			response.ErrForbidden(c, "无权访问该孩子的班级信息")
		default:
			log.L(c.Request.Context()).Error("parent class context resolve failed",
				"user_id", middleware.GetUserID(c), "kindergarten_id", middleware.GetKindergartenID(c), "error", err)
			response.ErrInternal(c, "孩子信息加载失败")
		}
		return nil, false
	}
	return pc, true
}

// parentMediaCtx 只服务于成长相册、班级相册与相册详情：显式 ID 必须严格解析，
// 任何失败都不能回退首孩；多孩家庭省略 ID 时由 service 拒绝。
func (h *Handler) parentMediaCtx(c *gin.Context) (*service.ParentPortalContext, bool) {
	studentID, ok := parentStudentID(c, nil)
	if !ok {
		return nil, false
	}
	pc, err := h.parentPortalSvc.ResolveMediaContext(
		c.Request.Context(), middleware.GetUserID(c), middleware.GetKindergartenID(c), studentID)
	if err != nil {
		switch {
		case errors.Is(err, service.ErrParentInvalidParams):
			response.ErrValidation(c, "请选择有效的孩子")
		case errors.Is(err, service.ErrParentForbidden), errors.Is(err, service.ErrParentContext):
			response.ErrForbidden(c, "无权查看该孩子的媒体")
		default:
			log.L(c.Request.Context()).Error("parent media context resolve failed",
				"user_id", middleware.GetUserID(c), "kindergarten_id", middleware.GetKindergartenID(c), "error", err)
			response.ErrInternal(c, "孩子信息加载失败")
		}
		return nil, false
	}
	return pc, true
}

// parentPickupCtx 接送接口专用：student_id 缺省仅在「家长只有 1 个孩子」时生效；
// 有多个孩子时必须显式指定，显式指定但非本人孩子 → 403，不回退第一个孩子。
func (h *Handler) parentPickupCtx(c *gin.Context) (*service.ParentPortalContext, bool) {
	sidPtr, ok := parentStudentID(c, nil)
	if !ok {
		return nil, false
	}
	pc, err := h.parentPortalSvc.ResolvePickupContext(
		c.Request.Context(), middleware.GetUserID(c), middleware.GetKindergartenID(c), sidPtr)
	if err != nil {
		if errors.Is(err, service.ErrParentInvalidParams) {
			response.ErrValidation(c, "请指定孩子（student_id）")
			return nil, false
		}
		if errors.Is(err, service.ErrParentForbidden) {
			response.ErrForbidden(c, "无权查看该孩子的接送信息")
			return nil, false
		}
		response.ErrForbidden(c, "未绑定孩子信息,请联系管理员")
		return nil, false
	}
	return pc, true
}

// parentTaskCtx 任务接口专用：student_id 必填且必须属于当前家长。
func (h *Handler) parentTaskCtx(c *gin.Context) (*service.ParentPortalContext, bool) {
	sid, ok := parentStudentID(c, nil)
	if !ok {
		return nil, false
	}
	if sid == nil {
		response.ErrValidation(c, "缺少 student_id")
		return nil, false
	}
	pc, err := h.parentPortalSvc.ResolveTaskContext(
		c.Request.Context(), middleware.GetUserID(c), middleware.GetKindergartenID(c), *sid)
	if err != nil {
		if errors.Is(err, service.ErrParentForbidden) {
			response.ErrForbidden(c, "无权查看该孩子的任务")
		} else {
			response.ErrForbidden(c, "未绑定孩子信息,请联系管理员")
		}
		return nil, false
	}
	return pc, true
}

func ppID(c *gin.Context) (uint64, bool) {
	id, err := strconv.ParseUint(c.Param("id"), 10, 64)
	if err != nil || id == 0 {
		response.ErrValidation(c, "无效的 ID")
		return 0, false
	}
	return id, true
}

func ppPage(c *gin.Context) (int, int) {
	page, _ := strconv.Atoi(c.DefaultQuery("page", "1"))
	ps, _ := strconv.Atoi(c.DefaultQuery("page_size", "20"))
	if page < 1 {
		page = 1
	}
	if ps < 1 || ps > 50 {
		ps = 20
	}
	return page, ps
}

// ========== Home ==========

func (h *Handler) ParentHomeOverview(c *gin.Context) {
	pc, ok := h.parentCtx(c)
	if !ok {
		return
	}
	data, err := h.parentPortalSvc.HomeOverview(c.Request.Context(), pc)
	if err != nil {
		response.ErrInternal(c, "获取首页概览失败")
		return
	}
	response.OK(c, data)
}

func (h *Handler) ParentSwitchStudent(c *gin.Context) {
	var req struct {
		StudentID uint64 `json:"student_id" binding:"required"`
	}
	if err := c.ShouldBindJSON(&req); err != nil {
		response.ErrValidation(c, "请选择孩子")
		return
	}
	pc, ok := h.parentStudentProfileCtx(c, &req.StudentID)
	if !ok {
		return
	}
	s := pc.CurrentStudent
	cn := ""
	if s.Class != nil {
		cn = s.Class.Name
	}
	response.OK(c, gin.H{"current_student": gin.H{"id": s.ID, "name": s.Name, "avatar": s.Avatar, "class_name": cn, "class_id": s.ClassID}})
}

func (h *Handler) ParentAnnouncements(c *gin.Context) {
	pc, ok := h.parentCtx(c)
	if !ok {
		return
	}
	page, ps := ppPage(c)
	if limit, err := strconv.Atoi(c.Query("limit")); err == nil && limit > 0 && limit <= 50 && c.Query("page_size") == "" {
		ps = limit
	}
	result, err := h.parentPortalSvc.ListAnnouncements(c.Request.Context(), pc, page, ps)
	if err != nil {
		response.ErrInternal(c, "获取公告失败")
		return
	}
	response.OK(c, result)
}
func (h *Handler) ParentHomeFeeds(c *gin.Context) {
	pc, ok := h.parentCtx(c)
	if !ok {
		return
	}
	page, ps := ppPage(c)
	result, err := h.parentPortalSvc.ListHomeFeeds(c.Request.Context(), pc, page, ps)
	if err != nil {
		response.ErrInternal(c, "获取动态失败")
		return
	}
	response.OK(c, result)
}

// ========== Notices ==========

func (h *Handler) ParentMarkNoticeRead(c *gin.Context) {
	pc, ok := h.parentCtx(c)
	if !ok {
		return
	}
	id, ok2 := ppID(c)
	if !ok2 {
		return
	}
	if err := h.parentPortalSvc.MarkNoticeRead(c.Request.Context(), pc, id); err != nil {
		writeParentMarkNoticeReadError(c, err)
		return
	}
	response.OK(c, gin.H{"id": id})
}

// writeParentMarkNoticeReadError 已读接口的唯一错误出口：
// 不存在/不可见（含草稿、定时、跨园、非目标班）→ 404，其余保持 500。
func writeParentMarkNoticeReadError(c *gin.Context, err error) {
	if errors.Is(err, service.ErrParentNotFound) {
		response.ErrNotFound(c, "通知不存在")
		return
	}
	response.ErrInternal(c, "标记已读失败")
}

func (h *Handler) ParentListNotices(c *gin.Context) {
	pc, ok := h.parentCtx(c)
	if !ok {
		return
	}
	page, ps := ppPage(c)
	result, err := h.parentPortalSvc.ListNoticesFiltered(c.Request.Context(), pc, service.ParentNoticeListFilter{
		Category: c.Query("category"),
		IsRead:   parseNoticeBoolQuery(c.Query("is_read")),
		Pending:  parseNoticeBoolQuery(c.Query("pending")),
	}, page, ps)
	if err != nil {
		response.ErrInternal(c, "获取通知列表失败")
		return
	}
	response.OK(c, result)
}

// parseNoticeBoolQuery 解析 is_read / pending 三态：true=只看命中的、false=只看不命中的、
// 缺省/其它=不过滤。契约只定义 true/false；拼错的值按「不过滤」处理，
// 避免前端参数失误让整页 400。
func parseNoticeBoolQuery(raw string) *bool {
	switch strings.ToLower(strings.TrimSpace(raw)) {
	case "true":
		v := true
		return &v
	case "false":
		v := false
		return &v
	default:
		return nil
	}
}
func (h *Handler) ParentGetNotice(c *gin.Context) {
	pc, ok := h.parentCtx(c)
	if !ok {
		return
	}
	id, ok2 := ppID(c)
	if !ok2 {
		return
	}
	data, err := h.parentPortalSvc.GetNotice(c.Request.Context(), pc, id)
	if err != nil {
		if errors.Is(err, service.ErrParentNotFound) {
			response.ErrNotFound(c, "通知不存在")
			return
		}
		response.ErrInternal(c, "获取通知失败")
		return
	}
	response.OK(c, data)
}
func (h *Handler) ParentConfirmNotice(c *gin.Context) {
	pc, ok := h.parentCtx(c)
	if !ok {
		return
	}
	id, ok2 := ppID(c)
	if !ok2 {
		return
	}
	data, err := h.parentPortalSvc.ConfirmNotice(c.Request.Context(), pc, id)
	if err != nil {
		writeParentConfirmNoticeError(c, err)
		return
	}
	response.OK(c, data)
}

// writeParentConfirmNoticeError 确认通知的唯一错误出口。
// 草稿/定时/已撤回不可确认属于状态不合法，必须 400——落到 default 的 500 会让客户端
// 把「点早了」当成服务端故障重试。
func writeParentConfirmNoticeError(c *gin.Context, err error) {
	if errors.Is(err, service.ErrParentNotFound) {
		response.ErrNotFound(c, "通知不存在")
		return
	}
	if errors.Is(err, service.ErrParentInvalidParams) {
		response.ErrBadRequest(c, 40013, "该通知当前不可确认")
		return
	}
	response.ErrInternal(c, "确认通知失败")
}

// ========== Leaves ==========

func (h *Handler) ParentListLeaves(c *gin.Context) {
	pc, ok := h.parentCtx(c)
	if !ok {
		return
	}
	page, ps := ppPage(c)
	result, err := h.parentPortalSvc.ListLeaves(c.Request.Context(), pc, c.Query("status"), page, ps)
	if err != nil {
		response.ErrInternal(c, "获取请假列表失败")
		return
	}
	response.OK(c, result)
}
func (h *Handler) ParentGetLeave(c *gin.Context) {
	pc, ok := h.parentCtx(c)
	if !ok {
		return
	}
	id, ok2 := ppID(c)
	if !ok2 {
		return
	}
	data, err := h.parentPortalSvc.GetLeave(c.Request.Context(), pc, id)
	if err != nil {
		if errors.Is(err, service.ErrParentNotFound) {
			response.ErrNotFound(c, "请假记录不存在")
			return
		}
		response.ErrInternal(c, "获取请假详情失败")
		return
	}
	response.OK(c, data)
}
func (h *Handler) ParentCreateLeave(c *gin.Context) {
	pc, ok := h.parentCtx(c)
	if !ok {
		return
	}
	var req service.ParentLeaveInput
	if err := c.ShouldBindJSON(&req); err != nil {
		response.ErrValidation(c, "参数无效")
		return
	}
	data, err := h.parentPortalSvc.CreateLeave(c.Request.Context(), pc, req)
	if err != nil {
		if errors.Is(err, service.ErrParentInvalidParams) {
			response.ErrValidation(c, "参数无效")
			return
		}
		if errors.Is(err, service.ErrParentForbidden) {
			response.ErrForbidden(c, "无权为该学生请假")
			return
		}
		response.ErrInternal(c, "创建请假失败")
		return
	}
	response.Created(c, data)
}
func (h *Handler) ParentUpdateLeave(c *gin.Context) {
	pc, ok := h.parentCtx(c)
	if !ok {
		return
	}
	id, ok2 := ppID(c)
	if !ok2 {
		return
	}
	var req service.ParentLeaveInput
	if err := c.ShouldBindJSON(&req); err != nil {
		response.ErrValidation(c, "参数无效")
		return
	}
	if err := h.parentPortalSvc.UpdateLeave(c.Request.Context(), pc, id, req); err != nil {
		if errors.Is(err, service.ErrParentNotFound) {
			response.ErrNotFound(c, "请假记录不存在")
			return
		}
		if errors.Is(err, service.ErrParentInvalidParams) {
			response.ErrValidation(c, "仅可编辑待审批的请假")
			return
		}
		response.ErrInternal(c, "更新请假失败")
		return
	}
	response.OK(c, gin.H{"id": id})
}
func (h *Handler) ParentCancelLeave(c *gin.Context) {
	pc, ok := h.parentCtx(c)
	if !ok {
		return
	}
	id, ok2 := ppID(c)
	if !ok2 {
		return
	}
	if err := h.parentPortalSvc.CancelLeave(c.Request.Context(), pc, id); err != nil {
		if errors.Is(err, service.ErrParentNotFound) {
			response.ErrNotFound(c, "请假记录不存在")
			return
		}
		if errors.Is(err, service.ErrParentLeaveNotCancelable) {
			response.ErrBadRequest(c, 40048, "仅待审批的请假可以撤销")
			return
		}
		response.ErrInternal(c, "取消请假失败")
		return
	}
	response.OK(c, gin.H{"id": id, "status": 3, "status_label": "已取消"})
}

// ========== Growth ==========

func (h *Handler) ParentGrowthFeed(c *gin.Context) {
	sidPtr, ok := parentStudentID(c, nil)
	if !ok {
		return
	}
	pc, ok := h.resolveParentCtx(c, sidPtr)
	if !ok {
		return
	}
	page, ps := ppPage(c)
	year, _ := strconv.Atoi(c.DefaultQuery("year", "0"))
	month, _ := strconv.Atoi(c.DefaultQuery("month", "0"))
	result, err := h.parentPortalSvc.ListGrowthFeed(c.Request.Context(), pc, sidPtr, year, month, page, ps)
	if err != nil {
		response.ErrInternal(c, "加载成长记录失败")
		return
	}
	list, _ := result["list"]
	total, _ := result["total"].(int64)
	response.OKList(c, list, total, page, ps)
}
func (h *Handler) ParentGrowthDetail(c *gin.Context) {
	pc, ok := h.parentCtx(c)
	if !ok {
		return
	}
	id, ok2 := ppID(c)
	if !ok2 {
		return
	}
	data, err := h.parentPortalSvc.GrowthFeedDetail(c.Request.Context(), pc, id)
	if err != nil {
		if errors.Is(err, service.ErrParentNotFound) {
			response.ErrNotFound(c, "成长记录不存在")
			return
		}
		if errors.Is(err, service.ErrParentForbidden) {
			response.ErrForbidden(c, "无权查看")
			return
		}
		response.ErrInternal(c, "获取成长详情失败")
		return
	}
	response.OK(c, data)
}
func (h *Handler) ParentGrowthLike(c *gin.Context) {
	pc, ok := h.parentCtx(c)
	if !ok {
		return
	}
	id, ok2 := ppID(c)
	if !ok2 {
		return
	}
	data, err := h.parentPortalSvc.LikeGrowth(c.Request.Context(), pc, id)
	if err != nil {
		if errors.Is(err, service.ErrParentNotFound) || errors.Is(err, service.ErrParentForbidden) {
			response.ErrNotFound(c, "成长记录不存在")
			return
		}
		response.ErrInternal(c, "点赞失败")
		return
	}
	response.OK(c, data)
}
func (h *Handler) ParentGrowthUnlike(c *gin.Context) {
	pc, ok := h.parentCtx(c)
	if !ok {
		return
	}
	id, ok2 := ppID(c)
	if !ok2 {
		return
	}
	data, err := h.parentPortalSvc.UnlikeGrowth(c.Request.Context(), pc, id)
	if err != nil {
		if errors.Is(err, service.ErrParentNotFound) || errors.Is(err, service.ErrParentForbidden) {
			response.ErrNotFound(c, "成长记录不存在")
			return
		}
		response.ErrInternal(c, "取消点赞失败")
		return
	}
	response.OK(c, data)
}
func (h *Handler) ParentGrowthComments(c *gin.Context) {
	pc, ok := h.parentCtx(c)
	if !ok {
		return
	}
	id, ok2 := ppID(c)
	if !ok2 {
		return
	}
	page, ps := ppPage(c)
	data, err := h.parentPortalSvc.ListGrowthComments(c.Request.Context(), pc, id, page, ps)
	if err != nil {
		if errors.Is(err, service.ErrParentNotFound) || errors.Is(err, service.ErrParentForbidden) {
			response.ErrNotFound(c, "成长记录不存在")
			return
		}
		response.ErrInternal(c, "获取评论失败")
		return
	}
	response.OK(c, data)
}
func (h *Handler) ParentCreateGrowthComment(c *gin.Context) {
	pc, ok := h.parentCtx(c)
	if !ok {
		return
	}
	id, ok2 := ppID(c)
	if !ok2 {
		return
	}
	var req struct {
		Content  string  `json:"content" binding:"required"`
		ParentID *uint64 `json:"parent_id"`
	}
	if err := c.ShouldBindJSON(&req); err != nil {
		response.ErrValidation(c, "评论内容不能为空")
		return
	}
	data, err := h.parentPortalSvc.CreateGrowthComment(c.Request.Context(), pc, id, req.Content, req.ParentID)
	if err != nil {
		if errors.Is(err, service.ErrParentInvalidParams) {
			response.ErrValidation(c, "评论内容不能为空")
			return
		}
		if errors.Is(err, service.ErrParentNotFound) || errors.Is(err, service.ErrParentForbidden) {
			response.ErrNotFound(c, "成长记录不存在")
			return
		}
		response.ErrInternal(c, "发表评论失败")
		return
	}
	response.Created(c, data)
}
func (h *Handler) ParentGrowthAlbum(c *gin.Context) {
	year, month, ok := parentAlbumMonthQuery(c)
	if !ok {
		return
	}
	pc, ok := h.parentMediaCtx(c)
	if !ok {
		return
	}
	data, err := h.parentPortalSvc.ListGrowthMedia(c.Request.Context(), pc, year, month)
	if err != nil {
		if errors.Is(err, service.ErrParentInvalidParams) {
			response.ErrValidation(c, "year 与 month 必须同时传入且有效")
			return
		}
		log.L(c.Request.Context()).Error("parent growth album list failed",
			"user_id", middleware.GetUserID(c), "kindergarten_id", middleware.GetKindergartenID(c),
			"student_id", pc.CurrentStudent.ID, "error", err)
		response.ErrInternal(c, "获取相册失败")
		return
	}
	response.OK(c, data)
}

func parentAlbumMonthQuery(c *gin.Context) (int, int, bool) {
	yearRaw, hasYear := c.GetQuery("year")
	monthRaw, hasMonth := c.GetQuery("month")
	if !hasYear && !hasMonth {
		return 0, 0, true
	}
	year, yearErr := strconv.Atoi(yearRaw)
	month, monthErr := strconv.Atoi(monthRaw)
	if !hasYear || !hasMonth || yearErr != nil || monthErr != nil || year <= 0 || month < 1 || month > 12 {
		response.ErrValidation(c, "year 与 month 必须同时传入且有效")
		return 0, 0, false
	}
	return year, month, true
}
func (h *Handler) ParentGrowthReport(c *gin.Context) {
	pc, ok := h.parentCtx(c)
	if !ok {
		return
	}
	sidStr := c.Query("student_id")
	var sid uint64
	if sidStr != "" {
		sid, _ = strconv.ParseUint(sidStr, 10, 64)
	}
	data, err := h.parentPortalSvc.GetGrowthReport(c.Request.Context(), pc, sid, c.Query("type"), c.Query("date"))
	if err != nil {
		// 越权请求与参数缺失都是客户端可纠正的错误，不能打成「服务器错误」
		if errors.Is(err, service.ErrParentForbidden) {
			response.ErrNotFound(c, "成长报告不存在")
			return
		}
		if errors.Is(err, service.ErrParentReportPeriod) {
			response.ErrBadRequest(c, 40047, "报告周期参数不正确")
			return
		}
		if errors.Is(err, service.ErrParentInvalidParams) {
			response.ErrBadRequest(c, 40046, "请指定学生")
			return
		}
		response.ErrInternal(c, "获取成长报告失败")
		return
	}
	response.OK(c, data)
}

// ========== Pickup ==========

func (h *Handler) ParentPickupQRCode(c *gin.Context) {
	pc, ok := h.parentPickupCtx(c)
	if !ok {
		return
	}
	data, err := h.parentPortalSvc.GetQRCode(c.Request.Context(), pc)
	if err != nil {
		if errors.Is(err, service.ErrParentPickupCodeClosed) {
			response.ErrConflict(c, "今日接送码已停止签发，请明天再试")
			return
		}
		// 四态（未指定/授权失效/已核验）都是 200，4xx 只留给越权与参数错误（已在上方 ctx 处理）。
		response.ErrInternal(c, "获取接送二维码失败")
		return
	}
	response.OK(c, data)
}

func (h *Handler) ParentPickupToday(c *gin.Context) {
	pc, ok := h.parentPickupCtx(c)
	if !ok {
		return
	}
	data, err := h.parentPortalSvc.TodayPickupStatus(c.Request.Context(), pc)
	if err != nil {
		response.ErrInternal(c, "获取今日接送状态失败")
		return
	}
	response.OK(c, data)
}

func (h *Handler) ParentPickupRecords(c *gin.Context) {
	pc, ok := h.parentPickupCtx(c)
	if !ok {
		return
	}
	page, ps := ppPage(c)
	data, err := h.parentPortalSvc.ListPickupRecords(c.Request.Context(), pc, page, ps)
	if err != nil {
		response.ErrInternal(c, "获取接送记录失败")
		return
	}
	response.OK(c, data)
}
func (h *Handler) ParentAuthorizedPersons(c *gin.Context) {
	pc, ok := h.parentPickupCtx(c)
	if !ok {
		return
	}
	page, ps := ppPage(c)
	// valid=1：只返回有效授权人（status=1 && review_status=1 && allow_pickup=true && 未过期）
	validOnly := c.Query("valid") == "1"
	data, err := h.parentPortalSvc.ListAuthorizedPersons(c.Request.Context(), pc, validOnly, page, ps)
	if err != nil {
		response.ErrInternal(c, "获取授权接送人失败")
		return
	}
	response.OK(c, data)
}
func (h *Handler) ParentCreateAuthorizedPerson(c *gin.Context) {
	pc, ok := h.parentPickupCtx(c)
	if !ok {
		return
	}
	var req service.CreateAuthorizedPersonInput
	if err := c.ShouldBindJSON(&req); err != nil {
		response.ErrValidation(c, err.Error())
		return
	}
	data, err := h.parentPortalSvc.CreateAuthorizedPerson(c.Request.Context(), pc, req)
	if err != nil {
		if errors.Is(err, service.ErrParentInvalidParams) {
			response.ErrValidation(c, "参数无效")
			return
		}
		if errors.Is(err, service.ErrParentForbidden) {
			response.ErrForbidden(c, "无权为该学生添加授权")
			return
		}
		response.ErrInternal(c, "添加授权接送人失败")
		return
	}
	response.Created(c, data)
}
func (h *Handler) ParentUpdateAuthorizedPerson(c *gin.Context) {
	pc, ok := h.parentPickupCtx(c)
	if !ok {
		return
	}
	id, ok2 := ppID(c)
	if !ok2 {
		return
	}
	var req service.UpdateAuthorizedPersonInput
	if err := c.ShouldBindJSON(&req); err != nil {
		response.ErrValidation(c, err.Error())
		return
	}
	data, err := h.parentPortalSvc.UpdateAuthorizedPerson(c.Request.Context(), pc, id, req)
	if err != nil {
		if errors.Is(err, service.ErrParentNotFound) {
			response.ErrNotFound(c, "授权记录不存在")
			return
		}
		// 非法 relation 与创建接口同口径：422，不是服务端错误。
		if errors.Is(err, service.ErrParentInvalidParams) {
			response.ErrValidation(c, "参数无效")
			return
		}
		response.ErrInternal(c, "编辑授权接送人失败")
		return
	}
	response.OK(c, data)
}
func (h *Handler) ParentDeleteAuthorizedPerson(c *gin.Context) {
	// 删除授权人强制显式 student_id，避免多孩家长误删其他孩子的授权人。
	if c.Query("student_id") == "" {
		response.ErrValidation(c, "缺少 student_id")
		return
	}
	pc, ok := h.parentPickupCtx(c)
	if !ok {
		return
	}
	id, ok2 := ppID(c)
	if !ok2 {
		return
	}
	if err := h.parentPortalSvc.DeleteAuthorizedPerson(c.Request.Context(), pc, id); err != nil {
		if errors.Is(err, service.ErrParentNotFound) {
			response.ErrNotFound(c, "授权记录不存在")
			return
		}
		response.ErrInternal(c, "删除授权接送人失败")
		return
	}
	response.OK(c, gin.H{})
}

// ========== Tasks ==========

func (h *Handler) ParentListTasks(c *gin.Context) {
	pc, ok := h.parentTaskCtx(c)
	if !ok {
		return
	}
	page, ps := ppPage(c)
	result, err := h.parentPortalSvc.ListTasksFiltered(c.Request.Context(), pc, service.ParentTaskListFilter{
		Scope:      c.Query("scope"),
		RecordOnly: strings.EqualFold(strings.TrimSpace(c.Query("record_only")), "true"),
	}, page, ps)
	if err != nil {
		response.ErrInternal(c, "获取任务列表失败")
		return
	}
	response.OK(c, result)
}
func (h *Handler) ParentGetTask(c *gin.Context) {
	pc, ok := h.parentTaskCtx(c)
	if !ok {
		return
	}
	id, ok2 := ppID(c)
	if !ok2 {
		return
	}
	data, err := h.parentPortalSvc.GetTask(c.Request.Context(), pc, id)
	if err != nil {
		if errors.Is(err, service.ErrParentNotFound) {
			response.ErrNotFound(c, "任务不存在")
			return
		}
		response.ErrInternal(c, "获取任务失败")
		return
	}
	response.OK(c, data)
}

// ParentMarkTaskRead 清除当前孩子在该任务下的补充回应未读标记（5.5）。
func (h *Handler) ParentMarkTaskRead(c *gin.Context) {
	pc, ok := h.parentTaskCtx(c)
	if !ok {
		return
	}
	id, ok2 := ppID(c)
	if !ok2 {
		return
	}
	data, err := h.parentPortalSvc.MarkTaskRead(c.Request.Context(), pc, id)
	if err != nil {
		switch {
		case errors.Is(err, service.ErrParentNotFound):
			response.ErrNotFound(c, "任务不存在")
		case errors.Is(err, service.ErrParentInvalidParams):
			response.ErrValidation(c, "参数不合法")
		default:
			// 不能静默：读标记写入失败（DB/锁）必须留痕，否则红点清不掉也无从排查。
			log.L(c.Request.Context()).Error("parent mark task read failed", "task", id, "err", err)
			response.ErrInternal(c, "更新读标记失败")
		}
		return
	}
	response.OK(c, data)
}

func (h *Handler) ParentCheckinTask(c *gin.Context) {
	pc, ok := h.parentTaskCtx(c)
	if !ok {
		return
	}
	id, ok2 := ppID(c)
	if !ok2 {
		return
	}
	var req struct {
		Content     string `json:"content"`
		MediaFileID uint64 `json:"media_file_id"`
	}
	_ = c.ShouldBindJSON(&req)
	data, err := h.parentPortalSvc.CheckinTask(c.Request.Context(), pc, id, req.Content, req.MediaFileID)
	if err != nil {
		if errors.Is(err, service.ErrParentNotFound) {
			response.ErrNotFound(c, "任务不存在")
			return
		}
		if errors.Is(err, service.ErrParentInvalidParams) {
			response.ErrValidation(c, "当前周期已提交或参数不合法")
			return
		}
		response.ErrInternal(c, "打卡失败")
		return
	}
	response.Created(c, data)
}

type parentTaskCheckinWriteReq struct {
	Content     string  `json:"content"`
	MediaFileID *uint64 `json:"media_file_id"`
	Version     uint64  `json:"version" binding:"required"`
}

// parentTaskCheckinErr 是 C5 家长提交写接口的唯一错误出口，避免新增状态冲突
// 落进 500 或把跨孩子/不可见误报成同一种错误。
func parentTaskCheckinErr(c *gin.Context, err error, fallback string) {
	switch {
	case errors.Is(err, service.ErrParentNotFound):
		response.ErrNotFound(c, "提交或任务不存在")
	case errors.Is(err, service.ErrParentForbidden):
		response.ErrForbidden(c, "只能操作自己孩子的提交")
	case errors.Is(err, service.ErrParentInvalidParams):
		response.ErrValidation(c, "请求参数或提交内容不合法")
	case errors.Is(err, service.ErrTaskCheckinVersionConflict):
		response.ErrConflict(c, "提交版本已变化，请刷新后重试")
	case errors.Is(err, service.ErrTaskCheckinStateConflict):
		response.ErrConflict(c, "当前任务或提交状态不允许此操作")
	case errors.Is(err, service.ErrTaskCheckinPeriodConflict):
		response.ErrConflict(c, "已跨过当前周期，请使用普通提交")
	case errors.Is(err, service.ErrTaskCheckinNotRecord):
		response.ErrConflict(c, "仅记录型任务支持修改、撤回或重交")
	case errors.Is(err, service.ErrTaskBusy):
		response.ErrUnavailable(c, "操作冲突，请稍后重试")
	default:
		log.L(c.Request.Context()).Error("parent task checkin write failed", "err", err)
		response.ErrInternal(c, fallback)
	}
}

func (h *Handler) ParentUpdateTaskCheckin(c *gin.Context) {
	pc, ok := h.parentTaskCtx(c)
	if !ok {
		return
	}
	checkinID, ok := ppCheckinID(c)
	if !ok {
		return
	}
	var req parentTaskCheckinWriteReq
	if err := c.ShouldBindJSON(&req); err != nil {
		response.ErrValidation(c, "请求参数不合法")
		return
	}
	data, err := h.parentPortalSvc.UpdateTaskCheckin(c.Request.Context(), pc, checkinID, service.TaskCheckinWriteInput{
		Content: req.Content, MediaFileID: req.MediaFileID, Version: req.Version,
	})
	if err != nil {
		parentTaskCheckinErr(c, err, "修改提交失败")
		return
	}
	response.OK(c, data)
}

func (h *Handler) ParentWithdrawTaskCheckin(c *gin.Context) {
	pc, ok := h.parentTaskCtx(c)
	if !ok {
		return
	}
	checkinID, ok := ppCheckinID(c)
	if !ok {
		return
	}
	version, err := strconv.ParseUint(c.Query("version"), 10, 64)
	if err != nil || version == 0 {
		response.ErrValidation(c, "缺少或无效的 version")
		return
	}
	data, err := h.parentPortalSvc.WithdrawTaskCheckin(c.Request.Context(), pc, checkinID, version)
	if err != nil {
		parentTaskCheckinErr(c, err, "撤回提交失败")
		return
	}
	response.OK(c, data)
}

func (h *Handler) ParentResubmitTaskCheckin(c *gin.Context) {
	pc, ok := h.parentTaskCtx(c)
	if !ok {
		return
	}
	checkinID, ok := ppCheckinID(c)
	if !ok {
		return
	}
	var req parentTaskCheckinWriteReq
	if err := c.ShouldBindJSON(&req); err != nil {
		response.ErrValidation(c, "请求参数不合法")
		return
	}
	data, err := h.parentPortalSvc.ResubmitTaskCheckin(c.Request.Context(), pc, checkinID, service.TaskCheckinWriteInput{
		Content: req.Content, MediaFileID: req.MediaFileID, Version: req.Version,
	})
	if err != nil {
		parentTaskCheckinErr(c, err, "重新提交失败")
		return
	}
	response.OK(c, data)
}

func parentTaskCheckinHistoryErr(c *gin.Context, err error) {
	switch {
	case errors.Is(err, service.ErrParentNotFound):
		response.ErrNotFound(c, "提交或任务不存在")
	case errors.Is(err, service.ErrParentForbidden):
		response.ErrForbidden(c, "只能查看自己孩子的提交历史")
	case errors.Is(err, service.ErrParentInvalidParams):
		response.ErrValidation(c, "请求参数不合法")
	default:
		log.L(c.Request.Context()).Error("parent task checkin history read failed", "err", err)
		response.ErrInternal(c, "获取提交历史失败")
	}
}

func (h *Handler) ParentCheckinRevisionHistory(c *gin.Context) {
	pc, ok := h.parentTaskCtx(c)
	if !ok {
		return
	}
	checkinID, ok := ppCheckinID(c)
	if !ok {
		return
	}
	page, pageSize := ppPage(c)
	data, err := h.parentPortalSvc.ListCheckinRevisionHistory(c.Request.Context(), pc, checkinID, pagination.Query{
		Page: page, PageSize: pageSize,
	})
	if err != nil {
		parentTaskCheckinHistoryErr(c, err)
		return
	}
	response.OK(c, data)
}

func (h *Handler) ParentCheckinHistory(c *gin.Context) {
	pc, ok := h.parentTaskCtx(c)
	if !ok {
		return
	}
	id, ok2 := ppID(c)
	if !ok2 {
		return
	}
	page, ps := ppPage(c)
	data, err := h.parentPortalSvc.CheckinHistory(c.Request.Context(), pc, id, page, ps)
	if err != nil {
		if errors.Is(err, service.ErrParentNotFound) {
			response.ErrNotFound(c, "任务不存在")
			return
		}
		response.ErrInternal(c, "获取打卡历史失败")
		return
	}
	response.OK(c, data)
}

func (h *Handler) ParentReactResponse(c *gin.Context) {
	pc, ok := h.parentTaskCtx(c)
	if !ok {
		return
	}
	responseID, err := strconv.ParseUint(c.Param("response_id"), 10, 64)
	if err != nil || responseID == 0 {
		response.ErrValidation(c, "无效的回应 ID")
		return
	}
	var req struct {
		Reaction string `json:"reaction"`
	}
	if err := c.ShouldBindJSON(&req); err != nil {
		response.ErrValidation(c, err.Error())
		return
	}
	data, svcErr := h.parentPortalSvc.ReactToResponse(c.Request.Context(), pc, responseID, req.Reaction)
	if svcErr != nil {
		switch {
		case errors.Is(svcErr, service.ErrParentNotFound):
			response.ErrNotFound(c, "回应不存在")
		case errors.Is(svcErr, service.ErrParentForbidden):
			response.ErrForbidden(c, "只能对自己的孩子的回应反馈")
		case errors.Is(svcErr, service.ErrParentInvalidParams):
			response.ErrValidation(c, "无效的反馈取值")
		case errors.Is(svcErr, service.ErrTaskBusy):
			response.ErrUnavailable(c, "操作冲突，请稍后重试")
		default:
			response.ErrInternal(c, "反馈失败")
		}
		return
	}
	response.OK(c, data)
}

// ========== 公开墙 ==========

// parentPublicErr 公开相关端点的错误映射：422 参数/状态、403 跨家庭、404 不存在、503 锁冲突。
func parentPublicErr(c *gin.Context, err error, fallback string) {
	switch {
	case errors.Is(err, service.ErrParentNotFound):
		response.ErrNotFound(c, "提交或任务不存在")
	case errors.Is(err, service.ErrParentForbidden):
		response.ErrForbidden(c, "只能申请自己孩子的提交")
	case errors.Is(err, service.ErrParentInvalidParams):
		response.ErrValidation(c, "请求参数无效")
	case errors.Is(err, service.ErrTaskPublicNotAllowed):
		response.ErrValidation(c, "该任务不支持公开：请确认任务已开启公开、不是个体任务、仍在进行中，且仍属于孩子当前班级")
	case errors.Is(err, service.ErrTaskPublicEmptyContent):
		response.ErrValidation(c, "这条记录没有文字、照片或语音，不能申请公开；请先补充内容")
	case errors.Is(err, service.ErrTaskBusy):
		response.ErrUnavailable(c, "操作冲突，请稍后重试")
	default:
		response.ErrInternal(c, fallback)
	}
}

func (h *Handler) ParentRequestTaskPublic(c *gin.Context) {
	pc, ok := h.parentTaskCtx(c)
	if !ok {
		return
	}
	checkinID, ok := ppCheckinID(c)
	if !ok {
		return
	}
	data, err := h.parentPortalSvc.RequestPublicCheckin(c.Request.Context(), pc, checkinID)
	if err != nil {
		parentPublicErr(c, err, "申请公开失败")
		return
	}
	response.OK(c, data)
}

func (h *Handler) ParentCancelTaskPublic(c *gin.Context) {
	pc, ok := h.parentTaskCtx(c)
	if !ok {
		return
	}
	checkinID, ok := ppCheckinID(c)
	if !ok {
		return
	}
	data, err := h.parentPortalSvc.CancelPublicCheckin(c.Request.Context(), pc, checkinID)
	if err != nil {
		parentPublicErr(c, err, "取消公开失败")
		return
	}
	response.OK(c, data)
}

func (h *Handler) ParentTaskPublicWall(c *gin.Context) {
	pc, ok := h.parentTaskCtx(c)
	if !ok {
		return
	}
	page, ps := ppPage(c)
	data, err := h.parentPortalSvc.PublicWall(c.Request.Context(), pc, page, ps)
	if err != nil {
		response.ErrInternal(c, "获取班级墙失败")
		return
	}
	response.OK(c, data)
}

func ppCheckinID(c *gin.Context) (uint64, bool) {
	id, err := strconv.ParseUint(c.Param("checkin_id"), 10, 64)
	if err != nil || id == 0 {
		response.ErrValidation(c, "无效的提交 ID")
		return 0, false
	}
	return id, true
}

// ========== Points ==========

func (h *Handler) ParentPointsOverview(c *gin.Context) {
	pc, ok := h.parentCtx(c)
	if !ok {
		return
	}
	data, err := h.parentPortalSvc.PointsOverview(c.Request.Context(), pc)
	if err != nil {
		response.ErrInternal(c, "获取积分概览失败")
		return
	}
	response.OK(c, data)
}
func (h *Handler) ParentPointsHistory(c *gin.Context) {
	pc, ok := h.parentCtx(c)
	if !ok {
		return
	}
	page, ps := ppPage(c)
	result, err := h.parentPortalSvc.PointsHistory(c.Request.Context(), pc, c.Query("type"), page, ps)
	if err != nil {
		response.ErrInternal(c, "获取积分历史失败")
		return
	}
	response.OK(c, result)
}
func (h *Handler) ParentLeaderboard(c *gin.Context) {
	pc, ok := h.parentCtx(c)
	if !ok {
		return
	}
	data, err := h.parentPortalSvc.Leaderboard(c.Request.Context(), pc)
	if err != nil {
		response.ErrInternal(c, "获取排行榜失败")
		return
	}
	response.OK(c, data)
}
func (h *Handler) ParentAchievements(c *gin.Context) {
	pc, ok := h.parentCtx(c)
	if !ok {
		return
	}
	data, err := h.parentPortalSvc.ListAchievements(c.Request.Context(), pc)
	if err != nil {
		response.ErrInternal(c, "获取成就列表失败")
		return
	}
	response.OK(c, data)
}

// ========== Class ==========

func (h *Handler) ParentClassInfo(c *gin.Context) {
	pc, ok := h.parentClassCtx(c)
	if !ok {
		return
	}
	if pc.Class == nil {
		response.ErrInternal(c, "未找到班级")
		return
	}
	data, err := h.parentPortalSvc.ClassInfo(c.Request.Context(), pc)
	if writeDirectoryError(c, err) {
		return
	}
	if err != nil {
		response.ErrInternal(c, "获取班级信息失败")
		return
	}
	response.OK(c, data)
}
func (h *Handler) ParentClassCalendar(c *gin.Context) {
	pc, ok := h.parentClassCtx(c)
	if !ok {
		return
	}
	start := c.Query("start")
	end := c.Query("end")
	data, err := h.parentPortalSvc.ListClassCalendar(c.Request.Context(), pc, start, end)
	if err != nil {
		response.ErrInternal(c, "获取班级日历失败")
		return
	}
	response.OK(c, data)
}

// ========== Class Albums ==========

// ParentListClassAlbums 家长端班级相册列表。
// 只返回当前孩子当前班级或明确关联当前孩子的历史班级相册；visible_photo_count/cover_urls
// 已按 scope 算好。G1 起班内共享常开，旧园所开关不再限制 scope=all。
func (h *Handler) ParentListClassAlbums(c *gin.Context) {
	pc, ok := h.parentMediaCtx(c)
	if !ok {
		return
	}
	scope, ok := service.ParseParentAlbumScope(c.Query("scope"))
	if !ok {
		response.ErrValidation(c, "scope 仅支持 mine 或 all")
		return
	}
	page, ps := ppPage(c)
	result, err := h.parentPortalSvc.ListClassAlbums(c.Request.Context(), pc, page, ps, scope)
	if err != nil {
		switch {
		case errors.Is(err, service.ErrParentForbidden):
			response.ErrForbidden(c, "无权查看班级相册")
		case errors.Is(err, service.ErrParentInvalidParams):
			response.ErrValidation(c, "scope 仅支持 mine 或 all")
		default:
			log.L(c.Request.Context()).Error("parent class album list failed",
				"user_id", middleware.GetUserID(c), "kindergarten_id", middleware.GetKindergartenID(c),
				"student_id", pc.CurrentStudent.ID, "error", err)
			response.ErrInternal(c, "获取班级相册失败")
		}
		return
	}
	response.OK(c, result)
}

// ParentGetClassAlbum 家长端班级相册详情：只返回可见照片。
// 草稿/下架/软删、跨园与未关联其它班级统一 404；严格 resolver 的生命周期拒绝为 403。
func (h *Handler) ParentGetClassAlbum(c *gin.Context) {
	pc, ok := h.parentMediaCtx(c)
	if !ok {
		return
	}
	id, ok2 := ppID(c)
	if !ok2 {
		return
	}
	scope, ok3 := service.ParseParentAlbumScope(c.Query("scope"))
	if !ok3 {
		response.ErrValidation(c, "scope 仅支持 mine 或 all")
		return
	}
	data, err := h.parentPortalSvc.GetClassAlbum(c.Request.Context(), pc, id, scope)
	if err != nil {
		writeParentClassAlbumError(c, err)
		return
	}
	response.OK(c, data)
}

// writeParentClassAlbumError 家长相册详情的唯一错误出口。
// 不存在、草稿/下架/软删、跨园、未关联其它班级统一 404——不泄露相册存在性；
// 「未绑定孩子」与严格 resolver 的生命周期拒绝都是 403。落到 default 的 500
// 会被端上当成服务端故障。
func writeParentClassAlbumError(c *gin.Context, err error) {
	switch {
	case errors.Is(err, service.ErrParentNotFound):
		response.ErrNotFound(c, "相册不存在")
	case errors.Is(err, service.ErrParentForbidden):
		response.ErrForbidden(c, "无权查看该相册")
	case errors.Is(err, service.ErrParentInvalidParams):
		response.ErrValidation(c, "scope 仅支持 mine 或 all")
	default:
		log.L(c).Error("parent class album detail failed",
			"user_id", middleware.GetUserID(c), "kindergarten_id", middleware.GetKindergartenID(c), "error", err)
		response.ErrInternal(c, "获取相册详情失败")
	}
}

// ========== Morning Health ==========

func (h *Handler) ParentHealthRecords(c *gin.Context) {
	pc, ok := h.parentCtx(c)
	if !ok {
		return
	}
	sid, err := strconv.ParseUint(c.Query("student_id"), 10, 64)
	if err != nil || sid == 0 {
		response.ErrValidation(c, "请选择孩子")
		return
	}
	data, err := h.parentPortalSvc.ListHealthRecords(c.Request.Context(), pc, sid)
	if err != nil {
		if errors.Is(err, service.ErrParentForbidden) {
			response.ErrForbidden(c, "无权查看该孩子的晨检记录")
			return
		}
		if errors.Is(err, service.ErrParentInvalidParams) {
			response.ErrValidation(c, "请选择孩子")
			return
		}
		response.ErrInternal(c, "获取晨检记录失败")
		return
	}
	// 列表接口统一包在 list 里（与 students / queue 等一致），
	// 契约见 backend/api/api-parent/12-health.md。
	response.OK(c, gin.H{"list": data})
}

// ========== Student ==========

func (h *Handler) ParentStudentProfile(c *gin.Context) {
	pc, ok := h.parentStudentProfileCtx(c, nil)
	if !ok {
		return
	}
	data, err := h.parentPortalSvc.GetStudentProfile(c.Request.Context(), pc)
	if err != nil {
		log.L(c.Request.Context()).Error("parent student profile read failed",
			"user_id", middleware.GetUserID(c), "kindergarten_id", middleware.GetKindergartenID(c), "error", err)
		response.ErrInternal(c, "获取学生资料失败")
		return
	}
	response.OK(c, data)
}

type parentStudentProfileUpdateReq struct {
	StudentID  json.RawMessage `json:"student_id"`
	Avatar     json.RawMessage `json:"avatar"`
	HealthNote json.RawMessage `json:"health_note"`
	Address    json.RawMessage `json:"address"`
}

func optionalStudentProfileUint64(raw json.RawMessage) (*uint64, error) {
	if len(raw) == 0 {
		return nil, nil
	}
	if strings.TrimSpace(string(raw)) == "null" {
		return nil, errors.New("null student_id")
	}
	var id uint64
	if err := json.Unmarshal(raw, &id); err != nil || id == 0 {
		return nil, errors.New("invalid student_id")
	}
	return &id, nil
}

func optionalStudentProfileString(raw json.RawMessage) (*string, error) {
	if len(raw) == 0 {
		return nil, nil
	}
	if strings.TrimSpace(string(raw)) == "null" {
		return nil, errors.New("null string field")
	}
	var value string
	if err := json.Unmarshal(raw, &value); err != nil {
		return nil, err
	}
	return &value, nil
}

func (h *Handler) ParentUpdateStudentProfile(c *gin.Context) {
	var req parentStudentProfileUpdateReq
	if err := c.ShouldBindJSON(&req); err != nil {
		response.ErrValidation(c, "参数无效")
		return
	}
	studentID, err := optionalStudentProfileUint64(req.StudentID)
	if err != nil {
		response.ErrValidation(c, "无效的 student_id")
		return
	}
	avatar, err := optionalStudentProfileString(req.Avatar)
	if err != nil {
		response.ErrValidation(c, "avatar 必须为字符串")
		return
	}
	healthNote, err := optionalStudentProfileString(req.HealthNote)
	if err != nil {
		response.ErrValidation(c, "health_note 必须为字符串")
		return
	}
	address, err := optionalStudentProfileString(req.Address)
	if err != nil {
		response.ErrValidation(c, "address 必须为字符串")
		return
	}
	pc, ok := h.parentStudentProfileCtx(c, studentID)
	if !ok {
		return
	}
	updates := make(map[string]any)
	if avatar != nil {
		updates["avatar"] = *avatar
	}
	if healthNote != nil {
		updates["health_note"] = *healthNote
	}
	if address != nil {
		updates["address"] = *address
	}
	data, err := h.parentPortalSvc.UpdateStudentProfile(c.Request.Context(), pc, updates)
	if err != nil {
		switch {
		case errors.Is(err, service.ErrParentInvalidParams):
			response.ErrValidation(c, "档案字段无效")
		case errors.Is(err, service.ErrParentForbidden), errors.Is(err, service.ErrParentContext):
			response.ErrForbidden(c, "无权更新该孩子的档案")
		default:
			log.L(c.Request.Context()).Error("parent student profile update failed",
				"user_id", middleware.GetUserID(c), "kindergarten_id", middleware.GetKindergartenID(c), "error", err)
			response.ErrInternal(c, "更新学生资料失败")
		}
		return
	}
	response.OK(c, data)
}
func (h *Handler) ParentListStudents(c *gin.Context) {
	sid, ok := parentStudentID(c, nil)
	if !ok {
		return
	}
	pc, err := h.parentPortalSvc.ResolveContextAllowEmpty(
		c.Request.Context(), middleware.GetUserID(c), middleware.GetKindergartenID(c), sid,
	)
	if err != nil {
		if errors.Is(err, service.ErrParentContext) || errors.Is(err, service.ErrParentForbidden) {
			response.ErrForbidden(c, "未绑定家长身份,请联系管理员")
		} else {
			response.ErrInternal(c, "获取孩子信息失败")
		}
		return
	}
	out := make([]gin.H, 0, len(pc.Students))
	claims := middleware.GetClaims(c)
	for _, s := range pc.Students {
		if claims != nil && claims.Dedicated != nil && s.Status != 1 {
			out = append(out, gin.H{"id": s.ID, "name": s.Name, "album_read_only": true, "is_current": pc.CurrentStudent != nil && s.ID == pc.CurrentStudent.ID})
			continue
		}
		cn := ""
		if s.Class != nil {
			cn = s.Class.Name
		}
		out = append(out, gin.H{
			"id": s.ID, "name": s.Name, "avatar": s.Avatar, "gender": s.Gender,
			"class_name": cn, "relation": pc.Relations[s.ID],
			"is_current": pc.CurrentStudent != nil && s.ID == pc.CurrentStudent.ID,
		})
	}
	response.OK(c, gin.H{"list": out})
}
func (h *Handler) ParentBindStudent(c *gin.Context) {
	pc, err := h.parentPortalSvc.ResolveBindContext(
		c.Request.Context(), middleware.GetUserID(c), middleware.GetKindergartenID(c),
	)
	if err != nil {
		if errors.Is(err, service.ErrParentContext) {
			response.ErrForbidden(c, "未绑定家长身份,请联系管理员")
		} else {
			response.ErrInternal(c, "绑定学生失败")
		}
		return
	}
	var req struct {
		StudentNo string `json:"student_no" binding:"required"`
	}
	if err := c.ShouldBindJSON(&req); err != nil {
		response.ErrValidation(c, "请输入学号")
		return
	}
	data, err := h.parentPortalSvc.BindStudent(c.Request.Context(), pc, req.StudentNo)
	if err != nil {
		switch {
		case errors.Is(err, service.ErrParentForbidden):
			response.ErrForbidden(c, "请联系园方核实孩子与家长的关系")
		case errors.Is(err, service.ErrParentStudentNotFound):
			response.ErrNotFound(c, "学号无效，请向老师确认孩子的学号后重新输入。")
		case errors.Is(err, service.ErrParentStudentAlreadyBound):
			response.ErrConflict(c, "已绑定过该孩子")
		case errors.Is(err, service.ErrParentStudentAmbiguous):
			response.Err(c, http.StatusConflict, 40902, "学号重复，请联系园所核对")
		case errors.Is(err, service.ErrParentInvalidParams):
			response.ErrValidation(c, "学号格式不正确")
		default:
			response.ErrInternal(c, "绑定学生失败")
		}
		return
	}
	response.Created(c, data)
}
func (h *Handler) ParentUnbindStudent(c *gin.Context) {
	id, ok := ppID(c)
	if !ok {
		return
	}
	if _, ok := parentStudentID(c, &id); !ok {
		return
	}
	ctx := c.Request.Context()
	pc, err := h.parentPortalSvc.ResolveUnbindContext(ctx, middleware.GetUserID(c), middleware.GetKindergartenID(c), id)
	if err == nil {
		err = h.parentPortalSvc.UnbindStudent(ctx, pc, id)
	}
	switch {
	case err == nil:
		response.OK(c, gin.H{})
	case errors.Is(err, service.ErrTokenRevoked):
		response.ErrUnauthorized(c, "当前身份已变更，请重新登录")
	case errors.Is(err, service.ErrAuthStorageUnavailable):
		response.ErrUnavailable(c, "暂时无法核实成员关系，请稍后再试")
	case errors.Is(err, service.ErrParentNotFound):
		response.ErrNotFound(c, "绑定记录不存在")
	case errors.Is(err, service.ErrParentContext):
		response.ErrForbidden(c, "未绑定家长身份，请联系管理员")
	default:
		response.ErrInternal(c, "解绑失败")
	}
}

// ========== Feedback ==========

func (h *Handler) ParentListFeedback(c *gin.Context) {
	pc, ok := h.parentCtx(c)
	if !ok {
		return
	}
	page, ps := ppPage(c)
	result, err := h.parentPortalSvc.ListFeedback(c.Request.Context(), pc, page, ps)
	if err != nil {
		response.ErrInternal(c, "获取反馈列表失败")
		return
	}
	response.OK(c, result)
}
func (h *Handler) ParentCreateFeedback(c *gin.Context) {
	pc, ok := h.parentCtx(c)
	if !ok {
		return
	}
	var req service.ParentFeedbackInput
	if err := c.ShouldBindJSON(&req); err != nil {
		response.ErrValidation(c, "参数无效")
		return
	}
	data, err := h.parentPortalSvc.CreateFeedback(c.Request.Context(), pc, req)
	if err != nil {
		if errors.Is(err, service.ErrParentInvalidParams) {
			response.ErrValidation(c, "内容不能为空")
			return
		}
		response.ErrInternal(c, "提交反馈失败")
		return
	}
	response.Created(c, data)
}

// ========== Settings ==========

func (h *Handler) ParentGetSettings(c *gin.Context) {
	pc, ok := h.parentCtx(c)
	if !ok {
		return
	}
	data, err := h.parentPortalSvc.GetSettings(c.Request.Context(), pc)
	if err != nil {
		response.ErrInternal(c, "获取设置失败")
		return
	}
	response.OK(c, data)
}
func (h *Handler) ParentUpdateSettings(c *gin.Context) {
	pc, ok := h.parentCtx(c)
	if !ok {
		return
	}
	var req map[string]any
	if err := c.ShouldBindJSON(&req); err != nil {
		response.ErrValidation(c, "参数无效")
		return
	}
	if err := h.parentPortalSvc.UpdateSettings(c.Request.Context(), pc, req); err != nil {
		// 未知分组/键或非布尔值由 service 以 ErrParentInvalidParams 返回，属客户端错误。
		if errors.Is(err, service.ErrParentInvalidParams) {
			response.ErrValidation(c, "参数无效")
			return
		}
		response.ErrInternal(c, "保存设置失败")
		return
	}
	response.OK(c, gin.H{"updated_at": time.Now().UTC().Format(time.RFC3339)})
}

// ParentPickupDesignate 指定今日接走人（本次契约变更新增）。
//
// 覆盖该孩当日此前的指定，并作废当日已生成的接送凭证。
type parentDesignateReq struct {
	AuthorizationID uint64 `json:"authorization_id"`
}

func (h *Handler) ParentPickupDesignate(c *gin.Context) {
	pc, ok := h.parentPickupCtx(c)
	if !ok {
		return
	}
	var req parentDesignateReq
	if err := c.ShouldBindJSON(&req); err != nil {
		response.ErrValidation(c, err.Error())
		return
	}
	data, err := h.parentPortalSvc.DesignatePickupPerson(
		c.Request.Context(), pc, service.DesignatePickupInput{AuthorizationID: req.AuthorizationID})
	if err != nil {
		respondParentPickupDesignateError(c, err)
		return
	}
	response.OK(c, data)
}

func respondParentPickupDesignateError(c *gin.Context, err error) {
	switch {
	case errors.Is(err, service.ErrParentForbidden):
		response.ErrForbidden(c, "被指定人不在有效授权范围内")
	case errors.Is(err, service.ErrParentPickupCompleted):
		response.ErrConflict(c, "今日接送已完成，不能更改接走人")
	case errors.Is(err, service.ErrParentInvalidParams):
		response.ErrValidation(c, "请求参数无效")
	default:
		log.L(c.Request.Context()).Error("parent pickup designate failed", "err", err)
		response.ErrInternal(c, "指定今日接走人失败")
	}
}

// ParentPickupDesignation 只读查「今日接走人」指定（本次新增，供授权人列表展示）。
func (h *Handler) ParentPickupDesignation(c *gin.Context) {
	pc, ok := h.parentPickupCtx(c)
	if !ok {
		return
	}
	data, err := h.parentPortalSvc.GetDailyDesignation(c.Request.Context(), pc)
	if err != nil {
		// 未指定孩子是客户端可纠正的参数问题；落到 500 会被家长端当成服务端故障。
		if errors.Is(err, service.ErrParentInvalidParams) {
			response.ErrValidation(c, "参数无效")
			return
		}
		response.ErrInternal(c, "获取今日接走人失败")
		return
	}
	response.OK(c, data)
}
