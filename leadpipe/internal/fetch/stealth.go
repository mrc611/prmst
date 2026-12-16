package fetch

import (
	"bufio"
	"context"
	"crypto/tls"
	"encoding/base64"
	"fmt"
	"net"
	"net/http"
	"net/url"
	"strings"
	"time"

	utls "github.com/refraction-networking/utls"

	"leadpipe/internal/config"
)

// Фабрика конфига uTLS (подменяется в тестах для доверия локальному сертификату).
var stealthConfig = func(serverName string) *utls.Config {
	return &utls.Config{
		ServerName:         serverName,
		MinVersion:         tls.VersionTLS12,
		InsecureSkipVerify: false,
	}
}

func init() {
	applyStealth = func(tr *http.Transport, proxyRaw string) {
		tr.DialTLSContext = func(ctx context.Context, network, addr string) (net.Conn, error) {
			host, _, err := net.SplitHostPort(addr)
			if err != nil {
				host = addr
			}
			raw, err := dialTunnel(ctx, network, addr, proxyRaw)
			if err != nil {
				return nil, err
			}
			uconn := utls.UClient(raw, stealthConfig(host), utls.HelloChrome_Auto)
			if err := uconn.HandshakeContext(ctx); err != nil {
				_ = raw.Close()
				return nil, fmt.Errorf("utls handshake: %w", err)
			}
			return uconn, nil
		}
	}
}

// dialRouted соединяется с целевым адресом напрямую или через HTTP-прокси (CONNECT).
func dialRouted(ctx context.Context, network, addr, proxyRaw string) (net.Conn, error) {
	d := &net.Dialer{Timeout: 10 * time.Second}
	if proxyRaw == "" {
		return d.DialContext(ctx, network, addr)
	}
	pu, err := url.Parse(proxyRaw)
	if err != nil {
		return nil, err
	}
	if pu.Host == "" {
		return nil, fmt.Errorf("bad proxy %q", proxyRaw)
	}
	conn, err := d.DialContext(ctx, "tcp", pu.Host)
	if err != nil {
		return nil, err
	}
	if deadline, ok := ctx.Deadline(); ok {
		_ = conn.SetDeadline(deadline)
	}
	_ = conn.SetDeadline(time.Now().Add(10 * time.Second))
	var req strings.Builder
	req.WriteString("CONNECT " + addr + " HTTP/1.1\r\nHost: " + addr + "\r\n")
	if pu.User != nil {
		pass, _ := pu.User.Password()
		tok := base64.StdEncoding.EncodeToString([]byte(pu.User.Username() + ":" + pass))
		req.WriteString("Proxy-Authorization: Basic " + tok + "\r\n")
	}
	req.WriteString("\r\n")
	if _, err := conn.Write([]byte(req.String())); err != nil {
		_ = conn.Close()
		return nil, err
	}
	br := bufio.NewReader(conn)
	resp, err := http.ReadResponse(br, &http.Request{Method: http.MethodConnect})
	if err != nil {
		_ = conn.Close()
		return nil, err
	}
	if resp.StatusCode != http.StatusOK {
		_ = conn.Close()
		return nil, fmt.Errorf("proxy CONNECT: %s", resp.Status)
	}
	_ = conn.SetDeadline(time.Time{})
	if br.Buffered() > 0 {
		return &bufferedConn{Conn: conn, r: br}, nil
	}
	return conn, nil
}

type bufferedConn struct {
	net.Conn
	r *bufio.Reader
}

func (b *bufferedConn) Read(p []byte) (int, error) { return b.r.Read(p) }

// dialTunnel — обёртка с поддержкой TLS через прокси для uTLS.
func dialTunnel(ctx context.Context, network, addr, proxyRaw string) (net.Conn, error) {
	return dialRouted(ctx, network, addr, proxyRaw)
}

var _ = config.Config{}
