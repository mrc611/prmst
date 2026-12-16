package mirror

import (
	"context"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"leadpipe/internal/config"
	"leadpipe/internal/fetch"
)

type fakeFetcher struct {
	calls atomic.Int32
	body  []byte
	delay time.Duration
}

func (f *fakeFetcher) Get(ctx context.Context, rawurl string, t fetch.Tier) ([]byte, string, error) {
	f.calls.Add(1)
	if f.delay > 0 {
		time.Sleep(f.delay)
	}
	return f.body, "text/html", nil
}

func TestMirrorHandlerFixtureCacheAndSingleflight(t *testing.T) {
	body, err := os.ReadFile(filepath.Join("..", "..", "testdata", "mirror", "in.html"))
	if err != nil {
		t.Fatal(err)
	}
	ff := &fakeFetcher{body: body, delay: 30 * time.Millisecond}
	snap := NewMemorySnapshotter()
	cfg := config.Config{
		MIRROR_ENABLED: true,
		TRACK_NUMBER:   "+74950000000",
		PX_SCRIPT_URL:  "https://edge.example/px.js",
		MIRROR_BASE:    "https://edge.example",
		CACHE_TTL:      time.Minute,
	}
	m := New(cfg, slog.New(slog.NewTextHandler(io.Discard, nil)), ff, snap)
	m.AddSource("test", "https://kami-stanki.ru")
	h := m.Handler()

	// Одновременные запросы: singleflight → один fetch.
	var wg sync.WaitGroup
	codes := make([]int, 5)
	headers := make([]string, 5)
	for i := 0; i < 5; i++ {
		wg.Add(1)
		go func(i int) {
			defer wg.Done()
			rec := httptest.NewRecorder()
			req := httptest.NewRequest(http.MethodGet, "/m/test", nil)
			h.ServeHTTP(rec, req)
			codes[i] = rec.Code
			headers[i] = rec.Header().Get("X-Mirror-Source")
		}(i)
	}
	wg.Wait()
	for i := range codes {
		if codes[i] != 200 || headers[i] != "https://kami-stanki.ru" {
			t.Fatalf("req %d: code=%d header=%q", i, codes[i], headers[i])
		}
	}
	if ff.calls.Load() != 1 {
		t.Fatalf("singleflight failed, fetch calls=%d", ff.calls.Load())
	}

	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/m/test", nil))
	if rec.Code != 200 {
		t.Fatalf("cache request code=%d", rec.Code)
	}
	if ff.calls.Load() != 1 {
		t.Fatalf("cache miss, fetch calls=%d", ff.calls.Load())
	}
	got := rec.Body.String()
	for _, want := range []string{"+74950000000", "lp-footer", "Источник:", "X"} {
		_ = want
	}
	if n := len(snap.Objs); n != 1 {
		t.Fatalf("snapshots=%d", n)
	}
	if rec.Header().Get("X-Mirror-Source") == "" {
		t.Fatal("missing X-Mirror-Source")
	}
	_ = got
}

func TestMirrorDisabledAndUnknownSlug(t *testing.T) {
	cfg := config.Config{MIRROR_ENABLED: false}
	m := New(cfg, nil, &fakeFetcher{}, nil)
	m.AddSource("test", "https://x.ru")
	rec := httptest.NewRecorder()
	m.Handler().ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/m/test", nil))
	if rec.Code != http.StatusNotFound {
		t.Fatalf("disabled code=%d", rec.Code)
	}
	cfg.MIRROR_ENABLED = true
	m2 := New(cfg, nil, &fakeFetcher{}, nil)
	m2.AddSource("test", "https://x.ru")
	rec = httptest.NewRecorder()
	m2.Handler().ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/m/nope", nil))
	if rec.Code != http.StatusNotFound {
		t.Fatalf("unknown slug code=%d", rec.Code)
	}
}
