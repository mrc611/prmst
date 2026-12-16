// Package park реализует паркинг хостов после блокировок (раздел 4.6).
package park

import (
	"log/slog"
	"sync"
	"time"

	"leadpipe/internal/errs"
	"leadpipe/internal/metrics"
)

// Entry — запись о запаркованном хосте.
type Entry struct {
	Host   string    `json:"host"`
	Reason string    `json:"reason"`
	Until  time.Time `json:"until"`
}

// Manager хранит запаркованные хосты и снимает паркинг по таймеру.
type Manager struct {
	mu     sync.Mutex
	hosts  map[string]Entry
	hours  int
	nowFn  func() time.Time
	onPark func(Entry)
}

// NewManager создаёт менеджер паркинга на hours часов (по умолчанию 24).
func NewManager(hours int) *Manager {
	if hours <= 0 {
		hours = 24
	}
	return &Manager{hosts: map[string]Entry{}, hours: hours, nowFn: time.Now}
}

// Default — общий менеджер паркинга.
var Default = NewManager(24)

// IsParked возвращает ErrParked, если хост в паркинге.
func (m *Manager) IsParked(host string) error {
	now := m.nowFn()
	m.mu.Lock()
	defer m.mu.Unlock()
	e, ok := m.hosts[host]
	if !ok {
		return nil
	}
	if !now.Before(e.Until) {
		delete(m.hosts, host)
		metrics.ParkedHosts.Set(float64(len(m.hosts)))
		return nil
	}
	return errs.ErrParked
}

// Park паркует хост на срок из конфигурации.
func (m *Manager) Park(host, reason string) error {
	now := m.nowFn()
	return m.ParkUntil(host, reason, now.Add(time.Duration(m.hours)*time.Hour))
}

// ParkUntil паркует хост до указанного времени.
func (m *Manager) ParkUntil(host, reason string, until time.Time) error {
	m.mu.Lock()
	e := Entry{Host: host, Reason: reason, Until: until}
	m.hosts[host] = e
	n := len(m.hosts)
	metrics.ParkedHosts.Set(float64(n))
	onPark := m.onPark
	m.mu.Unlock()
	if n >= 3 {
		slog.Warn("three hosts parked, switch Gray to Deep", "count", n, "host", host, "reason", reason)
	}
	if onPark != nil {
		onPark(e)
	}
	return nil
}

// Unpark снимает хост с паркинга вручную.
func (m *Manager) Unpark(host string) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	delete(m.hosts, host)
	metrics.ParkedHosts.Set(float64(len(m.hosts)))
	return nil
}

// List возвращает копию списка запаркованных хостов.
func (m *Manager) List() []Entry {
	now := m.nowFn()
	m.mu.Lock()
	defer m.mu.Unlock()
	out := make([]Entry, 0, len(m.hosts))
	for _, e := range m.hosts {
		if now.Before(e.Until) {
			out = append(out, e)
		}
	}
	return out
}

// SetOnPark задаёт обработчик постановки в паркинг.
func (m *Manager) SetOnPark(fn func(Entry)) {
	m.mu.Lock()
	m.onPark = fn
	m.mu.Unlock()
}

// IsParked проверяет паркинг в общем менеджере.
func IsParked(host string) error { return Default.IsParked(host) }

// Park паркует хост в общем менеджере.
func Park(host, reason string) error { return Default.Park(host, reason) }

// Unpark снимает паркинг в общем менеджере.
func Unpark(host string) error { return Default.Unpark(host) }
