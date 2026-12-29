package authharness_test

import (
	"context"
	"fmt"
	"strings"
	"testing"
	"time"

	"github.com/stretchr/testify/require"

	"kindergarten-server/internal/domain"
	"kindergarten-server/internal/middleware"
	"kindergarten-server/internal/service"
)

type directoryPerson struct {
	Nickname, Avatar, Name, Relation string
	StudentName                      string `json:"student_name"`
}

type directoryResult struct {
	ID                                          uint64
	Title, Content, Reason, Type                string
	Creator, Applicant, Reviewer, User, Teacher directoryPerson
	Parents                                     []directoryPerson
	List, Replies, Responses, Supplements       []directoryResult
	Growth, Notice                              *directoryResult
}

type familyDirectory struct {
	*dmpGarden
	token                    string
	child                    domain.Student
	teacherID, parentID      uint64
	notice, task, log, leave uint64
	teacher, parent          string
}

const directoryURL = "https://wx.qlogo.cn/directory-"

func newFamilyDirectory(t *testing.T) (*familyDirectory, *familyDirectory) {
	t.Helper()
	lab := newBusinessLab(t)
	h := lab.h
	routes := h.Authenticated.Group("/parent", middleware.RequireDedicatedMiniapp, middleware.RequireConsent(businessConsent{h.Auth}))
	routes.GET("/student/profile", h.Handler.ParentStudentProfile)
	routes.GET("/home/feeds", h.Handler.ParentHomeFeeds)
	routes.GET("/leaves", h.Handler.ParentListLeaves)
	routes.GET("/leaves/:id", h.Handler.ParentGetLeave)
	routes.GET("/notices", h.Handler.ParentListNotices)
	routes.GET("/tasks", h.Handler.ParentListTasks)
	routes.GET("/growth/feed", h.Handler.ParentGrowthFeed)
	routes.GET("/growth/feed/:id/comments", h.Handler.ParentGrowthComments)

	a := &familyDirectory{dmpGarden: lab.open(), teacher: "teacher-alpha", parent: "parent-alpha"}
	b := &familyDirectory{dmpGarden: lab.open(), teacher: "teacher-beta", parent: "parent-beta"}
	// Both people legitimately belong to both schools in the same role.
	// Each has two independent app identities and one legacy account.
	for _, role := range []string{"parent", "teacher"} {
		oid := uniqueOpenID("directory-" + role)
		uid := seedMember(t, h, a.app(role), oid, memberRole{role, a.kg}, memberRole{role, b.kg}).ID
		seedIdentityFor(t, h, uid, b.app(role), oid)
		t.Cleanup(func() {
			require.NoError(t, h.DB.Exec("DELETE FROM dedicated_user_profiles WHERE user_id=?", uid).Error)
		})
		for _, g := range []*familyDirectory{a, b} {
			g.member(uid, role, uniquePhone())
			alias := g.parent
			if role == "parent" {
				g.parentID = uid
				require.NoError(t, h.DB.Where("kindergarten_id=?", g.kg.ID).First(&g.child).Error)
			} else {
				alias = g.teacher
				g.teacherID = uid
				link := &domain.ClassTeacher{ClassID: g.child.ClassID, UserID: uid, Title: domain.TeacherTitleHead, Status: 1}
				require.NoError(t, h.DB.Create(link).Error)
				t.Cleanup(func() { h.HardDelete(t, link, "id=?", link.ID) })
			}
			token := g.login(role, oid).Token
			expectBusiness(t, h.PostJSONWithToken(t, "/api/v1/common/consent", token, map[string]any{"policy_version": service.CurrentPrivacyPolicyVersion}), 200, nil)
			expectBusiness(t, h.PutJSONWithToken(t, "/api/v1/common/user/profile", token, map[string]any{"nickname": alias}), 200, nil)
			expectBusiness(t, h.PutJSONWithToken(t, "/api/v1/common/user/avatar", token, map[string]any{"avatar": directoryURL + alias}), 200, nil)
			if role == "parent" {
				g.token = token
			}
		}
		require.NoError(t, h.DB.Model(&domain.User{}).Where("id=?", uid).Updates(map[string]any{
			"nickname": "global-" + role, "avatar": directoryURL + "global-" + role,
		}).Error)
	}
	for _, g := range []*familyDirectory{a, b} {
		g.seedRecords(t)
	}
	return a, b
}

func (g *familyDirectory) seedRecords(t *testing.T) {
	t.Helper()
	save := func(model any, id *uint64) {
		t.Helper()
		require.NoError(t, g.h.DB.Create(model).Error)
		t.Cleanup(func() { g.h.HardDelete(t, model, "id=?", *id) })
	}
	now := time.Now()
	kg, class := g.kg.ID, g.child.ClassID
	notice := &domain.Notice{KindergartenID: kg, ClassID: class, CreatorID: g.teacherID, Title: "bulletin", Content: "notice-body", Category: domain.NoticeCategoryOther, Status: domain.NoticeStatusPublished, PublishedAt: &now}
	save(notice, &notice.ID)
	target := &domain.NoticeTarget{KindergartenID: kg, NoticeID: notice.ID, ClassID: class}
	save(target, &target.ID)
	growth := &domain.GrowthDailyLog{KindergartenID: kg, ClassID: class, CreatorID: g.teacherID, Date: now, Content: "growth-body", TargetType: 1, SyncToFeed: true}
	save(growth, &growth.ID)
	comment := &domain.GrowthComment{LogID: growth.ID, UserID: g.parentID, Content: "parent-comment"}
	save(comment, &comment.ID)
	reply := &domain.GrowthComment{LogID: growth.ID, UserID: g.teacherID, Content: "teacher-reply", ParentID: &comment.ID}
	save(reply, &reply.ID)
	leave := &domain.LeaveRequest{KindergartenID: kg, ClassID: class, ApplicantID: g.parentID, StudentID: g.child.ID, Reason: "leave-body", StartDate: now, EndDate: now, Days: 1, Status: domain.LeaveStatusApproved, ReviewerID: &g.teacherID, ReviewedAt: &now}
	save(leave, &leave.ID)
	task := &domain.ParentTask{KindergartenID: kg, ClassID: class, CreatorID: g.teacherID, Title: "homework", Frequency: domain.TaskFrequencyOnce, StartDate: now.AddDate(0, 0, -1), EndDate: now.AddDate(0, 0, 1), Status: 1}
	save(task, &task.ID)
	main := &domain.TaskResponse{KindergartenID: kg, TaskID: task.ID, TeacherID: g.teacherID, ResponseType: domain.TaskResponseSingle, Content: "response"}
	save(main, &main.ID)
	in := &domain.TaskCheckIn{TaskID: task.ID, StudentID: g.child.ID, UserID: g.parentID, ResponseID: main.ID, Date: now, Version: 1}
	save(in, &in.ID)
	extra := &domain.TaskResponse{KindergartenID: kg, TaskID: task.ID, TeacherID: g.teacherID, ResponseType: domain.TaskResponseSingle, Content: "extra"}
	save(extra, &extra.ID)
	link := &domain.TaskResponseSupplement{KindergartenID: kg, CheckInID: in.ID, ResponseID: extra.ID}
	save(link, &link.ID)
	g.notice, g.log, g.task, g.leave = notice.ID, growth.ID, task.ID, leave.ID
}

func (g *familyDirectory) read(t *testing.T, path string) directoryResult {
	t.Helper()
	r := g.h.Get(t, "/api/v1/parent/"+path+studentQuery(g.child.ID), g.token)
	var data directoryResult
	expectBusiness(t, r, 200, &data)
	for _, marker := range []string{"global-", "identity_id", "member_version", "contact_id"} {
		if strings.Contains(string(r.Body), marker) {
			t.Errorf("directory %s mismatch", marker)
		}
	}
	return data
}

func (g *familyDirectory) check(t *testing.T, teacher, parent string) {
	t.Helper()
	person := func(t *testing.T, p directoryPerson, name string, avatar bool) {
		t.Helper()
		require.Equal(t, name, p.Nickname)
		expected := ""
		if name != "" && avatar {
			expected = directoryURL + name
		}
		require.True(t, p.Avatar == expected, "directory avatar mismatch")
	}
	t.Run("family", func(t *testing.T) {
		data := g.read(t, "student/profile")
		require.Len(t, data.Parents, 1)
		person(t, data.Parents[0], parent, true)
		require.Equal(t, parent, data.Parents[0].Name)
	})
	t.Run("home", func(t *testing.T) {
		data := g.read(t, "home/feeds")
		require.Len(t, data.List, 2)
		for _, item := range data.List {
			if item.Type == "notice" {
				require.NotNil(t, item.Notice)
				person(t, item.Notice.Creator, teacher, true)
			} else {
				require.Equal(t, "growth", item.Type)
				require.NotNil(t, item.Growth)
				person(t, item.Growth.Creator, teacher, false)
			}
		}
	})
	for _, row := range []struct {
		path string
		id   uint64
	}{
		{"notices", g.notice}, {"tasks", g.task}, {"growth/feed", g.log}, {"leaves", g.leave},
	} {
		for _, detail := range []bool{false, true} {
			path := row.path
			if detail {
				path += fmt.Sprintf("/%d", row.id)
			}
			t.Run(path, func(t *testing.T) {
				item := g.read(t, path)
				if !detail {
					require.Len(t, item.List, 1)
					item = item.List[0]
				}
				require.Equal(t, row.id, item.ID)
				if row.path == "leaves" {
					require.Equal(t, "leave-body", item.Reason)
					nick := parent
					if nick == "" {
						nick = "家长"
					}
					person(t, item.Applicant, nick, false)
					person(t, item.Reviewer, teacher, detail)
					return
				}
				person(t, item.Creator, teacher, true)
				if row.path == "tasks" && detail {
					require.Len(t, item.Responses, 1)
					response := item.Responses[0]
					person(t, response.Teacher, teacher, false)
					require.Len(t, response.Supplements, 1)
					person(t, response.Supplements[0].Teacher, teacher, false)
				}
			})
		}
	}
	t.Run("comments", func(t *testing.T) {
		data := g.read(t, fmt.Sprintf("growth/feed/%d/comments", g.log))
		require.Len(t, data.List, 1)
		comment := data.List[0]
		person(t, comment.User, parent, true)
		require.Len(t, comment.Replies, 1)
		person(t, comment.Replies[0].User, teacher, true)
		require.Empty(t, comment.Replies[0].User.StudentName)
	})
}

func TestDedicatedFamilyDirectory(t *testing.T) {
	a, b := newFamilyDirectory(t)
	t.Run("alpha", func(t *testing.T) { a.check(t, a.teacher, a.parent) })
	t.Run("beta", func(t *testing.T) { b.check(t, b.teacher, b.parent) })
	t.Run("former-teacher", func(t *testing.T) {
		require.NoError(t, a.h.DB.Model(&domain.ClassTeacher{}).Where("class_id=? AND user_id=?", a.child.ClassID, a.teacherID).Update("status", 0).Error)
		a.check(t, "", a.parent)
	})
	t.Run("unassigned", func(t *testing.T) {
		require.NoError(t, b.h.DB.Exec("DELETE FROM dedicated_user_profiles WHERE kindergarten_id=?", b.kg.ID).Error)
		b.check(t, "", "")
	})
	// The shared path must continue to resolve the global profile.
	pc := &service.ParentPortalContext{UserID: a.parentID, KindergartenID: a.kg.ID, CurrentStudent: &a.child, Students: []domain.Student{a.child}}
	task, err := a.h.ParentPortal.GetTask(context.Background(), pc, a.task)
	require.NoError(t, err)
	require.Equal(t, "global-teacher", task["creator"].(map[string]any)["nickname"])
}

func TestDedicatedFamilyDirectoryAudience(t *testing.T) {
	g, _ := newFamilyDirectory(t)
	h := g.h
	// A valid parent in this garden may have a child outside the class or
	// outside a targeted post. Neither case grants a display on this log.
	oid := uniqueOpenID("other-parent")
	uid := seedMember(t, h, g.app("parent"), oid, memberRole{"parent", g.kg}).ID
	g.member(uid, "parent", uniquePhone())
	token := g.login("parent", oid).Token
	expectBusiness(t, h.PostJSONWithToken(t, "/api/v1/common/consent", token, map[string]any{"policy_version": service.CurrentPrivacyPolicyVersion}), 200, nil)
	t.Cleanup(func() {
		require.NoError(t, h.DB.Exec("DELETE FROM dedicated_user_profiles WHERE user_id=?", uid).Error)
	})
	expectBusiness(t, h.PutJSONWithToken(t, "/api/v1/common/user/profile", token, map[string]any{"nickname": "classmate"}), 200, nil)
	var other domain.Student
	require.NoError(t, h.DB.Where("kindergarten_id=? AND id<>?", g.kg.ID, g.child.ID).First(&other).Error)
	require.NotEqual(t, g.child.ClassID, other.ClassID)
	comment := &domain.GrowthComment{LogID: g.log, UserID: uid, Content: "other-comment"}
	require.NoError(t, h.DB.Create(comment).Error)
	t.Cleanup(func() { h.HardDelete(t, comment, "id=?", comment.ID) })
	check := func(t *testing.T, visible bool) {
		t.Helper()
		result := g.read(t, fmt.Sprintf("growth/feed/%d/comments", g.log))
		require.Len(t, result.List, 2)
		row := result.List[1]
		require.Equal(t, comment.ID, row.ID)
		require.Equal(t, comment.Content, row.Content)
		if visible {
			require.Equal(t, "classmate", row.User.Nickname)
			require.Equal(t, other.Name, row.User.StudentName)
			require.NotEmpty(t, row.User.Relation)
		} else {
			require.Equal(t, directoryPerson{}, row.User)
		}
	}
	t.Run("other-class", func(t *testing.T) { check(t, false) })
	require.NoError(t, h.DB.Model(&other).Update("class_id", g.child.ClassID).Error)
	t.Run("class-feed", func(t *testing.T) { check(t, true) })
	link := &domain.GrowthLogStudent{LogID: g.log, StudentID: g.child.ID}
	require.NoError(t, h.DB.Create(link).Error)
	t.Cleanup(func() { h.HardDelete(t, link, "id=?", link.ID) })
	require.NoError(t, h.DB.Model(&domain.GrowthDailyLog{}).Where("id=?", g.log).Update("target_type", 2).Error)
	t.Run("other-child", func(t *testing.T) { check(t, false) })
	// A management author has no matching dedicated teacher identity.
	admin := seedMember(t, h, "", "", memberRole{"admin", g.kg})
	// The business records predate this account. Restore their references
	// before seedMember deletes its account in the reverse cleanup order.
	t.Cleanup(func() {
		require.NoError(t, h.DB.Model(&domain.Notice{}).Where("id=? AND creator_id=?", g.notice, admin.ID).Update("creator_id", g.teacherID).Error)
		require.NoError(t, h.DB.Model(&domain.LeaveRequest{}).Where("id=? AND reviewer_id=?", g.leave, admin.ID).Update("reviewer_id", g.teacherID).Error)
	})
	require.NoError(t, h.DB.Model(admin).Updates(map[string]any{"nickname": "global-admin", "avatar": directoryURL + "global-admin"}).Error)
	require.NoError(t, h.DB.Model(&domain.Notice{}).Where("id=?", g.notice).Update("creator_id", admin.ID).Error)
	require.NoError(t, h.DB.Model(&domain.LeaveRequest{}).Where("id=?", g.leave).Update("reviewer_id", admin.ID).Error)
	t.Run("management", func(t *testing.T) {
		notice := g.read(t, fmt.Sprintf("notices/%d", g.notice))
		require.Equal(t, "notice-body", notice.Content)
		require.Equal(t, directoryPerson{}, notice.Creator)
		leave := g.read(t, fmt.Sprintf("leaves/%d", g.leave))
		require.Equal(t, "leave-body", leave.Reason)
		require.Equal(t, directoryPerson{}, leave.Reviewer)
	})
}
