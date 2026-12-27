package demo

import "testing"

func TestPortraitManifestRelations(t *testing.T) {
	m, err := portraitManifest(2, "fixture", append(append([]portraitEntry{}, portraits...), portraitExtra), map[string]bool{portraitRoot + "D13": true})
	if err != nil || len(m.Classes) != 6 || len(m.Events) != 16 || len(m.ClassNotes) != 15 || m.ClassNotes[0].Author != "T4" {
		t.Fatal(err)
	}
	seen := map[string]bool{}
	for _, c := range m.Classes {
		if len(c.Families) != 20 || len(c.Teachers) != 3 {
			t.Fatal(c.Key)
		}
		for _, f := range c.Families {
			for _, key := range f.Guardians {
				if seen[key] {
					t.Fatal(key)
				}
				seen[key] = true
			}
		}
	}
	last := m.Events[15]
	if len(seen) != 178 || !last.Registered || last.Author != "T2" || len(last.Children) != 1 || last.Children[0] != "K6" || m.Events[0].Registered {
		t.Fatal(last)
	}
}

func TestPortraitSlidesUseOnlyFictionalScenes(t *testing.T) {
	slides := storySlides(portraitOrigin)
	expected := 12
	if PortraitHasExtra() {
		expected++
	}
	if len(slides) != expected {
		t.Fatalf("expected %d slides", expected)
	}
	for _, s := range slides {
		if s.Image != portraitURL(portraitOrigin, s.Key) || len(s.Children) < 1 || s.Body == "" || s.Title == "" {
			t.Fatal(s.Key)
		}
	}
	if len(slides[1].Children) != 3 || slides[3].Children[0] != "K2" {
		t.Fatal("story assignment changed")
	}
}

func TestPortraitBookExcludesOtherFiles(t *testing.T) {
	images := map[string][]byte{"not-in-catalog.jpg": []byte("ignore me")}
	for _, id := range append(append([]string{}, portraitClass...), portraitParents...) {
		images[id+".jpg"] = []byte(id)
	}
	n := 0
	for _, p := range installedPortraits() {
		if len(p.children) > 0 {
			images[p.key+".jpg"] = []byte(p.key)
			n++
		}
	}
	b, err := makePortraitBook("fixture", images, nil)
	if err != nil || len(b.Photos) != 13+n || len(b.Scenes) != n || len(b.Photos["not-in-catalog"]) != 0 {
		t.Fatal("invalid offline photo list", err)
	}
	if b.Scenes[0].Key != "D01" || b.Scenes[0].Day != 1 || b.Scenes[n-1].Day != 6 || len(b.Scenes[1].Cast) != 4 {
		t.Fatal("wrong day or subjects")
	}
	delete(images, "K6.jpg")
	if _, err = makePortraitBook("fixture", images, nil); err == nil {
		t.Fatal("missing portrait accepted")
	}
}

func TestPortraitBookInstance(t *testing.T) {
	tx, w, _ := portraitTestDB(t)
	b, err := ExportPortraitBook(tx)
	if err != nil || len(b.Scenes) < 12 || len(b.Photos) != len(b.Scenes)+13 {
		t.Fatal("could not export the approved source set", err)
	}
	if err = tx.Table("demo_items").Where("school=? AND slot=?", w.School, portraitRoot+"D01").UpdateColumn("slot", "hidden/test").Error; err != nil {
		t.Fatal(err)
	}
	if unsafe, err := ExportPortraitBook(tx); err == nil || len(unsafe.Photos) > 0 {
		t.Fatal("incomplete sample exported")
	}
}
