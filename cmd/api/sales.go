package main

import (
	"database/sql"
	"encoding/json"
	"errors"
	"net/http"
	"strconv"
	"strings"
	"time"
	"unicode"
)

func (app *application) list(w http.ResponseWriter, r *http.Request, query string, args ...any) {
	var raw []byte
	if err := app.db.QueryRowContext(r.Context(), query, args...).Scan(&raw); err != nil {
		fail(w, 500, "Ошибка чтения данных")
		return
	}
	respond(w, 200, json.RawMessage(raw))
}

func (app *application) contacts(w http.ResponseWriter, r *http.Request, user account) {
	offset, err := strconv.Atoi(r.URL.Query().Get("offset"))
	if err != nil || offset < 0 {
		offset = 0
	}
	query := strings.TrimSpace(r.URL.Query().Get("q"))
	phone := strings.Map(func(ch rune) rune {
		if ch >= '0' && ch <= '9' {
			return ch
		}
		return -1
	}, query)
	if strings.IndexFunc(query, unicode.IsLetter) >= 0 {
		phone = ""
	}
	if len(phone) == 11 && phone[0] == '8' {
		phone = "7" + phone[1:]
	}
	app.list(w, r, `SELECT coalesce(json_agg(result),'[]') FROM (
		SELECT count(*) OVER () AS total,c.id,c.name,c.position,c.company_id,b.name AS company,b.inn,b.details,b.phones AS company_phones,b.region,b.owner_id AS company_owner_id,b.updated_at AS company_version,(SELECT email FROM crm.users WHERE id=b.owner_id) AS company_owner,c.email,c.source,c.do_not_call,c.updated_at AS version,c.owner_id,(SELECT email FROM crm.users WHERE id=c.owner_id) AS owner,
			ARRAY(SELECT p.original_number FROM crm.contact_phones p WHERE p.contact_id=c.id ORDER BY p.normalized_number) AS original_phones, ARRAY(SELECT p.normalized_number || CASE WHEN p.extension='' THEN '' ELSE ' доб. '||p.extension END FROM crm.contact_phones p WHERE p.contact_id=c.id ORDER BY p.normalized_number) AS phones
		FROM crm.contacts c LEFT JOIN crm.companies b ON b.id=c.company_id
		WHERE c.archived_at IS NULL AND (b.id IS NULL OR b.archived_at IS NULL)
			AND ($1 OR c.id IN (SELECT contact_id FROM crm.contact_access WHERE owner_id=$2)) AND ($5='' OR c.id::text=$5)
			AND ($7='' OR ($7='available' AND NOT c.do_not_call) OR ($7='blocked' AND c.do_not_call)
				OR ($7='independent' AND c.company_id IS NULL))
			AND ($3='' OR strpos(crm.search_text(c.email),$3)>0 OR strpos(crm.search_text(c.name),$3)>0 OR strpos(crm.search_text(b.name),$3)>0
				OR strpos(b.inn,$3)>0 OR ($4<>'' AND EXISTS (
					SELECT 1 FROM crm.contact_phones p WHERE p.contact_id=c.id AND strpos(p.normalized_number,$4)>0))
				OR EXISTS (SELECT 1 FROM crm.deals d WHERE d.primary_contact_id=c.id
					AND d.archived_at IS NULL AND ($1 OR d.owner_id=$2) AND (strpos(crm.search_text(d.title),$3)>0 OR strpos(crm.search_text(d.equipment),$3)>0)))
		ORDER BY c.name,c.id LIMIT 100 OFFSET $6
	) result`, user.Role != "manager", user.ID, strings.ToLower(query), phone, r.URL.Query().Get("contact"), offset, r.URL.Query().Get("status"))
}

func (app *application) deals(w http.ResponseWriter, r *http.Request, user account) {
	app.list(w, r, `SELECT coalesce(json_agg(result),'[]') FROM (
		SELECT d.id,d.title,d.equipment,d.stage,d.loss_reason,d.primary_contact_id,b.name AS company,b.id AS company_id,b.inn,b.details,b.phones AS company_phones,b.region,b.owner_id AS company_owner_id,b.updated_at AS company_version,(SELECT email FROM crm.users WHERE id=b.owner_id) AS company_owner,
			c.name AS contact_name,c.position,c.email,c.do_not_call,c.owner_id AS contact_owner_id,c.updated_at AS contact_version,
			ARRAY(SELECT p.normalized_number || CASE WHEN p.extension='' THEN '' ELSE ' доб. '||p.extension END FROM crm.contact_phones p WHERE p.contact_id=c.id) AS phones,
			(SELECT count(*) FROM crm.calls a WHERE a.deal_id=d.id AND a.contact_id=c.id AND a.outcome='note') AS comments,
			(SELECT a.note FROM crm.calls a WHERE a.deal_id=d.id AND a.contact_id=c.id AND a.outcome='note' ORDER BY a.id DESC LIMIT 1) AS last_comment,
			(SELECT string_agg(a.note,' ') FROM crm.calls a WHERE a.deal_id=d.id AND a.contact_id=c.id) AS activity_text,
			d.owner_id,d.amount_rub::text AS amount,d.updated_at AS version,u.email AS owner,d.created_at,
			(SELECT min(t.due_on) FROM crm.callbacks t JOIN crm.contacts tc ON tc.id=t.contact_id
				WHERE t.deal_id=d.id AND t.status='open' AND tc.archived_at IS NULL
				AND ($1 OR t.owner_id=$2)) AS next_call
		FROM crm.deals d JOIN crm.companies b ON b.id=d.company_id LEFT JOIN crm.users u ON u.id=d.owner_id
		JOIN crm.contacts c ON c.id=d.primary_contact_id AND c.company_id=b.id
		WHERE c.archived_at IS NULL AND d.archived_at IS NULL AND b.archived_at IS NULL AND ($1 OR d.owner_id=$2)
			AND ($3='' OR d.primary_contact_id::text=$3 OR EXISTS (SELECT 1 FROM crm.deal_contacts dc WHERE dc.deal_id=d.id AND dc.contact_id::text=$3))
		ORDER BY d.updated_at DESC,d.id DESC
	) result`, user.Role != "manager", user.ID, r.URL.Query().Get("contact"))
}

func (app *application) callbacks(w http.ResponseWriter, r *http.Request, user account) {
	today, err := time.Parse("2006-01-02", r.URL.Query().Get("today"))
	if err != nil {
		fail(w, 400, "Укажите текущую дату")
		return
	}
	app.list(w, r, `SELECT coalesce(json_agg(result),'[]') FROM (
		SELECT t.id,t.contact_id,t.deal_id,t.due_on,c.name,c.do_not_call,d.title,b.name AS company,d.equipment,
			(SELECT p.normalized_number FROM crm.contact_phones p WHERE p.contact_id=c.id ORDER BY p.normalized_number LIMIT 1) AS phone
		FROM crm.callbacks t JOIN crm.contacts c ON c.id=t.contact_id LEFT JOIN crm.deals d ON d.id=t.deal_id
		LEFT JOIN crm.companies b ON b.id=c.company_id
		WHERE b.archived_at IS NULL AND t.status='open' AND ($4 OR t.due_on<=$3) AND ($5='' OR c.id::text=$5) AND c.archived_at IS NULL AND d.archived_at IS NULL
			AND ($1 OR (t.owner_id=$2 AND ((d.id IS NULL AND c.owner_id=$2) OR d.owner_id=$2)))
		ORDER BY t.due_on,t.id
	) result`, user.Role != "manager", user.ID, today, r.URL.Query().Get("future") == "1", r.URL.Query().Get("contact"))
}

func (app *application) saveCall(w http.ResponseWriter, r *http.Request, user account) {
	var input struct {
		ContactID int64
		DealID    *int64
		Outcome   string
		Note      string
		DueOn     string
		Block     bool
	}
	if !readJSON(w, r, &input) {
		return
	}
	switch input.Outcome {
	case "agreed", "no_date", "unanswered", "declined", "note", "scheduled":
	default:
		fail(w, 400, "Выберите исход звонка")
		return
	}
	var due *time.Time
	if input.DueOn != "" {
		date, err := time.Parse("2006-01-02", input.DueOn)
		if err != nil || date.Year() < 2000 {
			fail(w, 400, "Некорректная дата перезвона")
			return
		}
		due = &date
	}
	if input.Outcome == "note" && strings.TrimSpace(input.Note) == "" {
		fail(w, 400, "Введите заметку")
		return
	}
	if input.Block && input.Outcome != "declined" {
		fail(w, 400, "Проверьте исход звонка")
		return
	}
	if (input.Outcome == "agreed" || input.Outcome == "scheduled") && due == nil || (input.Outcome == "declined" || input.Outcome == "note") && due != nil {
		fail(w, 400, "Дата перезвона не соответствует исходу звонка")
		return
	}

	ctx := r.Context()
	tx, err := app.db.BeginTx(ctx, nil)
	if err != nil {
		fail(w, 500, "Ошибка записи звонка")
		return
	}
	defer tx.Rollback()
	var blocked bool
	err = tx.QueryRowContext(ctx, `SELECT do_not_call FROM crm.contacts
		WHERE id=$1 AND archived_at IS NULL AND ($2 OR owner_id=$3 OR EXISTS (SELECT 1 FROM crm.deals d WHERE d.id=$4 AND d.primary_contact_id=$1 AND d.archived_at IS NULL AND d.owner_id=$3))
			AND (company_id IS NULL OR EXISTS (SELECT 1 FROM crm.companies b WHERE b.id=crm.contacts.company_id AND b.archived_at IS NULL)) FOR UPDATE`,
		input.ContactID, user.Role != "manager", user.ID, input.DealID).Scan(&blocked)
	if errors.Is(err, sql.ErrNoRows) {
		fail(w, 404, "Контакт не найден")
		return
	}
	if err != nil {
		fail(w, 500, "Ошибка записи звонка")
		return
	}
	if blocked && due != nil {
		fail(w, 409, "У контакта установлена пометка «не беспокоить»")
		return
	}

	if input.DealID != nil {
		var closed bool
		err := tx.QueryRowContext(ctx, `SELECT d.closed_at IS NOT NULL FROM crm.deals d
			WHERE d.id=$1 AND d.archived_at IS NULL AND ($3 OR d.owner_id=$4)
				AND (d.primary_contact_id=$2 OR EXISTS (
					SELECT 1 FROM crm.deal_contacts dc WHERE dc.deal_id=d.id AND dc.contact_id=$2))
			FOR UPDATE`, *input.DealID, input.ContactID, user.Role != "manager", user.ID).Scan(&closed)
		if errors.Is(err, sql.ErrNoRows) {
			fail(w, 404, "Сделка не найдена")
			return
		}
		if err != nil {
			fail(w, 500, "Ошибка записи звонка")
			return
		}
		if due != nil && closed {
			fail(w, 409, "Сделка закрыта")
			return
		}
	}
	if input.Block {
		if _, err := tx.ExecContext(ctx, "UPDATE crm.contacts SET do_not_call=true,updated_at=clock_timestamp() WHERE id=$1", input.ContactID); err != nil {
			fail(w, 500, "Не удалось обновить контакт")
			return
		}
	}
	if input.Outcome == "declined" {
		if _, err := tx.ExecContext(ctx, `UPDATE crm.callbacks SET status='cancelled' WHERE contact_id=$1 AND deal_id IS NOT DISTINCT FROM $2
			AND status='open' AND ($3 OR owner_id=$4)`, input.ContactID, input.DealID, user.Role != "manager", user.ID); err != nil {
			fail(w, 500, "Ошибка отмены перезвона")
			return
		}
	}
	var id int64
	if err := tx.QueryRowContext(ctx, `INSERT INTO crm.calls(contact_id,deal_id,actor_id,outcome,note,due_on)
		VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`, input.ContactID, input.DealID, user.ID, input.Outcome, input.Note, due).Scan(&id); err != nil {
		fail(w, 500, "Ошибка записи звонка")
		return
	}
	if due != nil {
		if _, err := tx.ExecContext(ctx, `INSERT INTO crm.callbacks(contact_id,deal_id,owner_id,due_on)
			VALUES ($1,$2,$3,$4) ON CONFLICT (contact_id,(coalesce(deal_id,0))) WHERE status='open'
			DO UPDATE SET due_on=EXCLUDED.due_on`, input.ContactID, input.DealID, user.ID, *due); err != nil {
			fail(w, 500, "Ошибка записи перезвона")
			return
		}
	}
	if err := tx.Commit(); err != nil {
		fail(w, 500, "Ошибка записи звонка")
		return
	}
	respond(w, 201, map[string]int64{"id": id})
}

func (app *application) history(w http.ResponseWriter, r *http.Request, user account) {
	app.list(w, r, `SELECT coalesce(json_agg(result),'[]') FROM (
		SELECT a.id,a.created_at,a.outcome,a.note,a.due_on,d.title,u.email AS actor FROM crm.calls a
		JOIN crm.users u ON u.id=a.actor_id
		JOIN crm.contacts c ON c.id=a.contact_id LEFT JOIN crm.deals d ON d.id=a.deal_id
		WHERE c.id::text=$3 AND c.archived_at IS NULL AND d.archived_at IS NULL
			AND ($1 OR ((c.owner_id=$2 AND d.id IS NULL) OR d.owner_id=$2))
			AND ($4='' OR d.id::text=$4 OR (a.deal_id IS NULL AND EXISTS (
				SELECT 1 FROM crm.deals prior WHERE prior.id::text=$4 AND prior.primary_contact_id=c.id
				AND prior.archived_at IS NULL AND ($1 OR prior.owner_id=$2) AND a.created_at<prior.created_at)))
		ORDER BY a.created_at DESC,a.id DESC
	) result`, user.Role != "manager", user.ID, r.PathValue("contact"), r.URL.Query().Get("deal"))
}

func (app *application) finishCallback(w http.ResponseWriter, r *http.Request, user account) {
	var input struct{ Status string }
	if !readJSON(w, r, &input) {
		return
	}
	if input.Status != "done" && input.Status != "cancelled" {
		fail(w, 400, "Выберите завершение или отмену задачи")
		return
	}
	result, err := app.db.ExecContext(r.Context(), `UPDATE crm.callbacks t SET status=$1
		FROM crm.contacts c WHERE t.id::text=$2 AND t.contact_id=c.id AND t.status='open'
			AND c.archived_at IS NULL AND ($3 OR (t.owner_id=$4 AND (c.owner_id=$4 OR t.deal_id IS NOT NULL)))
			AND (t.deal_id IS NULL OR EXISTS (SELECT 1 FROM crm.deals d WHERE d.id=t.deal_id
				AND d.archived_at IS NULL AND ($3 OR d.owner_id=$4)))`,
		input.Status, r.PathValue("callback"), user.Role != "manager", user.ID)
	if err != nil {
		fail(w, 500, "Ошибка изменения задачи")
		return
	}
	count, err := result.RowsAffected()
	if err != nil {
		fail(w, 500, "Ошибка изменения задачи")
		return
	}
	if count != 1 {
		fail(w, 404, "Открытая задача не найдена")
		return
	}
	w.WriteHeader(204)
}

// The directory is scoped to the signed-in user before the browser builds its search index.
// Companies without any visible contacts are separate records, never placeholder people.
func (app *application) directory(w http.ResponseWriter, r *http.Request, user account) {
	app.list(w, r, `WITH visible_contacts AS (
		SELECT * FROM crm.contacts WHERE archived_at IS NULL AND ($1 OR id IN (SELECT contact_id FROM crm.contact_access WHERE owner_id=$2))
	), activity AS (
		SELECT a.contact_id,string_agg(concat_ws(' ',a.note,a.due_on,a.created_at::date),' ') AS notes
		FROM crm.calls a LEFT JOIN crm.deals d ON d.id=a.deal_id
		WHERE (a.deal_id IS NULL AND ($1 OR EXISTS(SELECT 1 FROM visible_contacts c WHERE c.id=a.contact_id AND c.owner_id=$2))) OR (d.archived_at IS NULL AND ($1 OR d.owner_id=$2))
		GROUP BY a.contact_id
	), sales AS (
		SELECT d.primary_contact_id,string_agg(concat_ws(' ',d.title,d.equipment,d.amount_rub,d.stage,d.loss_reason,u.email),' ') AS terms
		FROM crm.deals d LEFT JOIN crm.users u ON u.id=d.owner_id
		WHERE d.archived_at IS NULL AND ($1 OR d.owner_id=$2) GROUP BY d.primary_contact_id
	), numbers AS (
		SELECT contact_id,array_agg(normalized_number || CASE WHEN extension='' THEN '' ELSE ' доб. '||extension END ORDER BY normalized_number) AS phones
		FROM crm.contact_phones GROUP BY contact_id
	)
	SELECT coalesce(json_agg(result),'[]') FROM (
		SELECT c.id,c.name,c.position,c.email,c.do_not_call,coalesce(c.source,b.source) AS source,
			b.id AS company_id,b.name AS company,b.inn,b.region,b.details,b.phones AS company_phones,b.owner_id AS company_owner_id,b.updated_at AS company_version,(SELECT email FROM crm.users WHERE id=b.owner_id) AS company_owner,
			coalesce(n.phones,'{}') AS phones,a.notes,s.terms,u.email AS owner
		FROM visible_contacts c FULL JOIN crm.companies b ON b.id=c.company_id
		LEFT JOIN numbers n ON n.contact_id=c.id LEFT JOIN activity a ON a.contact_id=c.id
		LEFT JOIN sales s ON s.primary_contact_id=c.id LEFT JOIN crm.users u ON u.id=coalesce(c.owner_id,b.owner_id)
		WHERE b.archived_at IS NULL AND (c.id IS NOT NULL OR $1 OR b.owner_id=$2)
	) result`, user.Role != "manager", user.ID)
}
