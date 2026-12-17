package main

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"net/http"
	"strconv"
	"strings"
)

var dealStages = map[string]bool{
	"new": true, "qualified": true, "proposal_draft": true, "proposal_sent": true,
	"negotiation": true, "won": true, "lost": true,
}

var lossReasons = map[string]bool{
	"price": true, "budget": true, "competitor": true, "no_need": true,
	"no_response": true, "other": true,
}

func (app *application) validDealStage(ctx context.Context, stage string) bool {
	if dealStages[stage] {
		return true
	}
	var ok bool
	err := app.db.QueryRowContext(ctx, "SELECT EXISTS (SELECT 1 FROM jsonb_array_elements(value) AS item WHERE item->>'key'=$1) FROM crm.workspace_settings WHERE key='pipeline'", stage).Scan(&ok)
	return err == nil && ok
}

// dealStageTunnel reports whether a stage closes the deal. Built-in won/lost
// always close it; custom tunnels carry the tunnel flag in the pipeline.
func (app *application) dealStageTunnel(ctx context.Context, stage string) bool {
	if stage == "won" || stage == "lost" {
		return true
	}
	var raw json.RawMessage
	if err := app.db.QueryRowContext(ctx, "SELECT value FROM crm.workspace_settings WHERE key='pipeline'").Scan(&raw); err != nil {
		return false
	}
	var values []pipelineStage
	if json.Unmarshal(raw, &values) != nil {
		return false
	}
	return stageIsTunnel(values, stage)
}

func (app *application) changeStage(w http.ResponseWriter, r *http.Request, user account) {
	var input struct{ Expected, Stage, Reason, LossReason string }
	if !readJSON(w, r, &input) {
		return
	}
	id, err := strconv.ParseInt(r.PathValue("deal"), 10, 64)
	if err != nil || id < 1 {
		fail(w, 404, "Сделка не найдена")
		return
	}
	input.Reason = strings.TrimSpace(input.Reason)
	if !app.validDealStage(r.Context(), input.Expected) || !app.validDealStage(r.Context(), input.Stage) || input.Stage == input.Expected ||
		(input.Stage == "lost" && !lossReasons[input.LossReason]) ||
		(input.Stage != "lost" && input.LossReason != "") {
		fail(w, 400, "Проверьте этап и причину перехода")
		return
	}

	ctx := r.Context()
	tx, err := app.db.BeginTx(ctx, nil)
	if err != nil {
		fail(w, 500, "Ошибка смены этапа")
		return
	}
	defer tx.Rollback()
	var current string
	err = tx.QueryRowContext(ctx, `SELECT d.stage FROM crm.deals d JOIN crm.companies b ON b.id=d.company_id
		WHERE d.id=$1 AND d.archived_at IS NULL AND b.archived_at IS NULL AND ($2 OR d.owner_id=$3)
		FOR UPDATE OF d`, id, user.Role != "manager", user.ID).Scan(&current)
	if errors.Is(err, sql.ErrNoRows) {
		fail(w, 404, "Сделка не найдена")
		return
	}
	if err != nil {
		fail(w, 500, "Ошибка смены этапа")
		return
	}
	if current != input.Expected {
		fail(w, 409, "Этап уже изменился. Откройте сделку заново")
		return
	}
	var version string
	closed := app.dealStageTunnel(ctx, input.Stage)
	if err := tx.QueryRowContext(ctx, `UPDATE crm.deals SET stage=$2, loss_reason=nullif($3,''),
		closed_at=CASE WHEN $4 THEN coalesce(closed_at,now()) ELSE NULL END,
		updated_at=now() WHERE id=$1 RETURNING updated_at::text`, id, input.Stage, input.LossReason, closed).Scan(&version); err != nil {
		fail(w, 500, "Ошибка смены этапа")
		return
	}
	if input.Reason == "" && input.Stage == "lost" {
		input.Reason = input.LossReason
	}
	if _, err := tx.ExecContext(ctx, `INSERT INTO crm.deal_stage_changes
		(deal_id,actor_id,previous_stage,next_stage,reason) VALUES ($1,$2,$3,$4,$5)`,
		id, user.ID, current, input.Stage, input.Reason); err != nil {
		fail(w, 500, "Ошибка записи истории")
		return
	}
	if err := tx.Commit(); err != nil {
		fail(w, 500, "Ошибка смены этапа")
		return
	}
	respond(w, 200, map[string]any{"id": id, "version": version})
}

func (app *application) stageHistory(w http.ResponseWriter, r *http.Request, user account) {
	app.list(w, r, `SELECT coalesce(json_agg(result),'[]') FROM (
		SELECT h.id,h.previous_stage,h.next_stage,h.reason,h.created_at,u.email AS actor
		FROM crm.deal_stage_changes h JOIN crm.deals d ON d.id=h.deal_id
		JOIN crm.companies b ON b.id=d.company_id JOIN crm.users u ON u.id=h.actor_id
		WHERE d.id::text=$3 AND d.archived_at IS NULL AND b.archived_at IS NULL AND ($1 OR d.owner_id=$2)
		ORDER BY h.id DESC
	) result`, user.Role != "manager", user.ID, r.PathValue("deal"))
}
