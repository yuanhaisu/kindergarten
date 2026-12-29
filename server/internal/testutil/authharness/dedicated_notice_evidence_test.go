package authharness_test

import (
	"context"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"kindergarten-server/internal/domain"
	"kindergarten-server/internal/issuance"
	"kindergarten-server/internal/service"
)

// The catalog lives in this test's temporary directory. Withdrawing just
// one record must never consume a dispatch or a reminder window.
func TestDedicatedScheduledNoticeEvidence(t *testing.T) {
	for _, kind := range []string{"compat", "incompatible", "parent", "teacher", "brand"} {
		t.Run(kind, func(t *testing.T) {
			f := newScheduledClass(t)
			ctx, due := context.Background(), time.Now().Add(2*time.Hour)
			pending, queued, published := f.submit(), f.create(), f.create()
			ok, err := f.repo.PublishScheduledNotice(ctx, published, due)
			require.NoError(t, err)
			require.True(t, ok)
			compatibility := "compat-" + f.pair.Teacher.BuildSHA256 + "-" + f.pair.Parent.BuildSHA256
			file := map[string]string{
				"compat":       compatibility,
				"incompatible": compatibility,
				"teacher":      f.app("teacher") + ".1",
				"parent":       f.app("parent") + ".1",
				"brand":        fmt.Sprintf("brand-%d-b1", f.kg.ID),
			}[kind]
			path := filepath.Join(f.directory, file+".json")
			data, err := os.ReadFile(path)
			require.NoError(t, err)
			if kind == "incompatible" {
				var record issuance.Compatibility
				require.NoError(t, json.Unmarshal(data, &record))
				record.Compatible = false
				f.write(file, record)
			} else {
				require.NoError(t, os.Remove(path))
			}
			if file == compatibility {
				source, err := f.pairs.Resolve(ctx, f.kg.ID, f.app("teacher"), "teacher", "1")
				require.NoError(t, err)
				_, err = f.pairs.Resolve(ctx, f.kg.ID, f.app("parent"), "parent", "1")
				require.NoError(t, err)
				_, err = f.pairs.ResolvePeer(ctx, source)
				require.ErrorIs(t, err, service.ErrPairConflict)
			}
			_, err = f.submitNotice()
			assert.Error(t, err, "submission must fail closed")
			err = f.decide(pending, due, domain.AuditStatusApproved)
			assert.ErrorIs(t, err, service.ErrPairUnavailable, "late approval must remain pending")
			ok, err = f.repo.PublishScheduledNotice(ctx, queued, due)
			assert.ErrorIs(t, err, service.ErrPairUnavailable, "a failed check is retryable")
			assert.False(t, ok)
			_, err = f.portal.RemindNotice(f.ctx, f.tc, published)
			assert.Error(t, err, "a reminder also needs the current pair")
			assertRowCount(t, f.h, &domain.Notice{}, 3, "kindergarten_id=?", f.kg.ID)
			assertRowCount(t, f.h, &domain.Notice{}, 1, "id=? AND status=? AND published_at IS NULL", pending, domain.NoticeStatusPending)
			assertRowCount(t, f.h, &domain.Notice{}, 1, "id=? AND status=? AND published_at IS NULL", queued, domain.NoticeStatusScheduled)
			assertRowCount(t, f.h, &domain.Message{}, 0, "reference_id=?", published)
			assertRowCount(t, f.h, &domain.NoticeReminder{}, 0, "notice_id=?", published)
			f.checkDispatch(queued, "queued")
			f.checkDispatch(pending, "queued")
			f.checkDispatch(published, "published")

			require.NoError(t, os.WriteFile(path, data, 0600))
			// 恢复证据不能重新授权同一次已拒绝的写入。重试须使用原令牌另起请求。
			if kind == "teacher" || kind == "brand" {
				require.ErrorIs(t, service.DedicatedWriteDenial(f.ctx), service.ErrAuthStorageUnavailable)
				_, err = f.portal.RemindNotice(f.ctx, f.tc, published)
				require.ErrorIs(t, err, service.ErrAuthStorageUnavailable)
				assertRowCount(t, f.h, &domain.NoticeReminder{}, 0, "notice_id=?", published)
				assertRowCount(t, f.h, &domain.Message{}, 0, "reference_id=?", published)
			}
			require.NoError(t, f.decide(pending, due, domain.AuditStatusApproved))
			for i := 0; i < 2; i++ {
				ok, err = f.repo.PublishScheduledNotice(ctx, queued, due)
				require.NoError(t, err)
				require.Equal(t, i == 0, ok)
				retry, err := f.h.Auth.DedicatedRequest(context.Background(), f.claims)
				require.NoError(t, err)
				tc, err := f.portal.ResolveContext(retry, f.tc.UserID, f.kg.ID)
				require.NoError(t, err)
				require.Equal(t, f.tc.ClassID, tc.ClassID)
				row, err := f.portal.RemindNotice(retry, tc, published)
				require.NoError(t, err)
				require.EqualValues(t, 1-i, row["reminded_count"])
			}
			f.checkDispatch(queued, "published")
			f.checkDispatch(pending, "published")
			assertRowCount(t, f.h, &domain.Message{}, 1, "reference_id=? AND student_id=? AND user_id=? AND kindergarten_id=?", published, f.childID, f.parentID, f.kg.ID)
		})
	}
}
