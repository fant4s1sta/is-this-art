package main

import (
	_ "embed"
	"errors"
	"math/rand/v2"
	"slices"
	"strings"
	"time"
	"unicode/utf8"
)

const guessWindow = 30000
const guessMaxPlayers = 8
const handSize = 4
const maxRefreshes = 3

//go:embed art/words.txt
var wordList string
var words = strings.Fields(wordList)

func drawCards(excluded []string) []string {
	cards := make([]string, 0, handSize)
	for _, i := range rand.Perm(len(words)) {
		if !slices.Contains(excluded, words[i]) {
			cards = append(cards, words[i])
			if len(cards) == handSize {
				break
			}
		}
	}
	return cards
}

func (r *Room) refreshesLeft() int { return maxRefreshes - len(r.discardedCards)/handSize }

func sendCards(r *Room, p *Player) {
	if p.peer != nil {
		p.peer.send(map[string]any{"type": "cards", "round": r.Round, "words": r.cards, "refreshesLeft": r.refreshesLeft()})
	}
}

func applyGuess(r *Room, e Event) {
	switch e.Kind {
	case "refreshCards":
		r.discardedCards = append(r.discardedCards, r.cards...)
		r.cards = e.Cards
	case "deal":
		r.cards = e.Cards
	case "mode":
		r.Mode = e.Name
	case "guessStart", "advance":
		// An early advance records the last correct guess and the next hand atomically.
		if e.ID != "" {
			awardGuess(r, e.ID, e.DrawerID)
		}
		if r.Round == 2*len(r.Players) {
			r.Phase = "over"
			r.Deadline = 0
			return
		}
		r.Drawer = r.Players[r.Round%len(r.Players)].ID
		r.Round++
		r.Phase = "prompt"
		r.Start, r.Deadline = 0, 0
		r.answer = ""
		r.AnswerLength = 0
		r.discardedCards = nil
		r.cards = e.Cards
		r.Winners = nil
		for _, p := range r.Players {
			p.Marks = nil
			p.Seq = 0
		}
	case "answer":
		r.cards = nil
		r.answer = e.Name
		r.AnswerLength = utf8.RuneCountInString(e.Name)
		r.Start = e.At
		r.Deadline = e.At + duration
		r.Phase = "draw"
	case "seal":
		r.Phase = "guess"
		r.Deadline = e.At + guessWindow
	case "correct":
		awardGuess(r, e.ID, e.DrawerID)
	}
}

func awardGuess(r *Room, guesserID, drawerID string) {
	points := 1
	switch len(r.Winners) {
	case 0:
		points = 5
	case 1:
		points = 3
	}
	find(r, guesserID).Score += points
	// Older journal entries awarded only the guesser.
	if drawerID != "" {
		find(r, drawerID).Score++
	}
	r.Winners = append(r.Winners, guesserID)
}

// Persist phase boundaries so restarting during a turn preserves the deadline.
func scheduleGuess(r *Room) {
	if r.Deadline == 0 {
		return
	}
	turn, deadline, phase := r.Round, r.Deadline, r.Phase
	var expire func()
	expire = func() {
		mu.Lock()
		defer mu.Unlock()
		if rooms[r.Code] != r || r.Round != turn || r.Phase != phase || r.Deadline != deadline {
			return
		}
		kind := "advance"
		if phase == "draw" {
			kind = "seal"
		}
		if err := guessChange(r, Event{Kind: kind, At: deadline}); err != nil {
			time.AfterFunc(time.Second, expire)
		}
	}
	time.AfterFunc(time.Until(time.UnixMilli(deadline)), expire)
}

func guessChange(r *Room, e Event) error {
	e.Room = r.Code
	if (e.Kind == "guessStart" || e.Kind == "advance") && r.Round < 2*len(r.Players) {
		e.Cards = drawCards(nil)
	}
	// Announce the completed turn only after its transition is durable.
	var reveal map[string]any
	if e.Kind == "advance" {
		winners := slices.Clone(r.Winners)
		if e.ID != "" {
			winners = append(winners, e.ID)
		}
		reveal = map[string]any{"type": "reveal", "answer": r.answer, "drawer": r.Drawer, "winners": winners, "round": r.Round, "marks": find(r, r.Drawer).Marks}
	}
	if err := record(e); err != nil {
		return err
	}
	if reveal != nil {
		for _, player := range r.Players {
			if player.peer != nil {
				player.peer.send(reveal)
			}
		}
	}
	// The artist may still have local strokes that missed the deadline.
	if e.Kind == "seal" {
		drawer := find(r, r.Drawer)
		if drawer.peer != nil {
			drawer.peer.send(map[string]any{"type": "canvas", "marks": drawer.Marks})
		}
	}
	scheduleGuess(r)
	state(r)
	if len(e.Cards) > 0 {
		sendCards(r, find(r, r.Drawer))
	}
	return nil
}

func guessCommand(r *Room, p *Player, m Message, now int64) (bool, error) {
	if m.Type == "start" {
		if host(r) != p || r.Phase != "lobby" || len(r.Players) < 2 || len(r.Players) > guessMaxPlayers {
			return true, errors.New("你画我猜需要 2–8 人，由房主开局")
		}
		return true, guessChange(r, Event{Kind: "guessStart"})
	}
	if m.Type == "leave" {
		if r.Phase == "lobby" || r.Phase == "over" {
			return false, nil
		}
		return true, errors.New("比赛进行中，可刷新重连")
	}
	if r.Round != m.Round {
		return true, nil
	}
	value := strings.TrimSpace(m.Text)
	switch m.Type {
	case "refreshCards":
		if r.Phase != "prompt" || r.Drawer != p.ID || r.refreshesLeft() == 0 {
			return true, errors.New("当前无法刷新词卡")
		}
		// A repeated click for an old hand must not spend another refresh.
		if !slices.Contains(r.cards, value) {
			return true, nil
		}
		excluded := slices.Concat(r.discardedCards, r.cards)
		if err := record(Event{Kind: "refreshCards", Room: r.Code, Cards: drawCards(excluded)}); err != nil {
			return true, err
		}
		sendCards(r, p)
		return true, nil
	case "answer":
		if r.Phase != "prompt" || r.Drawer != p.ID || !slices.Contains(r.cards, value) {
			return true, errors.New("请从本回合的四张词卡中选择一张")
		}
		err := guessChange(r, Event{Kind: "answer", Name: value, At: now})
		if err == nil {
			p.peer.send(map[string]any{"type": "secret", "text": value})
		}
		return true, err
	case "ink", "seal":
		if r.Phase != "draw" || p.ID != r.Drawer || now >= r.Deadline {
			return true, errors.New("当前无法修改画布")
		}
		if m.Type == "ink" {
			return false, nil
		}
		if m.Seq != p.Seq {
			return true, errors.New("笔迹尚未同步，请稍后交画")
		}
		return true, guessChange(r, Event{Kind: "seal", At: now})
	case "guess":
		if (r.Phase != "draw" && r.Phase != "guess") || now >= r.Deadline || p.ID == r.Drawer {
			return true, errors.New("当前无法猜题")
		}
		for _, id := range r.Winners {
			if id == p.ID {
				return true, nil
			}
		}
		if !strings.EqualFold(value, r.answer) {
			if utf8.RuneCountInString(value) == r.AnswerLength && now-p.lastGuess >= 500 {
				p.lastGuess = now
				for _, player := range r.Players {
					if player.peer != nil {
						player.peer.send(map[string]any{"type": "attempt", "id": p.ID, "text": value, "round": r.Round})
					}
				}
			}
			return true, errors.New("还没猜中，再试一次")
		}
		e := Event{Kind: "correct", Room: r.Code, ID: p.ID, DrawerID: r.Drawer}
		if len(r.Winners)+1 == len(r.Players)-1 {
			e.Kind = "advance"
			return true, guessChange(r, e)
		}
		if err := record(e); err != nil {
			return true, err
		}
		state(r)
	}
	return true, nil
}
