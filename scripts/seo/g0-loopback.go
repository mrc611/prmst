//go:build ignore

// Loopback-only perf fixture. Build this together with cmd/api/store_media.go.
package main

import (
	"bytes"
	"flag"
	"io/fs"
	"log"
	"net/http"
	"os"
	"strings"
	"time"
)

type g0SnapshotFS struct {
	catalog fs.FS
	assets  fs.FS
}

func (f g0SnapshotFS) Open(path string) (fs.File, error) {
	if strings.HasPrefix(path, "catalog/") {
		return f.assets.Open(path)
	}
	return f.catalog.Open(path)
}

func main() {
	basePath := flag.String("base", "", "read-only baseline snapshot root")
	g0Path := flag.String("candidate", "", "optional G0 artifact root")
	flag.Parse()
	if *basePath == "" {
		log.Fatal("-base is required")
	}
	base := os.DirFS(*basePath)
	assets, err := fs.Sub(base, "store")
	if err != nil {
		log.Fatal(err)
	}
	current := assets
	if *g0Path != "" {
		current = os.DirFS(*g0Path + "/store")
	}
	media, err := newStoreMediaHandler(g0SnapshotFS{catalog: current, assets: assets})
	if err != nil {
		log.Fatal(err)
	}
	serve := func(w http.ResponseWriter, r *http.Request, root fs.FS, path, policy string) {
		data, err := fs.ReadFile(root, path)
		if err != nil {
			http.NotFound(w, r)
			return
		}
		w.Header().Set("Cache-Control", policy)
		http.ServeContent(w, r, path, time.Time{}, bytes.NewReader(data))
	}
	mux := http.NewServeMux()
	mux.HandleFunc("GET /{$}", func(w http.ResponseWriter, r *http.Request) { serve(w, r, base, "index.html", "no-cache") })
	mux.Handle("GET /media/catalog/", media)
	mux.HandleFunc("GET /store/", func(w http.ResponseWriter, r *http.Request) {
		path := strings.TrimPrefix(r.URL.Path, "/store/")
		if path == "catalog.json" || path == "pwa/sw.js" {
			if path == "pwa/sw.js" {
				w.Header().Set("Service-Worker-Allowed", "/")
			}
			serve(w, r, current, path, "no-cache")
			return
		}
		policy := "no-cache"
		if strings.HasPrefix(path, "catalog/") || strings.HasSuffix(path, ".usdz") {
			policy = "public, max-age=31536000, immutable"
		}
		serve(w, r, assets, path, policy)
	})
	mux.HandleFunc("GET /store/account", func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		w.Header().Set("Cache-Control", "no-store")
		_, _ = w.Write([]byte(`{"authenticated":false}`))
	})
	log.Fatal((&http.Server{Addr: "127.0.0.1:54313", Handler: mux, ReadHeaderTimeout: 5 * time.Second}).ListenAndServe())
}
