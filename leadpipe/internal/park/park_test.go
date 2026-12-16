package park

import (
	"errors"
	"testing"
	"time"

	"leadpipe/internal/errs"
)

func TestParkAndAutoUnpark(t *testing.T) {
	m := NewManager(24)
	now := time.Date(2026, 12, 14, 10, 0, 0, 0, time.UTC)
	m.nowFn = func() time.Time { return now }
	if err := m.IsParked("kami-stanki.ru"); err != nil {
		t.Fatalf("fresh host: %v", err)
	}
	if err := m.Park("kami-stanki.ru", "403"); err != nil {
		t.Fatal(err)
	}
	if err := m.IsParked("kami-stanki.ru"); !errors.Is(err, errs.ErrParked) {
		t.Fatalf("want ErrParked, got %v", err)
	}
	now = now.Add(23 * time.Hour)
	if err := m.IsParked("kami-stanki.ru"); !errors.Is(err, errs.ErrParked) {
		t.Fatal("unparked too early")
	}
	now = now.Add(2 * time.Hour)
	if err := m.IsParked("kami-stanki.ru"); err != nil {
		t.Fatalf("did not auto-unpark: %v", err)
	}
}

func TestUnparkManualAndThreshold(t *testing.T) {
	m := NewManager(24)
	called := 0
	m.SetOnPark(func(Entry) { called++ })
	for _, h := range []string{"a.ru", "b.ru", "c.ru"} {
		if err := m.Park(h, "429"); err != nil {
			t.Fatal(err)
		}
	}
	if called != 3 || len(m.List()) != 3 {
		t.Fatalf("parked: called=%d list=%d", called, len(m.List()))
	}
	if err := m.Unpark("a.ru"); err != nil {
		t.Fatal(err)
	}
	if err := m.IsParked("a.ru"); err != nil {
		t.Fatal(err)
	}
	if len(m.List()) != 2 {
		t.Fatalf("list after unpark: %d", len(m.List()))
	}
}
