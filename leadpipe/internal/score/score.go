// Package score считает ценность лида по сигналам (T13).
package score

import (
	"math"
	"time"

	"leadpipe/internal/metrics"
	"leadpipe/internal/store"
)

// Веса сигналов (ТЗ v1 T12).
var weights = map[string]float64{
	"tender":      30,
	"egrul":       20,
	"pricewatch":  25,
	"sitemap":     10,
	"mirror_view": 5,
}

const (
	freshDays   = 7
	monthDays   = 30
	quarterDays = 90
	decayWeek   = 1.0
	decayMonth  = 0.7
	decayQuart  = 0.4
	decayOld    = 0.2
	maxScore    = 100
)

// Score возвращает 0..100. Свежие и разные сигналы дают больше.
func Score(sigs []store.Signal, now time.Time) int {
	if len(sigs) == 0 {
		return 0
	}
	if now.IsZero() {
		now = time.Now()
	}
	total := 0.0
	seenKind := map[string]int{}
	for _, s := range sigs {
		w, ok := weights[s.Kind]
		if !ok {
			w = 5
		}
		// Повторные сигналы того же типа дают убывающую добавку.
		seenKind[s.Kind]++
		if n := seenKind[s.Kind]; n > 1 {
			w /= float64(n)
		}
		age := now.Sub(s.CreatedAt)
		if age < 0 {
			age = 0
		}
		days := age.Hours() / 24
		switch {
		case days <= freshDays:
			w *= decayWeek
		case days <= monthDays:
			w *= decayMonth
		case days <= quarterDays:
			w *= decayQuart
		default:
			w *= decayOld
		}
		total += w
	}
	score := int(math.Round(total))
	if score > maxScore {
		score = maxScore
	}
	if score < 0 {
		score = 0
	}
	metrics.ScoreHistogram.Observe(float64(score))
	return score
}
