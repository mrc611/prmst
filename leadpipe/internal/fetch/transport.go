package fetch

import (
	"net"
	"net/http"
	"net/url"
	"time"

	"leadpipe/internal/config"
)

// newTransport создаёт базовый транспорт. В T8 при STEALTH=true добавляется uTLS.
func newTransport(proxyRaw string, cfg config.Config) *http.Transport {
	tr := &http.Transport{
		DialContext:           (&net.Dialer{Timeout: 10 * time.Second, KeepAlive: 30 * time.Second}).DialContext,
		ForceAttemptHTTP2:     true,
		MaxIdleConns:          8,
		IdleConnTimeout:       30 * time.Second,
		TLSHandshakeTimeout:   10 * time.Second,
		ExpectContinueTimeout: time.Second,
	}
	if proxyRaw != "" {
		if pu, err := url.Parse(proxyRaw); err == nil {
			tr.Proxy = http.ProxyURL(pu)
		}
	}
	if cfg.STEALTH {
		applyStealth(tr, proxyRaw)
	}
	return tr
}

// applyStealth переопределяется в T8 (uTLS только при STEALTH=true).
var applyStealth = func(tr *http.Transport, proxyRaw string) {}
