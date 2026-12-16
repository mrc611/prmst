// Package config загружает переменные окружения leadpipe v2 (раздел 5.2).
package config

import (
	"fmt"
	"os"
	"strconv"
	"strings"
	"time"
)

// Config хранит все параметры запуска. Секреты берутся только из env.
type Config struct {
	ENV                string
	LOG_LEVEL          string
	DATABASE_URL       string
	REDIS_URL          string
	MIRROR_BASE        string
	EDGE_URL           string
	TRACK_NUMBER       string
	PX_SCRIPT_URL      string
	HMAC_SECRET        string
	RESPECT_ROBOTS     bool
	STEALTH            bool
	SCRAPE_ENABLED     bool
	MIRROR_ENABLED     bool
	OUTREACH_ENABLED   bool
	RETENTION_DAYS     int
	HTTP_TIMEOUT       time.Duration
	RETRIES            int
	BACKOFF_BASE       time.Duration
	RPS_POLITE         float64
	RPS_GRAY           float64
	RPS_DEEP           float64
	CACHE_TTL          time.Duration
	PROXY_LIST         []string
	PARKING_HOURS      int
	WEBHOOK_URL        string
	WEBHOOK_MIN        int
	TELEGRAM_ALERT_TOKEN string
	TELEGRAM_ALERT_CHAT  string
	MINIO_ENDPOINT       string
	MINIO_ACCESS_KEY     string
	MINIO_SECRET_KEY     string
	MINIO_BUCKET         string
	MINIO_USE_SSL        bool
}

// FromEnv читает переменные окружения и применяет значения из 5.2 по умолчанию.
func FromEnv() (Config, error) {
	c := Config{
		ENV:                  os.Getenv("ENV"),
		LOG_LEVEL:            envOr("LOG_LEVEL", "info"),
		DATABASE_URL:         os.Getenv("DATABASE_URL"),
		REDIS_URL:            os.Getenv("REDIS_URL"),
		MIRROR_BASE:          os.Getenv("MIRROR_BASE"),
		EDGE_URL:             os.Getenv("EDGE_URL"),
		TRACK_NUMBER:         os.Getenv("TRACK_NUMBER"),
		PX_SCRIPT_URL:        os.Getenv("PX_SCRIPT_URL"),
		HMAC_SECRET:          os.Getenv("HMAC_SECRET"),
		RESPECT_ROBOTS:       envBool("RESPECT_ROBOTS", false),
		STEALTH:              envBool("STEALTH", true),
		SCRAPE_ENABLED:       envBool("SCRAPE_ENABLED", true),
		MIRROR_ENABLED:       envBool("MIRROR_ENABLED", true),
		OUTREACH_ENABLED:     envBool("OUTREACH_ENABLED", true),
		WEBHOOK_URL:          os.Getenv("WEBHOOK_URL"),
		TELEGRAM_ALERT_TOKEN: os.Getenv("TELEGRAM_ALERT_TOKEN"),
		TELEGRAM_ALERT_CHAT:  os.Getenv("TELEGRAM_ALERT_CHAT"),
		MINIO_ENDPOINT:       envOr("MINIO_ENDPOINT", "localhost:9000"),
		MINIO_ACCESS_KEY:     os.Getenv("MINIO_ACCESS_KEY"),
		MINIO_SECRET_KEY:     os.Getenv("MINIO_SECRET_KEY"),
		MINIO_BUCKET:         envOr("MINIO_BUCKET", "leadpipe"),
		MINIO_USE_SSL:        envBool("MINIO_USE_SSL", false),
	}
	var err error
	if c.RETENTION_DAYS, err = envInt("RETENTION_DAYS", 365); err != nil {
		return c, err
	}
	if c.HTTP_TIMEOUT, err = envDuration("HTTP_TIMEOUT", 10*time.Second); err != nil {
		return c, err
	}
	if c.RETRIES, err = envInt("RETRIES", 3); err != nil {
		return c, err
	}
	if c.BACKOFF_BASE, err = envDuration("BACKOFF_BASE", time.Second); err != nil {
		return c, err
	}
	if c.RPS_POLITE, err = envFloat("RPS_POLITE", 1); err != nil {
		return c, err
	}
	if c.RPS_GRAY, err = envFloat("RPS_GRAY", 2); err != nil {
		return c, err
	}
	if c.RPS_DEEP, err = envFloat("RPS_DEEP", 0.2); err != nil {
		return c, err
	}
	if c.CACHE_TTL, err = envDuration("CACHE_TTL", 900*time.Second); err != nil {
		return c, err
	}
	if c.PARKING_HOURS, err = envInt("PARKING_HOURS", 24); err != nil {
		return c, err
	}
	if c.WEBHOOK_MIN, err = envInt("WEBHOOK_MIN", 35); err != nil {
		return c, err
	}
	for _, p := range strings.Split(os.Getenv("PROXY_LIST"), ",") {
		p = strings.TrimSpace(p)
		if p != "" {
			c.PROXY_LIST = append(c.PROXY_LIST, p)
		}
	}
	return c, nil
}

func envOr(k, def string) string {
	if v := os.Getenv(k); v != "" {
		return v
	}
	return def
}

func envBool(k string, def bool) bool {
	v := strings.TrimSpace(os.Getenv(k))
	if v == "" {
		return def
	}
	b, err := strconv.ParseBool(v)
	if err != nil {
		return def
	}
	return b
}

func envInt(k string, def int) (int, error) {
	v := strings.TrimSpace(os.Getenv(k))
	if v == "" {
		return def, nil
	}
	n, err := strconv.Atoi(v)
	if err != nil {
		return 0, fmt.Errorf("config: %s: %w", k, err)
	}
	return n, nil
}

func envFloat(k string, def float64) (float64, error) {
	v := strings.TrimSpace(os.Getenv(k))
	if v == "" {
		return def, nil
	}
	f, err := strconv.ParseFloat(v, 64)
	if err != nil {
		return 0, fmt.Errorf("config: %s: %w", k, err)
	}
	return f, nil
}

func envDuration(k string, def time.Duration) (time.Duration, error) {
	v := strings.TrimSpace(os.Getenv(k))
	if v == "" {
		return def, nil
	}
	d, err := time.ParseDuration(v)
	if err != nil {
		return 0, fmt.Errorf("config: %s: %w", k, err)
	}
	return d, nil
}
