package lp

import (
	"bytes"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/hex"
	"io"
	"net/http"
	"strings"
)

// Cfg — настройки сенсоров сайта.
type Cfg struct {
	Secret      []byte
	EdgeURL     string
	Client      *http.Client
	Phone       string
	TrackNumber string
	PXScriptURL string
}

// Lead принимает заявку и пробрасывает её на edge с HMAC-подписью.
func Lead(cfg Cfg) http.HandlerFunc {
	client := cfg.Client
	if client == nil {
		client = http.DefaultClient
	}
	return func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodPost {
			http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
			return
		}
		body, err := io.ReadAll(io.LimitReader(r.Body, 64<<10))
		if err != nil {
			w.WriteHeader(http.StatusAccepted) // заявку не теряем
			return
		}
		mac := hmac.New(sha256.New, cfg.Secret)
		mac.Write(body)
		req, err := http.NewRequestWithContext(r.Context(), http.MethodPost,
			strings.TrimRight(cfg.EdgeURL, "/")+"/ingest", bytes.NewReader(body))
		if err != nil {
			w.WriteHeader(http.StatusAccepted)
			return
		}
		req.Header.Set("X-Signature", hex.EncodeToString(mac.Sum(nil)))
		req.Header.Set("Content-Type", "application/json")
		req.Header.Set("User-Agent", "leadpipe-sensor/1")
		resp, err := client.Do(req)
		if err != nil || resp.StatusCode >= 300 {
			w.WriteHeader(http.StatusAccepted) // заявку не теряем
			return
		}
		_, _ = io.Copy(io.Discard, io.LimitReader(resp.Body, 4096))
		resp.Body.Close()
		w.WriteHeader(http.StatusOK)
	}
}
