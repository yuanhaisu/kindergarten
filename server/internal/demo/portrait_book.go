package demo

import (
	"encoding/json"
	"fmt"

	"gorm.io/gorm"
)

// The creative reference book contains only verified, synthetic JPEGs and
// authored source copy. No classroom feed, workbench report or database
// identifiers are serialized. Even a teacher's harmless edit stays private.
type PortraitBook struct {
	Version string
	Mark    []byte
	Photos  map[string][]byte
	Scenes  []BookScene
}

type BookScene struct {
	Key, Title, Body, Space, Author string
	Cast                            []string
	Day                             int
}

func ExportPortraitBook(db *gorm.DB) (out PortraitBook, err error) {
	if db == nil {
		return out, ErrGuard
	}
	err = db.Transaction(func(tx *gorm.DB) error {
		if e := ValidateInstalledWorkspace(tx, portraitOrigin, "portrait"); e != nil {
			return e
		}
		manifest, e := PortraitInventory(tx)
		if e != nil {
			return e
		}
		logo, ok := ActivePortraitAssets(tx)
		if !ok {
			return ErrBrand
		}
		for _, c := range manifest.Events {
			if !c.Registered {
				return ErrGuard
			}
		}
		images, e := PortraitAssets()
		if e != nil {
			return e
		}
		out, e = makePortraitBook(manifest.AssetVersion, images, logo)
		return e
	})
	if err != nil {
		return PortraitBook{}, err
	}
	return out, nil
}

func makePortraitBook(version string, images map[string][]byte, logo []byte) (PortraitBook, error) {
	var catalog portraitCatalog
	if json.Unmarshal(portraitCatalogJSON, &catalog) != nil {
		return PortraitBook{}, ErrGuard
	}
	scenes := map[string]portraitScene{}
	for _, s := range append(catalog.Scenes, catalog.Extra) {
		scenes[s.ID] = s
	}
	b := PortraitBook{Version: version, Mark: logo, Photos: map[string][]byte{}}
	for _, id := range append(append([]string{}, portraitClass...), portraitParents...) {
		b.Photos[id] = images[id+".jpg"]
		if len(b.Photos[id]) == 0 {
			return PortraitBook{}, ErrGuard
		}
	}
	for _, p := range installedPortraits() {
		if len(p.children) == 0 {
			continue
		}
		s := scenes[p.key]
		b.Photos[p.key] = images[p.key+".jpg"]
		if !s.matches(p) || len(b.Photos[p.key]) == 0 {
			return PortraitBook{}, ErrGuard
		}
		b.Scenes = append(b.Scenes, BookScene{Key: p.key, Title: p.title, Body: p.body, Space: s.Space, Author: fmt.Sprintf("T%d", p.author), Cast: s.Cast, Day: p.day + 1})
	}
	return b, nil
}
