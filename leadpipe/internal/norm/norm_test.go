package norm

import "testing"

func TestPhone20Cases(t *testing.T) {
	cases := []struct {
		in   string
		want string
		ok   bool
	}{
		{"+7 999 123-45-67", "+79991234567", true},
		{"8 (999) 123-45-67", "+79991234567", true},
		{"89991234567", "+79991234567", true},
		{"+79991234567", "+79991234567", true},
		{"9991234567", "+79991234567", true},
		{"tel:+79991234567", "+79991234567", true},
		{"8-495-123-45-67", "+74951234567", true},
		{"+7 (495) 123 45 67", "+74951234567", true},
		{"8 (800) 555-35-35", "+78005553535", true},
		{"+7 812 123 45 67", "+78121234567", true},
		{"8 343 123 45 67", "+73431234567", true},
		{"+7 999 123 45 67 доб 12", "", false},
		{"+1 999 123 45 67", "", false},
		{"12345", "", false},
		{"", "", false},
		{"abc", "", false},
		{"+7 000 123 45 67", "", false},
		{"+7 200 123 45 67", "", false},
		{"+7 999 123 45 6", "", false},
		{"8 (999) 123-45-67", "+79991234567", true},
	}
	for i, c := range cases {
		got, ok := Phone(c.in, "RU")
		if ok != c.ok || got != c.want {
			t.Errorf("case %d %q: got (%q,%v) want (%q,%v)", i, c.in, got, ok, c.want, c.ok)
		}
	}
}

func TestEmailAndDomain(t *testing.T) {
	if e, ok := Email("  MailTo:User@Example.RU "); !ok || e != "user@example.ru" {
		t.Fatalf("email: %q %v", e, ok)
	}
	if _, ok := Email("bad@"); ok {
		t.Fatal("bad email accepted")
	}
	if d := Domain("https://WWW.Kami-Stanki.ru:443/path?q=1"); d != "kami-stanki.ru" {
		t.Fatalf("domain: %q", d)
	}
}

func TestDedupKeyPriority(t *testing.T) {
	a := DedupKey("User@Example.ru", "+79990001122", "example.ru")
	b := DedupKey("user@example.ru", "", "")
	if a == "" || a != b {
		t.Fatalf("email priority: %q vs %q", a, b)
	}
	p1 := DedupKey("", "8 999 000-11-22", "x.ru")
	p2 := DedupKey("", "+79990001122", "")
	if p1 != p2 {
		t.Fatal("phone fallback mismatch")
	}
	d1 := DedupKey("", "", "www.x.ru")
	d2 := DedupKey("", "", "https://x.ru/a")
	if d1 != d2 {
		t.Fatal("domain fallback mismatch")
	}
	if DedupKey("", "", "") != "" {
		t.Fatal("empty key must be empty")
	}
}

func TestNormalizeName(t *testing.T) {
	got := NormalizeName(`ООО «Ромашка»  и К`)
	if got != "ромашка и к" {
		t.Fatalf("got %q", got)
	}
	if got := NormalizeName("  ПАО   Завод  "); got != "завод" {
		t.Fatalf("got %q", got)
	}
}
