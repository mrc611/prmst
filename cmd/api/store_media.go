package main

import (
	"encoding/json"
	"errors"
	"io"
	"io/fs"
	"net/http"
	"regexp"
)

const storeMediaMap = "media-catalog-map.json"

var storeMediaAlias = regexp.MustCompile(`^/media/catalog/[a-z0-9]+(?:-[a-z0-9]+)*/primestanki-[a-z0-9]+(?:-[a-z0-9]+)*-[1-9][0-9]*\.webp$`)
var storeMediaTarget = regexp.MustCompile(`^catalog/[\w.-]+\.([0-9a-f]{16})\.(?:520|1440)\.webp$`)

type storeMediaFile struct{ path, etag string }

func newStoreMediaHandler(store fs.FS) (http.Handler, error) {
	entries := map[string]string{}
	raw, err := fs.ReadFile(store, storeMediaMap)
	if err == nil {
		if err := json.Unmarshal(raw, &entries); err != nil {
			return nil, err
		}
	} else if !errors.Is(err, fs.ErrNotExist) {
		return nil, err
	}
	files := make(map[string]storeMediaFile, len(entries))
	for alias, path := range entries {
		match := storeMediaTarget.FindStringSubmatch(path)
		if !storeMediaAlias.MatchString(alias) || match == nil {
			return nil, errors.New("invalid embedded catalog media entry")
		}
		info, err := fs.Stat(store, path)
		if err != nil || !info.Mode().IsRegular() || info.Size() == 0 {
			return nil, errors.New("embedded catalog media file missing")
		}
		files[alias] = storeMediaFile{path: path, etag: `"` + match[1] + `"`}
	}
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		asset, ok := files[r.URL.Path]
		if !ok {
			http.NotFound(w, r)
			return
		}
		file, err := store.Open(asset.path)
		if err != nil {
			http.NotFound(w, r)
			return
		}
		defer file.Close()
		content, ok := file.(io.ReadSeeker)
		if !ok {
			http.Error(w, "Media unavailable", http.StatusInternalServerError)
			return
		}
		info, err := file.Stat()
		if err != nil {
			http.Error(w, "Media unavailable", http.StatusInternalServerError)
			return
		}
		w.Header().Set("Content-Type", "image/webp")
		w.Header().Set("X-Content-Type-Options", "nosniff")
		w.Header().Set("Cache-Control", "public, no-cache") // The public URL does not contain a revision.
		w.Header().Set("ETag", asset.etag)
		http.ServeContent(w, r, asset.path, info.ModTime(), content)
	}), nil
}
