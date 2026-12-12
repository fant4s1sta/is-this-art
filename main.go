package main

import (
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"github.com/gorilla/websocket"
	"log"
	"math/big"
	randv2 "math/rand/v2"
	"net/http"
	"os"
	"strings"
	"sync"
	"time"
	"unicode/utf8"
)

type Event struct {
	Avatar                      int    `json:",omitempty"`
	Mode                        string `json:",omitempty"`
	DrawerID                    string `json:",omitempty"`
	Kind, Room, Token, Name, ID string
	Cards                       []string `json:",omitempty"`
	Art                         string   `json:",omitempty"`
	At                          int64
	Marks                       []Mark
	Seq                         int
}
type Message struct {
	Avatar                        int
	Type, Room, Name, Token, Mode string
	Text                          string
	Round, Seq                    int
	Marks                         []Mark
}
type Player struct {
	lastGuess int64
	Avatar    int    `json:"avatar"`
	Submitted bool   `json:"submitted,omitempty"`
	ID        string `json:"id"`
	Name      string `json:"name"`
	Online    bool   `json:"online"`
	Departed  bool   `json:"departed,omitempty"`
	Ready     bool   `json:"ready,omitempty"`
	Score     int    `json:"score"`
	Token     string `json:"-"`
	Marks     []Mark `json:"-"`
	Seq       int    `json:"-"`
	peer      *peer
}
type Room struct {
	AnswerLength   int      `json:"answerLength,omitempty"`
	Mode           string   `json:"mode,omitempty"`
	Drawer         string   `json:"drawer,omitempty"`
	Deadline       int64    `json:"deadline,omitempty"`
	Winners        []string `json:"winners,omitempty"`
	cards          []string
	discardedCards []string
	answer         string
	playedArt      map[string]bool
	Code           string    `json:"code"`
	Phase          string    `json:"phase"`
	Round          int       `json:"round"`
	Art            string    `json:"art"`
	Start          int64     `json:"start"`
	Players        []*Player `json:"players"`
}
type peer struct {
	ws  *websocket.Conn
	out chan []byte
}

func (p *peer) send(v any) {
	b, _ := json.Marshal(v)
	select {
	case p.out <- b:
	default:
		p.ws.Close()
	}
}
func (p *peer) writer() {
	tick := time.NewTicker(20 * time.Second)
	defer tick.Stop()
	for {
		select {
		case b, ok := <-p.out:
			if !ok {
				return
			}
			p.ws.SetWriteDeadline(time.Now().Add(5 * time.Second))
			if p.ws.WriteMessage(1, b) != nil {
				p.ws.Close()
				return
			}
		case <-tick.C:
			if p.ws.WriteControl(websocket.PingMessage, nil, time.Now().Add(5*time.Second)) != nil {
				return
			}
		}
	}
}

var mu sync.Mutex
var rooms = map[string]*Room{}
var store *journal
var scoring = make(chan struct{}, 4)

const duration = 60000

func token(n int) string {
	b := make([]byte, n)
	if _, err := rand.Read(b); err != nil {
		panic(err)
	}
	return strings.ToUpper(hex.EncodeToString(b))
}

// Keep legacy alphanumeric codes joinable while new rooms use the dial pad.
func roomCode() string {
	n, err := rand.Int(rand.Reader, big.NewInt(1000000))
	if err != nil {
		panic(err)
	}
	return fmt.Sprintf("%06d", n.Int64())
}

func find(r *Room, id string) *Player {
	for _, p := range r.Players {
		if p.ID == id {
			return p
		}
	}
	return nil
}

// Draw uniformly from this room's unplayed subjects. Only applying a
// persisted start event consumes a subject, including during journal replay.
func nextArt(r *Room) string {
	choices := make([]string, 0, len(subjectsOrder))
	for _, id := range subjectsOrder {
		if !r.playedArt[id] {
			choices = append(choices, id)
		}
	}
	if len(choices) == 0 {
		for _, id := range subjectsOrder {
			if len(subjectsOrder) == 1 || id != r.Art {
				choices = append(choices, id)
			}
		}
	}
	return choices[randv2.IntN(len(choices))]
}

func apply(e Event) {
	r := rooms[e.Room]
	if r == nil {
		r = &Room{Mode: e.Mode, Code: e.Room, Phase: "lobby", Art: "pears"}
		rooms[e.Room] = r
	}
	switch e.Kind {
	case "mode", "deal", "refreshCards", "guessStart", "answer", "seal", "correct", "advance":
		applyGuess(r, e)
	case "join":
		r.Players = append(r.Players, &Player{ID: e.ID, Token: e.Token, Name: e.Name, Avatar: e.Avatar})
	case "submit":
		find(r, e.ID).Submitted = true
	case "dissolve":
		delete(rooms, e.Room)
	case "ready":
		find(r, e.ID).Ready = true
	case "depart":
		p := find(r, e.ID)
		p.Departed = true
		p.Online = false
		if host(r) == nil {
			delete(rooms, e.Room)
		} else if e.Art != "" {
			// Leave and start together so journal replay cannot strand a ready room.
			apply(Event{Kind: "start", Room: e.Room, Art: e.Art, At: e.At})
		}
	case "leave":
		for i, p := range r.Players {
			if p.ID == e.ID {
				r.Players = append(r.Players[:i], r.Players[i+1:]...)
				break
			}
		}
		if len(r.Players) == 0 {
			delete(rooms, e.Room)
		}
	case "start":
		remaining := make([]*Player, 0, len(r.Players))
		for _, p := range r.Players {
			if !p.Departed {
				remaining = append(remaining, p)
			}
		}
		r.Players = remaining
		r.Round++
		r.Start = e.At
		r.Phase = "draw"
		r.Art = e.Art
		if r.Art == "" {
			// Older start events used a fixed rotation and omitted the artwork ID.
			legacyOrder := [...]string{"pears", "cat", "cap"}
			r.Art = legacyOrder[(r.Round-1)%len(legacyOrder)]
		}
		// A repeated ID marks the start of the next cycle.
		if r.playedArt == nil || r.playedArt[r.Art] {
			r.playedArt = make(map[string]bool)
		}
		r.playedArt[r.Art] = true
		for _, p := range r.Players {
			p.Ready = false
			p.Submitted = false
			p.Marks = nil
			p.Seq = 0
			p.Score = 0
		}
	case "ink":
		p := find(r, e.ID)
		p.Marks = append(p.Marks, e.Marks...)
		p.Seq = e.Seq
	}
}
func host(r *Room) *Player {
	for _, p := range r.Players {
		if !p.Departed {
			return p
		}
	}
	return nil
}
func record(e Event) error {
	if err := store.append(e); err != nil {
		log.Println("room storage unavailable")
		return errors.New("保存失败，请重试")
	}
	apply(e)
	return nil
}
func state(r *Room) {
	msg := map[string]any{"type": "state", "room": r, "now": time.Now().UnixMilli()}
	for _, p := range r.Players {
		if p.peer != nil {
			p.peer.send(msg)
		}
	}
}
func films(r *Room) map[string]any {
	lines := map[string][]Mark{}
	for _, p := range r.Players {
		lines[p.ID] = p.Marks
	}
	return map[string]any{"type": "films", "lines": lines}
}
func finish(code string, round int) {
	mu.Lock()
	r := rooms[code]
	if r == nil || r.Round != round || r.Phase != "draw" {
		mu.Unlock()
		return
	}
	r.Phase = "scoring"
	state(r)
	lines := map[string][]Mark{}
	for _, p := range r.Players {
		lines[p.ID] = p.Marks
	}
	pic := subjects[r.Art]
	mu.Unlock()
	scoring <- struct{}{}
	scores := map[string]int{}
	for id, marks := range lines {
		scores[id] = score(marks, pic)
	}
	<-scoring
	mu.Lock()
	defer mu.Unlock()
	r.Phase = "results"
	for _, p := range r.Players {
		p.Score = scores[p.ID]
	}
	film := films(r)
	for _, p := range r.Players {
		if p.peer != nil {
			p.peer.send(film)
		}
	}
	state(r)
}
func timer(r *Room) {
	code, round := r.Code, r.Round
	time.AfterFunc(time.Until(time.UnixMilli(r.Start+duration)), func() { finish(code, round) })
}
func playerLimit(mode string) int {
	if mode == "guess" {
		return guessMaxPlayers
	}
	return 16
}

func join(m Message, c *peer) (*Room, *Player, error) {
	code := strings.ToUpper(strings.TrimSpace(m.Room))
	r := rooms[code]
	var p *Player
	if m.Token != "" {
		if r != nil {
			for _, v := range r.Players {
				if !v.Departed && v.Token == m.Token {
					p = v
					break
				}
			}
		}
		if p == nil {
			return nil, nil, errors.New("房间身份已失效，请重新加入")
		}
	} else {
		if m.Type == "create" {
			if m.Mode != "" && m.Mode != "copy" && m.Mode != "guess" {
				return nil, nil, errors.New("未知玩法，请重新选择")
			}
			for tries := 0; ; tries++ {
				if tries == 64 {
					return nil, nil, errors.New("房间暂时已满，请稍后重试")
				}
				code = roomCode()
				if rooms[code] == nil {
					break
				}
			}
		} else if r == nil {
			return nil, nil, errors.New("找不到房间，请核对房间号")
		} else if r.Phase != "lobby" || len(r.Players) >= playerLimit(r.Mode) {
			return nil, nil, errors.New("房间已开局或已满员")
		}
		name := strings.TrimSpace(m.Name)
		if name == "" || utf8.RuneCountInString(name) > 12 {
			return nil, nil, errors.New("昵称需要 1 至 12 个字")
		}
		if m.Avatar < 0 || m.Avatar >= 10 {
			return nil, nil, errors.New("请选择可用的头像")
		}
		e := Event{Kind: "join", Room: code, ID: token(4), Token: token(24), Name: name, Avatar: m.Avatar}
		if m.Type == "create" {
			e.Mode = m.Mode
		}
		if err := record(e); err != nil {
			return nil, nil, err
		}
		r = rooms[code]
		p = find(r, e.ID)
	}
	if p.peer != nil {
		p.peer.ws.Close()
	}
	p.peer = c
	p.Online = true
	c.send(map[string]any{"type": "welcome", "id": p.ID, "token": p.Token, "code": code, "marks": p.Marks, "seq": p.Seq, "round": r.Round})
	if r.Mode == "guess" && r.Drawer != "" {
		if drawer := find(r, r.Drawer); drawer != nil {
			c.send(map[string]any{"type": "canvas", "marks": drawer.Marks})
		}
		if r.Drawer == p.ID && r.Phase == "prompt" {
			sendCards(r, p)
		} else if r.Drawer == p.ID {
			c.send(map[string]any{"type": "secret", "text": r.answer})
		}
	}
	if r.Phase == "results" {
		c.send(films(r))
	}
	state(r)
	return r, p, nil
}

// A rematch vote or departure only needs to check the other remaining players.
func rematchCounts(r *Room, except *Player) (ready, remaining int) {
	for _, other := range r.Players {
		if other == except || other.Departed {
			continue
		}
		remaining++
		if other.Ready {
			ready++
		}
	}
	return
}

func command(r *Room, p *Player, m Message) error {
	now := time.Now().UnixMilli()
	if m.Type == "mode" {
		return errors.New("房间玩法在创建时确定")
	}
	if r.Mode == "guess" {
		if handled, err := guessCommand(r, p, m, now); handled {
			return err
		}
	}
	switch m.Type {
	case "ready":
		if m.Round != r.Round || r.Phase != "results" || p.Ready {
			return nil
		}
		if ready, remaining := rematchCounts(r, p); ready != remaining {
			if err := record(Event{Kind: "ready", Room: r.Code, ID: p.ID}); err != nil {
				return err
			}
			state(r)
			return nil
		}
		fallthrough
	case "start":
		if m.Type == "start" && (host(r) != p || r.Phase != "lobby") {
			return errors.New("当前无法开始比赛")
		}
		if err := record(Event{Kind: "start", Room: r.Code, At: now, Art: nextArt(r)}); err != nil {
			return err
		}
		timer(r)
		state(r)
	case "leave":
		if r.Phase == "draw" || r.Phase == "scoring" {
			return errors.New("比赛中可刷新重连，结算后可离开")
		}
		if r.Phase == "lobby" && host(r) == p {
			if err := record(Event{Kind: "dissolve", Room: r.Code}); err != nil {
				return err
			}
			for _, v := range r.Players {
				if v.peer != nil {
					msg := map[string]string{"type": "left"}
					if v != p {
						msg["message"] = "房主已离开，房间已解散"
					}
					v.peer.send(msg)
					v.peer = nil
				}
			}
			return nil
		}
		e := Event{Kind: "leave", Room: r.Code, ID: p.ID}
		if r.Phase == "over" {
			e.Kind = "depart"
		}
		if r.Phase == "results" {
			e.Kind = "depart"
			if ready, remaining := rematchCounts(r, p); remaining > 0 && ready == remaining {
				e.Art, e.At = nextArt(r), now
			}
		}
		if err := record(e); err != nil {
			return err
		}
		p.peer.send(map[string]string{"type": "left"})
		p.peer = nil
		if e.Art != "" {
			timer(r)
		}
		state(r)
	case "submit":
		if r.Mode == "guess" || r.Phase != "draw" || m.Round != r.Round || p.Submitted || now >= r.Start+duration {
			return nil
		}
		if p.Seq != m.Seq {
			return errors.New("笔迹尚未同步，请稍后交画")
		}
		if err := record(Event{Kind: "submit", Room: r.Code, ID: p.ID}); err != nil {
			return err
		}
		state(r)
	case "ink":
		if p.Submitted || m.Round != r.Round || r.Phase != "draw" || now >= r.Start+duration {
			return errors.New("本轮已停止收笔")
		}
		if m.Seq > p.Seq {
			if m.Seq != p.Seq+1 || len(m.Marks) == 0 || len(m.Marks) > 128 || len(p.Marks)+len(m.Marks) > 12000 {
				return errors.New("笔迹批次超出范围")
			}
			last := 0
			if len(p.Marks) > 0 {
				last = p.Marks[len(p.Marks)-1].Time
			}
			canvasHeight := height
			if r.Mode == "guess" {
				canvasHeight = width
			}
			for i, v := range m.Marks {
				if !valid(v, canvasHeight) {
					return errors.New("笔迹参数无效")
				}
				m.Marks[i].Time = max(last, min(v.Time, int(now-r.Start)))
				last = m.Marks[i].Time
			}
			if err := record(Event{Kind: "ink", Room: r.Code, ID: p.ID, Seq: m.Seq, Marks: m.Marks}); err != nil {
				return err
			}
			if r.Mode == "guess" {
				for _, viewer := range r.Players {
					if viewer != p && viewer.peer != nil {
						viewer.peer.send(map[string]any{"type": "strokes", "marks": m.Marks})
					}
				}
			}
		}
		p.peer.send(map[string]any{"type": "ack", "seq": p.Seq, "round": r.Round})
	}
	return nil
}

var upgrader = websocket.Upgrader{}

func socket(w http.ResponseWriter, q *http.Request) {
	ws, err := upgrader.Upgrade(w, q, nil)
	if err != nil {
		return
	}
	c := &peer{ws, make(chan []byte, 64)}
	go c.writer()
	var r *Room
	var p *Player
	defer func() {
		mu.Lock()
		if p != nil && p.peer == c {
			p.peer = nil
			p.Online = false
			state(r)
		}
		close(c.out)
		mu.Unlock()
		ws.Close()
	}()
	ws.SetReadLimit(32768)
	ws.SetReadDeadline(time.Now().Add(10 * time.Second))
	ws.SetPongHandler(func(string) error { return ws.SetReadDeadline(time.Now().Add(time.Minute)) })
	for {
		var m Message
		if ws.ReadJSON(&m) != nil {
			return
		}
		ws.SetReadDeadline(time.Now().Add(time.Minute))
		mu.Lock()
		if p == nil {
			if m.Type == "join" || m.Type == "create" {
				r, p, err = join(m, c)
			} else {
				err = errors.New("请先加入房间")
			}
		} else if p.peer != c {
			mu.Unlock()
			return
		} else {
			err = command(r, p, m)
		}
		if err != nil {
			c.send(map[string]string{"type": "error", "message": err.Error()})
		}
		mu.Unlock()
	}
}
func main() {
	loadPictures()
	var err error
	store, err = openJournal()
	if err != nil {
		log.Fatal(err)
	}
	if err = store.restore(apply); err != nil {
		log.Fatal(err)
	}
	mu.Lock()
	for _, r := range rooms {
		if r.Mode == "guess" {
			// Rooms saved by the free-text version may be waiting for an answer.
			if r.Phase == "prompt" && len(r.cards) == 0 {
				if err := record(Event{Kind: "deal", Room: r.Code, Cards: drawCards(nil)}); err != nil {
					log.Fatal(err)
				}
			}
			// Older games could still be counting down after everyone guessed.
			if (r.Phase == "draw" || r.Phase == "guess") && len(r.Winners) == len(r.Players)-1 {
				if err := guessChange(r, Event{Kind: "advance"}); err != nil {
					log.Fatal(err)
				}
			} else {
				scheduleGuess(r)
			}
		} else if r.Phase == "draw" {
			timer(r)
		}
	}
	mu.Unlock()
	http.HandleFunc("GET /art/{id}", func(w http.ResponseWriter, r *http.Request) {
		drawing, ok := drawingJSON[r.PathValue("id")]
		if !ok {
			http.NotFound(w, r)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		w.Write(drawing)
	})
	http.HandleFunc("/ws", socket)
	http.Handle("/", http.FileServer(http.Dir("dist")))
	addr := os.Getenv("ADDR")
	if addr == "" {
		addr = ":8080"
	}
	log.Printf("Is This Art? listening on %s", addr)
	log.Fatal(http.ListenAndServe(addr, nil))
}
