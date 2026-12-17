package main

import (
	"database/sql"
	"errors"
	"net/http"
	"net/mail"
	"regexp"
	"strings"
)

var dealAmount = regexp.MustCompile(`^[0-9]{1,12}(\.[0-9]{1,2})?$`)

type contactInput struct {
	OwnerID                                             int64
	Phones                                              *[]string
	CompanyID                                           int64
	Name, Position, Email, Phone, Company, INN, Version string
	DoNotCall                                           bool
}

func (input *contactInput) validate() error {
	input.Name = strings.TrimSpace(input.Name)
	input.Email = strings.TrimSpace(input.Email)
	input.Company = strings.TrimSpace(input.Company)
	input.INN = strings.TrimSpace(input.INN)
	if input.Name == "" {
		return errors.New("Введите имя контакта")
	}
	if input.Email != "" {
		address, err := mail.ParseAddress(input.Email)
		if err != nil || address.Address != input.Email {
			return errors.New("Проверьте email")
		}
	}
	if input.INN != "" && (!validTaxID(input.INN) || input.Company == "") {
		return errors.New("Проверьте название компании и контрольные цифры ИНН")
	}
	if strings.TrimSpace(input.Phone) != "" && normalizedPhone(input.Phone) == "" {
		return errors.New("Проверьте номер телефона")
	}
	return nil
}

func (app *application) saveContact(w http.ResponseWriter, r *http.Request, user account) {
	var input contactInput
	if !readJSON(w, r, &input) {
		return
	}
	if err := input.validate(); err != nil {
		fail(w, 400, err.Error())
		return
	}
	ctx := r.Context()
	owner, ok := app.owner(ctx, user, input.OwnerID)
	if !ok {
		fail(w, 403, "Проверьте ответственного")
		return
	}
	tx, err := app.db.BeginTx(ctx, nil)
	if err != nil {
		fail(w, 500, "Ошибка записи контакта")
		return
	}
	defer tx.Rollback()
	var companyID sql.NullInt64
	var id int64
	edit := r.PathValue("contact") != ""
	if edit {
		err = tx.QueryRowContext(ctx, `SELECT c.id,c.company_id FROM crm.contacts c LEFT JOIN crm.companies b ON b.id=c.company_id
			WHERE c.id::text=$1 AND c.archived_at IS NULL AND b.archived_at IS NULL AND ($2 OR c.owner_id=$3)
			AND c.updated_at=$4::text::timestamptz FOR UPDATE OF c`, r.PathValue("contact"), user.Role != "manager", user.ID, input.Version).Scan(&id, &companyID)
		if err != nil {
			fail(w, 409, "Карточка изменилась или недоступна. Откройте её заново")
			return
		}
	}
	if input.CompanyID != 0 {
		if edit || input.Company != "" || input.INN != "" {
			fail(w, 400, "Укажите одну компанию")
			return
		}
		err = tx.QueryRowContext(ctx, `SELECT b.id FROM crm.companies b WHERE b.id=$1 AND b.archived_at IS NULL
			AND ($2 OR b.owner_id=$3 OR EXISTS (SELECT 1 FROM crm.contacts c WHERE c.company_id=b.id AND c.owner_id=$3 AND c.archived_at IS NULL)) FOR SHARE`,
			input.CompanyID, user.Role != "manager", user.ID).Scan(&companyID)
		if err != nil {
			fail(w, 404, "Компания недоступна")
			return
		}
	}
	if !companyID.Valid && input.Company != "" {
		err = tx.QueryRowContext(ctx, `INSERT INTO crm.companies(name,inn,original_inn,source,owner_id)
			VALUES ($1,nullif($2,''),nullif($2,''),'manual',$3) ON CONFLICT(inn) DO NOTHING RETURNING id`, input.Company, input.INN, user.ID).Scan(&companyID)
		if errors.Is(err, sql.ErrNoRows) {
			err = tx.QueryRowContext(ctx, `SELECT b.id FROM crm.companies b WHERE b.inn=$1 AND b.archived_at IS NULL
				AND crm.search_text(b.name)=crm.search_text($2) AND ($3 OR b.owner_id=$4 OR EXISTS (SELECT 1 FROM crm.contacts c WHERE c.company_id=b.id AND c.owner_id=$4 AND c.archived_at IS NULL))`, input.INN, input.Company, user.Role != "manager", user.ID).Scan(&companyID)
		}
		if err != nil {
			fail(w, 409, "Не удалось связать компанию. Проверьте ИНН, название и доступ")
			return
		}
	}
	var version string
	if edit {
		err = tx.QueryRowContext(ctx, `UPDATE crm.contacts SET name=$1,position=nullif($2,''),email=nullif($3,''),
			do_not_call=$4,company_id=$5,updated_at=clock_timestamp() WHERE id=$6 RETURNING updated_at::text`, input.Name, input.Position, input.Email, input.DoNotCall, companyID, id).Scan(&version)
	} else {
		err = tx.QueryRowContext(ctx, `INSERT INTO crm.contacts(company_id,name,position,email,owner_id,source,do_not_call)
			VALUES ($1,$2,$3,$4,$5,'manual',$6) RETURNING id`, companyID, input.Name, input.Position, input.Email, owner, input.DoNotCall).Scan(&id)
	}
	if err != nil {
		fail(w, 500, "Ошибка записи контакта")
		return
	}
	if edit && input.Phones != nil {
		if _, err = tx.ExecContext(ctx, "DELETE FROM crm.contact_phones WHERE contact_id=$1", id); err != nil {
			fail(w, 500, "Ошибка обновления телефонов")
			return
		}
		for _, value := range *input.Phones {
			phone := normalizedPhone(value)
			if phone == "" {
				fail(w, 400, "Проверьте номер телефона")
				return
			}
			ext := ""
			if match := extensionSuffix.FindStringSubmatch(value); match != nil {
				ext = match[1]
			}
			if _, err = tx.ExecContext(ctx, "INSERT INTO crm.contact_phones(contact_id,normalized_number,original_number,extension) VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING", id, phone, value, ext); err != nil {
				fail(w, 500, "Ошибка записи телефона")
				return
			}
		}
	}
	createPhones := []string{}
	if input.Phones != nil {
		createPhones = append(createPhones, *input.Phones...)
	}
	if strings.TrimSpace(input.Phone) != "" {
		createPhones = append(createPhones, input.Phone)
	}
	for _, value := range createPhones {
		phone := normalizedPhone(value)
		if phone == "" {
			if edit {
				continue
			}
			fail(w, 400, "Проверьте номер телефона")
			return
		}
		ext := ""
		if match := extensionSuffix.FindStringSubmatch(value); match != nil {
			ext = match[1]
		}
		if _, err = tx.ExecContext(ctx, `INSERT INTO crm.contact_phones(contact_id,normalized_number,original_number,extension)
			VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING`, id, phone, value, ext); err != nil {
			fail(w, 500, "Ошибка записи телефона")
			return
		}
	}
	if err := tx.Commit(); err != nil {
		fail(w, 500, "Ошибка сохранения контакта")
		return
	}
	if edit {
		respond(w, 200, map[string]any{"id": id, "version": version})
		return
	}
	respond(w, 201, map[string]int64{"id": id})
}

func (app *application) createDeal(w http.ResponseWriter, r *http.Request, user account) {
	var input struct {
		Stage       string
		OwnerID     int64
		ContactID   int64
		Company     string
		ContactName string
		Title       string
		Equipment   string
		Amount      string
	}
	if !readJSON(w, r, &input) {
		return
	}
	input.Title = strings.TrimSpace(input.Title)
	input.Company = strings.TrimSpace(input.Company)
	input.ContactName = strings.TrimSpace(input.ContactName)
	if input.Stage == "" {
		input.Stage = "new"
	}
	if !app.validDealStage(r.Context(), input.Stage) {
		fail(w, 400, "Неизвестный этап")
		return
	}
	// A deal created directly in a tunnel (the "Завершённые" view) is closed.
	closed := app.dealStageTunnel(r.Context(), input.Stage)
	if input.Title == "" {
		fail(w, 400, "Введите название сделки")
		return
	}
	if input.ContactID == 0 && (input.Company == "" || input.ContactName == "") {
		fail(w, 400, "Укажите название компании и контакт. Можно ввести новые значения")
		return
	}

	if input.Amount != "" && !dealAmount.MatchString(input.Amount) {
		fail(w, 400, "Проверьте сумму сделки")
		return
	}
	owner, ok := app.owner(r.Context(), user, input.OwnerID)
	if !ok {
		fail(w, 403, "Проверьте ответственного")
		return
	}
	ctx := r.Context()
	tx, err := app.db.BeginTx(ctx, nil)
	if err != nil {
		fail(w, 500, "Ошибка создания сделки")
		return
	}
	defer tx.Rollback()
	var companyID, contactID int64
	if input.ContactID != 0 {
		err = tx.QueryRowContext(ctx, `SELECT c.id,c.company_id FROM crm.contacts c JOIN crm.companies b ON b.id=c.company_id
			WHERE c.id=$1 AND c.archived_at IS NULL AND b.archived_at IS NULL AND ($2 OR c.id IN (SELECT contact_id FROM crm.contact_access WHERE owner_id=$3)) FOR SHARE OF c,b`, input.ContactID, user.Role != "manager", user.ID).Scan(&contactID, &companyID)
		if errors.Is(err, sql.ErrNoRows) {
			fail(w, 409, "Выбранный контакт недоступен")
			return
		}
		if err != nil {
			fail(w, 500, "Ошибка проверки контакта")
			return
		}
	} else {
		if _, err = tx.ExecContext(ctx, "SELECT pg_advisory_xact_lock(hashtext(crm.search_text($1)))", input.Company); err != nil {
			fail(w, 500, "Ошибка создания сделки")
			return
		}
		err = tx.QueryRowContext(ctx, `SELECT b.id FROM crm.companies b WHERE b.archived_at IS NULL
			AND crm.search_text(b.name)=crm.search_text($1)
			AND ($2 OR b.owner_id=$3 OR EXISTS (SELECT 1 FROM crm.contacts c WHERE c.company_id=b.id AND c.id IN (SELECT contact_id FROM crm.contact_access WHERE owner_id=$3)))
			ORDER BY b.id LIMIT 1 FOR SHARE OF b`, input.Company, user.Role != "manager", user.ID).Scan(&companyID)
		if errors.Is(err, sql.ErrNoRows) {
			err = tx.QueryRowContext(ctx, `INSERT INTO crm.companies(name,owner_id,source) VALUES($1,$2,'manual') RETURNING id`, input.Company, user.ID).Scan(&companyID)
		}
		if err != nil {
			fail(w, 500, "Не удалось найти или создать компанию")
			return
		}
		err = tx.QueryRowContext(ctx, `SELECT c.id FROM crm.contacts c WHERE c.company_id=$1 AND c.archived_at IS NULL
			AND crm.search_text(c.name)=crm.search_text($2)
			AND ($3 OR c.id IN (SELECT contact_id FROM crm.contact_access WHERE owner_id=$4))
			ORDER BY c.id LIMIT 1 FOR SHARE`, companyID, input.ContactName, user.Role != "manager", user.ID).Scan(&contactID)
		if errors.Is(err, sql.ErrNoRows) {
			err = tx.QueryRowContext(ctx, `INSERT INTO crm.contacts(company_id,name,owner_id,source) VALUES($1,$2,$3,'manual') RETURNING id`, companyID, input.ContactName, user.ID).Scan(&contactID)
		}
		if err != nil {
			fail(w, 500, "Не удалось найти или создать контакт")
			return
		}
	}
	var id int64
	err = tx.QueryRowContext(ctx, `INSERT INTO crm.deals (company_id,primary_contact_id,title,equipment,owner_id,amount_rub,stage,closed_at,loss_reason)
		VALUES($1,$2,$3,nullif($4,''),$5,nullif($6,'')::numeric,$7,CASE WHEN $8 THEN now() END,CASE WHEN $7='lost' THEN 'other' END) RETURNING id`, companyID, contactID, input.Title, input.Equipment, owner, input.Amount, input.Stage, closed).Scan(&id)
	if err != nil {
		fail(w, 500, "Ошибка создания сделки")
		return
	}
	if err = tx.Commit(); err != nil {
		fail(w, 500, "Ошибка создания сделки")
		return
	}
	respond(w, 201, map[string]int64{"id": id})
}

func (app *application) updateDeal(w http.ResponseWriter, r *http.Request, user account) {
	var input struct{ Title, Equipment, Amount, Version string }
	if !readJSON(w, r, &input) {
		return
	}
	input.Title = strings.TrimSpace(input.Title)
	if input.Title == "" || input.Version == "" {
		fail(w, 400, "Введите название сделки")
		return
	}
	if input.Amount != "" && !dealAmount.MatchString(input.Amount) {
		fail(w, 400, "Введите сумму до 12 цифр и не более двух знаков после точки")
		return
	}
	var id int64
	var version string
	err := app.db.QueryRowContext(r.Context(), `UPDATE crm.deals d SET title=$4,equipment=nullif($5,''),
		amount_rub=nullif($6,'')::numeric,updated_at=clock_timestamp()
		WHERE d.id::text=$1 AND d.archived_at IS NULL AND ($2 OR d.owner_id=$3) AND d.updated_at=$7::text::timestamptz
			AND EXISTS (SELECT 1 FROM crm.companies b WHERE b.id=d.company_id AND b.archived_at IS NULL)
		RETURNING d.id, d.updated_at::text`, r.PathValue("deal"), user.Role != "manager", user.ID,
		input.Title, strings.TrimSpace(input.Equipment), input.Amount, input.Version).Scan(&id, &version)
	if errors.Is(err, sql.ErrNoRows) {
		fail(w, 409, "Карточка изменилась или недоступна. Откройте её заново")
		return
	}
	if err != nil {
		fail(w, 500, "Ошибка сохранения сделки")
		return
	}
	respond(w, 200, map[string]any{"id": id, "version": version})
}
