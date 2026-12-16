package lp

import (
	"bytes"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestPixel(t *testing.T) {
	rec := httptest.NewRecorder()
	Pixel(rec, httptest.NewRequest(http.MethodGet, "/lp/pixel.gif", nil))
	if rec.Code != 200 || rec.Header().Get("Content-Type") != "image/gif" {
		t.Fatalf("pixel: %d %s", rec.Code, rec.Header().Get("Content-Type"))
	}
	if rec.Header().Get("Cache-Control") != "no-store" {
		t.Fatal("cache-control")
	}
	c := rec.Result().Cookies()
	if len(c) != 1 || c[0].Name != "lp_uid" || len(c[0].Value) < 32 {
		t.Fatalf("cookie: %+v", c)
	}
	if !bytes.HasPrefix(rec.Body.Bytes(), []byte("GIF89a")) {
		t.Fatal("not a gif")
	}
	// Второй заход с cookie не ставит новую.
	req := httptest.NewRequest(http.MethodGet, "/lp/pixel.gif", nil)
	req.AddCookie(c[0])
	rec2 := httptest.NewRecorder()
	Pixel(rec2, req)
	if len(rec2.Result().Cookies()) != 0 {
		t.Fatal("cookie overwritten")
	}
}

func TestLeadHMACAndFallback(t *testing.T) {
	var gotSig string
	var gotBody []byte
	edge := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		gotSig = r.Header.Get("X-Signature")
		gotBody, _ = io.ReadAll(r.Body)
		w.WriteHeader(200)
	}))
	defer edge.Close()

	cfg := Cfg{Secret: []byte("topsecret"), EdgeURL: edge.URL}
	body := []byte(`{"name":"Иван","phone":"+79990001122"}`)
	rec := httptest.NewRecorder()
	Lead(cfg)(rec, httptest.NewRequest(http.MethodPost, "/lp/lead", bytes.NewReader(body)))
	if rec.Code != 200 {
		t.Fatalf("lead code=%d", rec.Code)
	}
	mac := hmac.New(sha256.New, cfg.Secret)
	mac.Write(gotBody)
	if gotSig != hex.EncodeToString(mac.Sum(nil)) {
		t.Fatalf("bad signature %q", gotSig)
	}

	// Edge недоступен — заявка не теряется (202).
	cfg.EdgeURL = "http://127.0.0.1:1"
	cfg.Client = &http.Client{}
	rec = httptest.NewRecorder()
	Lead(cfg)(rec, httptest.NewRequest(http.MethodPost, "/lp/lead", bytes.NewReader(body)))
	if rec.Code != http.StatusAccepted {
		t.Fatalf("fallback code=%d", rec.Code)
	}
}

func TestConfigJSONAndSwapJS(t *testing.T) {
	h := Handler(Cfg{Phone: "+74950000000", TrackNumber: "+74950000000", PXScriptURL: "https://edge.example/px.js", Secret: []byte("x")})
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/lp/config.json", nil))
	if rec.Code != 200 {
		t.Fatalf("config: %d", rec.Code)
	}
	var m map[string]string
	if err := json.Unmarshal(rec.Body.Bytes(), &m); err != nil {
		t.Fatal(err)
	}
	if m["phone"] != "+74950000000" || m["px_script"] == "" {
		t.Fatalf("config: %+v", m)
	}
	rec = httptest.NewRecorder()
	h.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/lp/swap.js", nil))
	if rec.Code != 200 || !strings.Contains(rec.Body.String(), "sendBeacon") {
		t.Fatalf("swap.js: %d", rec.Code)
	}
}
