// Package sources разбирает внешние источники сигналов (T12).
package sources

import (
	"context"
	"crypto/sha256"
	"encoding/csv"
	"encoding/hex"
	"encoding/json"
	"encoding/xml"
	"fmt"
	"html"
	"io"
	"net/url"
	"regexp"
	"strings"

	"leadpipe/internal/norm"
	"leadpipe/internal/store"
)

// Item — нормализованный сигнал из источника.
type Item struct {
	Kind   string
	Org    string
	Domain string
	Email  string
	Phone  string
	URL    string
	Hash   string
	Data   map[string]any
}

// Result — итог импорта.
type Result struct {
	Signals  int
	Contacts int
	Orgs     int
}

// ---------------------------------------------------------------------------
// Tender feed

type tenderItem struct {
	Title    string `xml:"title"`
	Link     string `xml:"link"`
	Domain   string `xml:"domain"`
	Email    string `xml:"email"`
	Phone    string `xml:"phone"`
	Sum      string `xml:"sum"`
	TenderID string `xml:"tenderId"`
}

type tenderFeed struct {
	Items []tenderItem `xml:"channel>item"`
}

// ParseTender разбирает XML-фид тендеров.
func ParseTender(r io.Reader) ([]Item, error) {
	var feed tenderFeed
	if err := xml.NewDecoder(r).Decode(&feed); err != nil {
		return nil, fmt.Errorf("tender: %w", err)
	}
	var out []Item
	for _, it := range feed.Items {
		dom := norm.Domain(it.Domain)
		org := norm.NormalizeName(it.Title)
		h := hashOf("tender", it.Link, it.TenderID, it.Title)
		out = append(out, Item{
			Kind:   "tender",
			Org:    strings.TrimSpace(it.Title),
			Domain: dom,
			Email:  strings.TrimSpace(it.Email),
			Phone:  strings.TrimSpace(it.Phone),
			URL:    strings.TrimSpace(it.Link),
			Hash:   h,
			Data:   map[string]any{"sum": it.Sum, "tender_id": it.TenderID, "org_key": org},
		})
	}
	return out, nil
}

// ---------------------------------------------------------------------------
// Sitemap

type sitemapXML struct {
	URLs []struct {
		Loc string `xml:"loc"`
	} `xml:"url"`
}

// ParseSitemap разбирает sitemap.xml и возвращает уникальные URL.
func ParseSitemap(r io.Reader, base *url.URL) ([]Item, error) {
	var sm sitemapXML
	if err := xml.NewDecoder(r).Decode(&sm); err != nil {
		return nil, fmt.Errorf("sitemap: %w", err)
	}
	seen := map[string]bool{}
	var out []Item
	host := ""
	if base != nil {
		host = norm.Domain(base.Host)
	}
	for _, u := range sm.URLs {
		loc := strings.TrimSpace(u.Loc)
		if loc == "" {
			continue
		}
		if base != nil {
			if ref, err := url.Parse(loc); err == nil {
				loc = base.ResolveReference(ref).String()
			}
		}
		if seen[loc] {
			continue
		}
		seen[loc] = true
		out = append(out, Item{
			Kind:   "sitemap",
			Org:    host,
			Domain: host,
			URL:    loc,
			Hash:   hashOf("sitemap", loc),
			Data:   map[string]any{"url": loc},
		})
	}
	return out, nil
}

// ---------------------------------------------------------------------------
// Pricewatch

var (
	priceBlockRe = regexp.MustCompile(`(?is)<div[^>]*class="[^"]*product[^"]*"[^>]*data-sku="([^"]+)"[^>]*>(.*?)</div>`)
	priceRe      = regexp.MustCompile(`(?is)<span[^>]*class="[^"]*price[^"]*"[^>]*>(.*?)</span>`)
	nameRe       = regexp.MustCompile(`(?is)<h[12][^>]*>(.*?)</h[12]>`)
	tagRe        = regexp.MustCompile(`<[^>]+>`)
)

func parsePricewatchPage(r io.Reader) (map[string]string, map[string]string, error) {
	b, err := io.ReadAll(r)
	if err != nil {
		return nil, nil, err
	}
	prices := map[string]string{}
	names := map[string]string{}
	for _, m := range priceBlockRe.FindAllStringSubmatch(string(b), -1) {
		sku, block := m[1], m[2]
		pm := priceRe.FindStringSubmatch(block)
		if pm == nil {
			continue
		}
		price := strings.TrimSpace(html.UnescapeString(tagRe.ReplaceAllString(pm[1], "")))
		price = strings.Join(strings.Fields(price), " ")
		prices[sku] = price
		name := ""
		if nm := nameRe.FindStringSubmatch(block); nm != nil {
			name = strings.TrimSpace(html.UnescapeString(tagRe.ReplaceAllString(nm[1], "")))
		}
		names[sku] = name
	}
	return prices, names, nil
}

// DiffPricewatch сравнивает две страницы и возвращает товары с изменённой ценой.
func DiffPricewatch(prev, cur io.Reader) ([]Item, error) {
	p1, n1, err := parsePricewatchPage(prev)
	if err != nil {
		return nil, err
	}
	p2, n2, err := parsePricewatchPage(cur)
	if err != nil {
		return nil, err
	}
	skus := make([]string, 0, len(p2))
	for sku := range p2 {
		skus = append(skus, sku)
	}
	// Детерминированный порядок.
	for i := 0; i < len(skus); i++ {
		for j := i + 1; j < len(skus); j++ {
			if skus[j] < skus[i] {
				skus[i], skus[j] = skus[j], skus[i]
			}
		}
	}
	var out []Item
	for _, sku := range skus {
		old, ok := p1[sku]
		if !ok || old == p2[sku] {
			continue
		}
		url := "pricewatch://" + sku
		out = append(out, Item{
			Kind: "pricewatch",
			Org:  strings.TrimSpace(n2[sku]),
			URL:  url,
			Hash: hashOf("pricewatch", sku, old, p2[sku]),
			Data: map[string]any{"sku": sku, "old_price": old, "new_price": p2[sku], "name": n2[sku], "_": n1},
		})
	}
	return out, nil
}

// ---------------------------------------------------------------------------
// EGRUL CSV

// ParseEgrul читает CSV выгрузки ЕГРЮЛ и оставляет действующие производства (ОКВЭД 28/33).
func ParseEgrul(r io.Reader) ([]Item, error) {
	cr := csv.NewReader(r)
	cr.FieldsPerRecord = -1
	rows, err := cr.ReadAll()
	if err != nil {
		return nil, fmt.Errorf("egrul: %w", err)
	}
	if len(rows) == 0 {
		return nil, nil
	}
	idx := map[string]int{}
	for i, h := range rows[0] {
		idx[strings.ToLower(strings.TrimSpace(h))] = i
	}
	get := func(rec []string, name string) string {
		if i, ok := idx[name]; ok && i < len(rec) {
			return strings.TrimSpace(rec[i])
		}
		return ""
	}
	var out []Item
	for _, rec := range rows[1:] {
		name := get(rec, "name")
		status := strings.ToLower(get(rec, "status"))
		okved := get(rec, "okved")
		if name == "" {
			continue
		}
		if status != "active" && status != "действующее" {
			continue
		}
		if !(strings.HasPrefix(okved, "28") || strings.HasPrefix(okved, "33")) {
			continue
		}
		inn := get(rec, "inn")
		dom := norm.Domain(get(rec, "domain"))
		out = append(out, Item{
			Kind:   "egrul",
			Org:    name,
			Domain: dom,
			Email:  get(rec, "email"),
			Phone:  get(rec, "phone"),
			URL:    "egrul://" + inn,
			Hash:   hashOf("egrul", inn+get(rec, "ogrn")),
			Data:   map[string]any{"inn": inn, "ogrn": get(rec, "ogrn"), "okved": okved, "region": get(rec, "region")},
		})
	}
	return out, nil
}

// ---------------------------------------------------------------------------
// Импорт с дедупликацией

// Import записывает элементы в store. Повторный импорт не плодит сигналы и контакты.
func Import(ctx context.Context, st *store.Store, items []Item) (Result, error) {
	var res Result
	seen := map[string]bool{}
	for _, it := range items {
		if it.Hash == "" {
			it.Hash = hashOf(it.Kind, it.URL, it.Org, it.Domain)
		}
		key := it.Kind + "|" + it.Domain + "|" + it.Hash
		if seen[key] {
			continue
		}
		seen[key] = true
		domain := norm.Domain(it.Domain)
		if domain == "" && it.URL != "" {
			if u, err := url.Parse(it.URL); err == nil {
				domain = norm.Domain(u.Host)
			}
		}
		if domain == "" {
			domain = "unknown-" + it.Hash[:8] + ".local"
		}
		orgID, err := st.UpsertOrg(ctx, store.Org{Name: it.Org, Domain: domain, Phone: it.Phone, Email: it.Email})
		if err != nil {
			return res, err
		}
		res.Orgs++
		if _, err := st.UpsertSignal(ctx, store.Signal{
			OrgID: orgID, Kind: it.Kind, URL: it.URL, Payload: it.Data, Hash: it.Hash,
		}); err != nil {
			return res, err
		}
		res.Signals++
		dk := norm.DedupKey(it.Email, it.Phone, domain)
		if dk != "" && (it.Email != "" || it.Phone != "") {
			oid := orgID
			if _, err := st.UpsertContact(ctx, store.Contact{
				OrgID: &oid, Email: it.Email, Phone: it.Phone, Domain: domain, DedupKey: dk, Source: it.Kind,
			}); err != nil {
				return res, err
			}
			res.Contacts++
		}
	}
	return res, nil
}

func hashOf(parts ...string) string {
	sum := sha256.Sum256([]byte(strings.Join(parts, "|")))
	return hex.EncodeToString(sum[:])
}

// MarshalData — вспомогательная сериализация payload (для отладки/логов).
func MarshalData(m map[string]any) string {
	b, _ := json.Marshal(m)
	return string(b)
}
