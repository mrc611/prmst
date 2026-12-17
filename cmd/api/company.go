package main

import (
	"context"
	"database/sql"
	"encoding/json"
	"net/http"
	"strconv"
	"strings"
)

func (app *application) assignees(w http.ResponseWriter, r *http.Request, user account) {
	app.list(w, r, `SELECT coalesce(json_agg(result),'[]') FROM (SELECT id,email FROM crm.users WHERE active AND ($1 OR id=$2) ORDER BY email) result`, user.Role != "manager", user.ID)
}

func (app *application) owner(ctx context.Context, user account, requested int64) (int64, bool) {
	if requested == 0 || requested == user.ID {
		return user.ID, true
	}
	if user.Role == "manager" {
		return 0, false
	}
	var active bool
	err := app.db.QueryRowContext(ctx, "SELECT active FROM crm.users WHERE id=$1", requested).Scan(&active)
	return requested, err == nil && active
}

func (app *application) assign(w http.ResponseWriter, r *http.Request, user account) {
	if user.Role == "manager" {
		fail(w, 403, "Назначение доступно администратору")
		return
	}
	var input struct {
		OwnerID int64
		Version string
	}
	if !readJSON(w, r, &input) {
		return
	}
	ctx := r.Context()
	owner, ok := app.owner(ctx, user, input.OwnerID)
	if !ok || input.OwnerID == 0 {
		fail(w, 400, "Укажите действующего сотрудника")
		return
	}
	kind := r.PathValue("kind")
	table := map[string]string{"companies": "crm.companies", "contacts": "crm.contacts", "deals": "crm.deals"}[kind]
	if table == "" {
		fail(w, 404, "Запись не найдена")
		return
	}
	tx, err := app.db.BeginTx(ctx, nil)
	if err != nil {
		fail(w, 500, "Ошибка назначения")
		return
	}
	defer tx.Rollback()
	var id int64
	var version string
	err = tx.QueryRowContext(ctx, "UPDATE "+table+" SET owner_id=$1,updated_at=clock_timestamp() WHERE id::text=$2 AND archived_at IS NULL AND updated_at=$3::text::timestamptz RETURNING id, updated_at::text", owner, r.PathValue("id"), input.Version).Scan(&id, &version)
	if err != nil {
		fail(w, 409, "Запись изменилась. Откройте её заново")
		return
	}
	if kind == "contacts" || kind == "deals" {
		_, err = tx.ExecContext(ctx, `UPDATE crm.callbacks SET owner_id=$1 WHERE status='open' AND
    (($2='contacts' AND contact_id=$3 AND deal_id IS NULL) OR ($2='deals' AND deal_id=$3))`, owner, kind, id)
		if err != nil {
			fail(w, 500, "Ошибка переноса перезвонов")
			return
		}
	}
	action := "assign " + kind + "/" + strconv.FormatInt(id, 10) + " to " + strconv.FormatInt(owner, 10)
	if _, err = tx.ExecContext(ctx, "INSERT INTO crm.audit(actor_id,action) VALUES($1,$2)", user.ID, action); err != nil || tx.Commit() != nil {
		fail(w, 500, "Ошибка назначения")
		return
	}
	respond(w, 200, map[string]any{"id": id, "version": version})
}

func (app *application) saveCompany(w http.ResponseWriter, r *http.Request, user account) {
	var input struct {
		Name, INN, Version string
		Phones             []string
		Details            map[string]string
		OwnerID            int64
	}
	if !readJSON(w, r, &input) {
		return
	}
	input.Name = strings.TrimSpace(input.Name)
	input.INN = strings.TrimSpace(input.INN)
	if input.Name == "" || (input.INN != "" && !validTaxID(input.INN)) {
		fail(w, 400, "Проверьте название и ИНН компании")
		return
	}
	for _, phone := range input.Phones {
		if normalizedPhone(phone) == "" {
			fail(w, 400, "Проверьте телефоны компании")
			return
		}
	}
	if input.Details == nil {
		input.Details = map[string]string{}
	}
	for k, v := range input.Details {
		if strings.TrimSpace(v) == "" {
			delete(input.Details, k)
		}
	}
	details, _ := json.Marshal(input.Details)
	ctx := r.Context()
	var id int64
	var version string
	var err error
	if r.PathValue("company") == "" {
		owner, ok := app.owner(ctx, user, input.OwnerID)
		if !ok {
			fail(w, 403, "Проверьте ответственного")
			return
		}
		err = app.db.QueryRowContext(ctx, `INSERT INTO crm.companies(name,inn,original_inn,region,phones,details,owner_id,source)
    VALUES($1,nullif($2,''),nullif($2,''),nullif($3,''),coalesce($4::text[],'{}'),$5::jsonb,$6,'manual') RETURNING id, updated_at::text`,
			input.Name, input.INN, input.Details["region"], input.Phones, string(details), owner).Scan(&id, &version)
	} else {
		err = app.db.QueryRowContext(ctx, `UPDATE crm.companies SET name=$1,inn=nullif($2,''),region=nullif($3,''),phones=coalesce($4::text[],'{}'),details=$5::jsonb,updated_at=clock_timestamp()
     WHERE id::text=$6 AND archived_at IS NULL AND updated_at=$7::text::timestamptz AND ($8 OR owner_id=$9) RETURNING id, updated_at::text`,
			input.Name, input.INN, input.Details["region"], input.Phones, string(details), r.PathValue("company"), input.Version, user.Role != "manager", user.ID).Scan(&id, &version)
	}
	if err == sql.ErrNoRows {
		fail(w, 409, "Карточка изменилась или недоступна. Откройте её заново")
		return
	}
	if err != nil {
		fail(w, 409, "Компания не сохранена. Проверьте, нет ли другой компании с этим ИНН")
		return
	}
	respond(w, 200, map[string]any{"id": id, "version": version})
}
