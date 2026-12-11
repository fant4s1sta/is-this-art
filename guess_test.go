package main

import (
	"encoding/json"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"
)

func TestGuessMatch(t *testing.T) {
	const code = "guess-test"
	file, err := os.Create(filepath.Join(t.TempDir(), "journal"))
	if err != nil {
		t.Fatal(err)
	}
	defer file.Close()
	mu.Lock()
	defer mu.Unlock()
	prev := store
	store = &journal{file: file}
	defer func() { store = prev; delete(rooms, code) }()
	ids := []string{"host", "b", "c", "d", "e"}
	for _, id := range ids {
		if err := record(Event{Kind: "join", Room: code, ID: id}); err != nil {
			t.Fatal(err)
		}
	}
	r := rooms[code]
	for _, p := range r.Players {
		p.peer = &peer{out: make(chan []byte, 256)}
	}
	send := func(i int, kind, value string, wantOK bool) {
		t.Helper()
		err := command(r, r.Players[i], Message{Type: kind, Round: r.Round, Text: value})
		if (err == nil) != wantOK {
			t.Fatalf("turn %d player %d %s: %v", r.Round, i, kind, err)
		}
	}
	send(1, "mode", "guess", false)
	send(0, "mode", "guess", true)
	send(0, "start", "", true)
	for turn := 0; turn < len(ids)*2; turn++ {
		i := turn % len(ids)
		if r.Round != turn+1 || r.Drawer != ids[i] || r.Phase != "prompt" {
			t.Fatal("incorrect rotation", r)
		}
		if len(r.cards) != 4 {
			t.Fatalf("expected four cards, got %v", r.cards)
		}
		for n, word := range r.cards {
			if !slices.Contains(words, word) || slices.Contains(r.cards[:n], word) {
				t.Fatal("invalid hand", r.cards)
			}
		}
		if r.refreshesLeft() != maxRefreshes {
			t.Fatal("new turn must reset refreshes")
		}
		if turn == 0 {
			send(1, "refreshCards", r.cards[0], false)
			var seen []string
			for n := maxRefreshes; n > 0; n-- {
				old := r.cards[0]
				seen = append(seen, r.cards...)
				send(i, "refreshCards", old, true)
				if n > 1 {
					send(i, "refreshCards", old, true)
				}
				if r.refreshesLeft() != n-1 || len(r.cards) != handSize {
					t.Fatal("incorrect refresh")
				}
				for _, w := range r.cards {
					if slices.Contains(seen, w) {
						t.Fatal("repeated card", w)
					}
				}
			}
			send(i, "refreshCards", r.cards[0], false)
			send(i, "answer", seen[0], false)
			delete(rooms, code)
			if err := store.restore(apply); err != nil {
				t.Fatal(err)
			}
			if !slices.Equal(r.cards, rooms[code].cards) || rooms[code].refreshesLeft() != 0 {
				t.Fatal("restore changed hand")
			}
			rooms[code] = r
		}
		answer := r.cards[0]
		send(i, "answer", "词卡以外的词", false)
		send((i+1)%5, "answer", answer, false)
		send(i, "answer", answer, true)
		raw, _ := json.Marshal(r)
		if strings.Contains(string(raw), answer) || r.Deadline-r.Start != 60000 {
			t.Fatal("invalid draw state")
		}
		send(i, "guess", answer, false)
		send((i+1)%5, "guess", "other", false)
		before := make(map[string]int)
		for _, p := range r.Players {
			before[p.ID] = p.Score
		}
		send((i+1)%5, "guess", answer, true)
		send((i+1)%5, "guess", answer, true)
		send(i, "seal", "", true)
		if r.Phase != "guess" || r.Deadline-time.Now().UnixMilli() > 30000 {
			t.Fatal("expected guessing window")
		}
		send(i, "ink", "", false)
		for rank := 2; rank < 5; rank++ {
			send((i+rank)%5, "guess", " "+answer+" ", true)
		}
		for rank, want := range []int{4, 5, 3, 1, 1} {
			p := r.Players[(i+rank)%5]
			if got := p.Score - before[p.ID]; got != want {
				t.Fatalf("rank %d gained %d, want %d", rank, got, want)
			}
		}
	}
	verify := func(r *Room) {
		t.Helper()
		if r.Phase != "over" {
			t.Fatal(r.Phase)
		}
		for _, p := range r.Players {
			if p.Score != 28 {
				t.Fatal(p.ID, p.Score)
			}
		}
	}
	verify(r)
	delete(rooms, code)
	if err := store.restore(apply); err != nil {
		t.Fatal(err)
	}
	verify(rooms[code])
}

func TestWordBank(t *testing.T) {
	if len(words) < handSize*(1+maxRefreshes) {
		t.Fatal("word bank too small to refresh without repeats")
	}
	seen := map[string]bool{}
	for _, w := range words {
		if seen[w] {
			t.Fatalf("duplicate word %q", w)
		}
		seen[w] = true
	}
}

func TestGuessPlayerLimits(t *testing.T) {
	file, err := os.CreateTemp(t.TempDir(), "journal")
	if err != nil {
		t.Fatal(err)
	}
	defer file.Close()
	mu.Lock()
	defer mu.Unlock()
	prev := store
	store = &journal{file: file}
	defer func() { store = prev }()
	peerForTest := func() *peer { return &peer{out: make(chan []byte, 64)} }
	r, host, err := join(Message{Type: "create", Name: "房主"}, peerForTest())
	if err != nil {
		t.Fatal(err)
	}
	defer delete(rooms, r.Code)
	mode := func(name string) error { return command(r, host, Message{Type: "mode", Text: name}) }
	add := func() error {
		_, _, err := join(Message{Type: "join", Room: r.Code, Name: "画友"}, peerForTest())
		return err
	}
	if err := mode("guess"); err != nil {
		t.Fatal(err)
	}
	if command(r, host, Message{Type: "start"}) == nil {
		t.Fatal("solo guess match started")
	}
	for i := 1; i < 8; i++ {
		if err := add(); err != nil {
			t.Fatal(err)
		}
	}
	if add() == nil {
		t.Fatal("accepted ninth guess player")
	}
	if err := mode("copy"); err != nil {
		t.Fatal(err)
	}
	if err := add(); err != nil {
		t.Fatal(err)
	}
	if mode("guess") == nil || r.Mode != "copy" {
		t.Fatal("switched a nine-player room to guess")
	}
	if err := command(r, r.Players[8], Message{Type: "leave"}); err != nil {
		t.Fatal(err)
	}
	if err := mode("guess"); err != nil {
		t.Fatal(err)
	}
	if err := command(r, host, Message{Type: "start"}); err != nil {
		t.Fatal(err)
	}
}
