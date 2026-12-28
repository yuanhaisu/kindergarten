package authharness_test

import (
	"context"
	"fmt"
	"net/url"
	"strings"
	"testing"

	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"

	"kindergarten-server/internal/auth"
	"kindergarten-server/internal/domain"
	"kindergarten-server/internal/repository"
	"kindergarten-server/internal/service"
	"kindergarten-server/internal/testutil/authharness"
)

const teacherAlbums = "/api/v1/teacher/albums"

type businessAlbum struct {
	*businessGarden
	id    uint64
	files []*service.UploadResult
}

func (a *businessAlbum) teacherPath() string { return fmt.Sprintf("%s/%d", teacherAlbums, a.id) }
func (a *businessAlbum) parentPath(child uint64) string {
	return fmt.Sprintf("%s/%d", albumAPI, a.id) + studentQuery(child) + "&scope=all"
}

func (g *businessGarden) publishAlbum(t *testing.T) *businessAlbum {
	t.Helper()
	h := g.h
	a := &businessAlbum{businessGarden: g}
	t.Cleanup(func() {
		h.HardDelete(t, &domain.AlbumPhotoStudent{}, "kindergarten_id=?", g.kg.ID)
		h.HardDelete(t, &domain.AlbumStudent{}, "kindergarten_id=?", g.kg.ID)
		h.HardDelete(t, &domain.AlbumPhoto{}, "album_id IN (SELECT id FROM albums WHERE kindergarten_id=?)", g.kg.ID)
		h.HardDelete(t, &domain.Album{}, "kindergarten_id=?", g.kg.ID)
		h.HardDelete(t, &domain.File{}, "kindergarten_id=?", g.kg.ID)
	})
	claims, err := auth.ParseAccess(h.Secret, g.teacher.Token)
	require.NoError(t, err)
	ctx, err := h.Auth.DedicatedRequest(context.Background(), claims)
	require.NoError(t, err)
	files := service.NewFileService(repository.NewFileRepo(h.DB), &mediaStore{}, mediaModules{})
	input := service.TeacherAlbumInput{Title: "合成班级相册", Category: "daily", AlbumDate: "2026-12-01", Participants: []uint64{g.child.ID}}
	// All three photos name the same child. The middle one lacks confirmation.
	for _, confirmed := range []bool{true, false, true} {
		file, err := files.Upload(ctx, g.teacherID, g.kg.ID, mediaFile(t), "album")
		require.NoError(t, err)
		a.files = append(a.files, file)
		input.Photos = append(input.Photos, service.TeacherAlbumPhotoInput{
			FileID: file.ID, StudentIDs: []uint64{g.child.ID}, SubjectsConfirmed: confirmed,
		})
	}
	var created struct{ ID uint64 }
	expectBusiness(t, h.PostJSONWithToken(t, teacherAlbums, g.teacher.Token, input), 201, &created)
	require.NotZero(t, created.ID)
	a.id = created.ID
	expectBusiness(t, h.PostJSONWithToken(t, a.teacherPath()+"/publish", g.teacher.Token, nil), 200, nil)
	return a
}

func (logs *logCapture) albumViews() int {
	logs.mu.Lock()
	defer logs.mu.Unlock()
	count := 0
	for _, r := range logs.records {
		if r.Message == service.AlbumEventParentView {
			count++
		}
	}
	return count
}

// Check the exact object and transformation without ever logging signed URLs.
func requireAlbumPhoto(t *testing.T, photo service.UploadResult, key string) {
	t.Helper()
	require.NotZero(t, photo.ID)
	check := func(raw, process string) {
		t.Helper()
		u, err := url.Parse(raw)
		require.True(t, err == nil && strings.TrimPrefix(u.Path, "/") == key &&
			u.Query().Get("Signature") != "" && u.Query().Get("x-oss-process") == process)
	}
	check(photo.FileURL, "")
	check(photo.ThumbURL, "image/resize,w_200")
}

// TC-DMP-0003. Both albums are live. Changing only the caller, selected child
// or one file must not grant access to a different garden.
func TestDedicatedBusinessAlbumDetails(t *testing.T) {
	l := newBusinessLab(t)
	h := l.h
	a, b := l.bindPair(uniqueOpenID("albums"))
	first, second := a.publishAlbum(t), b.publishAlbum(t)
	for i, pair := range [][2]*businessAlbum{{first, second}, {second, first}} {
		t.Run([]string{"first", "second"}[i], func(t *testing.T) {
			own, other := pair[0], pair[1]
			logs := captureLogs(t)
			type detail struct {
				ID      uint64
				Visible int `json:"visible_photo_count"`
				Photos  []service.UploadResult
			}
			read := func(path, token string) detail {
				t.Helper()
				var data detail
				n := l.mediaCalls
				r := h.Get(t, path, token)
				expectBusiness(t, r, 200, &data)
				for _, file := range other.files {
					require.False(t, strings.Contains(string(r.Body), file.FileURL), "foreign object in album response")
				}
				require.Equal(t, own.id, data.ID)
				require.Equal(t, n+1, l.mediaCalls)
				return data
			}
			staff := read(own.teacherPath(), own.teacher.Token)
			require.Equal(t, 3, len(staff.Photos))
			for i, photo := range staff.Photos {
				requireAlbumPhoto(t, photo, own.files[i].FileURL)
			}
			parent := func() detail { return read(own.parentPath(own.child.ID), own.parent.Token) }
			family := parent()
			require.Equal(t, 2, family.Visible)
			require.Equal(t, 2, len(family.Photos))
			for j, index := range []int{0, 2} {
				require.Equal(t, staff.Photos[index].ID, family.Photos[j].ID)
				requireAlbumPhoto(t, family.Photos[j], own.files[index].FileURL)
			}
			require.Equal(t, 1, logs.albumViews())
			gardens := []uint64{own.kg.ID, other.kg.ID}
			stable := l.unchanged(t,
				businessRows{"albums", "kindergarten_id IN ?", gardens},
				businessRows{"album_photos", "album_id IN ?", []uint64{own.id, other.id}},
				businessRows{"album_students", "kindergarten_id IN ?", gardens},
				businessRows{"album_photo_students", "kindergarten_id IN ?", gardens},
				businessRows{"files", "kindergarten_id IN ?", gardens},
				businessRows{"messages", "user_id IN ?", []uint64{own.parentID, other.parentID}},
				businessRows{"operation_logs", "kindergarten_id IN ?", gardens},
			)
			expectBusiness(t, h.Get(t, own.teacherPath(), other.teacher.Token), 404, nil)
			expectBusiness(t, h.Get(t, own.parentPath(other.child.ID), other.parent.Token), 404, nil)
			expectBusiness(t, h.Get(t, own.parentPath(own.child.ID), other.parent.Token), 403, nil)
			require.Equal(t, 1, logs.albumViews())
			mixed := service.TeacherAlbumInput{Title: "合成相册", Category: "daily", AlbumDate: "2026-12-01",
				Photos: []service.TeacherAlbumPhotoInput{{FileID: other.files[0].ID}, {FileID: own.files[0].ID}}}
			expectBusiness(t, h.PostJSONWithToken(t, teacherAlbums, other.teacher.Token, mixed), 422, nil)
			stable()

			// Withdrawal after the detail query must affect just that photo.
			l.beforeMedia = func() {
				l.beforeMedia = nil
				changed := h.DB.Model(&domain.AlbumPhoto{}).Where("album_id=? AND id=?", own.id, staff.Photos[2].ID).Update("subjects_confirmed", false)
				require.NoError(t, changed.Error)
				require.EqualValues(t, 1, changed.RowsAffected)
			}
			late := parent()
			require.Equal(t, 2, len(late.Photos))
			requireAlbumPhoto(t, late.Photos[0], own.files[0].FileURL)
			require.Equal(t, staff.Photos[2].ID, late.Photos[1].ID)
			require.True(t, late.Photos[1].FileURL == "" && late.Photos[1].ThumbURL == "")
			after := parent()
			require.Equal(t, 1, after.Visible)
			require.Equal(t, 1, len(after.Photos))
			requireAlbumPhoto(t, after.Photos[0], own.files[0].FileURL)
			l.checkAlbumAssignments(t, own, logs)

			// A stale album link can still point to another garden's real file.
			// Neither role may receive its key, original URL or thumbnail.
			foreign := other.files[0]
			replaced := h.DB.Model(&domain.AlbumPhoto{}).Where("album_id=? AND id=?", own.id, staff.Photos[2].ID).
				Updates(map[string]any{"subjects_confirmed": true, "file_id": foreign.ID, "file_url": foreign.FileURL, "thumb_url": foreign.ThumbURL})
			require.NoError(t, replaced.Error)
			require.EqualValues(t, 1, replaced.RowsAffected)
			for _, result := range []detail{parent(), read(own.teacherPath(), own.teacher.Token)} {
				require.NotZero(t, len(result.Photos))
				requireAlbumPhoto(t, result.Photos[0], own.files[0].FileURL)
				for _, photo := range result.Photos {
					if photo.ID == staff.Photos[2].ID {
						require.True(t, photo.FileURL == "" && photo.ThumbURL == "")
					}
				}
			}
		})
	}
}

// The second guardian has another child in a different class. Unlinking one
// child must revoke only that relationship, even with a valid new login.
func (l *businessLab) checkAlbumAssignments(t *testing.T, a *businessAlbum, logs *logCapture) {
	t.Helper()
	h := l.h
	login := func(role, oid string) string {
		t.Helper()
		var session service.LoginResult
		expectBusiness(t, h.PostJSON(t, "/api/v1/auth/login/wechat", a.credentials(role, oid)), 200, &session)
		return session.Token
	}
	add := func(role string) (uint64, string, string) {
		t.Helper()
		oid := uniqueOpenID("album-peer")
		user := seedMember(a.t, h, a.app(role), oid, memberRole{role, a.kg})
		a.member(user.ID, role, uniquePhone())
		token := login(role, oid)
		expectBusiness(t, h.PostJSONWithToken(t, "/api/v1/common/consent", token,
			gin.H{"policy_version": service.CurrentPrivacyPolicyVersion}), 200, nil)
		return user.ID, oid, token
	}
	parentID, oid, guardian := add("parent")
	teacherID, _, staff := add("teacher")
	var sibling domain.Student
	require.NoError(t, h.DB.Where("kindergarten_id=? AND class_id<>?", a.kg.ID, a.child.ClassID).First(&sibling).Error)
	link := &domain.ClassTeacher{ClassID: sibling.ClassID, UserID: teacherID, Title: domain.TeacherTitleHead, Status: 1}
	require.NoError(t, h.DB.Create(link).Error)
	t.Cleanup(func() { h.HardDelete(t, link, "id=?", link.ID) })
	expectBusiness(t, h.Get(t, fmt.Sprintf("/api/v1/teacher/class/students/%d", sibling.ID), staff), 200, nil)
	path := a.parentPath(a.child.ID)
	binding := &domain.StudentParent{UserID: parentID, StudentID: a.child.ID, Relation: domain.RelationFather}
	require.NoError(t, h.DB.Create(binding).Error)
	t.Cleanup(func() { h.HardDelete(t, binding, "id=?", binding.ID) })
	var detail struct{ Photos []service.UploadResult }
	expectBusiness(t, h.Get(t, path, guardian), 200, &detail)
	require.Equal(t, 1, len(detail.Photos))
	requireAlbumPhoto(t, detail.Photos[0], a.files[0].FileURL)
	expectBusiness(t, h.Do(t, "DELETE", fmt.Sprintf("%s/%d", childrenPath, a.child.ID), guardian, nil), 200, nil)
	fresh := login("parent", oid)
	var remaining struct{ List []struct{ ID uint64 } }
	expectBusiness(t, h.Get(t, childrenPath, fresh), 200, &remaining)
	require.Len(t, remaining.List, 1)
	require.Equal(t, sibling.ID, remaining.List[0].ID)
	before := logs.albumViews()
	stable := l.unchanged(t, businessRows{"student_parents", "student_id IN ?", []uint64{a.child.ID, sibling.ID}})
	expectBusiness(t, h.Get(t, path, guardian), 401, nil)
	expectBusiness(t, h.Get(t, path, fresh), 403, nil)
	expectBusiness(t, h.Get(t, a.parentPath(sibling.ID), fresh), 404, nil)
	expectBusiness(t, h.Get(t, a.teacherPath(), staff), 404, nil)
	stable()
	require.Equal(t, before, logs.albumViews())
	var original struct{ Photos []service.UploadResult }
	expectBusiness(t, h.Get(t, path, a.parent.Token), 200, &original)
	require.Equal(t, 1, len(original.Photos))
	requireAlbumPhoto(t, original.Photos[0], a.files[0].FileURL)
}

type pendingPickup struct {
	*businessGarden
	personID, ticketID uint64
}

func (g *businessGarden) scanPickup(t *testing.T) pendingPickup {
	t.Helper()
	h := g.h
	person := &domain.PickupAuthorization{StudentID: g.child.ID, CreatorID: g.parentID, Name: "合成接走人", Relation: "家长",
		Status: 1, ReviewStatus: 1, AllowPickup: true, NotifyOnPickup: true}
	require.NoError(t, h.DB.Create(person).Error)
	t.Cleanup(func() {
		for _, m := range []any{&domain.PickupVerification{}, &domain.PickupRecord{}, &domain.PickupQRCode{}, &domain.PickupDailyDesignation{}, &domain.PickupAuthorization{}} {
			h.HardDelete(t, m, "student_id=?", g.child.ID)
		}
	})
	expectBusiness(t, h.PostJSONWithToken(t, "/api/v1/teacher/pickup/manual", g.teacher.Token,
		gin.H{"student_id": g.child.ID, "type": domain.PickupTypeDropOff}), 201, nil)
	query := studentQuery(g.child.ID)
	expectBusiness(t, h.PostJSONWithToken(t, "/api/v1/parent/pickup/designate"+query, g.parent.Token,
		gin.H{"authorization_id": person.ID}), 200, nil)
	var qr struct {
		Code string `json:"qr_code"`
	}
	expectBusiness(t, h.Get(t, "/api/v1/parent/pickup/qrcode"+query, g.parent.Token), 200, &qr)
	require.True(t, qr.Code != "")
	var ticket struct {
		ID      uint64 `json:"verification_id"`
		Student struct{ ID uint64 }
	}
	expectBusiness(t, h.PostJSONWithToken(t, "/api/v1/teacher/pickup/verify", g.teacher.Token,
		gin.H{"qr_code": qr.Code}), 201, &ticket)
	require.NotZero(t, ticket.ID)
	require.Equal(t, g.child.ID, ticket.Student.ID)
	return pendingPickup{g, person.ID, ticket.ID}
}

func (p pendingPickup) confirm(t *testing.T, token string) *authharness.Response {
	t.Helper()
	return p.h.PostJSONWithToken(t, "/api/v1/teacher/pickup/confirm", token,
		gin.H{"verification_id": p.ticketID, "remark": "合成核验"})
}

// TC-DMP-0003. Both teachers have valid pending verifications before one
// garden loses authority. The other must still confirm and notify exactly once.
func TestDedicatedBusinessPickupRevocation(t *testing.T) {
	for _, cause := range []string{"person", "teacher"} {
		for i, name := range []string{"first", "second"} {
			t.Run(cause+"/"+name, func(t *testing.T) {
				l := newBusinessLab(t)
				h := l.h
				a, b := l.bindPair(uniqueOpenID("pickup"))
				if i == 1 {
					a, b = b, a
				}
				own, other := a.scanPickup(t), b.scanPickup(t)
				var rows []businessRows
				for _, table := range []string{"pickup_authorizations", "pickup_daily_designations", "pickup_qr_codes", "pickup_verifications", "pickup_records", "messages"} {
					rows = append(rows, businessRows{table, "student_id IN ?", []uint64{a.child.ID, b.child.ID}})
				}
				stable := l.unchanged(t, rows...)
				expectBusiness(t, own.confirm(t, b.teacher.Token), 404, nil)
				stable()
				if cause == "person" {
					path := fmt.Sprintf("/api/v1/parent/pickup/authorized-persons/%d", own.personID)
					expectBusiness(t, h.Do(t, "DELETE", path+studentQuery(b.child.ID), b.parent.Token, nil), 404, nil)
					stable()
					// An active QR alone cannot justify pickup when the underlying
					// authorization has been withdrawn since the scan.
					change := h.DB.Model(&domain.PickupAuthorization{}).Where("id=?", own.personID).Update("status", 0)
					require.NoError(t, change.Error)
					require.EqualValues(t, 1, change.RowsAffected)
					stable = l.unchanged(t, rows...)
					denied := own.confirm(t, a.teacher.Token)
					expectBusiness(t, denied, 403, nil)
					require.Equal(t, 40310, denied.EnvelopeCode(t))
					stable()
					// Removing today's designated person also retires the active QR.
					expectBusiness(t, h.Do(t, "DELETE", path+studentQuery(a.child.ID), a.parent.Token, nil), 200, nil)
					assertRowCount(t, h, &domain.PickupQRCode{}, 0, "student_id=? AND is_active=1", a.child.ID)
					stable = l.unchanged(t, rows...)
					denied = own.confirm(t, a.teacher.Token)
					expectBusiness(t, denied, 422, nil)
					require.Equal(t, 42210, denied.EnvelopeCode(t))
				} else {
					// Commit the suspension on a separate connection after validation
					// but before the guarded insert, while the request holds its snapshot.
					const hook = "dmp_test:suspend_before_pickup"
					fired := false
					require.NoError(t, h.DB.Callback().Create().Before("kindergarten:dedicated_write").Register(hook, func(tx *gorm.DB) {
						row, ok := tx.Statement.Dest.(*domain.PickupRecord)
						if !ok || fired || row.StudentID != a.child.ID || row.Type != domain.PickupTypePickUp {
							return
						}
						fired = true
						a.act("suspend", "teacher", "")
					}))
					defer func() { require.NoError(t, h.DB.Callback().Create().Remove(hook)) }()
					denied := own.confirm(t, a.teacher.Token)
					require.True(t, fired)
					expectBusiness(t, denied, 401, nil)
					require.Equal(t, 40100, denied.EnvelopeCode(t))
					stable()
					a.act("resume", "teacher", "")
					expectBusiness(t, own.confirm(t, a.teacher.Token), 401, nil)
				}
				stable()
				assertRowCount(t, h, &domain.PickupRecord{}, 0, "student_id=? AND type=?", a.child.ID, domain.PickupTypePickUp)
				var done struct {
					ID uint64 `json:"record_id"`
				}
				expectBusiness(t, other.confirm(t, b.teacher.Token), 200, &done)
				require.NotZero(t, done.ID)
				assertRowCount(t, h, &domain.PickupRecord{}, 1, "student_id=? AND type=?", b.child.ID, domain.PickupTypePickUp)
				assertRowCount(t, h, &domain.PickupRecord{}, 1, "id=? AND student_id=? AND operator_id=? AND pickup_person_id=?", done.ID, b.child.ID, b.teacherID, other.personID)
				assertRowCount(t, h, &domain.Message{}, 1, "student_id=? AND user_id=? AND type=? AND reference_id=?", b.child.ID, b.parentID, domain.MessageTypePickup, done.ID)
			})
		}
	}
}
