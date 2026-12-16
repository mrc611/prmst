// Команда smoke импортирует фикстуры и проверяет ≥3 сигнала и ≥1 контакт.
package main

import (
	"context"
	"fmt"
	"net/url"
	"os"
	"path/filepath"
	"time"

	"leadpipe/internal/score"
	"leadpipe/internal/sources"
	"leadpipe/internal/store"
)

func main() {
	if err := run(); err != nil {
		fmt.Fprintln(os.Stderr, "smoke:", err)
		os.Exit(1)
	}
}

func run() error {
	ctx := context.Background()
	st := store.NewMemory()
	base := fixtureDir()

	open := func(parts ...string) (*os.File, error) {
		return os.Open(filepath.Join(append([]string{base}, parts...)...))
	}

	// Tender: 5 items, дедуп → 4 сигнала и контакты.
	f, err := open("tender", "feed.xml")
	if err != nil {
		return err
	}
	items, err := sources.ParseTender(f)
	f.Close()
	if err != nil {
		return err
	}
	r1, err := sources.Import(ctx, st, items)
	if err != nil {
		return err
	}

	// Egrul: 10 строк, фильтр → 3.
	f, err = open("egrul", "sample.csv")
	if err != nil {
		return err
	}
	items, err = sources.ParseEgrul(f)
	f.Close()
	if err != nil {
		return err
	}
	r2, err := sources.Import(ctx, st, items)
	if err != nil {
		return err
	}

	// Pricewatch: разница цен → 1 сигнал.
	f1, err := open("pricewatch", "page1.html")
	if err != nil {
		return err
	}
	f2, err := open("pricewatch", "page2.html")
	if err != nil {
		return err
	}
	items, err = sources.DiffPricewatch(f1, f2)
	f1.Close()
	f2.Close()
	if err != nil {
		return err
	}
	r3, err := sources.Import(ctx, st, items)
	if err != nil {
		return err
	}

	// Sitemap: 4 URL, дубль → 3.
	f, err = open("sitemap", "sitemap.xml")
	if err != nil {
		return err
	}
	u, _ := url.Parse("https://kami-stanki.ru/")
	items, err = sources.ParseSitemap(f, u)
	f.Close()
	if err != nil {
		return err
	}
	r4, err := sources.Import(ctx, st, items)
	if err != nil {
		return err
	}

	signals := r1.Signals + r2.Signals + r3.Signals + r4.Signals
	contacts := r1.Contacts + r2.Contacts + r3.Contacts + r4.Contacts
	fmt.Printf("smoke: signals=%d contacts=%d orgs=%d score=%d at=%s\n",
		signals, contacts, r1.Orgs+r2.Orgs+r3.Orgs+r4.Orgs,
		score.Score([]store.Signal{{Kind: "tender", CreatedAt: time.Now()}}, time.Now()),
		time.Now().Format(time.RFC3339))
	if signals < 3 {
		return fmt.Errorf("want >=3 signals, got %d", signals)
	}
	if contacts < 1 {
		return fmt.Errorf("want >=1 contact, got %d", contacts)
	}
	return nil
}

func fixtureDir() string {
	for _, d := range []string{"testdata", filepath.Join("..", "..", "testdata")} {
		if _, err := os.Stat(filepath.Join(d, "tender", "feed.xml")); err == nil {
			return d
		}
	}
	return "testdata"
}
