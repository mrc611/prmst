package main

import (
	"bytes"
	"crypto/sha256"
	"database/sql"
	"encoding/csv"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"unicode"
	"unicode/utf8"

	"golang.org/x/text/encoding/charmap"
)

type importIssue struct {
	Line   int    `json:"line"`
	Reason string `json:"reason"`
}

type importReport struct {
	Companies  int           `json:"companies"`
	Updated    int           `json:"updated"`
	Rows       int           `json:"rows"`
	Created    int           `json:"created"`
	Duplicates int           `json:"duplicates"`
	Skipped    int           `json:"skipped"`
	Repeated   bool          `json:"repeated"`
	Issues     []importIssue `json:"issues"`
}

type importedContact struct {
	line                                int
	name, company, inn, position, email string
	phones                              map[string]string
	companyPhones                       []string
	companyDomain, companyKey           string
	originalINN, comment                string
	details                             map[string]string
}

var extensionSuffix = regexp.MustCompile(`(?i)\s*(?:доб[.]?|вн[.]?|ext[.]?|#)\s*:?\s*([0-9]+)\s*$`)

func normalizedPhone(value string) string {
	value = extensionSuffix.ReplaceAllString(value, "")
	digits := strings.Map(func(ch rune) rune {
		if ch >= '0' && ch <= '9' {
			return ch
		}
		return -1
	}, value)
	if !strings.HasPrefix(strings.TrimSpace(value), "+") {
		if len(digits) == 10 {
			digits = "7" + digits
		} else if len(digits) == 11 && digits[0] == '8' {
			digits = "7" + digits[1:]
		}
	}
	if len(digits) < 10 || len(digits) > 15 {
		return ""
	}
	return "+" + digits
}

func validTaxID(value string) bool {
	if strings.Trim(value, "0") == "" {
		return false
	}
	for _, ch := range value {
		if ch < '0' || ch > '9' {
			return false
		}
	}
	check := func(weights []int, at int) bool {
		sum := 0
		for i, weight := range weights {
			sum += int(value[i]-'0') * weight
		}
		return sum%11%10 == int(value[at]-'0')
	}
	switch len(value) {
	case 10:
		return check([]int{2, 4, 10, 3, 5, 9, 4, 6, 8}, 9)
	case 12:
		return check([]int{7, 2, 4, 10, 3, 5, 9, 4, 6, 8}, 10) &&
			check([]int{3, 7, 2, 4, 10, 3, 5, 9, 4, 6, 8}, 11)
	}
	return false
}

type importColumns struct {
	Headers []string         `json:"headers"`
	Mapping map[string][]int `json:"mapping"`
	Sample  [][]string       `json:"sample"`
}

var columnAliases = map[string][]string{
	"name":          {"фио", "ф.и.о.", "фио контакта", "контактное лицо", "контакт", "full name", "name", "фио руководителя"},
	"first":         {"имя", "first name"},
	"last":          {"фамилия", "last name"},
	"middle":        {"отчество", "middle name"},
	"company":       {"компания", "название компании", "наименование", "наименование компании", "организация", "название", "контрагент", "company", "наименование организации", "клиент", "наименование клиента", "название клиента", "покупатель", "заказчик"},
	"inn":           {"инн", "инн компании", "инн организации", "реквизиты: инн", "inn"},
	"position":      {"должность", "position"},
	"comment":       {"комментарий", "комментарии", "примечание", "заметка", "comments", "comment", "описание"},
	"companyEmail":  {"email компании", "e-mail компании", "электронная почта компании"},
	"legalName":     {"полное наименование", "полное название", "полное наименование организации"},
	"kpp":           {"кпп", "кпп компании", "реквизиты: кпп"},
	"ogrn":          {"огрн", "огрнип", "огрн/огрнип", "реквизиты: огрн"},
	"okpo":          {"окпо"},
	"address":       {"адрес", "фактический адрес", "адрес компании", "почтовый адрес"},
	"legalAddress":  {"юридический адрес", "юр. адрес", "юр адрес"},
	"city":          {"город", "населенный пункт", "населённый пункт"},
	"region":        {"регион", "область", "регион/город"},
	"website":       {"сайт", "сайт компании", "корпоративный сайт", "website", "web"},
	"bank":          {"банк", "наименование банка"},
	"bik":           {"бик", "бик банка"},
	"account":       {"расчетный счет", "расчётный счёт", "р/с"},
	"correspondent": {"корреспондентский счет", "корреспондентский счёт", "к/с"},
	"director":      {"директор", "генеральный директор", "руководитель"},
	"industry":      {"отрасль", "вид деятельности", "оквэд"},
	"phone":         {"мобильный", "рабочий", "тел.", "тел", "сотовый", "мобильный (тел.)", "рабочий (тел.)"},
	"companyPhone":  {}, "extra": {},
	"email": {"e-mail", "email", "электронная почта", "почта", "рабочий e-mail", "рабочий email", "рабочий e-mail (e-mail)"},
}

func normalizeImportHeader(value string) string {
	value = strings.ToLower(strings.TrimSpace(strings.ReplaceAll(value, "ё", "е")))
	value = strings.NewReplacer("_", " ", "-", " ", ".", " ", ":", " ", "№", " ", "(", " ", ")", " ").Replace(value)
	return strings.Join(strings.Fields(value), " ")
}

// isPhoneHeader avoids matching "тел" inside unrelated words such as
// "руководитель", which the plain substring test classified as a phone.
func isPhoneHeader(key string) bool {
	if strings.Contains(key, "телефон") || strings.Contains(key, "phone") ||
		strings.Contains(key, "моб") || strings.Contains(key, "сотов") {
		return true
	}
	for _, word := range strings.Fields(key) {
		if word == "тел" {
			return true
		}
	}
	return false
}

func classifyImportHeader(header string) string {
	key := normalizeImportHeader(header)
	for target, aliases := range columnAliases {
		for _, alias := range aliases {
			if key == normalizeImportHeader(alias) {
				return target
			}
		}
	}
	switch {
	case strings.Contains(key, "инн"):
		return "inn"
	case strings.Contains(key, "кпп"):
		return "kpp"
	case strings.Contains(key, "огрн"):
		return "ogrn"
	case strings.Contains(key, "почт") && (strings.Contains(key, "компан") || strings.Contains(key, "организац")):
		return "companyEmail"
	case strings.Contains(key, "email") || strings.Contains(key, "e mail") || strings.Contains(key, "электрон") || strings.Contains(key, "почта"):
		return "email"
	case isPhoneHeader(key):
		if strings.Contains(key, "компан") || strings.Contains(key, "организац") || strings.Contains(key, "офис") || strings.Contains(key, "клиент") {
			return "companyPhone"
		}
		return "phone"
	case strings.Contains(key, "должност") || strings.Contains(key, "position"):
		return "position"
	case strings.Contains(key, "фио") || strings.Contains(key, "контактное лицо") || strings.Contains(key, "контакт") || strings.Contains(key, "full name"):
		return "name"
	case strings.Contains(key, "фамил") || key == "surname":
		return "last"
	case strings.Contains(key, "отчеств"):
		return "middle"
	case strings.Contains(key, "имя") || key == "first name":
		return "first"
	case strings.Contains(key, "руководител") || strings.Contains(key, "генеральный директор"):
		return "director"
	case strings.Contains(key, "коммент") || strings.Contains(key, "примеч") || strings.Contains(key, "замет") || strings.Contains(key, "описан"):
		return "comment"
	case strings.Contains(key, "компан") || strings.Contains(key, "организац") || strings.Contains(key, "контрагент") ||
		strings.Contains(key, "наименование") || strings.Contains(key, "название") ||
		strings.Contains(key, "покупател") || strings.Contains(key, "заказчик"):
		return "company"
	default:
		return ""
	}
}

var scientificNumber = regexp.MustCompile(`^[+-]?[0-9]+(?:[.,][0-9]+)?[eE][+-]?[0-9]+$`)

// normalizeINN drops formatting that real exports add to a numeric INN cell:
// spaces, a trailing ".0" from spreadsheet floats and scientific notation.
// The checksum in validTaxID still decides whether the result is accepted.
func normalizeINN(value string) string {
	value = strings.TrimSpace(value)
	if scientificNumber.MatchString(value) {
		if parsed, err := strconv.ParseFloat(strings.Replace(value, ",", ".", 1), 64); err == nil && parsed > 0 {
			value = strconv.FormatFloat(parsed, 'f', 0, 64)
		}
	}
	value = regexp.MustCompile(`[.,]0+$`).ReplaceAllString(value, "")
	digits := strings.Map(func(ch rune) rune {
		if ch >= '0' && ch <= '9' {
			return ch
		}
		return -1
	}, value)
	return digits
}

// openBitrix reads the whole table and locates the header row. Title rows
// above the headers (common in Excel and copied tables) are skipped: the
// header row is the one among the first ten that classifies to the most
// known fields. Rows may be ragged; parseBitrix pads or merges surplus cells.
func openBitrix(data []byte) ([][]string, importColumns, int, error) {
	file := importColumns{Mapping: map[string][]int{}, Sample: [][]string{}}
	data = bytes.TrimPrefix(data, []byte{0xef, 0xbb, 0xbf})
	if !utf8.Valid(data) {
		decoded, err := charmap.Windows1251.NewDecoder().Bytes(data)
		if err != nil {
			return nil, file, 0, err
		}
		data = decoded
	}
	var bestRows [][]string
	bestHeader := 0
	var bestScore [3]int
	found := false
	for _, delimiter := range []rune{';', ',', '\t', '|'} {
		candidate := csv.NewReader(bytes.NewReader(data))
		candidate.Comma = delimiter
		candidate.FieldsPerRecord = -1
		candidate.LazyQuotes = true
		var rows [][]string
		failures := 0
		for {
			record, err := candidate.Read()
			if err == io.EOF {
				break
			}
			if err != nil {
				failures++
				if failures > 10 {
					break
				}
				continue
			}
			failures = 0
			if len(record) > 0 {
				rows = append(rows, record)
			}
		}
		limit := min(10, len(rows))
		for i := 0; i < limit; i++ {
			fields := rows[i]
			if len(fields) == 0 || len(fields) > 250 {
				continue
			}
			classified := 0
			for _, header := range fields {
				if classifyImportHeader(header) != "" {
					classified++
				}
			}
			score := [3]int{classified, len(fields), -i}
			if !found || score[0] > bestScore[0] ||
				(score[0] == bestScore[0] && (score[1] > bestScore[1] ||
					(score[1] == bestScore[1] && score[2] > bestScore[2]))) {
				found, bestRows, bestHeader, bestScore = true, rows, i, score
			}
		}
	}
	if !found {
		return nil, file, 0, errors.New("не удалось определить столбцы CSV или их больше 250")
	}
	file.Headers = bestRows[bestHeader]
	for i, header := range file.Headers {
		if target := classifyImportHeader(header); target != "" {
			file.Mapping[target] = append(file.Mapping[target], i)
		}
	}
	records := bestRows[bestHeader+1:]
	for _, record := range records {
		if len(file.Sample) >= 3 {
			break
		}
		file.Sample = append(file.Sample, record)
	}
	// 1-based line of the first data row in the source file.
	return records, file, bestHeader + 2, nil
}

var emailPattern = regexp.MustCompile("(?i)[a-z0-9.!#$%&'*+/=?^_\x60{|}~-]+@[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+")
var phonePattern = regexp.MustCompile(`(?:\+?7|8)[\s().-]*\d[\d\s().-]{8,16}\d(?:\s*(?:доб\.?|вн\.?|ext\.?|#)\s*\d+)?|\(\d{3,5}\)[\s().-]*\d[\d\s().-]{3,12}\d(?:\s*(?:доб\.?|вн\.?|ext\.?|#)\s*\d+)?`)
var phoneContinuationPattern = regexp.MustCompile(`(?:,|;|/|\sи\s+)(\d[\d\s.-]{4,8}\d)`)
var unicodeDashes = strings.NewReplacer("\u2010", "-", "\u2011", "-", "\u2012", "-", "\u2013", "-", "\u2014", "-", "\u2015", "-", "\u2212", "-")

func normalizeDashes(value string) string { return unicodeDashes.Replace(value) }

func digitsOnly(value string) string {
	return strings.Map(func(ch rune) rune {
		if ch >= '0' && ch <= '9' {
			return ch
		}
		return -1
	}, value)
}

func extractPhones(value string) map[string]string {
	value = normalizeDashes(value)
	result := map[string]string{}
	add := func(raw string) string {
		raw = strings.TrimSpace(raw)
		phone := normalizedPhone(raw)
		if phone == "" {
			return ""
		}
		key := phone
		if suffix := extensionSuffix.FindStringSubmatch(raw); suffix != nil {
			key += "#" + suffix[1]
		}
		if _, ok := result[key]; !ok {
			result[key] = raw
		}
		return phone
	}
	spans := phonePattern.FindAllStringIndex(value, -1)
	previousNational := ""
	for _, span := range spans {
		phone := add(value[span[0]:span[1]])
		if phone != "" {
			digits := strings.TrimPrefix(phone, "+7")
			if len(digits) == 10 {
				previousNational = digits
			}
		}
	}
	if previousNational != "" {
		for _, match := range phoneContinuationPattern.FindAllStringSubmatchIndex(value, -1) {
			start, end := match[2], match[3]
			overlaps := false
			for _, span := range spans {
				if start < span[1] && end > span[0] {
					overlaps = true
					break
				}
			}
			if overlaps {
				continue
			}
			digits := digitsOnly(value[start:end])
			if len(digits) < 5 || len(digits) > 7 {
				continue
			}
			candidate := "+7" + previousNational[:10-len(digits)] + digits
			key := candidate
			raw := strings.TrimSpace(value[start:end])
			if _, ok := result[key]; !ok {
				result[key] = raw
			}
		}
	}
	return result
}

var fioPattern = regexp.MustCompile(`[А-ЯЁA-Z][а-яёa-z-]+\s+[А-ЯЁA-Z][а-яёa-z-]+(?:\s+[А-ЯЁA-Z][а-яёa-z-]+)?`)
var wordPattern = regexp.MustCompile(`[\p{L}]+(?:-[\p{L}]+)*`)
var parenPattern = regexp.MustCompile(`\(([^()]*)\)`)

var freeEmailDomains = map[string]bool{
	"mail.ru": true, "bk.ru": true, "list.ru": true, "inbox.ru": true, "ya.ru": true, "yandex.ru": true,
	"yandex.com": true, "gmail.com": true, "outlook.com": true, "hotmail.com": true, "live.com": true,
	"rambler.ru": true, "proton.me": true, "protonmail.com": true, "icloud.com": true, "me.com": true,
	"aol.com": true, "yahoo.com": true, "narod.ru": true, "nm.ru": true,
}

func emailDomain(email string) string {
	at := strings.LastIndex(email, "@")
	if at < 0 {
		return ""
	}
	return strings.ToLower(strings.Trim(strings.TrimSpace(email[at+1:]), "."))
}

func corporateEmailDomain(email string) string {
	domain := emailDomain(email)
	if domain == "" || !strings.Contains(domain, ".") {
		return ""
	}
	for free := range freeEmailDomains {
		if domain == free || strings.HasSuffix(domain, "."+free) {
			return ""
		}
	}
	return domain
}

func chooseCorporateDomain(emails []string) string {
	counts := map[string]int{}
	order := []string{}
	for _, email := range emails {
		if domain := corporateEmailDomain(email); domain != "" {
			if counts[domain] == 0 {
				order = append(order, domain)
			}
			counts[domain]++
		}
	}
	best := ""
	for _, domain := range order {
		if counts[domain] > counts[best] {
			best = domain
		}
	}
	return best
}

func normalizedCompanyKey(value string) string {
	var builder strings.Builder
	lastSpace := true
	for _, ch := range strings.ToLower(strings.ReplaceAll(value, "ё", "е")) {
		if unicode.IsLetter(ch) || unicode.IsDigit(ch) {
			builder.WriteRune(ch)
			lastSpace = false
		} else if !lastSpace {
			builder.WriteByte(' ')
			lastSpace = true
		}
	}
	return strings.TrimSpace(builder.String())
}

var translit = map[rune]string{
	'а': "a", 'б': "b", 'в': "v", 'г': "g", 'д': "d", 'е': "e", 'ё': "e", 'ж': "zh", 'з': "z", 'и': "i",
	'й': "y", 'к': "k", 'л': "l", 'м': "m", 'н': "n", 'о': "o", 'п': "p", 'р': "r", 'с': "s", 'т': "t",
	'у': "u", 'ф': "f", 'х': "kh", 'ц': "ts", 'ч': "ch", 'ш': "sh", 'щ': "shch", 'ъ': "", 'ы': "y", 'ь': "", 'э': "e", 'ю': "yu", 'я': "ya",
}

func latinSkeleton(value string) string {
	var builder strings.Builder
	last := rune(0)
	for _, ch := range strings.ToLower(value) {
		text := string(ch)
		if replacement, ok := translit[ch]; ok {
			text = replacement
		}
		for _, out := range text {
			if out < 'a' || out > 'z' || strings.ContainsRune("aeiouy", out) || out == last {
				continue
			}
			builder.WriteRune(out)
			last = out
		}
	}
	return builder.String()
}

func emailMatchesPerson(email, name string) bool {
	at := strings.LastIndex(email, "@")
	if at < 0 {
		return false
	}
	local := latinSkeleton(email[:at])
	if len(local) < 2 {
		return false
	}
	for _, word := range wordPattern.FindAllString(name, -1) {
		skeleton := latinSkeleton(word)
		if len(skeleton) >= 2 && (strings.Contains(local, skeleton) || strings.Contains(skeleton, local)) {
			return true
		}
	}
	return false
}

type positionLabel struct{ norm, label string }

var positionLabels = []positionLabel{
	{"генеральный директор", "Генеральный директор"}, {"коммерческий директор", "Коммерческий директор"},
	{"технический директор", "Технический директор"}, {"финансовый директор", "Финансовый директор"},
	{"заместитель директора", "Заместитель директора"}, {"зам директора", "Заместитель директора"},
	{"зам гл механика", "Зам. гл. механика"}, {"заместитель гл механика", "Зам. гл. механика"},
	{"руководитель компании", "Руководитель компании"}, {"главный механик", "Главный механик"},
	{"главный инженер", "Главный инженер"}, {"главный технолог", "Главный технолог"},
	{"начальник производства", "Начальник производства"}, {"начальник цеха", "Начальник цеха"},
	{"директор", "Директор"}, {"руководитель", "Руководитель"}, {"начальник", "Начальник"},
	{"учредитель", "Учредитель"}, {"владелец", "Владелец"}, {"снабженец", "Снабженец"},
	{"менеджер", "Менеджер"}, {"инженер", "Инженер"}, {"технолог", "Технолог"}, {"мастер", "Мастер"},
	{"администратор", "Администратор"}, {"продавец", "Продавец"}, {"сотрудник", "Сотрудник"},
}

var positionWords = map[string]bool{
	"директор": true, "генеральный": true, "коммерческий": true, "технический": true, "финансовый": true,
	"заместитель": true, "зам": true, "гл": true, "руководитель": true, "компании": true, "главный": true,
	"механик": true, "механика": true, "инженер": true, "технолог": true, "начальник": true, "производства": true,
	"цеха": true, "менеджер": true, "снабженец": true, "мастер": true, "владелец": true, "учредитель": true,
	"администратор": true, "продавец": true, "сотрудник": true, "по": true, "и": true,
}

var nameStopWords = map[string]bool{
	"тел": true, "телефон": true, "факс": true, "email": true, "e": true, "mail": true, "почта": true, "доб": true,
	"моб": true, "мобильный": true, "сотовый": true, "рабочий": true, "контакт": true, "контакты": true,
	"контактное": true, "ответственный": true, "ответственное": true, "лицо": true, "г": true, "город": true,
	"область": true, "край": true, "район": true, "р": true, "он": true, "поселок": true, "п": true, "село": true,
	"с": true, "деревня": true, "д": true, "улица": true, "ул": true, "дом": true, "лазер": true, "станок": true,
	"квт": true, "введен": true, "экспл": true, "года": true, "год": true, "приемная": true,
}

func normalizedWord(value string) string {
	return strings.ToLower(strings.ReplaceAll(value, "ё", "е"))
}

func normalizePositionText(value string) string {
	mapped := strings.Map(func(ch rune) rune {
		if unicode.IsLetter(ch) || unicode.IsDigit(ch) {
			return unicode.ToLower(ch)
		}
		return ' '
	}, strings.ReplaceAll(value, "ё", "е"))
	return strings.Join(strings.Fields(mapped), " ")
}

func positionFromNorm(norm string) string {
	for _, item := range positionLabels {
		if norm == item.norm || strings.HasPrefix(norm, item.norm+" ") {
			return item.label
		}
	}
	return ""
}

func isPositionOnly(value string) (string, bool) {
	norm := normalizePositionText(value)
	label := positionFromNorm(norm)
	if label == "" {
		return "", false
	}
	for _, item := range positionLabels {
		if strings.HasPrefix(norm, item.norm) {
			rest := strings.Fields(strings.TrimSpace(norm[len(item.norm):]))
			if len(rest) > 3 {
				return "", false
			}
			for _, word := range rest {
				if !positionWords[word] {
					return "", false
				}
			}
			return item.label, true
		}
	}
	return "", false
}

func positionSuffix(tokens []string) string {
	words := make([]string, len(tokens))
	for i, token := range tokens {
		words[i] = normalizedWord(token)
	}
	for _, item := range positionLabels {
		prefix := strings.Fields(item.norm)
		if len(words) < len(prefix) {
			continue
		}
		match := true
		for i, word := range prefix {
			if words[len(words)-len(prefix)+i] != word {
				match = false
				break
			}
		}
		if match {
			return item.label
		}
	}
	return ""
}

func isCapitalizedWord(value string) bool {
	for _, ch := range value {
		return unicode.IsUpper(ch)
	}
	return false
}

func personNameSpan(tokens []string, allowSingle bool) (string, int, int) {
	start := 0
	for start < len(tokens) {
		word := normalizedWord(tokens[start])
		if word == "контакт" || word == "контактное" || word == "ответственный" || word == "ответственное" || word == "лицо" || word == "г" {
			start++
			continue
		}
		break
	}
	for i := start; i < len(tokens); i++ {
		if !isCapitalizedWord(tokens[i]) || nameStopWords[normalizedWord(tokens[i])] || positionWords[normalizedWord(tokens[i])] {
			continue
		}
		j := i
		for j < len(tokens) && j-i < 3 && isCapitalizedWord(tokens[j]) && !nameStopWords[normalizedWord(tokens[j])] && !positionWords[normalizedWord(tokens[j])] {
			j++
		}
		if j-i >= 2 {
			return strings.Join(tokens[i:j], " "), i, j
		}
		if allowSingle && j-i == 1 {
			return tokens[i], i, j
		}
	}
	return "", -1, -1
}

type extractedPerson struct {
	name, position, email string
	phones                map[string]string
}

type fragmentInfo struct {
	emails   []string
	phones   map[string]string
	position string
	name     string
	residual string
}

func analyzeFragment(fragment string, allowSingle bool) fragmentInfo {
	info := fragmentInfo{phones: extractPhones(fragment)}
	info.emails = emailPattern.FindAllString(fragment, -1)
	text := emailPattern.ReplaceAllString(fragment, " ")
	text = phonePattern.ReplaceAllString(text, " ")
	text = phoneContinuationPattern.ReplaceAllString(text, " ")
	for _, match := range parenPattern.FindAllStringSubmatch(text, -1) {
		if info.position == "" {
			info.position = positionFromNorm(normalizePositionText(match[1]))
		}
	}
	text = parenPattern.ReplaceAllString(text, " ")
	tokens := wordPattern.FindAllString(text, -1)
	if info.position == "" {
		info.position = positionFromNorm(normalizePositionText(strings.Join(tokens, " ")))
	}
	if info.position == "" {
		info.position = positionSuffix(tokens)
	}
	name, from, to := personNameSpan(tokens, allowSingle)
	info.name = name
	kept := []string{}
	for i, token := range tokens {
		word := normalizedWord(token)
		if from >= 0 && i >= from && i < to {
			continue
		}
		if nameStopWords[word] || positionWords[word] {
			continue
		}
		kept = append(kept, token)
	}
	info.residual = strings.Join(kept, " ")
	return info
}

func mergePhoneMaps(target, source map[string]string) {
	for key, value := range source {
		if _, ok := target[key]; !ok {
			target[key] = value
		}
	}
}

func extractPeople(cells []string, headers []string, mapping map[string][]int, commentOnly bool) ([]*extractedPerson, map[int]string) {
	fieldOf := make([]string, len(cells))
	for field, indices := range mapping {
		for _, index := range indices {
			if index >= 0 && index < len(fieldOf) && fieldOf[index] == "" {
				fieldOf[index] = field
			}
		}
	}
	headerAt := func(i int) string {
		if i >= 0 && i < len(headers) {
			return headers[i]
		}
		return ""
	}
	categoryOf := func(i int) string {
		field := fieldOf[i]
		if field == "" {
			field = classifyImportHeader(headerAt(i))
		}
		switch field {
		case "inn", "kpp", "ogrn", "okpo", "bik", "account", "correspondent", "company", "legalName", "companyPhone", "city", "region", "address", "legalAddress", "website", "bank", "position":
			return ""
		case "comment":
			if commentOnly {
				return "comment"
			}
			return ""
		case "name", "first", "last", "middle":
			if commentOnly {
				return ""
			}
			return "name"
		case "extra", "director":
			if commentOnly {
				return ""
			}
			return field
		case "email", "phone":
			if commentOnly {
				return ""
			}
			return "contact"
		default:
			if commentOnly {
				return ""
			}
			if fieldOf[i] != "" {
				return ""
			}
			return "contact"
		}
	}
	var persons []*extractedPerson
	residual := map[int]string{}
	addResidual := func(column int, value string) {
		value = strings.TrimSpace(value)
		if value == "" {
			return
		}
		if residual[column] != "" {
			residual[column] += "\n"
		}
		residual[column] += value
	}
	pendingPosition := ""
	pendingPhones := map[string]string{}
	var pendingEmails, ambiguousEmails []string
	addEmail := func(person *extractedPerson, email string) {
		if person.email == "" {
			person.email = email
		} else if person.email != email {
			ambiguousEmails = append(ambiguousEmails, email)
		}
	}
	for column, rawCell := range cells {
		category := categoryOf(column)
		if category == "" {
			continue
		}
		cell := normalizeDashes(rawCell)
		fragments := strings.FieldsFunc(cell, func(ch rune) bool { return ch == '\n' || ch == '\r' || ch == ';' })
		if len(fragments) == 0 {
			continue
		}
		cellHasContact := emailPattern.MatchString(cell) || len(extractPhones(cell)) > 0
		for _, fragment := range fragments {
			fragment = strings.TrimSpace(fragment)
			if fragment == "" {
				continue
			}
			info := analyzeFragment(fragment, category == "name" || emailPattern.MatchString(fragment) || len(extractPhones(fragment)) > 0)
			if info.name != "" && (category == "contact" || category == "comment") && !cellHasContact && category != "extra" {
				addResidual(column, fragment)
				continue
			}
			if label, only := isPositionOnly(fragment); only && info.name == "" && len(info.emails) == 0 && len(info.phones) == 0 {
				if strings.HasPrefix(fragment, "(") && len(persons) > 0 && persons[len(persons)-1].position == "" {
					persons[len(persons)-1].position = label
				} else {
					pendingPosition = label
				}
				continue
			}
			if info.name != "" {
				var person *extractedPerson
				key := normalizedCompanyKey(info.name)
				for _, existing := range persons {
					if normalizedCompanyKey(existing.name) == key {
						person = existing
						break
					}
				}
				if person == nil {
					person = &extractedPerson{name: info.name, phones: map[string]string{}}
					persons = append(persons, person)
				}
				if pendingPosition != "" {
					if person.position == "" {
						person.position = pendingPosition
					}
					pendingPosition = ""
				} else if info.position != "" && person.position == "" {
					person.position = info.position
				}
				mergePhoneMaps(person.phones, info.phones)
				for _, email := range info.emails {
					addEmail(person, email)
				}
				addResidual(column, info.residual)
				continue
			}
			if len(info.phones) > 0 || len(info.emails) > 0 {
				if len(persons) > 0 {
					person := persons[len(persons)-1]
					if info.position != "" && person.position == "" {
						person.position = info.position
					}
					mergePhoneMaps(person.phones, info.phones)
					for _, email := range info.emails {
						addEmail(person, email)
					}
				} else {
					mergePhoneMaps(pendingPhones, info.phones)
					pendingEmails = append(pendingEmails, info.emails...)
				}
				addResidual(column, info.residual)
				continue
			}
			if info.position != "" {
				pendingPosition = info.position
				continue
			}
			addResidual(column, fragment)
		}
	}
	if len(persons) == 0 {
		return persons, residual
	}
	if len(pendingPhones) > 0 {
		mergePhoneMaps(persons[0].phones, pendingPhones)
	}
	assignEmails := func(emails []string, preferFirst bool) {
		for _, email := range emails {
			found := false
			for _, person := range persons {
				if person.email == email {
					found = true
					break
				}
			}
			if found {
				continue
			}
			target := persons[0]
			if !preferFirst {
				target = persons[len(persons)-1]
			}
			for _, person := range persons {
				if person.email == "" && emailMatchesPerson(email, person.name) {
					target = person
					break
				}
			}
			if target.email != "" {
				for _, person := range persons {
					if person.email == "" {
						target = person
						break
					}
				}
			}
			if target.email == "" {
				target.email = email
			}
		}
	}
	assignEmails(pendingEmails, true)
	assignEmails(ambiguousEmails, false)
	return persons, residual
}

func uniqueCompanyPhones(values []string) []string {
	result := []string{}
	seen := map[string]bool{}
	for _, value := range values {
		key := normalizedPhone(value)
		if key == "" || seen[key] {
			continue
		}
		seen[key] = true
		result = append(result, strings.TrimSpace(value))
	}
	return result
}

func extractPersonFields(row *importedContact, cells []string, nameColumns, emailColumns, phoneColumns, commentColumns, extraColumns, companyPhoneColumns, numericColumns []int) {
	isMapped := func(index int, indices []int) bool {
		for _, candidate := range indices {
			if candidate == index {
				return true
			}
		}
		return false
	}
	seen := map[string]bool{}
	for phone := range row.phones {
		seen[phone] = true
	}
	for index, value := range cells {
		if len(row.phones) > 0 && isMapped(index, commentColumns) {
			continue
		}
		// Scan every source cell: Bitrix and third-party exports often put a
		// person's name, phone and email into a single unlabeled field.
		allowName := true
		allowEmail := true
		allowPhone := true
		if allowEmail && row.email == "" {
			row.email = emailPattern.FindString(value)
		}
		// Digit-heavy requisites (ИНН, КПП, счета) must not be scanned for
		// phones: "77 3605 0003" otherwise becomes a phantom +7 number.
		if allowPhone && !isMapped(index, companyPhoneColumns) && !isMapped(index, numericColumns) {
			for _, match := range phonePattern.FindAllString(value, -1) {
				phone := normalizedPhone(match)
				if phone == "" {
					continue
				}
				ext := ""
				if suffix := extensionSuffix.FindStringSubmatch(match); suffix != nil {
					ext = suffix[1]
				}
				key := phone
				if ext != "" {
					key += "#" + ext
				}
				if !seen[key] {
					row.phones[key] = strings.TrimSpace(match)
					seen[key] = true
				}
			}
		}
		if allowName && row.name == "" {
			clean := emailPattern.ReplaceAllString(value, " ")
			clean = phonePattern.ReplaceAllString(clean, " ")
			if fio := fioPattern.FindString(clean); fio != "" && row.name == "" {
				row.name = fio
			}
		}
	}
}

func parseBitrix(records [][]string, headers []string, mapping map[string][]int, firstLine int) ([]importedContact, importReport, error) {
	report := importReport{Issues: []importIssue{}}

	var rows []importedContact
	for index, cells := range records {
		report.Rows++
		if report.Rows > 20000 {
			return nil, report, errors.New("максимум 20 000 строк")
		}
		line := firstLine + index
		// Ragged rows: a surplus separator lands in the last column (usually
		// the comment), missing trailing cells read as empty via at().
		if len(headers) > 0 && len(cells) > len(headers) {
			merged := append([]string{}, cells[:len(headers)-1]...)
			surplus := make([]string, 0, len(cells)-len(headers)+1)
			for _, part := range cells[len(headers)-1:] {
				if part = strings.TrimSpace(part); part != "" {
					surplus = append(surplus, part)
				}
			}
			cells = append(merged, strings.Join(surplus, "; "))
		}
		for i := range cells {
			cells[i] = normalizeDashes(cells[i])
		}
		at := func(i int) string {
			if i < 0 || i >= len(cells) {
				return ""
			}
			return strings.TrimSpace(cells[i])
		}
		get := func(key string) string {
			for _, i := range mapping[key] {
				if value := at(i); value != "" {
					return value
				}
			}
			return ""
		}
		name := get("name")
		if name == "" {
			name = strings.Join(strings.Fields(strings.Join([]string{get("last"), get("first"), get("middle")}, " ")), " ")
		}
		originalName := name
		row := importedContact{line: line, name: name, company: get("company"),
			inn: normalizeINN(get("inn")), position: get("position"),
			email: get("email"), phones: map[string]string{}, details: map[string]string{}, originalINN: get("inn")}
		if row.company == "" {
			row.company = get("legalName")
		}
		for _, field := range []string{"companyEmail", "legalName", "kpp", "ogrn", "okpo", "address", "legalAddress", "city", "region", "website", "bank", "bik", "account", "correspondent", "director", "industry"} {
			if value := get(field); value != "" {
				row.details[field] = value
			}
		}
		for _, index := range mapping["extra"] {
			if value := at(index); value != "" {
				row.details["extra:"+strconv.Itoa(index+1)+":"+headers[index]] = value
			}
		}
		var comments []string
		for _, index := range mapping["comment"] {
			if value := at(index); value != "" {
				comments = append(comments, value)
			}
		}
		row.comment = strings.Join(comments, "\n")
		// Treat labeled and free-text contact fields consistently. Extracted
		// values fill blank fields while the original text stays available in
		// comments and extra company details for review.
		nameColumns := append(append([]int{}, mapping["name"]...), mapping["first"]...)
		nameColumns = append(nameColumns, mapping["last"]...)
		nameColumns = append(nameColumns, mapping["middle"]...)
		if row.name != "" {
			row.name = strings.TrimSpace(row.name)
		}
		numericColumns := append(append(append([]int{}, mapping["inn"]...), mapping["kpp"]...), mapping["ogrn"]...)
		numericColumns = append(numericColumns, mapping["bik"]...)
		numericColumns = append(numericColumns, mapping["account"]...)
		numericColumns = append(numericColumns, mapping["correspondent"]...)
		numericColumns = append(numericColumns, mapping["okpo"]...)
		people, peopleResidual := extractPeople(cells, headers, mapping, false)
		if len(people) == 0 {
			commentPeople, commentResidual := extractPeople(cells, headers, mapping, true)
			if len(commentPeople) > 0 {
				people = commentPeople
				for column, value := range commentResidual {
					peopleResidual[column] = value
				}
			}
		}
		extractPersonFields(&row, cells, nameColumns, mapping["email"], mapping["phone"], mapping["comment"], mapping["extra"], mapping["companyPhone"], numericColumns)
		for _, i := range mapping["companyPhone"] {
			for _, value := range strings.FieldsFunc(at(i), func(r rune) bool { return r == ';' || r == '\n' || r == '/' }) {
				value = strings.TrimSpace(value)
				if normalizedPhone(value) != "" {
					duplicate := false
					for _, existing := range row.companyPhones {
						if normalizedPhone(existing) == normalizedPhone(value) {
							duplicate = true
							break
						}
					}
					if !duplicate {
						row.companyPhones = append(row.companyPhones, value)
					}
				}
			}
		}
		if row.name != "" {
			for _, i := range mapping["comment"] {
				raw := at(i)
				if fioPattern.MatchString(raw) && (phonePattern.MatchString(raw) || emailPattern.MatchString(raw)) {
					row.comment = raw
					break
				}
			}
		}
		for _, i := range mapping["extra"] {
			raw := at(i)
			if fioPattern.MatchString(raw) && (phonePattern.MatchString(raw) || emailPattern.MatchString(raw)) {
				residual := emailPattern.ReplaceAllString(raw, " ")
				residual = phonePattern.ReplaceAllString(residual, " ")
				residual = fioPattern.ReplaceAllString(residual, " ")
				residual = strings.TrimSpace(strings.Trim(residual, ",;·—- "))
				key := "extra:" + strconv.Itoa(i+1) + ":" + headers[i]
				if residual == "" {
					delete(row.details, key)
				} else {
					row.details[key] = residual
				}
			}
		}
		if originalName != "" && (emailPattern.MatchString(originalName) || phonePattern.MatchString(originalName)) {
			clean := emailPattern.ReplaceAllString(originalName, " ")
			clean = phonePattern.ReplaceAllString(clean, " ")
			if fio := fioPattern.FindString(clean); fio != "" {
				row.name = fio
			} else {
				row.name = ""
			}
		}
		for _, index := range mapping["extra"] {
			raw := at(index)
			if fioPattern.MatchString(raw) && (phonePattern.MatchString(raw) || emailPattern.MatchString(raw)) {
				residual := emailPattern.ReplaceAllString(raw, " ")
				residual = phonePattern.ReplaceAllString(residual, " ")
				residual = fioPattern.ReplaceAllString(residual, " ")
				residual = strings.TrimSpace(strings.Trim(residual, ",;·—- "))
				key := "extra:" + strconv.Itoa(index+1) + ":" + headers[index]
				if residual == "" {
					delete(row.details, key)
				} else {
					row.details[key] = residual
				}
			}
		}
		if row.name == "" && row.company != "" && row.comment != "" {
			row.details["comment"] = row.comment
		}
		if row.name == "" && row.email == "" && len(row.phones) == 0 && row.company != "" {
			if email := emailPattern.FindString(row.details["companyEmail"]); email != "" {
				row.details["companyEmail"] = email
			}
		}
		if (len(row.inn) == 9 || len(row.inn) == 11) && validTaxID("0"+row.inn) {
			row.inn = "0" + row.inn
		}
		if row.inn != "" && !validTaxID(row.inn) {
			report.Issues = append(report.Issues, importIssue{line, "Неверный ИНН. Строка обработана без ИНН"})
			row.details["originalINN"] = row.inn
			row.inn = ""
		}
		for _, field := range []string{"phone", "companyPhone"} {
			for _, i := range mapping[field] {
				value := at(i)
				if value == "" {
					continue
				}
				if field == "companyPhone" {
					for _, part := range strings.FieldsFunc(value, func(r rune) bool { return r == ';' || r == '\n' || r == '/' }) {
						if normalizedPhone(strings.TrimSpace(part)) != "" {
							row.companyPhones = append(row.companyPhones, strings.TrimSpace(part))
						}
					}
				} else if row.name == "" && emailPattern.FindString(value) == "" && fioPattern.FindString(value) == "" {
					for _, part := range strings.FieldsFunc(value, func(r rune) bool { return r == ';' || r == '\n' || r == '/' }) {
						part = strings.TrimSpace(part)
						if normalizedPhone(part) != "" {
							row.companyPhones = append(row.companyPhones, part)
						}
					}
				}
			}
		}
		if row.name == "" {
			for key, value := range row.phones {
				row.companyPhones = append(row.companyPhones, value)
				delete(row.phones, key)
			}
		}
		row.companyPhones = uniqueCompanyPhones(row.companyPhones)
		if len(people) == 0 && row.name != "" {
			people = []*extractedPerson{{name: row.name, position: row.position, email: row.email, phones: row.phones}}
		}
		numericSet := map[int]bool{}
		for _, column := range numericColumns {
			numericSet[column] = true
		}
		rowEmails := []string{}
		if row.email != "" {
			rowEmails = append(rowEmails, row.email)
		}
		for column, value := range cells {
			if !numericSet[column] {
				rowEmails = append(rowEmails, emailPattern.FindAllString(value, -1)...)
			}
		}
		corpDomain := chooseCorporateDomain(rowEmails)
		explicitCompany := row.company
		if row.company == "" && corpDomain != "" {
			row.company = corpDomain
		}
		if row.company == "" && row.inn != "" {
			row.company = "Организация · " + row.inn
		}
		row.companyDomain = corpDomain
		if corpDomain != "" {
			row.details["importDomain"] = corpDomain
		}
		switch {
		case row.inn != "":
			row.companyKey = "inn:" + row.inn
		case explicitCompany != "":
			row.companyKey = "name:" + normalizedCompanyKey(explicitCompany)
		case corpDomain != "":
			row.companyKey = "domain:" + corpDomain
		case row.company != "":
			row.companyKey = "name:" + normalizedCompanyKey(row.company)
		}
		mappedField := map[int]string{}
		for field, indices := range mapping {
			for _, column := range indices {
				if _, ok := mappedField[column]; !ok {
					mappedField[column] = field
				}
			}
		}
		headerName := func(column int) string {
			if column >= 0 && column < len(headers) && strings.TrimSpace(headers[column]) != "" {
				return headers[column]
			}
			return "Столбец " + strconv.Itoa(column+1)
		}
		for _, column := range mapping["extra"] {
			key := "extra:" + strconv.Itoa(column+1) + ":" + headerName(column)
			if value := strings.TrimSpace(peopleResidual[column]); value == "" {
				delete(row.details, key)
			} else {
				row.details[key] = value
			}
		}
		residualColumns := []int{}
		for column, value := range peopleResidual {
			if strings.TrimSpace(value) != "" && mappedField[column] == "" {
				residualColumns = append(residualColumns, column)
				row.details["extra:"+strconv.Itoa(column+1)+":"+headerName(column)] = strings.TrimSpace(value)
			}
		}
		sort.Ints(residualColumns)
		if len(people) == 0 {
			if row.company == "" {
				report.Skipped++
				report.Issues = append(report.Issues, importIssue{line, "Не удалось найти контакт или компанию в строке"})
				continue
			}
			rows = append(rows, row)
			continue
		}
		delete(row.details, "comment")
		if row.email != "" {
			assigned := false
			for _, person := range people {
				if person.email == row.email {
					assigned = true
					break
				}
			}
			if !assigned {
				target := people[0]
				for _, person := range people {
					if person.email == "" && emailMatchesPerson(row.email, person.name) {
						target = person
						break
					}
				}
				if target.email == "" {
					target.email = row.email
				}
			}
		}
		companyPhones := []string{}
		for _, column := range mapping["companyPhone"] {
			phones := extractPhones(at(column))
			keys := make([]string, 0, len(phones))
			for key := range phones {
				keys = append(keys, key)
			}
			sort.Strings(keys)
			for _, key := range keys {
				companyPhones = append(companyPhones, phones[key])
			}
		}
		row.companyPhones = uniqueCompanyPhones(companyPhones)
		contextParts := []string{}
		if row.details["city"] != "" {
			contextParts = append(contextParts, "Город: "+row.details["city"])
		}
		if row.details["region"] != "" {
			contextParts = append(contextParts, "Регион: "+row.details["region"])
		}
		for _, column := range residualColumns {
			contextParts = append(contextParts, headerName(column)+": "+strings.ReplaceAll(strings.TrimSpace(peopleResidual[column]), "\n", "; "))
		}
		if len(row.companyPhones) > 0 {
			contextParts = append(contextParts, "Телефоны компании: "+strings.Join(row.companyPhones, ", "))
		}
		for _, person := range people {
			out := row
			out.details = map[string]string{}
			for key, value := range row.details {
				out.details[key] = value
			}
			out.phones = map[string]string{}
			for key, value := range person.phones {
				out.phones[key] = value
			}
			out.companyPhones = append([]string{}, row.companyPhones...)
			out.name = person.name
			out.position = person.position
			if out.position == "" {
				out.position = row.position
			}
			out.email = person.email
			if row.companyKey == "" && len(contextParts) > 0 {
				parts := append([]string{}, contextParts...)
				if row.comment != "" {
					parts = append([]string{row.comment}, parts...)
				}
				out.comment = strings.Join(parts, "\n")
			}
			rows = append(rows, out)
		}
	}
	return rows, report, nil
}

func (app *application) importContacts(w http.ResponseWriter, r *http.Request, user account) {
	if user.Role == "manager" {
		fail(w, 403, "Импорт доступен администратору")
		return
	}
	requested, parseErr := strconv.ParseInt(r.URL.Query().Get("owner"), 10, 64)
	if parseErr != nil && r.URL.Query().Get("owner") != "" {
		fail(w, 400, "Проверьте ответственного")
		return
	}
	owner, ok := app.owner(r.Context(), user, requested)
	if !ok {
		fail(w, 400, "Проверьте ответственного")
		return
	}
	source := "bitrix24"
	if r.URL.Query().Get("source") == "document" {
		source = "document"
	}
	if !strings.EqualFold(strings.TrimSpace(strings.SplitN(r.Header.Get("Content-Type"), ";", 2)[0]), "text/csv") {
		fail(w, 415, "Ожидается CSV")
		return
	}
	data, err := io.ReadAll(http.MaxBytesReader(w, r.Body, 12<<20))
	if err != nil {
		fail(w, 413, "Файл превышает лимит 12 МБ")
		return
	}
	records, file, firstLine, err := openBitrix(data)
	if err != nil {
		fail(w, 400, err.Error())
		return
	}
	if r.URL.Query().Get("inspect") == "1" {
		respond(w, 200, file)
		return
	}
	mapping := file.Mapping
	if raw := r.Header.Get("X-CRM-Import-Mapping"); raw != "" {
		mapping = nil
		if err := json.Unmarshal([]byte(raw), &mapping); err != nil {
			fail(w, 400, "Некорректное сопоставление столбцов")
			return
		}
		for field, indices := range mapping {
			if _, known := columnAliases[field]; !known {
				fail(w, 400, "Неизвестное поле импорта")
				return
			}
			for _, index := range indices {
				if index < 0 || index >= len(file.Headers) {
					fail(w, 400, "Столбец отсутствует в файле")
					return
				}
			}
		}
	}
	rows, report, err := parseBitrix(records, file.Headers, mapping, firstLine)
	if err != nil {
		fail(w, 400, err.Error())
		return
	}
	ctx := r.Context()
	commit := r.URL.Query().Get("apply") == "1"
	digest := sha256.Sum256(data)
	tx, err := app.db.BeginTx(ctx, nil)
	if err != nil {
		fail(w, 500, "Ошибка импорта")
		return
	}
	defer tx.Rollback()
	if _, err := tx.ExecContext(ctx, "SELECT pg_advisory_xact_lock(6012026)"); err != nil {
		fail(w, 500, "Ошибка импорта")
		return
	}
	if err := tx.QueryRowContext(ctx, "SELECT EXISTS(SELECT 1 FROM crm.contact_imports WHERE content_hash=$1)", digest[:]).Scan(&report.Repeated); err != nil {
		fail(w, 500, "Ошибка импорта")
		return
	}
	if report.Repeated {
		respond(w, 200, report)
		return
	}
	companiesByINN := make(map[string]int64)
	companiesByDomain := make(map[string]int64)
	companiesByName := make(map[string]int64)
	resolvedCompanies := make(map[string]int64)
	processedCompanyLines := make(map[string]bool)
	contactsByLine := make(map[int][]int64)
	companyIDs, err := tx.QueryContext(ctx, `SELECT id,coalesce(inn,''),name,coalesce(details->>'importDomain','')
		FROM crm.companies WHERE archived_at IS NULL`)
	if err != nil {
		fail(w, 500, "Ошибка чтения компаний")
		return
	}
	for companyIDs.Next() {
		var id int64
		var inn, name, domain string
		if err := companyIDs.Scan(&id, &inn, &name, &domain); err != nil {
			companyIDs.Close()
			fail(w, 500, "Ошибка чтения компаний")
			return
		}
		if inn != "" {
			companiesByINN[inn] = id
		}
		if domain != "" {
			companiesByDomain[domain] = id
		}
		if key := normalizedCompanyKey(name); key != "" {
			if _, exists := companiesByName[key]; !exists {
				companiesByName[key] = id
			}
		}
	}
	companyIDs.Close()
	if companyIDs.Err() != nil {
		fail(w, 500, "Ошибка чтения компаний")
		return
	}

	for _, row := range rows {
		var company *int64
		var companyID int64
		if row.inn != "" {
			companyID = companiesByINN[row.inn]
		}
		if companyID == 0 && row.companyKey != "" {
			companyID = resolvedCompanies[row.companyKey]
		}
		if companyID == 0 && row.companyDomain != "" {
			companyID = companiesByDomain[row.companyDomain]
		}
		if companyID == 0 && row.inn == "" && row.company != "" {
			companyID = companiesByName[normalizedCompanyKey(row.company)]
		}
		var matchedID int64
		if row.name != "" && len(row.phones) > 0 {
			phones := make([]string, 0, len(row.phones))
			for phone := range row.phones {
				base, _, _ := strings.Cut(phone, "#")
				phones = append(phones, base)
			}
			var ambiguous bool
			companyParam := sql.NullInt64{Int64: companyID, Valid: companyID != 0}
			err = tx.QueryRowContext(ctx, `SELECT coalesce(min(c.id),0),count(DISTINCT c.id)>1 OR
				coalesce(bool_or(c.archived_at IS NOT NULL OR
					(c.company_id IS NOT NULL AND ($1::bigint IS NULL OR c.company_id <> $1))),false)
				FROM crm.contacts c JOIN crm.contact_phones p ON p.contact_id=c.id
				WHERE p.normalized_number=ANY($2)`, companyParam, phones).Scan(&matchedID, &ambiguous)
			if err != nil {
				fail(w, 500, "Ошибка проверки дублей")
				return
			}
			if ambiguous {
				report.Skipped++
				report.Issues = append(report.Issues, importIssue{row.line, "Телефон уже есть у контакта без подтверждённой общей компании"})
				continue
			}
			if matchedID != 0 {
				report.Duplicates++
			}
		}
		if companyID != 0 || row.company != "" {
			details, marshalErr := json.Marshal(row.details)
			if marshalErr != nil {
				fail(w, 400, "Ошибка реквизитов")
				return
			}
			if companyID == 0 {
				err = tx.QueryRowContext(ctx, `INSERT INTO crm.companies(name,inn,original_inn,region,source,details,phones,owner_id)
					VALUES ($1,nullif($2,''),nullif($3,''),nullif($4,''),$8,$5::jsonb,coalesce($6::text[],'{}'),$7)
					ON CONFLICT(inn) DO NOTHING RETURNING id`, row.company, row.inn, row.originalINN, row.details["region"], string(details), row.companyPhones, owner, source).Scan(&companyID)
				if err != nil {
					fail(w, 409, "Ошибка создания компании в строке "+strconv.Itoa(row.line)+". Проверьте ИНН и архив")
					return
				}
				report.Companies++
				if row.inn != "" {
					companiesByINN[row.inn] = companyID
				}
				if row.companyDomain != "" {
					companiesByDomain[row.companyDomain] = companyID
				}
				if row.companyKey != "" {
					resolvedCompanies[row.companyKey] = companyID
				}
				if key := normalizedCompanyKey(row.company); key != "" {
					companiesByName[key] = companyID
				}
			} else if !processedCompanyLines[strconv.Itoa(row.line)+"|"+row.companyKey+"|"+strconv.FormatInt(companyID, 10)] {
				var conflict bool
				err = tx.QueryRowContext(ctx, `UPDATE crm.companies SET
					details=$2::jsonb || details,region=coalesce(region,nullif($3,'')),
					phones=ARRAY(SELECT DISTINCT unnest(phones || coalesce($4::text[],'{}'))),updated_at=now()
					WHERE id=$1 AND archived_at IS NULL
					RETURNING ($5<>'' AND name<>$5) OR NOT (details @> $2::jsonb)`,
					companyID, string(details), row.details["region"], row.companyPhones, row.company).Scan(&conflict)
				if err != nil {
					fail(w, 409, "Ошибка обновления компании в строке "+strconv.Itoa(row.line))
					return
				}
				report.Updated++
				if conflict {
					report.Issues = append(report.Issues, importIssue{row.line, "Найдены отличия в реквизитах. Существующие значения сохранены"})
				}
			}
			processedCompanyLines[strconv.Itoa(row.line)+"|"+row.companyKey+"|"+strconv.FormatInt(companyID, 10)] = true
			company = &companyID
		}
		if row.name == "" {
			continue
		}
		id := matchedID
		createContact := id == 0
		if id != 0 {
			var sameName bool
			err = tx.QueryRowContext(ctx, `SELECT crm.search_text(name)=crm.search_text($2) FROM crm.contacts WHERE id=$1 FOR UPDATE`, id, row.name).Scan(&sameName)
			if err != nil {
				fail(w, 500, "Ошибка проверки контакта")
				return
			}
			if !sameName {
				sameLine := false
				for _, createdID := range contactsByLine[row.line] {
					if createdID == id {
						sameLine = true
						break
					}
				}
				if !sameLine {
					report.Issues = append(report.Issues, importIssue{row.line, "Общий номер внутри компании, ФИО различаются. Контакт требует проверки"})
					report.Skipped++
					report.Duplicates--
					continue
				}
				// Two named people in one source row may share a company phone.
				matchedID = 0
				report.Duplicates--
				id = 0
				createContact = true
			} else if _, err := tx.ExecContext(ctx, `UPDATE crm.contacts SET company_id=coalesce(company_id,$4),
				email=coalesce(nullif(email,''),nullif($2,'')),position=coalesce(nullif(position,''),nullif($3,'')),updated_at=now() WHERE id=$1`, id, row.email, row.position, company); err != nil {
				fail(w, 500, "Ошибка обновления контакта")
				return
			}
		}
		if createContact {
			if err := tx.QueryRowContext(ctx, `INSERT INTO crm.contacts(company_id,name,position,email,source,owner_id)
				VALUES ($1,$2,nullif($3,''),nullif($4,''),$6,$5) RETURNING id`, company, row.name, row.position, row.email, owner, source).Scan(&id); err != nil {
				fail(w, 500, "Ошибка создания контакта")
				return
			}
			report.Created++
		}
		for phone, original := range row.phones {
			phone, extension, _ := strings.Cut(phone, "#")
			if _, err := tx.ExecContext(ctx, `INSERT INTO crm.contact_phones(contact_id,normalized_number,original_number,extension)
				VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING`, id, phone, original, extension); err != nil {
				fail(w, 500, "Ошибка создания телефона")
				return
			}
		}
		if row.comment != "" {
			if _, err := tx.ExecContext(ctx, `INSERT INTO crm.calls(contact_id,actor_id,outcome,note)
				SELECT $1,$2,'note',$3 WHERE NOT EXISTS (SELECT 1 FROM crm.calls WHERE contact_id=$1 AND deal_id IS NULL AND outcome='note' AND note=$3)`, id, user.ID, row.comment); err != nil {
				fail(w, 500, "Ошибка сохранения комментария")
				return
			}
		}
		contactsByLine[row.line] = append(contactsByLine[row.line], id)
	}
	if commit {
		if _, err := tx.ExecContext(ctx, "INSERT INTO crm.contact_imports(content_hash,actor_id) VALUES ($1,$2)", digest[:], user.ID); err != nil || tx.Commit() != nil {
			fail(w, 500, "Не удалось сохранить импорт")
			return
		}
	}
	respond(w, 200, report)
}
