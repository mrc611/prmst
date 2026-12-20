//go:build ignore

package main

import (
	"flag"
	"io/fs"
	"log"
	"net/http"
	"os"
	"strings"
)

type stageStore struct {
	assets fs.FS
	html, worker, content string
}

func (s stageStore) Open(name string) (fs.File, error) {
	switch name {
	case "index.html": return os.Open(s.html)
	case "pwa/sw.js": return os.Open(s.worker)
	case "content.json": return os.Open(s.content)
	default: return s.assets.Open(name)
	}
}

func main() {
	assets := flag.String("assets", "", "approved G0 store asset directory")
	html := flag.String("html", "", "store HTML build")
	worker := flag.String("worker", "", "store worker build")
	content := flag.String("content", "", "frozen public content JSON")
	port := flag.String("port", "54308", "loopback port")
	withDocuments := flag.Bool("routes", true, "serve new candidate routes")
	flag.Parse()
	store := stageStore{os.DirFS(*assets), *html, *worker, *content}
	documents, err := newStoreDocumentHandler(store)
	if err != nil { log.Fatal(err) }
	media, err := newStoreMediaHandler(store)
	if err != nil { log.Fatal(err) }
	mux := http.NewServeMux()
	mux.HandleFunc("GET /{$}", func(w http.ResponseWriter,r *http.Request) {
		w.Header().Set("Cache-Control", "no-cache")
		http.ServeFileFS(w,r,store,"index.html")
	})
	if *withDocuments {
		for _, path := range []string{"/catalog", "/catalog/", "/legal/", "/about", "/about/"} {mux.HandleFunc("GET "+path, documents)}
	}
	mux.Handle("GET /media/catalog/",media)
	mux.HandleFunc("GET /store/", func(w http.ResponseWriter,r *http.Request) {
		path := strings.TrimPrefix(r.URL.Path, "/store/")
		if path == "" { path = "index.html" }
		if path == "pwa/sw.js" { w.Header().Set("Service-Worker-Allowed", "/") }
		w.Header().Set("Cache-Control", "no-cache")
		if strings.HasPrefix(path,"catalog/") || strings.HasSuffix(path,".usdz") { w.Header().Set("Cache-Control", "public, max-age=31536000, immutable") }
		http.ServeFileFS(w,r,store,path)
	})
	mux.HandleFunc("GET /store/account",func(w http.ResponseWriter,r *http.Request){
		w.Header().Set("Content-Type","application/json")
		w.Header().Set("Cache-Control","no-store")
		_, _ = w.Write([]byte(`{"authenticated":false,"telegramAvailable":true}`))
	})
	log.Fatal(http.ListenAndServe("127.0.0.1:"+*port,mux))
}
