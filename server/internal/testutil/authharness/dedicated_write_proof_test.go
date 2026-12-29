package authharness_test

import (
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/stretchr/testify/require"
	"gorm.io/gorm"

	"kindergarten-server/internal/domain"
	"kindergarten-server/internal/issuance"
	"kindergarten-server/internal/service"
	"kindergarten-server/internal/testutil/authharness"
)

// Change only this test's catalog after all earlier request checks have run.
func changeWriteProof(t *testing.T, g *dmpGarden, table, file string, replacement []byte) func() {
	t.Helper()
	path := filepath.Join(g.directory, file+".json")
	original, err := os.ReadFile(path)
	require.NoError(t, err)
	const hook = "dmp_test:withdraw_write_proof"
	fired := false
	create := g.h.DB.Callback().Create()
	require.NoError(t, create.Before("kindergarten:dedicated_write").Register(hook, func(q *gorm.DB) {
		if fired || q.Statement.Table != table {
			return
		}
		fired = true
		if replacement == nil {
			require.NoError(t, os.Remove(path))
		} else {
			require.NoError(t, os.WriteFile(path, replacement, 0600))
		}
	}))
	t.Cleanup(func() {
		require.NoError(t, create.Remove(hook))
		require.True(t, fired)
		// Keep later cases independent if an assertion prevented the retry.
		require.NoError(t, os.WriteFile(path, original, 0600))
	})
	return func() {
		t.Helper()
		require.True(t, fired)
		require.NoError(t, os.WriteFile(path, original, 0600))
	}
}

func proofTask(t *testing.T, g *businessGarden) string {
	t.Helper()
	h := g.h
	t.Cleanup(func() {
		h.HardDelete(t, &domain.TaskReadMark{}, "kindergarten_id=?", g.kg.ID)
		h.HardDelete(t, &domain.ParentTask{}, "kindergarten_id=?", g.kg.ID)
	})
	var task struct{ ID uint64 }
	input := service.TeacherTaskInput{Title: "合成任务", LearningLink: "合成活动", TargetStudentID: g.child.ID}
	expectBusiness(t, h.PostJSONWithToken(t, "/api/v1/teacher/tasks", g.teacher.Token, input), 201, &task)
	require.NotZero(t, task.ID)
	return fmt.Sprintf("/api/v1/parent/tasks/%d/read", task.ID) + studentQuery(g.child.ID)
}

// TC-DMP-0016. Cover both the first read and a later upsert. A failure
// must leave even the timestamp unchanged, and only affect this garden.
func TestDedicatedWriteProof(t *testing.T) {
	l := newBusinessLab(t)
	h := l.h
	g, other := l.bindPair(uniqueOpenID("proof"))
	path, control := proofTask(t, g), proofTask(t, other)
	for _, tc := range []struct{ name, file string }{
		{"release", g.app("parent") + ".1"},
		{"brand", fmt.Sprintf("brand-%d-b1", g.kg.ID)},
	} {
		t.Run(tc.name, func(t *testing.T) {
			unchanged := l.unchanged(t, businessRows{"task_read_marks", "kindergarten_id=?", g.kg.ID})
			restore := changeWriteProof(t, g.dmpGarden, "task_read_marks", tc.file, nil)
			r := h.PostJSONWithToken(t, path, g.parent.Token, nil)
			expectBusiness(t, r, 503, nil)
			require.Equal(t, 50300, r.EnvelopeCode(t))
			expectBusiness(t, h.PostJSONWithToken(t, path, g.parent.Token, nil), 503, nil)
			unchanged()
			expectBusiness(t, h.PostJSONWithToken(t, control, other.parent.Token, nil), 200, nil)
			restore()
			expectBusiness(t, h.PostJSONWithToken(t, path, g.parent.Token, nil), 200, nil)
			for _, subject := range []*businessGarden{g, other} {
				assertRowCount(t, h, &domain.TaskReadMark{}, 1, "kindergarten_id=? AND user_id=? AND student_id=? AND last_read_at IS NOT NULL", subject.kg.ID, subject.parentID, subject.child.ID)
			}
		})
	}

	// The profile transaction has already called lockGrant. Replace only the
	// publish time so the catalog is well-formed but the pinned digest differs.
	t.Run("teacher release replaced after lock", func(t *testing.T) {
		t.Cleanup(func() {
			require.NoError(t, h.DB.Exec("DELETE FROM dedicated_user_profiles WHERE kindergarten_id=? AND user_id=?", g.kg.ID, g.teacherID).Error)
		})
		file := g.app("teacher") + ".1"
		raw, err := os.ReadFile(filepath.Join(g.directory, file+".json"))
		require.NoError(t, err)
		var receipt issuance.Receipt
		require.NoError(t, json.Unmarshal(raw, &receipt))
		receipt.PublishedAt = receipt.PublishedAt.Add(-time.Minute)
		changed, err := json.Marshal(receipt)
		require.NoError(t, err)
		restore := changeWriteProof(t, g.dmpGarden, "dedicated_user_profiles", file, changed)
		update := func() *authharness.Response {
			return h.PutJSONWithToken(t, "/api/v1/common/user/profile", g.teacher.Token, map[string]string{"nickname": "合成老师"})
		}
		failed := update()
		expectBusiness(t, failed, 503, nil)
		require.Equal(t, 50300, failed.EnvelopeCode(t))
		assertNoDedicatedProfile(t, h.DB, g.teacherID)
		// An ordinary parent write needs only its own release and the pair IDs.
		expectBusiness(t, h.PostJSONWithToken(t, path, g.parent.Token, nil), 200, nil)
		restore()
		expectBusiness(t, update(), 200, nil)
	})
}

// A repeatable-read snapshot taken before a registry change cannot stand in
// for the release that is current when the guarded statement actually runs.
func TestDedicatedWriteProofCurrentDigest(t *testing.T) {
	a := newWriteActor(t, "teacher")
	tx := a.h.DB.WithContext(a.ctx).Begin()
	require.NoError(t, tx.Error)
	defer tx.Rollback()
	var row struct {
		ClientID      uint64
		ReceiptDigest string
	}
	require.NoError(t, tx.Raw(`SELECT r.client_id,r.receipt_digest FROM miniapp_releases r
 JOIN clients c ON c.id=r.client_id WHERE c.app_id=? AND r.release_version='1'`, a.app("teacher")).Scan(&row).Error)
	require.NotZero(t, row.ClientID)
	replacement := strings.Repeat("a", 64)
	require.NotEqual(t, row.ReceiptDigest, replacement)
	change := a.h.DB.Table("miniapp_releases").Where("client_id=? AND release_version='1'", row.ClientID).Update("receipt_digest", replacement)
	require.NoError(t, change.Error)
	require.EqualValues(t, 1, change.RowsAffected)
	err := tx.Model(&domain.User{}).Where("id=?", a.uid).Update("nickname", "stale-proof").Error
	require.ErrorIs(t, err, service.ErrAuthStorageUnavailable)
	require.ErrorIs(t, service.DedicatedWriteDenial(a.ctx), service.ErrAuthStorageUnavailable)
}

// Pending sessions have no member write scope. Their own transaction must
// roll back if the release becomes unavailable after the garden was locked.
func TestDedicatedWriteProofPending(t *testing.T) {
	for _, table := range []string{"miniapp_consents", "miniapp_bindings"} {
		t.Run(table, func(t *testing.T) {
			h := authharness.New(t)
			g := newDMPLab(t, h).open()
			oid := uniqueOpenID("proof")
			pending := g.pending("teacher", oid)
			target := g.roster("teacher", uniquePhone())
			inv := g.invite(target.ID)
			path := "/api/v1/common/consent"
			body := map[string]string{"policy_version": service.CurrentPrivacyPolicyVersion}
			if table == "miniapp_bindings" {
				path = inviteBindPath
				body = map[string]string{"invite_code": inv.Token}
			}
			refresh := h.Redis.CountPrefix("refresh:")
			restore := changeWriteProof(t, g, table, g.app("teacher")+".1", nil)
			res := h.PostJSONWithToken(t, path, pending.Token, body)
			requireBindFailure(t, res, 503, oid, inv.Token, g.directory)
			var count int64
			require.NoError(t, h.DB.Table(table).Where("kindergarten_id=?", g.kg.ID).Count(&count).Error)
			require.Zero(t, count)
			assertRowCount(t, h, &domain.UserIdentity{}, 1, "user_id=? AND app_id=?", pending.User.ID, g.app("teacher"))
			assertRowCount(t, h, &domain.TeacherInvitation{}, 1, "id=? AND status=?", inv.ID, domain.TeacherInvitationPending)
			g.assertAudit(target.ID, "bind_invite", 0)
			require.Equal(t, refresh, h.Redis.CountPrefix("refresh:"))
			restore()
			retry := h.PostJSONWithToken(t, path, pending.Token, body)
			expectBusiness(t, retry, 200, nil)
			require.NoError(t, h.DB.Table(table).Where("kindergarten_id=?", g.kg.ID).Count(&count).Error)
			require.EqualValues(t, 1, count)
			if table == "miniapp_bindings" {
				g.assertAudit(target.ID, "bind_invite", 1, oid, inv.Token)
			}
		})
	}
}

// The phone exchange happens outside the transaction. Removing the brand
// at the final audit insert must roll back the transfer and binding receipt.
func TestDedicatedWriteProofPendingPhone(t *testing.T) {
	h := authharness.New(t)
	g := newDMPLab(t, h).open()
	oid, phone := uniqueOpenID("proof"), uniquePhone()
	target := g.roster("parent", phone)
	pending := g.pending("parent", oid)
	refresh, calls := h.Redis.CountPrefix("refresh:"), len(h.WeChat.Calls())
	restore := changeWriteProof(t, g, "operation_logs", fmt.Sprintf("brand-%d-b1", g.kg.ID), nil)
	requireBindFailure(t, g.claimPhone(pending.Token, phone), 503, oid, phone, g.directory)
	require.Equal(t, refresh, h.Redis.CountPrefix("refresh:"))
	require.Len(t, h.WeChat.Calls(), calls+1)
	assertRowCount(t, h, &domain.UserIdentity{}, 1, "user_id=? AND app_id=?", pending.User.ID, g.app("parent"))
	var receipts int64
	require.NoError(t, h.DB.Table("miniapp_bindings").Where("kindergarten_id=?", g.kg.ID).Count(&receipts).Error)
	require.Zero(t, receipts)
	g.assertAudit(target.ID, "bind_parent_phone", 0)
	restore()
	// claimPhone provides a fresh single-use code on each attempt.
	expectBusiness(t, g.claimPhone(pending.Token, phone), 200, nil)
	require.Len(t, h.WeChat.Calls(), calls+2)
	g.assertAudit(target.ID, "bind_parent_phone", 1, oid, phone)
}
