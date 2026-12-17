package main

import (
	"encoding/json"
	"net/http"
	"regexp"
	"strings"
)

var stagePattern = regexp.MustCompile(`^[a-z][a-z0-9_]{0,39}$`)

// pipelineStage is a funnel column. Tunnel stages close a deal: their cards
// are not columns on the board but drop targets that appear while dragging.
// The built-in won/lost stages are always tunnels; custom tunnels are marked
// explicitly. The pointer keeps old payloads (without the flag) readable.
type pipelineStage struct {
	Key    string `json:"key"`
	Label  string `json:"label"`
	Tunnel *bool  `json:"tunnel,omitempty"`
}

func (stage pipelineStage) isTunnel() bool {
	if stage.Key == "won" || stage.Key == "lost" {
		return true
	}
	return stage.Tunnel != nil && *stage.Tunnel
}

func stageIsTunnel(values []pipelineStage, key string) bool {
	for _, stage := range values {
		if stage.Key == key {
			return stage.isTunnel()
		}
	}
	return false
}

func boolPointer(value bool) *bool { return &value }

func (app *application) workspaceSettings(w http.ResponseWriter, r *http.Request, user account) {
	key := r.PathValue("key")
	if key != "pipeline" && key != "store" {
		fail(w, 404, "Раздел не найден")
		return
	}
	if r.Method == "GET" {
		var raw json.RawMessage
		var version int64
		if err := app.db.QueryRowContext(r.Context(), "SELECT value,version FROM crm.workspace_settings WHERE key=$1", key).Scan(&raw, &version); err != nil {
			fail(w, 500, "Не удалось загрузить настройки")
			return
		}
		respond(w, 200, map[string]any{"value": raw, "version": version})
		return
	}
	if user.Role == "manager" {
		fail(w, 403, "Настройки доступны администратору")
		return
	}
	var input struct {
		Value     json.RawMessage
		Version   int64
		Transfers map[string]string
	}
	if !readJSON(w, r, &input) {
		return
	}
	if key == "pipeline" {
		var values []pipelineStage
		if json.Unmarshal(input.Value, &values) != nil || values == nil {
			fail(w, 400, "Некорректная воронка")
			return
		}
		if len(values) < 3 || len(values) > 24 {
			fail(w, 400, "Нужно от 3 до 24 этапов")
			return
		}
		var previous json.RawMessage
		if err := app.db.QueryRowContext(r.Context(), "SELECT value FROM crm.workspace_settings WHERE key='pipeline'").Scan(&previous); err != nil {
			fail(w, 500, "Не удалось загрузить текущую воронку")
			return
		}
		var old []pipelineStage
		if json.Unmarshal(previous, &old) != nil {
			fail(w, 500, "Некорректная текущая воронка")
			return
		}
		oldKinds := make(map[string]bool, len(old))
		for _, stage := range old {
			oldKinds[stage.Key] = stage.isTunnel()
		}
		seen := map[string]bool{}
		tunnels := 0
		for _, stage := range values {
			if len(stage.Key) > 40 || !stagePattern.MatchString(stage.Key) || seen[stage.Key] || strings.TrimSpace(stage.Label) == "" || len(stage.Label) > 150 {
				fail(w, 400, "Проверьте названия этапов")
				return
			}
			// The kind of an existing stage cannot flip: open deals would
			// silently become closed (or the other way round).
			if kind, ok := oldKinds[stage.Key]; ok && kind != stage.isTunnel() {
				fail(w, 400, "Тип этапа нельзя изменить. Создайте новый этап или туннель")
				return
			}
			seen[stage.Key] = true
			if stage.isTunnel() {
				tunnels++
			}
		}
		for _, required := range []string{"new", "won", "lost"} {
			if !seen[required] {
				fail(w, 400, "Этапы Новый, Выиграна и Закрыта с отказом обязательны")
				return
			}
		}
		for _, stage := range values {
			if stage.Key == "new" && stage.isTunnel() {
				fail(w, 400, "Новый контакт не может быть туннелем")
				return
			}
		}
		if tunnels < 2 || tunnels > 6 {
			fail(w, 400, "Нужно от 2 до 6 туннелей")
			return
		}
		removed := []string{}
		for _, stage := range old {
			if !seen[stage.Key] {
				removed = append(removed, stage.Key)
			}
		}
		for _, source := range removed {
			if source == "new" || source == "won" || source == "lost" {
				fail(w, 400, "Системные этапы нельзя удалить")
				return
			}
			destination := input.Transfers[source]
			if destination == "" {
				fail(w, 409, "Выберите этап для сделок удаляемого этапа")
				return
			}
			if !seen[destination] || stageIsTunnel(values, destination) {
				fail(w, 400, "Для переноса выберите действующий этап в работе")
				return
			}
		}
		// Persist the flag explicitly so stage classification never depends
		// on which client wrote the pipeline.
		for index := range values {
			values[index].Tunnel = boolPointer(values[index].isTunnel())
		}
		normalized, err := json.Marshal(values)
		if err != nil {
			fail(w, 500, "Не удалось сохранить воронку")
			return
		}
		input.Value = normalized
	}
	tx, err := app.db.BeginTx(r.Context(), nil)
	if err != nil {
		fail(w, 500, "Не удалось сохранить настройки")
		return
	}
	defer tx.Rollback()
	if key == "pipeline" {
		var values []pipelineStage
		var previous []pipelineStage
		_ = json.Unmarshal(input.Value, &values)
		var raw json.RawMessage
		_ = tx.QueryRowContext(r.Context(), "SELECT value FROM crm.workspace_settings WHERE key='pipeline' FOR UPDATE").Scan(&raw)
		_ = json.Unmarshal(raw, &previous)
		kept := map[string]bool{}
		for _, stage := range values {
			kept[stage.Key] = true
		}
		for _, stage := range previous {
			if kept[stage.Key] {
				continue
			}
			// Deals of a removed stage always move to an open stage, so a
			// closed deal reopens and drops its loss reason.
			if _, err := tx.ExecContext(r.Context(), `WITH moved AS (
				UPDATE crm.deals SET stage=$2,closed_at=NULL,loss_reason=NULL,updated_at=now() WHERE stage=$1 AND archived_at IS NULL RETURNING id
			) INSERT INTO crm.deal_stage_changes(deal_id,actor_id,previous_stage,next_stage,reason)
			SELECT id,$3,$1,$2,'' FROM moved`, stage.Key, input.Transfers[stage.Key], user.ID); err != nil {
				fail(w, 500, "Не удалось перенести сделки удаляемого этапа")
				return
			}
		}
	}
	result, err := tx.ExecContext(r.Context(), "UPDATE crm.workspace_settings SET value=$2,version=version+1 WHERE key=$1 AND version=$3", key, []byte(input.Value), input.Version)
	if err != nil {
		fail(w, 500, "Не удалось сохранить настройки")
		return
	}
	count, _ := result.RowsAffected()
	if count == 0 {
		fail(w, 409, "Настройки изменились. Откройте раздел заново")
		return
	}
	if err := tx.Commit(); err != nil {
		fail(w, 500, "Не удалось сохранить настройки")
		return
	}
	respond(w, 200, map[string]any{"version": input.Version + 1})
}

func (app *application) publicStore(w http.ResponseWriter, r *http.Request) {
	var settings struct {
		Title       string `json:"title"`
		Description string `json:"description"`
		Products    map[string]struct {
			Name   string            `json:"name"`
			Hidden bool              `json:"hidden"`
			Specs  map[string]string `json:"specs"`
		} `json:"products"`
	}
	var raw []byte
	if err := app.db.QueryRowContext(r.Context(), "SELECT value FROM crm.workspace_settings WHERE key='store'").Scan(&raw); err != nil {
		fail(w, 500, "Каталог временно недоступен")
		return
	}
	if json.Unmarshal(raw, &settings) != nil {
		fail(w, 500, "Ошибка настроек магазина")
		return
	}
	if r.URL.Path == "/store/content.json" {
		respond(w, 200, settings)
		return
	}
	data, err := web.ReadFile("web/store/catalog.json")
	if err != nil {
		fail(w, 500, "Каталог недоступен")
		return
	}
	var catalog map[string]any
	if json.Unmarshal(data, &catalog) != nil {
		fail(w, 500, "Ошибка каталога")
		return
	}
	items := []any{}
	counts := map[string]int{}
	for _, value := range catalog["items"].([]any) {
		item := value.(map[string]any)
		patch, ok := settings.Products[item["id"].(string)]
		if ok {
			if patch.Hidden {
				continue
			}
			if patch.Name != "" {
				item["name"] = patch.Name
			}
			if patch.Specs != nil {
				item["specs"] = patch.Specs
			}
		}
		items = append(items, item)
		counts[item["category"].(string)]++
	}
	catalog["items"] = items
	for _, value := range catalog["categories"].([]any) {
		category := value.(map[string]any)
		category["count"] = counts[category["id"].(string)]
	}
	respond(w, 200, catalog)
}
