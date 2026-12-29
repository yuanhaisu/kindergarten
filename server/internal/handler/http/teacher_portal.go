package handler

import (
	"errors"
	"net/http"
	"strconv"
	"strings"

	"github.com/gin-gonic/gin"

	"kindergarten-server/internal/auth"
	"kindergarten-server/internal/domain"
	"kindergarten-server/internal/middleware"
	"kindergarten-server/internal/service"
	"kindergarten-server/pkg/log"
	"kindergarten-server/pkg/pagination"
	"kindergarten-server/pkg/response"
)

func (h *Handler) teacherPortalContext(c *gin.Context) (*service.TeacherPortalContext, bool) {
	tc, err := h.teacherPortalSvc.ResolveContext(c.Request.Context(), middleware.GetUserID(c), middleware.GetKindergartenID(c))
	if err != nil {
		if errors.Is(err, service.ErrAuthStorageUnavailable) {
			mediaFailure(c, err)
			return nil, false
		}
		if errors.Is(err, service.ErrTeacherContext) {
			response.ErrForbidden(c, "未绑定老师班级，请联系管理员")
			return nil, false
		}
		response.ErrInternal(c, "获取老师身份失败")
		return nil, false
	}
	return tc, true
}

func teacherPortalID(c *gin.Context) (uint64, bool) {
	id, err := strconv.ParseUint(c.Param("id"), 10, 64)
	if err != nil || id == 0 {
		response.ErrValidation(c, "无效的 ID")
		return 0, false
	}
	return id, true
}

func teacherPortalPage(c *gin.Context) (int, int) {
	page, _ := strconv.Atoi(c.DefaultQuery("page", "1"))
	pageSize, _ := strconv.Atoi(c.DefaultQuery("page_size", "20"))
	return page, pageSize
}

func teacherTaskCheckinHistoryPage(c *gin.Context) (int, int) {
	page, pageSize := teacherPortalPage(c)
	const maxPageSize = 50
	if pageSize > maxPageSize {
		pageSize = maxPageSize
	}
	return page, pageSize
}

// filter 存在时优先于旧 status；空 filter 也明确表示全部，不能回退到旧参数。
func teacherTaskListFilter(c *gin.Context) string {
	if _, ok := c.Request.URL.Query()["filter"]; ok {
		return c.Query("filter")
	}
	return c.Query("status")
}

func teacherTaskListRecordOnly(c *gin.Context) bool {
	return strings.EqualFold(strings.TrimSpace(c.Query("record_only")), "true")
}

func teacherPortalErr(c *gin.Context, err error, fallback string) {
	if writeDirectoryError(c, err) {
		return
	}
	switch {
	case errors.Is(err, service.ErrTeacherNotFound):
		response.ErrNotFound(c, "数据不存在或无权访问")
	case errors.Is(err, service.ErrTeacherInvalidParams):
		response.ErrValidation(c, "请求参数无效")
	case errors.Is(err, service.ErrTeacherPickupAuthNotPending):
		response.ErrBadRequest(c, 40040, "授权资料已变化或并非待审核，请刷新后重试")
	case service.IsNoticeAuthorityChanged(err):
		response.ErrConflict(c, "发布权限或接收范围已变化，请刷新后重新提交")
	case errors.Is(err, service.ErrTeacherNoticeState):
		response.ErrBadRequest(c, 40012, "当前通知状态不允许此操作")
	// 与管理端 writeTaskError 同一句：三个创建入口（teacher/admin/activity）
	// 未配置班级罐时必须给同一条引导，不能一端一句。
	case errors.Is(err, service.ErrTaskStarJarMissing):
		response.ErrValidation(c, "请先配置班级星星罐")
	case errors.Is(err, service.ErrTeacherForbidden):
		response.ErrForbidden(c, "无权限访问该数据")
	case errors.Is(err, service.ErrTeacherDuplicate):
		response.ErrBadRequest(c, 40010, "该学生今日已有同类型接送记录")
	case errors.Is(err, service.ErrTeacherPickupOrder):
		response.ErrValidation(c, "请先登记入园再登记接走")
	case errors.Is(err, service.ErrTeacherInvalidQRCode):
		response.ErrValidation(c, "二维码无效或已过期")
	case errors.Is(err, service.ErrTeacherConsecutiveDirection):
		response.ErrValidation(c, "托管序列必须交替：不可连续送入或连续接走")
	case errors.Is(err, service.ErrTeacherRemarkRequired):
		response.ErrValidation(c, "重复接走或提前接走需填写理由")
	case errors.Is(err, service.ErrTeacherAuthorizationInvalid):
		response.ErrValidation(c, "接走人不在有效授权范围内")
	case errors.Is(err, service.ErrTeacherOverrideNameRequired):
		response.ErrValidation(c, "标记非授权接送时须填写来接者姓名")
	case errors.Is(err, service.ErrTaskBatchNotAllowed):
		response.ErrValidation(c, "一次性任务与个体任务需逐条回应")
	case errors.Is(err, service.ErrTaskBatchAllFailed):
		response.ErrInternal(c, "批量回应失败，提交仍待回应，请重试")
	case errors.Is(err, service.ErrTaskRespondConflict):
		response.ErrConflict(c, "该提交已被其他回应关闭，请刷新后重试")
	case errors.Is(err, service.ErrTaskSupplementForbidden):
		response.ErrValidation(c, "该提交尚未回应，请先完成主回应")
	case errors.Is(err, service.ErrTaskSupplementRitual):
		response.ErrValidation(c, "补充回应仅支持贴纸或语音")
	case errors.Is(err, service.ErrTaskRitualPayload):
		response.ErrValidation(c, "贴纸需要选择具体贴纸，语音需要先录制并上传")
	case errors.Is(err, service.ErrTaskPublicNotAllowed):
		response.ErrValidation(c, "该任务未开启公开、是个体任务，或提交者已不在本班，不能批准公开")
	case errors.Is(err, service.ErrTaskPublicScopeUnconfirmed):
		response.ErrValidation(c, "批准公开前必须确认内容中只有提交者孩子")
	case errors.Is(err, service.ErrTaskTitleTooLong):
		response.ErrValidation(c, "标题不能超过 200 个字符")
	case errors.Is(err, service.ErrTaskActivityDeleteForbidden):
		response.ErrValidation(c, "活动任务不能单独删除，请让管理员删除整个活动")
	case errors.Is(err, service.ErrTaskActivityEditForbidden):
		response.ErrValidation(c, "活动任务只能修改标题、说明、提交要求、学习关联与公开开关，请让管理员整组编辑")
	case errors.Is(err, service.ErrTaskPublicStateConflict):
		response.ErrConflict(c, "该提交当前不在待审核状态，请让家长重新申请")
	case errors.Is(err, service.ErrTeacherRitualMediaType):
		response.ErrValidation(c, "语音回应必须使用音频文件")
	case errors.Is(err, service.ErrTaskStructuralLocked):
		response.ErrValidation(c, "任务已有提交，只能修改说明、提交要求、公开开关与补交开关")
	case errors.Is(err, service.ErrTaskBusy):
		response.ErrUnavailable(c, "操作冲突，请稍后重试")
	default:
		response.ErrInternal(c, fallback)
	}
}

// teacherPickupVerificationErr 只用于新增两阶段核验接口：未授权与无效二维码必须
// 有不同的业务码，端上才能稳定区分 unauthorized / error，不能靠中文文案猜测。
func teacherPickupVerificationErr(c *gin.Context, err error, fallback string) {
	switch {
	case errors.Is(err, service.ErrTeacherAuthorizationInvalid):
		response.Err(c, http.StatusForbidden, 40310, "接送人未在有效授权范围内")
	case errors.Is(err, service.ErrTeacherInvalidQRCode):
		response.Err(c, http.StatusUnprocessableEntity, 42210, "二维码无效或已过期")
	case errors.Is(err, service.ErrTeacherVerificationExpired):
		response.Err(c, http.StatusConflict, 40910, "核验已过期，请重新扫码")
	case errors.Is(err, service.ErrTeacherVerificationCancelled):
		response.Err(c, http.StatusConflict, 40911, "核验已取消，请重新扫码")
	case errors.Is(err, service.ErrTeacherVerificationConfirmed):
		response.Err(c, http.StatusConflict, 40912, "核验已确认，不能取消")
	case errors.Is(err, service.ErrTeacherVerificationInProgress):
		response.Err(c, http.StatusConflict, 40913, "该二维码正在被其他老师核验")
	case errors.Is(err, service.ErrTeacherNotFound):
		response.ErrNotFound(c, "数据不存在或无权访问")
	case errors.Is(err, service.ErrTeacherInvalidParams):
		response.ErrValidation(c, "请求参数无效")
	case errors.Is(err, service.ErrTeacherRemarkRequired):
		// 理由必填必须与「业务顺序不合法」共用 42200 之外的稳定子码区分，
		// 端上才能直接切到补填理由态，不解析中文文案。
		response.Err(c, http.StatusUnprocessableEntity, 42220, "重复接走或提前接走需填写理由")
	case errors.Is(err, service.ErrTeacherConsecutiveDirection):
		response.ErrValidation(c, "托管序列必须交替：不可连续送入或连续接走")
	case errors.Is(err, service.ErrTeacherPickupOrder):
		response.ErrValidation(c, "请先登记入园再登记接走")
	default:
		response.ErrInternal(c, fallback)
	}
}

// teacherNoticeErr 通知模块的错误出口。契约 api-teacher/04-notices.md 明确要求
// 「定时时间非法 / 发布不完整 / 附件超限 / 删除非草稿 / 撤回非已发布」返回 400，
// 而成长、任务等其它老师端契约写 422——所以只在这里把参数错误改成 400，
// 共用的 teacherPortalErr 保持 422，避免把别的接口带崩。
func teacherNoticeErr(c *gin.Context, err error, fallback string) {
	if writeNoticeAuthorityError(c, err, "发布权限或接收范围已变化，请刷新后重新提交") {
		return
	}
	// 催读会在事务内复核接收端和全部目标班级。任一范围失效时整单拒绝。
	if errors.Is(err, service.ErrPairForbidden) || errors.Is(err, service.ErrTokenRevoked) {
		response.ErrForbidden(c, "当前无权向该范围发送通知，请联系园方核对")
		return
	}
	if errors.Is(err, service.ErrTeacherInvalidParams) {
		response.ErrBadRequest(c, 40014, "请求参数无效")
		return
	}
	teacherPortalErr(c, err, fallback)
}

func (h *Handler) TeacherSupplementResponse(c *gin.Context) {
	tc, ok := h.teacherPortalContext(c)
	if !ok {
		return
	}
	taskID, ok := teacherPortalID(c)
	if !ok {
		return
	}
	checkinID, err := strconv.ParseUint(c.Param("checkin_id"), 10, 64)
	if err != nil || checkinID == 0 {
		response.ErrValidation(c, "无效的提交 ID")
		return
	}
	var req struct {
		Ritual      string `json:"ritual"`
		StickerKey  string `json:"sticker_key"`
		Content     string `json:"content"`
		MediaFileID uint64 `json:"media_file_id"`
	}
	if err := c.ShouldBindJSON(&req); err != nil {
		response.ErrValidation(c, err.Error())
		return
	}
	data, err := h.teacherPortalSvc.SupplementResponse(c.Request.Context(), tc, taskID, checkinID, req.Ritual, req.StickerKey, req.Content, req.MediaFileID)
	if err != nil {
		teacherPortalErr(c, err, "补充回应失败")
		return
	}
	response.Created(c, data)
}

func (h *Handler) TeacherReviewTaskPublic(c *gin.Context) {
	tc, ok := h.teacherPortalContext(c)
	if !ok {
		return
	}
	taskID, ok := teacherPortalID(c)
	if !ok {
		return
	}
	checkinID, err := strconv.ParseUint(c.Param("checkin_id"), 10, 64)
	if err != nil || checkinID == 0 {
		response.ErrValidation(c, "无效的提交 ID")
		return
	}
	var req struct {
		Approve        bool `json:"approve"`
		ScopeConfirmed bool `json:"scope_confirmed"`
	}
	if err := c.ShouldBindJSON(&req); err != nil {
		response.ErrValidation(c, err.Error())
		return
	}
	data, svcErr := h.teacherPortalSvc.ReviewPublicCheckin(c.Request.Context(), tc, taskID, checkinID, req.Approve, req.ScopeConfirmed)
	if svcErr != nil {
		teacherPortalErr(c, svcErr, "审核公开失败")
		return
	}
	response.OK(c, data)
}

func (h *Handler) TeacherHomeOverview(c *gin.Context) {
	tc, ok := h.teacherPortalContext(c)
	if !ok {
		return
	}
	data, err := h.teacherPortalSvc.HomeOverview(c.Request.Context(), tc)
	if err != nil {
		if errors.Is(err, service.ErrAuthStorageUnavailable) || errors.Is(err, service.ErrTokenRevoked) || errors.Is(err, service.ErrMediaForbidden) {
			mediaFailure(c, err)
			return
		}
		teacherPortalErr(c, err, "获取首页概览失败")
		return
	}
	response.OK(c, data)
}

func (h *Handler) TeacherHomeTodos(c *gin.Context) {
	tc, ok := h.teacherPortalContext(c)
	if !ok {
		return
	}
	page, pageSize := teacherPortalPage(c)
	data, err := h.teacherPortalSvc.HomeTodos(c.Request.Context(), tc, page, pageSize)
	if err != nil {
		teacherPortalErr(c, err, "获取待办失败")
		return
	}
	response.OK(c, data)
}

type teacherTodoActionReq struct {
	Action string `json:"action" binding:"required"`
	Remark string `json:"remark"`
}

func (h *Handler) TeacherTodoAction(c *gin.Context) {
	tc, ok := h.teacherPortalContext(c)
	if !ok {
		return
	}
	id, ok := teacherPortalID(c)
	if !ok {
		return
	}
	var req teacherTodoActionReq
	if err := c.ShouldBindJSON(&req); err != nil {
		response.ErrValidation(c, err.Error())
		return
	}
	data, err := h.teacherPortalSvc.TodoAction(c.Request.Context(), tc, id, req.Action, req.Remark)
	if err != nil {
		teacherPortalErr(c, err, "处理待办失败")
		return
	}
	response.OK(c, data)
}

// parseTeacherNoticeListQuery 解析通知列表的 status / category。
// status 只接受 0..4 与 unconfirmed；5/-1 等非法值返回 400/40014，
// 不能落成 200 空列表（契约 api-teacher/04-notices.md）。
func parseTeacherNoticeListQuery(c *gin.Context) (service.TeacherNoticeListFilter, bool) {
	var filter service.TeacherNoticeListFilter
	if raw := c.Query("status"); raw != "" {
		if raw == "unconfirmed" {
			// 「已读未确认」不是 notices.status 的取值，是跨 status/need_confirm/读日志的聚合筛选
			filter.Unconfirmed = true
		} else {
			v, err := strconv.ParseInt(raw, 10, 8)
			if err != nil || v < 0 || v > 4 {
				response.ErrBadRequest(c, 40014, "通知状态无效")
				return filter, false
			}
			sv := int8(v)
			filter.Status = &sv
		}
	}
	filter.Category = c.Query("category")
	return filter, true
}

func (h *Handler) TeacherListNotices(c *gin.Context) {
	tc, ok := h.teacherPortalContext(c)
	if !ok {
		return
	}
	filter, ok := parseTeacherNoticeListQuery(c)
	if !ok {
		return
	}
	page, pageSize := teacherPortalPage(c)
	data, err := h.teacherPortalSvc.ListNotices(c.Request.Context(), tc, filter, page, pageSize)
	if err != nil {
		teacherNoticeErr(c, err, "获取通知列表失败")
		return
	}
	response.OK(c, data)
}

func (h *Handler) TeacherCreateNotice(c *gin.Context) {
	tc, ok := h.teacherPortalContext(c)
	if !ok {
		return
	}
	var req service.TeacherNoticeInput
	if err := c.ShouldBindJSON(&req); err != nil {
		response.ErrValidation(c, err.Error())
		return
	}
	data, err := h.teacherPortalSvc.CreateNotice(c.Request.Context(), tc, req)
	if err != nil {
		teacherNoticeErr(c, err, "发布通知失败")
		return
	}
	response.Created(c, data)
}

func (h *Handler) TeacherPreviewNotice(c *gin.Context) {
	tc, ok := h.teacherPortalContext(c)
	if !ok {
		return
	}
	var req service.TeacherNoticeInput
	if err := c.ShouldBindJSON(&req); err != nil {
		response.ErrValidation(c, err.Error())
		return
	}
	data, err := h.teacherPortalSvc.PreviewNotice(c.Request.Context(), tc, req)
	if err != nil {
		teacherNoticeErr(c, err, "预览通知失败")
		return
	}
	response.OK(c, data)
}

func (h *Handler) TeacherRemindNotice(c *gin.Context) {
	tc, ok := h.teacherPortalContext(c)
	if !ok {
		return
	}
	id, ok := teacherPortalID(c)
	if !ok {
		return
	}
	data, err := h.teacherPortalSvc.RemindNotice(c.Request.Context(), tc, id)
	if err != nil {
		teacherNoticeErr(c, err, "提醒未读家长失败")
		return
	}
	response.OK(c, data)
}

func (h *Handler) TeacherGetNotice(c *gin.Context) {
	tc, ok := h.teacherPortalContext(c)
	if !ok {
		return
	}
	id, ok := teacherPortalID(c)
	if !ok {
		return
	}
	data, err := h.teacherPortalSvc.GetNotice(c.Request.Context(), tc, id)
	if err != nil {
		teacherNoticeErr(c, err, "获取通知详情失败")
		return
	}
	response.OK(c, data)
}

func (h *Handler) TeacherUpdateNotice(c *gin.Context) {
	tc, ok := h.teacherPortalContext(c)
	if !ok {
		return
	}
	id, ok := teacherPortalID(c)
	if !ok {
		return
	}
	var req service.TeacherNoticeInput
	if err := c.ShouldBindJSON(&req); err != nil {
		response.ErrValidation(c, err.Error())
		return
	}
	data, err := h.teacherPortalSvc.UpdateNotice(c.Request.Context(), tc, id, req)
	if err != nil {
		teacherNoticeErr(c, err, "更新通知失败")
		return
	}
	response.OK(c, data)
}

func (h *Handler) TeacherDeleteNotice(c *gin.Context) {
	tc, ok := h.teacherPortalContext(c)
	if !ok {
		return
	}
	id, ok := teacherPortalID(c)
	if !ok {
		return
	}
	if err := h.teacherPortalSvc.DeleteNotice(c.Request.Context(), tc, id); err != nil {
		teacherNoticeErr(c, err, "删除通知失败")
		return
	}
	response.OK(c, map[string]any{"id": id})
}

func (h *Handler) TeacherRevokeNotice(c *gin.Context) {
	tc, ok := h.teacherPortalContext(c)
	if !ok {
		return
	}
	id, ok := teacherPortalID(c)
	if !ok {
		return
	}
	if err := h.teacherPortalSvc.RevokeNotice(c.Request.Context(), tc, id); err != nil {
		teacherNoticeErr(c, err, "撤回通知失败")
		return
	}
	response.OK(c, map[string]any{"id": id, "status": domain.NoticeStatusRevoked})
}

func (h *Handler) TeacherNoticeReadStatus(c *gin.Context) {
	tc, ok := h.teacherPortalContext(c)
	if !ok {
		return
	}
	id, ok := teacherPortalID(c)
	if !ok {
		return
	}
	page, pageSize := teacherPortalPage(c)
	data, err := h.teacherPortalSvc.NoticeReadStatus(c.Request.Context(), tc, id, c.Query("status"), page, pageSize, c.Query("q"))
	if err != nil {
		teacherNoticeErr(c, err, "获取通知已读状态失败")
		return
	}
	response.OK(c, data)
}

func (h *Handler) TeacherListNoticeTemplates(c *gin.Context) {
	tc, ok := h.teacherPortalContext(c)
	if !ok {
		return
	}
	data, err := h.teacherPortalSvc.ListNoticeTemplates(c.Request.Context(), tc)
	if err != nil {
		teacherPortalErr(c, err, "获取通知模板失败")
		return
	}
	response.OK(c, data)
}

func (h *Handler) TeacherCreateNoticeTemplate(c *gin.Context) {
	tc, ok := h.teacherPortalContext(c)
	if !ok {
		return
	}
	var req service.TeacherNoticeInput
	if err := c.ShouldBindJSON(&req); err != nil {
		response.ErrValidation(c, err.Error())
		return
	}
	data, err := h.teacherPortalSvc.CreateNoticeTemplate(c.Request.Context(), tc, req)
	if err != nil {
		teacherPortalErr(c, err, "创建通知模板失败")
		return
	}
	response.Created(c, data)
}

func (h *Handler) TeacherUpdateNoticeTemplate(c *gin.Context) {
	tc, ok := h.teacherPortalContext(c)
	if !ok {
		return
	}
	id, ok := teacherPortalID(c)
	if !ok {
		return
	}
	var req service.TeacherNoticeInput
	if err := c.ShouldBindJSON(&req); err != nil {
		response.ErrValidation(c, err.Error())
		return
	}
	if err := h.teacherPortalSvc.UpdateNoticeTemplate(c.Request.Context(), tc, id, req); err != nil {
		teacherPortalErr(c, err, "更新通知模板失败")
		return
	}
	response.OK(c, map[string]any{"id": id})
}

func (h *Handler) TeacherDeleteNoticeTemplate(c *gin.Context) {
	tc, ok := h.teacherPortalContext(c)
	if !ok {
		return
	}
	id, ok := teacherPortalID(c)
	if !ok {
		return
	}
	if err := h.teacherPortalSvc.DeleteNoticeTemplate(c.Request.Context(), tc, id); err != nil {
		teacherPortalErr(c, err, "删除通知模板失败")
		return
	}
	response.OK(c, map[string]any{"id": id})
}

func (h *Handler) TeacherListLeaves(c *gin.Context) {
	tc, ok := h.teacherPortalContext(c)
	if !ok {
		return
	}
	page, pageSize := teacherPortalPage(c)
	data, err := h.teacherPortalSvc.ListLeaves(c.Request.Context(), tc, c.Query("status"), page, pageSize)
	if err != nil {
		teacherPortalErr(c, err, "获取请假列表失败")
		return
	}
	response.OK(c, data)
}

func (h *Handler) TeacherLeaveStats(c *gin.Context) {
	tc, ok := h.teacherPortalContext(c)
	if !ok {
		return
	}
	data, err := h.teacherPortalSvc.LeaveStats(c.Request.Context(), tc)
	if err != nil {
		teacherPortalErr(c, err, "获取请假统计失败")
		return
	}
	response.OK(c, data)
}

func (h *Handler) TeacherGetLeave(c *gin.Context) {
	tc, ok := h.teacherPortalContext(c)
	if !ok {
		return
	}
	id, ok := teacherPortalID(c)
	if !ok {
		return
	}
	data, err := h.teacherPortalSvc.GetLeave(c.Request.Context(), tc, id)
	if err != nil {
		teacherPortalErr(c, err, "获取请假详情失败")
		return
	}
	response.OK(c, data)
}

type teacherAuditLeaveReq struct {
	Remark string `json:"remark"`
	Reason string `json:"reason"`
}

func (h *Handler) TeacherApproveLeave(c *gin.Context) {
	h.teacherAuditLeave(c, true)
}

func (h *Handler) TeacherRejectLeave(c *gin.Context) {
	h.teacherAuditLeave(c, false)
}

func (h *Handler) teacherAuditLeave(c *gin.Context, approve bool) {
	tc, ok := h.teacherPortalContext(c)
	if !ok {
		return
	}
	id, ok := teacherPortalID(c)
	if !ok {
		return
	}
	var req teacherAuditLeaveReq
	_ = c.ShouldBindJSON(&req)
	remark := req.Remark
	if remark == "" {
		remark = req.Reason
	}
	if err := h.teacherPortalSvc.AuditLeave(c.Request.Context(), tc, id, approve, remark); err != nil {
		teacherPortalErr(c, err, "审批请假失败")
		return
	}
	response.OK(c, map[string]any{"id": id})
}

func (h *Handler) TeacherListGrowthLogs(c *gin.Context) {
	tc, ok := h.teacherPortalContext(c)
	if !ok {
		return
	}
	page, pageSize := teacherPortalPage(c)
	data, err := h.teacherPortalSvc.ListGrowthLogs(c.Request.Context(), tc, page, pageSize)
	if err != nil {
		teacherPortalErr(c, err, "获取成长记录失败")
		return
	}
	response.OK(c, data)
}

func (h *Handler) TeacherCreateGrowthLog(c *gin.Context) {
	tc, ok := h.teacherPortalContext(c)
	if !ok {
		return
	}
	var req service.TeacherGrowthInput
	if err := c.ShouldBindJSON(&req); err != nil {
		response.ErrValidation(c, err.Error())
		return
	}
	data, err := h.teacherPortalSvc.CreateGrowthLog(c.Request.Context(), tc, req)
	if err != nil {
		teacherPortalErr(c, err, "创建成长记录失败")
		return
	}
	response.Created(c, data)
}

func (h *Handler) TeacherGetGrowthLog(c *gin.Context) {
	tc, ok := h.teacherPortalContext(c)
	if !ok {
		return
	}
	id, ok := teacherPortalID(c)
	if !ok {
		return
	}
	data, err := h.teacherPortalSvc.GetGrowthLog(c.Request.Context(), tc, id)
	if err != nil {
		teacherPortalErr(c, err, "获取成长记录详情失败")
		return
	}
	response.OK(c, data)
}

func (h *Handler) TeacherUpdateGrowthLog(c *gin.Context) {
	tc, ok := h.teacherPortalContext(c)
	if !ok {
		return
	}
	id, ok := teacherPortalID(c)
	if !ok {
		return
	}
	var req service.TeacherGrowthInput
	if err := c.ShouldBindJSON(&req); err != nil {
		response.ErrValidation(c, err.Error())
		return
	}
	if err := h.teacherPortalSvc.UpdateGrowthLog(c.Request.Context(), tc, id, req); err != nil {
		teacherPortalErr(c, err, "更新成长记录失败")
		return
	}
	response.OK(c, map[string]any{"id": id})
}

// TeacherReviewMediaSuggestion 照片点名的建议确认/拒绝（0→1 确认 / 0→2 拒绝）。
func (h *Handler) TeacherReviewMediaSuggestion(c *gin.Context) {
	tc, ok := h.teacherPortalContext(c)
	if !ok {
		return
	}
	mediaID, err := strconv.ParseUint(c.Param("id"), 10, 64)
	if err != nil || mediaID == 0 {
		response.ErrValidation(c, "无效的媒体 ID")
		return
	}
	studentID, err := strconv.ParseUint(c.Param("sid"), 10, 64)
	if err != nil || studentID == 0 {
		response.ErrValidation(c, "无效的学生 ID")
		return
	}
	var req struct {
		Action string `json:"action"`
	}
	if err := c.ShouldBindJSON(&req); err != nil {
		response.ErrValidation(c, err.Error())
		return
	}
	if req.Action != "confirm" && req.Action != "reject" {
		response.ErrValidation(c, "action 仅支持 confirm / reject")
		return
	}
	data, err := h.teacherPortalSvc.ReviewMediaSuggestion(c.Request.Context(), tc, mediaID, studentID, req.Action == "confirm")
	if err != nil {
		teacherPortalErr(c, err, "处理识别建议失败")
		return
	}
	response.OK(c, data)
}

// TeacherConfirmHighSuggestions 一键确认该记录全部高置信建议（D10 省力路径）。
func (h *Handler) TeacherConfirmHighSuggestions(c *gin.Context) {
	tc, ok := h.teacherPortalContext(c)
	if !ok {
		return
	}
	id, ok := teacherPortalID(c)
	if !ok {
		return
	}
	data, err := h.teacherPortalSvc.ConfirmHighConfidenceSuggestions(c.Request.Context(), tc, id)
	if err != nil {
		teacherPortalErr(c, err, "批量确认失败")
		return
	}
	response.OK(c, data)
}

// TeacherGrowthTaggingStatus 记录照片的识别状态与建议（老师端轮询刷新用）。
func (h *Handler) TeacherGrowthTaggingStatus(c *gin.Context) {
	tc, ok := h.teacherPortalContext(c)
	if !ok {
		return
	}
	id, ok := teacherPortalID(c)
	if !ok {
		return
	}
	data, err := h.teacherPortalSvc.GrowthTaggingStatus(c.Request.Context(), tc, id)
	if err != nil {
		teacherPortalErr(c, err, "获取识别状态失败")
		return
	}
	response.OK(c, data)
}

// TeacherApplyClassRoster 大合影「一键全班」（D11）：把记录当日到场学生写为该照片的确认点名。
func (h *Handler) TeacherApplyClassRoster(c *gin.Context) {
	tc, ok := h.teacherPortalContext(c)
	if !ok {
		return
	}
	id, ok := teacherPortalID(c)
	if !ok {
		return
	}
	data, err := h.teacherPortalSvc.ApplyClassRoster(c.Request.Context(), tc, id)
	if errors.Is(err, service.ErrTeacherInvalidParams) {
		response.ErrValidation(c, "全班点名需至少两名有效出镜幼儿，请在编辑中逐张点名")
		return
	}
	if err != nil {
		teacherPortalErr(c, err, "全班点名失败")
		return
	}
	response.OK(c, data)
}

func (h *Handler) TeacherDeleteGrowthLog(c *gin.Context) {
	tc, ok := h.teacherPortalContext(c)
	if !ok {
		return
	}
	id, ok := teacherPortalID(c)
	if !ok {
		return
	}
	if err := h.teacherPortalSvc.DeleteGrowthLog(c.Request.Context(), tc, id); err != nil {
		teacherPortalErr(c, err, "删除成长记录失败")
		return
	}
	response.OK(c, map[string]any{"id": id})
}

func (h *Handler) TeacherGrowthComments(c *gin.Context) {
	tc, ok := h.teacherPortalContext(c)
	if !ok {
		return
	}
	id, ok := teacherPortalID(c)
	if !ok {
		return
	}
	// 评论列表与家长端同口径：默认 1/20，page_size 上限 50。
	page, pageSize := ppPage(c)
	data, err := h.teacherPortalSvc.GrowthComments(c.Request.Context(), tc, id, page, pageSize)
	if err != nil {
		teacherPortalErr(c, err, "获取评论失败")
		return
	}
	response.OK(c, data)
}

type teacherCommentReq struct {
	Content  string  `json:"content"`
	ParentID *uint64 `json:"parent_id"`
}

func (h *Handler) TeacherCreateGrowthComment(c *gin.Context) {
	tc, ok := h.teacherPortalContext(c)
	if !ok {
		return
	}
	id, ok := teacherPortalID(c)
	if !ok {
		return
	}
	var req teacherCommentReq
	if err := c.ShouldBindJSON(&req); err != nil {
		response.ErrValidation(c, err.Error())
		return
	}
	data, err := h.teacherPortalSvc.CreateGrowthComment(c.Request.Context(), tc, id, req.Content, req.ParentID)
	if err != nil {
		teacherPortalErr(c, err, "评论失败")
		return
	}
	response.Created(c, data)
}

// TeacherLikeGrowthComment 点赞评论
func (h *Handler) TeacherLikeGrowthComment(c *gin.Context) {
	tc, ok := h.teacherPortalContext(c)
	if !ok {
		return
	}
	id, ok := teacherPortalID(c)
	if !ok {
		return
	}
	data, err := h.teacherPortalSvc.LikeGrowthComment(c.Request.Context(), tc, id)
	if err != nil {
		teacherPortalErr(c, err, "点赞失败")
		return
	}
	response.OK(c, data)
}

// TeacherUnlikeGrowthComment 取消点赞评论
func (h *Handler) TeacherUnlikeGrowthComment(c *gin.Context) {
	tc, ok := h.teacherPortalContext(c)
	if !ok {
		return
	}
	id, ok := teacherPortalID(c)
	if !ok {
		return
	}
	data, err := h.teacherPortalSvc.UnlikeGrowthComment(c.Request.Context(), tc, id)
	if err != nil {
		teacherPortalErr(c, err, "取消点赞失败")
		return
	}
	response.OK(c, data)
}

func (h *Handler) TeacherGrowthLikes(c *gin.Context) {
	tc, ok := h.teacherPortalContext(c)
	if !ok {
		return
	}
	id, ok := teacherPortalID(c)
	if !ok {
		return
	}
	data, err := h.teacherPortalSvc.GrowthLikes(c.Request.Context(), tc, id)
	if err != nil {
		teacherPortalErr(c, err, "获取点赞失败")
		return
	}
	response.OK(c, data)
}

func (h *Handler) TeacherGrowthRelatedStudents(c *gin.Context) {
	tc, ok := h.teacherPortalContext(c)
	if !ok {
		return
	}
	id, ok := teacherPortalID(c)
	if !ok {
		return
	}
	data, err := h.teacherPortalSvc.GrowthRelatedStudents(c.Request.Context(), tc, id)
	if err != nil {
		teacherPortalErr(c, err, "获取关联学生失败")
		return
	}
	response.OK(c, data)
}

func (h *Handler) TeacherGrowthMediaUpload(c *gin.Context) {
	tc, ok := h.teacherPortalContext(c)
	if !ok {
		return
	}
	var req service.TeacherMediaInput
	if err := c.ShouldBindJSON(&req); err != nil {
		response.ErrValidation(c, err.Error())
		return
	}
	data, err := h.teacherPortalSvc.CreateGrowthMedia(c.Request.Context(), tc, req)
	if err != nil {
		teacherPortalErr(c, err, "保存媒体失败")
		return
	}
	response.Created(c, data)
}

func (h *Handler) TeacherPickupOverview(c *gin.Context) {
	tc, ok := h.teacherPortalContext(c)
	if !ok {
		return
	}
	data, err := h.teacherPortalSvc.PickupOverview(c.Request.Context(), tc)
	if err != nil {
		teacherPortalErr(c, err, "获取接送概览失败")
		return
	}
	response.OK(c, data)
}

func (h *Handler) TeacherPickupStudents(c *gin.Context) {
	tc, ok := h.teacherPortalContext(c)
	if !ok {
		return
	}
	status := c.Query("status")
	data, err := h.teacherPortalSvc.PickupStudents(c.Request.Context(), tc, status)
	if err != nil {
		teacherPortalErr(c, err, "获取接送学生失败")
		return
	}
	response.OK(c, data)
}

func (h *Handler) TeacherPickupScan(c *gin.Context) {
	h.teacherPickupCreate(c, domain.PickupMethodScan)
}

func (h *Handler) TeacherPickupManual(c *gin.Context) {
	h.teacherPickupCreate(c, domain.PickupMethodManual)
}

func (h *Handler) TeacherPickupVerify(c *gin.Context) {
	tc, ok := h.teacherPortalContext(c)
	if !ok {
		return
	}
	var req service.TeacherPickupVerifyInput
	if err := c.ShouldBindJSON(&req); err != nil {
		response.ErrValidation(c, err.Error())
		return
	}
	data, err := h.teacherPortalSvc.VerifyPickup(c.Request.Context(), tc, req)
	if err != nil {
		teacherPickupVerificationErr(c, err, "核验接送码失败")
		return
	}
	response.Created(c, data)
}

func (h *Handler) TeacherPickupConfirm(c *gin.Context) {
	tc, ok := h.teacherPortalContext(c)
	if !ok {
		return
	}
	var req service.TeacherPickupConfirmInput
	if err := c.ShouldBindJSON(&req); err != nil {
		response.ErrValidation(c, err.Error())
		return
	}
	data, err := h.teacherPortalSvc.ConfirmPickup(c.Request.Context(), tc, req)
	if err != nil {
		teacherPickupVerificationErr(c, err, "确认接送失败")
		return
	}
	response.OK(c, data)
}

func (h *Handler) TeacherPickupVerificationCancel(c *gin.Context) {
	tc, ok := h.teacherPortalContext(c)
	if !ok {
		return
	}
	id, ok := teacherPortalID(c)
	if !ok {
		return
	}
	data, err := h.teacherPortalSvc.CancelPickupVerification(c.Request.Context(), tc, id)
	if err != nil {
		teacherPickupVerificationErr(c, err, "取消核验失败")
		return
	}
	response.OK(c, data)
}

func (h *Handler) teacherPickupCreate(c *gin.Context, method domain.PickupMethod) {
	tc, ok := h.teacherPortalContext(c)
	if !ok {
		return
	}
	var req service.TeacherPickupInput
	if err := c.ShouldBindJSON(&req); err != nil {
		response.ErrValidation(c, err.Error())
		return
	}
	data, err := h.teacherPortalSvc.CreatePickupRecord(c.Request.Context(), tc, req, method)
	if err != nil {
		teacherPortalErr(c, err, "登记接送失败")
		return
	}
	response.Created(c, data)
}

func (h *Handler) TeacherPickupRecords(c *gin.Context) {
	tc, ok := h.teacherPortalContext(c)
	if !ok {
		return
	}
	page, pageSize := teacherPortalPage(c)
	date := c.Query("date")
	studentID, _ := strconv.ParseUint(c.Query("student_id"), 10, 64)
	var sidPtr *uint64
	if studentID > 0 {
		sidPtr = &studentID
	}
	data, err := h.teacherPortalSvc.PickupRecords(c.Request.Context(), tc, page, pageSize, date, sidPtr)
	if err != nil {
		teacherPortalErr(c, err, "获取接送记录失败")
		return
	}
	response.OK(c, data)
}

func (h *Handler) TeacherPickupRecord(c *gin.Context) {
	tc, ok := h.teacherPortalContext(c)
	if !ok {
		return
	}
	id, ok := teacherPortalID(c)
	if !ok {
		return
	}
	data, err := h.teacherPortalSvc.PickupRecord(c.Request.Context(), tc, id)
	if err != nil {
		teacherPortalErr(c, err, "获取接送记录详情失败")
		return
	}
	response.OK(c, data)
}

type teacherAbnormalReq struct {
	IsAbnormal     *bool  `json:"is_abnormal"`
	AbnormalReason string `json:"abnormal_reason"`
}

func (h *Handler) TeacherPickupAbnormal(c *gin.Context) {
	tc, ok := h.teacherPortalContext(c)
	if !ok {
		return
	}
	id, ok := teacherPortalID(c)
	if !ok {
		return
	}
	var req teacherAbnormalReq
	_ = c.ShouldBindJSON(&req)
	isAbnormal := true
	if req.IsAbnormal != nil {
		isAbnormal = *req.IsAbnormal
	}
	data, err := h.teacherPortalSvc.MarkPickupAbnormal(c.Request.Context(), tc, id, isAbnormal, req.AbnormalReason)
	if err != nil {
		teacherPortalErr(c, err, "标记异常失败")
		return
	}
	response.OK(c, data)
}

func (h *Handler) TeacherCalendarEvents(c *gin.Context) {
	tc, ok := h.teacherPortalContext(c)
	if !ok {
		return
	}
	data, err := h.teacherPortalSvc.CalendarEvents(c.Request.Context(), tc, c.Query("start"), c.Query("end"))
	if err != nil {
		teacherPortalErr(c, err, "获取日历事件失败")
		return
	}
	response.OK(c, data)
}

func (h *Handler) TeacherGetCalendarEvent(c *gin.Context) {
	tc, ok := h.teacherPortalContext(c)
	if !ok {
		return
	}
	id, ok := teacherPortalID(c)
	if !ok {
		return
	}
	data, err := h.teacherPortalSvc.GetCalendarEvent(c.Request.Context(), tc, id)
	if err != nil {
		teacherPortalErr(c, err, "获取日历事件详情失败")
		return
	}
	response.OK(c, data)
}

func (h *Handler) TeacherCalendarEventsByDate(c *gin.Context) {
	tc, ok := h.teacherPortalContext(c)
	if !ok {
		return
	}
	data, err := h.teacherPortalSvc.CalendarEventsByDate(c.Request.Context(), tc, c.Param("date"))
	if err != nil {
		teacherPortalErr(c, err, "获取当日事件失败")
		return
	}
	response.OK(c, data)
}

func (h *Handler) TeacherCreateCalendarEvent(c *gin.Context) {
	tc, ok := h.teacherPortalContext(c)
	if !ok {
		return
	}
	var req service.TeacherCalendarInput
	if err := c.ShouldBindJSON(&req); err != nil {
		response.ErrValidation(c, err.Error())
		return
	}
	data, err := h.teacherPortalSvc.CreateCalendarEvent(c.Request.Context(), tc, req)
	if err != nil {
		teacherPortalErr(c, err, "创建日历事件失败")
		return
	}
	response.Created(c, data)
}

func (h *Handler) TeacherUpdateCalendarEvent(c *gin.Context) {
	tc, ok := h.teacherPortalContext(c)
	if !ok {
		return
	}
	id, ok := teacherPortalID(c)
	if !ok {
		return
	}
	var req service.TeacherCalendarInput
	if err := c.ShouldBindJSON(&req); err != nil {
		response.ErrValidation(c, err.Error())
		return
	}
	if err := h.teacherPortalSvc.UpdateCalendarEvent(c.Request.Context(), tc, id, req); err != nil {
		teacherPortalErr(c, err, "更新日历事件失败")
		return
	}
	response.OK(c, map[string]any{"id": id})
}

func (h *Handler) TeacherDeleteCalendarEvent(c *gin.Context) {
	tc, ok := h.teacherPortalContext(c)
	if !ok {
		return
	}
	id, ok := teacherPortalID(c)
	if !ok {
		return
	}
	if err := h.teacherPortalSvc.DeleteCalendarEvent(c.Request.Context(), tc, id); err != nil {
		teacherPortalErr(c, err, "删除日历事件失败")
		return
	}
	response.OK(c, map[string]any{"id": id})
}

func (h *Handler) TeacherCalendarDots(c *gin.Context) {
	tc, ok := h.teacherPortalContext(c)
	if !ok {
		return
	}
	data, err := h.teacherPortalSvc.CalendarDots(c.Request.Context(), tc, c.Query("start"), c.Query("end"))
	if err != nil {
		teacherPortalErr(c, err, "获取日历标记失败")
		return
	}
	response.OK(c, data)
}

func (h *Handler) TeacherClassInfo(c *gin.Context) {
	tc, ok := h.teacherPortalContext(c)
	if !ok {
		return
	}
	data, err := h.teacherPortalSvc.ClassInfo(c.Request.Context(), tc)
	if err != nil {
		teacherPortalErr(c, err, "获取班级信息失败")
		return
	}
	response.OK(c, data)
}

func (h *Handler) TeacherClassList(c *gin.Context) {
	tc, ok := h.teacherPortalContext(c)
	if !ok {
		return
	}
	data, err := h.teacherPortalSvc.ListTeacherClasses(c.Request.Context(), tc)
	if err != nil {
		teacherPortalErr(c, err, "获取班级列表失败")
		return
	}
	response.OK(c, data)
}

func (h *Handler) TeacherClassStudents(c *gin.Context) {
	tc, ok := h.teacherPortalContext(c)
	if !ok {
		return
	}
	data, err := h.teacherPortalSvc.ClassStudents(c.Request.Context(), tc)
	if err != nil {
		teacherPortalErr(c, err, "获取班级学生失败")
		return
	}
	response.OK(c, data)
}

// TeacherPresentStudents 当日到场学生（D11）：全班点名/大合影「全班」一键的前置名单。
// 口径：本班在读 ∧ 无已批准请假覆盖当日 ∧ 无考勤缺席；无请假/考勤数据时保守全员。
func (h *Handler) TeacherPresentStudents(c *gin.Context) {
	tc, ok := h.teacherPortalContext(c)
	if !ok {
		return
	}
	data, err := h.teacherPortalSvc.PresentStudents(c.Request.Context(), tc, c.Query("date"))
	if err != nil {
		teacherPortalErr(c, err, "获取当日到场学生失败")
		return
	}
	response.OK(c, data)
}

func (h *Handler) TeacherClassStudent(c *gin.Context) {
	tc, ok := h.teacherPortalContext(c)
	if !ok {
		return
	}
	id, ok := teacherPortalID(c)
	if !ok {
		return
	}
	data, err := h.teacherPortalSvc.ClassStudent(c.Request.Context(), tc, id)
	if err != nil {
		teacherPortalErr(c, err, "获取学生详情失败")
		return
	}
	response.OK(c, data)
}

func (h *Handler) TeacherListTasks(c *gin.Context) {
	tc, ok := h.teacherPortalContext(c)
	if !ok {
		return
	}
	page, pageSize := teacherPortalPage(c)
	// filter=all|active|pending|todo|ended|completed；旧 status=active|ended 仍兼容。
	// record_only=true 供 C5 A 页面隐藏 legacy，默认 false 保持旧客户端行为。
	data, err := h.teacherPortalSvc.ListTasksFiltered(c.Request.Context(), tc, page, pageSize,
		teacherTaskListFilter(c), teacherTaskListRecordOnly(c))
	if err != nil {
		teacherPortalErr(c, err, "获取亲子任务失败")
		return
	}
	response.OK(c, data)
}

func (h *Handler) TeacherCreateTask(c *gin.Context) {
	tc, ok := h.teacherPortalContext(c)
	if !ok {
		return
	}
	var req service.TeacherTaskInput
	if err := c.ShouldBindJSON(&req); err != nil {
		response.ErrValidation(c, err.Error())
		return
	}
	data, err := h.teacherPortalSvc.CreateTask(c.Request.Context(), tc, req)
	if err != nil {
		teacherPortalErr(c, err, "创建亲子任务失败")
		return
	}
	response.Created(c, data)
}

func (h *Handler) TeacherUpdateTask(c *gin.Context) {
	tc, ok := h.teacherPortalContext(c)
	if !ok {
		return
	}
	id, ok := teacherPortalID(c)
	if !ok {
		return
	}
	var req service.UpdateTeacherTaskInput
	if err := c.ShouldBindJSON(&req); err != nil {
		response.ErrValidation(c, err.Error())
		return
	}
	if err := h.teacherPortalSvc.UpdateTask(c.Request.Context(), tc, id, req); err != nil {
		teacherPortalErr(c, err, "更新亲子任务失败")
		return
	}
	response.OK(c, map[string]any{"id": id})
}

// TeacherGetClassStarJar GET /teacher/class/star-jar
// 班级来自登录态（tc.ClassID），不接受 query 里的班级，避免老师读别的班配置。
// 老师端响应比管理端多 stars / progress / over_goal（C-4）：目标与星数必须来自
// 同一次 term 解析，否则学期边界会读到两套 term。
func (h *Handler) TeacherGetClassStarJar(c *gin.Context) {
	tc, ok := h.teacherPortalContext(c)
	if !ok {
		return
	}
	data, err := h.taskSvc.GetClassStarJarWithProgress(c.Request.Context(), tc.KindergartenID, tc.ClassID)
	if err != nil {
		writeTaskError(c, err, "获取班级星星罐失败")
		return
	}
	response.OK(c, data)
}

// TeacherSetClassStarJar PUT /teacher/class/star-jar
func (h *Handler) TeacherSetClassStarJar(c *gin.Context) {
	tc, ok := h.teacherPortalContext(c)
	if !ok {
		return
	}
	var req struct {
		Goal int `json:"goal"`
	}
	if err := c.ShouldBindJSON(&req); err != nil {
		response.ErrValidation(c, err.Error())
		return
	}
	data, err := h.taskSvc.SetClassStarJar(c.Request.Context(), tc.KindergartenID, tc.ClassID, tc.UserID,
		req.Goal, c.ClientIP(), c.GetHeader("User-Agent"))
	if err != nil {
		writeTaskError(c, err, "设置班级星星罐失败")
		return
	}
	response.OK(c, data)
}

func (h *Handler) TeacherDeleteTask(c *gin.Context) {
	tc, ok := h.teacherPortalContext(c)
	if !ok {
		return
	}
	id, ok := teacherPortalID(c)
	if !ok {
		return
	}
	if err := h.teacherPortalSvc.DeleteTask(c.Request.Context(), tc, id); err != nil {
		teacherPortalErr(c, err, "删除亲子任务失败")
		return
	}
	response.OK(c, map[string]any{"id": id})
}

func (h *Handler) TeacherGetTask(c *gin.Context) {
	tc, ok := h.teacherPortalContext(c)
	if !ok {
		return
	}
	id, ok := teacherPortalID(c)
	if !ok {
		return
	}
	data, err := h.teacherPortalSvc.GetTask(c.Request.Context(), tc, id)
	if err != nil {
		teacherPortalErr(c, err, "获取任务详情失败")
		return
	}
	response.OK(c, data)
}

// TeacherGetTaskDetail 在一次一致性读中返回任务、统计与提交队列。
func (h *Handler) TeacherGetTaskDetail(c *gin.Context) {
	tc, ok := h.teacherPortalContext(c)
	if !ok {
		return
	}
	id, ok := teacherPortalID(c)
	if !ok {
		return
	}
	data, err := h.teacherPortalSvc.TaskDetail(c.Request.Context(), tc, id, c.Query("status"))
	if err != nil {
		teacherPortalErr(c, err, "获取任务详情失败")
		return
	}
	response.OK(c, data)
}

// TeacherGetTaskShareCard 生成家长端任务小程序码（5.4）。
// 必须用家长端凭据生成，否则家长扫码会进老师端。
func (h *Handler) TeacherGetTaskShareCard(c *gin.Context) {
	c.Header("Cache-Control", "private, no-store")
	tc, ok := h.teacherPortalContext(c)
	if !ok {
		return
	}
	id, ok := teacherPortalID(c)
	if !ok {
		return
	}
	data, err := h.teacherSvc.GenerateTaskShareCard(c.Request.Context(), tc.KindergartenID, tc.ClassID, id)
	if err != nil {
		if errors.Is(err, service.ErrDedicatedContactReview) {
			response.ErrConflict(c, "请联系园方核实家长端小程序配置")
			return
		}
		if service.IsNotFound(err) {
			response.ErrNotFound(c, "任务不存在")
			return
		}
		// 不能静默：凭据缺失、版本配置非法、微信接口失败都要在服务端留痕，否则线上只能看到 500。
		log.L(c.Request.Context()).Error("teacher task share-card failed", "task", id, "err", err)
		if errors.Is(err, auth.ErrInvalidCodeEnvVersion) {
			response.ErrInternal(c, "小程序码版本配置非法：wechat.code_env_version 只能是 release/trial/develop")
			return
		}
		response.ErrInternal(c, "生成家长端小程序码失败，请检查家长端微信配置")
		return
	}
	response.OK(c, data)
}

func (h *Handler) TeacherTaskStats(c *gin.Context) {
	tc, ok := h.teacherPortalContext(c)
	if !ok {
		return
	}
	id, ok := teacherPortalID(c)
	if !ok {
		return
	}
	data, err := h.teacherPortalSvc.TaskStats(c.Request.Context(), tc, id)
	if err != nil {
		teacherPortalErr(c, err, "获取任务统计失败")
		return
	}
	response.OK(c, data)
}

func (h *Handler) TeacherTaskFeedbackSummary(c *gin.Context) {
	tc, ok := h.teacherPortalContext(c)
	if !ok {
		return
	}
	id, ok := teacherPortalID(c)
	if !ok {
		return
	}
	data, err := h.teacherPortalSvc.TaskFeedbackSummary(c.Request.Context(), tc, id)
	if err != nil {
		teacherPortalErr(c, err, "获取反馈汇总失败")
		return
	}
	response.OK(c, data)
}

func (h *Handler) TeacherTaskCheckins(c *gin.Context) {
	tc, ok := h.teacherPortalContext(c)
	if !ok {
		return
	}
	id, ok := teacherPortalID(c)
	if !ok {
		return
	}
	data, err := h.teacherPortalSvc.TaskCheckins(c.Request.Context(), tc, id, c.Query("status"))
	if err != nil {
		teacherPortalErr(c, err, "获取任务打卡失败")
		return
	}
	response.OK(c, data)
}

func teacherTaskCheckinHistoryErr(c *gin.Context, err error) {
	if writeDirectoryError(c, err) {
		return
	}
	switch {
	case errors.Is(err, service.ErrTeacherNotFound):
		response.ErrNotFound(c, "提交或任务不存在")
	case errors.Is(err, service.ErrTeacherForbidden):
		response.ErrForbidden(c, "无权查看该提交历史")
	case errors.Is(err, service.ErrTeacherInvalidParams):
		response.ErrValidation(c, "请求参数无效")
	default:
		log.L(c.Request.Context()).Error("teacher task checkin history read failed", "err", err)
		response.ErrInternal(c, "获取提交历史失败")
	}
}

func (h *Handler) TeacherTaskCheckinHistory(c *gin.Context) {
	tc, ok := h.teacherPortalContext(c)
	if !ok {
		return
	}
	taskID, ok := teacherPortalID(c)
	if !ok {
		return
	}
	checkinID, err := strconv.ParseUint(c.Param("checkin_id"), 10, 64)
	if err != nil || checkinID == 0 {
		response.ErrValidation(c, "无效的提交 ID")
		return
	}
	page, pageSize := teacherTaskCheckinHistoryPage(c)
	data, err := h.teacherPortalSvc.ListCheckinRevisionHistory(c.Request.Context(), tc, taskID, checkinID, pagination.Query{
		Page: page, PageSize: pageSize,
	})
	if err != nil {
		teacherTaskCheckinHistoryErr(c, err)
		return
	}
	response.OK(c, data)
}

func (h *Handler) TeacherRespondTask(c *gin.Context) {
	tc, ok := h.teacherPortalContext(c)
	if !ok {
		return
	}
	taskID, ok := teacherPortalID(c)
	if !ok {
		return
	}
	checkinID, err := strconv.ParseUint(c.Param("checkin_id"), 10, 64)
	if err != nil || checkinID == 0 {
		response.ErrValidation(c, "无效的提交 ID")
		return
	}
	var req struct {
		Ritual      string `json:"ritual"`
		StickerKey  string `json:"sticker_key"`
		Content     string `json:"content"`
		MediaFileID uint64 `json:"media_file_id"`
	}
	if err := c.ShouldBindJSON(&req); err != nil {
		response.ErrValidation(c, err.Error())
		return
	}
	data, err := h.teacherPortalSvc.RespondTask(c.Request.Context(), tc, taskID, checkinID, req.Ritual, req.StickerKey, req.Content, req.MediaFileID)
	if err != nil {
		teacherPortalErr(c, err, "回应任务失败")
		return
	}
	response.Created(c, data)
}

func (h *Handler) TeacherBatchRespondTask(c *gin.Context) {
	tc, ok := h.teacherPortalContext(c)
	if !ok {
		return
	}
	taskID, ok := teacherPortalID(c)
	if !ok {
		return
	}
	var req struct {
		Ritual      string `json:"ritual"`
		StickerKey  string `json:"sticker_key"`
		Content     string `json:"content"`
		MediaFileID uint64 `json:"media_file_id"`
	}
	if err := c.ShouldBindJSON(&req); err != nil {
		response.ErrValidation(c, err.Error())
		return
	}
	data, err := h.teacherPortalSvc.BatchRespondTask(c.Request.Context(), tc, taskID, req.Ritual, req.StickerKey, req.Content, req.MediaFileID)
	if err != nil {
		teacherPortalErr(c, err, "批量回应任务失败")
		return
	}
	// id=0 表示本周期没有待回应、未创建任何回应：按空操作返回 200，而不是 201 Created。
	if id, _ := data["id"].(uint64); id == 0 {
		response.OK(c, data)
		return
	}
	response.Created(c, data)
}

// TeacherListMessages 老师端消息聚合列表（通知 + 审批 + 系统消息）
func (h *Handler) TeacherListMessages(c *gin.Context) {
	tc, ok := h.teacherPortalContext(c)
	if !ok {
		return
	}
	page, pageSize := teacherPortalPage(c)
	data, err := h.teacherPortalSvc.ListTeacherMessages(c.Request.Context(), tc, page, pageSize)
	if err != nil {
		teacherPortalErr(c, err, "获取消息列表失败")
		return
	}
	response.OK(c, data)
}

// TeacherMarkMessageRead PUT /teacher/messages/:id/read?type=notice|leave|system
// :id 的含义随 type 变化：notice/leave 用业务记录 id，system 用 messages.id（见契约）。
func (h *Handler) TeacherMarkMessageRead(c *gin.Context) {
	tc, ok := h.teacherPortalContext(c)
	if !ok {
		return
	}
	id, ok := teacherPortalID(c)
	if !ok {
		return
	}
	msgType := strings.TrimSpace(c.Query("type"))
	if msgType == "" {
		response.ErrValidation(c, "缺少消息类型")
		return
	}
	data, err := h.teacherPortalSvc.MarkTeacherMessageRead(c.Request.Context(), tc, msgType, id)
	if err != nil {
		teacherPortalErr(c, err, "标记已读失败")
		return
	}
	response.OK(c, data)
}

// TeacherMarkAllMessagesRead PUT /teacher/messages/read-all
// 作用域是全量（不是当前分类），与设计稿「全部已读」一致。
func (h *Handler) TeacherMarkAllMessagesRead(c *gin.Context) {
	tc, ok := h.teacherPortalContext(c)
	if !ok {
		return
	}
	marked, err := h.teacherPortalSvc.MarkAllTeacherMessagesRead(c.Request.Context(), tc)
	if err != nil {
		teacherPortalErr(c, err, "全部标记已读失败")
		return
	}
	response.OK(c, map[string]any{"marked_count": marked})
}

// TeacherGrowthLike 点赞成长记录
func (h *Handler) TeacherGrowthLike(c *gin.Context) {
	tc, ok := h.teacherPortalContext(c)
	if !ok {
		return
	}
	id, ok2 := teacherPortalID(c)
	if !ok2 {
		return
	}
	data, err := h.teacherPortalSvc.LikeGrowth(c.Request.Context(), tc, id)
	if err != nil {
		teacherPortalErr(c, err, "点赞失败")
		return
	}
	response.OK(c, data)
}

// TeacherGrowthUnlike 取消点赞
func (h *Handler) TeacherGrowthUnlike(c *gin.Context) {
	tc, ok := h.teacherPortalContext(c)
	if !ok {
		return
	}
	id, ok2 := teacherPortalID(c)
	if !ok2 {
		return
	}
	data, err := h.teacherPortalSvc.UnlikeGrowth(c.Request.Context(), tc, id)
	if err != nil {
		teacherPortalErr(c, err, "取消点赞失败")
		return
	}
	response.OK(c, data)
}

// TeacherPickupAuthApprove 审核通过授权接送人。
func (h *Handler) TeacherPickupAuthApprove(c *gin.Context) {
	tc, ok := h.teacherPortalContext(c)
	if !ok {
		return
	}
	id, ok2 := teacherPortalID(c)
	if !ok2 {
		return
	}
	data, err := h.teacherPortalSvc.AuditPickupAuth(c.Request.Context(), tc, id, true, "")
	if err != nil {
		teacherPortalErr(c, err, "审核授权失败")
		return
	}
	response.OK(c, data)
}

// TeacherPickupAuthReject 拒绝授权接送人。
func (h *Handler) TeacherPickupAuthReject(c *gin.Context) {
	tc, ok := h.teacherPortalContext(c)
	if !ok {
		return
	}
	id, ok2 := teacherPortalID(c)
	if !ok2 {
		return
	}
	data, err := h.teacherPortalSvc.AuditPickupAuth(c.Request.Context(), tc, id, false, "")
	if err != nil {
		teacherPortalErr(c, err, "审核授权失败")
		return
	}
	response.OK(c, data)
}

// TeacherPickupNotifyOverdue 一键通知滞留儿童家长（本次契约变更新增）。
//
// 限本班学生；非滞留状态拒绝。重复触发每次留痕。
type teacherNotifyOverdueReq struct {
	StudentID uint64 `json:"student_id"`
}

func (h *Handler) TeacherPickupNotifyOverdue(c *gin.Context) {
	tc, ok := h.teacherPortalContext(c)
	if !ok {
		return
	}
	var req teacherNotifyOverdueReq
	if err := c.ShouldBindJSON(&req); err != nil {
		response.ErrValidation(c, err.Error())
		return
	}
	data, err := h.teacherPortalSvc.NotifyOverdueParents(c.Request.Context(), tc, req.StudentID)
	if err != nil {
		teacherPortalErr(c, err, "一键通知失败")
		return
	}
	response.OK(c, data)
}

// TeacherPickupStudentAuthPersons 按学生查有效授权接送人（手动登记选人用）
func (h *Handler) TeacherPickupStudentAuthPersons(c *gin.Context) {
	tc, ok := h.teacherPortalContext(c)
	if !ok {
		return
	}
	studentID, err := strconv.ParseUint(c.Param("id"), 10, 64)
	if err != nil || studentID == 0 {
		response.ErrValidation(c, "无效的学生 ID")
		return
	}
	data, err := h.teacherPortalSvc.StudentAuthorizedPersons(c.Request.Context(), tc, studentID)
	if err != nil {
		teacherPortalErr(c, err, "获取授权接送人失败")
		return
	}
	response.OK(c, data)
}

// TeacherAlbumStats GET /teacher/albums/stats 相册统计卡
func (h *Handler) TeacherAlbumStats(c *gin.Context) {
	tc, ok := h.teacherPortalContext(c)
	if !ok {
		return
	}
	data, err := h.teacherPortalSvc.AlbumStats(c.Request.Context(), tc)
	if err != nil {
		teacherPortalErr(c, err, "获取相册统计失败")
		return
	}
	response.OK(c, data)
}

// TeacherListAlbums GET /teacher/albums?category&status&page&page_size
// status 可选：draft/published/unpublished；不传返回全部状态（老师端管理视图）。
func (h *Handler) TeacherListAlbums(c *gin.Context) {
	tc, ok := h.teacherPortalContext(c)
	if !ok {
		return
	}
	page, pageSize := teacherPortalPage(c)
	data, err := h.teacherPortalSvc.ListAlbums(c.Request.Context(), tc, c.Query("category"), c.Query("status"), page, pageSize)
	if err != nil {
		teacherPortalErr(c, err, "获取相册列表失败")
		return
	}
	response.OK(c, data)
}

// TeacherGetAlbum GET /teacher/albums/:id 相册详情（含照片列表）
func (h *Handler) TeacherGetAlbum(c *gin.Context) {
	tc, ok := h.teacherPortalContext(c)
	if !ok {
		return
	}
	id, ok := teacherPortalID(c)
	if !ok {
		return
	}
	data, err := h.teacherPortalSvc.GetAlbum(c.Request.Context(), tc, id)
	if err != nil {
		teacherPortalErr(c, err, "获取相册详情失败")
		return
	}
	response.OK(c, data)
}

// TeacherCreateAlbum POST /teacher/albums 创建相册草稿（关联已上传照片）
func (h *Handler) TeacherCreateAlbum(c *gin.Context) {
	tc, ok := h.teacherPortalContext(c)
	if !ok {
		return
	}
	var req service.TeacherAlbumInput
	if err := c.ShouldBindJSON(&req); err != nil {
		response.ErrValidation(c, err.Error())
		return
	}
	data, err := h.teacherPortalSvc.CreateAlbum(c.Request.Context(), tc, req)
	if err != nil {
		teacherPortalErr(c, err, "创建相册失败")
		return
	}
	response.Created(c, data)
}

// TeacherUpdateAlbum PUT /teacher/albums/:id 编辑相册（标题/分类/日期/照片/参与者）
func (h *Handler) TeacherUpdateAlbum(c *gin.Context) {
	tc, ok := h.teacherPortalContext(c)
	if !ok {
		return
	}
	id, ok := teacherPortalID(c)
	if !ok {
		return
	}
	var req service.TeacherAlbumInput
	if err := c.ShouldBindJSON(&req); err != nil {
		response.ErrValidation(c, err.Error())
		return
	}
	data, err := h.teacherPortalSvc.UpdateAlbum(c.Request.Context(), tc, id, req)
	if err != nil {
		teacherPortalErr(c, err, "编辑相册失败")
		return
	}
	response.OK(c, data)
}

// TeacherPublishAlbum POST /teacher/albums/:id/publish 发布草稿（或重新上架）
func (h *Handler) TeacherPublishAlbum(c *gin.Context) {
	tc, ok := h.teacherPortalContext(c)
	if !ok {
		return
	}
	id, ok := teacherPortalID(c)
	if !ok {
		return
	}
	data, err := h.teacherPortalSvc.PublishAlbum(c.Request.Context(), tc, id)
	if err != nil {
		teacherPortalErr(c, err, "发布相册失败")
		return
	}
	response.OK(c, data)
}

// TeacherUnpublishAlbum POST /teacher/albums/:id/unpublish 下架已发布相册
func (h *Handler) TeacherUnpublishAlbum(c *gin.Context) {
	tc, ok := h.teacherPortalContext(c)
	if !ok {
		return
	}
	id, ok := teacherPortalID(c)
	if !ok {
		return
	}
	data, err := h.teacherPortalSvc.UnpublishAlbum(c.Request.Context(), tc, id)
	if err != nil {
		teacherPortalErr(c, err, "下架相册失败")
		return
	}
	response.OK(c, data)
}

// TeacherDeleteAlbum DELETE /teacher/albums/:id 软删相册
func (h *Handler) TeacherDeleteAlbum(c *gin.Context) {
	tc, ok := h.teacherPortalContext(c)
	if !ok {
		return
	}
	id, ok := teacherPortalID(c)
	if !ok {
		return
	}
	data, err := h.teacherPortalSvc.DeleteAlbum(c.Request.Context(), tc, id)
	if err != nil {
		teacherPortalErr(c, err, "删除相册失败")
		return
	}
	response.OK(c, data)
}
