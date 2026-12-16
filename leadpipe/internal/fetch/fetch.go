// Package fetch — внешний HTTP-клиент leadpipe (T7).
// Каждый запрос проходит park.IsParked, pace.Wait, persona.Pick.
package fetch

import (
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

	"leadpipe/internal/config"
	"leadpipe/internal/errs"
	"leadpipe/internal/metrics"
	"leadpipe/internal/pace"
	"leadpipe/internal/park"
	"leadpipe/internal/persona"
)

// Tier — режим темпа.
type Tier = pace.Tier

const (
	Polite = pace.Polite
	Gray   = pace.Gray
	Deep   = pace.Deep
)

// RequestRecord — запись запроса для лога/аудита.
type RequestRecord struct {
	Host      string
	URL       string
	PersonaID string
	Proxy     string
	Tier      Tier
	Referer   string
	Status    int
	At        time.Time
}

// SnapshotSink получает снапшот успешного ответа (R9).
type SnapshotSink interface {
	Save(ctx context.Context, url string, body []byte) error
}

// Waiter — интерфейс темпа; в проде используется pace.Limiter.
type Waiter interface {
	Wait(host string, tiers ...pace.Tier) error
}

type cached struct {
	body      []byte
	ct        string
	expiresAt time.Time
}

// Client — фетчер. Поля скрыты, см. 5.5.
type Client struct {
	cfg      config.Config
	log      *slog.Logger
	http     *http.Client
	waiter   Waiter
	parker   *park.Manager
	personas *persona.Manager
	sleep    func(time.Duration)
	now      func() time.Time
	backoff  time.Duration

	mu        sync.Mutex
	cache     map[string]cached
	lastURL   map[string]string
	referers  map[string]string
	snapshots map[string][]byte
	sink      SnapshotSink
	onRequest func(RequestRecord)
	onAlert   func(host, reason string)
	warmed    map[string]bool
}

// Блокирующие маркеры из 4.5.
var blockMarkers = []string{
	"just a moment",
	"cf-chl",
	"__cf_chl",
	"ddos-guard",
	"qrator",
	"checking your browser",
	"доступ ограничен",
	"captcha",
	"access denied",
}

// New создаёт фетчер.
func New(cfg config.Config, log *slog.Logger) *Client {
	if log == nil {
		log = slog.Default()
	}
	if cfg.CACHE_TTL <= 0 {
		cfg.CACHE_TTL = 900 * time.Second
	}
	if cfg.HTTP_TIMEOUT <= 0 {
		cfg.HTTP_TIMEOUT = 10 * time.Second
	}
	if cfg.RETRIES <= 0 {
		cfg.RETRIES = 1
	}
	if cfg.BACKOFF_BASE <= 0 {
		cfg.BACKOFF_BASE = time.Second
	}
	c := &Client{
		cfg:       cfg,
		log:       log,
		waiter:    pace.NewLimiter(),
		parker:    park.NewManager(cfg.PARKING_HOURS),
		personas:  persona.NewManager(cfg.PROXY_LIST),
		sleep:     time.Sleep,
		now:       time.Now,
		backoff:   60 * time.Second,
		cache:     map[string]cached{},
		lastURL:   map[string]string{},
		referers:  map[string]string{},
		snapshots: map[string][]byte{},
		warmed:    map[string]bool{},
	}
	c.http = &http.Client{Timeout: cfg.HTTP_TIMEOUT, Transport: newTransport(c.processProxy(), cfg)}
	return c
}

func (c *Client) processProxy() string {
	if len(c.cfg.PROXY_LIST) == 0 {
		return ""
	}
	return c.cfg.PROXY_LIST[0]
}

// SetWaiter подменяет лимитер (тесты).
func (c *Client) SetWaiter(w Waiter) { c.waiter = w }

// SetParker задаёт менеджер паркинга.
func (c *Client) SetParker(p *park.Manager) { c.parker = p }

// SetPersonaManager задаёт менеджер персон.
func (c *Client) SetPersonaManager(m *persona.Manager) { c.personas = m }

// SetSnapshotSink задаёт хранилище снапшотов.
func (c *Client) SetSnapshotSink(s SnapshotSink) { c.sink = s }

// SetRequestHook задаёт обработчик записей запросов.
func (c *Client) SetRequestHook(fn func(RequestRecord)) { c.onRequest = fn }

// SetAlertHook задаёт обработчик сигнала alert_blocked.
func (c *Client) SetAlertHook(fn func(host, reason string)) { c.onAlert = fn }

// Parker возвращает менеджер паркинга клиента.
func (c *Client) Parker() *park.Manager { return c.parker }

func (c *Client) alert(host, reason string) {
	c.log.Warn("alert_blocked", "host", host, "reason", reason)
	if c.onAlert != nil {
		c.onAlert(host, reason)
	}
}

// IsBlocked проверяет код и тело ответа на признаки блокировки (4.5).
func IsBlocked(status int, body []byte) bool {
	if status == http.StatusForbidden || status == http.StatusTooManyRequests || status == http.StatusServiceUnavailable {
		return true
	}
	low := strings.ToLower(string(body))
	for _, m := range blockMarkers {
		if strings.Contains(low, m) {
			return true
		}
	}
	return false
}

// Get получает страницу. Возвращает тело и Content-Type.
func (c *Client) Get(ctx context.Context, rawurl string, t Tier) ([]byte, string, error) {
	if !c.cfg.SCRAPE_ENABLED {
		return nil, "", errs.ErrDisabled
	}
	u, err := url.Parse(rawurl)
	if err != nil || u.Host == "" {
		return nil, "", fmt.Errorf("fetch: bad url %q: %w", rawurl, err)
	}
	host := u.Hostname()
	if t == "" {
		t = Gray
	}
	// Кэш: 900 с по умолчанию (R9).
	if body, ct, ok := c.cacheGet(rawurl); ok {
		metrics.FetchTotal.WithLabelValues(host, string(t), "cache").Inc()
		return body, ct, nil
	}
	if err := c.parker.IsParked(host); err != nil {
		metrics.FetchTotal.WithLabelValues(host, string(t), "parked").Inc()
		return nil, "", err
	}
	if err := c.waiter.Wait(host, t); err != nil {
		metrics.FetchTotal.WithLabelValues(host, string(t), "pace").Inc()
		return nil, "", err
	}
	// Прогрев нового прокси: пауза 3–7 с (4.3).
	proxy := c.personas.Proxy(host)
	c.mu.Lock()
	needWarm := proxy != "" && !c.warmed[proxy]
	if needWarm {
		c.warmed[proxy] = true
	}
	c.mu.Unlock()
	if needWarm {
		c.sleep(3*time.Second + time.Duration(proxy[0]%5)*time.Second)
	}

	var lastStatus int
	for attempt := 0; attempt <= 1; attempt++ {
		body, ct, status, err := c.do(ctx, rawurl, host, t)
		lastStatus = status
		if err != nil {
			metrics.FetchTotal.WithLabelValues(host, string(t), "error").Inc()
			return nil, "", err
		}
		if !IsBlocked(status, body) {
			c.personas.MarkSuccess(host)
			c.cachePut(rawurl, body, ct)
			c.snapshot(ctx, rawurl, body)
			metrics.FetchTotal.WithLabelValues(host, string(t), "ok").Inc()
			return body, ct, nil
		}
		// R16: блокировка → backoff, ротация, ровно один повтор.
		metrics.FetchTotal.WithLabelValues(host, string(t), "blocked").Inc()
		c.log.Warn("fetch blocked", "host", host, "status", status, "attempt", attempt, "url", rawurl)
		if attempt == 0 {
			c.sleep(c.backoff)
			c.personas.Rotate(host)
			continue
		}
		// Второй блок подряд → паркинг на PARKING_HOURS.
		reason := fmt.Sprintf("status=%d", lastStatus)
		_ = c.parker.Park(host, reason)
		c.alert(host, reason)
		metrics.BlockedRate.WithLabelValues(host).Set(1)
		return nil, "", errs.ErrBlocked
	}
	return nil, "", errs.ErrBlocked
}

func (c *Client) do(ctx context.Context, rawurl, host string, t Tier) ([]byte, string, int, error) {
	p := c.personas.Pick(host)
	proxy := c.personas.Proxy(host)
	referer := c.refererFor(host, rawurl)
	c.mu.Lock()
	c.lastURL[host] = rawurl
	c.referers[host] = rawurl
	c.mu.Unlock()

	req, err := http.NewRequestWithContext(ctx, http.MethodGet, rawurl, nil)
	if err != nil {
		return nil, "", 0, err
	}
	req.Header.Set("User-Agent", p.UA)
	req.Header.Set("Sec-CH-UA", p.SecCHUA)
	req.Header.Set("Sec-CH-UA-Mobile", "?0")
	req.Header.Set("Sec-CH-UA-Platform", `"`+p.Platform+`"`)
	req.Header.Set("Accept-Language", p.AL)
	req.Header.Set("Accept", "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8")
	req.Header.Set("Upgrade-Insecure-Requests", "1")
	req.Header.Set("Referer", referer)

	start := c.now()
	resp, err := c.transportFor(proxy).RoundTrip(req)
	dur := c.now().Sub(start)
	metrics.FetchDuration.WithLabelValues(host, string(t)).Observe(dur.Seconds())
	if err != nil {
		c.record(RequestRecord{Host: host, URL: rawurl, PersonaID: p.ID, Proxy: proxy, Tier: t, Referer: referer, Status: 0, At: c.now()})
		return nil, "", 0, err
	}
	defer resp.Body.Close()
	body, err := io.ReadAll(io.LimitReader(resp.Body, 8<<20))
	if err != nil {
		return nil, "", resp.StatusCode, err
	}
	c.record(RequestRecord{Host: host, URL: rawurl, PersonaID: p.ID, Proxy: proxy, Tier: t, Referer: referer, Status: resp.StatusCode, At: c.now()})
	return body, resp.Header.Get("Content-Type"), resp.StatusCode, nil
}

func (c *Client) refererFor(host, rawurl string) string {
	c.mu.Lock()
	defer c.mu.Unlock()
	if prev := c.referers[host]; prev != "" {
		return prev
	}
	u, err := url.Parse(rawurl)
	if err != nil {
		return "https://" + host + "/"
	}
	return u.Scheme + "://" + u.Host + "/"
}

func (c *Client) transportFor(proxy string) http.RoundTripper {
	if proxy == c.processProxy() {
		return c.http.Transport
	}
	cfg := c.cfg
	return newTransport(proxy, cfg)
}

func (c *Client) record(r RequestRecord) {
	if c.onRequest != nil {
		c.onRequest(r)
	}
}

func (c *Client) cacheGet(rawurl string) ([]byte, string, bool) {
	c.mu.Lock()
	defer c.mu.Unlock()
	e, ok := c.cache[rawurl]
	if !ok || c.now().After(e.expiresAt) {
		if ok {
			delete(c.cache, rawurl)
		}
		return nil, "", false
	}
	return append([]byte(nil), e.body...), e.ct, true
}

func (c *Client) cachePut(rawurl string, body []byte, ct string) {
	cp := append([]byte(nil), body...)
	c.mu.Lock()
	c.cache[rawurl] = cached{body: cp, ct: ct, expiresAt: c.now().Add(c.cfg.CACHE_TTL)}
	c.mu.Unlock()
}

func (c *Client) snapshot(ctx context.Context, rawurl string, body []byte) {
	sum := sha256.Sum256(body)
	h := hex.EncodeToString(sum[:])
	c.mu.Lock()
	c.snapshots[rawurl] = append([]byte(nil), body...)
	sink := c.sink
	c.mu.Unlock()
	c.log.Debug("snapshot", "url", rawurl, "hash", h, "bytes", len(body))
	if sink != nil {
		if err := sink.Save(ctx, rawurl, body); err != nil {
			c.log.Warn("snapshot save failed", "url", rawurl, "err", err)
		}
	}
}

// ErrNoTransport возвращается при ошибке настройки транспорта.
var ErrNoTransport = errors.New("fetch: no transport")
