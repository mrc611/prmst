package api

import (
	"bytes"
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/hex"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"leadpipe/internal/config"
	"leadpipe/internal/pace"
	"leadpipe/internal/store"
)

type noopWaiter struct{}

func (noopWaiter) Wait(string, ...pace.Tier) error { return nil }

func TestHealthzAndLeads(t *testing.T) {
	cfg := config.Config{HMAC_SECRET: "secret", WEBHOOK_MIN: 35}
	st := store.NewMemory()
	srv := New(cfg, slog.New(slog.NewTextHandler(io.Discard, nil)), st)
	h := srv.Handler()

	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/healthz", nil))
	if rec.Code != 200 || !strings.Contains(rec.Body.String(), "ok") {
		t.Fatalf("healthz: %d %s", rec.Code, rec.Body)
	}

	// Плохая заявка.
	rec = httptest.NewRecorder()
	h.ServeHTTP(rec, httptest.NewRequest(http.MethodPost, "/api/leads", strings.NewReader(`{"name":"x"}`)))
	if rec.Code != 400 {
		t.Fatalf("bad lead code=%d", rec.Code)
	}

	body := `{"name":"ООО Ромашка","phone":"8 (999) 123-45-67","email":"zakaz@romashka.ru","domain":"romashka.ru","source":"form"}`
	rec = httptest.NewRecorder()
	h.ServeHTTP(rec, httptest.NewRequest(http.MethodPost, "/api/leads", strings.NewReader(body)))
	if rec.Code != 200 || !strings.Contains(rec.Body.String(), `"ok":true`) {
		t.Fatalf("lead: %d %s", rec.Code, rec.Body)
	}

	rec = httptest.NewRecorder()
	h.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/api/leads", nil))
	if rec.Code != 200 || !strings.Contains(rec.Body.String(), "romashka.ru") {
		t.Fatalf("list leads: %d %s", rec.Code, rec.Body)
	}
	sigs, _ := st.SignalsByOrg(context.Background(), 1)
	if len(sigs) == 0 {
		t.Fatal("lead not stored as signal")
	}
}

func TestIngestHMAC(t *testing.T) {
	cfg := config.Config{HMAC_SECRET: "s3cret"}
	srv := New(cfg, nil, store.NewMemory())
	h := srv.Handler()
	body := []byte(`{"name":"Иван","phone":"+7 999 000-11-22","domain":"ivan.ru"}`)

	// Без подписи.
	rec := httptest.NewRecorder()
	req := httptest.NewRequest(http.MethodPost, "/ingest", bytes.NewReader(body))
	h.ServeHTTP(rec, req)
	if rec.Code != http.StatusUnauthorized {
		t.Fatalf("unsigned code=%d", rec.Code)
	}

	mac := hmac.New(sha256.New, []byte(cfg.HMAC_SECRET))
	mac.Write(body)
	req = httptest.NewRequest(http.MethodPost, "/ingest", bytes.NewReader(body))
	req.Header.Set("X-Signature", hex.EncodeToString(mac.Sum(nil)))
	rec = httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	if rec.Code != 200 {
		t.Fatalf("signed code=%d body=%s", rec.Code, rec.Body)
	}
}

func TestWebhookHMACHeadersAndCache(t *testing.T) {
	var hits atomic.Int32
	var badSig bool
	var gotUA, gotRef string
	target := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		hits.Add(1)
		b, _ := io.ReadAll(r.Body)
		mac := hmac.New(sha256.New, []byte("whsecret"))
		mac.Write(b)
		if r.Header.Get("X-Signature") != hex.EncodeToString(mac.Sum(nil)) {
			badSig = true
		}
		gotUA = r.Header.Get("User-Agent")
		gotRef = r.Header.Get("Referer")
		w.WriteHeader(200)
	}))
	defer target.Close()

	cfg := config.Config{WEBHOOK_URL: target.URL, HMAC_SECRET: "whsecret", HTTP_TIMEOUT: 2 * time.Second, CACHE_TTL: time.Minute, PARKING_HOURS: 24}
	w := NewWebhook(cfg, slog.New(slog.NewTextHandler(io.Discard, nil)))
	w.SetWaiter(noopWaiter{})
	ctx := context.Background()
	if err := w.Send(ctx, "lead", map[string]string{"id": "1"}); err != nil {
		t.Fatal(err)
	}
	if err := w.Send(ctx, "lead", map[string]string{"id": "1"}); err != nil {
		t.Fatal(err)
	}
	if hits.Load() != 1 {
		t.Fatalf("webhook cache failed, hits=%d", hits.Load())
	}
	if badSig {
		t.Fatal("bad HMAC signature")
	}
	if strings.Contains(gotUA, "Go-http") || gotUA == "" {
		t.Fatalf("bad UA %q", gotUA)
	}
	if gotRef == "" {
		t.Fatal("missing Referer")
	}
}
