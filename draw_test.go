package main

import "testing"

func TestRoomDrawWithoutReplacementAndRecovery(t *testing.T) {
	loadPictures()
	const code = "draw-test"
	defer delete(rooms, code)
	var events []Event
	previous := ""
	for cycle := 0; cycle < 2; cycle++ {
		seen := map[string]bool{}
		for i := range subjectsOrder {
			r := rooms[code]
			if r == nil {
				r = &Room{}
			}
			id := nextArt(r)
			if seen[id] || id == previous || subjects[id] == nil {
				t.Fatalf("unexpected draw %q in cycle %d", id, cycle)
			}
			seen[id], previous = true, id
			event := Event{Kind: "start", Room: code, Art: id}
			events = append(events, event)
			apply(event)
			if i == len(subjectsOrder)/2 {
				delete(rooms, code)
				for _, e := range events {
					apply(e)
				}
				if len(rooms[code].playedArt) != len(seen) {
					t.Fatal("restored cycle has wrong size")
				}
				for played := range seen {
					if !rooms[code].playedArt[played] {
						t.Fatalf("missing restored draw %q", played)
					}
				}
			}
		}
	}
}
