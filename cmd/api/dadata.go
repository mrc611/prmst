package main

import (
	"bytes"
	"database/sql"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"os"
	"strings"
	"time"
)

const partyURL = "https://suggestions.dadata.ru/suggestions/api/4_1/rs/findById/party"

type party struct {
	Value string
	Data  struct {
		INN, KPP, OGRN, OKPO, Branch_type string
		Name                              struct {
			Full  string `json:"full_with_opf"`
			Short string `json:"short_with_opf"`
		}
		Management struct{ Name string }
		Address    struct {
			Value string
			Data  struct {
				City   string
				Region string `json:"region_with_type"`
			}
		}
	}
}

func partyFields(reader io.Reader, inn string) (map[string]string, error) {
	var response struct{ Suggestions []party }
	if err := json.NewDecoder(io.LimitReader(reader, 2<<20)).Decode(&response); err != nil || response.Suggestions == nil {
		return nil, errors.New("invalid response")
	}
	for _, p := range response.Suggestions {
		d := p.Data
		if d.INN != inn || d.Branch_type == "BRANCH" {
			continue
		}
		name := d.Name.Short
		if name == "" {
			name = p.Value
		}
		return map[string]string{"company": name, "legalName": d.Name.Full, "kpp": d.KPP, "ogrn": d.OGRN, "okpo": d.OKPO, "director": d.Management.Name, "legalAddress": d.Address.Value, "city": d.Address.Data.City, "region": d.Address.Data.Region}, nil
	}
	return map[string]string{}, nil
}

func (app *application) lookupParty(w http.ResponseWriter, r *http.Request, user account) {
	var input struct{ INN string }
	if !readJSON(w, r, &input) {
		return
	}
	inn := strings.TrimSpace(input.INN)
	if !validTaxID(inn) {
		fail(w, 400, "Проверьте контрольные цифры ИНН")
		return
	}
	ctx := r.Context()
	tx, err := app.db.BeginTx(ctx, nil)
	if err != nil {
		fail(w, 500, "Ошибка проверки кеша")
		return
	}
	defer tx.Rollback()
	// Concurrent requests for one company share the result, including misses.
	if _, err = tx.ExecContext(ctx, "SELECT pg_advisory_xact_lock(711,hashtext($1))", inn); err != nil {
		fail(w, 500, "Ошибка проверки кеша")
		return
	}
	var raw []byte
	err = tx.QueryRowContext(ctx, "SELECT fields FROM crm.party_cache WHERE inn=$1 AND expires_at>now()", inn).Scan(&raw)
	if err == nil {
		respond(w, 200, json.RawMessage(raw))
		return
	}
	if !errors.Is(err, sql.ErrNoRows) {
		fail(w, 500, "Ошибка проверки кеша")
		return
	}
	key := strings.TrimSpace(os.Getenv("CRM_DADATA_TOKEN"))
	if key == "" {
		fail(w, 503, "Не настроен токен DaData")
		return
	}
	body, _ := json.Marshal(map[string]string{"query": inn})
	req, _ := http.NewRequestWithContext(ctx, http.MethodPost, partyURL, bytes.NewReader(body))
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Accept", "application/json")
	req.Header.Set("Authorization", "Token "+key)
	client := http.Client{Timeout: 7 * time.Second, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	res, err := client.Do(req)
	if err != nil {
		fail(w, 502, "DaData недоступна")
		return
	}
	defer res.Body.Close()
	if res.StatusCode != 200 {
		fail(w, 502, "DaData отклонила запрос. Проверьте доступ и лимит")
		return
	}
	fields, err := partyFields(res.Body, inn)
	if err != nil {
		fail(w, 502, "Не удалось разобрать реквизиты")
		return
	}
	ttl := 30 * 24
	if len(fields) == 0 {
		ttl = 24
	}
	raw, _ = json.Marshal(fields)
	if _, err = tx.ExecContext(ctx, `INSERT INTO crm.party_cache(inn,fields,expires_at) VALUES($1,$2::jsonb,now()+$3*interval '1 hour')
   ON CONFLICT(inn) DO UPDATE SET fields=excluded.fields,expires_at=excluded.expires_at`, inn, string(raw), ttl); err != nil || tx.Commit() != nil {
		fail(w, 500, "Не удалось сохранить результат проверки")
		return
	}
	respond(w, 200, fields)
}
