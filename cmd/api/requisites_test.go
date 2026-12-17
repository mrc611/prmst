package main

import (
	"strings"
	"testing"
)

func TestParseRequisitesFromLabelledTable(t *testing.T) {
	table := extractedTable{Rows: [][]string{
		{"Компания", "ИНН", "КПП", "ОГРН", "БИК", "Расчётный счёт", "Телефон компании", "Email компании", "ФИО", "Должность", "Телефон"},
		{"ООО Ромашка", "7707083893", "773601001", "1027700132195", "044525225", "40702810000000000007", "+7 (495) 123-45-67", "info@romashka.ru", "Иванов Иван Иванович", "Главный механик", "+7 916 123-45-67"},
	}}
	result := parseRequisites([]extractedTable{table})
	if result.Name != "ООО Ромашка" || result.INN != "7707083893" {
		t.Fatalf("name/inn: %+v", result)
	}
	for key, want := range map[string]string{
		"kpp": "773601001", "ogrn": "1027700132195", "bik": "044525225",
		"account": "40702810000000000007", "companyEmail": "info@romashka.ru",
	} {
		if result.Details[key] != want {
			t.Fatalf("details[%s]=%q want %q (all: %+v)", key, result.Details[key], want, result.Details)
		}
	}
	if len(result.Phones) != 2 {
		t.Fatalf("want 2 company phones, got %+v", result.Phones)
	}
	found := false
	for _, person := range result.Persons {
		if person.Name == "Иванов Иван Иванович" && person.Position == "Главный механик" && len(person.Phones) == 1 {
			found = true
		}
	}
	if !found {
		t.Fatalf("person not found: %+v", result.Persons)
	}
}

func TestParseRequisitesFromRawText(t *testing.T) {
	raw := "ООО «Север»\nИНН 7707083893, КПП 773601001\nОГРН 1027700132195\nБанк: ПАО Сбербанк БИК 044525225\nр/с 40702810000000000007\nк/с 30101810400000000225\nДиректор: Петров Пётр Петрович, тел. +7 (916) 555-44-33\n"
	result := parseRequisites([]extractedTable{{Raw: raw}})
	if result.INN != "7707083893" || result.Details["kpp"] != "773601001" || result.Details["ogrn"] != "1027700132195" ||
		result.Details["bik"] != "044525225" || result.Details["account"] != "40702810000000000007" ||
		result.Details["correspondent"] != "30101810400000000225" {
		t.Fatalf("raw requisites: %+v", result)
	}
	if result.Name == "" {
		t.Fatalf("company name not found: %+v", result)
	}
	if len(result.Persons) == 0 || len(result.Persons[0].Phones) == 0 {
		t.Fatalf("person phone not found: %+v", result.Persons)
	}
	// A director's personal number must stay on the person, not become a
	// company phone.
	if len(result.Phones) != 0 {
		t.Fatalf("personal phone leaked into company phones: %+v", result.Phones)
	}
}

func TestParseRequisitesMultiplePersonsAndReceptionPhone(t *testing.T) {
	raw := "ООО «Ромашка»\nИНН 7707083893, КПП 773601001\nБанк: ПАО Сбербанк, БИК 044525225\nр/с 40702810000000000007\n" +
		"Главный механик Осипов Алексей Викторович, тел. +7 (927) 145-39-55\n" +
		"Зам. Гл.механика Содома Владислав Ильич, тел. (351) 357-55-35\n" +
		"Телефон приёмной: +7 (495) 123-45-67\n"
	result := parseRequisites([]extractedTable{{Raw: raw}})
	if len(result.Persons) != 2 {
		t.Fatalf("want 2 persons, got %+v", result.Persons)
	}
	if result.Persons[0].Name != "Осипов Алексей Викторович" || result.Persons[0].Position != "Главный механик" {
		t.Fatalf("first person: %+v", result.Persons[0])
	}
	if result.Persons[1].Name != "Содома Владислав Ильич" || result.Persons[1].Position != "Зам. гл. механика" {
		t.Fatalf("second person: %+v", result.Persons[1])
	}
	if len(result.Phones) != 1 || result.Phones[0] != "+7 (495) 123-45-67" {
		t.Fatalf("reception phone must be the only company phone: %+v", result.Phones)
	}
	for _, phone := range result.Phones {
		if strings.ContainsAny(phone, "\n") || len(strings.Map(func(r rune) rune {
			if r >= '0' && r <= '9' {
				return r
			}
			return -1
		}, phone)) > 11 {
			t.Fatalf("garbage phone from an account number: %q", phone)
		}
	}
}

func TestParseRequisitesProseDocument(t *testing.T) {
	raw := `Реквизиты компании
ООО «Ромашка»

ИНН 7707083893, КПП 773601001
ОГРН 1027700132195
Юридический адрес: 456300, Челябинская обл., г. Миасс, ул. Ленина, 10
Банк: ПАО Сбербанк, БИК 044525225
р/с 40702810000000000007
к/с 30101810400000000225

Контактные лица:
Главный механик Осипов Алексей Викторович, тел. +7 (927) 145-39-55, osipov@romashka.ru
Зам. Гл.механика Содома Владислав Ильич, тел. (351) 357-55-35
Снабженец Рамиль, тел. 8 (915) 958-22-06

Телефон приёмной: +7 (495) 123-45-67
`
	result := parseRequisites([]extractedTable{{Raw: raw}})
	t.Logf("result: %+v", result)
	glued := extractedTable{Raw: raw, Rows: [][]string{
		{"Комментарии", "Компания", "ИНН", "Телефон", "ФИО"},
		{"Реквизиты компании\nКонтактные лица:", "ООО «Ромашка»", "7707083893, КПП 773601001",
			"+7 (927) 145-39-55\n8 (915) 958-22-06\nприёмной: +7 (495) 123-45-67", "Осипов Алексей Викторович"},
	}}
	if again := parseRequisites([]extractedTable{glued}); len(again.Persons) > 0 && len(again.Persons[0].Phones) > 1 {
		t.Fatalf("glued record table leaked all phones onto one person: %+v", again.Persons[0])
	}
	if result.INN != "7707083893" {
		t.Fatalf("inn: %q", result.INN)
	}
	if len(result.Notes) != 0 {
		t.Fatalf("unexpected notes: %v", result.Notes)
	}
	if result.Details["companyEmail"] != "" {
		t.Fatalf("a personal email must not become the company email: %q", result.Details["companyEmail"])
	}
	if len(result.Phones) != 1 || result.Phones[0] != "+7 (495) 123-45-67" {
		t.Fatalf("company phones: %+v", result.Phones)
	}
	want := map[string]string{
		"Осипов Алексей Викторович": "+7 (927) 145-39-55",
		"Содома Владислав Ильич":    "(351) 357-55-35",
		"Рамиль": "8 (915) 958-22-06",
	}
	if len(result.Persons) != len(want) {
		t.Fatalf("persons: %+v", result.Persons)
	}
	for _, person := range result.Persons {
		phone, ok := want[person.Name]
		if !ok {
			t.Fatalf("unexpected person: %+v", person)
		}
		if len(person.Phones) != 1 || person.Phones[0] != phone {
			t.Fatalf("person %q phones: %+v want %q", person.Name, person.Phones, phone)
		}
	}
}

func TestParseRequisitesRejectsBadINN(t *testing.T) {
	result := parseRequisites([]extractedTable{{Raw: "ИНН 7707083894 КПП 773601001"}})
	if result.INN != "" {
		t.Fatalf("bad checksum INN must be skipped, got %q", result.INN)
	}
	if len(result.Notes) == 0 {
		t.Fatalf("expected a note about invalid INN")
	}
}
