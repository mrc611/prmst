// Package pace реализует темп, окно и бюджеты запросов (раздел 4.4).
package pace

import (
	"fmt"
	"math/rand"
	"sync"
	"time"

	"leadpipe/internal/errs"
)

// Tier — режим темпа.
type Tier string

const (
	Polite Tier = "polite"
	Gray   Tier = "gray"
	Deep   Tier = "deep"
)

// Константы из 4.4. Менять только здесь.
const (
	DelayPoliteMin = 8 * time.Second
	DelayPoliteMax = 25 * time.Second
	DelayGrayMin   = 1500 * time.Millisecond
	DelayGrayMax   = 4 * time.Second
	DelayDeepMin   = 5 * time.Second
	DelayDeepMax   = 10 * time.Second
	JitterPct      = 40

	WarmupRequests  = 3
	MaxURLsSession  = 40
	SessionPauseMin = 10 * time.Minute
	SessionPauseMax = 25 * time.Minute

	DailyBudgetPerHost = 600
	BurstMaxPerMinute  = 20
	HostConcurrency    = 1 // 2 для Gray
)

// Окно в МСК (UTC+3, без перехода на летнее время).
var msk = time.FixedZone("MSK", 3*3600)

// Точки подмены для тестов.
var (
	nowFn   = time.Now
	sleepFn = time.Sleep
)

type hostState struct {
	day        int
	dayCount   int
	burst      []time.Time
	sessionCnt int
	last       time.Time
}

// Limiter хранит состояние лимитов по хостам.
type Limiter struct {
	mu     sync.Mutex
	hosts  map[string]*hostState
	sem    map[string]chan struct{}
}

// NewLimiter создаёт лимитер.
func NewLimiter() *Limiter {
	return &Limiter{hosts: map[string]*hostState{}, sem: map[string]chan struct{}{}}
}

// Wait проверяет окно и бюджеты, выдерживает задержку для хоста.
// Второй аргумент — необязательный Tier (по умолчанию Gray).
func (l *Limiter) Wait(host string, tiers ...Tier) error {
	tier := Gray
	if len(tiers) > 0 && tiers[0] != "" {
		tier = tiers[0]
	}
	now := nowFn().In(msk)
	if !InWindow(now) {
		return errs.ErrOutsideWindow
	}
	key := host
	l.mu.Lock()
	sem, ok := l.sem[key]
	if !ok {
		sem = make(chan struct{}, HostConcurrency)
		l.sem[key] = sem
	}
	st, ok := l.hosts[key]
	if !ok {
		st = &hostState{}
		l.hosts[key] = st
	}
	l.mu.Unlock()

	sem <- struct{}{}
	defer func() { <-sem }()

	l.mu.Lock()
	day := now.Year()*1000 + now.YearDay()
	if st.day != day {
		st.day = day
		st.dayCount = 0
		st.burst = nil
	}
	// Чистим минутное окно.
	cut := now.Add(-time.Minute)
	keep := st.burst[:0]
	for _, t := range st.burst {
		if t.After(cut) {
			keep = append(keep, t)
		}
	}
	st.burst = keep
	if st.dayCount >= DailyBudgetPerHost {
		l.mu.Unlock()
		return fmt.Errorf("pace: daily budget for %s: %w", host, errs.ErrBlocked)
	}
	if len(st.burst) >= BurstMaxPerMinute {
		l.mu.Unlock()
		return fmt.Errorf("pace: burst limit for %s: %w", host, errs.ErrBlocked)
	}
	st.dayCount++
	st.burst = append(st.burst, now)
	st.sessionCnt++
	d := delayFor(tier)
	if st.sessionCnt%MaxURLsSession == 0 {
		d += randomBetween(SessionPauseMin, SessionPauseMax)
	}
	st.last = now
	l.mu.Unlock()

	sleepFn(d)
	return nil
}

// WaitHost — пакетная обёртка: Wait(host) с лимитером по умолчанию.
func Wait(host string, tiers ...Tier) error { return Default.Wait(host, tiers...) }

// Default — общий лимитер процесса.
var Default = NewLimiter()

// InWindow проверяет расписание: Пн–Пт 09–19, Сб 11–16, Вс стоп (МСК).
func InWindow(t time.Time) bool {
	t = t.In(msk)
	switch t.Weekday() {
	case time.Sunday:
		return false
	case time.Saturday:
		return t.Hour() >= 11 && t.Hour() < 16
	default:
		return t.Hour() >= 9 && t.Hour() < 19
	}
}

func delayFor(tier Tier) time.Duration {
	var lo, hi time.Duration
	switch tier {
	case Polite:
		lo, hi = DelayPoliteMin, DelayPoliteMax
	case Deep:
		lo, hi = DelayDeepMin, DelayDeepMax
	default:
		lo, hi = DelayGrayMin, DelayGrayMax
	}
	base := lo + time.Duration(rand.Int63n(int64(hi-lo)+1))
	// Jitter ±JitterPct.
	mult := 1 + (rand.Float64()*2-1)*float64(JitterPct)/100
	d := time.Duration(float64(base) * mult)
	if d < lo {
		d = lo
	}
	if d > hi {
		d = hi
	}
	return d
}

func randomBetween(lo, hi time.Duration) time.Duration {
	return lo + time.Duration(rand.Int63n(int64(hi-lo)+1))
}
