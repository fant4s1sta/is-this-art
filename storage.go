package main

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	_ "github.com/jackc/pgx/v5/stdlib"
	"os"
	"time"
)

// One append per accepted change. Acknowledgements are sent after the append succeeds.
type journal struct {
	db   *sql.DB
	file *os.File
}

func openJournal() (*journal, error) {
	j := &journal{}
	if url := os.Getenv("DATABASE_URL"); url != "" {
		db, err := sql.Open("pgx", url)
		if err != nil {
			return nil, err
		}
		j.db = db
		_, err = db.Exec("CREATE TABLE IF NOT EXISTS art_room_events (id BIGSERIAL PRIMARY KEY, payload JSONB NOT NULL)")
		return j, err
	}
	if err := os.MkdirAll("data", 0700); err != nil {
		return nil, err
	}
	f, err := os.OpenFile("data/rooms.jsonl", os.O_RDWR|os.O_CREATE|os.O_APPEND, 0600)
	j.file = f
	return j, err
}
func (j *journal) append(e Event) error {
	b, err := json.Marshal(e)
	if err != nil {
		return err
	}
	if j.db != nil {
		ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
		defer cancel()
		_, err = j.db.ExecContext(ctx, "INSERT INTO art_room_events(payload) VALUES ($1)", string(b))
		return err
	}
	if _, err = j.file.Write(append(b, '\n')); err != nil {
		return err
	}
	return j.file.Sync()
}
func (j *journal) restore(apply func(Event)) error {
	if j.db != nil {
		rows, err := j.db.Query("SELECT payload FROM art_room_events ORDER BY id")
		if err != nil {
			return err
		}
		defer rows.Close()
		for rows.Next() {
			var raw []byte
			var e Event
			if err = rows.Scan(&raw); err != nil {
				return err
			}
			if err = json.Unmarshal(raw, &e); err != nil {
				return err
			}
			apply(e)
		}
		return rows.Err()
	}
	// Recover only complete, newline-terminated records after a store interruption.
	data, err := os.ReadFile(j.file.Name())
	if err != nil {
		return err
	}
	start := 0
	for i, b := range data {
		if b != '\n' {
			continue
		}
		var e Event
		if json.Unmarshal(data[start:i], &e) != nil {
			return errors.New("invalid room journal record")
		}
		apply(e)
		start = i + 1
	}
	if start < len(data) {
		return j.file.Truncate(int64(start))
	}
	return nil
}
