package authharness_test

import (
	"context"
	"encoding/json"
	"fmt"
	"strings"
	"testing"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/require"

	"kindergarten-server/internal/auth"
	"kindergarten-server/internal/domain"
	"kindergarten-server/internal/repository"
	"kindergarten-server/internal/service"
	"kindergarten-server/internal/testutil/authharness"
)

const childrenPath = "/api/v1/parent/students"

func (g *businessGarden) checkChildren(t *testing.T, ids ...uint64) {
	t.Helper()
	var data struct{ List []struct{ ID uint64 } }
	expectBusiness(t, g.h.Get(t, childrenPath, g.parent.Token), 200, &data)
	var got []uint64
	for _, s := range data.List {
		got = append(got, s.ID)
	}
	require.ElementsMatch(t, ids, got)
}

func (g *businessGarden) classStudentPath() string {
	return fmt.Sprintf("/api/v1/teacher/class/students/%d", g.child.ID)
}

func (g *businessGarden) checkClassStudent(t *testing.T, parents int) {
	t.Helper()
	var data struct {
		Student struct{ ID uint64 }
		Parents []any
	}
	expectBusiness(t, g.h.Get(t, g.classStudentPath(), g.teacher.Token), 200, &data)
	require.Equal(t, g.child.ID, data.Student.ID)
	require.Len(t, data.Parents, parents)
}

func (g *businessGarden) renew(t *testing.T) {
	t.Helper()
	g.teacher = refreshOK(t, g.h, g.teacher.RefreshToken)
	g.parent = refreshOK(t, g.h, g.parent.RefreshToken)
	g.checkSession(t, g.teacher, "teacher", g.teacherID)
	g.checkSession(t, g.parent, "parent", g.parentID)
	g.checkChildren(t, g.child.ID)
	g.checkClassStudent(t, 1)
	expectBusiness(t, g.h.Get(t, childrenPath, g.teacher.Token), 403, nil)
	expectBusiness(t, g.h.Get(t, g.classStudentPath(), g.parent.Token), 403, nil)
}

// TC-DMP-0003 / 0009 / 0010 / 0018. Exercise each revocation with the
// other garden's original, still valid relationship as the control.
func TestDedicatedBusinessBindingAndRevocation(t *testing.T) {
	for i, name := range []string{"first", "second"} {
		t.Run(name, func(t *testing.T) {
			l := newBusinessLab(t)
			h := l.h
			a, b := l.bindPair(uniqueOpenID("same"))
			if i == 1 {
				a, b = b, a
			}
			a.checkChildren(t, a.child.ID)
			b.checkChildren(t, b.child.ID)
			a.checkClassStudent(t, 1)
			stable := l.unchanged(t,
				businessRows{"student_parents", "user_id IN ?", []uint64{a.parentID, b.parentID}},
				businessRows{"dedicated_contacts", "kindergarten_id IN ?", []uint64{a.kg.ID, b.kg.ID}},
				businessRows{"user_roles", "kindergarten_id IN ?", []uint64{a.kg.ID, b.kg.ID}},
				businessRows{"operation_logs", "kindergarten_id IN ? AND action='switch_kindergarten'", []uint64{a.kg.ID, b.kg.ID}},
			)
			for _, s := range []*service.LoginResult{a.teacher, a.parent} {
				expectBusiness(t, switchRequest(t, h, s.Token, b.kg.ID, s.RefreshToken), 403, nil)
			}
			expectBusiness(t, h.Get(t, childrenPath, a.teacher.Token), 403, nil)
			expectBusiness(t, h.Get(t, a.classStudentPath(), a.parent.Token), 403, nil)
			expectBusiness(t, h.Get(t, a.classStudentPath(), b.teacher.Token), 404, nil)
			expectBusiness(t, h.Get(t, fmt.Sprintf("%s?student_id=%d", childrenPath, a.child.ID), b.parent.Token), 403, nil)
			path := fmt.Sprintf("%s/%d", childrenPath, a.child.ID)
			denied := h.Do(t, "DELETE", path, b.parent.Token, nil)
			expectBusiness(t, denied, 404, nil)
			require.Equal(t, 40400, denied.EnvelopeCode(t))
			stable()
			a.renew(t)
			b.renew(t)
			expectBusiness(t, h.Do(t, "DELETE", path, a.parent.Token, nil), 200, nil)
			assertRowCount(t, h, &domain.StudentParent{}, 0, "user_id=? AND student_id=?", a.parentID, a.child.ID)
			expectBusiness(t, h.Get(t, childrenPath, a.parent.Token), 401, nil)
			expectBusiness(t, refreshRequest(t, h, a.parent.RefreshToken), 401, nil)
			a.teacher = refreshOK(t, h, a.teacher.RefreshToken)
			a.checkSession(t, a.teacher, "teacher", a.teacherID)
			a.checkClassStudent(t, 0)
			b.checkChildren(t, b.child.ID)
			b.renew(t)
		})
	}
}

// TC-DMP-0004. Parse the actual share scene, use it as the detail ID,
// then stop the destination. Neither share endpoint may fall back to a
// shared app, and the old landing request must not regain access on resume.
func TestDedicatedBusinessTaskLanding(t *testing.T) {
	l := newBusinessLab(t)
	h := l.h
	oid := uniqueOpenID("task")
	a, b := l.bindPair(oid)
	for _, g := range []*businessGarden{a, b} {
		t.Cleanup(func() {
			h.HardDelete(t, &domain.TaskReadMark{}, "kindergarten_id=?", g.kg.ID)
			h.HardDelete(t, &domain.ParentTask{}, "kindergarten_id=?", g.kg.ID)
		})
	}
	for i, pair := range [][2]*businessGarden{{a, b}, {b, a}} {
		t.Run([]string{"first", "second"}[i], func(t *testing.T) {
			g, other := pair[0], pair[1]
			sibling := seedSupportChild(t, h, g.kg, g.parentID, "同园另一班")
			g.checkChildren(t, g.child.ID, sibling.ID)
			var task struct{ ID uint64 }
			input := service.TeacherTaskInput{Title: "仅本班任务", LearningLink: "合成活动", TargetStudentID: g.child.ID}
			expectBusiness(t, h.PostJSONWithToken(t, "/api/v1/teacher/tasks", g.teacher.Token, input), 201, &task)
			require.NotZero(t, task.ID)
			share := fmt.Sprintf("/api/v1/teacher/tasks/%d/share-card", task.ID)
			target := fmt.Sprintf("/api/v1/public/miniapps/parent-target?app_id=%s&release_version=1&kindergarten_id=%d", g.app("teacher"), g.kg.ID)
			var dest map[string]string
			expectBusiness(t, h.Get(t, target, ""), 200, &dest)
			require.Equal(t, map[string]string{"parent_app_id": g.app("parent")}, dest)
			n := len(h.WeChat.Calls())
			var card struct {
				Scene, Page string
				App         string `json:"parent_app_id"`
			}
			r := h.Get(t, share, g.teacher.Token)
			expectBusiness(t, r, 200, &card)
			require.False(t, strings.Contains(string(r.Body), input.Title))
			call := g.checkCall(t, n, "parent", "GetParentWXACodeUnlimit")
			require.Equal(t, "pages/tasks/detail", card.Page)
			require.Equal(t, card.Page, call.Page)
			require.Equal(t, card.Scene, call.Code)
			require.Equal(t, g.app("parent"), card.App)
			require.Equal(t, fmt.Sprintf("t=%d", task.ID), card.Scene)
			path := "/api/v1/parent/tasks/" + strings.TrimPrefix(card.Scene, "t=")
			dataPath := path + studentQuery(g.child.ID)
			readPath := path + "/read" + studentQuery(g.child.ID)
			read := func() {
				t.Helper()
				var detail struct {
					ID    uint64
					Title string
				}
				expectBusiness(t, h.Get(t, dataPath, g.parent.Token), 200, &detail)
				require.Equal(t, task.ID, detail.ID)
				require.Equal(t, input.Title, detail.Title)
			}
			read()
			expectBusiness(t, h.PostJSONWithToken(t, readPath, g.parent.Token, nil), 200, nil)
			assertRowCount(t, h, &domain.TaskReadMark{}, 1, "task_id=? AND user_id=? AND student_id=? AND last_read_at IS NOT NULL", task.ID, g.parentID, g.child.ID)
			stable := l.unchanged(t,
				businessRows{"parent_tasks", "id=?", task.ID},
				businessRows{"task_read_marks", "task_id=?", task.ID},
				businessRows{"messages", "user_id IN ?", []uint64{g.parentID, other.parentID}},
			)
			expectBusiness(t, h.Get(t, share, g.parent.Token), 403, nil)
			expectBusiness(t, h.Get(t, dataPath, g.teacher.Token), 403, nil)
			expectBusiness(t, h.Get(t, share, other.teacher.Token), 404, nil)
			expectBusiness(t, h.Get(t, dataPath, other.parent.Token), 403, nil)
			expectBusiness(t, h.Get(t, path, g.parent.Token), 422, nil)
			for _, wrong := range []struct {
				token string
				child uint64
			}{{g.parent.Token, sibling.ID}, {other.parent.Token, other.child.ID}} {
				expectBusiness(t, h.Get(t, path+studentQuery(wrong.child), wrong.token), 404, nil)
				expectBusiness(t, h.PostJSONWithToken(t, path+"/read"+studentQuery(wrong.child), wrong.token, nil), 404, nil)
			}
			stable()
			read()
			previous := g.parent
			g.act("suspend", "parent", "")
			n = len(h.WeChat.Calls())
			expectBusiness(t, h.Get(t, target, ""), 403, nil)
			expectBusiness(t, h.Get(t, share, g.teacher.Token), 409, nil)
			expectBusiness(t, h.Get(t, dataPath, previous.Token), 401, nil)
			expectBusiness(t, h.Get(t, businessEntryQR, adminSupportToken(t, h, g.kg.ID)), 503, nil)
			require.Equal(t, n, len(h.WeChat.Calls()))
			other.checkChildren(t, other.child.ID)
			g.act("resume", "parent", "")
			expectBusiness(t, h.Get(t, dataPath, previous.Token), 401, nil)
			expectBusiness(t, refreshRequest(t, h, previous.RefreshToken), 401, nil)
			g.parent = g.login("parent", oid)
			read()
		})
	}
}

func studentQuery(id uint64) string { return fmt.Sprintf("?student_id=%d", id) }

// TC-DMP-0003. Test each resource in both directions in the same database.
func TestDedicatedBusinessResources(t *testing.T) {
	l := newBusinessLab(t)
	a, b := l.bindPair(uniqueOpenID("resources"))
	for i, pair := range [][2]*businessGarden{{a, b}, {b, a}} {
		g, other := pair[0], pair[1]
		t.Run([]string{"first", "second"}[i], func(t *testing.T) {
			t.Run("notice", func(t *testing.T) { l.notice(t, g, other) })
			t.Run("pickup", func(t *testing.T) { l.pickup(t, g, other) })
			t.Run("growth", func(t *testing.T) { l.growth(t, g, other) })
		})
	}
}

func (l *businessLab) notice(t *testing.T, g, other *businessGarden) {
	h := l.h
	var notice struct {
		ID     uint64
		Status domain.NoticeStatus
	}
	t.Cleanup(func() {
		h.HardDelete(t, &domain.NoticeReadLog{}, "notice_id IN (SELECT id FROM notices WHERE kindergarten_id=?)", g.kg.ID)
		h.HardDelete(t, &domain.NoticeTarget{}, "kindergarten_id=?", g.kg.ID)
		h.HardDelete(t, &domain.ContentAudit{}, "kindergarten_id=?", g.kg.ID)
		require.NoError(t, h.DB.Exec("DELETE FROM miniapp_notice_dispatches WHERE kindergarten_id=?", g.kg.ID).Error)
		h.HardDelete(t, &domain.Notice{}, "kindergarten_id=?", g.kg.ID)
	})
	input := service.TeacherNoticeInput{Title: "本班通知", Content: "请确认收到", ClassIDs: []uint64{g.child.ClassID}, NeedConfirm: true}
	expectBusiness(t, h.PostJSONWithToken(t, "/api/v1/teacher/notices", g.teacher.Token, input), 201, &notice)
	require.NotZero(t, notice.ID)
	if notice.Status == domain.NoticeStatusPending {
		now := time.Now()
		decision := &domain.ContentAudit{KindergartenID: g.kg.ID, TargetID: notice.ID, ReviewerID: &g.teacherID, Status: domain.AuditStatusApproved, ReviewedAt: &now}
		require.NoError(t, repository.NewScopedNoticeRepo(h.DB, h.Pairs).DecideNotice(context.Background(), decision))
	}
	teacher := fmt.Sprintf("/api/v1/teacher/notices/%d", notice.ID)
	parent := fmt.Sprintf("/api/v1/parent/notices/%d", notice.ID)
	check := func(read, confirmed int) {
		t.Helper()
		var summary struct {
			Read      int `json:"read_count"`
			Confirmed int `json:"confirmed_count"`
			Total     int `json:"total_count"`
		}
		expectBusiness(t, h.Get(t, teacher+"/read-status", g.teacher.Token), 200, &summary)
		require.Equal(t, 1, summary.Total)
		require.Equal(t, read, summary.Read)
		require.Equal(t, confirmed, summary.Confirmed)
		var detail struct {
			ID        uint64
			Read      bool `json:"is_read"`
			Confirmed bool `json:"is_confirmed"`
		}
		expectBusiness(t, h.Get(t, parent+studentQuery(g.child.ID), g.parent.Token), 200, &detail)
		require.Equal(t, notice.ID, detail.ID)
		require.Equal(t, read == 1, detail.Read)
		require.Equal(t, confirmed == 1, detail.Confirmed)
	}
	check(0, 0)
	reject := func() {
		t.Helper()
		stable := l.unchanged(t,
			businessRows{"notices", "id=?", notice.ID},
			businessRows{"notice_targets", "notice_id=?", notice.ID},
			businessRows{"notice_read_logs", "notice_id=?", notice.ID},
			businessRows{"messages", "user_id IN ?", []uint64{g.parentID, other.parentID}},
		)
		expectBusiness(t, h.Get(t, teacher, other.teacher.Token), 404, nil)
		expectBusiness(t, h.Get(t, teacher+"/read-status", other.teacher.Token), 404, nil)
		expectBusiness(t, h.Get(t, parent+studentQuery(other.child.ID), other.parent.Token), 404, nil)
		for _, action := range []string{"/read", "/confirm"} {
			path := parent + action
			expectBusiness(t, h.PutJSONWithToken(t, path+studentQuery(other.child.ID), other.parent.Token, nil), 404, nil)
			expectBusiness(t, h.PutJSONWithToken(t, path+studentQuery(g.child.ID), other.parent.Token, nil), 403, nil)
		}
		stable()
	}
	reject()
	check(0, 0)
	expectBusiness(t, h.PutJSONWithToken(t, parent+"/read"+studentQuery(g.child.ID), g.parent.Token, nil), 200, nil)
	check(1, 0)
	expectBusiness(t, h.PutJSONWithToken(t, parent+"/confirm"+studentQuery(g.child.ID), g.parent.Token, nil), 200, nil)
	check(1, 1)
	assertRowCount(t, h, &domain.NoticeReadLog{}, 1, "notice_id=? AND user_id=? AND confirmed_at IS NOT NULL", notice.ID, g.parentID)
	reject()
	check(1, 1)
}

func (l *businessLab) pickup(t *testing.T, g, other *businessGarden) {
	h := l.h
	person := &domain.PickupAuthorization{StudentID: g.child.ID, Name: "合成接走人", Relation: "家长", CreatorID: g.parentID, Status: 1, ReviewStatus: 1, AllowPickup: true}
	require.NoError(t, h.DB.Create(person).Error)
	t.Cleanup(func() {
		for _, m := range []any{&domain.PickupVerification{}, &domain.PickupRecord{}, &domain.PickupQRCode{}, &domain.PickupDailyDesignation{}, &domain.PickupAuthorization{}} {
			h.HardDelete(t, m, "student_id=?", g.child.ID)
		}
	})
	const verify = "/api/v1/teacher/pickup/verify"
	const confirm = "/api/v1/teacher/pickup/confirm"
	const designate = "/api/v1/parent/pickup/designate"
	qrPath := "/api/v1/parent/pickup/qrcode" + studentQuery(g.child.ID)
	expectBusiness(t, h.PostJSONWithToken(t, "/api/v1/teacher/pickup/manual", g.teacher.Token, gin.H{"student_id": g.child.ID, "type": domain.PickupTypeDropOff}), 201, nil)
	body := gin.H{"authorization_id": person.ID}
	expectBusiness(t, h.PostJSONWithToken(t, designate+studentQuery(g.child.ID), g.parent.Token, body), 200, nil)
	qr := func(want string) string {
		t.Helper()
		var data struct {
			State   string
			Code    string `json:"qr_code"`
			Student struct{ ID uint64 }
		}
		expectBusiness(t, h.Get(t, qrPath, g.parent.Token), 200, &data)
		require.Equal(t, want, data.State)
		require.Equal(t, g.child.ID, data.Student.ID)
		return data.Code
	}
	code := qr("active")
	require.True(t, code != "")
	scan := gin.H{"qr_code": code}
	snapshot := func() func() {
		t.Helper()
		var rows []businessRows
		for _, table := range []string{"pickup_authorizations", "pickup_daily_designations", "pickup_qr_codes", "pickup_verifications", "pickup_records", "messages"} {
			rows = append(rows, businessRows{table, "student_id IN ?", []uint64{g.child.ID, other.child.ID}})
		}
		return l.unchanged(t, rows...)
	}
	stable := snapshot()
	expectBusiness(t, h.Get(t, qrPath, other.parent.Token), 403, nil)
	expectBusiness(t, h.PostJSONWithToken(t, designate+studentQuery(other.child.ID), other.parent.Token, body), 403, nil)
	expectBusiness(t, h.PostJSONWithToken(t, verify, other.teacher.Token, scan), 404, nil)
	expectBusiness(t, h.PostJSONWithToken(t, verify, g.parent.Token, scan), 403, nil)
	stable()
	require.True(t, code == qr("active"))
	var ticket struct {
		ID      uint64 `json:"verification_id"`
		Student struct{ ID uint64 }
	}
	expectBusiness(t, h.PostJSONWithToken(t, verify, g.teacher.Token, scan), 201, &ticket)
	require.NotZero(t, ticket.ID)
	require.Equal(t, g.child.ID, ticket.Student.ID)
	finish := gin.H{"verification_id": ticket.ID, "remark": "合成测试"}
	stable = snapshot()
	expectBusiness(t, h.PostJSONWithToken(t, confirm, other.teacher.Token, finish), 404, nil)
	stable()
	expectBusiness(t, h.PostJSONWithToken(t, confirm, g.teacher.Token, finish), 200, nil)
	assertRowCount(t, h, &domain.PickupRecord{}, 1, "student_id=? AND operator_id=? AND type=? AND pickup_person_id=?", g.child.ID, g.teacherID, domain.PickupTypePickUp, person.ID)
	assertRowCount(t, h, &domain.PickupQRCode{}, 0, "student_id=? AND is_active=1", g.child.ID)
	require.True(t, qr("verified") == "")
}

func (l *businessLab) growth(t *testing.T, g, other *businessGarden) {
	h := l.h
	claims, err := auth.ParseAccess(h.Secret, g.teacher.Token)
	require.NoError(t, err)
	ctx, err := h.Auth.DedicatedRequest(context.Background(), claims)
	require.NoError(t, err)
	files := service.NewFileService(repository.NewFileRepo(h.DB), &mediaStore{}, mediaModules{})
	photo, err := files.Upload(ctx, g.teacherID, g.kg.ID, mediaFile(t), "growth")
	require.NoError(t, err)
	t.Cleanup(func() {
		h.HardDelete(t, &domain.GrowthMediaStudent{}, "media_id IN (SELECT id FROM growth_media WHERE kindergarten_id=?)", g.kg.ID)
		for _, model := range []any{&domain.GrowthLike{}, &domain.GrowthLogStudent{}, &domain.GrowthMedia{}} {
			h.HardDelete(t, model, "log_id IN (SELECT id FROM growth_daily_logs WHERE kindergarten_id=?)", g.kg.ID)
		}
		h.HardDelete(t, &domain.GrowthDailyLog{}, "kindergarten_id=?", g.kg.ID)
		h.HardDelete(t, &domain.File{}, "id=?", photo.ID)
	})
	ids := []uint64{g.child.ID}
	input := service.TeacherGrowthInput{Content: "合成单人照片", TargetType: 2, StudentIDs: ids, Media: []service.MediaInput{{FileID: photo.ID, StudentIDs: ids}}}
	const create = "/api/v1/teacher/growth/logs"
	var entry struct{ ID uint64 }
	expectBusiness(t, h.PostJSONWithToken(t, create, g.teacher.Token, input), 201, &entry)
	require.NotZero(t, entry.ID)
	teacher := fmt.Sprintf("%s/%d", create, entry.ID)
	parent := fmt.Sprintf("/api/v1/parent/growth/feed/%d", entry.ID)
	read := func() {
		t.Helper()
		n := l.mediaCalls
		var detail struct {
			ID       uint64
			Media    []service.UploadResult
			Students []struct{ ID uint64 } `json:"related_students"`
		}
		expectBusiness(t, h.Get(t, parent+studentQuery(g.child.ID), g.parent.Token), 200, &detail)
		require.Equal(t, entry.ID, detail.ID)
		require.Len(t, detail.Students, 1)
		require.Equal(t, g.child.ID, detail.Students[0].ID)
		require.Len(t, detail.Media, 1)
		require.True(t, strings.Contains(detail.Media[0].FileURL, "Signature=") && strings.Contains(detail.Media[0].ThumbURL, "Signature="))
		require.Equal(t, n+1, l.mediaCalls)
		expectBusiness(t, h.Get(t, teacher, g.teacher.Token), 200, nil)
	}
	read()
	stable := l.unchanged(t,
		businessRows{"growth_daily_logs", "kindergarten_id IN ?", []uint64{g.kg.ID, other.kg.ID}},
		businessRows{"growth_log_students", "log_id=?", entry.ID},
		businessRows{"growth_media", "kindergarten_id IN ?", []uint64{g.kg.ID, other.kg.ID}},
		businessRows{"growth_media_students", "student_id IN ?", []uint64{g.child.ID, other.child.ID}},
		businessRows{"growth_likes", "log_id=?", entry.ID},
		businessRows{"files", "id=?", photo.ID},
	)
	expectBusiness(t, h.Get(t, teacher, other.teacher.Token), 404, nil)
	expectBusiness(t, h.Get(t, parent+studentQuery(g.child.ID), other.parent.Token), 403, nil)
	expectBusiness(t, h.Get(t, parent+studentQuery(other.child.ID), other.parent.Token), 404, nil)
	expectBusiness(t, h.PostJSONWithToken(t, parent+"/like"+studentQuery(other.child.ID), other.parent.Token, nil), 404, nil)
	// Keep the second teacher's recipients valid. Only the uploaded file is foreign.
	input.StudentIDs = []uint64{other.child.ID}
	input.Media[0].StudentIDs = input.StudentIDs
	expectBusiness(t, h.PostJSONWithToken(t, create, other.teacher.Token, input), 422, nil)
	stable()
	read()
	expectBusiness(t, h.PostJSONWithToken(t, parent+"/like"+studentQuery(g.child.ID), g.parent.Token, nil), 200, nil)
	assertRowCount(t, h, &domain.GrowthLike{}, 1, "log_id=? AND user_id=?", entry.ID, g.parentID)
}

// TC-DMP-0018. Leave both parent scans pending. Suspension must prevent
// even the phone exchange. A resumed application still needs a new login.
func TestDedicatedBusinessPendingScanRevoked(t *testing.T) {
	for i, name := range []string{"first", "second"} {
		t.Run(name, func(t *testing.T) {
			l := newBusinessLab(t)
			h := l.h
			phone, oid := businessTestPhone(), uniqueOpenID("scan")
			a, b := l.enroll(phone, oid), l.enroll(phone, oid)
			if i == 1 {
				a, b = b, a
			}
			bind := func(g *businessGarden, public string) *authharness.Response {
				return h.PostJSONWithToken(t, phoneBindPath, g.parent.Token, gin.H{"wx_phone_code": g.phoneCode, "public_code": public})
			}
			bindOK := func(g *businessGarden) {
				t.Helper()
				n := len(h.WeChat.Calls())
				var login service.LoginResult
				expectBusiness(t, bind(g, g.publicCode), 200, &login)
				g.checkCall(t, n, "parent", "GetPhoneNumber")
				g.parent = &login
				g.checkSession(t, &login, "parent", g.parentID)
				g.checkChildren(t, g.child.ID)
			}
			a.act("suspend", "parent", "")
			stable := l.unchanged(t,
				businessRows{"miniapp_bindings", "kindergarten_id IN ?", []uint64{a.kg.ID, b.kg.ID}},
				businessRows{"user_identities", "app_id IN ?", []string{a.app("parent"), b.app("parent")}},
				businessRows{"dedicated_contacts", "kindergarten_id IN ?", []uint64{a.kg.ID, b.kg.ID}},
			)
			expectBusiness(t, bind(a, a.publicCode), 401, nil)
			expectBusiness(t, bind(b, a.publicCode), 400, nil)
			stable()
			bindOK(b)
			a.act("resume", "parent", "")
			n := len(h.WeChat.Calls())
			expectBusiness(t, bind(a, a.publicCode), 401, nil)
			require.Equal(t, n, len(h.WeChat.Calls()))
			a.assertAudit(a.parentID, "bind_parent_phone", 0)
			a.parent = a.login("parent", oid)
			a.phoneCode = uniqueCode("fresh-phone")
			h.WeChat.StubAppPhone(a.app("parent"), a.phoneCode, phone)
			bindOK(a)
			b.checkChildren(t, b.child.ID)
		})
	}
}

// TC-DMP-0012: the unclaimed identity must fail on the same teacher
// resource as the winner, even after a fresh exchange and another scan.
func TestDedicatedBusinessConcurrentClaim(t *testing.T) {
	l := newBusinessLab(t)
	h := l.h
	ids := [2]string{uniqueOpenID("claim-first"), uniqueOpenID("claim-second")}
	g := l.enroll(businessTestPhone(), ids[0])
	pending := [2]*service.LoginResult{g.teacher, g.pending("teacher", ids[1])}
	expectBusiness(t, h.PostJSONWithToken(t, "/api/v1/common/consent", pending[1].Token,
		gin.H{"policy_version": service.CurrentPrivacyPolicyVersion}), 200, nil)
	for _, p := range pending {
		expectBusiness(t, h.Get(t, g.classStudentPath(), p.Token), 403, nil)
	}

	body, err := json.Marshal(gin.H{"invite_code": g.invite})
	require.NoError(t, err)
	scan := func(token string) *authharness.Response {
		return h.Do(t, "POST", inviteBindPath, token, body)
	}
	var results [2]*authharness.Response
	start, finished := make(chan struct{}), make(chan int, len(pending))
	for i, candidate := range pending {
		go func() {
			<-start
			results[i] = scan(candidate.Token)
			finished <- i
		}()
	}
	close(start)
	won, lost := <-finished, <-finished
	if results[won].Status != 200 {
		won, lost = lost, won
	}
	var bound service.LoginResult
	expectBusiness(t, results[won], 200, &bound)
	expectBusiness(t, results[lost], 400, nil)
	// An exact, same-garden scan sees the used-invitation error. Foreign
	// or inexact tokens still get the generic invalid-invitation response.
	require.Equal(t, 40021, results[lost].EnvelopeCode(t))
	g.checkSession(t, &bound, "teacher", g.teacherID)
	g.teacher = &bound
	g.checkClassStudent(t, 1)
	expectBusiness(t, h.Get(t, g.classStudentPath(), pending[lost].Token), 403, nil)

	again := g.login("teacher", ids[lost])
	require.Equal(t, pending[lost].User.ID, again.User.ID)
	require.Empty(t, again.User.Roles)
	expectBusiness(t, h.Get(t, g.classStudentPath(), again.Token), 403, nil)
	rescanned := scan(again.Token)
	expectBusiness(t, rescanned, 400, nil)
	require.Equal(t, 40021, rescanned.EnvelopeCode(t))
	expectBusiness(t, h.Get(t, g.classStudentPath(), again.Token), 403, nil)
	var retry service.LoginResult
	expectBusiness(t, scan(pending[won].Token), 200, &retry)
	g.checkSession(t, &retry, "teacher", g.teacherID)
	g.teacher = g.login("teacher", ids[won])
	g.checkSession(t, g.teacher, "teacher", g.teacherID)
	g.checkClassStudent(t, 1)

	var invitation domain.TeacherInvitation
	require.NoError(t, h.DB.Where("kindergarten_id=? AND user_id=?", g.kg.ID, g.teacherID).First(&invitation).Error)
	require.EqualValues(t, domain.TeacherInvitationUsed, invitation.Status)
	var claims []struct{ IdentityID, SourceUserID, TargetUserID uint64 }
	require.NoError(t, h.DB.Table("miniapp_bindings").Where("kindergarten_id=? AND role=?", g.kg.ID, "teacher").Find(&claims).Error)
	require.Len(t, claims, 1)
	winner, err := auth.ParseAccess(h.Secret, pending[won].Token)
	require.NoError(t, err)
	require.Equal(t, winner.IdentityID, claims[0].IdentityID)
	require.Equal(t, pending[won].User.ID, claims[0].SourceUserID)
	require.Equal(t, g.teacherID, claims[0].TargetUserID)
	g.assertAudit(g.teacherID, "bind_invite", 1, g.invite, ids[0], ids[1])
	g.assertAudit(again.User.ID, "bind_invite", 0)
}

// TC-DMP-0002. A valid code for any one application must not authenticate
// against any of the three other valid targets, even with a matching OpenID.
func TestDedicatedBusinessForeignLoginCode(t *testing.T) {
	l := newBusinessLab(t)
	oid := uniqueOpenID("cross-login")
	a, b := l.bindPair(oid)
	type application struct {
		g    *businessGarden
		role string
		uid  uint64
	}
	apps := []application{
		{a, "teacher", a.teacherID}, {a, "parent", a.parentID},
		{b, "teacher", b.teacherID}, {b, "parent", b.parentID},
	}
	gardens := []uint64{a.kg.ID, b.kg.ID}
	appIDs := []string{a.app("teacher"), a.app("parent"), b.app("teacher"), b.app("parent")}
	for i, src := range apps {
		for j, dst := range apps {
			if i == j {
				continue
			}
			req := src.g.credentials(src.role, oid)
			code := req["code"].(string)
			req["app_id"], req["role"], req["kindergarten_id"] = dst.g.app(dst.role), dst.role, dst.g.kg.ID
			before := len(l.h.WeChat.Calls())
			check := l.checkSideEffects(t,
				businessRows{"user_identities", "app_id IN ?", appIDs},
				businessRows{"miniapp_bindings", "kindergarten_id IN ?", gardens},
				businessRows{"dedicated_contacts", "kindergarten_id IN ?", gardens},
				businessRows{"operation_logs", "kindergarten_id IN ?", gardens},
			)
			r := l.h.PostJSON(t, "/api/v1/auth/login/wechat", req)
			expectBusiness(t, r, 400, nil)
			for _, private := range []string{code, oid, src.g.kg.Name, dst.g.kg.Name, src.g.app(src.role), dst.g.app(dst.role)} {
				require.NotEmpty(t, private)
				require.False(t, strings.Contains(string(r.Body), private), "login denial leaked context")
			}
			dst.g.checkCall(t, before, dst.role, "Code2Session")
			check(1)
		}
		src.g.checkSession(t, src.g.login(src.role, oid), src.role, src.uid)
	}
	for _, g := range []*businessGarden{a, b} {
		g.checkChildren(t, g.child.ID)
		g.checkClassStudent(t, 1)
	}
}
