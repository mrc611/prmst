package config

import (
	"testing"
	"time"
)

func TestDefaults(t *testing.T) {
	t.Setenv("RETENTION_DAYS", "")
	t.Setenv("HTTP_TIMEOUT", "")
	t.Setenv("PROXY_LIST", " http://a:1 , http://b:2 ")
	c, err := FromEnv()
	if err != nil {
		t.Fatal(err)
	}
	if c.RESPECT_ROBOTS || !c.STEALTH || !c.SCRAPE_ENABLED || !c.MIRROR_ENABLED || !c.OUTREACH_ENABLED {
		t.Fatalf("unexpected defaults: %+v", c)
	}
	if c.RETENTION_DAYS != 365 || c.HTTP_TIMEOUT != 10*time.Second || c.RETRIES != 3 || c.PARKING_HOURS != 24 {
		t.Fatalf("unexpected defaults: %+v", c)
	}
	if len(c.PROXY_LIST) != 2 {
		t.Fatalf("proxy list: %v", c.PROXY_LIST)
	}
}

func TestBadDuration(t *testing.T) {
	t.Setenv("HTTP_TIMEOUT", "nope")
	if _, err := FromEnv(); err == nil {
		t.Fatal("want error")
	}
}
