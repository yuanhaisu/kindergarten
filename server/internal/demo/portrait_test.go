package demo

import (
	"context"
	"encoding/json"
	"gorm.io/driver/mysql"
	"gorm.io/gorm"
	"gorm.io/gorm/logger"
	"kindergarten-server/internal/config"
	d "kindergarten-server/internal/domain"
	repo "kindergarten-server/internal/repository"
	svc "kindergarten-server/internal/service"
	"os"
	"reflect"
	"testing"
)

func TestPortraitManifest(t *testing.T) {
	if portraitExtra.key != "D13" || portraitExtra.author != 2 || !reflect.DeepEqual(portraitExtra.children, []int{6}) {
		t.Fatal("extra scene belongs to K6 and T2")
	}
	var sums map[string]string
	if json.Unmarshal(portraitHashes, &sums) != nil || len(sums) != 14 {
		t.Fatal("assets")
	}
	seen := map[string]bool{}
	for _, p := range portraits {
		if seen[p.key] || p.author < 1 || p.author > 3 || p.day < 0 || p.day > 5 {
			t.Fatal(p.key)
		}
		seen[p.key] = true
		key := p.key
		if key == "D01" {
			key = "R1"
		}
		if (len(p.children) > 0) != (len(sums[key]) == 64) {
			t.Fatal(p.key)
		}
		for _, i := range p.children {
			if i < 1 || i > 6 {
				t.Fatal(i)
			}
		}
	}
	if len(seen) != 15 {
		t.Fatal("incomplete timeline")
	}
}

func TestPortraitReaders(t *testing.T) {
	dsn := os.Getenv("DEMO_TEST_DSN")
	if dsn == "" {
		t.Skip("dedicated database required")
	}
	ok := func(e error) {
		t.Helper()
		if e != nil {
			t.Fatal(e)
		}
	}
	db, e := gorm.Open(mysql.Open(dsn), &gorm.Config{Logger: logger.Default.LogMode(logger.Silent)})
	ok(e)
	pool, e := db.DB()
	ok(e)
	defer func() {
		if err := pool.Close(); err != nil {
			t.Errorf("close isolated database: %v", err)
		}
	}()
	tx := db.Begin()
	ok(tx.Error)
	defer func() { ok(tx.Rollback().Error) }()
	w, e := guard(tx)
	ok(e)
	if w.Template != "portrait" {
		t.Skip("portrait only")
	}
	var r Roster
	ok(json.Unmarshal([]byte(w.Roster), &r))
	g := r.Groups[0]
	ctx := context.Background()
	teacher := svc.NewTeacherPortalService(tx, nil, nil, nil, nil, nil, config.FaceConfig{})
	parent := svc.NewParentPortalService(tx, repo.NewParentRepo(tx), repo.NewUserRoleRepo(tx), repo.NewStudentRepo(tx), repo.NewClassRepo(tx), nil, nil, nil)
	logs := map[uint64]portraitEntry{}
	for _, p := range installedPortraits() {
		var item Item
		ok(tx.Table("demo_items").Where("school=? AND slot=?", w.School, portraitRoot+p.key).Take(&item).Error)
		logs[item.RecordID] = p
	}
	read := func(tagged bool) {
		visible := 0
		for _, sid := range g.Students[:7] {
			var sp d.StudentParent
			ok(tx.Where("student_id=? AND is_primary=1", sid).First(&sp).Error)
			pc, e := parent.ResolveContext(ctx, sp.UserID, w.School, &sid)
			ok(e)
			f, e := parent.ListGrowthFeed(ctx, pc, &sid, 0, 0, 1, 100)
			ok(e)
			got := map[uint64]int{}
			for _, row := range f["list"].([]map[string]any) {
				got[row["id"].(uint64)] = reflect.ValueOf(row["media"]).Len()
			}
			for id, p := range logs {
				want := len(p.children) == 0
				for _, i := range p.children {
					if sid == g.Students[i-1] {
						want = true
					}
				}
				n, exists := got[id]
				if exists != want || n > 1 || (n == 1) != (tagged && want && len(p.children) == 1) {
					t.Fatalf("student %d %s visible %v media %d tagged %v", sid, p.key, exists, n, tagged)
				}
				visible += n
			}
		}
		t.Logf("7 families, tagged=%v, visible images=%d", tagged, visible)
	}
	if e := tx.SavePoint("before_tags").Error; e != nil {
		t.Fatal(e)
	}
	for _, tag := range []bool{false, true, false} {
		for id, p := range logs {
			if len(p.children) == 0 {
				continue
			}
			tc := &svc.TeacherPortalContext{UserID: r.Authors[p.author-1], KindergartenID: w.School, ClassID: g.Class}
			detail, e := teacher.GetGrowthLog(ctx, tc, id)
			ok(e)
			if reflect.ValueOf(detail["media"]).Len() != 1 {
				t.Fatal(p.key)
			}
			var l d.GrowthDailyLog
			ok(tx.First(&l, id).Error)
			var m d.GrowthMedia
			ok(tx.Where("log_id=?", id).Take(&m).Error)
			ids := []uint64{}
			for _, j := range p.children {
				ids = append(ids, g.Students[j-1])
			}
			confirmed := []uint64{}
			if tag {
				confirmed = ids
			}
			ok(teacher.UpdateGrowthLog(ctx, tc, id, svc.TeacherGrowthInput{Content: l.Content, TargetType: 2, StudentIDs: ids, Media: []svc.MediaInput{{ID: m.ID, RefDesc: m.RefDesc, StudentIDs: confirmed}}}))
		}
		read(tag)
		coverage, e := inspectPortraitCoverage(tx, r, w.School)
		ok(e)
		if coverage.Checked != 120 || len(coverage.Core) != 6 {
			t.Fatal(coverage)
		}
		for i, f := range coverage.Core {
			want := 0
			if tag {
				want = []int{2, 1, 2, 2, 1, 0}[i]
				if i == 5 && PortraitHasExtra() {
					want = 1
				}
			}
			if f.Photos != want {
				t.Fatal(f)
			}
		}
		t.Logf("checked=%d withPosts=%d withPhotos=%d", coverage.Checked, coverage.WithPosts, coverage.WithPhotos)
	}
	ok(tx.RollbackTo("before_tags").Error)
	ready, e := portraitReady(tx, r, w.School)
	ok(e)
	if !ready {
		t.Fatal("not ready")
	}

	statsService := svc.NewTaskService(repo.NewTaskRepo(tx), nil, nil, tx)
	stats, e := statsService.GetTaskStats(ctx, w.School, "", "")
	ok(e)
	t.Log("before", stats["total_checkins"], stats["pending_count"], stats["response_rate"])
	if stats["total_checkins"] == int64(2) && stats["pending_count"] == int64(1) {
		var checkin d.TaskCheckIn
		ok(tx.Model(&d.TaskCheckIn{}).Joins("JOIN demo_items i ON i.record_id=task_check_ins.id AND i.school=?", w.School).Where("i.slot LIKE ? AND task_check_ins.response_id=0 AND task_check_ins.student_id=? AND task_check_ins.withdrawn_at IS NULL", "rehab/v1/%checkin/0", g.Students[1]).Order("task_check_ins.id DESC").First(&checkin).Error)
		tc := &svc.TeacherPortalContext{UserID: g.Teacher, KindergartenID: w.School, ClassID: g.Class}
		_, e = teacher.RespondTask(ctx, tc, checkin.TaskID, checkin.ID, d.TaskRitualSticker, "star", "明天一起试试毛巾和地垫。", 0)
		ok(e)
		after, e := statsService.GetTaskStats(ctx, w.School, "", "")
		ok(e)
		t.Log("after", after["total_checkins"], after["pending_count"], after["response_rate"])
		if after["pending_count"] != int64(0) || after["response_rate"] != "100%" || stats["participation_rate"] != after["participation_rate"] {
			t.Fatal("statistics mismatch")
		}
	}
}

func TestCoverageNeverCountsMissingOrDuplicateImages(t *testing.T) {
	image := map[string]any{"id": 1, "file_type": "image", "file_url": "test.jpg"}
	f, e := measureFeed([]any{map[string]any{"scope": "class"}, map[string]any{"scope": "individual", "media": []any{image, image, map[string]any{"id": 2, "file_type": "video", "file_url": "test.mp4"}, map[string]any{"id": 3, "file_type": "image"}}}})
	if e != nil || !f.Checked || f.Shared != 1 || f.Individual != 1 || f.Photos != 1 {
		t.Fatal(f, e)
	}
	for _, bad := range []any{nil, []any{map[string]any{"scope": "other"}}} {
		if _, e := measureFeed(bad); e == nil {
			t.Fatal("unknown feed accepted")
		}
	}
	p := PortraitCoverage{Total: 120, Checked: 120, WithPosts: 120, Classes: make([]ClassCoverage, 6)}
	for i := 0; i < 6; i++ {
		p.Core = append(p.Core, FamilyCoverage{Checked: true, Individual: 1, Photos: 1})
	}
	p.assess()
	if len(p.Gaps) != 0 {
		t.Fatal(p)
	}
	p.Core[5].Photos = 0
	p.WithPosts = 20
	p.Checked = 119
	p.assess()
	if len(p.Gaps) != 3 {
		t.Fatal(p.Gaps)
	}
}

func TestPortraitFullGroupOnly(t *testing.T) {
	g := Group{Students: []uint64{11, 22, 33, 44, 55, 66}}
	group := portraits[1]
	for _, tags := range [][]uint64{nil, {66, 11, 22}} {
		if !validPortraitTags(g, group, tags) {
			t.Fatal(tags)
		}
	}
	for _, tags := range [][]uint64{{11}, {11, 22}, {11, 22, 22}, {11, 22, 33}} {
		if validPortraitTags(g, group, tags) {
			t.Fatalf("invalid D02 selection %v", tags)
		}
	}
	if validPortraitTags(g, portraitExtra, []uint64{11}) || !validPortraitTags(g, portraitExtra, []uint64{66}) {
		t.Fatal("D13 must stay with K6")
	}
}
