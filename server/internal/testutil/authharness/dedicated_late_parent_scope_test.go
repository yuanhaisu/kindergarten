package authharness_test

import (
	"fmt"
	"net/http"
	"strings"
	"testing"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"

	"kindergarten-server/internal/auth"
	"kindergarten-server/internal/domain"
	"kindergarten-server/internal/middleware"
	"kindergarten-server/internal/service"
	"kindergarten-server/internal/testutil/authharness"
)

// TC-DMP-0014. Each client serves its own garden channel. Give the same
// applicant two enrolled children in each garden to exercise both scopes.
func TestDedicatedAndSharedParentLeaveSiblingPagination(t *testing.T) {
	h := authharness.New(t)
	g := newDMPLab(t, h).open()
	shared := seedKindergartenWithChannel(t, h, "合成共享园", domain.AppChannelShared)
	sharedApp := uniqueAppID("shared-leave")
	seedSharedClient(t, h, sharedApp, domain.ClientRoleParent)
	oid := uniqueOpenID("sibling-leave")
	applicant := seedMember(t, h, g.app("parent"), oid, memberRole{"parent", g.kg}, memberRole{"parent", shared})
	seedIdentityFor(t, h, applicant.ID, sharedApp, oid)
	g.member(applicant.ID, "parent", uniquePhone())

	var first domain.Student
	require.NoError(t, h.DB.Where("kindergarten_id=?", g.kg.ID).First(&first).Error)
	second := seedSupportChild(t, h, g.kg, applicant.ID, "合成专属同胞")
	sharedFirst := seedSupportChild(t, h, shared, applicant.ID, "合成共享幼儿")
	sharedSecond := seedSupportChild(t, h, shared, applicant.ID, "合成共享同胞")
	t.Cleanup(func() {
		h.HardDelete(t, &domain.LeaveRequest{}, "kindergarten_id IN ?", []uint64{g.kg.ID, shared.ID})
		h.HardDelete(t, &domain.UserConsent{}, "user_id=?", applicant.ID)
	})

	routes := h.Authenticated.Group("/parent/leaves", middleware.RequireConsent(businessConsent{h.Auth}))
	routes.GET("", h.Handler.ParentListLeaves)
	routes.POST("", h.Handler.ParentCreateLeave)
	const leaves = "/api/v1/parent/leaves"
	dedicatedToken := g.login("parent", oid).Token
	sharedToken := loginWithClient(t, h, sharedApp, oid).Token
	for _, token := range []string{dedicatedToken, sharedToken} {
		expectBusiness(t, h.PostJSONWithToken(t, "/api/v1/common/consent", token, gin.H{"policy_version": service.CurrentPrivacyPolicyVersion}), 200, nil)
	}

	type person struct{ ID uint64 }
	type entry struct {
		ID        uint64
		Student   person
		Applicant person
	}
	create := func(token, query string, child uint64) entry {
		t.Helper()
		input := service.ParentLeaveInput{StudentID: child, Reason: "合成待审批请假", StartDate: "2027-03-22", EndDate: "2027-03-23"}
		var created struct{ ID uint64 }
		expectBusiness(t, h.PostJSONWithToken(t, leaves+query, token, input), 201, &created)
		require.NotZero(t, created.ID)
		return entry{ID: created.ID, Student: person{ID: child}, Applicant: person{ID: applicant.ID}}
	}
	firstLeave := create(dedicatedToken, studentQuery(first.ID), first.ID)
	secondLeave := create(dedicatedToken, studentQuery(second.ID), second.ID)
	sharedFirstLeave := create(sharedToken, "", sharedFirst.ID)
	sharedSecondLeave := create(sharedToken, "", sharedSecond.ID)

	checkPage := func(token, extraQuery string, page, total, all int, want ...entry) {
		t.Helper()
		var got struct {
			Total    *int
			Page     int
			PageSize int `json:"page_size"`
			Stats    map[string]int
			List     []entry
		}
		path := fmt.Sprintf("%s?page=%d&page_size=1%s", leaves, page, extraQuery)
		expectBusiness(t, h.Get(t, path, token), 200, &got)
		require.Equal(t, &total, got.Total)
		require.Equal(t, page, got.Page)
		require.Equal(t, 1, got.PageSize)
		require.Equal(t, map[string]int{"all": all, "pending": all, "approved": 0}, got.Stats)
		require.NotNil(t, got.List)
		require.ElementsMatch(t, want, got.List)
	}
	for _, item := range []entry{firstLeave, secondLeave} {
		selected := fmt.Sprintf("&student_id=%d", item.Student.ID)
		checkPage(dedicatedToken, selected, 1, 1, 1, item)
		checkPage(dedicatedToken, selected, 2, 1, 1)
		checkPage(dedicatedToken, selected+"&status=approved", 1, 0, 1)
	}
	checkPage(sharedToken, "", 1, 2, 2, sharedSecondLeave)
	checkPage(sharedToken, "", 2, 2, 2, sharedFirstLeave)
	checkPage(sharedToken, "&status=approved", 1, 0, 2)
}

// TC-DMP-0014. The applicant, garden and role are identical on both
// synthetic requests. Only the selected child distinguishes the two records.
func TestDedicatedParentLeaveGraduatedSibling(t *testing.T) {
	lab := newBusinessLab(t)
	f := privateMediaInGarden(t, lab.open())
	h, g := f.h, f.garden
	graduate := f.pc.CurrentStudent
	active := seedSupportChild(t, h, g.kg, f.pc.UserID, "合成在读同胞")
	t.Cleanup(func() {
		h.HardDelete(t, &domain.LeaveAttachment{}, "leave_id IN (SELECT id FROM leave_requests WHERE kindergarten_id=?)", g.kg.ID)
		h.HardDelete(t, &domain.LeaveRequest{}, "kindergarten_id=?", g.kg.ID)
		h.HardDelete(t, &domain.OperationLog{}, "kindergarten_id=?", g.kg.ID)
	})
	routes := h.Authenticated.Group("/parent/leaves", middleware.RequireDedicatedMiniapp, lab.trackMedia, middleware.RequireConsent(businessConsent{h.Auth}))
	routes.GET("", h.Handler.ParentListLeaves)
	routes.GET("/:id", h.Handler.ParentGetLeave)
	routes.POST("", h.Handler.ParentCreateLeave)
	routes.PUT("/:id", h.Handler.ParentUpdateLeave)
	routes.PUT("/:id/cancel", h.Handler.ParentCancelLeave)

	const leaves = "/api/v1/parent/leaves"
	before := f.parentLogin.Token
	claims, err := auth.ParseAccess(h.Secret, before)
	require.NoError(t, err)
	expectBusiness(t, h.PostJSONWithToken(t, "/api/v1/common/consent", before, gin.H{"policy_version": service.CurrentPrivacyPolicyVersion}), 200, nil)
	file := f.upload(t, "parent", "leave")
	contact := &service.ParentLeaveContactInput{Name: "合成联系人", Phone: businessTestPhone()}
	create := func(student uint64, reason string, withImage bool) uint64 {
		t.Helper()
		in := service.ParentLeaveInput{StudentID: student, Reason: reason, StartDate: "2027-03-22", EndDate: "2027-03-23"}
		if withImage {
			in.EmergencyContact = contact
			in.Attachments = []service.ParentLeaveAttachmentInput{{FileURL: file.FileURL, FileType: "image"}}
		}
		var created struct{ ID uint64 }
		expectBusiness(t, h.PostJSONWithToken(t, leaves+studentQuery(student), before, in), 201, &created)
		require.NotZero(t, created.ID)
		return created.ID
	}
	const oldReason = "合成毕业前请假"
	oldID, liveID := create(graduate.ID, oldReason, true), create(active.ID, "合成在读请假", false)
	oldPath, livePath := fmt.Sprintf("%s/%d", leaves, oldID), fmt.Sprintf("%s/%d", leaves, liveID)
	oldQuery, liveQuery := studentQuery(graduate.ID), studentQuery(active.ID)
	// Both children are still enrolled. A body field cannot choose a child,
	// and paging/status must never broaden the counts to include a sibling.
	body := service.ParentLeaveInput{StudentID: active.ID, Reason: "合成另单", StartDate: "2027-03-26", EndDate: "2027-03-27"}
	expectBusiness(t, h.Get(t, leaves, before), 422, nil)
	expectBusiness(t, h.PostJSONWithToken(t, leaves, before, body), 422, nil)
	expectBusiness(t, h.PostJSONWithToken(t, leaves+oldQuery, before, body), 403, nil)
	expectBusiness(t, h.Get(t, livePath, before), 422, nil)
	expectBusiness(t, h.PutJSONWithToken(t, livePath, before, body), 422, nil)
	expectBusiness(t, h.PutJSONWithToken(t, livePath+"/cancel", before, nil), 422, nil)
	expectBusiness(t, h.Get(t, livePath+oldQuery, before), 404, nil)
	expectBusiness(t, h.PutJSONWithToken(t, livePath+oldQuery, before, body), 404, nil)
	expectBusiness(t, h.PutJSONWithToken(t, livePath+"/cancel"+oldQuery, before, nil), 404, nil)
	for query, want := range map[string]uint64{oldQuery: oldID, liveQuery: liveID} {
		var data struct {
			Total int
			Stats map[string]int
			List  []struct{ ID uint64 }
		}
		expectBusiness(t, h.Get(t, leaves+query, before), 200, &data)
		require.Equal(t, 1, data.Total)
		require.Len(t, data.List, 1)
		require.Equal(t, want, data.List[0].ID)
		require.Equal(t, map[string]int{"all": 1, "pending": 1, "approved": 0}, data.Stats)
		var filtered struct {
			Total int
			Stats map[string]int
		}
		expectBusiness(t, h.Get(t, leaves+query+"&status=approved", before), 200, &filtered)
		require.Zero(t, filtered.Total)
		require.Equal(t, data.Stats, filtered.Stats)
	}
	var old struct {
		Attachments []service.UploadResult
		Contact     *service.ParentLeaveContactInput `json:"emergency_contact"`
	}
	start := time.Now()
	calls := lab.mediaCalls
	expectBusiness(t, h.Get(t, oldPath+oldQuery, before), 200, &old)
	require.Equal(t, calls+1, lab.mediaCalls)
	require.Len(t, old.Attachments, 1)
	require.True(t, old.Contact != nil && *old.Contact == *contact)
	growthPhotoExpiry(t, old.Attachments[0].FileURL, file.FileURL, "", start, time.Now())

	// Use the status service, including its change to the member version.
	family := retainedFamily{dmpGarden: g, child: *graduate}
	family.graduate(t)
	expectBusiness(t, h.Get(t, leaves+liveQuery, before), 401, nil)
	var login service.LoginResult
	expectBusiness(t, h.PostJSON(t, "/api/v1/auth/login/wechat", g.credentials("parent", claims.OpenID)), 200, &login)
	require.False(t, login.AlbumReadOnly)
	require.NotNil(t, login.User)
	require.Equal(t, f.pc.UserID, login.User.ID)
	token := login.Token
	expectBusiness(t, h.Get(t, leaves, token), 422, nil)
	expectBusiness(t, h.Get(t, leaves+oldQuery, token), 403, nil)

	list := func(filter string, total, pending int) {
		t.Helper()
		var got struct {
			Total int
			Stats map[string]int
			List  []struct {
				ID      uint64
				Student struct{ ID uint64 }
			}
		}
		r := h.Get(t, leaves+liveQuery+filter, token)
		expectBusiness(t, r, 200, &got)
		require.Equal(t, total, got.Total)
		require.Len(t, got.List, total)
		if total == 1 {
			require.Equal(t, liveID, got.List[0].ID)
			require.Equal(t, active.ID, got.List[0].Student.ID)
		}
		require.Equal(t, map[string]int{"all": 1, "pending": pending, "approved": 0}, got.Stats)
		for _, hidden := range []string{oldReason, contact.Name, contact.Phone, file.FileURL, "Signature="} {
			require.False(t, strings.Contains(string(r.Body), hidden), "unexpected sibling data in list")
		}
	}
	list("", 1, 1)
	list("&status=approved", 0, 1)
	stable := lab.unchanged(t,
		businessRows{"leave_requests", "kindergarten_id=?", g.kg.ID},
		businessRows{"leave_attachments", "leave_id IN ?", []uint64{oldID, liveID}},
	)
	denied := h.Get(t, oldPath+liveQuery, token)
	expectBusiness(t, denied, 404, nil)
	require.Equal(t, 40400, denied.EnvelopeCode(t))
	for _, hidden := range []string{oldReason, contact.Name, contact.Phone, file.FileURL} {
		require.False(t, strings.Contains(string(denied.Body), hidden), "unexpected sibling data in denial")
	}
	stable()
	edit := gin.H{"reason": "合成更新"}
	expectBusiness(t, h.PutJSONWithToken(t, oldPath+liveQuery, token, edit), 404, nil)
	stable()
	expectBusiness(t, h.PutJSONWithToken(t, oldPath+"/cancel"+liveQuery, token, nil), 404, nil)
	stable()

	// Ensure the same routes still work on the selected child's pending form.
	expectBusiness(t, h.PutJSONWithToken(t, livePath+liveQuery, token, edit), 200, nil)
	var detail struct {
		Reason      string
		Attachments []service.UploadResult
	}
	expectBusiness(t, h.Get(t, livePath+liveQuery, token), 200, &detail)
	require.Equal(t, edit["reason"], detail.Reason)
	require.Empty(t, detail.Attachments)
	expectBusiness(t, h.PutJSONWithToken(t, livePath+"/cancel"+liveQuery, token, nil), 200, nil)
	list("&status=pending", 0, 0)
	list("&status=canceled", 1, 0)
	assertRowCount(t, h, &domain.LeaveRequest{}, 1, "id=? AND student_id=? AND status=? AND reason=?", oldID, graduate.ID, domain.LeaveStatusPending, oldReason)
	assertRowCount(t, h, &domain.LeaveAttachment{}, 1, "leave_id=? AND file_url=?", oldID, file.FileURL)
}

// The previous designation and a live code must survive a
// rejected replacement. A second, valid authorization makes this a real write.
func TestDedicatedParentPickupLateRevocation(t *testing.T) {
	for _, cause := range []string{"identity", "graduation", "suspend-resume"} {
		t.Run(cause, func(t *testing.T) {
			lab := newBusinessLab(t)
			g, _ := lab.bindPair(uniqueOpenID("late-parent"))
			h := g.h
			original := g.scanPickup(t)
			next := &domain.PickupAuthorization{StudentID: g.child.ID, CreatorID: g.parentID, Name: "合成替换接走人", Relation: "家长",
				Status: 1, ReviewStatus: 1, AllowPickup: true}
			require.NoError(t, h.DB.Create(next).Error)
			require.NotEqual(t, original.personID, next.ID)
			if cause == "identity" {
				// Unbinding records phone history and revokes class sharing.
				// Only remove the data belonging to this synthetic garden.
				t.Cleanup(func() {
					h.HardDelete(t, &domain.ClassShareDecision{}, "kindergarten_id=?", g.kg.ID)
					require.NoError(t, h.DB.Exec("DELETE FROM dedicated_contact_history WHERE kindergarten_id=?", g.kg.ID).Error)
				})
			}
			assertRowCount(t, h, &domain.PickupDailyDesignation{}, 1, "student_id=? AND authorization_id=?", g.child.ID, original.personID)
			assertRowCount(t, h, &domain.PickupQRCode{}, 1, "student_id=? AND authorization_id=? AND is_active=1", g.child.ID, original.personID)
			stable := lab.unchanged(t,
				businessRows{"pickup_daily_designations", "student_id=?", g.child.ID},
				businessRows{"pickup_qr_codes", "student_id=?", g.child.ID},
				businessRows{"pickup_authorizations", "student_id=?", g.child.ID},
				businessRows{"pickup_verifications", "student_id=?", g.child.ID},
				businessRows{"pickup_records", "student_id=?", g.child.ID},
				businessRows{"messages", "student_id=?", g.child.ID},
			)
			const hook = "dmp_test:late_parent_designation"
			fired := false
			if cause == "suspend-resume" {
				// Keep a business transaction open across a full application cycle.
				cb := h.DB.Callback().Create()
				require.NoError(t, cb.Before("kindergarten:dedicated_write").Register(hook, func(q *gorm.DB) {
					row, ok := q.Statement.Dest.(*domain.PickupDailyDesignation)
					if fired || !ok || row.StudentID != g.child.ID || row.AuthorizationID != next.ID {
						return
					}
					fired = true
					g.act("suspend", "parent", "")
					g.act("resume", "parent", "")
				}))
				defer func() { require.NoError(t, cb.Remove(hook)) }()
			} else {
				// This is the first locking student read inside the pickup repo.
				// The handler has resolved the child and parsed the body. Graduate
				// or unbind before acquiring the row needed by that same change.
				cb := h.DB.Callback().Query()
				require.NoError(t, cb.Before("gorm:query").Register(hook, func(q *gorm.DB) {
					_, student := q.Statement.Dest.(*domain.Student)
					_, locking := q.Statement.Clauses["FOR"]
					if fired || !student || !locking {
						return
					}
					fired = true
					if cause == "graduation" {
						family := retainedFamily{dmpGarden: g.dmpGarden, child: g.child}
						family.graduate(t)
						return
					}
					claims, err := auth.ParseAccess(h.Secret, g.parent.Token)
					require.NoError(t, err)
					path := fmt.Sprintf("/api/v1/admin/parents/%d/identities/%d", g.parentID, claims.IdentityID)
					expectBusiness(t, h.Do(t, http.MethodDelete, path, adminSupportToken(t, h, g.kg.ID), nil), 200, nil)
					assertRowCount(t, h, &domain.UserIdentity{}, 0, "id=?", claims.IdentityID)
				}))
				defer func() { require.NoError(t, cb.Remove(hook)) }()
			}
			r := h.PostJSONWithToken(t, "/api/v1/parent/pickup/designate"+studentQuery(g.child.ID), g.parent.Token, gin.H{"authorization_id": next.ID})
			require.True(t, fired, "the original request must reach the pickup transaction")
			expectBusiness(t, r, 401, nil)
			require.Equal(t, 40100, r.EnvelopeCode(t))
			stable()
		})
	}
}
