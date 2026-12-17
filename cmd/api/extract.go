package main

import (
	"bytes"
	"context"
	_ "embed"
	"encoding/json"
	"io"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"strings"
	"time"
)

//go:embed extract.py
var converter string

var extractionSlot = make(chan struct{}, 1)
var extensionPattern = regexp.MustCompile("^[a-z0-9]{0,12}$")

type extractionFailure struct {
	status  int
	message string
}

// runExtraction converts one uploaded file (document, spreadsheet or image)
// to the JSON table preview produced by extract.py. It is shared by the
// contacts import and the company-card requisites dropzone.
func runExtraction(ctx context.Context, data []byte, ext string) (json.RawMessage, *extractionFailure) {
	select {
	case extractionSlot <- struct{}{}:
		defer func() { <-extractionSlot }()
	default:
		return nil, &extractionFailure{429, "Идёт распознавание другого документа. Повторите через минуту"}
	}
	env := os.Getenv("CRM_IMPORT_ENV")
	if env == "" {
		env = ".venv-import"
	}
	env, err := filepath.Abs(env)
	if err != nil {
		return nil, &extractionFailure{500, "Проверьте CRM_IMPORT_ENV"}
	}
	ctx, cancel := context.WithTimeout(ctx, 2*time.Minute)
	defer cancel()
	aliases, _ := json.Marshal(columnAliases)
	cmd := exec.CommandContext(ctx, filepath.Join(env, "bin", "python"), "-I", "-B", "-c", converter, ext)
	cmd.Env = []string{"PATH=/usr/bin:/bin:/usr/local/bin:/opt/homebrew/bin", "LANG=en_US.UTF-8", "OMP_THREAD_LIMIT=1", "TESSDATA_PREFIX=" + env, "CRM_ALIASES=" + string(aliases)}
	cmd.Stdin = bytes.NewReader(data)
	output, err := cmd.Output()
	if ctx.Err() != nil {
		return nil, &extractionFailure{408, "Распознавание заняло больше двух минут. Разделите документ на части"}
	}
	if err != nil || !json.Valid(output) {
		if cmd.Process == nil {
			return nil, &extractionFailure{503, "Не настроено окружение импорта документов. Можно использовать CSV"}
		}
		return nil, &extractionFailure{422, "Не удалось прочитать файл. Проверьте формат и защиту паролем"}
	}
	var result struct{ Error string }
	if err := json.Unmarshal(output, &result); err != nil || result.Error != "" {
		message := result.Error
		if message == "" {
			message = "Не удалось прочитать файл"
		}
		return nil, &extractionFailure{422, message}
	}
	return json.RawMessage(output), nil
}

func sanitizeExtension(r *http.Request) string {
	ext := strings.ToLower(r.URL.Query().Get("ext"))
	if !extensionPattern.MatchString(ext) {
		return ""
	}
	return ext
}

// Convert once, before the dry run. The browser sends the reviewed table through
// the same validation, permission checks and transaction as a plain CSV.
func (app *application) extractContacts(w http.ResponseWriter, r *http.Request, user account) {
	if user.Role == "manager" {
		fail(w, 403, "Импорт доступен администратору")
		return
	}
	data, err := io.ReadAll(http.MaxBytesReader(w, r.Body, 12<<20))
	if err != nil {
		fail(w, 413, "Файл превышает лимит 12 МБ")
		return
	}
	if len(data) == 0 {
		fail(w, 400, "Файл пуст")
		return
	}
	output, failure := runExtraction(r.Context(), data, sanitizeExtension(r))
	if failure != nil {
		fail(w, failure.status, failure.message)
		return
	}
	respond(w, 200, output)
}
