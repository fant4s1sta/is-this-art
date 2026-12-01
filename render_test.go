package main

import "testing"

func TestBlankAndUndoneStrokesScoreZero(t *testing.T) {
	loadPictures()
	for id, picture := range subjects {
		fg, bg := score(nil, picture)
		if fg != 0 || bg != 0 {
			t.Fatalf("%s: blank score = %d + %d", id, fg, bg)
		}
		for tool := 0; tool < 5; tool++ {
			marks := []Mark{{X: 74, Y: 72, Tool: tool, Color: 2, Size: 10, Begin: true}, {X: 76, Y: 77, Tool: tool, Color: 2, Size: 10}, {Tool: 5}}
			fg, bg = score(marks, picture)
			if fg != 0 || bg != 0 {
				t.Fatalf("%s: undo of tool %d left %d + %d", id, tool, fg, bg)
			}
		}
	}
}
func TestRegionWeights(t *testing.T) {
	target := make([]rgb, width*height)
	mask := make([]bool, len(target))
	for i := range target {
		target[i] = paper
	}
	marks := []Mark{{X: 80, Y: 70, Begin: true, Color: 2, Size: 5}, {X: 10, Y: 10, Begin: true, Color: 0, Size: 2}}
	for n, m := range marks {
		for y := m.Y - m.Size; y <= m.Y+m.Size; y++ {
			for x := m.X - m.Size; x <= m.X+m.Size; x++ {
				if (x-m.X)*(x-m.X)+(y-m.Y)*(y-m.Y) <= m.Size*m.Size {
					i := y*width + x
					target[i] = palette[m.Color]
					mask[i] = n == 0
				}
			}
		}
	}
	pic := Picture{target, mask}
	fg, bg := score(marks[1:], pic)
	if fg != 0 || bg != 300 {
		t.Fatalf("background only = %d + %d", fg, bg)
	}
	fg, bg = score(marks, pic)
	if fg != 700 || bg != 300 {
		t.Fatalf("exact match = %d + %d", fg, bg)
	}
	for i := range marks {
		marks[i].X += 5
		marks[i].Y -= 3
	}
	fg, bg = score(marks, pic)
	if fg != 700 || bg != 300 {
		t.Fatalf("small shift = %d + %d", fg, bg)
	}
	marks[1].X -= 8
	fg, bg = score(marks, pic)
	if fg+bg >= 1000 {
		t.Fatal("individually misplaced features got full credit")
	}
	marks[0].X += 20
	fg, bg = score(marks, pic)
	if fg == 700 {
		t.Fatal("large displacement got full foreground credit")
	}

}

func TestSampledColorUsesExactRGBInScore(t *testing.T) {
	pixels := make([]rgb, width*height)
	mask := make([]bool, len(pixels))
	for i := range pixels {
		pixels[i] = paper
	}
	color := rgb{18, 52, 86}
	mark := Mark{X: 16, Y: 12, Tool: 0, Color: len(palette) + 0x123456, Size: 2, Begin: true}
	if !valid(mark) {
		t.Fatal("eyedropper color rejected")
	}
	for y := mark.Y - 2; y <= mark.Y+2; y++ {
		for x := mark.X - 2; x <= mark.X+2; x++ {
			if (x-mark.X)*(x-mark.X)+(y-mark.Y)*(y-mark.Y) <= 4 {
				pixels[y*width+x] = color
				mask[y*width+x] = true
			}
		}
	}
	fg, bg := score([]Mark{mark}, Picture{pixels, mask})
	if fg != 700 || bg != 300 {
		t.Fatalf("sampled color score = %d + %d", fg, bg)
	}
}

func TestUniversalScoring(t *testing.T) {
	loadPictures()
	for id, pic := range subjects {
		fg, bg := alignedScore(pic.target, pic)
		if fg != 700 || bg != 300 {
			t.Fatalf("%s exact = %d + %d", id, fg, bg)
		}
	}
	for _, background := range []rgb{{32, 110, 50}, {65, 105, 170}, {190, 150, 35}, {252, 248, 240}} {
		pic := Picture{make([]rgb, width*height), make([]bool, width*height)}
		ink := make([]rgb, len(pic.target))
		for i := range ink {
			pic.foreground[i] = i%width < width/2
			pic.target[i] = background
			ink[i] = rgb{200, 30, 160}
			if pic.foreground[i] {
				pic.target[i] = palette[0]
				ink[i] = pic.target[i]
			}
		}
		fg, bg := alignedScore(ink, pic)
		if fg != 700 || bg != 0 {
			t.Fatalf("wrong background %v = %d + %d", background, fg, bg)
		}
	}
	if matchCredit(sampleColor(rgb{54, 78, 67}), sampleColor(rgb{70, 70, 70})) != 0 {
		t.Fatal("neutral gray matched dark green")
	}
}

func TestCoverageAndColorOrdering(t *testing.T) {
	pic := Picture{make([]rgb, width*height), make([]bool, width*height)}
	half := make([]rgb, len(pic.target))
	near := make([]rgb, len(pic.target))
	for i := range pic.target {
		pic.foreground[i] = i%width < width/2
		pic.target[i] = rgb{80, 120, 60}
		near[i] = rgb{85, 125, 65}
		half[i] = paper
		if i/width < height/2 {
			half[i] = pic.target[i]
		}
	}
	fg, bg := alignedScore(half, pic)
	if fg != 350 || bg != 150 {
		t.Fatalf("half coverage = %d + %d", fg, bg)
	}
	fg, bg = alignedScore(near, pic)
	if fg+bg <= 500 || fg+bg >= 1000 {
		t.Fatalf("near color = %d + %d", fg, bg)
	}
}
