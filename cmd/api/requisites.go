package main

import (
	"database/sql"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"regexp"
	"sort"
	"strings"
)

// Company-card dropzone backend: a dropped requisites file (PDF, Word,
// spreadsheet, scanned image or plain text) is converted by extract.py and
// parsed into company fields plus contact persons. The browser shows a
// preview and only writes the checked items, so OCR mistakes never overwrite
// a card silently.

type extractedTable struct {
	Name string     `json:"name"`
	Rows [][]string `json:"rows"`
	Raw  string     `json:"raw"`
}

type requisitePerson struct {
	Name     string   `json:"name"`
	Position string   `json:"position,omitempty"`
	Email    string   `json:"email,omitempty"`
	Phones   []string `json:"phones"`
}

type requisitesResult struct {
	Name    string            `json:"name"`
	INN     string            `json:"inn"`
	Phones  []string          `json:"phones"`
	Details map[string]string `json:"details"`
	Persons []requisitePerson `json:"persons"`
	Notes   []string          `json:"notes"`
}

var (
	requisiteINN = regexp.MustCompile(`(?i)ИНН[^0-9]{0,12}(\d{10}|\d{12})`)
	requisiteKPP = regexp.MustCompile(`(?i)КПП[^0-9]{0,12}(\d{9})`)
	// ОГРН is 13 digits; ОГРНИП is 15.
	requisiteOGRN     = regexp.MustCompile(`(?i)ОГРН(?:ИП)?[^0-9]{0,12}(\d{13,15})`)
	requisiteBIK      = regexp.MustCompile(`(?i)БИК[^0-9]{0,12}(\d{9})`)
	requisiteAccount  = regexp.MustCompile(`(?i)(?:р/с|расч[её]тн[а-яё]*\s+сч[её]т[а-яё]*)[^0-9]{0,15}(\d{20})`)
	requisiteCorr     = regexp.MustCompile(`(?i)(?:к/с|корр[а-яё]*\s+сч[её]т[а-яё]*)[^0-9]{0,15}(\d{20})`)
	requisiteBank     = regexp.MustCompile(`(?i)(?:наименование\s+банка|банк)\s*[:—-]?\s*([^\n]{3,80})`)
	requisiteLegalAdr = regexp.MustCompile(`(?i)(?:юридический\s+адрес|юр\.?\s*адрес)\s*[:—-]?\s*([^\n]{5,150})`)
	requisiteAddress  = regexp.MustCompile(`(?i)(?:фактический\s+адрес|почтовый\s+адрес)\s*[:—-]?\s*([^\n]{5,150})`)
	requisiteCompany  = regexp.MustCompile(`(?m)(?:^|\n)\s*((?:ООО|АО|ПАО|ОАО|ЗАО|ИП)\s+[^\n]{2,80})`)
	requisiteDirector = regexp.MustCompile(`(?i)(генеральный\s+директор|директор|руководитель)\s*[:—-]?\s*([А-ЯЁ][а-яё-]+\s+[А-ЯЁ][а-яё-]+(?:\s+[А-ЯЁ][а-яё-]+)?)`)
)

func parseRequisites(tables []extractedTable) requisitesResult {
	result := requisitesResult{
		Phones:  []string{},
		Details: map[string]string{},
		Persons: []requisitePerson{},
		Notes:   []string{},
	}
	seenPhones := map[string]bool{}
	innNote := false
	addPhones := func(values ...string) {
		for _, value := range values {
			key := normalizedPhone(value)
			if key == "" || seenPhones[key] {
				continue
			}
			seenPhones[key] = true
			result.Phones = append(result.Phones, strings.TrimSpace(value))
		}
	}
	addPhonesFromText := func(value string) {
		phones := extractPhones(value)
		keys := make([]string, 0, len(phones))
		for key := range phones {
			keys = append(keys, key)
		}
		sort.Strings(keys)
		for _, key := range keys {
			addPhones(phones[key])
		}
	}
	setDetail := func(key, value string) {
		value = strings.TrimSpace(normalizeDashes(value))
		if value == "" {
			return
		}
		if _, ok := result.Details[key]; !ok {
			result.Details[key] = value
		}
	}
	addPerson := func(person requisitePerson) {
		person.Name = strings.Join(strings.Fields(normalizeDashes(person.Name)), " ")
		if person.Name == "" {
			return
		}
		key := normalizedCompanyKey(person.Name)
		for i := range result.Persons {
			if normalizedCompanyKey(result.Persons[i].Name) != key {
				continue
			}
			existing := &result.Persons[i]
			if existing.Position == "" {
				existing.Position = person.Position
			}
			if existing.Email == "" {
				existing.Email = person.Email
			}
			seen := map[string]bool{}
			for _, phone := range existing.Phones {
				seen[normalizedPhone(phone)] = true
			}
			for _, phone := range person.Phones {
				if normalized := normalizedPhone(phone); normalized != "" && !seen[normalized] {
					existing.Phones = append(existing.Phones, phone)
					seen[normalized] = true
				}
			}
			return
		}
		if person.Phones == nil {
			person.Phones = []string{}
		}
		result.Persons = append(result.Persons, person)
	}
	assignScalar := func(field, value string) {
		value = strings.TrimSpace(value)
		if value == "" {
			return
		}
		switch field {
		case "company":
			if result.Name == "" {
				result.Name = strings.TrimSpace(normalizeDashes(value))
			}
		case "legalName":
			setDetail("legalName", value)
			if result.Name == "" {
				result.Name = strings.TrimSpace(normalizeDashes(value))
			}
		case "inn":
			// A cell like "7707083893, КПП 773601001" must yield the INN,
			// not a 19-digit concatenation.
			found := ""
			for _, candidate := range taxIDCandidates(value) {
				if validTaxID(candidate) {
					found = candidate
					break
				}
			}
			if found == "" {
				if !innNote {
					innNote = true
					result.Notes = append(result.Notes, "ИНН не прошёл проверку контрольных цифр и не будет заполнен автоматически")
				}
				return
			}
			if result.INN == "" {
				result.INN = found
			}
		case "companyEmail":
			if email := emailPattern.FindString(value); email != "" {
				setDetail("companyEmail", email)
			}
		case "phone", "companyPhone":
			addPhonesFromText(value)
		case "kpp", "ogrn", "okpo", "bik", "account", "correspondent", "bank",
			"city", "region", "address", "legalAddress", "website", "industry", "director":
			setDetail(field, value)
		}
	}

	for _, table := range tables {
		// The text reader also emits a one-record "table" whose cells glue
		// whole paragraphs together (phones and names of several people in
		// one cell). Such a table would attach every phone to the first
		// person, so the line-by-line raw pass below handles it instead.
		glued := false
		for _, row := range table.Rows {
			for _, cell := range row {
				if strings.Contains(cell, "\n") {
					glued = true
					break
				}
			}
			if glued {
				break
			}
		}
		if glued && strings.TrimSpace(table.Raw) != "" {
			continue
		}
		bestHeader, bestScore := -1, 0
		for i := 0; i < len(table.Rows) && i < 5; i++ {
			score := 0
			for _, cell := range table.Rows[i] {
				if classifyImportHeader(cell) != "" {
					score++
				}
			}
			if score > bestScore {
				bestHeader, bestScore = i, score
			}
		}
		if bestScore == 0 {
			// Two-column "label: value" form that was not transposed.
			for _, row := range table.Rows {
				if len(row) >= 2 {
					assignScalar(classifyImportHeader(row[0]), row[1])
				}
			}
			continue
		}
		headers := table.Rows[bestHeader]
		mapping := map[string][]int{}
		for index, header := range headers {
			if field := classifyImportHeader(header); field != "" {
				mapping[field] = append(mapping[field], index)
			}
		}
		dataRows := 0
		for _, row := range table.Rows[bestHeader+1:] {
			if dataRows >= 50 {
				break
			}
			empty := true
			for _, cell := range row {
				if strings.TrimSpace(cell) != "" {
					empty = false
					break
				}
			}
			if empty {
				continue
			}
			dataRows++
			get := func(field string) string {
				for _, index := range mapping[field] {
					if index < len(row) {
						if value := strings.TrimSpace(row[index]); value != "" {
							return value
						}
					}
				}
				return ""
			}
			for _, field := range []string{"company", "legalName", "inn", "kpp", "ogrn", "okpo", "bik", "account",
				"correspondent", "bank", "city", "region", "address", "legalAddress", "website", "industry",
				"director", "companyEmail"} {
				assignScalar(field, get(field))
			}
			// Only an explicit "телефон компании" column feeds the company;
			// the contact phone column belongs to the extracted persons.
			for _, index := range mapping["companyPhone"] {
				if index < len(row) {
					assignScalar("companyPhone", row[index])
				}
			}
			if director := get("director"); director != "" {
				if fio := fioPattern.FindString(director); fio != "" {
					addPerson(requisitePerson{Name: fio, Position: "Руководитель"})
				}
			}
			if people, _ := extractPeople(row, headers, mapping, false); len(people) > 0 {
				for _, person := range people {
					if person.position == "" {
						person.position = get("position")
					}
					if person.email == "" {
						person.email = emailPattern.FindString(get("email"))
					}
					phones := make([]string, 0, len(person.phones))
					keys := make([]string, 0, len(person.phones))
					for key := range person.phones {
						keys = append(keys, key)
					}
					sort.Strings(keys)
					for _, key := range keys {
						phones = append(phones, person.phones[key])
					}
					addPerson(requisitePerson{Name: person.name, Position: person.position, Email: person.email, Phones: phones})
				}
			}
			composed := strings.Join(nonEmpty(get("last"), get("first"), get("middle")), " ")
			if composed != "" {
				personPhones := []string{}
				for _, field := range []string{"phone", "companyPhone"} {
					for _, index := range mapping[field] {
						if index < len(row) {
							phones := extractPhones(row[index])
							keys := make([]string, 0, len(phones))
							for key := range phones {
								keys = append(keys, key)
							}
							sort.Strings(keys)
							for _, key := range keys {
								personPhones = append(personPhones, phones[key])
							}
						}
					}
				}
				email := get("email")
				if email != "" {
					email = emailPattern.FindString(email)
				}
				addPerson(requisitePerson{Name: composed, Position: get("position"), Email: email, Phones: personPhones})
			}
		}
	}

	// Raw-text scan catches requisites in prose documents the table pass missed.
	textParts := []string{}
	for _, table := range tables {
		if strings.TrimSpace(table.Raw) != "" {
			textParts = append(textParts, table.Raw)
		} else {
			for _, row := range table.Rows {
				// One cell per line so the person splitter sees real
				// fragments instead of one glued-together mega-line.
				textParts = append(textParts, strings.Join(row, "\n"))
			}
		}
	}
	text := normalizeDashes(strings.Join(textParts, "\n"))
	if result.INN == "" {
		matches := requisiteINN.FindAllStringSubmatch(text, -1)
		for _, match := range matches {
			if validTaxID(match[1]) {
				result.INN = match[1]
				break
			}
		}
		if result.INN == "" && len(matches) > 0 && !innNote {
			result.Notes = append(result.Notes, "ИНН не прошёл проверку контрольных цифр и не будет заполнен автоматически")
		}
	}
	if match := requisiteKPP.FindStringSubmatch(text); match != nil {
		setDetail("kpp", match[1])
	}
	if match := requisiteOGRN.FindStringSubmatch(text); match != nil {
		setDetail("ogrn", match[1])
	}
	if match := requisiteBIK.FindStringSubmatch(text); match != nil {
		setDetail("bik", match[1])
	}
	if match := requisiteAccount.FindStringSubmatch(text); match != nil {
		setDetail("account", match[1])
	}
	if match := requisiteCorr.FindStringSubmatch(text); match != nil {
		setDetail("correspondent", match[1])
	}
	if match := requisiteBank.FindStringSubmatch(text); match != nil {
		setDetail("bank", strings.TrimSpace(match[1]))
	}
	if match := requisiteLegalAdr.FindStringSubmatch(text); match != nil {
		setDetail("legalAddress", strings.TrimSpace(match[1]))
	}
	if match := requisiteAddress.FindStringSubmatch(text); match != nil && !strings.Contains(match[1], "@") {
		setDetail("address", strings.TrimSpace(match[1]))
	}
	if result.Name == "" {
		if match := requisiteCompany.FindStringSubmatch(text); match != nil {
			name := strings.TrimSpace(match[1])
			for _, cut := range []string{" ИНН", " КПП", " ОГРН", ", ИНН"} {
				if at := strings.Index(name, cut); at > 0 {
					name = strings.TrimSpace(name[:at])
				}
			}
			result.Name = name
		}
	}
	if match := requisiteDirector.FindStringSubmatch(text); match != nil {
		setDetail("director", match[2])
		addPerson(requisitePerson{Name: match[2], Position: "Руководитель"})
	}
	// Line pass: bank-detail lines are full of digit runs that look like
	// phones and of capitalised words that look like names, so they are
	// excluded from person/phone detection but still feed the requisites.
	for _, rawLine := range strings.Split(text, "\n") {
		line := strings.TrimSpace(rawLine)
		if line == "" {
			continue
		}
		lower := strings.ToLower(line)
		requisiteLine := strings.Contains(lower, "инн") || strings.Contains(lower, "кпп") ||
			strings.Contains(lower, "огрн") || strings.Contains(lower, "бик") ||
			strings.Contains(lower, "банк") || strings.Contains(lower, "р/с") ||
			strings.Contains(lower, "к/с") || strings.Contains(lower, "счет") ||
			strings.Contains(lower, "счёт") || strings.Contains(lower, "адрес")
		if requisiteLine || digitRun(line) >= 16 {
			continue
		}
		people, _ := extractPeople([]string{line}, []string{"Документ"}, map[string][]int{"extra": {0}}, false)
		if len(people) == 0 {
			// A bare phone line belongs to the company (reception, office).
			for _, phone := range phonePattern.FindAllString(line, -1) {
				addPhones(phone)
			}
			continue
		}
		for _, person := range people {
			if !plausiblePersonName(person.name) {
				continue
			}
			phones := make([]string, 0, len(person.phones))
			keys := make([]string, 0, len(person.phones))
			for key := range person.phones {
				keys = append(keys, key)
			}
			sort.Strings(keys)
			for _, key := range keys {
				phones = append(phones, person.phones[key])
			}
			addPerson(requisitePerson{Name: person.name, Position: person.position, Email: person.email, Phones: phones})
			// Person phones are theirs; only reception-style numbers stay
			// on the company.
			if !strings.Contains(lower, "приемн") && !strings.Contains(lower, "приёмн") &&
				!strings.Contains(lower, "офис") && !strings.Contains(lower, "компани") {
				continue
			}
			for _, phone := range phones {
				addPhones(phone)
			}
		}
	}
	for _, email := range emailPattern.FindAllString(text, -1) {
		local := strings.ToLower(email[:strings.LastIndex(email, "@")])
		if strings.Contains(lowerFold(text, email), "почта") || strings.Contains(lowerFold(text, email), "email") ||
			genericMailbox(local) {
			setDetail("companyEmail", email)
			break
		}
	}
	if len(result.Phones) > 12 {
		// A scanned price list can contain dozens of numbers; the preview
		// stays useful when only the first company phones are offered.
		result.Phones = result.Phones[:12]
		result.Notes = append(result.Notes, "Телефонов найдено больше, предложены первые 12")
	}
	return result
}

// taxIDCandidates extracts plausible INN values from a cell that may also
// carry neighbouring requisites ("7707083893, КПП 773601001").
func taxIDCandidates(value string) []string {
	candidates := []string{}
	for _, run := range regexp.MustCompile(`\d+`).FindAllString(value, -1) {
		if len(run) == 10 || len(run) == 12 {
			candidates = append(candidates, run)
		}
	}
	if joined := normalizeINN(value); joined != "" && (len(joined) == 10 || len(joined) == 12) {
		candidates = append(candidates, joined)
	}
	return candidates
}

func nonEmpty(values ...string) []string {
	result := []string{}
	for _, value := range values {
		if value = strings.TrimSpace(value); value != "" {
			result = append(result, value)
		}
	}
	return result
}

// digitRun returns the longest run of consecutive digits in the line.
func digitRun(value string) int {
	longest, current := 0, 0
	for _, ch := range value {
		if ch >= '0' && ch <= '9' {
			current++
			if current > longest {
				longest = current
			}
		} else {
			current = 0
		}
	}
	return longest
}

var organisationWords = map[string]bool{
	"ооо": true, "ао": true, "пао": true, "оао": true, "зао": true, "ип": true, "банк": true,
	"компания": true, "организация": true, "группа": true, "филиал": true, "представительство": true,
	"реквизиты": true, "счет": true, "счёт": true, "расчетный": true, "расчётный": true, "бик": true,
	"инн": true, "кпп": true, "огрн": true, "огрнип": true, "адрес": true, "телефон": true,
	"приемная": true, "приёмная": true, "офис": true, "факс": true, "сайт": true,
}

// plausiblePersonName rejects capitalised but non-person phrases such as
// "ООО Ромашка" or "Банк ПАО Сбербанк" that a raw OCR pass produces.
func plausiblePersonName(name string) bool {
	words := strings.Fields(name)
	if len(words) == 0 || len(words) > 3 {
		return false
	}
	for _, word := range words {
		if organisationWords[strings.ToLower(word)] || nameStopWords[strings.ToLower(word)] {
			return false
		}
		if len([]rune(word)) < 2 || digitRun(word) > 0 {
			return false
		}
	}
	return true
}

func genericMailbox(local string) bool {
	for _, prefix := range []string{"info", "sales", "mail", "office", "zakaz", "order", "post", "support", "contact", "manager"} {
		if strings.HasPrefix(local, prefix) {
			return true
		}
	}
	return false
}

func lowerFold(text, needle string) string {
	return strings.ToLower(strings.Join(strings.Fields(text), " "))
}

func (app *application) companyRequisites(w http.ResponseWriter, r *http.Request, user account) {
	ctx := r.Context()
	var owner sql.NullInt64
	err := app.db.QueryRowContext(ctx, "SELECT owner_id FROM crm.companies WHERE id::text=$1 AND archived_at IS NULL",
		r.PathValue("company")).Scan(&owner)
	if errors.Is(err, sql.ErrNoRows) {
		fail(w, 404, "Компания не найдена")
		return
	}
	if err != nil {
		fail(w, 500, "Ошибка чтения компании")
		return
	}
	if user.Role == "manager" && (!owner.Valid || owner.Int64 != user.ID) {
		fail(w, 403, "Компания недоступна для редактирования")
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
	output, failure := runExtraction(ctx, data, sanitizeExtension(r))
	if failure != nil {
		fail(w, failure.status, failure.message)
		return
	}
	var parsed struct {
		Tables []extractedTable `json:"tables"`
	}
	if err := json.Unmarshal(output, &parsed); err != nil {
		fail(w, 422, "Не удалось прочитать файл")
		return
	}
	respond(w, 200, parseRequisites(parsed.Tables))
}
