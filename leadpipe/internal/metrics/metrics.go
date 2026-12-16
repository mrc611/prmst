// Package metrics регистрирует метрики Prometheus из раздела 5.4.
package metrics

import (
	"github.com/prometheus/client_golang/prometheus"
)

var (
	FetchTotal = prometheus.NewCounterVec(prometheus.CounterOpts{
		Name: "fetch_total",
		Help: "External fetch attempts by host, tier and status.",
	}, []string{"host", "tier", "status"})

	FetchDuration = prometheus.NewHistogramVec(prometheus.HistogramOpts{
		Name:    "fetch_duration_seconds",
		Help:    "External fetch duration.",
		Buckets: prometheus.DefBuckets,
	}, []string{"host", "tier"})

	PersonaRotations = prometheus.NewCounter(prometheus.CounterOpts{
		Name: "persona_rotations_total",
		Help: "Persona rotations.",
	})

	ParkedHosts = prometheus.NewGauge(prometheus.GaugeOpts{
		Name: "parked_hosts",
		Help: "Hosts currently in parking.",
	})

	RewritePhoneReplaced = prometheus.NewCounter(prometheus.CounterOpts{
		Name: "rewrite_phone_replaced_total",
		Help: "Phone numbers replaced in mirror HTML.",
	})

	MirrorCacheHit = prometheus.NewCounter(prometheus.CounterOpts{
		Name: "mirror_cache_hit_total",
		Help: "Mirror cache hits.",
	})

	SignalsTotal = prometheus.NewCounterVec(prometheus.CounterOpts{
		Name: "signals_total",
		Help: "Signals created by kind.",
	}, []string{"kind"})

	ScoreHistogram = prometheus.NewHistogram(prometheus.HistogramOpts{
		Name:    "score_histogram",
		Help:    "Lead scores.",
		Buckets: []float64{0, 10, 20, 35, 50, 70, 100},
	})

	BlockedRate = prometheus.NewGaugeVec(prometheus.GaugeOpts{
		Name: "blocked_rate",
		Help: "Blocked request rate per host.",
	}, []string{"host"})
)

func init() {
	prometheus.MustRegister(
		FetchTotal, FetchDuration, PersonaRotations, ParkedHosts,
		RewritePhoneReplaced, MirrorCacheHit, SignalsTotal,
		ScoreHistogram, BlockedRate,
	)
}
