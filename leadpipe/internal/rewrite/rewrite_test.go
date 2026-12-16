package rewrite

import (
	"bytes"
	"flag"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"leadpipe/internal/metrics"
)

var update = flag.Bool("update", false, "update expected.html fixture")

func TestMirrorFixture(t *testing.T) {
	dir := filepath.Join("..", "..", "testdata", "mirror")
	in, err := os.Open(filepath.Join(dir, "in.html"))
	if err != nil {
		t.Fatal(err)
	}
	defer in.Close()
	base, _ := url.Parse("https://kami-stanki.ru/catalog/laser")
	cfg := Cfg{
		TrackNumber: "+74950000000",
		PXScriptURL: "https://edge.prime-stanki.ru/px.js",
		EdgeBase:    "https://edge.prime-stanki.ru",
		SourceHost:  "kami-stanki.ru",
		SourceURL:   "https://kami-stanki.ru/catalog/laser",
		Now:         time.Date(2026, 12, 16, 12, 0, 0, 0, time.UTC),
	}
	var out bytes.Buffer
	if err := Document(&out, in, base, cfg); err != nil {
		t.Fatal(err)
	}
	got := out.String()
	expPath := filepath.Join(dir, "expected.html")
	if *update {
		if err := os.WriteFile(expPath, []byte(got), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	wantBytes, err := os.ReadFile(expPath)
	if err != nil {
		t.Fatalf("read expected: %v", err)
	}
	if got != string(wantBytes) {
		t.Fatalf("output differs from expected.html\ngot:\n%s", got)
	}
	if c := strings.Count(got, cfg.TrackNumber); c != 4 {
		t.Fatalf("track number count=%d", c)
	}
	for _, old := range []string{"999) 123", "999 555-66", "812) 111", "79991234567"} {
		if strings.Contains(got, old) {
			t.Errorf("old phone still present: %s", old)
		}
	}
	for _, bad := range []string{"mc.yandex", "google-analytics", "top-files"} {
		if strings.Contains(got, bad) {
			t.Errorf("counter still present: %s", bad)
		}
	}
	if !strings.Contains(got, "edge.prime-stanki.ru/asset?u=") || !strings.Contains(got, "edge.prime-stanki.ru/link?u=") {
		t.Error("assets/links not proxied via edge")
	}
	if !strings.Contains(got, "lp-footer") || !strings.Contains(got, "Источник:") || !strings.Contains(got, "kami-stanki.ru") {
		t.Error("footer missing")
	}
	if !strings.Contains(got, "px.js") {
		t.Error("pixel script missing")
	}
	if strings.Contains(got, `src="/img/machine.jpg"`) || strings.Contains(got, `href="/css/site.css"`) {
		t.Error("relative assets not rewritten")
	}
	_ = metrics.RewritePhoneReplaced
}
