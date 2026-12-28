package demo

import (
	"bytes"
	"image"
	"image/color"
	"image/draw"
	"image/png"
	"math"
	"sort"
)

const MaxArtID = 404

// Art draws local illustrations. The same roster key always gives the same avatar.
func Art(id int) []byte {
	if id == 403 || id == 404 {
		return rampIllustration(id == 404)
	}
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

// Draw the two fictional activity cards at twice display size. All source
// shapes are local and deterministic; the art endpoint serves no pupil data.
type paper struct{ *image.RGBA }

func (p paper) rect(x, y, w, h int, c uint32) {
	draw.Draw(p.RGBA, image.Rect(x*2, y*2, (x+w)*2, (y+h)*2), image.NewUniform(pigment(c)), image.Point{}, draw.Src)
}

func pigment(c uint32) color.RGBA { return color.RGBA{uint8(c >> 16), uint8(c >> 8), uint8(c), 255} }

func (p paper) band(x0, x1, y int, c uint32) {
	rgb := pigment(c)
	for x := x0; x <= x1; x++ {
		p.SetRGBA(x, y, rgb)
	}
}

func (p paper) oval(x, y, rx, ry int, c uint32) {
	for j := -2 * ry; j <= 2*ry; j++ {
		half := int(2 * float64(rx) * math.Sqrt(1-float64(j*j)/float64(4*ry*ry)))
		p.band(2*x-half, 2*x+half, 2*y+j, c)
	}
}

// Even-odd scanline fill for paper cut-outs.
func (p paper) cut(c uint32, xy ...int) {
	top, bottom := xy[1], xy[1]
	for i := 1; i < len(xy); i += 2 {
		top = min(top, xy[i])
		bottom = max(bottom, xy[i])
	}
	xs := make([]int, 0, len(xy)/2)
	for y := top * 2; y < bottom*2; y++ {
		xs = xs[:0]
		for i := 0; i < len(xy); i += 2 {
			j := (i + 2) % len(xy)
			a, b := xy[i+1]*2, xy[j+1]*2
			if (a <= y) == (b <= y) {
				continue
			}
			xs = append(xs, 2*xy[i]+(y-a)*2*(xy[j]-xy[i])/(b-a))
		}
		sort.Ints(xs)
		for i := 1; i < len(xs); i += 2 {
			p.band(xs[i-1], xs[i], y, c)
		}
	}
}

func (p paper) line(x, y, u, v, r int, c uint32) {
	steps := max(1, int(math.Hypot(float64(u-x), float64(v-y)))/max(1, r/3))
	for i := 0; i <= steps; i++ {
		p.oval(x+(u-x)*i/steps, y+(v-y)*i/steps, r, r, c)
	}
}

func (p paper) room() {
	p.rect(0, 0, 640, 480, 0xf9ebd2)
	p.rect(0, 0, 640, 16, 0xe5c08a)
	p.rect(286, 32, 318, 222, 0xfffcf1)
	p.rect(296, 42, 298, 202, 0xb1e4e2)
	p.oval(497, 96, 34, 34, 0xffdb70)
	p.oval(381, 109, 49, 12, 0xfffef2)
	p.oval(370, 101, 21, 16, 0xfffef2)
	for i := 0; i < 7; i++ {
		p.oval(320+43*i, 218-i%3*15, 38, 37, []uint32{0x75b09a, 0x90c39b, 0xb3ce90}[i%3])
	}
	p.rect(435, 38, 10, 210, 0xffffed)
	p.rect(290, 147, 310, 8, 0xffffed)
	p.rect(280, 237, 330, 13, 0xd59b62)
	for i, c := range []uint32{0x498c9d, 0xe97f59, 0xeab042} {
		x := 32 + i*81
		p.rect(x, 62, 66, 66, 0xfffef9)
		p.rect(x+10, 72, 46, 46, c)
		p.rect(x+19, 81, 28, 28, 0xffe4aa)
		p.rect(x+26, 88, 14, 14, c)
	}
	p.rect(0, 225, 640, 116, 0xdea06b)
	p.rect(0, 235, 640, 80, 0xb8734e)
	for i := 0; i < 35; i++ {
		x := i * 19
		y := 246 + (i*7)%26
		p.rect(x, y, 16, 315-y, []uint32{0x639799, 0xf0ae42, 0xeb704e, 0xffdb9a, 0x77b59f}[i%5])
		p.rect(x+3, y+8, 10, 3, 0xffeac3)
	}
	p.rect(0, 311, 640, 169, 0xf4c88e)
	for i := 0; i < 6; i++ {
		p.rect(i*105, 331+i%3*46, 72, 2, 0xeab379)
	}
}

func (p paper) child(x, dir int, shirt uint32) {
	const skin = 0xffcd9e
	const hair = 0x44333a
	p.oval(x, 308, 112, 89, shirt)
	p.oval(x, 234, 41, 33, 0xfff4da)
	p.oval(x, 228, 28, 27, 0xe8a377)
	if dir < 0 {
		for _, d := range []int{-1, 1} {
			p.oval(x+d*89, 106, 32, 38, hair)
			p.oval(x+d*77, 90, 11, 17, 0xf7b447)
		}
	} else {
		p.oval(x-34, 57, 34, 32, hair)
	}
	p.oval(x, 143, 102, 100, hair)
	for _, d := range []int{-1, 1} {
		p.oval(x+94*d, 172, 18, 18, skin)
	}
	p.oval(x, 166, 90, 77, skin)
	for i := 0; i < 3; i++ {
		p.oval(x+(i-1)*48, 103+i%2*8, 43, 25, hair)
	}
	for _, d := range []int{-1, 1} {
		eye := x + dir*15 + d*37
		p.oval(eye, 172, 7, 10, 0x3e3339)
		p.oval(eye+1, 169, 2, 3, 0xffffff)
		p.oval(x+dir*13+55*d, 195, 13, 7, 0xf59079)
	}
	p.line(x+dir*16-10, 204, x+dir*16, 209, 2, 0x8e4940)
	p.line(x+dir*16, 209, x+dir*16+10, 204, 2, 0x8e4940)
	p.oval(x, 280, 4, 4, 0xffedcd)
}

func (p paper) tube(x, y int) {
	p.cut(0xb36f44, x-12, y-19, x+40, y-46, x+60, y-13, x+9, y+19)
	p.cut(0xe6ac68, x-12, y-19, x+40, y-46, x+53, y-31, x+1, y-3)
	p.oval(x, y, 19, 21, 0xffda91)
	p.oval(x, y, 14, 16, 0x87432e)
	p.oval(x-2, y+4, 9, 10, 0x592f2b)
}

func rampIllustration(mark bool) []byte {
	p := paper{image.NewRGBA(image.Rect(0, 0, 1280, 960))}
	p.room()
	const skin = 0xffcd9e
	p.oval(318, 408, 287, 31, 0xe7ae75)
	if mark {
		p.child(439, -1, 0x408b94)
		p.line(526, 263, 574, 343, 29, 0x327783)
		p.line(574, 343, 526, 367, 19, skin)
		p.oval(516, 369, 29, 18, skin)
		p.cut(0xfff6df, 276, 349, 511, 335, 570, 411, 308, 447)
		p.rect(52, 306, 70, 86, 0x489790)
		p.cut(0xb96847, 30, 285, 284, 391, 284, 402, 30, 296)
		p.cut(0xffe7af, 30, 285, 65, 257, 323, 362, 284, 391)
		p.tube(320, 381)
		p.line(371, 378, 406, 414, 4, 0xe86148)
		p.line(369, 256, 413, 316, 28, 0x327783)
		p.line(413, 316, 399, 351, 18, skin)
		p.oval(395, 364, 20, 20, skin)
		p.line(380, 358, 382, 378, 7, skin)
		p.line(383, 370, 397, 398, 6, skin)
		p.line(393, 370, 409, 397, 6, skin)
		p.line(402, 367, 418, 390, 5, skin)
		p.line(410, 364, 425, 382, 5, skin)
		p.line(391, 367, 402, 369, 1, 0xe49e77)
	} else {
		p.child(189, 1, 0xe66d50)
		p.line(271, 264, 336, 282, 28, 0xca5343)
		p.line(336, 282, 340, 315, 18, skin)
		p.rect(172, 346, 78, 52, 0x287c87)
		p.cut(0x175762, 250, 346, 287, 323, 287, 373, 250, 398)
		p.rect(172, 293, 78, 51, 0xeaa534)
		p.cut(0xc07b30, 250, 293, 287, 270, 287, 321, 250, 344)
		p.cut(0xffcf58, 172, 293, 209, 270, 287, 270, 250, 293)
		p.line(108, 267, 102, 335, 30, 0xca5343)
		p.line(102, 335, 165, 322, 20, skin)
		p.oval(174, 319, 24, 19, skin)
		p.line(176, 320, 190, 317, 2, 0xe49e77)
		p.cut(0xb46943, 163, 253, 498, 390, 498, 403, 163, 266)
		p.cut(0xffe9ad, 163, 253, 207, 222, 543, 359, 498, 390)
		p.tube(335, 300)
	}
	// Box-filter supersampling and subtle paper grain.
	out := image.NewRGBA(image.Rect(0, 0, 640, 480))
	for y := 0; y < 480; y++ {
		for x := 0; x < 640; x++ {
			i := p.PixOffset(2*x, 2*y)
			j := out.PixOffset(x, y)
			grain := ((x*731 + y*179 + x*y*313) % 7) - 3
			for k := 0; k < 3; k++ {
				v := int(p.Pix[i+k]) + int(p.Pix[i+k+4]) + int(p.Pix[i+k+p.Stride]) + int(p.Pix[i+k+p.Stride+4])
				out.Pix[j+k] = uint8(min(255, max(0, v/4+grain)))
			}
			out.Pix[j+3] = 255
		}
	}
	var buf bytes.Buffer
	_ = png.Encode(&buf, out)
	return buf.Bytes()
}
