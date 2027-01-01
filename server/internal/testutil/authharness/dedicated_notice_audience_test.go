package authharness_test

import (
	"fmt"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"kindergarten-server/internal/domain"
	"kindergarten-server/internal/repository"
	"kindergarten-server/internal/service"
)

// Add a second, fully bound family to the target class. No family in this
// fixture has filled in its optional display profile.
func (f *scheduledClass) addReceiptFamily() (uint64, uint64) {
	t, db := f.t, f.h.DB
	t.Helper()
	user := seedMember(t, f.h, f.app("parent"), uniqueOpenID("receipt"), memberRole{"parent", f.kg})
	f.member(user.ID, "parent", "13800000057")
	var child domain.Student
	require.NoError(t, db.Where("kindergarten_id=? AND id IN (SELECT student_id FROM student_parents WHERE user_id=?)",
		f.kg.ID, user.ID).First(&child).Error)
	require.NoError(t, db.Model(&child).Updates(map[string]any{"class_id": f.tc.ClassID, "name": "Second"}).Error)
	return user.ID, child.ID
}

func (f *scheduledClass) withdraw(child uint64) {
	f.t.Helper()
	res := f.h.DB.Model(&domain.Student{}).Where("kindergarten_id=? AND id=?", f.kg.ID, child).
		Updates(map[string]any{"status": 3, "status_changed_at": time.Now()})
	require.NoError(f.t, res.Error)
	require.EqualValues(f.t, 1, res.RowsAffected)
}

// A status change leaves the child link and old receipts intact. Neither
// can grant current membership, even after the profile alone is re-enabled.
func TestDedicatedNoticeParentStatus(t *testing.T) {
	lab := newHistoryLab(t)
	g, other := lab.bindPair(uniqueOpenID("notice-status"))
	f := g.scheduledClass(g.teacher, g.child, g.parentID)
	f.cleanHistory()
	confirmed, unread, queued := f.publishedForConfirmation(), f.publishedForConfirmation(), f.create()
	path := fmt.Sprintf("/api/v1/parent/notices/%d/confirm", confirmed) + studentQuery(g.child.ID)
	expectBusiness(t, g.h.PutJSONWithToken(t, path, g.parent.Token, nil), 200, nil)
	assertRowCount(t, g.h, &domain.NoticeReadLog{}, 1, "notice_id=? AND user_id=? AND confirmed_at IS NOT NULL", confirmed, f.parentID)
	stable := lab.unchanged(t,
		businessRows{"student_parents", "user_id=?", f.parentID},
		businessRows{"notice_read_logs", "notice_id=?", confirmed},
	)
	preview := func(want int) {
		t.Helper()
		row, err := f.portal.PreviewNotice(f.ctx, f.tc, service.TeacherNoticeInput{
			Title: "synthetic", Content: "synthetic", ClassIDs: []uint64{f.tc.ClassID},
		})
		require.NoError(t, err)
		assert.EqualValues(t, want, row["recipient_count"])
	}
	preview(1)
	statusPath := fmt.Sprintf("/api/v1/admin/parents/%d/status", f.parentID)
	admin := adminSupportToken(t, f.h, f.kg.ID)
	for _, status := range []int{2, 1} {
		expectBusiness(t, f.h.PutJSONWithToken(t, statusPath, admin, map[string]int{"status": status}), 200, nil)
		preview(0)
		page, err := f.portal.NoticeReadStatus(f.ctx, f.tc, confirmed, "confirmed", 1, 10)
		require.NoError(t, err)
		assert.Empty(t, page["list"])
		assert.EqualValues(t, 0, page["total_count"])
		assert.EqualValues(t, 0, page["confirmed_count"])
		reminder, err := f.portal.RemindNotice(f.ctx, f.tc, unread)
		require.NoError(t, err)
		assert.EqualValues(t, 0, reminder["reminded_count"])
		assert.EqualValues(t, 0, reminder["unread_count"])
		assertRowCount(t, f.h, &domain.NoticeReminder{}, 0, "notice_id=?", unread)
		assertRowCount(t, f.h, &domain.Message{}, 0, "reference_id=? AND type=?", unread, domain.MessageTypeNotice)
		stable()
	}
	ok, err := f.repo.PublishScheduledNotice(f.ctx, queued, time.Now().Add(2*time.Hour))
	require.NoError(t, err)
	assert.False(t, ok)
	f.checkDispatch(queued, "cancelled")
	now := time.Now()
	monthly, err := repository.NewDashboardRepo(f.h.DB).PublishedNoticeReads(f.ctx, f.kg.ID, now.Add(-time.Hour), now.Add(time.Hour))
	require.NoError(t, err)
	assert.Equal(t, repository.NoticeReadTotals{}, monthly)
	count, err := f.repo.CountNoticeRecipientsForClasses(f.ctx, other.kg.ID, []uint64{other.child.ClassID})
	require.NoError(t, err)
	assert.EqualValues(t, 1, count, "same phone in another garden")
	stable()

	// A reviewed guardian awaiting app binding still counts in this class,
	// but cannot receive a reminder or consume a reminder window.
	pending := f.roster("parent", uniquePhone())
	require.NoError(t, f.h.DB.Model(&domain.Student{}).
		Where("kindergarten_id=? AND id IN (SELECT student_id FROM student_parents WHERE user_id=?)", f.kg.ID, pending.ID).
		Update("class_id", f.tc.ClassID).Error)
	preview(1)
	reminder, err := f.portal.RemindNotice(f.ctx, f.tc, unread)
	require.NoError(t, err)
	assert.EqualValues(t, 1, reminder["unread_count"])
	assert.EqualValues(t, 0, reminder["reminded_count"])
	assertRowCount(t, f.h, &domain.NoticeReminder{}, 0, "notice_id=?", unread)
}

func TestDedicatedNoticeReceiptAudience(t *testing.T) {
	f := newScheduledClass(t)
	_, departed := f.addReceiptFamily()
	f.withdraw(departed)
	preview, err := f.portal.PreviewNotice(f.ctx, f.tc, service.TeacherNoticeInput{
		Title: "synthetic", Content: "synthetic", ClassIDs: []uint64{f.tc.ClassID},
	})
	require.NoError(t, err)
	assert.EqualValues(t, 1, preview["recipient_count"])
	id := f.publishedForConfirmation()
	parent, ctx, pc := f.parentReceiptContext(f.childID)
	_, err = parent.ConfirmNotice(ctx, pc, id)
	require.NoError(t, err)

	page, err := f.portal.NoticeReadStatus(f.ctx, f.tc, id, "unread", 1, 10, "Second")
	require.NoError(t, err)
	assert.Empty(t, page["list"])
	assert.EqualValues(t, 0, page["total"])
	assert.EqualValues(t, 1, page["total_count"])
	assert.EqualValues(t, 1, page["confirmed_count"])
	assert.EqualValues(t, 0, page["unread_count"])
	reminder, err := f.portal.RemindNotice(f.ctx, f.tc, id)
	require.NoError(t, err)
	assert.EqualValues(t, 0, reminder["reminded_count"])
	assert.EqualValues(t, 0, reminder["unread_count"])
	assertRowCount(t, f.h, &domain.NoticeReminder{}, 0, "notice_id=?", id)

	classes := []uint64{f.tc.ClassID}
	count, err := f.repo.CountUnreadNoticesForClasses(f.ctx, f.kg.ID, classes)
	require.NoError(t, err)
	assert.Zero(t, count)
	latest, unread, err := f.repo.LatestUnreadNoticeForClasses(f.ctx, f.kg.ID, classes)
	require.NoError(t, err)
	assert.Nil(t, latest)
	assert.Zero(t, unread)
	result, err := f.portal.ListNotices(f.ctx, f.tc, service.TeacherNoticeListFilter{}, 1, 10)
	require.NoError(t, err)
	assert.Equal(t, "100%", result["stats"].(map[string]any)["avg_read_rate"])
	rows := result["list"].([]map[string]any)
	require.Len(t, rows, 1)
	assert.Equal(t, "100%", rows[0]["read_rate"])

	// Fill the notice history while leaving the departed guardian unread.
	for range 10 {
		readID := f.publishedForConfirmation()
		require.NoError(t, f.h.DB.Create(&domain.NoticeReadLog{NoticeID: readID, UserID: f.parentID, ReadAt: time.Now()}).Error)
	}
	latestID := f.publishedForConfirmation()
	count, err = f.repo.CountUnreadNoticesForClasses(f.ctx, f.kg.ID, classes)
	require.NoError(t, err)
	assert.EqualValues(t, 1, count)
	latest, unread, err = f.repo.LatestUnreadNoticeForClasses(f.ctx, f.kg.ID, classes)
	require.NoError(t, err)
	require.NotNil(t, latest)
	assert.Equal(t, latestID, latest.ID)
	assert.EqualValues(t, 1, unread)

	revoked := f.h.DB.Model(&domain.DedicatedContact{}).
		Where("kindergarten_id = ? AND user_id = ? AND role = ?", f.kg.ID, f.parentID, string(domain.ClientRoleParent)).
		Updates(map[string]any{"active": false, "confirmed": false})
	require.NoError(t, revoked.Error)
	require.EqualValues(t, 1, revoked.RowsAffected)
	count, err = f.repo.CountUnreadNoticesForClasses(f.ctx, f.kg.ID, classes)
	require.NoError(t, err)
	assert.Zero(t, count)
	latest, unread, err = f.repo.LatestUnreadNoticeForClasses(f.ctx, f.kg.ID, classes)
	require.NoError(t, err)
	assert.Nil(t, latest)
	assert.Zero(t, unread)
}

func TestDedicatedNoticeReceiptHistory(t *testing.T) {
	f := newScheduledClass(t)
	db, kg := f.h.DB, f.kg.ID
	remaining, older := f.addReceiptFamily()
	younger := seedSupportChild(t, f.h, f.kg, remaining, "Younger")
	require.Less(t, older, younger.ID)
	require.NoError(t, db.Model(younger).Update("class_id", f.tc.ClassID).Error)
	require.NoError(t, db.Model(&domain.StudentParent{}).Where("student_id=?", younger.ID).Update("relation", domain.RelationFather).Error)
	f.withdraw(older)

	read, confirmed := f.publishedForConfirmation(), f.publishedForConfirmation()
	page, err := f.portal.NoticeReadStatus(f.ctx, f.tc, read, "unread", 2, 1)
	require.NoError(t, err)
	assert.EqualValues(t, 2, page["total"])
	list := page["list"].([]map[string]any)
	require.Len(t, list, 1)
	assert.Equal(t, remaining, list[0]["user_id"])
	assert.Equal(t, "Younger", list[0]["student_name"])
	assert.Equal(t, "father", list[0]["relation"])
	assert.Empty(t, list[0]["parent_name"])
	parent, ctx, pc := f.parentReceiptContext(f.childID)
	require.NoError(t, parent.MarkNoticeRead(ctx, pc, read))
	_, err = parent.ConfirmNotice(ctx, pc, confirmed)
	require.NoError(t, err)
	f.withdraw(f.childID)

	for _, search := range []struct {
		name string
		want int
	}{{"Second", 0}, {"Younger", 1}} {
		page, err = f.portal.NoticeReadStatus(f.ctx, f.tc, read, "unread", 1, 1, search.name)
		require.NoError(t, err)
		assert.EqualValues(t, search.want, page["total"])
		assert.Len(t, page["list"], search.want)
		assert.EqualValues(t, 1, page["total_count"])
		assert.EqualValues(t, 0, page["read_count"])
	}
	page, err = f.portal.NoticeReadStatus(f.ctx, f.tc, confirmed, "confirmed", 1, 10)
	require.NoError(t, err)
	assert.Empty(t, page["list"])
	assert.EqualValues(t, 0, page["confirmed_count"])
	result, err := f.portal.ListNotices(f.ctx, f.tc, service.TeacherNoticeListFilter{Unconfirmed: true}, 1, 10)
	require.NoError(t, err)
	assert.EqualValues(t, 0, result["total"])
	assert.Equal(t, "0%", result["stats"].(map[string]any)["avg_read_rate"])
	rows, total, err := f.repo.ListNotices(f.ctx, kg, nil, "", nil, "", 0, 10)
	require.NoError(t, err)
	require.EqualValues(t, 2, total)
	require.Len(t, rows, 2)
	for _, row := range rows {
		assert.Zero(t, row.ReadUsers)
		assert.EqualValues(t, 1, row.ParentTotal)
	}
	now := time.Now()
	monthly, err := repository.NewDashboardRepo(db).PublishedNoticeReads(f.ctx, kg, now.Add(-time.Hour), now.Add(time.Hour))
	require.NoError(t, err)
	assert.Equal(t, repository.NoticeReadTotals{TargetTotal: 2}, monthly)
	// This family was added after the class fixture. Clear its reminder
	// before the fixture removes the user and the younger child.
	t.Cleanup(func() {
		f.h.HardDelete(t, &domain.Message{}, "reference_id=? AND type=?", read, domain.MessageTypeNotice)
		f.h.HardDelete(t, &domain.NoticeReminder{}, "notice_id=?", read)
	})
	reminder, err := f.portal.RemindNotice(f.ctx, f.tc, read)
	require.NoError(t, err)
	assert.EqualValues(t, 1, reminder["unread_count"])
	assert.EqualValues(t, 1, reminder["reminded_count"])
	assertRowCount(t, f.h, &domain.Message{}, 1, "reference_id=? AND type=?", read, domain.MessageTypeNotice)
	assertRowCount(t, f.h, &domain.Message{}, 1, "reference_id=? AND student_id=? AND user_id=?", read, younger.ID, remaining)
	assertRowCount(t, f.h, &domain.NoticeReadLog{}, 1, "notice_id=? AND user_id=? AND confirmed_at IS NULL", read, f.parentID)
	assertRowCount(t, f.h, &domain.NoticeReadLog{}, 1, "notice_id=? AND user_id=? AND confirmed_at IS NOT NULL", confirmed, f.parentID)
}
