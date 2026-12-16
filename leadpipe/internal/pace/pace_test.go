package pace

import (
	"errors"
	"testing"
	"time"

	"leadpipe/internal/errs"
)

func withClock(t *testing.T, ts time.Time) {
	t.Helper()
	oldNow, oldSleep := nowFn, sleepFn
	nowFn = func() time.Time { return ts }
	sleepFn = func(time.Duration) {}
	t.Cleanup(func() { nowFn, sleepFn = oldNow, oldSleep })
}

func TestWindow(t *testing.T) {
	cases := []struct {
		ts   time.Time
		want bool
	}{
		{time.Date(2026, 12, 14, 9, 0, 0, 0, msk), true},   // Пн 09:00
		{time.Date(2026, 12, 14, 18, 59, 0, 0, msk), true}, // Пн 18:59
		{time.Date(2026, 12, 14, 19, 0, 0, 0, msk), false}, // Пн 19:00
		{time.Date(2026, 12, 14, 8, 59, 0, 0, msk), false},
		{time.Date(2026, 12, 19, 11, 0, 0, 0, msk), true},  // Сб
		{time.Date(2026, 12, 19, 16, 0, 0, 0, msk), false}, // Сб 16:00
		{time.Date(2026, 12, 20, 12, 0, 0, 0, msk), false}, // Вс
	}
	for _, c := range cases {
		if got := InWindow(c.ts); got != c.want {
			t.Errorf("%s: got %v want %v", c.ts, got, c.want)
		}
	}
}

func TestWaitOutsideWindow(t *testing.T) {
	withClock(t, time.Date(2026, 12, 20, 12, 0, 0, 0, msk)) // Вс
	err := NewLimiter().Wait("example.com")
	if !errors.Is(err, errs.ErrOutsideWindow) {
		t.Fatalf("want ErrOutsideWindow, got %v", err)
	}
}

func TestWaitDelayAndBudget(t *testing.T) {
	withClock(t, time.Date(2026, 12, 14, 10, 0, 0, 0, msk)) // Пн
	l := NewLimiter()
	var delays []time.Duration
	sleepFn = func(d time.Duration) { delays = append(delays, d) }
	for i := 0; i < 30; i++ {
		nowFn = func() time.Time { return time.Date(2026, 12, 14, 10, i, 0, 0, msk) }
		if err := l.Wait("example.com", Gray); err != nil {
			t.Fatalf("wait %d: %v", i, err)
		}
	}
	if len(delays) != 30 {
		t.Fatalf("delays: %d", len(delays))
	}
	for _, d := range delays {
		if d < DelayGrayMin || d > DelayGrayMax {
			t.Fatalf("delay out of range: %v", d)
		}
	}
	// Лимит всплеска 20/мин достигается при том же времени.
	l2 := NewLimiter()
	fixed := time.Date(2026, 12, 14, 11, 0, 0, 0, msk)
	nowFn = func() time.Time { return fixed }
	for i := 0; i < BurstMaxPerMinute; i++ {
		if err := l2.Wait("b.example", Gray); err != nil {
			t.Fatalf("burst %d: %v", i, err)
		}
	}
	if err := l2.Wait("b.example", Gray); err == nil {
		t.Fatal("want burst limit error")
	}
	// Дневной бюджет.
	l3 := NewLimiter()
	day := time.Date(2026, 12, 14, 10, 0, 0, 0, msk)
	for i := 0; i < DailyBudgetPerHost; i++ {
		t2 := day.Add(time.Duration(i/BurstMaxPerMinute) * time.Minute)
		nowFn = func() time.Time { return t2 }
		if err := l3.Wait("c.example", Gray); err != nil {
			t.Fatalf("budget wait %d: %v", i, err)
		}
	}
	nowFn = func() time.Time { return day.Add(15 * time.Hour) }
	if err := l3.Wait("c.example", Gray); err == nil {
		t.Fatal("want daily budget error")
	}
}

func TestDelayBoundsAllTiers(t *testing.T) {
	for i := 0; i < 200; i++ {
		if d := delayFor(Polite); d < DelayPoliteMin || d > DelayPoliteMax {
			t.Fatalf("polite %v", d)
		}
		if d := delayFor(Gray); d < DelayGrayMin || d > DelayGrayMax {
			t.Fatalf("gray %v", d)
		}
		if d := delayFor(Deep); d < DelayDeepMin || d > DelayDeepMax {
			t.Fatalf("deep %v", d)
		}
	}
}
