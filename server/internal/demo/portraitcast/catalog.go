// Package portraitcast owns the reviewed, synthetic portrait catalog. The demo
// writer and the local family reader must agree on the children in a picture.
package portraitcast

import (
	_ "embed"
	"encoding/json"
	"slices"
	"strings"
	"sync"
)

//go:embed portrait_catalog.json
var catalog string

// Catalog returns a fresh copy for the full asset and roster checks.
func Catalog() []byte { return []byte(catalog) }

const (
	Origin       = "http://127.0.0.1:18342"
	LegacyOrigin = "http://127.0.0.1:18322"
	Path         = "/demo-art/portrait/"
)

var soloPictures = sync.OnceValue(func() map[string]bool { return soloSet(Catalog()) })

func soloSet(data []byte) map[string]bool {
	type scene struct {
		ID   string
		Cast []string
	}
	var index struct {
		Template string
		Scenes   []scene
		Extra    scene
	}
	if json.Unmarshal(data, &index) != nil || index.Template != "portrait" {
		return nil
	}
	approved := map[string]bool{}
	for _, item := range append(index.Scenes, index.Extra) {
		if len(item.ID) != 3 || item.ID[0] != 'D' || strings.Trim(item.ID[1:], "0123456789") != "" {
			return nil
		}
		name := item.ID + ".jpg"
		if _, duplicate := approved[name]; duplicate {
			return nil
		}
		children := 0
		for _, person := range item.Cast {
			if len(person) != 2 || !strings.ContainsRune("KTP", rune(person[0])) || person[1] < '1' || person[1] > '6' {
				return nil
			}
			if person[0] == 'K' {
				children++
			}
		}
		approved[name] = children == 1
	}
	return approved
}

// SoloURLs returns exact, stable values for the local SQL filter. The
// optional image still requires a successful kit and startup check.
func SoloURLs() []string {
	var out []string
	for file, solo := range soloPictures() {
		if solo {
			out = append(out, Origin+Path+file, LegacyOrigin+Path+file)
		}
	}
	slices.Sort(out)
	return out
}

// AllowFamilyImage is an additional restriction. Only the exact reviewed
// original and its matching thumbnail can represent a solo portrait. A teacher
// or a parent in the frame does not make a picture a group of children.
func AllowFamilyImage(file, thumb string) bool {
	if !strings.Contains(file, Path) && !strings.Contains(thumb, Path) {
		return true
	}
	if file != thumb {
		return false
	}
	for _, origin := range []string{Origin, LegacyOrigin} {
		if name, ok := strings.CutPrefix(file, origin+Path); ok {
			return soloPictures()[name]
		}
	}
	return false
}
