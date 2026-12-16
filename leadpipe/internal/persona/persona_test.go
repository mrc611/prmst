package persona

import (
	"strings"
	"testing"
)

func TestSixProfilesValid(t *testing.T) {
	ps := Profiles()
	if len(ps) != 6 {
		t.Fatalf("want 6 profiles, got %d", len(ps))
	}
	seen := map[string]bool{}
	for _, p := range ps {
		if err := Validate(p); err != nil {
			t.Error(err)
		}
		if seen[p.ID] {
			t.Errorf("duplicate id %s", p.ID)
		}
		seen[p.ID] = true
		if p.AL != AL || p.TZ == "" || p.Viewport[0] == 0 {
			t.Errorf("%s: incomplete profile", p.ID)
		}
		if strings.Contains(p.UA, "Go-http-client") {
			t.Errorf("%s: bot UA", p.ID)
		}
	}
}

func TestPickStickyAndProxy(t *testing.T) {
	m := NewManager([]string{"http://p1:1", "http://p2:2", "http://p3:3"})
	a := m.Pick("kami-stanki.ru")
	b := m.Pick("kami-stanki.ru")
	if a.ID != b.ID {
		t.Fatalf("not sticky: %s != %s", a.ID, b.ID)
	}
	if m.Proxy("kami-stanki.ru") == "" || m.Proxy("kami-stanki.ru") != m.Proxy("kami-stanki.ru") {
		t.Fatal("proxy not sticky")
	}
}

func TestRotateAfterThreeBlocks(t *testing.T) {
	m := NewManager([]string{"http://p1:1", "http://p2:2"})
	host := "example.com"
	first := m.Pick(host)
	firstProxy := m.Proxy(host)
	if got := m.Rotate(host); got.ID != first.ID {
		t.Fatalf("rotated too early: %s", got.ID)
	}
	if got := m.Rotate(host); got.ID != first.ID {
		t.Fatalf("rotated too early: %s", got.ID)
	}
	got := m.Rotate(host)
	if got.ID == first.ID {
		t.Fatal("did not rotate after 3 blocks")
	}
	if m.Proxy(host) == firstProxy {
		t.Fatal("proxy did not rotate")
	}
	m.MarkSuccess(host)
	cur := m.Pick(host)
	for i := 0; i < 2; i++ {
		if p := m.Rotate(host); p.ID != cur.ID {
			t.Fatal("success did not reset block counter")
		}
	}
}
