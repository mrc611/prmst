//go:build ignore

package main

import (
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"net/http"
	"regexp"
	"strings"
)

var storePathSegment = regexp.MustCompile(`^[a-z0-9]+(-[a-z0-9]+)*$`)

func newStoreDocumentHandler(store fs.FS) (http.HandlerFunc, error) {
	var catalog struct {
		Categories []struct{ ID string }
		Items      []struct{ ID, Category string }
	}
	data, err := fs.ReadFile(store, "catalog.json")
	if errors.Is(err, fs.ErrNotExist) {
		return http.NotFound, nil // A CRM-only local build has no embedded storefront.
	}
	if err != nil {
		return nil, err
	}
	if err := json.Unmarshal(data, &catalog); err != nil {
		return nil, err
	}
	paths := map[string]bool{"/catalog": true, "/about": true}
	for _, slug := range []string{"privacy", "consent", "cookie", "terms", "offer", "marketing", "requisites"} {
		paths["/legal/"+slug] = true
	}
	for _, category := range catalog.Categories {
		if !storePathSegment.MatchString(category.ID) {
			return nil, fmt.Errorf("invalid category slug %q", category.ID)
		}
		paths["/catalog/"+category.ID] = true
	}
	for _, item := range catalog.Items {
		category := "/catalog/" + item.Category
		if !paths[category] || !storePathSegment.MatchString(item.ID) {
			return nil, fmt.Errorf("invalid path for catalog item %q", item.ID)
		}
		paths[category+"/"+item.ID] = true
	}
	return func(w http.ResponseWriter, r *http.Request) {
		path := strings.TrimSuffix(r.URL.Path, "/")
		if !paths[path] {
			http.NotFound(w, r)
			return
		}
		if path != r.URL.EscapedPath() {
			target := path
			if r.URL.RawQuery != "" {
				target += "?" + r.URL.RawQuery
			}
			http.Redirect(w, r, target, http.StatusMovedPermanently)
			return
		}
		w.Header().Set("Cache-Control", "no-cache")
		http.ServeFileFS(w, r, store, "index.html")
	}, nil
}
