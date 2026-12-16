package api

import (
	"bytes"
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"net/http"
	"net/url"
	"sync"
	"time"

	"leadpipe/internal/config"
	"leadpipe/internal/metrics"
	"leadpipe/internal/pace"
	"leadpipe/internal/park"
	"leadpipe/internal/persona"
)

// Waiter — интерфейс темпа (в проде pace.Limiter, в тестах — заглушка).
type Waiter interface {
	Wait(host string, tiers ...pace.Tier) error
}

// Webhook отправляет исходящие события с HMAC-подписью.
type Webhook struct {
	cfg     config.Config
	log     *slog.Logger
	client  *http.Client
	waiter  Waiter
	known   *park.Manager
	pers    *persona.Manager
	ttl     time.Duration
	now     func() time.Time
	mu      sync.Mutex
	cache   map[string]time.Time
	snaps   map[string][]byte
}

// NewWebhook создаёт отправителя webhook.
func NewWebhook(cfg config.Config, log *slog.Logger) *Webhook {
	if log == nil {
		log = slog.Default()
	}
	if cfg.HTTP_TIMEOUT <= 0 {
		cfg.HTTP_TIMEOUT = 10 * time.Second
	}
	if cfg.PARKING_HOURS <= 0 {
		cfg.PARKING_HOURS = 24
	}
	return &Webhook{
		cfg:    cfg,
		log:    log,
		client: &http.Client{Timeout: cfg.HTTP_TIMEOUT},
		waiter: pace.NewLimiter(),
		known:  park.NewManager(cfg.PARKING_HOURS),
		pers:   persona.NewManager(cfg.PROXY_LIST),
		ttl:    cfg.CACHE_TTL,
		now:    time.Now,
		cache:  map[string]time.Time{},
		snaps:  map[string][]byte{},
	}
}

// SetWaiter подменяет лимитер (тесты).
func (w *Webhook) SetWaiter(wt Waiter) { w.waiter = wt }

// Send подписывает payload HMAC-SHA256 и отправляет POST на WEBHOOK_URL.
func (w *Webhook) Send(ctx context.Context, event string, payload any) error {
	if w.cfg.WEBHOOK_URL == "" {
		return errors.New("webhook url is empty")
	}
	u, err := url.Parse(w.cfg.WEBHOOK_URL)
	if err != nil || u.Host == "" {
		return errors.New("webhook: bad url")
	}
	host := u.Hostname()
	body, err := json.Marshal(map[string]any{"event": event, "payload": payload, "sent_at": w.now().UTC().Format(time.RFC3339)})
	if err != nil {
		return err
	}
	sum := sha256.Sum256(body)
	key := hex.EncodeToString(sum[:])
	// Кэш дедупликации одинаковых событий.
	ttl := w.ttl
	if ttl <= 0 {
		ttl = 5 * time.Minute
	}
	w.mu.Lock()
	if t, ok := w.cache[key]; ok && w.now().Before(t) {
		w.mu.Unlock()
		return nil
	}
	w.cache[key] = w.now().Add(ttl)
	w.snaps[key] = append([]byte(nil), body...)
	w.mu.Unlock()

	if err := w.known.IsParked(host); err != nil {
		return err
	}
	if err := w.waiter.Wait(host, pace.Gray); err != nil {
		return err
	}
	p := w.pers.Pick(host)
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, w.cfg.WEBHOOK_URL, bytes.NewReader(body))
	if err != nil {
		return err
	}
	mac := hmac.New(sha256.New, []byte(w.cfg.HMAC_SECRET))
	mac.Write(body)
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("X-Signature", hex.EncodeToString(mac.Sum(nil)))
	req.Header.Set("X-Webhook-Event", event)
	req.Header.Set("User-Agent", p.UA)
	req.Header.Set("Sec-CH-UA", p.SecCHUA)
	req.Header.Set("Accept-Language", p.AL)
	req.Header.Set("Referer", u.Scheme+"://"+u.Host+"/")

	start := w.now()
	resp, err := w.client.Do(req)
	metrics.FetchDuration.WithLabelValues(host, "webhook").Observe(w.now().Sub(start).Seconds())
	if err != nil {
		metrics.FetchTotal.WithLabelValues(host, "webhook", "error").Inc()
		return err
	}
	defer resp.Body.Close()
	_, _ = io.Copy(io.Discard, io.LimitReader(resp.Body, 64<<10))
	if resp.StatusCode >= 300 {
		metrics.FetchTotal.WithLabelValues(host, "webhook", "error").Inc()
		if resp.StatusCode == http.StatusForbidden || resp.StatusCode == http.StatusTooManyRequests {
			_ = w.known.Park(host, "webhook status")
		}
		return errors.New("webhook: status " + resp.Status)
	}
	metrics.FetchTotal.WithLabelValues(host, "webhook", "ok").Inc()
	return nil
}
