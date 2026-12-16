// Package store предоставляет доступ к данным leadpipe (Postgres или память для тестов).
package store

import (
	"context"
	"encoding/json"
	"errors"
	"sort"
	"strings"
	"sync"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"leadpipe/internal/errs"
	"leadpipe/internal/metrics"
)

// Org — организация-лид.
type Org struct {
	ID        int64
	Name      string
	Domain    string
	Phone     string
	Email     string
	CreatedAt time.Time
	UpdatedAt time.Time
}

// Signal — сигнал активности организации.
type Signal struct {
	ID        int64
	OrgID     int64
	Kind      string
	URL       string
	Payload   map[string]any
	Hash      string
	Score     int
	CreatedAt time.Time
}

// Contact — контакт для outreach.
type Contact struct {
	ID           int64
	OrgID        *int64
	Email        string
	Phone        string
	Domain       string
	DedupKey     string
	Source       string
	Unsubscribed bool
	CreatedAt    time.Time
}

// Store работает с Postgres через pgxpool. При nil-пуле используется память.
type Store struct {
	pool *pgxpool.Pool

	mu       sync.Mutex
	orgs     map[int64]Org
	signals  map[int64]Signal
	contacts map[int64]Contact
	hashes   map[string]string
	nextID   map[string]int64
}

// New создаёт Store над пулом Postgres.
func New(pool *pgxpool.Pool) *Store {
	s := &Store{pool: pool}
	s.initMem()
	return s
}

// NewMemory создаёт Store в памяти (тесты, smoke).
func NewMemory() *Store {
	s := &Store{}
	s.initMem()
	return s
}

func (s *Store) initMem() {
	if s.orgs == nil {
		s.orgs = map[int64]Org{}
		s.signals = map[int64]Signal{}
		s.contacts = map[int64]Contact{}
		s.hashes = map[string]string{}
		s.nextID = map[string]int64{"org": 0, "signal": 0, "contact": 0}
	}
}

func (s *Store) memMode() bool { return s.pool == nil }

// Close закрывает пул.
func (s *Store) Close() {
	if s.pool != nil {
		s.pool.Close()
	}
}

// UpsertOrg вставляет или обновляет организацию по domain.
func (s *Store) UpsertOrg(ctx context.Context, o Org) (int64, error) {
	if o.Domain == "" {
		return 0, errors.New("store: empty org domain")
	}
	if s.memMode() {
		s.mu.Lock()
		defer s.mu.Unlock()
		if o.Name == "" {
			o.Name = o.Domain
		}
		for id, cur := range s.orgs {
			if strings.EqualFold(cur.Domain, o.Domain) {
				cur.Name = o.Name
				if o.Phone != "" {
					cur.Phone = o.Phone
				}
				if o.Email != "" {
					cur.Email = o.Email
				}
				cur.UpdatedAt = time.Now()
				s.orgs[id] = cur
				return id, nil
			}
		}
		s.nextID["org"]++
		id := s.nextID["org"]
		o.ID = id
		now := time.Now()
		o.CreatedAt, o.UpdatedAt = now, now
		s.orgs[id] = o
		return id, nil
	}
	var id int64
	err := s.pool.QueryRow(ctx, `
		insert into org(name, domain, phone, email, updated_at)
		values($1, $2, nullif($3,''), nullif($4,''), now())
		on conflict(domain) do update
		  set name=excluded.name,
		      phone=coalesce(excluded.phone, org.phone),
		      email=coalesce(excluded.email, org.email),
		      updated_at=now()
		returning id`, o.Name, o.Domain, o.Phone, o.Email).Scan(&id)
	return id, err
}

// UpsertSignal вставляет или обновляет сигнал по (org_id, kind, hash).
func (s *Store) UpsertSignal(ctx context.Context, sig Signal) (int64, error) {
	if sig.Payload == nil {
		sig.Payload = map[string]any{}
	}
	if s.memMode() {
		s.mu.Lock()
		defer s.mu.Unlock()
		for id, cur := range s.signals {
			if cur.OrgID == sig.OrgID && cur.Kind == sig.Kind && cur.Hash == sig.Hash {
				cur.Payload = sig.Payload
				cur.URL = sig.URL
				cur.Score = sig.Score
				s.signals[id] = cur
				return id, nil
			}
		}
		s.nextID["signal"]++
		id := s.nextID["signal"]
		sig.ID = id
		if sig.CreatedAt.IsZero() {
			sig.CreatedAt = time.Now()
		}
		s.signals[id] = sig
		metrics.SignalsTotal.WithLabelValues(sig.Kind).Inc()
		return id, nil
	}
	payload, err := json.Marshal(sig.Payload)
	if err != nil {
		return 0, err
	}
	var id int64
	err = s.pool.QueryRow(ctx, `
		insert into signal(org_id, kind, url, payload, hash, score)
		values($1, $2, $3, $4::jsonb, $5, $6)
		on conflict(org_id, kind, hash) do update
		  set url=excluded.url, payload=excluded.payload, score=excluded.score
		returning id`, sig.OrgID, sig.Kind, sig.URL, string(payload), sig.Hash, sig.Score).Scan(&id)
	if err == nil {
		metrics.SignalsTotal.WithLabelValues(sig.Kind).Inc()
	}
	return id, err
}

// UpsertContact вставляет или обновляет контакт по dedup_key.
func (s *Store) UpsertContact(ctx context.Context, c Contact) (int64, error) {
	if c.DedupKey == "" {
		return 0, errors.New("store: empty contact dedup key")
	}
	if s.memMode() {
		s.mu.Lock()
		defer s.mu.Unlock()
		for id, cur := range s.contacts {
			if cur.DedupKey == c.DedupKey {
				if c.Email != "" {
					cur.Email = c.Email
				}
				if c.Phone != "" {
					cur.Phone = c.Phone
				}
				if c.Domain != "" {
					cur.Domain = c.Domain
				}
				if c.Source != "" {
					cur.Source = c.Source
				}
				if c.OrgID != nil {
					cur.OrgID = c.OrgID
				}
				s.contacts[id] = cur
				return id, nil
			}
		}
		s.nextID["contact"]++
		id := s.nextID["contact"]
		c.ID = id
		if c.CreatedAt.IsZero() {
			c.CreatedAt = time.Now()
		}
		s.contacts[id] = c
		return id, nil
	}
	var id int64
	err := s.pool.QueryRow(ctx, `
		insert into contact(org_id, email, phone, domain, dedup_key, source, unsubscribed)
		values($1, nullif($2,''), nullif($3,''), nullif($4,''), $5, $6, $7)
		on conflict(dedup_key) do update
		  set email=coalesce(excluded.email, contact.email),
		      phone=coalesce(excluded.phone, contact.phone),
		      domain=coalesce(excluded.domain, contact.domain),
		      source=case when excluded.source<>'' then excluded.source else contact.source end,
		      org_id=coalesce(excluded.org_id, contact.org_id)
		returning id`, c.OrgID, c.Email, c.Phone, c.Domain, c.DedupKey, c.Source, c.Unsubscribed).Scan(&id)
	return id, err
}

// SignalsByOrg возвращает сигналы организации.
func (s *Store) SignalsByOrg(ctx context.Context, orgID int64) ([]Signal, error) {
	if s.memMode() {
		s.mu.Lock()
		defer s.mu.Unlock()
		out := make([]Signal, 0)
		for _, sig := range s.signals {
			if sig.OrgID == orgID {
				out = append(out, sig)
			}
		}
		sort.Slice(out, func(i, j int) bool { return out[i].ID < out[j].ID })
		return out, nil
	}
	rows, err := s.pool.Query(ctx, `
		select id, org_id, kind, url, payload, hash, score, created_at
		from signal where org_id=$1 order by id`, orgID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []Signal
	for rows.Next() {
		var sig Signal
		var raw []byte
		if err := rows.Scan(&sig.ID, &sig.OrgID, &sig.Kind, &sig.URL, &raw, &sig.Hash, &sig.Score, &sig.CreatedAt); err != nil {
			return nil, err
		}
		if len(raw) > 0 {
			_ = json.Unmarshal(raw, &sig.Payload)
		}
		out = append(out, sig)
	}
	return out, rows.Err()
}

// LastHash возвращает последний сохранённый хеш страницы.
func (s *Store) LastHash(ctx context.Context, url string) (string, error) {
	if s.memMode() {
		s.mu.Lock()
		defer s.mu.Unlock()
		h, ok := s.hashes[url]
		if !ok {
			return "", errs.ErrNotFound
		}
		return h, nil
	}
	var h string
	err := s.pool.QueryRow(ctx, `select hash from url_hash where url=$1`, url).Scan(&h)
	if errors.Is(err, pgx.ErrNoRows) {
		return "", errs.ErrNotFound
	}
	return h, err
}

// SaveHash сохраняет хеш страницы.
func (s *Store) SaveHash(ctx context.Context, url, hash string) error {
	if s.memMode() {
		s.mu.Lock()
		defer s.mu.Unlock()
		s.hashes[url] = hash
		return nil
	}
	_, err := s.pool.Exec(ctx, `
		insert into url_hash(url, hash, updated_at) values($1, $2, now())
		on conflict(url) do update set hash=excluded.hash, updated_at=now()`, url, hash)
	return err
}
