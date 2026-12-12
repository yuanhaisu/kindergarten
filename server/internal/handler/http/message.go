package handler

import (
	"errors"
	"io"
	"net/http"
	"strconv"

	"github.com/gin-gonic/gin"

	"kindergarten-server/internal/auth"
	"kindergarten-server/internal/domain"
	"kindergarten-server/internal/middleware"
	"kindergarten-server/internal/service"
	"kindergarten-server/pkg/log"
	"kindergarten-server/pkg/response"
)

func claimsHasRole(claims *auth.AccessClaims, role string) bool {
	if claims == nil {
		return false
	}
	for _, candidate := range claims.Roles {
		if candidate == role {
			return true
		}
	}
	return false
}

// messageRequestScope 统一解析五个消息端点的当前孩子作用域。家长端显式孩子永不回退；
// 其他端没有当前孩子，只能读取真正 global 消息。
func (h *Handler) messageRequestScope(c *gin.Context) (domain.MessageScope, bool) {
	claims := middleware.GetClaims(c)
	if claims == nil || middleware.GetUserID(c) == 0 {
		response.ErrUnauthorized(c, "未认证")
		return domain.MessageScope{}, false
	}
	kindergartenID := middleware.GetKindergartenID(c)
	if kindergartenID == 0 {
		response.ErrValidation(c, "缺少当前园所上下文")
		return domain.MessageScope{}, false
	}

	scope := domain.MessageScope{KindergartenID: kindergartenID}
	if !claimsHasRole(claims, "parent") {
		if c.Query("student_id") != "" {
			response.ErrValidation(c, "当前端不支持孩子消息作用域")
			return domain.MessageScope{}, false
		}
		return scope, true
	}
	if h.parentPortalSvc == nil {
		log.L(c.Request.Context()).Error("message scope: parent portal service is not wired")
		response.ErrInternal(c, "消息服务暂不可用")
		return domain.MessageScope{}, false
	}

	var studentID *uint64
	if raw := c.Query("student_id"); raw != "" {
		id, err := strconv.ParseUint(raw, 10, 64)
		if err != nil || id == 0 {
			response.ErrValidation(c, "无效的孩子 ID")
			return domain.MessageScope{}, false
		}
		studentID = &id
	}
	pc, err := h.parentPortalSvc.ResolveStudentProfileContext(
		c.Request.Context(), middleware.GetUserID(c), kindergartenID, studentID,
	)
	if err != nil {
		switch {
		case errors.Is(err, service.ErrParentInvalidParams):
			response.Err(c, http.StatusUnprocessableEntity, 40001, "请选择有效的孩子")
		case errors.Is(err, service.ErrParentForbidden), errors.Is(err, service.ErrParentContext):
			response.ErrForbidden(c, "无权查看该孩子的消息")
		default:
			log.L(c.Request.Context()).Error("message scope resolve failed",
				"user_id", middleware.GetUserID(c), "kindergarten_id", kindergartenID, "error", err)
			response.ErrInternal(c, "孩子信息加载失败")
		}
		return domain.MessageScope{}, false
	}
	if pc == nil || pc.CurrentStudent == nil {
		response.ErrValidation(c, "请选择有效的孩子")
		return domain.MessageScope{}, false
	}
	scope.StudentID = pc.CurrentStudent.ID
	scope.RequireChild = true
	return scope, true
}

func (h *Handler) ListMessages(c *gin.Context) {
	scope, ok := h.messageRequestScope(c)
	if !ok {
		return
	}

	msgType := c.Query("type")
	page, _ := strconv.Atoi(c.DefaultQuery("page", "1"))
	pageSize, _ := strconv.Atoi(c.DefaultQuery("page_size", "20"))

	var isRead *bool
	if v := c.Query("is_read"); v != "" {
		if v != "true" && v != "false" {
			response.ErrValidation(c, "无效的 is_read 参数")
			return
		}
		b := v == "true"
		isRead = &b
	}

	result, err := h.msgSvc.List(c.Request.Context(), middleware.GetUserID(c), scope, msgType, isRead, page, pageSize)
	if err != nil {
		if errors.Is(err, service.ErrMessageType) {
			response.ErrValidation(c, "无效的消息类型")
			return
		}
		log.L(c.Request.Context()).Error("list messages failed", "user_id", middleware.GetUserID(c), "error", err)
		response.ErrInternal(c, "获取消息列表失败")
		return
	}

	response.OK(c, result)
}

func (h *Handler) GetMessage(c *gin.Context) {
	scope, ok := h.messageRequestScope(c)
	if !ok {
		return
	}
	msgID, err := strconv.ParseUint(c.Param("id"), 10, 64)
	if err != nil || msgID == 0 {
		response.ErrValidation(c, "无效的消息 ID")
		return
	}

	item, err := h.msgSvc.Get(c.Request.Context(), msgID, middleware.GetUserID(c), scope)
	if err != nil {
		log.L(c.Request.Context()).Error("get message failed", "user_id", middleware.GetUserID(c), "message_id", msgID, "error", err)
		response.ErrInternal(c, "获取消息详情失败")
		return
	}
	if item == nil {
		response.ErrNotFound(c, "消息不存在")
		return
	}
	response.OK(c, item)
}

func (h *Handler) UnreadCount(c *gin.Context) {
	scope, ok := h.messageRequestScope(c)
	if !ok {
		return
	}

	result, err := h.msgSvc.UnreadCount(c.Request.Context(), middleware.GetUserID(c), scope)
	if err != nil {
		log.L(c.Request.Context()).Error("count unread messages failed", "user_id", middleware.GetUserID(c), "error", err)
		response.ErrInternal(c, "获取未读消息数失败")
		return
	}

	response.OK(c, result)
}

func (h *Handler) MarkMessageRead(c *gin.Context) {
	scope, ok := h.messageRequestScope(c)
	if !ok {
		return
	}
	msgID, err := strconv.ParseUint(c.Param("id"), 10, 64)
	if err != nil || msgID == 0 {
		response.ErrValidation(c, "无效的消息 ID")
		return
	}

	result, err := h.msgSvc.MarkRead(c.Request.Context(), msgID, middleware.GetUserID(c), scope)
	if err != nil {
		log.L(c.Request.Context()).Error("mark message read failed", "user_id", middleware.GetUserID(c), "message_id", msgID, "error", err)
		response.ErrInternal(c, "标记已读失败")
		return
	}
	if result == nil {
		response.ErrNotFound(c, "消息不存在")
		return
	}

	response.OK(c, result)
}

type markAllReadReq struct {
	Type  string                  `json:"type"`
	Scope domain.MessageReadScope `json:"scope"`
}

func (h *Handler) MarkAllRead(c *gin.Context) {
	scope, ok := h.messageRequestScope(c)
	if !ok {
		return
	}

	var req markAllReadReq
	if err := c.ShouldBindJSON(&req); err != nil && !errors.Is(err, io.EOF) {
		response.ErrValidation(c, "无效的请求参数")
		return
	}

	result, err := h.msgSvc.MarkAllRead(c.Request.Context(), middleware.GetUserID(c), scope, req.Type, req.Scope)
	if err != nil {
		switch {
		case errors.Is(err, service.ErrMessageType):
			response.ErrValidation(c, "无效的消息类型")
		case errors.Is(err, service.ErrMessageReadScope):
			response.ErrValidation(c, "无效的已读作用域")
		default:
			log.L(c.Request.Context()).Error("mark all messages read failed", "user_id", middleware.GetUserID(c), "error", err)
			response.ErrInternal(c, "标记全部已读失败")
		}
		return
	}

	response.OK(c, result)
}
