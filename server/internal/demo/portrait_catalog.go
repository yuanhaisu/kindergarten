package demo

import (
	"encoding/json"
	"fmt"
	"kindergarten-server/internal/demo/portraitcast"
	"os"
	"path/filepath"
	"slices"
)

// Picture keys identify the reviewed fictional cast, never database rows.
// The order on the two contact sheets is part of the approved artwork.
var portraitClass = []string{"T1", "T2", "T3", "K1", "K2", "K3", "K4", "K5", "K6"}
var portraitParents = []string{"P1", "P2", "P3", "P4"}

var portraitCatalogJSON = portraitcast.Catalog()

type portraitCatalog struct {
	Template, Version string
	Scenes            []portraitScene
	Extra             portraitScene
}

type portraitScene struct {
	ID, Space string
	Cast      []string
	SHA256    string
}

// PortraitAssetHealth describes local assets only. A single depicted child
// does not imply teacher confirmation, consent or a readable family feed.
type PortraitAssetHealth struct {
	Version                  string
	Sources, Avatars, Scenes int
	Solo, Group              int
	MissingSolo              []string
}

type portraitSource struct {
	key           string
	digest        string
	width, height int
	grid          int
	outputs       []string
}

func (s portraitSource) size() (int, int) {
	if s.grid > 1 {
		// Exclude the two-pixel seam along each edge of a portrait cell.
		return s.width/s.grid - 4, s.height/s.grid - 4
	}
	return s.width, s.height
}

// Check the actual roster receiving the log against the art independently.
// A parent in the frame must belong to the depicted child. A teacher who
// observes a parent-child exchange need not appear in the photograph.
func (s portraitScene) matches(p portraitEntry) bool {
	if s.ID != p.key || len(p.children) == 0 || len(s.Space) != 2 || s.Space[0] != 'S' || s.Space[1] < '1' || s.Space[1] > '8' {
		return false
	}
	seen := map[string]bool{}
	var kids int
	for _, id := range s.Cast {
		if seen[id] || (!slices.Contains(portraitClass, id) && !slices.Contains(portraitParents, id)) {
			return false
		}
		seen[id] = true
		switch id[0] {
		case 'T':
			if id != fmt.Sprintf("T%d", p.author) {
				return false
			}
		case 'P':
			if !slices.Contains(s.Cast, "K"+id[1:]) {
				return false
			}
		case 'K':
			kids++
		}
	}
	for _, n := range p.children {
		key := fmt.Sprintf("K%d", n)
		if !seen[key] {
			return false
		}
		delete(seen, key)
	}
	return kids == len(p.children)
}

func portraitSources(root string) ([]portraitSource, *PortraitAssetHealth, error) {
	var catalog portraitCatalog
	var hashes map[string]string
	if json.Unmarshal(portraitCatalogJSON, &catalog) != nil || json.Unmarshal(portraitHashes, &hashes) != nil {
		return nil, nil, ErrGuard
	}
	sources, health, err := catalog.sources(hashes, portraits)
	if err != nil || root == "" {
		return sources, health, err
	}
	// Never infer that an invalid supplement is an older, valid kit.
	info, err := os.Lstat(filepath.Join(root, "D13.png"))
	if os.IsNotExist(err) {
		return sources, health, nil
	}
	extra := catalog.Extra
	if err != nil || !info.Mode().IsRegular() || extra.ID != "D13" || extra.Space != "S2" ||
		!slices.Equal(extra.Cast, []string{"K6"}) || !slices.Equal(health.MissingSolo, []string{"K6"}) {
		return nil, nil, fmt.Errorf("%w，请核对写实补图 D13", ErrGuard)
	}
	sources = append(sources, portraitSource{"D13", extra.SHA256, 1536, 1024, 1, []string{"D13"}})
	health.Version += "+D13"
	health.Sources++
	health.Scenes++
	health.Solo++
	health.MissingSolo = []string{}
	return sources, health, nil
}

func (c portraitCatalog) sources(hashes map[string]string, entries []portraitEntry) ([]portraitSource, *PortraitAssetHealth, error) {
	if c.Template != "portrait" || c.Version != "V3.1" || len(c.Scenes) != 12 || len(hashes) != 14 {
		return nil, nil, ErrGuard
	}
	logs := map[string]portraitEntry{}
	for _, p := range entries {
		if len(p.children) == 0 {
			continue
		}
		if _, exists := logs[p.key]; exists {
			return nil, nil, ErrGuard
		}
		logs[p.key] = p
	}
	sources := []portraitSource{
		{"class", hashes["class"], 1254, 1254, 3, portraitClass},
		{"parents", hashes["parents"], 1254, 1254, 2, portraitParents},
	}
	health := &PortraitAssetHealth{Version: c.Version, Avatars: len(portraitClass) + len(portraitParents), MissingSolo: []string{}}
	solo := map[int]bool{}
	for i, scene := range c.Scenes {
		id := fmt.Sprintf("D%02d", i+1)
		p := logs[id]
		if scene.ID != id || !scene.matches(p) {
			return nil, nil, fmt.Errorf("%w，写实图 %s 与出镜清单不符", ErrGuard, id)
		}
		delete(logs, id)
		key := id
		if key == "D01" {
			key = "R1"
		}
		sources = append(sources, portraitSource{key, hashes[key], 1536, 1024, 1, []string{id}})
		if len(p.children) == 1 {
			solo[p.children[0]] = true
			health.Solo++
		} else {
			health.Group++
		}
	}
	if len(logs) != 0 {
		return nil, nil, ErrGuard
	}
	for i := 1; i <= 6; i++ {
		if !solo[i] {
			health.MissingSolo = append(health.MissingSolo, fmt.Sprintf("K%d", i))
		}
	}
	health.Sources = len(sources)
	health.Scenes = len(c.Scenes)
	return sources, health, nil
}
