package handler

import (
	"strconv"

	"github.com/gin-gonic/gin"

	"kindergarten-server/internal/domain"
	"kindergarten-server/internal/middleware"
	"kindergarten-server/internal/service"
	"kindergarten-server/pkg/pagination"
	"kindergarten-server/pkg/redact"
	"kindergarten-server/pkg/response"
)

type listParentsQuery struct {
	Page     int    `form:"page"`
	PageSize int    `form:"page_size"`
	Keyword  string `form:"keyword"`
	ClassID  uint64 `form:"class_id"`
}

func (h *Handler) ListParents(c *gin.Context) {
	c.Header("Cache-Control", "private, no-store")
	kgID := middleware.GetKindergartenID(c)
	if kgID == 0 {
		response.ErrForbidden(c, "未绑定园所，请重新登录")
		return
	}
	var q listParentsQuery
	if err := c.ShouldBindQuery(&q); err != nil {
		response.ErrValidation(c, err.Error())
		return
	}
	var classID *uint64
	if q.ClassID > 0 {
		classID = &q.ClassID
	}
	pq := pagination.Query{Page: q.Page, PageSize: q.PageSize, Keyword: q.Keyword}
	list, total, page, pageSize, err := h.parentSvc.ListParents(c.Request.Context(), kgID, pq, classID, middleware.CanManageParent(c))
	if err != nil {
		if err.Error() == "NO_KINDERGARTEN" {
			response.ErrForbidden(c, "未绑定园所，请重新登录")
			return
		}
		response.ErrInternal(c, "获取家长列表失败")
		return
	}
	response.OKList(c, list, total, page, pageSize)
}

func (h *Handler) GetParent(c *gin.Context) {
	c.Header("Cache-Control", "private, no-store")
	kgID := middleware.GetKindergartenID(c)
	if kgID == 0 {
		response.ErrForbidden(c, "未绑定园所，请重新登录")
		return
	}
	id, err := strconv.ParseUint(c.Param("id"), 10, 64)
	if err != nil || id == 0 {
		response.ErrValidation(c, "无效的家长 ID")
		return
	}
	data, err := h.parentSvc.GetParent(c.Request.Context(), kgID, id)
	if err != nil {
		if err.Error() == "NO_KINDERGARTEN" {
			response.ErrForbidden(c, "未绑定园所，请重新登录")
			return
		}
		if service.IsNotFound(err) {
			response.ErrNotFound(c, "家长不存在")
			return
		}
		response.ErrInternal(c, "获取家长详情失败")
		return
	}
	if data.Contact != nil && !middleware.CanManageParent(c) {
		data.Phone = redact.Phone(data.Phone)
		data.Contact = nil
	}
	response.OK(c, data)
}

func (h *Handler) CreateParent(c *gin.Context) {
	kgID := middleware.GetKindergartenID(c)
	if kgID == 0 {
		response.ErrForbidden(c, "未绑定园所，请重新登录")
		return
	}
	var req service.CreateParentReq
	if err := c.ShouldBindJSON(&req); err != nil {
		response.ErrValidation(c, err.Error())
		return
	}
	uid := middleware.GetUserID(c)
	data, err := h.parentSvc.CreateParent(c.Request.Context(), kgID, uid, req, c.ClientIP(), c.GetHeader("User-Agent"))
	if err != nil {
		if writeRosterError(c, err) {
			return
		}
		if err.Error() == "NO_KINDERGARTEN" {
			response.ErrForbidden(c, "未绑定园所，请重新登录")
			return
		}
		if service.IsParentClientErr(err) {
			response.ErrBadRequest(c, 40040, err.Error())
			return
		}
		response.ErrInternal(c, "添加家长失败")
		return
	}
	response.Created(c, data)
}

func (h *Handler) UpdateParent(c *gin.Context) {
	kgID := middleware.GetKindergartenID(c)
	if kgID == 0 {
		response.ErrForbidden(c, "未绑定园所，请重新登录")
		return
	}
	id, err := strconv.ParseUint(c.Param("id"), 10, 64)
	if err != nil || id == 0 {
		response.ErrValidation(c, "无效的家长 ID")
		return
	}
	var req service.UpdateParentReq
	if err := c.ShouldBindJSON(&req); err != nil {
		response.ErrValidation(c, err.Error())
		return
	}
	uid := middleware.GetUserID(c)
	data, err := h.parentSvc.UpdateParent(c.Request.Context(), kgID, uid, id, req, c.ClientIP(), c.GetHeader("User-Agent"))
	if err != nil {
		if err == service.ErrParentBindingForbidden {
			response.ErrForbidden(c, "监护关系操作权限已变化，请刷新后核对")
			return
		}
		if err == service.ErrParentNicknameRequired {
			response.ErrValidation(c, "请填写家长昵称")
			return
		}
		if writeRosterError(c, err) {
			return
		}
		if err.Error() == "NO_KINDERGARTEN" {
			response.ErrForbidden(c, "未绑定园所，请重新登录")
			return
		}
		if service.IsNotFound(err) {
			response.ErrNotFound(c, "家长不存在")
			return
		}
		if service.IsParentClientErr(err) {
			response.ErrBadRequest(c, 40040, err.Error())
			return
		}
		response.ErrInternal(c, "更新家长失败")
		return
	}
	response.OK(c, data)
}

func (h *Handler) AddParentStudentBinding(c *gin.Context) {
	c.Header("Cache-Control", "private, no-store")
	if !middleware.CanAddParentStudentBinding(c) {
		response.ErrForbidden(c, "需要家长管理和学生查看权限")
		return
	}
	id, ok := parseUserIDParam(c)
	if !ok {
		return
	}
	var req service.AddParentStudentBindingReq
	if c.Request.URL.RawQuery != "" || !readPairRequest(c, &req) {
		response.ErrValidation(c, "请核对家长版本、幼儿、班级及监护关系")
		return
	}
	if err := h.parentSvc.AddStudentBinding(c.Request.Context(), adminSupportActor(c, domain.ClientRoleParent), id, req); err != nil {
		if err == service.ErrParentBindingForbidden {
			response.ErrForbidden(c, "需要家长管理和学生查看权限")
			return
		}
		if err == service.ErrParentBindingInvalid {
			response.ErrValidation(c, "请核对家长版本、幼儿、班级及监护关系")
			return
		}
		supportErr(c, err, "新增监护关系失败")
		return
	}
	response.OK(c, gin.H{})
}

func (h *Handler) UpdateParentStatus(c *gin.Context) {
	kgID := middleware.GetKindergartenID(c)
	if kgID == 0 {
		response.ErrForbidden(c, "未绑定园所，请重新登录")
		return
	}
	id, err := strconv.ParseUint(c.Param("id"), 10, 64)
	if err != nil || id == 0 {
		response.ErrValidation(c, "无效的家长 ID")
		return
	}
	var req service.UpdateParentStatusReq
	if err := c.ShouldBindJSON(&req); err != nil {
		response.ErrValidation(c, err.Error())
		return
	}
	uid := middleware.GetUserID(c)
	data, err := h.parentSvc.UpdateParentStatus(c.Request.Context(), kgID, uid, id, req, c.ClientIP(), c.GetHeader("User-Agent"))
	if err != nil {
		if writeRosterError(c, err) {
			return
		}
		if err.Error() == "NO_KINDERGARTEN" {
			response.ErrForbidden(c, "未绑定园所，请重新登录")
			return
		}
		if service.IsNotFound(err) {
			response.ErrNotFound(c, "家长不存在")
			return
		}
		if service.IsParentClientErr(err) {
			response.ErrBadRequest(c, 40040, err.Error())
			return
		}
		response.ErrInternal(c, "更新家长状态失败")
		return
	}
	response.OK(c, data)
}
