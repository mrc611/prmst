package fetch

import (
	"context"
	"errors"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"leadpipe/internal/config"
	"leadpipe/internal/errs"
	"leadpipe/internal/park"
	"leadpipe/internal/pace"
)

type noopWaiter struct{ calls int }

func (w *noopWaiter) Wait(host string, tiers ...pace.Tier) error { w.calls++; return nil }

func testClient(t *testing.T) (*Client, *noopWaiter) {
	t.Helper()
	cfg := config.Config{
		SCRAPE_ENABLED: true,
		STEALTH:        false,
		HTTP_TIMEOUT:   2 * time.Second,
		CACHE_TTL:      time.Minute,
		RETRIES:        2,
		BACKOFF_BASE:   time.Millisecond,
		PARKING_HOURS:  24,
	}
	c := New(cfg, slog.New(slog.NewTextHandler(io.Discard, nil)))
	w := &noopWaiter{}
	c.SetWaiter(w)
	c.sleep = func(time.Duration) {}
	c.backoff = 0
	return c, w
}

func TestForbiddenExactlyOneRetryThenPark(t *testing.T) {
	var hits atomic.Int32
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		hits.Add(1)
		if r.Header.Get("User-Agent") == "" || r.Header.Get("Referer") == "" {
			t.Errorf("missing headers: UA=%q Referer=%q", r.Header.Get("User-Agent"), r.Header.Get("Referer"))
		}
		w.WriteHeader(http.StatusForbidden)
		_, _ = w.Write([]byte("blocked"))
	}))
	defer srv.Close()
	c, w := testClient(t)

	_, _, err := c.Get(context.Background(), srv.URL+"/page", Gray)
	if !errors.Is(err, errs.ErrBlocked) {
		t.Fatalf("want ErrBlocked, got %v", err)
	}
	if got := hits.Load(); got != 2 {
		t.Fatalf("want 2 requests (1 retry), got %d", got)
	}
	if w.calls == 0 {
		t.Fatal("pace.Wait not called")
	}
	host := strings.TrimPrefix(srv.URL, "http://")
	if i := strings.LastIndex(host, ":"); i > 0 {
		host = host[:i]
	}
	if err := c.Parker().IsParked(host); !errors.Is(err, errs.ErrParked) {
		t.Fatalf("host not parked: %v", err)
	}
}

func TestChallengeMarkerParksHost(t *testing.T) {
	var hits atomic.Int32
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		hits.Add(1)
		_, _ = w.Write([]byte("<html>Just a moment... checking your browser</html>"))
	}))
	defer srv.Close()
	c, _ := testClient(t)
	_, _, err := c.Get(context.Background(), srv.URL+"/x", Gray)
	if !errors.Is(err, errs.ErrBlocked) {
		t.Fatalf("want ErrBlocked, got %v", err)
	}
	if hits.Load() != 2 {
		t.Fatalf("hits=%d", hits.Load())
	}
}

func TestOKCachesAndRefererChain(t *testing.T) {
	var hits atomic.Int32
	var refs []string
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		hits.Add(1)
		refs = append(refs, r.Header.Get("Referer"))
		ua := r.Header.Get("User-Agent")
		if strings.Contains(ua, "Go-http") || ua == "" {
			t.Errorf("bad UA %q", ua)
		}
		if r.Header.Get("Accept-Language") == "" || r.Header.Get("Sec-CH-UA") == "" {
			t.Error("missing persona headers")
		}
		_, _ = w.Write([]byte("ok page"))
	}))
	defer srv.Close()
	c, _ := testClient(t)
	body, _, err := c.Get(context.Background(), srv.URL+"/a", Gray)
	if err != nil || string(body) != "ok page" {
		t.Fatalf("get: %v %q", err, body)
	}
	// Второй вызов — из кэша.
	if _, _, err := c.Get(context.Background(), srv.URL+"/a", Gray); err != nil {
		t.Fatal(err)
	}
	if hits.Load() != 1 {
		t.Fatalf("cache miss, hits=%d", hits.Load())
	}
	if _, _, err := c.Get(context.Background(), srv.URL+"/b", Gray); err != nil {
		t.Fatal(err)
	}
	if len(refs) < 2 || !strings.HasSuffix(refs[1], "/a") {
		t.Fatalf("referer chain broken: %v", refs)
	}
}

func TestDisabledAndParked(t *testing.T) {
	cfg := config.Config{SCRAPE_ENABLED: false}
	c := New(cfg, nil)
	if _, _, err := c.Get(context.Background(), "https://x.ru/", Gray); !errors.Is(err, errs.ErrDisabled) {
		t.Fatalf("want ErrDisabled, got %v", err)
	}
	c2, _ := testClient(t)
	_ = c2.Parker().Park("x.ru", "test")
	if _, _, err := c2.Get(context.Background(), "https://x.ru/", Gray); !errors.Is(err, errs.ErrParked) {
		t.Fatalf("want ErrParked, got %v", err)
	}
	_ = park.Default
}
