package main

import (
	"image"
	"image/png"
	"math"
	"os"
)

const width, height = 200, 120

type rgb [3]int

var paper = rgb{255, 253, 245}
var palette = []rgb{{54, 78, 67}, {184, 78, 51}, {235, 186, 71}, {151, 167, 91}, {230, 217, 181}, {71, 59, 52}, {249, 177, 176}, {255, 253, 245}}

type Mark struct {
	X     int  `json:"x"`
	Y     int  `json:"y"`
	Tool  int  `json:"tool"`
	Color int  `json:"color"`
	Size  int  `json:"size"`
	Begin bool `json:"begin,omitempty"`
	Time  int  `json:"t"`
}
type Picture struct {
	target     []rgb
	foreground []bool
}

var subjects = map[string]Picture{}
var subjectsOrder = []string{"pears", "cat", "cap"}

func readPNG(path string) image.Image {
	f, e := os.Open(path)
	if e != nil {
		panic(e)
	}
	defer f.Close()
	im, e := png.Decode(f)
	if e != nil {
		panic(e)
	}
	return im
}
func loadPictures() {
	for _, id := range subjectsOrder {
		im := readPNG("public/art/" + id + ".png")
		mask := readPNG("public/art/" + id + "-mask.png")
		p := Picture{}
		for y := 0; y < height; y++ {
			for x := 0; x < width; x++ {
				r, g, b, _ := im.At(x, y).RGBA()
				m, _, _, _ := mask.At(x, y).RGBA()
				p.target = append(p.target, rgb{int(r >> 8), int(g >> 8), int(b >> 8)})
				p.foreground = append(p.foreground, m > 32767)
			}
		}
		subjects[id] = p
	}
}
func valid(m Mark) bool {
	return m.Tool >= 0 && m.Tool <= 5 && m.Color >= 0 && m.Color < len(palette)+0x1000000 && m.X >= 0 && m.X < width && m.Y >= 0 && m.Y < height && (m.Size == 2 || m.Size == 5 || m.Size == 10)
}
func score(marks []Mark, pic Picture) (int, int) {
	var groups [][]int
	for i, m := range marks {
		if m.Tool == 5 {
			if len(groups) > 0 {
				groups = groups[:len(groups)-1]
			}
			continue
		}
		if m.Begin || len(groups) == 0 {
			groups = append(groups, nil)
		}
		g := len(groups) - 1
		groups[g] = append(groups[g], i)
	}
	pixels := make([]rgb, width*height)
	for i := range pixels {
		pixels[i] = paper
	}
	for _, group := range groups {
		for j, index := range group {
			m := marks[index]
			from := m
			if j > 0 {
				from = marks[group[j-1]]
			}
			steps := max(1, abs(m.X-from.X), abs(m.Y-from.Y))
			r := m.Size
			if m.Tool == 1 {
				r = max(1, r/3)
			}
			var c rgb
			if m.Color < len(palette) {
				c = palette[m.Color]
			} else {
				packed := m.Color - len(palette)
				c = rgb{packed >> 16, (packed >> 8) & 255, packed & 255}
			}
			if m.Tool == 4 {
				c = paper
			}
			for step := 1; step <= steps; step++ {
				x := int(math.Floor(float64(from.X) + float64((m.X-from.X)*step)/float64(steps) + .5))
				y := int(math.Floor(float64(from.Y) + float64((m.Y-from.Y)*step)/float64(steps) + .5))
				for yy := max(0, y-r); yy <= min(height-1, y+r); yy++ {
					for xx := max(0, x-r); xx <= min(width-1, x+r); xx++ {
						if (xx-x)*(xx-x)+(yy-y)*(yy-y) > r*r {
							continue
						}
						if m.Tool == 3 && (xx*31+yy*97+index*53+step*7)%19 != 0 {
							continue
						}
						dst := &pixels[yy*width+xx]
						if m.Tool == 2 {
							for k := range c {
								dst[k] = (dst[k]*3 + c[k] + 2) / 4
							}
						} else {
							*dst = c
						}
					}
				}
			}
		}
	}
	return alignedScore(pixels, pic)
}

// colorSample separates absolute channel values from relative color (hue and
// saturation). The floor keeps near-neutral colors from amplifying RGB noise.
type colorSample struct {
	value  rgb
	chroma rgb
}

const matchLimit = 64

func sampleColor(c rgb) colorSample {
	low := min(c[0], c[1], c[2])
	span := max(24, max(c[0], c[1], c[2])-low)
	var chroma rgb
	for i := range c {
		chroma[i] = 96 * (c[i] - low) / span
	}
	return colorSample{c, chroma}
}

func matchCredit(a, b colorSample) int {
	d := 0
	for i := range a.value {
		d = max(d, abs(a.value[i]-b.value[i]), abs(a.chroma[i]-b.chroma[i]))
	}
	return max(0, matchLimit-d)
}

// Only a single translation is allowed. Compare on the union of painted
// areas: shared blank paper cannot inflate a sparse sketch's score.
func alignedScore(pixels []rgb, pic Picture) (int, int) {
	target := make([]colorSample, len(pixels))
	ink := make([]colorSample, len(pixels))
	var area, paintedTarget [2]int
	region := make([]int, len(pixels))
	for i, c := range pixels {
		target[i], ink[i] = sampleColor(pic.target[i]), sampleColor(c)
		if !pic.foreground[i] {
			region[i] = 1
		}
		r := region[i]
		area[r]++
		if pic.target[i] != paper {
			paintedTarget[r]++
		}
	}
	bestFG, bestBG, bestDistance := 0, 0, 0
	for dy := -3; dy <= 3; dy++ {
		for dx := -5; dx <= 5; dx++ {
			count := paintedTarget
			var credit [2]int
			for y := 0; y < height; y++ {
				for x := 0; x < width; x++ {
					j := y*width + x
					if pixels[j] == paper {
						continue
					}
					tx, ty := x-dx, y-dy
					if tx < 0 || tx >= width || ty < 0 || ty >= height {
						count[region[j]]++ // Edge ink still counts if alignment moves it outside.
						continue
					}
					i := ty*width + tx
					r := region[i]
					if pic.target[i] == paper {
						count[r]++
						continue
					}
					credit[r] += matchCredit(target[i], ink[j])
				}
			}
			var fraction [2]float64
			for r, n := range count {
				if n > 0 {
					fraction[r] = float64(credit[r]) / float64(matchLimit*n)
				}
			}
			// A region intended to be blank earns credit in proportion to the
			// other region's match and the fraction of paper left clean.
			for r, n := range paintedTarget {
				if n == 0 && area[r] > 0 {
					fraction[r] = fraction[1-r] * max(0, 1-float64(count[r])/float64(area[r]))
				}
			}
			fg, bg := int(math.Round(700*fraction[0])), int(math.Round(300*fraction[1]))
			distance := dx*dx + dy*dy
			if fg+bg > bestFG+bestBG || (fg+bg == bestFG+bestBG && distance < bestDistance) {
				bestFG, bestBG, bestDistance = fg, bg, distance
			}
		}
	}
	return bestFG, bestBG
}

func abs(v int) int {
	if v < 0 {
		return -v
	}
	return v
}
