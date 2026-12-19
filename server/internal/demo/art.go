package demo

import (
	"bytes"
	"image"
	"image/color"
	"image/png"
	"math"
)

// Art draws local illustrations. The same roster key always gives the same avatar.
func Art(id int) []byte {
	img := image.NewRGBA(image.Rect(0, 0, 256, 256))
	oval := func(x, y, w, h int, c uint32) {
		for j := -h; j <= h; j++ {
			span := int(math.Sqrt(math.Max(0, 1-float64(j*j)/float64(h*h))) * float64(w))
			for i := -span; i <= span; i++ {
				img.SetRGBA(x+i, y+j, color.RGBA{uint8(c >> 16), uint8(c >> 8), uint8(c), 255})
			}
		}
	}
	box := func(x, y, w, h int, c uint32) {
		for i := 0; i < w; i++ {
			oval(x+i, y+h/2, 0, h/2, c)
		}
	}
	oval(128, 128, 192, 192, []uint32{0xd5efef, 0xffe9cb, 0xf4dce9, 0xdde7ff, 0xe2efd0}[id%5])
	if id >= 400 {
		oval(128, 265, 225, 90, 0xa5cb88)
		oval(211, 46, 23, 23, 0xffbf49)
		oval(45, 53, 33, 10, 0xffffff)
		oval(53, 46, 15, 14, 0xffffff)
		if id == 400 {
			box(65, 106, 126, 91, 0xf6bd59)
			for i := 0; i < 70; i++ {
				box(128-i, 40+i, i*2, 2, 0xdd6b4d)
			}
			box(82, 126, 34, 34, 0xfff6de)
			box(136, 130, 34, 67, 0x936148)
			oval(143, 167, 3, 3, 0xffdd76)
		} else {
			box(124, 98, 8, 109, 0x42805a)
			oval(99, 155, 30, 14, 0x42805a)
			oval(158, 136, 30, 14, 0x589e65)
			if id == 402 {
				for i := 0; i < 10; i++ {
					a := float64(i) * math.Pi / 5
					oval(128+int(33*math.Cos(a)), 86+int(33*math.Sin(a)), 16, 16, 0xf9ac36)
				}
				oval(128, 86, 25, 25, 0x845230)
			} else {
				oval(93, 98, 34, 18, 0x7eb24d)
				oval(161, 81, 36, 19, 0x61a466)
				box(80, 181, 96, 40, 0xd87951)
				box(75, 179, 106, 12, 0xb15d48)
			}
		}
	} else {
		hair := []uint32{0x483732, 0x372b33, 0x714636, 0x483e47}[id/5%4]
		skin := []uint32{0xffdbb5, 0xf9cca3, 0xffe2c7}[id/7%3]
		if id%3 == 1 {
			oval(128, 63, 38, 37, hair)
		}
		for _, x := range []int{60, 196} {
			if id%3 == 2 {
				oval(x, 99, 30, 34, hair)
			}
			oval(x, 138, 15, 17, skin)
		}
		oval(128, 111, 78, 83, hair)
		oval(128, 259, 90, 58, []uint32{0x36878a, 0xe98266, 0x516fa6, 0xe3a635, 0x9472ad, 0x55845c}[id%6])
		oval(128, 201, 23, 18, skin)
		oval(128, 137, 66, 65, skin)
		oval(97+id%4*10, 77, 53, 24, hair)
		for _, x := range []int{101, 155} {
			oval(x, 135, 5, 7, 0x432f2f)
			oval(x+1, 133, 1, 2, 0xffffff)
		}
		for _, x := range []int{86, 170} {
			oval(x, 156, 10, 5, 0xf4a18b)
		}
		for i := -11; i <= 11; i++ {
			oval(128+i, 168-i*i/20, 1, 1, 0x974e45)
		}
	}
	var buf bytes.Buffer
	_ = png.Encode(&buf, img)
	return buf.Bytes()
}
