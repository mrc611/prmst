package main

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

type roundTripFunc func(*http.Request) (*http.Response, error)

func (f roundTripFunc) RoundTrip(r *http.Request) (*http.Response, error) { return f(r) }

// mockForager подменяет HTTP-клиент Forager обработчиком в памяти: локальный
// тест не открывает сокет и не обращается к api-v2.forager.ai.
func mockForager(t *testing.T, handler http.HandlerFunc) {
	t.Helper()
	previousClient, previousBase := foragerHTTPClient, foragerBaseURL
	t.Cleanup(func() { foragerHTTPClient, foragerBaseURL = previousClient, previousBase })
	foragerBaseURL = "https://api-v2.forager.ai"
	foragerHTTPClient = &http.Client{Transport: roundTripFunc(func(req *http.Request) (*http.Response, error) {
		rec := httptest.NewRecorder()
		handler(rec, req)
		res := rec.Result()
		res.Request = req
		return res, nil
	})}
}

func TestForagerDomain(t *testing.T) {
	for input, want := range map[string]string{
		"https://www.Romashka.ru/about?x=1": "romashka.ru",
		"  EXAMPLE.com ":                    "example.com",
		"romashka.ru.":                      "romashka.ru",
		"":                                  "",
		"localhost":                         "",
		"bad domain.ru":                     "",
		"https://":                          "",
	} {
		if got := foragerDomain(input); got != want {
			t.Fatalf("foragerDomain(%q)=%q want %q", input, got, want)
		}
	}
}

func TestForagerCompanyFieldsParsesPublicCompany(t *testing.T) {
	body := `{"search_results":[{"id":42,"name":"Romashka","legal_name":"Romashka LLC","website":"https://romashka.ru","domain":"romashka.ru","domain_rank":12345,"description":"Metalworking","founded_date":"2010-04-01","operating_status":"Active","employees_range":"11-50","employees_amount":32,"keywords":[{"id":1,"name":"laser cutting"},{"id":2,"name":"metalfabrication"}],"location":{"id":7,"name":"Yekaterinburg"},"linkedin_info":{"public_identifier":"romashka","industry":{"id":3,"name":"Machinery"},"public_profile_url":"https://www.linkedin.com/company/romashka"}}],"total_search_results":1}`
	fields, err := foragerCompanyFields(strings.NewReader(body))
	if err != nil {
		t.Fatalf("parse: %v", err)
	}
	if fields == nil {
		t.Fatal("expected company fields")
	}
	for key, want := range map[string]string{
		"company": "Romashka", "legalName": "Romashka LLC", "domain": "romashka.ru",
		"website": "https://romashka.ru", "description": "Metalworking", "employees": "11-50",
		"founded": "2010-04-01", "status": "Active", "location": "Yekaterinburg",
		"industry": "Machinery", "linkedin": "https://www.linkedin.com/company/romashka",
		"domainRank": "12345", "keywords": "laser cutting, metalfabrication",
	} {
		if fields[key] != want {
			t.Fatalf("fields[%s]=%q want %q (all: %+v)", key, fields[key], want, fields)
		}
	}
}

func TestForagerCompanyFieldsHandlesEmptyAndInvalid(t *testing.T) {
	fields, err := foragerCompanyFields(strings.NewReader(`{"search_results":[],"total_search_results":0}`))
	if err != nil || fields != nil {
		t.Fatalf("empty results: fields=%v err=%v", fields, err)
	}
	if _, err := foragerCompanyFields(strings.NewReader(`not json`)); err == nil {
		t.Fatal("invalid JSON must fail")
	}
	if _, err := foragerCompanyFields(strings.NewReader(`{}`)); err == nil {
		t.Fatal("missing search_results must fail")
	}
}

func TestForagerLookupHandlesResponses(t *testing.T) {
	const key = "test-forager-key"
	var gotPath, gotKey, gotDomain string
	status := http.StatusOK
	payload := `{"search_results":[{"id":1,"name":"Romashka","legal_name":"Romashka LLC","domain":"romashka.ru","website":"https://romashka.ru","keywords":[{"id":1,"name":"laser"}],"location":{"id":1,"name":"Perm"},"linkedin_info":{"public_profile_url":"https://www.linkedin.com/company/romashka","industry":{"id":1,"name":"Machinery"}}}],"total_search_results":1}`
	mockForager(t, func(w http.ResponseWriter, r *http.Request) {
		gotPath = r.URL.Path
		gotKey = r.Header.Get("X-API-KEY")
		var input struct {
			Domains []string `json:"domains"`
		}
		_ = json.NewDecoder(r.Body).Decode(&input)
		if len(input.Domains) == 1 {
			gotDomain = input.Domains[0]
		}
		w.WriteHeader(status)
		_, _ = w.Write([]byte(payload))
	})

	cases := []struct {
		name       string
		status     int
		payload    string
		wantStatus int
		wantFields bool
		wantErr    string
	}{
		{"found", 200, payload, 0, true, ""},
		{"not found", 200, `{"search_results":[],"total_search_results":0}`, 0, false, ""},
		{"bad request", 400, `{}`, 400, false, "домен"},
		{"bad key", 401, `{}`, 502, false, "FORAGER_API_KEY"},
		{"forbidden", 403, `{}`, 502, false, "FORAGER_ACCOUNT_ID"},
		{"no credits", 402, `{}`, 402, false, "Кредиты Forager закончились"},
		{"rate limit", 429, `{}`, 429, false, "позже"},
		{"server error", 500, `{}`, 502, false, "недоступна"},
		{"invalid json", 200, `oops`, 502, false, "разобрать"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			status, payload = tc.status, tc.payload
			fields, err := foragerLookupCompany(context.Background(), key, "777", "romashka.ru")
			if gotPath != "/api/777/datastorage/organization_search/" || gotKey != key || gotDomain != "romashka.ru" {
				t.Fatalf("request path=%q key=%q domain=%q", gotPath, gotKey, gotDomain)
			}
			if tc.wantStatus == 0 {
				if err != nil {
					t.Fatalf("unexpected error: %v", err)
				}
				if (fields != nil) != tc.wantFields {
					t.Fatalf("fields=%v want found=%v", fields, tc.wantFields)
				}
				return
			}
			failure, ok := err.(*foragerFailure)
			if !ok {
				t.Fatalf("want foragerFailure, got %T %v", err, err)
			}
			if failure.status != tc.wantStatus || !strings.Contains(failure.message, tc.wantErr) {
				t.Fatalf("failure=%d %q want %d containing %q", failure.status, failure.message, tc.wantStatus, tc.wantErr)
			}
		})
	}
}

func TestForagerLookupTimeout(t *testing.T) {
	previous := foragerHTTPClient
	t.Cleanup(func() { foragerHTTPClient = previous })
	foragerHTTPClient = &http.Client{Transport: roundTripFunc(func(*http.Request) (*http.Response, error) {
		return nil, context.DeadlineExceeded
	})}

	_, err := foragerLookupCompany(context.Background(), "test-key", "777", "romashka.ru")
	failure, ok := err.(*foragerFailure)
	if !ok || failure.status != 504 || !strings.Contains(failure.message, "вовремя") {
		t.Fatalf("timeout: %T %v", err, err)
	}
}

func TestLookupForagerCompanyHandler(t *testing.T) {
	app := &application{}
	post := func(body string) *httptest.ResponseRecorder {
		req := httptest.NewRequest(http.MethodPost, "/api/forager/company", strings.NewReader(body))
		req.Header.Set("Content-Type", "application/json")
		rec := httptest.NewRecorder()
		app.lookupForagerCompany(rec, req, account{ID: 1})
		return rec
	}

	t.Setenv("FORAGER_API_KEY", "")
	t.Setenv("FORAGER_ACCOUNT_ID", "")
	if rec := post(`{"domain":"romashka.ru"}`); rec.Code != 503 || !strings.Contains(rec.Body.String(), "FORAGER_API_KEY") {
		t.Fatalf("missing config: %d %s", rec.Code, rec.Body)
	}
	if rec := post(`{"domain":"bad domain"}`); rec.Code != 400 {
		t.Fatalf("bad domain: %d %s", rec.Code, rec.Body)
	}
	t.Setenv("FORAGER_API_KEY", "test-key")
	t.Setenv("FORAGER_ACCOUNT_ID", "abc")
	if rec := post(`{"domain":"romashka.ru"}`); rec.Code != 503 || !strings.Contains(rec.Body.String(), "числовой") {
		t.Fatalf("bad account id: %d %s", rec.Code, rec.Body)
	}

	mockForager(t, func(w http.ResponseWriter, r *http.Request) {
		_, _ = w.Write([]byte(`{"search_results":[{"id":1,"name":"Romashka","domain":"romashka.ru"}],"total_search_results":1}`))
	})
	t.Setenv("FORAGER_ACCOUNT_ID", "777")

	rec := post(`{"domain":"https://www.romashka.ru/"}`)
	if rec.Code != 200 {
		t.Fatalf("found: %d %s", rec.Code, rec.Body)
	}
	if !strings.Contains(rec.Body.String(), `"company":"Romashka"`) {
		t.Fatalf("response: %s", rec.Body)
	}
	if strings.Contains(rec.Body.String(), "test-key") {
		t.Fatalf("API key leaked into response: %s", rec.Body)
	}

	mockForager(t, func(w http.ResponseWriter, r *http.Request) {
		_, _ = w.Write([]byte(`{"search_results":[],"total_search_results":0}`))
	})
	if rec := post(`{"domain":"missing.example.ru"}`); rec.Code != 404 {
		t.Fatalf("not found: %d %s", rec.Code, rec.Body)
	}
}
