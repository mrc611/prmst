// Package mirror реализует обработчик зеркала (T11).
package mirror

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"net/url"
	"strings"
	"sync"
	"time"

	"golang.org/x/sync/singleflight"

	"leadpipe/internal/config"
	"leadpipe/internal/errs"
	"leadpipe/internal/fetch"
	"leadpipe/internal/metrics"
	"leadpipe/internal/rewrite"
)

// Fetcher — источник HTML (обычно *fetch.Client).
type Fetcher interface {
	Get(ctx context.Context, rawurl string, t fetch.Tier) ([]byte, string, error)
}

// Snapshotter сохраняет снапшоты HTML.
type Snapshotter interface {
	Save(ctx context.Context, slug, key string, data []byte) error
}

type cacheEntry struct {
	body    []byte
	expires time.Time
}

// Mirror — кэширующее зеркало с рерайтом и снапшотами.
type Mirror struct {
	cfg     config.Config
	log     *slog.Logger
	fetcher Fetcher
	snap    Snapshotter

	mu      sync.Mutex
	sources map[string]string
	cache   map[string]cacheEntry
	group   singleflight.Group
	now     func() time.Time
}

// New создаёт зеркало.
func New(cfg config.Config, log *slog.Logger, f Fetcher, snap Snapshotter) *Mirror {
	if log == nil {
		log = slog.Default()
	}
	if cfg.CACHE_TTL <= 0 {
		cfg.CACHE_TTL = 900 * time.Second
	}
	if snap == nil {
		snap = NewMemorySnapshotter()
	}
	return &Mirror{
		cfg:     cfg,
		log:     log,
		fetcher: f,
		snap:    snap,
		sources: map[string]string{},
		cache:   map[string]cacheEntry{},
		now:     time.Now,
	}
}

// AddSource регистрирует slug → origin.
func (m *Mirror) AddSource(slug, origin string) {
	m.mu.Lock()
	m.sources[slug] = strings.TrimRight(origin, "/")
	m.mu.Unlock()
}

// Handler возвращает HTTP-обработчик зеркала (/m/{slug}).
func (m *Mirror) Handler() http.Handler { return http.HandlerFunc(m.serveHTTP) }

func (m *Mirror) serveHTTP(w http.ResponseWriter, r *http.Request) {
	if !m.cfg.MIRROR_ENABLED {
		http.Error(w, "mirror disabled", http.StatusNotFound)
		return
	}
	if r.Method != http.MethodGet && r.Method != http.MethodHead {
		http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
		return
	}
	rest := strings.TrimPrefix(r.URL.Path, "/m/")
	if rest == r.URL.Path || rest == "" {
		http.NotFound(w, r)
		return
	}
	slug := rest
	sub := ""
	if i := strings.Index(rest, "/"); i >= 0 {
		slug = rest[:i]
		sub = rest[i:]
	}
	m.mu.Lock()
	origin, ok := m.sources[slug]
	m.mu.Unlock()
	if !ok {
		http.NotFound(w, r)
		return
	}
	target := origin + "/"
	if sub != "" && sub != "/" {
		target = origin + sub
	}
	key := slug + "|" + sub

	// Кэш 900 с (4.7).
	m.mu.Lock()
	if e, ok := m.cache[key]; ok && m.now().Before(e.expires) {
		m.mu.Unlock()
		metrics.MirrorCacheHit.Inc()
		writeHTML(w, slug, origin, e.body)
		return
	}
	m.mu.Unlock()

	// Singleflight: один поход на хост на ключ.
	v, err, _ := m.group.Do(key, func() (any, error) {
		return m.render(r.Context(), slug, origin, target, key)
	})
	if err != nil {
		if errors.Is(err, errs.ErrParked) || errors.Is(err, errs.ErrBlocked) || errors.Is(err, errs.ErrDisabled) || errors.Is(err, errs.ErrOutsideWindow) {
			http.Error(w, "source unavailable", http.StatusBadGateway)
			return
		}
		m.log.Warn("mirror render failed", "slug", slug, "err", err)
		http.Error(w, "mirror error", http.StatusBadGateway)
		return
	}
	body := v.([]byte)
	writeHTML(w, slug, origin, body)
}

func (m *Mirror) render(ctx context.Context, slug, origin, target, key string) ([]byte, error) {
	raw, _, err := m.fetcher.Get(ctx, target, fetch.Gray)
	if err != nil {
		return nil, err
	}
	base, err := url.Parse(target)
	if err != nil {
		return nil, err
	}
	edge := m.cfg.MIRROR_BASE
	if edge == "" {
		edge = m.cfg.EDGE_URL
	}
	var out bytes.Buffer
	err = rewrite.Document(&out, bytes.NewReader(raw), base, rewrite.Cfg{
		TrackNumber: m.cfg.TRACK_NUMBER,
		PXScriptURL: m.cfg.PX_SCRIPT_URL,
		EdgeBase:    edge,
		SourceHost:  base.Host,
		SourceURL:   target,
		Now:         m.now(),
	})
	if err != nil {
		return nil, err
	}
	body := out.Bytes()
	m.mu.Lock()
	m.cache[key] = cacheEntry{body: body, expires: m.now().Add(m.cfg.CACHE_TTL)}
	m.mu.Unlock()

	// Снапшот HTML (MinIO, 90 дней).
	sum := sha256.Sum256(body)
	objKey := fmt.Sprintf("mirror/%s/%s/%s.html", slug, m.now().UTC().Format("2006/01/02"), hex.EncodeToString(sum[:8]))
	if err := m.snap.Save(ctx, slug, objKey, body); err != nil {
		m.log.Warn("mirror snapshot failed", "slug", slug, "err", err)
	}
	metrics.SignalsTotal.WithLabelValues("mirror_view").Inc()
	return body, nil
}

func writeHTML(w http.ResponseWriter, slug, origin string, body []byte) {
	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	w.Header().Set("X-Mirror-Source", origin)
	w.Header().Set("X-Mirror-Slug", slug)
	w.Header().Set("Cache-Control", "public, max-age=300")
	w.WriteHeader(http.StatusOK)
	_, _ = w.Write(body)
}

// SnapshotReader — минимальный интерфейс для чтения MinIO (используется тестами).
type SnapshotReader interface {
	Get(ctx context.Context, key string) ([]byte, error)
}

// MemorySnapshotter хранит снапшоты в памяти (тесты, smoke).
type MemorySnapshotter struct {
	mu   sync.Mutex
	Objs map[string][]byte
}

// NewMemorySnapshotter создаёт хранилище в памяти.
func NewMemorySnapshotter() *MemorySnapshotter {
	return &MemorySnapshotter{Objs: map[string][]byte{}}
}

// Save сохраняет снапшот в память.
func (m *MemorySnapshotter) Save(_ context.Context, slug, key string, data []byte) error {
	m.mu.Lock()
	m.Objs[slug+"/"+key] = append([]byte(nil), data...)
	m.mu.Unlock()
	return nil
}

// Get читает снапшот по ключу.
func (m *MemorySnapshotter) Get(_ context.Context, key string) ([]byte, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	for k, v := range m.Objs {
		if strings.HasSuffix(k, key) {
			return v, nil
		}
	}
	return nil, osErrNotFound
}

var osErrNotFound = errors.New("snapshot not found")

// SnapshotURL использует io.Reader для совместимости.
var _ = io.Discard
