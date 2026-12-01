package main

import (
	_ "embed"
	"encoding/json"
	"image"
	"image/png"
	"math"
	"os"
	"sort"
	"strconv"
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

var subjects = map[string][]rgb{}
var pngSubjects = []string{"pears", "cat", "cap"}
var subjectsOrder []string

//go:embed art/drawings.json
var drawingCatalog []byte

type Drawing struct {
	ID     string
	Layers []struct {
		Fill   string
		Points [][2]int
	}
	Strokes []struct {
		Color, Size int
		Points      [][2]int
	}
}

func (d Drawing) marks() []Mark {
	var marks []Mark
	for _, stroke := range d.Strokes {
		for i, point := range stroke.Points {
			m := Mark{X: point[0], Y: point[1], Color: stroke.Color, Size: stroke.Size, Begin: i == 0}
			if !valid(m) {
				panic("invalid drawing: " + d.ID)
			}
			marks = append(marks, m)
		}
	}
	return marks
}

// Sample polygon interiors at pixel centers using the even-odd fill rule.
func (d Drawing) pixels() []rgb {
	pixels := renderMarks(nil)
	for _, layer := range d.Layers {
		value, err := strconv.ParseUint(layer.Fill, 16, 24)
		if err != nil || len(layer.Points) < 3 {
			panic("invalid layer in " + d.ID)
		}
		color := rgb{int(value >> 16), int(value >> 8 & 255), int(value & 255)}
		for y := 0; y < height; y++ {
			line := float64(y) + 0.5
			var cuts []float64
			prev := layer.Points[len(layer.Points)-1]
			for _, next := range layer.Points {
				if (prev[1] > y) != (next[1] > y) {
					cuts = append(cuts, float64(prev[0])+(line-float64(prev[1]))*float64(next[0]-prev[0])/float64(next[1]-prev[1]))
				}
				prev = next
			}
			sort.Float64s(cuts)
			for i := 0; i+1 < len(cuts); i += 2 {
				for x := max(0, int(math.Ceil(cuts[i]-0.5))); x < min(width, int(math.Ceil(cuts[i+1]-0.5))); x++ {
					pixels[y*width+x] = color
				}
			}
		}
	}
	return paintMarks(d.marks(), pixels)
}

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
	subjectsOrder = []string{}
	for _, id := range pngSubjects {
		im := readPNG("public/art/" + id + ".png")
		p := make([]rgb, 0, width*height)
		for y := 0; y < height; y++ {
			for x := 0; x < width; x++ {
				r, g, b, _ := im.At(x, y).RGBA()
				p = append(p, rgb{int(r >> 8), int(g >> 8), int(b >> 8)})
			}
		}
		subjects[id] = p
	}
	var drawings []Drawing
	if err := json.Unmarshal(drawingCatalog, &drawings); err != nil {
		panic(err)
	}
	for _, d := range drawings {
		subjects[d.ID] = d.pixels()
		subjectsOrder = append(subjectsOrder, d.ID)
	}
	subjectsOrder = append(subjectsOrder, pngSubjects...)
}
func valid(m Mark) bool {
	return m.Tool >= 0 && m.Tool <= 5 && m.Color >= 0 && m.Color < len(palette)+0x1000000 && m.X >= 0 && m.X < width && m.Y >= 0 && m.Y < height && (m.Size == 2 || m.Size == 5 || m.Size == 10)
}
func score(marks []Mark, target []rgb) int {
	return pixelScore(renderMarks(marks), target)
}

func renderMarks(marks []Mark) []rgb {
	pixels := make([]rgb, width*height)
	for i := range pixels {
		pixels[i] = paper
	}
	return paintMarks(marks, pixels)
}
func paintMarks(marks []Mark, pixels []rgb) []rgb {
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
	return pixels
}

// Compare ink at the same coordinates. Shared bare paper earns no credit.
func pixelScore(pixels, target []rgb) int {
	count, credit := 0, 0
	for i, actual := range pixels {
		expected := target[i]
		if actual == paper && expected == paper {
			continue
		}
		count++
		if actual != paper && expected != paper {
			distance := max(abs(actual[0]-expected[0]), abs(actual[1]-expected[1]), abs(actual[2]-expected[2]))
			credit += 255 - distance
		}
	}
	if count == 0 {
		return 0
	}
	return int(math.Round(1000 * float64(credit) / float64(255*count)))
}

func abs(v int) int {
	if v < 0 {
		return -v
	}
	return v
}
