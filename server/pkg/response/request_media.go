package response

import (
	"bytes"
	"encoding/json"
	"strconv"
	"strings"

	"github.com/gin-gonic/gin"

	"kindergarten-server/pkg/media"
)

const requestMediaKey = "response.request_media"

// MediaResolver handles the complete response under one authorization
// snapshot. Missing entries are always redacted. On failure the resolver
// writes an error response and returns false.
type MediaResolver func([]media.Reference) (map[media.Reference]string, bool)

func SetRequestMedia(c *gin.Context, resolve MediaResolver) { c.Set(requestMediaKey, resolve) }

func success(c *gin.Context, status int, data any) {
	// Avoid generating URLs when a write has already lost its authority.
	// JSON rechecks after resolution so a late rejection still wins.
	if denied, reason := guardDenial(c); denied != 0 {
		JSON(c, denied, reason)
		return
	}
	raw, scoped := c.Get(requestMediaKey)
	if !scoped {
		JSON(c, status, Envelope{Code: 0, Message: "success", Data: signMedia(data)})
		return
	}
	resolver, ok := raw.(MediaResolver)
	if !ok || resolver == nil {
		ErrUnavailable(c, "媒体授权暂不可用")
		return
	}
	// Resolve against the actual JSON representation, including custom
	// marshalers, []any and RawMessage. UseNumber preserves 64-bit IDs.
	b, err := json.Marshal(data)
	if err != nil {
		ErrInternal(c, "响应处理失败")
		return
	}
	dec := json.NewDecoder(bytes.NewReader(b))
	dec.UseNumber()
	var tree any
	if dec.Decode(&tree) != nil {
		ErrInternal(c, "响应处理失败")
		return
	}
	var refs []media.Reference
	walkMedia(tree, media.Reference{}, func(r media.Reference) string { refs = append(refs, r); return r.Value })
	if len(refs) > 0 {
		urls, ok := resolver(refs)
		if !ok {
			return
		}
		walkMedia(tree, media.Reference{}, func(r media.Reference) string { return urls[r] })
	}
	JSON(c, status, Envelope{Code: 0, Message: "success", Data: tree})
}

func mediaRowID(item map[string]any, keys ...string) uint64 {
	for _, k := range keys {
		if n, ok := item[k].(json.Number); ok {
			id, err := strconv.ParseUint(string(n), 10, 64)
			if err == nil && id != 0 {
				return id
			}
		}
	}
	return 0
}

func walkMedia(value any, parent media.Reference, visit func(media.Reference) string) {
	switch item := value.(type) {
	case []any:
		for _, child := range item {
			walkMedia(child, parent, visit)
		}
	case map[string]any:
		row := media.Reference{ID: mediaRowID(item, "id", "checkin_id", "response_id", "user_id", "student_id"), ParentID: parent.ID,
			FileID: mediaRowID(item, "file_id", "media_file_id"), CheckinID: mediaRowID(item, "checkin_id", "check_in_id")}
		row.Source, _ = item["source"].(string)
		if pickupID := mediaRowID(item, "pickup_record_id"); pickupID != 0 {
			row.PickupRecordID = pickupID
			row.StudentID = mediaRowID(item, "student_id")
			row.ClassID = mediaRowID(item, "class_id")
		}
		_, hasNickname := item["nickname"]
		_, hasParent := item["parent_name"]
		for key, child := range item {
			if !isMediaKey(key) {
				walkMedia(child, row, visit)
				continue
			}
			row.Field = strings.ToLower(key)
			row.MemberAvatar = row.Field == "teacher_avatar" || row.Field == "avatar" && (hasNickname || hasParent)
			item[key] = mediaField(child, row, visit)
		}
	}
}

func mediaField(value any, row media.Reference, visit func(media.Reference) string) any {
	switch v := value.(type) {
	case string:
		if v == "" {
			return ""
		}
		row.Value = v
		return visit(row)
	case []any:
		for i, item := range v {
			v[i] = mediaField(item, row, visit)
		}
		return v
	default:
		return nil
	}
}
