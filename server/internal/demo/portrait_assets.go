package demo

import (
	"bytes"
	"crypto/sha256"
	_ "embed"
	"fmt"
	"image"
	"image/jpeg"
	"image/png"
	"io"
	"kindergarten-server/internal/demo/portraitcast"
	"os"
	"sync"
)

// Only the reviewed synthetic images may be served by the loopback demo.
// Never expose the input directory or accept filenames from a request.
//
//go:embed portrait_hashes.json
var portraitHashes []byte

func portraitURL(base, key string) string { return base + portraitcast.Path + key + ".jpg" }

var PortraitAssets = sync.OnceValues(func() (map[string][]byte, error) {
	root := os.Getenv("DEMO_PORTRAIT_DIR")
	if root == "" {
		return nil, nil
	}
	sources, _, err := portraitSources(root)
	if err != nil {
		return nil, err
	}
	out := map[string][]byte{}
	if err = inspectSources(root, sources, out); err != nil {
		return nil, err
	}
	return out, nil
})

// PortraitHasExtra reports the verified, loaded supplement. The caller must
// check asset errors before using it to plan writes to a demo workspace.
func PortraitHasExtra() bool {
	images, err := PortraitAssets()
	return err == nil && len(images["D13.jpg"]) != 0
}

// CheckPortraitAssets rechecks the originals on disk, independently of the
// server's cached JPEGs. It returns no paths, image URLs or family details.
func CheckPortraitAssets(template string) (*PortraitAssetHealth, error) {
	root := os.Getenv("DEMO_PORTRAIT_DIR")
	if (template == "portrait") != (root != "") {
		return nil, fmt.Errorf("%w，请核对写实素材与演示模板", ErrGuard)
	}
	if root == "" {
		return nil, nil
	}
	images, err := PortraitAssets()
	if err != nil {
		return nil, err
	}
	sources, health, err := portraitSources(root)
	if err != nil {
		return nil, err
	}
	if err = inspectSources(root, sources, nil); err != nil {
		return nil, err
	}
	if err = checkJPEGs(sources, images); err != nil {
		return nil, err
	}
	return health, nil
}

func inspectSources(root string, sources []portraitSource, out map[string][]byte) (result error) {
	dir, err := os.OpenRoot(root)
	if err != nil {
		return fmt.Errorf("%w，请核对写实素材目录", ErrGuard)
	}
	defer func() {
		if err := dir.Close(); err != nil && result == nil {
			result = ErrGuard
		}
	}()
	for _, s := range sources {
		if err := s.read(dir, out); err != nil {
			// Never propagate OS errors containing a private directory.
			return fmt.Errorf("%w，请核对写实素材 %s", ErrGuard, s.key)
		}
	}
	return nil
}

func (s portraitSource) read(dir *os.Root, out map[string][]byte) error {
	const limit = 12 << 20
	name := s.key + ".png"
	info, err := dir.Lstat(name)
	if err != nil || !info.Mode().IsRegular() || info.Size() > limit {
		return ErrGuard
	}
	file, err := dir.Open(name)
	if err != nil {
		return err
	}
	var data bytes.Buffer
	h := sha256.New()
	var dst io.Writer = h
	if out != nil {
		dst = io.MultiWriter(h, &data)
	}
	n, err := io.Copy(dst, io.LimitReader(file, limit+1))
	if closeErr := file.Close(); err != nil || closeErr != nil || n > limit || fmt.Sprintf("%x", h.Sum(nil)) != s.digest {
		return ErrGuard
	}
	if out == nil {
		return nil
	}
	img, err := png.Decode(&data)
	if err != nil || img.Bounds() != image.Rect(0, 0, s.width, s.height) {
		return ErrGuard
	}
	for i, id := range s.outputs {
		frame := img
		if s.grid > 1 {
			sheet, ok := img.(interface {
				SubImage(image.Rectangle) image.Image
			})
			if !ok {
				return ErrGuard
			}
			side := s.width / s.grid
			x, y := i%s.grid*side, i/s.grid*side
			frame = sheet.SubImage(image.Rect(x, y, x+side, y+side).Inset(2))
		}
		var b bytes.Buffer
		if err = jpeg.Encode(&b, frame, &jpeg.Options{Quality: 88}); err != nil {
			return err
		}
		out[id+".jpg"] = b.Bytes()
	}
	return nil
}

func checkJPEGs(sources []portraitSource, images map[string][]byte) error {
	var count int
	for _, s := range sources {
		w, h := s.size()
		for _, id := range s.outputs {
			cfg, err := jpeg.DecodeConfig(bytes.NewReader(images[id+".jpg"]))
			if err != nil || cfg.Width != w || cfg.Height != h {
				return fmt.Errorf("%w，请核对写实成图 %s", ErrGuard, id)
			}
			count++
		}
	}
	if count != len(images) {
		return ErrGuard
	}
	return nil
}
