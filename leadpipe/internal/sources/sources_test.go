package sources

import (
	"context"
	"net/url"
	"os"
	"path/filepath"
	"testing"

	"leadpipe/internal/store"
)

func openFixture(t *testing.T, parts ...string) *os.File {
	t.Helper()
	p := filepath.Join(append([]string{"..", "..", "testdata"}, parts...)...)
	f, err := os.Open(p)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { f.Close() })
	return f
}

func TestTenderFiveItemsAndDedup(t *testing.T) {
	items, err := ParseTender(openFixture(t, "tender", "feed.xml"))
	if err != nil {
		t.Fatal(err)
	}
	if len(items) != 5 {
		t.Fatalf("want 5 items, got %d", len(items))
	}
	ctx := context.Background()
	st := store.NewMemory()
	r1, err := Import(ctx, st, items)
	if err != nil {
		t.Fatal(err)
	}
	if r1.Signals != 4 {
		t.Fatalf("dedup within batch: signals=%d", r1.Signals)
	}
	r2, err := Import(ctx, st, items)
	if err != nil {
		t.Fatal(err)
	}
	orgID, _ := st.UpsertOrg(ctx, store.Org{Name: "ООО Ромашка", Domain: "romashka.ru"})
	sigs, _ := st.SignalsByOrg(ctx, orgID)
	if len(sigs) != 1 {
		t.Fatalf("repeat import duplicated signal: %d (r2 signals=%d)", len(sigs), r2.Signals)
	}
}

func TestSitemapDedup(t *testing.T) {
	base, _ := url.Parse("https://kami-stanki.ru/")
	items, err := ParseSitemap(openFixture(t, "sitemap", "sitemap.xml"), base)
	if err != nil {
		t.Fatal(err)
	}
	if len(items) != 3 {
		t.Fatalf("want 3 unique urls, got %d", len(items))
	}
	for _, it := range items {
		if it.Domain != "kami-stanki.ru" || it.Kind != "sitemap" {
			t.Fatalf("bad item: %+v", it)
		}
	}
	ctx := context.Background()
	st := store.NewMemory()
	if _, err := Import(ctx, st, items); err != nil {
		t.Fatal(err)
	}
	if _, err := Import(ctx, st, items); err != nil {
		t.Fatal(err)
	}
	orgID, _ := st.UpsertOrg(ctx, store.Org{Domain: "kami-stanki.ru"})
	sigs, _ := st.SignalsByOrg(ctx, orgID)
	if len(sigs) != 3 {
		t.Fatalf("sitemap dedup: %d", len(sigs))
	}
}

func TestPricewatchDiff(t *testing.T) {
	items, err := DiffPricewatch(openFixture(t, "pricewatch", "page1.html"), openFixture(t, "pricewatch", "page2.html"))
	if err != nil {
		t.Fatal(err)
	}
	if len(items) != 1 {
		t.Fatalf("want 1 price change, got %d", len(items))
	}
	if items[0].Data["sku"] != "BODOR-I7" || items[0].Data["name"] != "Bodor i7" {
		t.Fatalf("bad diff: %+v", items[0])
	}
	// Тот же файл — нет изменений.
	if again, err := DiffPricewatch(openFixture(t, "pricewatch", "page2.html"), openFixture(t, "pricewatch", "page2.html")); err != nil || len(again) != 0 {
		t.Fatalf("same pages diff: %v %+v", err, again)
	}
}

func TestEgrulThreeOfTenAndDedup(t *testing.T) {
	items, err := ParseEgrul(openFixture(t, "egrul", "sample.csv"))
	if err != nil {
		t.Fatal(err)
	}
	if len(items) != 3 {
		t.Fatalf("want 3 rows after filter, got %d: %+v", len(items), items)
	}
	ctx := context.Background()
	st := store.NewMemory()
	r1, err := Import(ctx, st, items)
	if err != nil {
		t.Fatal(err)
	}
	if r1.Signals != 3 || r1.Contacts != 3 {
		t.Fatalf("import: %+v", r1)
	}
	if _, err := Import(ctx, st, items); err != nil {
		t.Fatal(err)
	}
	// Контакты дедуплицируются: тот же email/телефон/домен.
	for _, it := range items {
		orgID, _ := st.UpsertOrg(ctx, store.Org{Name: it.Org, Domain: it.Domain})
		sigs, _ := st.SignalsByOrg(ctx, orgID)
		if len(sigs) != 1 {
			t.Fatalf("org %s signals=%d", it.Domain, len(sigs))
		}
	}
}
