// Package persona хранит шесть фиксированных браузерных профилей (раздел 4.2).
package persona

import (
	"fmt"
	"hash/fnv"
	"strings"
	"sync"

	"leadpipe/internal/metrics"
)

// Persona — профиль браузера. Идентификатор пишется в каждую запись запроса.
type Persona struct {
	ID       string
	UA       string
	SecCHUA  string
	Platform string
	AL       string
	Viewport [2]int
	TZ       string
}

// AL — единый Accept-Language на всю сессию.
const AL = "ru-RU,ru;q=0.9,en;q=0.8"

var profiles = []Persona{
	{
		ID: "p1-win-chrome", Platform: "Windows", AL: AL, Viewport: [2]int{1920, 1080}, TZ: "Europe/Moscow",
		UA:      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
		SecCHUA: `"Google Chrome";v="131", "Chromium";v="131", "Not_A Brand";v="24"`,
	},
	{
		ID: "p2-mac-chrome", Platform: "macOS", AL: AL, Viewport: [2]int{1440, 900}, TZ: "Europe/Moscow",
		UA:      "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
		SecCHUA: `"Google Chrome";v="131", "Chromium";v="131", "Not_A Brand";v="24"`,
	},
	{
		ID: "p3-win-chrome-130", Platform: "Windows", AL: AL, Viewport: [2]int{1536, 864}, TZ: "Europe/Moscow",
		UA:      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36",
		SecCHUA: `"Chromium";v="130", "Google Chrome";v="130", "Not?A_Brand";v="99"`,
	},
	{
		ID: "p4-linux-chrome", Platform: "Linux", AL: AL, Viewport: [2]int{1366, 768}, TZ: "Europe/Moscow",
		UA:      "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36",
		SecCHUA: `"Chromium";v="130", "Google Chrome";v="130", "Not?A_Brand";v="99"`,
	},
	{
		ID: "p5-mac-chrome-129", Platform: "macOS", AL: AL, Viewport: [2]int{1680, 1050}, TZ: "Europe/Moscow",
		UA:      "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/129.0.0.0 Safari/537.36",
		SecCHUA: `"Google Chrome";v="129", "Chromium";v="129", "Not_A Brand";v="24"`,
	},
	{
		ID: "p6-win-chrome-129", Platform: "Windows", AL: AL, Viewport: [2]int{1920, 1080}, TZ: "Europe/Moscow",
		UA:      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/129.0.0.0 Safari/537.36",
		SecCHUA: `"Google Chrome";v="129", "Chromium";v="129", "Not_A Brand";v="24"`,
	},
}

// Profiles возвращает копию списка профилей.
func Profiles() []Persona {
	out := make([]Persona, len(profiles))
	copy(out, profiles)
	return out
}

type binding struct {
	idx    int
	proxy  string
	blocks int
}

// Manager привязывает персону и прокси к хосту.
type Manager struct {
	mu      sync.Mutex
	proxies []string
	hosts   map[string]*binding
}

// NewManager создаёт менеджер с пулом прокси.
func NewManager(proxies []string) *Manager {
	return &Manager{proxies: append([]string(nil), proxies...), hosts: map[string]*binding{}}
}

// Default — общий менеджер без прокси.
var Default = NewManager(nil)

func (m *Manager) bind(host string) *binding {
	b, ok := m.hosts[host]
	if !ok {
		h := fnv.New32a()
		_, _ = h.Write([]byte(host))
		idx := int(h.Sum32() % uint32(len(profiles)))
		proxy := ""
		if len(m.proxies) > 0 {
			proxy = m.proxies[int(h.Sum32())%len(m.proxies)]
		}
		b = &binding{idx: idx, proxy: proxy}
		m.hosts[host] = b
	}
	return b
}

// Pick возвращает персону, закреплённую за хостом.
func (m *Manager) Pick(host string) Persona {
	m.mu.Lock()
	defer m.mu.Unlock()
	return profiles[m.bind(host).idx]
}

// Proxy возвращает sticky-прокси для хоста.
func (m *Manager) Proxy(host string) string {
	m.mu.Lock()
	defer m.mu.Unlock()
	return m.bind(host).proxy
}

// Rotate фиксирует блокировку хоста и меняет персону с прокси только после 3 подряд.
func (m *Manager) Rotate(host string) Persona {
	m.mu.Lock()
	defer m.mu.Unlock()
	b := m.bind(host)
	b.blocks++
	if b.blocks < 3 {
		return profiles[b.idx]
	}
	b.blocks = 0
	b.idx = (b.idx + 1) % len(profiles)
	if len(m.proxies) > 0 {
		cur := 0
		for i, p := range m.proxies {
			if p == b.proxy {
				cur = i
				break
			}
		}
		b.proxy = m.proxies[(cur+1)%len(m.proxies)]
	}
	metrics.PersonaRotations.Inc()
	return profiles[b.idx]
}

// MarkSuccess сбрасывает счётчик подряд идущих блокировок.
func (m *Manager) MarkSuccess(host string) {
	m.mu.Lock()
	defer m.mu.Unlock()
	m.bind(host).blocks = 0
}

// Major возвращает мажорную версию Chrome из UA.
func Major(ua string) string {
	i := strings.Index(ua, "Chrome/")
	if i < 0 {
		return ""
	}
	rest := ua[i+len("Chrome/"):]
	if j := strings.IndexAny(rest, "."); j >= 0 {
		return rest[:j]
	}
	return rest
}

// Validate проверяет соответствие Sec-CH-UA мажору UA и запрещённые UA.
func Validate(p Persona) error {
	maj := Major(p.UA)
	if maj == "" {
		return fmt.Errorf("persona %s: no Chrome version in UA", p.ID)
	}
	if !strings.Contains(p.SecCHUA, `v="`+maj+`"`) {
		return fmt.Errorf("persona %s: Sec-CH-UA major mismatch", p.ID)
	}
	low := strings.ToLower(p.UA)
	for _, bad := range []string{"go-http", "colly", "python", "curl", "bot"} {
		if strings.Contains(low, bad) {
			return fmt.Errorf("persona %s: forbidden UA marker %q", p.ID, bad)
		}
	}
	return nil
}
