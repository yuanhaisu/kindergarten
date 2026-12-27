package demo

import (
	"encoding/json"
	"fmt"
	"sort"
	"strings"
	"time"

	"gorm.io/gorm"
)

// Only stable fictional slots are exported. Never copy live names, responses,
// database IDs, phone numbers, credentials or application IDs into this file.
type PortraitManifest struct {
	AssetVersion                     string
	Revision                         int
	Classes                          []PortraitClass
	Events, ClassNotes, MonthlyNotes []PortraitEvent
}
type PortraitClass struct {
	Key      string
	Teachers []string
	Families []PortraitFamily
}
type PortraitFamily struct {
	Child     string
	Guardians []string
}
type PortraitEvent struct {
	Key, Class, Author, Title, Space string
	Children                         []string
	Registered                       bool
}

func PortraitInventory(db *gorm.DB) (out PortraitManifest, err error) {
	if db == nil {
		return out, ErrGuard
	}
	err = db.Transaction(func(tx *gorm.DB) error {
		w, e := guard(tx)
		var r Roster
		if e != nil || w.Template != "portrait" || w.School == 0 || json.Unmarshal([]byte(w.Roster), &r) != nil || !r.Portrait {
			return ErrGuard
		}
		if !portraitScope(tx, w.School, r) {
			return ErrBrand
		}
		identity, e := inspectPortraitIdentity(tx, r, w.School)
		if e != nil {
			return e
		}
		if !identity.RosterReady {
			return ErrGuard
		}
		health, e := CheckPortraitAssets(w.Template)
		if e != nil {
			return e
		}
		slots := map[string]bool{}
		var keys []string
		if e = tx.Table("demo_items").Where("school=? AND (slot LIKE ? OR slot LIKE ? OR slot LIKE ?)", w.School, portraitRoot+"%", "notes/v1/%", "monthly/v1/%").Pluck("slot", &keys).Error; e != nil {
			return e
		}
		for _, key := range keys {
			slots[key] = true
		}
		out, e = portraitManifest(w.Revision, health.Version, installedPortraits(), slots)
		return e
	})
	return out, err
}

func portraitManifest(revision int, version string, entries []portraitEntry, slots map[string]bool) (PortraitManifest, error) {
	m := PortraitManifest{Revision: revision, AssetVersion: version}
	var catalog portraitCatalog
	if json.Unmarshal(portraitCatalogJSON, &catalog) != nil {
		return m, ErrGuard
	}
	scenes := map[string]portraitScene{}
	for _, s := range append(catalog.Scenes, catalog.Extra) {
		scenes[s.ID] = s
	}
	for i := 0; i < 6; i++ {
		c := PortraitClass{Key: fmt.Sprintf("C%02d", i+1)}
		for j := 0; j < 3; j++ {
			c.Teachers = append(c.Teachers, fmt.Sprintf("T%d", 3*i+j+1))
		}
		for j := 0; j < 20; j++ {
			n := 20*i + j + 1
			f := PortraitFamily{Child: fmt.Sprintf("K%d", n), Guardians: []string{fmt.Sprintf("P%d", n)}}
			if len(portraitRelations(n-1)) == 2 {
				f.Guardians = append(f.Guardians, fmt.Sprintf("P%d.B", n))
			}
			c.Families = append(c.Families, f)
		}
		m.Classes = append(m.Classes, c)
	}
	for _, p := range entries {
		e := PortraitEvent{Class: "C01", Key: p.key, Title: p.title, Author: fmt.Sprintf("T%d", p.author), Children: []string{}, Registered: slots[portraitRoot+p.key]}
		if len(p.children) > 0 {
			scene := scenes[p.key]
			if !scene.matches(p) {
				return m, ErrGuard
			}
			e.Space = scene.Space
			for _, i := range p.children {
				e.Children = append(e.Children, fmt.Sprintf("K%d", i))
			}
		}
		m.Events = append(m.Events, e)
	}
	for i, notes := range classNotes {
		for j, note := range notes {
			key := noteSlot(i+1, j)
			title, _, _ := strings.Cut(note, "\n")
			m.ClassNotes = append(m.ClassNotes, PortraitEvent{
				Class: m.Classes[i+1].Key, Key: key, Author: m.Classes[i+1].Teachers[0],
				Title: title, Children: []string{}, Registered: slots[key],
			})
		}
	}
	for key := range slots {
		if !strings.HasPrefix(key, "monthly/v1/") {
			continue
		}
		parts := strings.Split(key, "/")
		if len(parts) != 4 {
			return m, ErrGuard
		}
		date, err := time.ParseInLocation("2006-01", parts[2], zone)
		if err != nil {
			return m, ErrGuard
		}
		found := false
		for i, c := range m.Classes {
			if key != monthlySlot(date, i) {
				continue
			}
			found = true
			title, _, _ := strings.Cut(seasonalNote(i, date.Month()), "\n")
			m.MonthlyNotes = append(m.MonthlyNotes, PortraitEvent{Key: key, Class: c.Key, Author: c.Teachers[0], Title: title, Children: []string{}, Registered: true})
		}
		if !found {
			return m, ErrGuard
		}
	}
	sort.Slice(m.MonthlyNotes, func(i, j int) bool { return m.MonthlyNotes[i].Key < m.MonthlyNotes[j].Key })
	return m, nil
}

// Only approved fictional source material goes into the teaching preview.
// No operator access to private feeds, check-in answers or teacher edits.
type PortraitSlide struct {
	Key, Title, Body, Image string
	Children                []string
}

func storySlides(base string) []PortraitSlide {
	var slides []PortraitSlide
	for _, entry := range installedPortraits() {
		if len(entry.children) == 0 {
			continue
		}
		s := PortraitSlide{Key: entry.key, Title: entry.title, Body: entry.body, Image: portraitURL(base, entry.key)}
		for _, child := range entry.children {
			s.Children = append(s.Children, fmt.Sprintf("K%d", child))
		}
		slides = append(slides, s)
	}
	return slides
}
