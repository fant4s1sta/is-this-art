package main

import (
	"os"
	"path/filepath"
	"testing"
	"time"
)

func TestRematchWhenLastUnreadyPlayerLeaves(t *testing.T) {
	loadPictures()
	const code = "rematch-test"
	file, err := os.Create(filepath.Join(t.TempDir(), "journal"))
	if err != nil {
		t.Fatal(err)
	}
	defer file.Close()
	previous := store
	store = &journal{file: file}
	defer func() { store = previous; delete(rooms, code) }()

	for _, id := range []string{"host", "guest"} {
		if err := record(Event{Kind: "join", Room: code, ID: id}); err != nil {
			t.Fatal(err)
		}
	}
	if err := record(Event{Kind: "start", Room: code, Art: "pears"}); err != nil {
		t.Fatal(err)
	}
	r := rooms[code]
	r.Phase = "results"
	h, guest := r.Players[0], r.Players[1]
	if err := command(r, h, Message{Type: "start"}); err == nil {
		t.Fatal("host bypassed rematch votes")
	}
	if err := command(r, guest, Message{Type: "ready", Round: 0}); err != nil || guest.Ready {
		t.Fatal("accepted stale vote")
	}
	for i := 0; i < 2; i++ {
		if err := command(r, guest, Message{Type: "ready", Round: 1}); err != nil || !guest.Ready || r.Round != 1 {
			t.Fatal("duplicate votes must count as one")
		}
	}
	h.peer = &peer{out: make(chan []byte, 1)}
	if err := command(r, h, Message{Type: "leave"}); err != nil {
		t.Fatal(err)
	}
	art := r.Art
	check := func(r *Room) {
		t.Helper()
		if r.Round != 2 || r.Phase != "draw" || r.Art != art || len(r.Players) != 1 || r.Players[0].ID != "guest" || r.Players[0].Ready {
			t.Fatalf("unexpected rematch state: %+v", r)
		}
	}
	check(r)
	delete(rooms, code)
	if err := store.restore(apply); err != nil {
		t.Fatal(err)
	}
	check(rooms[code])
}

func TestSubmittedWorkRestoresAndUnlocksNextRound(t *testing.T) {
	const code = "submit-test"
	file, err := os.Create(filepath.Join(t.TempDir(), "journal"))
	if err != nil {
		t.Fatal(err)
	}
	defer file.Close()
	previous := store
	store = &journal{file: file}
	defer func() { store = previous; delete(rooms, code) }()
	for _, event := range []Event{
		{Kind: "join", Room: code, ID: "a", Avatar: 8},
		{Kind: "start", Room: code, Art: "pears", At: time.Now().UnixMilli()},
		{Kind: "ink", Room: code, ID: "a", Seq: 1, Marks: []Mark{{Size: 2, Begin: true}}},
	} {
		if err := record(event); err != nil {
			t.Fatal(err)
		}
	}
	r := rooms[code]
	p := r.Players[0]
	if err := command(r, p, Message{Type: "submit", Round: 1, Seq: 2}); err == nil || p.Submitted {
		t.Fatal("accepted unsynced submission")
	}
	if err := command(r, p, Message{Type: "submit", Round: 1, Seq: 1}); err != nil {
		t.Fatal(err)
	}
	delete(rooms, code)
	if err := store.restore(apply); err != nil {
		t.Fatal(err)
	}
	r = rooms[code]
	p = r.Players[0]
	if !p.Submitted || p.Avatar != 8 || r.Phase != "draw" {
		t.Fatal("submission lost or ended round")
	}
	if err := command(r, p, Message{Type: "ink", Round: 1, Seq: 2, Marks: []Mark{{Size: 2}}}); err == nil {
		t.Fatal("changed submitted work")
	}
	apply(Event{Kind: "start", Room: code, Art: "pears"})
	if p.Submitted || len(p.Marks) != 0 {
		t.Fatal("submission carried into next round")
	}
}
