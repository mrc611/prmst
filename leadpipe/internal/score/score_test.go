package score

import (
	"testing"
	"time"

	"leadpipe/internal/store"
)

func TestScore(t *testing.T) {
	now := time.Date(2026, 12, 16, 12, 0, 0, 0, time.UTC)
	if got := Score(nil, now); got != 0 {
		t.Fatalf("empty: %d", got)
	}
	sigs := []store.Signal{
		{Kind: "tender", CreatedAt: now.Add(-1 * 24 * time.Hour)},
		{Kind: "egrul", CreatedAt: now.Add(-10 * 24 * time.Hour)},
		{Kind: "sitemap", CreatedAt: now.Add(-200 * 24 * time.Hour)},
	}
	sc := Score(sigs, now)
	if sc < 30 || sc > 100 {
		t.Fatalf("score out of expected range: %d", sc)
	}
	// Свежий сигнал дороже старого.
	fresh := Score([]store.Signal{{Kind: "tender", CreatedAt: now}}, now)
	old := Score([]store.Signal{{Kind: "tender", CreatedAt: now.Add(-200 * 24 * time.Hour)}}, now)
	if fresh <= old {
		t.Fatalf("fresh=%d old=%d", fresh, old)
	}
	// Верхняя граница.
	var many []store.Signal
	for i := 0; i < 50; i++ {
		many = append(many, store.Signal{Kind: "tender", CreatedAt: now})
	}
	if got := Score(many, now); got != 100 {
		t.Fatalf("cap: %d", got)
	}
}
