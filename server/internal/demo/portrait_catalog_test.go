package demo

import (
	"bytes"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"fmt"
	"image"
	"image/color"
	"image/draw"
	"image/jpeg"
	"image/png"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
)

func TestPortraitCatalog(t *testing.T) {
	files, health, err := portraitSources("")
	if err != nil || health.Version != "V3.1" || len(files) != 14 || health.Sources != 14 || health.Scenes != 12 ||
		health.Avatars != 13 || health.Solo != 8 || health.Group != 4 || !slices.Equal(health.MissingSolo, []string{"K6"}) {
		t.Fatalf("base portrait assets: %+v, %v", health, err)
	}
	if files[2].key != "R1" || files[2].outputs[0] != "D01" {
		t.Fatal("R1 is the approved reference for D01")
	}
	keys, digests := map[string]bool{}, map[string]bool{}
	for _, f := range files {
		if len(f.digest) != 64 || digests[f.digest] {
			t.Fatal("missing or reused original", f.key)
		}
		digests[f.digest] = true
		for _, id := range f.outputs {
			if keys[id] {
				t.Fatal("duplicate output", id)
			}
			keys[id] = true
		}
	}
}

func TestPortraitSupplementIsOptionalButValidated(t *testing.T) {
	root := t.TempDir()
	if _, health, err := portraitSources(root); err != nil || health.Solo != 8 || health.Sources != 14 {
		t.Fatal("base kit requires a supplement")
	}
	if err := os.WriteFile(filepath.Join(root, "D13.png"), []byte("unreviewed"), 0600); err != nil {
		t.Fatal(err)
	}
	files, health, err := portraitSources(root)
	if err != nil || health.Version != "V3.1+D13" || len(files) != 15 || health.Sources != 15 || health.Scenes != 13 ||
		health.Solo != 9 || health.Group != 4 || len(health.MissingSolo) != 0 {
		t.Fatalf("supplement: %+v, %v", health, err)
	}
	if err := inspectSources(root, files[14:], nil); !errors.Is(err, ErrGuard) {
		t.Fatal("invalid D13 accepted")
	}
}

func TestPortraitRejectsWrongAttribution(t *testing.T) {
	for name, mutate := range map[string]func(*portraitCatalog){
		"other school":   func(c *portraitCatalog) { c.Template = "taoyuan" },
		"other version":  func(c *portraitCatalog) { c.Version = "legacy" },
		"other teacher":  func(c *portraitCatalog) { c.Scenes[0].Cast[0] = "T2" },
		"other family":   func(c *portraitCatalog) { c.Scenes[2].Cast[0] = "P4" },
		"other child":    func(c *portraitCatalog) { c.Scenes[0].Cast[1] = "K3" },
		"skipped child":  func(c *portraitCatalog) { c.Scenes[1].Cast = []string{"T2", "K2", "K1"} },
		"extra child":    func(c *portraitCatalog) { c.Scenes[0].Cast = []string{"T1", "K1", "K6"} },
		"repeated child": func(c *portraitCatalog) { c.Scenes[1].Cast[2] = "K2" },
		"unknown actor":  func(c *portraitCatalog) { c.Scenes[0].Cast[0] = "P9" },
		"unknown space":  func(c *portraitCatalog) { c.Scenes[0].Space = "S9" },
		"swapped key":    func(c *portraitCatalog) { c.Scenes[0].ID = "D02" },
	} {
		t.Run(name, func(t *testing.T) {
			var c portraitCatalog
			var hashes map[string]string
			if json.Unmarshal(portraitCatalogJSON, &c) != nil || json.Unmarshal(portraitHashes, &hashes) != nil {
				t.Fatal("catalog")
			}
			mutate(&c)
			if _, _, err := c.sources(hashes, portraits); !errors.Is(err, ErrGuard) {
				t.Fatal("invalid cast accepted", err)
			}
		})
	}
}

func TestPortraitTemplateBoundary(t *testing.T) {
	t.Setenv("DEMO_PORTRAIT_DIR", "")
	if health, err := CheckPortraitAssets("standard"); err != nil || health != nil {
		t.Fatal("standard demo must not use the portrait kit")
	}
	if _, err := CheckPortraitAssets("portrait"); !errors.Is(err, ErrGuard) {
		t.Fatal("missing kit accepted")
	}
	t.Setenv("DEMO_PORTRAIT_DIR", t.TempDir())
	if _, err := CheckPortraitAssets("link"); !errors.Is(err, ErrGuard) {
		t.Fatal("wrong template accepted")
	}
}

func TestPortraitSheetAndDrift(t *testing.T) {
	// A fictional contact sheet keeps CI independent of the private originals.
	dir := t.TempDir()
	sheet := image.NewRGBA(image.Rect(0, 0, 48, 48))
	for i := range 4 {
		x, y := i%2*24, i/2*24
		col := color.Gray{Y: uint8(50 * (i + 1))}
		draw.Draw(sheet, image.Rect(x+2, y+2, x+22, y+22), image.NewUniform(col), image.Point{}, draw.Src)
	}
	var buf bytes.Buffer
	if err := png.Encode(&buf, sheet); err != nil {
		t.Fatal(err)
	}
	file := filepath.Join(dir, "parents.png")
	if err := os.WriteFile(file, buf.Bytes(), 0600); err != nil {
		t.Fatal(err)
	}
	src := []portraitSource{{"parents", fmt.Sprintf("%x", sha256.Sum256(buf.Bytes())), 48, 48, 2, portraitParents}}
	out := map[string][]byte{}
	if err := inspectSources(dir, src, out); err != nil {
		t.Fatal(err)
	}
	if err := checkJPEGs(src, out); err != nil {
		t.Fatal(err)
	}
	for i, id := range []string{"P1", "P2", "P3", "P4"} {
		img, err := jpeg.Decode(bytes.NewReader(out[id+".jpg"]))
		if err != nil || img.Bounds() != image.Rect(0, 0, 20, 20) {
			t.Fatal("bad crop", id)
		}
		got := int(color.GrayModel.Convert(img.At(0, 0)).(color.Gray).Y)
		if delta := got - 50*(i+1); delta < -2 || delta > 2 {
			t.Fatal("wrong person or seam", id)
		}
	}
	out["P3.jpg"] = nil
	if err := checkJPEGs(src, out); !errors.Is(err, ErrGuard) {
		t.Fatal("missing output")
	}
	if err := os.WriteFile(file, []byte("different artwork"), 0600); err != nil {
		t.Fatal(err)
	}
	if err := inspectSources(dir, src, nil); !errors.Is(err, ErrGuard) {
		t.Fatal("changed original accepted")
	}
	if err := inspectSources(filepath.Join(dir, "secret"), src, nil); !errors.Is(err, ErrGuard) || strings.Contains(err.Error(), dir) {
		t.Fatal("private path disclosed or missing directory accepted")
	}
}

func TestPortraitLocalKit(t *testing.T) {
	if os.Getenv("DEMO_PORTRAIT_DIR") == "" {
		t.Skip("requires local reviewed artwork")
	}
	health, err := CheckPortraitAssets("portrait")
	if err != nil {
		t.Fatal(err)
	}
	images, err := PortraitAssets()
	if err != nil || len(images) != health.Scenes+health.Avatars || PortraitHasExtra() != (health.Sources == 15) {
		t.Fatal("incomplete portrait map")
	}
	for id, b := range images {
		if _, err := jpeg.Decode(bytes.NewReader(b)); err != nil {
			t.Fatal("invalid local JPEG", id)
		}
	}
	t.Logf("local originals and outputs checked: %+v", health)
}
