package fetch

import (
	"context"
	"crypto/x509"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	utls "github.com/refraction-networking/utls"

	"leadpipe/internal/config"
)

func TestStealthTransportEnabled(t *testing.T) {
	cfg := config.Config{SCRAPE_ENABLED: true, STEALTH: true, HTTP_TIMEOUT: 2 * time.Second}
	c := New(cfg, slog.New(slog.NewTextHandler(io.Discard, nil)))
	tr := c.http.Transport.(*http.Transport)
	if tr.DialTLSContext == nil {
		t.Fatal("STEALTH=true must install uTLS DialTLSContext")
	}
	cfg.STEALTH = false
	c2 := New(cfg, slog.New(slog.NewTextHandler(io.Discard, nil)))
	if c2.http.Transport.(*http.Transport).DialTLSContext != nil {
		t.Fatal("STEALTH=false must not install uTLS")
	}
}

func TestStealthTLSHandshake(t *testing.T) {
	var gotUA string
	srv := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		gotUA = r.Header.Get("User-Agent")
		_, _ = w.Write([]byte("stealth ok"))
	}))
	defer srv.Close()

	pool := x509.NewCertPool()
	pool.AddCert(srv.Certificate())
	old := stealthConfig
	stealthConfig = func(serverName string) *utls.Config {
		return &utls.Config{RootCAs: pool, ServerName: serverName, MinVersion: 0x0303}
	}
	defer func() { stealthConfig = old }()

	cfg := config.Config{SCRAPE_ENABLED: true, STEALTH: true, HTTP_TIMEOUT: 3 * time.Second, CACHE_TTL: time.Minute}
	c := New(cfg, slog.New(slog.NewTextHandler(io.Discard, nil)))
	c.SetWaiter(&noopWaiter{})
	c.sleep = func(time.Duration) {}
	body, _, err := c.Get(context.Background(), srv.URL+"/t", Gray)
	if err != nil {
		t.Fatalf("stealth get: %v", err)
	}
	if string(body) != "stealth ok" {
		t.Fatalf("body=%q", body)
	}
	if strings.Contains(gotUA, "Go-http") || !strings.Contains(gotUA, "Chrome/") {
		t.Fatalf("UA not Chrome persona: %q", gotUA)
	}
}
