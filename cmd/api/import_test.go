package main

import (
	"strings"
	"testing"

	"golang.org/x/text/encoding/charmap"
)

func TestCompanyDirectoryImport(t *testing.T) {
	data := "Компания;ФИО;ИНН;КПП;Телефон компании;Телефон;Комментарии;Цех\nЗавод;;7736050003;012345678;8 (912) 123-45-67;89998887766;Перезвонить;4\nЗавод;Анна;7736050003;;;89998887766 доб. 7;Снабжение;5"
	cp, err := charmap.Windows1251.NewEncoder().Bytes([]byte(data))
	if err != nil {
		t.Fatal(err)
	}
	for _, src := range [][]byte{cp, []byte(data)} {
		records, file, firstLine, err := openBitrix(src)
		if err != nil {
			t.Fatal(err)
		}
		file.Mapping["extra"] = []int{7}
		rows, report, err := parseBitrix(records, file.Headers, file.Mapping, firstLine)
		if err != nil || len(rows) != 2 || len(report.Issues) > 0 {
			t.Fatalf("rows: %d, report: %+v, error: %v", len(rows), report, err)
		}
		co := rows[0]
		if co.name != "" || len(co.companyPhones) != 2 || co.details["comment"] != "Перезвонить" || co.details["kpp"] != "012345678" || co.details["extra:8:Цех"] != "4" {
			t.Fatalf("company %+v", co)
		}
		if rows[1].phones["+79998887766#7"] == "" || rows[1].comment != "Снабжение" {
			t.Fatalf("contact %+v", rows[1])
		}
	}
}

func TestPartyFields(t *testing.T) {
	if !validTaxID("7736050003") || validTaxID("0000000000") || validTaxID("7736050004") {
		t.Fatal("INN checksum")
	}
	fields, err := partyFields(strings.NewReader(`{"suggestions":[
 {"value":"Филиал","data":{"inn":"7736050003","branch_type":"BRANCH"}},
 {"value":"Другая компания","data":{"inn":"7707083893"}},
 {"value":"Завод","data":{"inn":"7736050003","branch_type":"MAIN","kpp":"123","address":{"data":{"city":"Екатеринбург"}}}}]}`), "7736050003")
	if err != nil || fields["company"] != "Завод" || fields["city"] != "Екатеринбург" || fields["kpp"] != "123" {
		t.Fatal(fields, err)
	}
}
func TestSplitsCombinedContactCell(t *testing.T) {
	data := "Компания;Контакт;Примечание\nЗавод;Иванов Иван Петрович, 8 (912) 345-67-89, ivan@example.ru;Закупки, Петров Пётр, +7 999 123-45-67, petr@example.ru"
	records, file, firstLine, err := openBitrix([]byte(data))
	if err != nil {
		t.Fatal(err)
	}
	rows, _, err := parseBitrix(records, file.Headers, file.Mapping, firstLine)
	if err != nil || len(rows) != 1 {
		t.Fatal(rows, err)
	}
	row := rows[0]
	if row.name != "Иванов Иван Петрович" || row.email != "ivan@example.ru" || len(row.phones) != 1 || row.phones["+79123456789"] == "" {
		t.Fatalf("contact fields were not split: %+v", row)
	}
	if len(row.companyPhones) != 0 {
		t.Fatalf("contact phone leaked into company: %+v", row.companyPhones)
	}
}

func TestSplitsWhenContactColumnIsNotMapped(t *testing.T) {
	data := "Компания;Номер клиента;Связь\nЗавод;CRM-123;Петров Пётр, +7 900 000-00-01, p@example.ru"
	records, file, firstLine, err := openBitrix([]byte(data))
	if err != nil {
		t.Fatal(err)
	}
	mapping := map[string][]int{"company": {0}, "extra": {1, 2}}
	rows, _, err := parseBitrix(records, file.Headers, mapping, firstLine)
	if err != nil || len(rows) != 1 {
		t.Fatal(rows, err)
	}
	if rows[0].name != "Петров Пётр" || rows[0].email != "p@example.ru" || rows[0].phones["+79000000001"] == "" {
		t.Fatalf("contact fields were not extracted from other columns: %+v", rows[0])
	}
	if rows[0].details["extra:3:Связь"] != "" {
		t.Fatalf("extra text was lost: %+v", rows[0].details)
	}
}

func TestImportSkipsTitleRowAndRaggedRows(t *testing.T) {
	data := "Отчёт по клиентам за 2026 год;;;;\nКомпания;ИНН;ФИО;Телефон;Комментарий\nТитул ООО;77 3605 0003;Тит Улов;89120001122;позвонил; договорились завтра\nКороткая ООО;7736050003;Кор Откий;89120003344\nКомпания \"Кавычки\" ООО;7736050003;Кавы Чкин;89120005566;клиент сказал \"да\"\n"
	records, file, firstLine, err := openBitrix([]byte(data))
	if err != nil {
		t.Fatal(err)
	}
	if len(file.Headers) != 5 || file.Headers[0] != "Компания" || firstLine != 3 {
		t.Fatalf("headers %v firstLine %d", file.Headers, firstLine)
	}
	rows, report, err := parseBitrix(records, file.Headers, file.Mapping, firstLine)
	if err != nil || len(rows) != 3 || report.Skipped != 0 {
		t.Fatalf("rows %d report %+v err %v", len(rows), report, err)
	}
	if rows[0].inn != "7736050003" || rows[0].comment != "позвонил; договорились завтра" || len(rows[0].phones) != 1 {
		t.Fatalf("phantom phone from spaced INN: %+v", rows[0].phones)
	}
	if rows[0].inn != "7736050003" || rows[0].comment != "позвонил; договорились завтра" {
		t.Fatalf("surplus merged into comment: %+v", rows[0])
	}
	if rows[1].company != "Короткая ООО" || rows[2].company != "Компания \"Кавычки\" ООО" {
		t.Fatalf("ragged and quoted rows lost: %+v", rows)
	}
}

func TestImportHeaderAliasesClientAndPosition(t *testing.T) {
	if classifyImportHeader("Наименование клиента") != "company" ||
		classifyImportHeader("Клиент") != "company" ||
		classifyImportHeader("Название клиента") != "company" {
		t.Fatal("client company headers not classified")
	}
	if classifyImportHeader("Должность контакта") != "position" ||
		classifyImportHeader("ФИО руководителя") != "name" {
		t.Fatal("position/name headers misclassified")
	}
	if classifyImportHeader("Руководитель компании") != "director" {
		t.Fatal("director header not classified")
	}
}

func TestImportInstalledBaseWithoutCompanyNames(t *testing.T) {
	data := "Email;Лазер;Введен в экспл.;Город;;;Контакты;;;\n" +
		"e_ushakov@mail.ru;700Вт;06.2011 года;г. Миасс;;;" + "\"Ушаков Евгений Рудольфович тел. (83170) 607-71 тел. (915) 958-22-06\ne_ushakov@mail.ru\";;;\n" +
		"snab@zaonovel.ru;700Вт;;г. Миасс;;;" + "\"Леонид Аркадьевич тел. (3513) 57-45-57, (351) 357-55-35\nsnab@zaonovel.ru\";;;\n" +
		";1кВт;03.2011 года;г. Саратов;;;" + "\"Главный механик\nОсипов Алексей Викторович тел.(927) 145-39-55\nЗам. Гл.механика\nСодома Владислав Ильич тел. (927) 145-39-55\";;;\n"
	records, file, firstLine, err := openBitrix([]byte(data))
	if err != nil {
		t.Fatal(err)
	}
	rows, report, err := parseBitrix(records, file.Headers, file.Mapping, firstLine)
	if err != nil || report.Skipped != 0 {
		t.Fatalf("rows=%d report=%+v err=%v", len(rows), report, err)
	}
	if len(rows) != 4 {
		t.Fatalf("want 4 contacts, got %+v", rows)
	}
	if rows[0].name != "Ушаков Евгений Рудольфович" || len(rows[0].phones) != 2 || rows[0].company != "" {
		t.Fatalf("free-mail row: %+v", rows[0])
	}
	if rows[1].company != "zaonovel.ru" || rows[1].companyKey != "domain:zaonovel.ru" || rows[1].details["importDomain"] != "zaonovel.ru" || len(rows[1].phones) != 2 {
		t.Fatalf("corporate-domain row: %+v", rows[1])
	}
	if rows[2].position != "Главный механик" || rows[2].name != "Осипов Алексей Викторович" {
		t.Fatalf("first person: %+v", rows[2])
	}
	if rows[3].position != "Зам. гл. механика" || rows[3].name != "Содома Владислав Ильич" || len(rows[3].phones) != 1 {
		t.Fatalf("second person sharing phone: %+v", rows[3])
	}
}

func TestNormalizeINNFormats(t *testing.T) {
	for input, want := range map[string]string{
		"7736050003": "7736050003", "77 3605 0003": "7736050003",
		"7736050003.0": "7736050003", "7.736050003E9": "7736050003",
		" 7736050003 ": "7736050003",
	} {
		if got := normalizeINN(input); got != want {
			t.Fatalf("normalizeINN(%q)=%q want %q", input, got, want)
		}
	}
}
