package main

import (
	"net/http"
	"net/http/httptest"
	"testing"
	"testing/fstest"
)

func TestStoreMediaAliases(t *testing.T) {
	const alias = "/media/catalog/mill/primestanki-ps-001-01-1.webp"
	const path = "catalog/photo.0123456789abcdef.1440.webp"
	const body = "webp fixture"
	store := fstest.MapFS{
		storeMediaMap: {Data: []byte(`{"` + alias + `":"` + path + `"}`)},
		path:          {Data: []byte(body)},
		"index.html":  {Data: []byte("not media")},
	}
	handler, err := newStoreMediaHandler(store)
	if err != nil {
		t.Fatal(err)
	}
	tests := []struct {
		name, method, url, header, value string
		status                           int
		body                             string
	}{
		{"get", "GET", alias, "", "", 200, body},
		{"head", "HEAD", alias, "", "", 200, ""},
		{"range", "GET", alias, "Range", "bytes=0-3", 206, "webp"},
		{"revalidate", "GET", alias, "If-None-Match", `"0123456789abcdef"`, 304, ""},
		{"unmapped", "GET", "/media/catalog/mill/primestanki-ps-001-02-1.webp", "", "", 404, "404 page not found\n"},
		{"no file access", "GET", "/media/catalog/index.html", "", "", 404, "404 page not found\n"},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			w := httptest.NewRecorder()
			r := httptest.NewRequest(tt.method, tt.url, nil)
			if tt.header != "" {
				r.Header.Set(tt.header, tt.value)
			}
			handler.ServeHTTP(w, r)
			if w.Code != tt.status || w.Body.String() != tt.body {
				t.Fatalf("got %d %q, want %d %q", w.Code, w.Body.String(), tt.status, tt.body)
			}
			if tt.status == http.StatusOK {
				if w.Header().Get("Content-Type") != "image/webp" || w.Header().Get("Cache-Control") != "public, no-cache" || w.Header().Get("ETag") != `"0123456789abcdef"` {
					t.Fatalf("unexpected media headers: %v", w.Header())
				}
			}
		})
	}
}

func TestStoreMediaRejectsInvalidBuildMaps(t *testing.T) {
	for _, raw := range []string{
		`{"/media/catalog/mill/primestanki-ps-001-01-1.webp":"index.html"}`,
		`{"/media/catalog/mill/primestanki-ps-001-01-1.webp":"catalog/photo.0123456789abcdef.1440.webp"}`,
		`{"/catalog/primestanki-ps-001-01-1.webp":"catalog/photo.0123456789abcdef.1440.webp"}`,
	} {
		_, err := newStoreMediaHandler(fstest.MapFS{storeMediaMap: {Data: []byte(raw)}})
		if err == nil {
			t.Fatalf("accepted invalid map: %s", raw)
		}
	}
	if _, err := newStoreMediaHandler(fstest.MapFS{}); err != nil {
		t.Fatalf("build without a media map must still start: %v", err)
	}
}
