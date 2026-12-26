// The hall only exchanges short-lived poses. No accounts, cookies or stored history.
package main

import (
	"context"
	"encoding/json"
	"github.com/coder/websocket"
	"log"
	"net/http"
	"sync"
	"time"
)

type pose struct {
	ID  int     `json:"id"`
	X   float64 `json:"x"`
	Z   float64 `json:"z"`
	Yaw float64 `json:"yaw"`
}

var (
	mu    sync.Mutex
	next  int
	users = map[int]pose{}
	slots = make(chan struct{}, 24)
)

func hall(w http.ResponseWriter, r *http.Request) {
	select {
	case slots <- struct{}{}:
		defer func() { <-slots }()
	default:
		http.Error(w, "Full", 503)
		return
	}
	c, err := websocket.Accept(w, r, nil)
	if err != nil {
		return
	}
	defer c.CloseNow()
	c.SetReadLimit(192)
	ctx, cancel := context.WithCancel(r.Context())
	defer cancel()
	mu.Lock()
	next++
	id := next
	mu.Unlock()
	defer func() { mu.Lock(); delete(users, id); mu.Unlock() }()
	go func() {
		defer cancel()
		var last time.Time
		for {
			timeout, end := context.WithTimeout(ctx, 35*time.Second)
			_, raw, err := c.Read(timeout)
			end()
			if err != nil {
				return
			}
			if time.Since(last) < 20*time.Millisecond {
				continue
			}
			last = time.Now()
			var p pose
			if json.Unmarshal(raw, &p) != nil || p.X < -17 || p.X > 17 || p.Z < -10 || p.Z > 17 || p.Yaw < -3.15 || p.Yaw > 3.15 {
				return
			}
			p.ID = id
			mu.Lock()
			users[id] = p
			mu.Unlock()
		}
	}()
	tick := time.NewTicker(time.Second / 12)
	defer tick.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-tick.C:
			mu.Lock()
			frame := make([]pose, 0, len(users))
			for k, p := range users {
				if k != id {
					frame = append(frame, p)
				}
			}
			mu.Unlock()
			raw, _ := json.Marshal(frame)
			timeout, end := context.WithTimeout(ctx, 2*time.Second)
			err := c.Write(timeout, websocket.MessageText, raw)
			end()
			if err != nil {
				return
			}
		}
	}
}
func main() {
	http.HandleFunc("/primepark/ws", hall)
	server := http.Server{Addr: "127.0.0.1:8843", ReadHeaderTimeout: 5 * time.Second}
	log.Fatal(server.ListenAndServe())
}
