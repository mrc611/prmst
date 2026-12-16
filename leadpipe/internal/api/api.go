// Package api реализует HTTP API leadpipe: healthz, leads, ingest с HMAC, webhook (T14).
package api

import (
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"io"
	"log/slog"
	"net/http"
	"strings"
	"sync"
	"time"

	"github.com/prometheus/client_golang/prometheus/promhttp"

	"leadpipe/internal/config"
	"leadpipe/internal/metrics"
	"leadpipe/internal/norm"
	"leadpipe/internal/score"
	"leadpipe/internal/store"
)

// Lead — входящая заявка.
type Lead struct {
	ID        int64     `json:"id,omitempty"`
	Name      string    `json:"name"`
	Phone     string    `json:"phone"`
	Email     string    `json:"email"`
	Domain    string    `json:"domain"`
	Message   string    `json:"message,omitempty"`
	Source    string    `json:"source,omitempty"`
	Page      string    `json:"page,omitempty"`
	Score     int       `json:"score,omitempty"`
	CreatedAt time.Time `json:"created_at,omitempty"`
}

// Server — HTTP API.
type Server struct {
	cfg     config.Config
	log     *slog.Logger
	store   *store.Store
	webhook *Webhook

	mu    sync.Mutex
	leads []Lead
}

// New создаёт API-сервер.
func New(cfg config.Config, log *slog.Logger, st *store.Store) *Server {
	if log == nil {
		log = slog.Default()
	}
	if st == nil {
		st = store.NewMemory()
	}
	return &Server{cfg: cfg, log: log, store: st, webhook: NewWebhook(cfg, log)}
}

// Handler возвращает маршрутизатор API.
func (s *Server) Handler() http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("/healthz", s.handleHealthz)
	mux.HandleFunc("/api/leads", s.handleLeads)
	mux.HandleFunc("/ingest", s.handleIngest)
	mux.Handle("/metrics", promhttp.Handler())
	return mux
}

// Webhook возвращает отправителя webhook.
func (s *Server) Webhook() *Webhook { return s.webhook }

func (s *Server) handleHealthz(w http.ResponseWriter, r *http.Request) {
	writeJSON(w, http.StatusOK, map[string]any{"status": "ok", "service": "leadpipe"})
}

func (s *Server) handleLeads(w http.ResponseWriter, r *http.Request) {
	switch r.Method {
	case http.MethodGet:
		s.mu.Lock()
		out := append([]Lead(nil), s.leads...)
		s.mu.Unlock()
		writeJSON(w, http.StatusOK, map[string]any{"leads": out})
	case http.MethodPost:
		body, err := io.ReadAll(io.LimitReader(r.Body, 64<<10))
		if err != nil {
			http.Error(w, "bad body", http.StatusBadRequest)
			return
		}
		var l Lead
		if err := json.Unmarshal(body, &l); err != nil {
			http.Error(w, "bad json", http.StatusBadRequest)
			return
		}
		if err := s.saveLead(r.Context(), &l); err != nil {
			http.Error(w, err.Error(), http.StatusBadRequest)
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{"ok": true, "id": l.ID, "score": l.Score})
	default:
		http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
	}
}

func (s *Server) handleIngest(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
		return
	}
	body, err := io.ReadAll(io.LimitReader(r.Body, 64<<10))
	if err != nil {
		http.Error(w, "bad body", http.StatusBadRequest)
		return
	}
	if s.cfg.HMAC_SECRET == "" {
		http.Error(w, "hmac not configured", http.StatusServiceUnavailable)
		return
	}
	mac := hmac.New(sha256.New, []byte(s.cfg.HMAC_SECRET))
	mac.Write(body)
	want := mac.Sum(nil)
	got, err := hex.DecodeString(strings.TrimSpace(r.Header.Get("X-Signature")))
	if err != nil || !hmac.Equal(want, got) {
		http.Error(w, "bad signature", http.StatusUnauthorized)
		return
	}
	var l Lead
	if err := json.Unmarshal(body, &l); err != nil {
		http.Error(w, "bad json", http.StatusBadRequest)
		return
	}
	if err := s.saveLead(r.Context(), &l); err != nil {
		http.Error(w, err.Error(), http.StatusBadRequest)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"ok": true, "id": l.ID, "score": l.Score})
}

func (s *Server) saveLead(ctx context.Context, l *Lead) error {
	l.Name = strings.TrimSpace(l.Name)
	l.Domain = norm.Domain(l.Domain)
	if l.Domain == "" && l.Page != "" {
		// домен со страницы-источника
		p := l.Page
		if i := strings.Index(p, "://"); i >= 0 {
			p = p[i+3:]
		}
		if i := strings.IndexAny(p, "/?#"); i >= 0 {
			p = p[:i]
		}
		l.Domain = norm.Domain(p)
	}
	phone, phoneOK := norm.Phone(l.Phone, "RU")
	if phoneOK {
		l.Phone = phone
	}
	email, emailOK := norm.Email(l.Email)
	if emailOK {
		l.Email = email
	}
	if !phoneOK && !emailOK && l.Domain == "" {
		return errBadLead
	}
	if l.Source == "" {
		l.Source = "lead"
	}
	domain := l.Domain
	if domain == "" {
		domain = "unknown.local"
	}
	orgID, err := s.store.UpsertOrg(ctx, store.Org{Name: l.Name, Domain: domain, Phone: l.Phone, Email: l.Email})
	if err != nil {
		return err
	}
	dk := norm.DedupKey(l.Email, l.Phone, domain)
	if dk == "" {
		dk = norm.DedupKey("", "", domain)
	}
	if dk != "" {
		oid := orgID
		if _, err := s.store.UpsertContact(ctx, store.Contact{
			OrgID: &oid, Email: l.Email, Phone: l.Phone, Domain: domain, DedupKey: dk, Source: l.Source,
		}); err != nil {
			return err
		}
	}
	raw, _ := json.Marshal(l)
	sum := sha256.Sum256(raw)
	h := hex.EncodeToString(sum[:])
	if _, err := s.store.UpsertSignal(ctx, store.Signal{
		OrgID: orgID, Kind: "lead", URL: l.Page, Hash: h,
		Payload: map[string]any{"name": l.Name, "phone": l.Phone, "email": l.Email, "message": l.Message, "source": l.Source},
	}); err != nil {
		return err
	}
	sigs, _ := s.store.SignalsByOrg(ctx, orgID)
	l.Score = score.Score(sigs, time.Now())
	l.CreatedAt = time.Now()
	s.mu.Lock()
	l.ID = int64(len(s.leads) + 1)
	s.leads = append(s.leads, *l)
	s.mu.Unlock()
	metrics.SignalsTotal.WithLabelValues("lead").Inc()
	if s.cfg.WEBHOOK_URL != "" && l.Score >= s.cfg.WEBHOOK_MIN {
		go func(lead Lead) {
			ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
			defer cancel()
			if err := s.webhook.Send(ctx, "lead", lead); err != nil {
				s.log.Warn("webhook failed", "err", err)
			}
		}(*l)
	}
	return nil
}

var errBadLead = errorString("lead needs phone, email or domain")

type errorString string

func (e errorString) Error() string { return string(e) }

func writeJSON(w http.ResponseWriter, code int, v any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(code)
	_ = json.NewEncoder(w).Encode(v)
}
