// Package lp — тонкие сенсоры для контейнера сайта (T15). Только stdlib.
package lp

import (
	"crypto/rand"
	"fmt"
	"net/http"
)

// pixelGIF — 1x1 прозрачный GIF.
var pixelGIF = []byte{
	0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 0x01, 0x00, 0x01, 0x00, 0x80, 0x01,
	0x00, 0x00, 0x00, 0x00, 0xff, 0xff, 0xff, 0x21, 0xf9, 0x04, 0x01, 0x00,
	0x00, 0x00, 0x00, 0x2c, 0x00, 0x00, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00,
	0x00, 0x02, 0x02, 0x44, 0x01, 0x00, 0x3b,
}

func uuidString() string {
	var b [16]byte
	if _, err := rand.Read(b[:]); err != nil {
		return "00000000-0000-4000-8000-000000000000"
	}
	b[6] = (b[6] & 0x0f) | 0x40
	b[8] = (b[8] & 0x3f) | 0x80
	return fmt.Sprintf("%x-%x-%x-%x-%x", b[0:4], b[4:6], b[6:8], b[8:10], b[10:16])
}

// Pixel отдаёт 1x1 gif и ставит cookie lp_uid. Никакой сети наружу.
func Pixel(w http.ResponseWriter, r *http.Request) {
	if _, err := r.Cookie("lp_uid"); err != nil {
		http.SetCookie(w, &http.Cookie{
			Name:     "lp_uid",
			Value:    uuidString(),
			Path:     "/",
			MaxAge:   31536000,
			HttpOnly: false,
			SameSite: http.SameSiteLaxMode,
		})
	}
	w.Header().Set("Content-Type", "image/gif")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(http.StatusOK)
	_, _ = w.Write(pixelGIF)
}
