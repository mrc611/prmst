package main

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestMigrationsPresent(t *testing.T) {
	files := map[string][]string{
		"001_core.up.sql":   {"org", "signal", "contact", "url_hash", "request_log"},
		"002_mirror.up.sql": {"host_state", "mirror_source", "mirror_snapshot"},
	}
	for name, tables := range files {
		b, err := os.ReadFile(filepath.Join("..", "..", "migrations", name))
		if err != nil {
			t.Fatal(err)
		}
		s := string(b)
		for _, tbl := range tables {
			if !strings.Contains(s, "create table if not exists "+tbl) {
				t.Errorf("%s: no table %s", name, tbl)
			}
		}
	}
	b, _ := os.ReadFile(filepath.Join("..", "..", "migrations", "002_mirror.up.sql"))
	for _, col := range []string{"host ", "state ", "until ", "persona_id", "proxy ", "updated_at"} {
		if !strings.Contains(string(b), col) {
			t.Errorf("host_state misses %q", col)
		}
	}
}
