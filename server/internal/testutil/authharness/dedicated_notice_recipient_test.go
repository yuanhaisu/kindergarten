package authharness_test

import (
	"context"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"kindergarten-server/internal/domain"
)

// A legacy account can still have a local parent row after its
// assignment has become ambiguous. Compare with the actual login decision.
func TestDedicatedScheduledNoticeRecipientRoles(t *testing.T) {
	for _, kind := range []string{"mixed", "duplicate", "unscoped", "sameRoleOtherGarden"} {
		t.Run(kind, func(t *testing.T) {
			f := newScheduledClass(t)
			queued, published := f.create(), f.create()
			ctx, due := context.Background(), time.Now().Add(2*time.Hour)
			ok, err := f.repo.PublishScheduledNotice(ctx, published, due)
			require.NoError(t, err)
			require.True(t, ok)
			var identity domain.UserIdentity
			db := f.h.DB
			require.NoError(t, db.Where("user_id=? AND app_id=?", f.parentID, f.app("parent")).First(&identity).Error)
			extra := &domain.UserRole{UserID: f.parentID, Role: "parent", KindergartenID: &f.kg.ID}
			switch kind {
			case "mixed":
				extra.Role = "teacher"
			case "unscoped":
				extra.KindergartenID = nil
			case "sameRoleOtherGarden":
				other := f.open()
				extra.KindergartenID = &other.kg.ID
			}
			require.NoError(t, db.Create(extra).Error)
			t.Cleanup(func() { f.h.HardDelete(t, extra, "id=?", extra.ID) })
			want := kind == "sameRoleOtherGarden"
			login := f.h.PostJSON(t, "/api/v1/auth/login/wechat", f.credentials("parent", identity.OpenID))
			if want {
				require.Equal(t, 200, login.Status)
			} else {
				require.Equal(t, 409, login.Status)
			}
			ok, err = f.repo.PublishScheduledNotice(ctx, queued, due)
			require.NoError(t, err)
			assert.Equal(t, want, ok)
			row, err := f.portal.RemindNotice(f.ctx, f.tc, published)
			require.NoError(t, err)
			var count int64
			if want {
				count = 1
			}
			assert.EqualValues(t, count, row["reminded_count"])
			assert.EqualValues(t, count, row["unread_count"])
			assertRowCount(t, f.h, &domain.Message{}, count, "reference_id=?", published)
			assertRowCount(t, f.h, &domain.NoticeReminder{}, count, "notice_id=?", published)
			if want {
				f.checkDispatch(queued, "published")
			} else {
				f.checkDispatch(queued, "cancelled")
			}
			require.NoError(t, db.Delete(extra).Error)
			row, err = f.portal.RemindNotice(f.ctx, f.tc, published)
			require.NoError(t, err)
			assert.EqualValues(t, 1-count, row["reminded_count"])
			assertRowCount(t, f.h, &domain.Message{}, 1, "reference_id=? AND student_id=? AND user_id=? AND kindergarten_id=?", published, f.childID, f.parentID, f.kg.ID)
		})
	}
}
