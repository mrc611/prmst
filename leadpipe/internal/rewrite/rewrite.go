// Package rewrite рерайтит HTML конкурента для зеркала (T10, раздел 4.7).
package rewrite

import (
	"fmt"
	"io"
	"net/url"
	"regexp"
	"strings"
	"time"

	"github.com/PuerkitoBio/goquery"
	"golang.org/x/net/html"

	"leadpipe/internal/metrics"
)

// Cfg — настройки рерайтера.
type Cfg struct {
	TrackNumber string
	PXScriptURL string
	EdgeBase    string
	SourceHost  string
	SourceURL   string
	Now         time.Time
}

var phoneRe = regexp.MustCompile(`(?:\+7|8)[\s\-()]*\d{3}[\s\-()]*\d{3}[\s\-]*\d{2}[\s\-]*\d{2}`)

var counterMarkers = []string{
	"mc.yandex",
	"google-analytics",
	"googletagmanager",
	"top-files",
	"yandex.ru/metrika",
	"metrika",
	"ym(",
}

func hasCounter(s string) bool {
	low := strings.ToLower(s)
	for _, m := range counterMarkers {
		if strings.Contains(low, m) {
			return true
		}
	}
	return false
}

// Document читает HTML из src, применяет операции рерайта и пишет в dst.
func Document(dst io.Writer, src io.Reader, base *url.URL, cfg Cfg) error {
	doc, err := goquery.NewDocumentFromReader(src)
	if err != nil {
		return err
	}
	if cfg.Now.IsZero() {
		cfg.Now = time.Now()
	}
	if base == nil {
		base = &url.URL{}
	}

	// 1. Удаляем чужие счётчики и аналитику.
	doc.Find("script, noscript, iframe, img, link, div").Each(func(_ int, s *goquery.Selection) {
		if s.AttrOr("id", "") == "top-files" {
			s.Remove()
			return
		}
		outer, _ := s.Html()
		if hasCounter(outer) || hasCounter(s.AttrOr("src", "")) || hasCounter(s.AttrOr("href", "")) {
			s.Remove()
		}
	})

	// 2. Телефоны в атрибутах tel: и в data-phone.
	replaced := 0
	doc.Find("*").Each(func(_ int, s *goquery.Selection) {
		for _, attr := range []string{"href", "data-phone", "placeholder"} {
			v, ok := s.Attr(attr)
			if !ok {
				continue
			}
			if attr == "href" && strings.HasPrefix(strings.ToLower(v), "tel:") {
				if cfg.TrackNumber != "" {
					s.SetAttr(attr, "tel:"+cfg.TrackNumber)
					replaced++
				}
				continue
			}
			if (attr == "data-phone" || attr == "placeholder") && phoneRe.MatchString(v) && cfg.TrackNumber != "" {
				n := len(phoneRe.FindAllString(v, -1))
				s.SetAttr(attr, phoneRe.ReplaceAllString(v, cfg.TrackNumber))
				replaced += n
			}
		}
	})

	// 3. Телефоны в текстовых узлах (кроме script/style).
	if cfg.TrackNumber != "" {
		var walk func(n *html.Node)
		walk = func(n *html.Node) {
			if n.Type == html.ElementNode && (n.Data == "script" || n.Data == "style") {
				return
			}
			if n.Type == html.TextNode && phoneRe.MatchString(n.Data) {
				cnt := len(phoneRe.FindAllString(n.Data, -1))
				n.Data = phoneRe.ReplaceAllString(n.Data, cfg.TrackNumber)
				replaced += cnt
			}
			for c := n.FirstChild; c != nil; c = c.NextSibling {
				walk(c)
			}
		}
		if doc.Nodes != nil {
			for _, n := range doc.Nodes {
				walk(n)
			}
		}
	}
	if replaced > 0 {
		metrics.RewritePhoneReplaced.Add(float64(replaced))
	}

	// 4. Ссылки и ассеты.
	rewriteLink := func(raw string, asset bool) string {
		raw = strings.TrimSpace(raw)
		if raw == "" || strings.HasPrefix(raw, "#") || strings.HasPrefix(raw, "data:") {
			return raw
		}
		low := strings.ToLower(raw)
		if strings.HasPrefix(low, "mailto:") || strings.HasPrefix(low, "tel:") || strings.HasPrefix(low, "javascript:") {
			return raw
		}
		ref, err := url.Parse(raw)
		if err != nil {
			return raw
		}
		abs := base.ResolveReference(ref).String()
		if cfg.EdgeBase == "" {
			return abs
		}
		kind := "link"
		if asset {
			kind = "asset"
		}
		return strings.TrimRight(cfg.EdgeBase, "/") + "/" + kind + "?u=" + url.QueryEscape(abs)
	}

	doc.Find("a[href]").Each(func(_ int, s *goquery.Selection) {
		href := s.AttrOr("href", "")
		if strings.HasPrefix(strings.ToLower(href), "tel:") {
			return
		}
		s.SetAttr("href", rewriteLink(href, false))
	})
	doc.Find("img[src], script[src], source[src], video[poster], iframe[src]").Each(func(_ int, s *goquery.Selection) {
		if src, ok := s.Attr("src"); ok {
			s.SetAttr("src", rewriteLink(src, true))
		}
		if p, ok := s.Attr("poster"); ok {
			s.SetAttr("poster", rewriteLink(p, true))
		}
	})
	doc.Find("link[href]").Each(func(_ int, s *goquery.Selection) {
		rel := strings.ToLower(s.AttrOr("rel", ""))
		if rel == "canonical" {
			if cfg.EdgeBase != "" {
				s.SetAttr("href", strings.TrimRight(cfg.EdgeBase, "/")+"/")
			}
			return
		}
		s.SetAttr("href", rewriteLink(s.AttrOr("href", ""), true))
	})

	// 5. Свой пиксель/скрипт вместо чужих счётчиков.
	if cfg.PXScriptURL != "" {
		doc.Find("body").AppendHtml(fmt.Sprintf(`<script src="%s" defer></script>`, htmlEscape(cfg.PXScriptURL)))
	}

	// 6. Футер с источником — обязателен (4.7).
	doc.Find("#lp-footer").Remove()
	sourceHost := cfg.SourceHost
	if sourceHost == "" && base.Host != "" {
		sourceHost = base.Host
	}
	footer := fmt.Sprintf(`<footer id="lp-footer" style="padding:16px;font:14px system-ui;color:#555">Источник: %s, снято %s</footer>`,
		htmlEscape(sourceHost), htmlEscape(cfg.Now.Format("2006-01-02")))
	if cfg.SourceURL != "" {
		footer = fmt.Sprintf(`<footer id="lp-footer" style="padding:16px;font:14px system-ui;color:#555">Источник: <a href="%s" rel="nofollow">%s</a>, снято %s</footer>`,
			htmlEscape(cfg.SourceURL), htmlEscape(sourceHost), htmlEscape(cfg.Now.Format("2006-01-02")))
	}
	doc.Find("body").AppendHtml(footer)

	// 7. Вырезаем canonical-комментарии и прочий мусор не требуется; рендерим.
	var sb strings.Builder
	if err := html.Render(&sb, doc.Nodes[0]); err != nil {
		return err
	}
	_, err = io.WriteString(dst, sb.String())
	return err
}

func htmlEscape(s string) string {
	r := strings.NewReplacer("&", "&amp;", `"`, "&quot;", "<", "&lt;", ">", "&gt;")
	return r.Replace(s)
}
