package authharness_test

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/stretchr/testify/require"
	"gorm.io/driver/mysql"
	"gorm.io/gorm"

	"kindergarten-server/internal/domain"
	"kindergarten-server/internal/repository"
	"kindergarten-server/internal/service"
	"kindergarten-server/internal/testutil/authharness"
)

func TestTeacherNoticeDetail_DedicatedEditTargetClassIDsHTTP(t *testing.T) {
	lab := newBusinessLab(t)
	g, other := lab.bindPair(uniqueOpenID("notice-targets"))
	h := g.h
	author := g.teacher.Token
	first := g.child.ClassID
	var original domain.Class
	require.NoError(t, h.DB.First(&original, first).Error)
	newClass := func(name string) uint64 {
		t.Helper()
		class := &domain.Class{KindergartenID: g.kg.ID, Name: name}
		require.NoError(t, h.DB.Create(class).Error)
		t.Cleanup(func() { h.HardDelete(t, class, "id=?", class.ID) })
		return class.ID
	}
	assign := func(user, class uint64) *domain.ClassTeacher {
		t.Helper()
		link := &domain.ClassTeacher{UserID: user, ClassID: class, Title: domain.TeacherTitleAssistant, Status: 1}
		require.NoError(t, h.DB.Create(link).Error)
		t.Cleanup(func() { h.HardDelete(t, link, "id=?", link.ID) })
		return link
	}
	sameName, removed := newClass(original.Name), newClass("历史接收班")
	oldAssignment, removedAssignment := assign(g.teacherID, sameName), assign(g.teacherID, removed)
	// Register class cleanup before the queue so drafts are removed first.
	const secondName = "原接收班"
	second := newClass(secondName)
	assign(g.teacherID, second)
	queue := g.scheduledClass(g.teacher, g.child, g.parentID)
	oid := uniqueOpenID("notice-targets-peer")
	peerID := seedMember(t, h, g.app("teacher"), oid, memberRole{"teacher", g.kg}).ID
	g.member(peerID, "teacher", uniquePhone())
	assign(peerID, first)
	peer := g.login("teacher", oid).Token
	expectBusiness(t, h.PostJSONWithToken(t, "/api/v1/common/consent", peer,
		map[string]string{"policy_version": service.CurrentPrivacyPolicyVersion}), 200, nil)

	const base = "/api/v1/teacher/notices"
	draft := func(t *testing.T, classIDs ...uint64) string {
		t.Helper()
		req := map[string]any{"title": "合成通知", "status": 0}
		if len(classIDs) > 0 {
			req["class_ids"] = classIDs
		}
		var result struct{ ID uint64 }
		expectBusiness(t, h.PostJSONWithToken(t, base, author, req), 201, &result)
		require.NotZero(t, result.ID)
		return fmt.Sprintf("%s/%d", base, result.ID)
	}
	type detail struct {
		CanEdit     *bool                `json:"can_edit"`
		ClassIDs    json.RawMessage      `json:"class_ids"`
		ClassNames  []string             `json:"class_names"`
		Title       string               `json:"title"`
		Content     string               `json:"content"`
		Status      *domain.NoticeStatus `json:"status"`
		Attachments []struct {
			FileName string `json:"file_name"`
		} `json:"attachments"`
	}
	read := func(t *testing.T, token, path string) detail {
		t.Helper()
		var got detail
		expectBusiness(t, h.Get(t, path, token), 200, &got)
		return got
	}
	requireTargets := func(t *testing.T, data detail, want ...uint64) {
		t.Helper()
		require.NotNil(t, data.CanEdit)
		require.True(t, *data.CanEdit)
		var got []uint64
		require.NoError(t, json.Unmarshal(data.ClassIDs, &got), "class_ids must be a JSON array of numbers")
		require.NotNil(t, got)
		require.Equal(t, want, got)
	}

	t.Run("identical names do not identify targets", func(t *testing.T) {
		path := draft(t, sameName)
		got := read(t, author, path)
		require.Equal(t, []string{original.Name}, got.ClassNames)
		requireTargets(t, got, sameName)
	})
	t.Run("editable detail keeps one version across a concurrent save", func(t *testing.T) {
		const (
			oldTitle = "甲班活动"
			oldBody  = "周一在甲班集合"
			oldFile  = "class-a.jpg"
			newTitle = "乙班活动"
			newBody  = "周二在乙班集合"
			newFile  = "class-b.jpg"
		)
		var draft struct{ ID uint64 }
		expectBusiness(t, h.PostJSONWithToken(t, base, author, map[string]any{
			"title": oldTitle, "content": oldBody, "status": domain.NoticeStatusDraft, "class_ids": []uint64{first},
		}), 201, &draft)
		require.NotZero(t, draft.ID)
		path := fmt.Sprintf("%s/%d", base, draft.ID)
		t.Cleanup(func() { h.HardDelete(t, &domain.NoticeAttachment{}, "notice_id=?", draft.ID) })
		require.NoError(t, h.DB.Create(&domain.NoticeAttachment{
			NoticeID: draft.ID, FileType: "image", FileName: oldFile, FileURL: oldFile,
		}).Error)

		// Put the writer on a separate pool so it can commit while the reader
		// holds its connection and its read-only snapshot.
		writer, err := gorm.Open(mysql.Open(h.TestDSN), &gorm.Config{Logger: h.DB.Logger})
		require.NoError(t, err)
		pool, err := writer.DB()
		require.NoError(t, err)
		t.Cleanup(func() { require.NoError(t, pool.Close()) })

		type readVersionKey struct{}
		ctx, cancel := context.WithTimeout(context.WithValue(t.Context(), readVersionKey{}, true), 15*time.Second)
		defer cancel()
		var fired bool
		var writeErr error
		const hook = "test:notice-detail-concurrent-save"
		query := h.DB.Callback().Query()
		require.NoError(t, query.After("gorm:query").Register(hook, func(q *gorm.DB) {
			if q.Statement.Context.Value(readVersionKey{}) != true || fired || q.Error != nil || q.RowsAffected != 1 {
				return
			}
			// Commit after the old body, class names and attachment have been read,
			// but before the new class_ids query can select a different revision.
			files, ok := q.Statement.Dest.(*[]domain.NoticeAttachment)
			if !ok || len(*files) != 1 || (*files)[0].NoticeID != draft.ID || (*files)[0].FileName != oldFile {
				return
			}
			fired = true
			writeErr = writer.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
				repo := repository.NewNoticeRepo(tx)
				affected, err := repo.UpdateNoticeFields(ctx, g.kg.ID, draft.ID, map[string]any{
					"title": newTitle, "content": newBody, "class_id": second,
				})
				if err != nil {
					return err
				}
				if affected != 1 {
					return fmt.Errorf("concurrent edit updated %d notices, want 1", affected)
				}
				if err := repo.ReplaceNoticeTargets(ctx, g.kg.ID, draft.ID, []uint64{second}); err != nil {
					return err
				}
				if err := repo.DeleteAttachmentsByNoticeID(ctx, draft.ID); err != nil {
					return err
				}
				return repo.CreateAttachments(ctx, []domain.NoticeAttachment{
					{NoticeID: draft.ID, FileType: "image", FileName: newFile, FileURL: newFile},
				})
			})
		}))
		t.Cleanup(func() { require.NoError(t, query.Remove(hook)) })

		req := httptest.NewRequestWithContext(ctx, http.MethodGet, path, nil)
		req.Header.Set("Authorization", "Bearer "+author)
		res := httptest.NewRecorder()
		h.Engine.ServeHTTP(res, req)
		require.True(t, fired, "the edit must run after the first GET reads the old attachment")
		require.NoError(t, writeErr, "the edit must commit before the first GET resumes")
		var inFlight detail
		expectBusiness(t, &authharness.Response{Status: res.Code, Body: res.Body.Bytes()}, http.StatusOK, &inFlight)
		latest := read(t, author, path)

		requireVersion := func(got detail, title, body, file, className string, classID uint64) {
			t.Helper()
			require.Equal(t, title, got.Title)
			require.Equal(t, body, got.Content)
			require.NotNil(t, got.Status)
			require.Equal(t, domain.NoticeStatusDraft, *got.Status)
			require.Len(t, got.Attachments, 1)
			require.Equal(t, file, got.Attachments[0].FileName)
			require.Equal(t, []string{className}, got.ClassNames)
			requireTargets(t, got, classID)
		}
		requireVersion(latest, newTitle, newBody, newFile, secondName, second)
		requireVersion(inFlight, oldTitle, oldBody, oldFile, original.Name, first)
	})
	t.Run("untargeted draft has an empty array", func(t *testing.T) {
		got := read(t, author, draft(t))
		require.NotNil(t, got.CanEdit)
		require.True(t, *got.CanEdit)
		require.Equal(t, "[]", string(got.ClassIDs))
	})
	t.Run("lost assignments and deleted classes preserve stored targets", func(t *testing.T) {
		path := draft(t, sameName, removed)
		require.NoError(t, h.DB.Delete(oldAssignment).Error)
		require.NoError(t, h.DB.Delete(&domain.Class{}, sameName).Error)
		h.HardDelete(t, removedAssignment, "id=?", removedAssignment.ID)
		h.HardDelete(t, &domain.Class{}, "id=?", removed)
		requireTargets(t, read(t, author, path), sameName, removed)
		expectBusiness(t, h.Get(t, path, peer), 404, nil)
		expectBusiness(t, h.Get(t, path, other.teacher.Token), 404, nil)
	})
	t.Run("visible scheduled notice exposes targets only to the author", func(t *testing.T) {
		id := queue.create()
		path := fmt.Sprintf("%s/%d", base, id)
		got := read(t, peer, path)
		require.NotNil(t, got.CanEdit)
		require.False(t, *got.CanEdit)
		require.Nil(t, got.ClassIDs)
		requireTargets(t, read(t, author, path), first)
	})
	t.Run("a mislabeled target cannot turn a draft into a partial or empty selection", func(t *testing.T) {
		for _, targets := range [][]uint64{{first, second}, {second}} {
			path := draft(t, targets...)
			var id uint64
			_, err := fmt.Sscanf(path, base+"/%d", &id)
			require.NoError(t, err)
			var target domain.NoticeTarget
			require.NoError(t, h.DB.Where("notice_id = ? AND class_id = ?", id, second).First(&target).Error)
			t.Cleanup(func() { h.HardDelete(t, &target, "id=?", target.ID) })
			require.NoError(t, h.DB.Model(&target).Update("kindergarten_id", other.kg.ID).Error)
			expectBusiness(t, h.Get(t, path, author), 500, nil)
			require.NoError(t, h.DB.Model(&target).Update("kindergarten_id", g.kg.ID).Error)
			requireTargets(t, read(t, author, path), targets...)
		}
	})
	t.Run("cross-garden target cannot disclose a foreign class", func(t *testing.T) {
		id := queue.create()
		path := fmt.Sprintf("%s/%d", base, id)
		target := &domain.NoticeTarget{NoticeID: id, ClassID: other.child.ClassID, KindergartenID: other.kg.ID}
		require.NoError(t, h.DB.Create(target).Error)
		t.Cleanup(func() { h.HardDelete(t, target, "id=?", target.ID) })
		expectBusiness(t, h.Get(t, path, author), 500, nil)
		require.NoError(t, h.DB.Model(target).Update("kindergarten_id", g.kg.ID).Error)
		expectBusiness(t, h.Get(t, path, author), 500, nil)
		peerDetail := read(t, peer, path)
		require.Equal(t, []string{original.Name}, peerDetail.ClassNames)
		require.Nil(t, peerDetail.ClassIDs)
	})
}
