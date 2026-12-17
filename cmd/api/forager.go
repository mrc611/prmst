package main

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io"
	"net"
	"net/http"
	"os"
	"regexp"
	"strconv"
	"strings"
	"time"
)

// Forager — внешний B2B-справочник компаний. Запросы идут только с сервера:
// ключ API (FORAGER_API_KEY) и ID аккаунта (FORAGER_ACCOUNT_ID) читаются из
// окружения и не попадают в браузер, логи и ответы.
var foragerBaseURL = "https://api-v2.forager.ai"

var (
	foragerDomainPattern    = regexp.MustCompile(`^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$`)
	foragerAccountIDPattern = regexp.MustCompile(`^[0-9]+$`)
)

// foragerHTTPClient — клиент с таймаутом. Редиректы запрещены, чтобы ключ не
// ушёл на другой хост.
var foragerHTTPClient = &http.Client{
	Timeout:       10 * time.Second,
	CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
}

// foragerFailure — ошибка с кодом ответа CRM и текстом для сотрудника.
type foragerFailure struct {
	status  int
	message string
}

func (e *foragerFailure) Error() string { return e.message }

type foragerCompany struct {
	Name            string `json:"name"`
	LegalName       string `json:"legal_name"`
	Website         string `json:"website"`
	Domain          string `json:"domain"`
	Description     string `json:"description"`
	EmployeesRange  string `json:"employees_range"`
	EmployeesAmount *int   `json:"employees_amount"`
	FoundedDate     string `json:"founded_date"`
	OperatingStatus string `json:"operating_status"`
	DomainRank      *int   `json:"domain_rank"`
	Location        struct {
		Name string `json:"name"`
	} `json:"location"`
	LinkedinInfo struct {
		PublicProfileURL string `json:"public_profile_url"`
		Industry         struct {
			Name string `json:"name"`
		} `json:"industry"`
	} `json:"linkedin_info"`
	Keywords []struct {
		Name string `json:"name"`
	} `json:"keywords"`
}

// foragerDomain приводит домен к виду example.com и проверяет его.
func foragerDomain(raw string) string {
	value := strings.ToLower(strings.TrimSpace(raw))
	value = strings.TrimPrefix(value, "https://")
	value = strings.TrimPrefix(value, "http://")
	if i := strings.IndexAny(value, "/?#"); i >= 0 {
		value = value[:i]
	}
	value = strings.TrimPrefix(value, "www.")
	value = strings.TrimSuffix(value, ".")
	if value == "" || len(value) > 200 || !foragerDomainPattern.MatchString(value) {
		return ""
	}
	return value
}

// foragerCompanyFields разбирает ответ поиска компаний. Пустой список
// результатов означает, что компания не найдена: возвращаются nil, nil.
// В ответ попадают только открытые данные организации, без личных контактов.
func foragerCompanyFields(reader io.Reader) (map[string]string, error) {
	var response struct {
		SearchResults []foragerCompany `json:"search_results"`
	}
	if err := json.NewDecoder(io.LimitReader(reader, 2<<20)).Decode(&response); err != nil || response.SearchResults == nil {
		return nil, errors.New("invalid response")
	}
	if len(response.SearchResults) == 0 {
		return nil, nil
	}
	org := response.SearchResults[0]
	fields := map[string]string{}
	set := func(key, value string) {
		if value = strings.TrimSpace(value); value != "" {
			fields[key] = value
		}
	}
	name := org.Name
	if name == "" {
		name = org.LegalName
	}
	set("company", name)
	set("legalName", org.LegalName)
	set("domain", org.Domain)
	set("website", org.Website)
	set("description", org.Description)
	employees := org.EmployeesRange
	if employees == "" && org.EmployeesAmount != nil {
		employees = strconv.Itoa(*org.EmployeesAmount)
	}
	set("employees", employees)
	set("founded", org.FoundedDate)
	set("status", org.OperatingStatus)
	set("location", org.Location.Name)
	set("industry", org.LinkedinInfo.Industry.Name)
	set("linkedin", org.LinkedinInfo.PublicProfileURL)
	if org.DomainRank != nil {
		set("domainRank", strconv.Itoa(*org.DomainRank))
	}
	var keywords []string
	for _, keyword := range org.Keywords {
		if keyword.Name != "" {
			keywords = append(keywords, keyword.Name)
		}
	}
	set("keywords", strings.Join(keywords, ", "))
	return fields, nil
}

// foragerLookupCompany ищет публичную карточку компании по домену
// через organization search Forager. Один запрос списывает 1 кредит, если
// что-то найдено; пустой результат бесплатный.
func foragerLookupCompany(ctx context.Context, key, accountID, domain string) (map[string]string, error) {
	body, _ := json.Marshal(map[string][]string{"domains": {domain}})
	address := foragerBaseURL + "/api/" + accountID + "/datastorage/organization_search/"
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, address, bytes.NewReader(body))
	if err != nil {
		return nil, &foragerFailure{502, "Forager недоступна"}
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Accept", "application/json")
	req.Header.Set("X-API-KEY", key)
	res, err := foragerHTTPClient.Do(req)
	if err != nil {
		var netErr net.Error
		if errors.Is(err, context.DeadlineExceeded) || (errors.As(err, &netErr) && netErr.Timeout()) {
			return nil, &foragerFailure{504, "Forager не ответила вовремя"}
		}
		return nil, &foragerFailure{502, "Forager недоступна"}
	}
	defer res.Body.Close()
	switch res.StatusCode {
	case http.StatusOK:
		fields, err := foragerCompanyFields(res.Body)
		if err != nil {
			return nil, &foragerFailure{502, "Не удалось разобрать ответ Forager"}
		}
		return fields, nil
	case http.StatusBadRequest:
		return nil, &foragerFailure{400, "Forager отклонила запрос. Проверьте домен компании"}
	case http.StatusUnauthorized, http.StatusForbidden:
		return nil, &foragerFailure{502, "Forager не приняла ключ API. Проверьте FORAGER_API_KEY и FORAGER_ACCOUNT_ID"}
	case http.StatusPaymentRequired:
		return nil, &foragerFailure{402, "Кредиты Forager закончились. Пополните баланс в кабинете Forager"}
	case http.StatusTooManyRequests:
		return nil, &foragerFailure{429, "Слишком много запросов к Forager. Повторите позже"}
	default:
		return nil, &foragerFailure{502, "Forager недоступна"}
	}
}

func (app *application) lookupForagerCompany(w http.ResponseWriter, r *http.Request, user account) {
	var input struct{ Domain string }
	if !readJSON(w, r, &input) {
		return
	}
	domain := foragerDomain(input.Domain)
	if domain == "" {
		fail(w, 400, "Укажите домен компании, например example.com")
		return
	}
	key := strings.TrimSpace(os.Getenv("FORAGER_API_KEY"))
	accountID := strings.TrimSpace(os.Getenv("FORAGER_ACCOUNT_ID"))
	if key == "" || accountID == "" {
		fail(w, 503, "Не настроены FORAGER_API_KEY и FORAGER_ACCOUNT_ID")
		return
	}
	if !foragerAccountIDPattern.MatchString(accountID) {
		fail(w, 503, "Проверьте FORAGER_ACCOUNT_ID: нужен числовой ID из профиля Forager")
		return
	}
	fields, err := foragerLookupCompany(r.Context(), key, accountID, domain)
	if err != nil {
		var failure *foragerFailure
		if errors.As(err, &failure) {
			fail(w, failure.status, failure.message)
			return
		}
		fail(w, 502, "Forager недоступна")
		return
	}
	if fields == nil {
		fail(w, 404, "Компания не найдена в Forager")
		return
	}
	respond(w, 200, fields)
}
