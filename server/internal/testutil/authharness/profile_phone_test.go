package authharness_test

import (
	"errors"
	"fmt"
	"kindergarten-server/internal/auth"
	"net/http"
	"testing"
	"time"

	"github.com/stretchr/testify/require"
	"gorm.io/gorm"

	"kindergarten-server/internal/domain"
	"kindergarten-server/internal/testutil/authharness"
	"kindergarten-server/pkg/redact"
)

// 按园所后台“编辑老师”的真实字段取快照，不能用只传学历的请求代替旧版完整表单。
func teacherEditForm(t *testing.T, h *authharness.Harness, f *teacherBindFixture) (string, string, map[string]any) {
	t.Helper()
	token := adminSupportToken(t, h, f.KG.ID)
	path := fmt.Sprintf("/api/v1/admin/teachers/%d", f.Teacher.ID)
	require.NoError(t, h.DB.Model(&domain.ClassTeacher{}).Where("user_id = ?", f.Teacher.ID).
		Update("title", domain.TeacherTitleHead).Error)
	resp := h.Get(t, path, token)
	require.Equal(t, http.StatusOK, resp.Status)
	var detail map[string]any
	resp.DecodeData(t, &detail)
	require.Equal(t, f.Teacher.Phone, detail["phone"])
	return path, token, map[string]any{
		"real_name": detail["real_name"], "nickname": "新昵称", "phone": detail["phone"],
		"gender": 2, "education": "本科", "major": "学前教育",
		"certificate_no": detail["certificate_no"], "join_date": detail["join_date"],
		"class_assignments": []map[string]any{{"class_id": f.Class.ID, "title": "head"}},
	}
}

func TestTeacherEditRejectsStaleFullFormAfterParentCorrection(t *testing.T) {
	h := authharness.New(t)
	f, _ := teacherLifecycle(t, h)
	uid, kg := f.Teacher.ID, f.KG.ID
	require.NoError(t, h.DB.Create(&domain.UserRole{UserID: uid, Role: domain.ClientRoleParent, KindergartenID: &kg}).Error)
	require.NoError(t, h.DB.Create(&domain.ParentProfile{UserID: uid, KindergartenID: kg, RealName: "家长", Status: 1}).Error)
	t.Cleanup(func() {
		h.HardDelete(t, &domain.ParentProfile{}, "user_id = ?", uid)
		h.HardDelete(t, &domain.OperationLog{}, "kindergarten_id = ? AND module = ?", kg, "parents")
	})
	path, token, form := teacherEditForm(t, h, f)
	corrected := uniquePhone()
	support := fmt.Sprintf("/api/v1/admin/parents/%d/phone", uid)
	parentOnly, err := auth.SignAccess(h.Secret, "990002", []string{"admin"}, kg, time.Hour)
	require.NoError(t, err)
	limited := h.PutJSONWithToken(t, support, parentOnly, map[string]string{"phone": corrected})
	require.Equal(t, http.StatusConflict, limited.Status)
	assertRowCount(t, h, &domain.User{}, 1, "id=? AND phone=?", uid, f.Teacher.Phone)
	res := h.PutJSONWithToken(t, support, token, map[string]string{"phone": corrected})
	require.Equal(t, http.StatusOK, res.Status)
	assertRowCount(t, h, &domain.TeacherInvitation{}, 0, "user_id=? AND kindergarten_id=? AND status=?", uid, kg, domain.TeacherInvitationPending)

	// 旧版表单只改昵称，却附带了刚被更正的误录号码。
	res = h.PutJSONWithToken(t, path, token, form)
	require.Equal(t, http.StatusConflict, res.Status)
	require.Equal(t, 40900, res.EnvelopeCode(t))
	require.Contains(t, string(res.Body), "重新")
	assertRowCount(t, h, &domain.User{}, 1, "id = ? AND phone = ? AND nickname = ?", uid, corrected, f.Teacher.Nickname)
	// 新版不提交未改的号码，昵称可以保存。
	delete(form, "phone")
	res = h.PutJSONWithToken(t, path, token, form)
	require.Equal(t, http.StatusOK, res.Status)
	assertRowCount(t, h, &domain.User{}, 1, "id = ? AND phone = ? AND nickname = ?", uid, corrected, "新昵称")

	appID, openID := uniqueWxAppID(), uniqueOpenID("stale-edit")
	seedSharedClient(t, h, appID, domain.ClientRoleParent)
	pending := pendingLogin(t, h, appID, openID)
	cleanupBindUsers(t, h, appID, openID, pending.User.ID)
	code := uniqueCode("stale-edit")
	h.WeChat.StubPhoneNumber(code, f.Teacher.Phone)
	bind := h.PostJSONWithToken(t, "/api/v1/common/user/bind-parent-phone", pending.Token,
		map[string]any{"wx_phone_code": code, "kindergarten_id": kg})
	require.Equal(t, 40031, bind.EnvelopeCode(t))
	assertRowCount(t, h, &domain.StudentParent{}, 1, "user_id = ?", uid)
	assertRowCount(t, h, &domain.UserIdentity{}, 1, "user_id = ?", pending.User.ID)
}

func TestTeacherEditPhoneGuards(t *testing.T) {
	for _, mode := range []string{"legacy", "stale", "parent", "other_garden", "bound", "occupied", "invalid_class", "invalid_phone", "success"} {
		t.Run(mode, func(t *testing.T) {
			h := authharness.New(t)
			f, _ := teacherLifecycle(t, h)
			path, token, form := teacherEditForm(t, h, f)
			uid, kg := f.Teacher.ID, f.KG.ID
			replacement := uniquePhone()
			form["original_phone"] = form["phone"]
			form["phone"] = replacement
			want := http.StatusConflict
			switch mode {
			case "legacy":
				delete(form, "original_phone")
			case "stale":
				form["original_phone"] = uniquePhone()
			case "parent":
				require.NoError(t, h.DB.Create(&domain.UserRole{UserID: uid, Role: domain.ClientRoleParent, KindergartenID: &kg}).Error)
			case "other_garden":
				other := seedKindergartenWithChannel(t, h, "另一园", domain.AppChannelShared)
				role := &domain.UserRole{UserID: uid, Role: domain.ClientRoleTeacher, KindergartenID: &other.ID}
				require.NoError(t, h.DB.Create(role).Error)
				t.Cleanup(func() { h.HardDelete(t, &domain.UserRole{}, "id = ?", role.ID) })
			case "bound":
				seedIdentityFor(t, h, uid, f.AppID, uniqueOpenID("bound-edit"))
			case "occupied":
				seedParentAccount(t, h, replacement, f.KG)
			case "invalid_class":
				form["class_assignments"] = []map[string]any{{"class_id": 0, "title": "head"}}
				want = http.StatusBadRequest
			case "invalid_phone":
				form["phone"] = redact.Phone(replacement)
				want = http.StatusBadRequest
			case "success":
				want = http.StatusOK
			}
			resp := h.PutJSONWithToken(t, path, token, form)
			require.Equal(t, want, resp.Status)
			const audit = "kindergarten_id = ? AND module = 'teachers' AND action = 'update' AND target_id = ?"
			if want != http.StatusOK {
				assertRowCount(t, h, &domain.User{}, 1, "id = ? AND phone = ? AND nickname = ?", uid, f.Teacher.Phone, f.Teacher.Nickname)
				assertRowCount(t, h, &domain.TeacherProfile{}, 1, "user_id = ? AND education = ''", uid)
				assertRowCount(t, h, &domain.OperationLog{}, 0, audit, kg, uid)
				return
			}
			assertRowCount(t, h, &domain.User{}, 1, "id = ? AND phone = ? AND nickname = ?", uid, replacement, "新昵称")
			assertRowCount(t, h, &domain.TeacherInvitation{}, 0, "user_id=? AND kindergarten_id=? AND status=?", uid, kg, domain.TeacherInvitationPending)
			var log domain.OperationLog
			require.NoError(t, h.DB.Where(audit, kg, uid).First(&log).Error)
			for _, phone := range []string{f.Teacher.Phone, replacement} {
				require.NotContains(t, log.Detail, phone)
				require.Contains(t, log.Detail, redact.Phone(phone))
			}
		})
	}
}

func TestTeacherEditBoundAccountAllowsUnchangedPhone(t *testing.T) {
	h := authharness.New(t)
	f, _ := teacherLifecycle(t, h)
	path, token, form := teacherEditForm(t, h, f)
	identity := seedIdentityFor(t, h, f.Teacher.ID, f.AppID, uniqueOpenID("bound-echo"))
	form["class_assignments"] = []map[string]any{{"class_id": f.Class.ID, "title": "assistant"}}
	resp := h.PutJSONWithToken(t, path, token, form)
	require.Equal(t, http.StatusOK, resp.Status)
	assertRowCount(t, h, &domain.User{}, 1, "id = ? AND phone = ? AND nickname = ?", f.Teacher.ID, f.Teacher.Phone, "新昵称")
	assertRowCount(t, h, &domain.ClassTeacher{}, 1, "user_id = ? AND class_id = ? AND title = ?", f.Teacher.ID, f.Class.ID, domain.TeacherTitleAssistant)
	assertRowCount(t, h, &domain.UserIdentity{}, 1, "id = ? AND user_id = ?", identity.ID, f.Teacher.ID)
	assertRowCount(t, h, &domain.TeacherInvitation{}, 1, "user_id=? AND kindergarten_id=? AND status=?", f.Teacher.ID, f.KG.ID, domain.TeacherInvitationPending)
}

func TestTeacherEditPhoneConcurrentCorrection(t *testing.T) {
	h := authharness.New(t)
	f, _ := teacherLifecycle(t, h)
	path, token, form := teacherEditForm(t, h, f)
	corrected := uniquePhone()
	form["original_phone"], form["phone"] = form["phone"], uniquePhone()
	// 请求读到表单基准后，另一个管理员先提交了更正。
	afterAccountRead(t, h, f.Teacher.ID, func() {
		require.NoError(t, h.DB.Model(&domain.User{}).Where("id = ?", f.Teacher.ID).Update("phone", corrected).Error)
	})
	resp := h.PutJSONWithToken(t, path, token, form)
	require.Equal(t, http.StatusConflict, resp.Status)
	assertRowCount(t, h, &domain.User{}, 1, "id = ? AND phone = ? AND nickname = ?", f.Teacher.ID, corrected, f.Teacher.Nickname)
	assertRowCount(t, h, &domain.OperationLog{}, 0, "kindergarten_id = ? AND module = ?", f.KG.ID, "teachers")
}

func TestTeacherEditPhoneRollsBackOnAuditFailure(t *testing.T) {
	h := authharness.New(t)
	f, _ := teacherLifecycle(t, h)
	path, token, form := teacherEditForm(t, h, f)
	form["original_phone"], form["phone"] = form["phone"], uniquePhone()
	form["class_assignments"] = []map[string]any{{"class_id": f.Class.ID, "title": "assistant"}}
	const name = "test:teacher_edit_audit_failure"
	require.NoError(t, h.DB.Callback().Create().Before("gorm:create").Register(name, func(tx *gorm.DB) {
		if tx.Statement.Table == "operation_logs" {
			_ = tx.AddError(errors.New("audit unavailable"))
		}
	}))
	t.Cleanup(func() { _ = h.DB.Callback().Create().Remove(name) })
	resp := h.PutJSONWithToken(t, path, token, form)
	require.Equal(t, http.StatusInternalServerError, resp.Status)
	assertRowCount(t, h, &domain.User{}, 1, "id = ? AND phone = ? AND nickname = ?", f.Teacher.ID, f.Teacher.Phone, f.Teacher.Nickname)
	assertRowCount(t, h, &domain.TeacherProfile{}, 1, "user_id = ? AND education = ''", f.Teacher.ID)
	assertRowCount(t, h, &domain.ClassTeacher{}, 1, "user_id = ? AND class_id = ? AND title = ?", f.Teacher.ID, f.Class.ID, domain.TeacherTitleHead)
}

func TestParentEditPreservesConcurrentPhoneCorrection(t *testing.T) {
	h := authharness.New(t)
	kg := seedKindergartenWithChannel(t, h, "家长编辑", domain.AppChannelShared)
	parent := seedParentAccount(t, h, uniquePhone(), kg)
	child := seedSupportChild(t, h, kg, parent.ID, "甲")
	token := adminSupportToken(t, h, kg.ID)
	path := fmt.Sprintf("/api/v1/admin/parents/%d", parent.ID)
	corrected := uniquePhone()
	t.Cleanup(func() {
		h.HardDelete(t, &domain.OperationLog{}, "kindergarten_id = ? AND module = ?", kg.ID, "parents")
	})
	afterAccountRead(t, h, parent.ID, func() {
		res := h.PutJSONWithToken(t, path+"/phone", token, map[string]string{"phone": corrected})
		require.Equal(t, http.StatusOK, res.Status)
	})
	resp := h.PutJSONWithToken(t, path, token, map[string]any{
		"nickname":         "家长新昵称",
		"student_bindings": []map[string]any{{"student_id": child.ID, "relation": "father", "is_primary": true}},
	})
	require.Equal(t, http.StatusOK, resp.Status)
	assertRowCount(t, h, &domain.User{}, 1, "id = ? AND phone = ? AND nickname = ?", parent.ID, corrected, "家长新昵称")
	assertRowCount(t, h, &domain.StudentParent{}, 1, "user_id = ? AND student_id = ? AND relation = ?", parent.ID, child.ID, domain.RelationFather)
}

// 现在编辑事务从园所锁开始，必须在取得锁之前模拟另一个管理员更正。
// 在原事务中先取一个一致读快照，确保最新号码只能由后续锁定读取得。
func afterAccountRead(t *testing.T, h *authharness.Harness, uid uint64, change func()) {
	t.Helper()
	const name = "test:profile_phone_correction"
	changed := false
	require.NoError(t, h.DB.Callback().Query().Before("gorm:query").Register(name, func(tx *gorm.DB) {
		_, garden := tx.Statement.Dest.(*domain.Kindergarten)
		_, locking := tx.Statement.Clauses["FOR"]
		if changed || !garden || !locking {
			return
		}
		changed = true
		var snapshot domain.User
		require.NoError(t, tx.Session(&gorm.Session{NewDB: true}).First(&snapshot, uid).Error)
		require.Equal(t, uid, snapshot.ID)
		change()
	}))
	t.Cleanup(func() {
		_ = h.DB.Callback().Query().Remove(name)
		require.True(t, changed)
	})
}

func TestTeacherEditDetailMasksReadOnlyAdmin(t *testing.T) {
	h := authharness.New(t)
	f, _ := teacherLifecycle(t, h)
	path, _, form := teacherEditForm(t, h, f)
	viewer, err := auth.SignAccess(h.Secret, "990002", []string{"admin"}, f.KG.ID, time.Hour)
	require.NoError(t, err)
	view := h.Get(t, path, viewer)
	require.Equal(t, http.StatusOK, view.Status)
	var detail map[string]any
	view.DecodeData(t, &detail)
	require.Equal(t, redact.Phone(f.Teacher.Phone), detail["phone"])
	require.NotContains(t, string(view.Body), f.Teacher.Phone)
	require.Equal(t, http.StatusForbidden, h.PutJSONWithToken(t, path, viewer, form).Status)
}
