package lp

import (
	"encoding/json"
	"net/http"
)

// Handler собирает маршруты сенсоров: /lp/pixel.gif, /lp/lead, /lp/config.json, /lp/swap.js, /lp/call.
func Handler(cfg Cfg) http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("/lp/pixel.gif", Pixel)
	mux.HandleFunc("/lp/pixel", Pixel)
	mux.HandleFunc("/lp/lead", Lead(cfg))
	mux.HandleFunc("/lp/config.json", ConfigJSON(cfg))
	mux.HandleFunc("/lp/swap.js", Swapper)
	mux.HandleFunc("/lp/call", func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusNoContent)
	})
	return mux
}

// ConfigJSON отдаёт конфиг для swap.js.
func ConfigJSON(cfg Cfg) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		phone := cfg.Phone
		if phone == "" {
			phone = cfg.TrackNumber
		}
		w.Header().Set("Content-Type", "application/json; charset=utf-8")
		w.Header().Set("Cache-Control", "no-store")
		_ = json.NewEncoder(w).Encode(map[string]string{
			"phone":        phone,
			"pixel_url":    "/lp/pixel.gif",
			"swap_js":      "/lp/swap.js",
			"px_script":    cfg.PXScriptURL,
			"track_number": cfg.TrackNumber,
		})
	}
}

// Swapper отдаёт swap.js.
func Swapper(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Content-Type", "application/javascript; charset=utf-8")
	w.Header().Set("Cache-Control", "public, max-age=300")
	_, _ = w.Write([]byte(swapJS))
}
