// Package norm нормализует телефоны, email, домены и названия (T9).
package norm

import (
	"crypto/sha256"
	"encoding/hex"
	"net/url"
	"regexp"
	"strings"
	"unicode"
)

var (
	emailRe  = regexp.MustCompile(`^[a-z0-9._%+\-]+@[a-z0-9.\-]+\.[a-z]{2,}$`)
	multiWS  = regexp.MustCompile(`\s+`)
	legalRe  = regexp.MustCompile(`(?i)(^|\s)(ооо|оао|зао|пао|ао|ип|нко|llc|ltd|inc|gmbh|соо)(\s|$)`)
)

// Phone приводит российский номер к E.164 (+7XXXXXXXXXX).
func Phone(raw, region string) (string, bool) {
	if region == "" {
		region = "RU"
	}
	if !strings.EqualFold(region, "RU") {
		return "", false
	}
	s := strings.TrimSpace(strings.ToLower(raw))
	s = strings.TrimPrefix(s, "tel:")
	if s == "" {
		return "", false
	}
	var digits []rune
	for _, r := range s {
		switch {
		case r >= '0' && r <= '9':
			digits = append(digits, r)
		case r == '+' || r == ' ' || r == '-' || r == '(' || r == ')' || r == '.' || r == '\u00a0':
			// допустимые разделители
		default:
			return "", false
		}
	}
	d := string(digits)
	var local string
	switch {
	case strings.HasPrefix(s, "+"):
		if len(d) != 11 || d[0] != '7' {
			return "", false
		}
		local = d[1:]
	case len(d) == 11 && d[0] == '8':
		local = d[1:]
	case len(d) == 11 && d[0] == '7':
		local = d[1:]
	case len(d) == 10:
		local = d
	default:
		return "", false
	}
	if len(local) != 10 {
		return "", false
	}
	switch local[0] {
	case '3', '4', '8', '9':
	default:
		return "", false
	}
	return "+7" + local, true
}

// Email нормализует и проверяет email.
func Email(raw string) (string, bool) {
	s := strings.ToLower(strings.TrimSpace(raw))
	s = strings.TrimPrefix(s, "mailto:")
	if len(s) == 0 || len(s) > 254 || !emailRe.MatchString(s) {
		return "", false
	}
	return s, true
}

// Domain нормализует домен: без схемы, www, пути, порта.
func Domain(raw string) string {
	s := strings.ToLower(strings.TrimSpace(raw))
	if s == "" {
		return ""
	}
	if strings.Contains(s, "://") {
		if u, err := url.Parse(s); err == nil {
			s = u.Hostname()
		}
	}
	if i := strings.IndexAny(s, "/?#"); i >= 0 {
		s = s[:i]
	}
	if i := strings.LastIndex(s, ":"); i >= 0 {
		s = s[:i]
	}
	s = strings.TrimPrefix(s, "www.")
	s = strings.Trim(s, ". ")
	return s
}

// DedupKey строит ключ дедупликации: email, затем телефон, затем домен.
func DedupKey(email, phone, domain string) string {
	var basis string
	if e, ok := Email(email); ok {
		basis = "email:" + e
	} else if p, ok := Phone(phone, "RU"); ok {
		basis = "phone:" + p
	} else if d := Domain(domain); d != "" {
		basis = "domain:" + d
	} else {
		return ""
	}
	sum := sha256.Sum256([]byte(basis))
	return hex.EncodeToString(sum[:])
}

// NormalizeName убирает кавычки, правовые формы и лишние пробелы.
func NormalizeName(raw string) string {
	s := strings.ToLower(strings.TrimSpace(raw))
	s = strings.NewReplacer("«", " ", "»", " ", `"`, " ", "'", " ", "`", " ").Replace(s)
	s = legalRe.ReplaceAllString(s, " ")
	s = multiWS.ReplaceAllString(s, " ")
	s = strings.TrimSpace(s)
	return string([]rune(strings.Map(func(r rune) rune {
		if unicode.IsSpace(r) {
			return ' '
		}
		return r
	}, s)))
}
