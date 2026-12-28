package demo

import (
	"bytes"
	"image"
	"image/png"
	"testing"

	d "kindergarten-server/internal/domain"
)

func TestRehearsalArt(t *testing.T) {
	var last []byte
	for _, id := range []int{402, 403, 404} {
		raw := Art(id)
		im, err := png.Decode(bytes.NewReader(raw))
		if err != nil {
			t.Fatal(err)
		}
		if id == 402 {
			if im.Bounds() != image.Rect(0, 0, 256, 256) {
				t.Fatal("legacy art changed")
			}
		} else if im.Bounds() != image.Rect(0, 0, 640, 480) {
			t.Fatal("wrong display size")
		}
		if !bytes.Equal(raw, Art(id)) || bytes.Equal(last, raw) {
			t.Fatalf("unstable or duplicate artwork %d", id)
		}
		last = raw
	}
}

func TestRehearsalPicturesFollowLog(t *testing.T) {
	log := d.GrowthDailyLog{KindergartenID: 11, ClassID: 5, CreatorID: 42}
	log.ID = 9
	for index, expected := range []string{"http://127.0.0.1:18321/demo-art/403.png", "http://127.0.0.1:18321/demo-art/404.png"} {
		m := rehearsalPicture(index+1, "http://127.0.0.1:18321", log)
		if m.FileURL != expected || m.ThumbURL != expected || m.LogID == nil || *m.LogID != 9 || m.ClassID != 5 || m.UploaderID != 42 || m.KindergartenID != 11 || m.FileType != "image" {
			t.Fatal("wrong log or media binding")
		}
	}
}
