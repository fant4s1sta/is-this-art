package main

import "testing"

func TestBlankAndUndoneStrokesScoreZero(t *testing.T) {
	loadPictures()
	for id, picture := range subjects {
		points := score(nil, picture)
		if points != 0 {
			t.Fatalf("%s: blank score = %d", id, points)
		}
		for tool := 0; tool < 5; tool++ {
			marks := []Mark{{X: 74, Y: 72, Tool: tool, Color: 2, Size: 10, Begin: true}, {X: 76, Y: 77, Tool: tool, Color: 2, Size: 10}, {Tool: 5}}
			points = score(marks, picture)
			if points != 0 {
				t.Fatalf("%s: undo of tool %d left %d", id, tool, points)
			}
		}
	}
}
func TestSampledColorUsesExactRGBInScore(t *testing.T) {
	pixels := make([]rgb, width*height)
	for i := range pixels {
		pixels[i] = paper
	}
	color := rgb{18, 52, 86}
	mark := Mark{X: 16, Y: 12, Tool: 0, Color: len(palette) + 0x123456, Size: 2, Begin: true}
	if !valid(mark, height) {
		t.Fatal("eyedropper color rejected")
	}
	for y := mark.Y - 2; y <= mark.Y+2; y++ {
		for x := mark.X - 2; x <= mark.X+2; x++ {
			if (x-mark.X)*(x-mark.X)+(y-mark.Y)*(y-mark.Y) <= 4 {
				pixels[y*width+x] = color
			}
		}
	}
	points := score([]Mark{mark}, pixels)
	if points != 1000 {
		t.Fatalf("sampled color score = %d", points)
	}
}

func TestPixelScore(t *testing.T) {
	red := rgb{255, 0, 0}
	target := []rgb{red, paper, paper}
	for _, tc := range []struct {
		name   string
		pixels []rgb
		want   int
	}{
		{"exact", target, 1000},
		{"missing", []rgb{paper, paper, paper}, 0},
		{"shifted one pixel", []rgb{paper, red, paper}, 0},
		{"extra ink", []rgb{red, red, paper}, 500},
		{"similar color", []rgb{{204, 0, 0}, paper, paper}, 800},
		{"wrong color", []rgb{{0, 0, 255}, paper, paper}, 0},
	} {
		if got := pixelScore(tc.pixels, target); got != tc.want {
			t.Errorf("%s: got %d, want %d", tc.name, got, tc.want)
		}
	}
	loadPictures()
	for name, original := range subjects {
		if got := pixelScore(original, original); got != 1000 {
			t.Errorf("%s: exact score %d", name, got)
		}
	}
}
