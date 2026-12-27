package handler

import (
	"errors"
	"strconv"
	"strings"

	"github.com/gin-gonic/gin"

	"kindergarten-server/internal/middleware"
	"kindergarten-server/internal/service"
	"kindergarten-server/pkg/response"
)

func (h *Handler) Upload(c *gin.Context) {
	claims := middleware.GetClaims(c)
	if claims == nil {
		response.ErrUnauthorized(c, "未认证")
		return
	}
	uid, _ := strconv.ParseUint(claims.UserID, 10, 64)

	bizType := c.PostForm("biz_type")
	if strings.EqualFold(strings.TrimSpace(bizType), "face") && !h.faceSvc.Enabled() {
		response.ErrForbidden(c, "人脸识别已关闭，不能上传底库照片")
		return
	}
	if bizType == "" {
		response.ErrValidation(c, "biz_type 为必填项")
		return
	}

	fh, err := c.FormFile("file")
	if err != nil {
		response.ErrValidation(c, "file 为必填项")
		return
	}

	result, err := h.fileSvc.Upload(c.Request.Context(), uid, claims.KindergartenID, fh, bizType)
	if err != nil {
		switch {
		case errors.Is(err, service.ErrMediaForbidden):
			response.ErrForbidden(c, "无权上传该文件")
		case errors.Is(err, service.ErrTokenRevoked):
			response.ErrUnauthorized(c, "当前授权已失效")
		case errors.Is(err, service.ErrAuthStorageUnavailable):
			response.ErrUnavailable(c, "暂时无法复核授权")
		case errors.Is(err, service.ErrUploadModuleUnavailable):
			response.ErrForbidden(c, "该功能未开通或已到期，暂不可上传文件")
		case err.Error() == "UPLOAD_TOO_LARGE":
			response.ErrBadRequest(c, 42201, "文件大小超过限制")
		case err.Error() == "UPLOAD_INVALID_TYPE":
			response.ErrBadRequest(c, 42202, "不支持的文件类型")
		default:
			response.ErrInternal(c, "文件上传失败")
		}
		return
	}

	response.OK(c, result)
}

func (h *Handler) BatchUpload(c *gin.Context) {
	claims := middleware.GetClaims(c)
	if claims == nil {
		response.ErrUnauthorized(c, "未认证")
		return
	}
	uid, _ := strconv.ParseUint(claims.UserID, 10, 64)

	bizType := c.PostForm("biz_type")
	if strings.EqualFold(strings.TrimSpace(bizType), "face") && !h.faceSvc.Enabled() {
		response.ErrForbidden(c, "人脸识别已关闭，不能上传底库照片")
		return
	}
	if bizType == "" {
		response.ErrValidation(c, "biz_type 为必填项")
		return
	}

	form, err := c.MultipartForm()
	if err != nil {
		response.ErrValidation(c, "请上传文件")
		return
	}

	files := form.File["files[]"]
	if len(files) == 0 {
		response.ErrValidation(c, "files[] 为必填项")
		return
	}

	result, err := h.fileSvc.BatchUpload(c.Request.Context(), uid, claims.KindergartenID, files, bizType)
	if err != nil {
		switch {
		case errors.Is(err, service.ErrMediaForbidden):
			response.ErrForbidden(c, "无权上传该文件")
		case errors.Is(err, service.ErrTokenRevoked):
			response.ErrUnauthorized(c, "当前授权已失效")
		case errors.Is(err, service.ErrAuthStorageUnavailable):
			response.ErrUnavailable(c, "暂时无法复核授权")
		case errors.Is(err, service.ErrUploadModuleUnavailable):
			response.ErrForbidden(c, "该功能未开通或已到期，暂不可上传文件")
		case err.Error() == "UPLOAD_BATCH_LIMIT":
			response.ErrBadRequest(c, 42203, "批量上传最多20个文件")
		default:
			response.ErrInternal(c, "批量上传失败")
		}
		return
	}

	response.OK(c, result)
}
