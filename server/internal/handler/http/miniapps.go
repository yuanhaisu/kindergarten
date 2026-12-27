package handler

import (
	"bytes"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"strconv"
	"unicode/utf8"

	"github.com/gin-gonic/gin"
	"kindergarten-server/internal/middleware"
	"kindergarten-server/internal/service"
	"kindergarten-server/pkg/response"
)

func pairResponse(c *gin.Context, detail any, err error) {
	switch {
	case err == nil:
		response.OK(c, detail)
	case errors.Is(err, service.ErrPairInvalid):
		response.ErrValidation(c, "请核对双端登记信息")
	case errors.Is(err, service.ErrPairForbidden):
		response.ErrForbidden(c, "该园未开放此操作")
	case errors.Is(err, service.ErrPairNotFound):
		response.ErrNotFound(c, "园所不存在")
	case errors.Is(err, service.ErrPairConflict):
		response.ErrConflict(c, "应用归属或登记状态已变化，请刷新后核对")
	default:
		response.ErrUnavailable(c, "暂时无法核验应用状态，请稍后重试")
	}
}

func pairGardenID(c *gin.Context) (uint64, bool) {
	id, err := strconv.ParseUint(c.Param("id"), 10, 64)
	if err != nil || id == 0 {
		response.ErrValidation(c, "园所 ID 不合法")
		return 0, false
	}
	return id, true
}

func (h *Handler) PlatformMiniapps(c *gin.Context) {
	id, ok := pairGardenID(c)
	if !ok {
		return
	}
	detail, err := h.pairs.Detail(c.Request.Context(), id)
	pairResponse(c, detail, err)
}

func readPairRequest(c *gin.Context, out any) bool {
	raw, err := io.ReadAll(http.MaxBytesReader(c.Writer, c.Request.Body, 4096))
	if err != nil || !utf8.Valid(raw) || !unambiguousObject(json.NewDecoder(bytes.NewReader(raw)), 2) {
		return false
	}
	decoder := json.NewDecoder(bytes.NewReader(raw))
	decoder.DisallowUnknownFields()
	return decoder.Decode(out) == nil && decoder.Decode(new(any)) == io.EOF
}

func pairRequestKey(key string) bool {
	switch key {
	case "revision", "teacher", "parent", "name", "app_id", "reason", "action", "role", "release_version", "phone", "auth_version":
		return true
	}
	return false
}

// Registration and lifecycle operations have at most two object levels.
// encoding/json normally merges repeated keys and treats case aliases as equivalent.
func unambiguousObject(d *json.Decoder, levels int) bool {
	tok, err := d.Token()
	if err != nil || tok == nil {
		return false
	}
	delim, container := tok.(json.Delim)
	if !container {
		return levels < 2
	}
	if delim != '{' || levels < 1 {
		return false
	}
	seen := make(map[string]bool)
	for d.More() {
		key, err := d.Token()
		name, ok := key.(string)
		if err != nil || !ok || !pairRequestKey(name) || seen[name] || !unambiguousObject(d, levels-1) {
			return false
		}
		seen[name] = true
	}
	end, err := d.Token()
	return err == nil && end == json.Delim('}')
}

func (h *Handler) RegisterMiniapps(c *gin.Context) {
	id, ok := pairGardenID(c)
	if !ok {
		return
	}
	var body struct {
		Revision *uint64                 `json:"revision"`
		Reason   string                  `json:"reason"`
		Teacher  service.AppRegistration `json:"teacher"`
		Parent   service.AppRegistration `json:"parent"`
	}
	if !readPairRequest(c, &body) || body.Revision == nil {
		pairResponse(c, nil, service.ErrPairInvalid)
		return
	}
	ctx := service.WithPairAuditIP(c.Request.Context(), c.ClientIP())
	detail, err := h.pairs.Register(ctx, id, service.PairRegistration{
		Revision: *body.Revision, Reason: body.Reason, Teacher: body.Teacher, Parent: body.Parent,
	}, h.operatorOf(c))
	pairResponse(c, detail, err)
}

func (h *Handler) GardenMiniapps(c *gin.Context) {
	if c.Request.URL.RawQuery != "" {
		pairResponse(c, nil, service.ErrPairForbidden)
		return
	}
	result, err := h.pairs.GardenView(c.Request.Context(), middleware.GetKindergartenID(c))
	pairResponse(c, result, err)
}

func (h *Handler) ApplyMiniappAction(c *gin.Context) {
	id, ok := pairGardenID(c)
	if !ok {
		return
	}
	var body struct {
		Revision       uint64  `json:"revision"`
		Reason         string  `json:"reason"`
		Action         string  `json:"action"`
		Role           *string `json:"role"`
		ReleaseVersion *string `json:"release_version"`
	}
	if c.Request.URL.RawQuery != "" || !readPairRequest(c, &body) ||
		(body.Role != nil && *body.Role == "") || (body.ReleaseVersion != nil && *body.ReleaseVersion == "") {
		pairResponse(c, nil, service.ErrPairInvalid)
		return
	}
	op := service.PairAction{Action: body.Action, Revision: body.Revision, Reason: body.Reason}
	if body.Role != nil {
		op.Role = *body.Role
	}
	if body.ReleaseVersion != nil {
		op.ReleaseVersion = *body.ReleaseVersion
	}
	// The member isolation slice enables the public opening transition.
	if op.Action == "open" {
		pairResponse(c, nil, service.ErrPairForbidden)
		return
	}
	ctx := service.WithPairAuditIP(c.Request.Context(), c.ClientIP())
	detail, err := h.pairs.Apply(ctx, id, op, h.operatorOf(c))
	pairResponse(c, detail, err)
}
