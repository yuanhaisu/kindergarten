//go:build demo

package demo

import (
	"context"
	"encoding/json"
	"errors"
	"os"
	"slices"
	"testing"
	"time"

	"github.com/stretchr/testify/require"

	"kindergarten-server/internal/config"
	d "kindergarten-server/internal/domain"
	repo "kindergarten-server/internal/repository"
	svc "kindergarten-server/internal/service"
)

// Exercise real edits and all three family reads in one disposable workspace.
// A missed tag must not make a group photo look like a confirmed solo.
func TestPortraitFamilyPhotos(t *testing.T) {
	if os.Getenv("TAOYUAN_REPLAY") != "1" {
		t.Skip("opt in to disposable Docker rehearsal")
	}
	db, r, school := openReplayFixture(t)
	ctx := context.Background()
	teachers := svc.NewTeacherPortalService(db, nil, nil, nil, nil, nil, config.FaceConfig{})
	parents := svc.NewParentPortalService(db, repo.NewParentRepo(db), repo.NewUserRoleRepo(db), repo.NewStudentRepo(db), repo.NewClassRepo(db), nil, nil, nil)
	check := func(ok bool, label string) {
		t.Helper()
		require.True(t, ok, label) // Do not log records, identifiers or database errors.
	}
	check(len(r.Groups) > 0 && len(r.Groups[0].Students) >= 6 && r.PortraitMembers != nil && len(r.PortraitMembers.Parents) >= 6, "portrait roster")
	students := r.Groups[0].Students[:6]
	var readers []*svc.ParentPortalContext
	for i, sid := range students {
		for _, uid := range r.PortraitMembers.Parents[i] {
			pc, err := parents.ResolveMediaContext(ctx, uid, school, &sid)
			check(err == nil && pc != nil && pc.CurrentStudent != nil && pc.CurrentStudent.ID == sid, "family media scope")
			readers = append(readers, pc)
		}
	}
	check(len(readers) == 7 && len(r.PortraitMembers.Parents[5]) == 2, "include both K6 guardians")

	type scene struct {
		key, url string
		logID    uint64
		teacher  *svc.TeacherPortalContext
		edit     svc.TeacherGrowthInput
	}
	months := map[string]time.Time{}
	var groups, solos []*scene
	for _, entry := range installedPortraits() {
		if len(entry.children) < 2 && entry.key != "D04" && entry.key != "D13" {
			continue
		}
		var item Item
		err := db.Table("demo_items").Where("school=? AND slot=?", school, portraitRoot+entry.key).Take(&item).Error
		check(err == nil && item.RecordID > 0, entry.key+" ledger")
		author := r.Authors[entry.author-1]
		tc, err := teachers.ResolveContext(ctx, author, school)
		check(err == nil && tc != nil && tc.ClassID == r.Groups[0].Class, entry.key+" teacher scope")
		s := &scene{key: entry.key, url: portraitURL(r.Base, entry.key), logID: item.RecordID, teacher: tc}
		row, err := teachers.GetGrowthLog(ctx, tc, s.logID)
		creator, ok := row["creator"].(map[string]any)
		check(err == nil && ok && creator["id"] == author, entry.key+" author")
		// Preserve the actual teacher edit fields. The recipient set is the
		// complete manifest cast, independently of the submitted photo tags.
		raw, err := json.Marshal(row)
		check(err == nil && json.Unmarshal(raw, &s.edit) == nil && s.edit.TargetType == 2 && s.edit.Content == entry.content(), entry.key+" story")
		check(len(s.edit.Media) == 1 && s.edit.Media[0].ID > 0 && len(s.edit.Media[0].StudentIDs) == 0, entry.key+" untagged source")
		s.edit.StudentIDs = nil
		for _, child := range entry.children {
			s.edit.StudentIDs = append(s.edit.StudentIDs, students[child-1])
		}
		day, err := time.Parse(time.DateOnly, s.edit.Date)
		check(err == nil, entry.key+" date")
		months[day.Format("2006-01")] = day
		if len(entry.children) > 1 {
			groups = append(groups, s)
		} else {
			solos = append(solos, s)
		}
	}
	check(len(groups) == 4 && groups[0].key == "D02" && groups[1].key == "D10" && groups[2].key == "D11" && groups[3].key == "D12", "reviewed group scenes")
	check(len(solos) == 2 && len(groups[0].edit.StudentIDs) == 3, "solo controls and three-child scene")
	scenes := slices.Concat(groups, solos)
	tag := func(s *scene, ids []uint64) {
		t.Helper()
		req := s.edit
		req.Media = slices.Clone(req.Media)
		req.Media[0].StudentIDs = ids // A non-nil empty slice explicitly revokes tags.
		check(teachers.UpdateGrowthLog(ctx, s.teacher, s.logID, req) == nil, s.key+" update")
		row, err := teachers.GetGrowthLog(ctx, s.teacher, s.logID)
		items, ok := row["media"].([]map[string]any)
		check(err == nil && ok && len(items) == 1 && items[0]["id"] == s.edit.Media[0].ID && items[0]["file_url"] == s.url, s.key+" teacher original")
		confirmed, ok := items[0]["student_ids"].([]uint64)
		check(ok && len(confirmed) == len(ids), s.key+" tag count")
		for _, id := range ids {
			check(slices.Contains(confirmed, id), s.key+" confirmed tag")
		}
	}

	// Feed and detail return an unexported DTO; check its wire shape and the
	// album's map shape through the same narrow projection.
	photos := func(value any, want *scene, sid uint64, label string) {
		t.Helper()
		var items []struct {
			ID       uint64
			URL      string   `json:"file_url"`
			Thumb    string   `json:"thumb_url"`
			Children []uint64 `json:"student_ids"`
		}
		raw, err := json.Marshal(value)
		check(err == nil && json.Unmarshal(raw, &items) == nil && items != nil, label+" media array")
		if want == nil {
			check(len(items) == 0, label+" hidden")
			return
		}
		check(len(items) == 1 && items[0].ID == want.edit.Media[0].ID && items[0].URL == want.url && items[0].Thumb == want.url && slices.Equal(items[0].Children, []uint64{sid}), label+" confirmed solo")
	}
	read := func(stage string, soloVisible bool) {
		t.Helper()
		for _, pc := range readers {
			sid := pc.CurrentStudent.ID
			page, err := parents.ListGrowthFeed(ctx, pc, &sid, 0, 0, 1, 100)
			rows, ok := page["list"].([]map[string]any)
			check(err == nil && ok && page["total"] == int64(len(rows)), stage+" complete feed")
			var solo *scene
			for _, s := range scenes {
				label := stage + " " + s.key
				recipient := slices.Contains(s.edit.StudentIDs, sid)
				index := slices.IndexFunc(rows, func(row map[string]any) bool { return row["id"] == s.logID })
				detail, err := parents.GrowthFeedDetail(ctx, pc, s.logID)
				if !recipient {
					check(index < 0 && errors.Is(err, svc.ErrParentForbidden), label+" other family")
					continue
				}
				check(index >= 0 && rows[index]["content"] == s.edit.Content && err == nil && detail["content"] == s.edit.Content, label+" addressed text")
				var want *scene
				if soloVisible && len(s.edit.StudentIDs) == 1 {
					want = s
					solo = s
				}
				photos(rows[index]["media"], want, sid, label+" feed")
				photos(detail["media"], want, sid, label+" detail")
			}
			// Explicit months keep the result independent of a term boundary.
			for month, date := range months {
				album, err := parents.ListGrowthMedia(ctx, pc, date.Year(), int(date.Month()))
				days, ok := album["groups"].([]map[string]any)
				check(err == nil && ok, stage+" album")
				if solo != nil && solo.edit.Date[:7] == month {
					check(album["total"] == 1 && len(days) == 1 && days[0]["date"] == solo.edit.Date, stage+" solo album day")
					photos(days[0]["media"], solo, sid, stage+" album")
				} else {
					check(album["total"] == 0 && len(days) == 0, stage+" empty album")
				}
			}
		}
	}
	workbench := func(partial bool) {
		t.Helper()
		// Only the partial case needs the full 120-family coverage check.
		report := Report{skipCoverage: !partial}
		err := inspectRehearsal(db, r, school, time.Now().In(zone), &report)
		check(err == nil && report.Rehearsal != nil && report.Rehearsal.GrowthReady == !partial, "workbench readiness")
		if partial {
			check(len(report.Checks) > 0 && report.Rehearsal.VisibleImages == 2, "warn on incomplete tags without counting group photos")
		}
	}

	read("untagged", false)
	for _, s := range solos {
		tag(s, s.edit.StudentIDs)
	}
	for i, stage := range []string{"first", "second", "third"} {
		for _, s := range groups {
			if ids := s.edit.StudentIDs; i < len(ids) {
				tag(s, ids[i:i+1])
			}
		}
		read(stage, true)
		if i == 0 {
			workbench(true)
		}
	}
	tag(groups[0], groups[0].edit.StudentIDs[:2])
	read("two of three", true)
	for _, s := range groups {
		tag(s, s.edit.StudentIDs)
	}
	read("complete", true)
	workbench(false)
	for _, s := range scenes {
		tag(s, []uint64{})
	}
	read("revoked", false)
	workbench(false)

	// A legacy edit may contain another picture. K6 on the second picture
	// cannot complete D10's missing K6 tag. Model only the extra media here;
	// all confirmations and reads still go through the portal services.
	group := groups[1]
	extra := d.GrowthMedia{KindergartenID: school, ClassID: r.Groups[0].Class, LogID: &group.logID,
		UploaderID: group.teacher.UserID, FileURL: solos[1].url, ThumbURL: solos[1].url, FileType: "image"}
	check(group.key == "D10" && solos[1].key == "D13" && db.Create(&extra).Error == nil, "mixed originals")
	mixed := group.edit
	mixed.Media = append(slices.Clone(group.edit.Media), svc.MediaInput{ID: extra.ID, StudentIDs: []uint64{students[5]}})
	for _, complete := range []bool{false, true} {
		mixed.Media[0].StudentIDs = []uint64{students[4]}
		if complete {
			mixed.Media[0].StudentIDs = group.edit.StudentIDs
		}
		check(teachers.UpdateGrowthLog(ctx, group.teacher, group.logID, mixed) == nil, "mixed edit")
		ready, err := portraitReady(db, r, school)
		check(err == nil && ready == complete, "only the original attachment counts toward the cast")
		for _, pc := range readers {
			sid := pc.CurrentStudent.ID
			if !slices.Contains(group.edit.StudentIDs, sid) {
				continue
			}
			var want *scene
			if sid == students[5] {
				want = &scene{url: extra.FileURL, edit: svc.TeacherGrowthInput{Media: mixed.Media[1:]}}
			}
			detail, err := parents.GrowthFeedDetail(ctx, pc, group.logID)
			check(err == nil && detail["content"] == group.edit.Content, "mixed text")
			photos(detail["media"], want, sid, "mixed detail")
		}
	}
}
