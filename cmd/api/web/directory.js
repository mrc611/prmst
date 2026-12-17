export const companyFields = {
  legalName: "Полное наименование", kpp: "КПП", ogrn: "ОГРН / ОГРНИП", okpo: "ОКПО",
  companyEmail: "Email компании", website: "Сайт", director: "Руководитель", industry: "Отрасль",
  city: "Город", region: "Регион", address: "Адрес", legalAddress: "Юридический адрес",
  bank: "Банк", bik: "БИК", account: "Расчётный счёт", correspondent: "Корреспондентский счёт",
};

function fold(value) {
  return value.toLowerCase().replaceAll("ё", "е").replace(/\s+/g, " ").trim();
}

function numberKey(value) {
  return value.replace(/\D/g, "").replace(/^8(?=\d{10}$)/, "7");
}

export function searchIndex(row, extra = []) {
  const phones = [...(row.phones || []), ...(row.company_phones || [])];
  return fold([
    row.company, row.name, row.contact_name, row.email, row.inn, row.region, row.position,
    row.owner, row.company_owner, row.source, row.terms, row.notes, row.title, row.equipment, row.amount, row.next_call,
    row.activity_text, row.last_comment, row.do_not_call && "не беспокоить",
    ...phones, ...phones.map(v => numberKey(v.split(/доб|вн|ext|#/i)[0])), ...Object.values(row.details || {}), ...extra,
  ].filter(Boolean).join(" "));
}

export function searchPredicate(value) {
  const text = fold(value);
  const tokens = /^[+\d ().-]+$/.test(text) ? [numberKey(text), text] : null;
  if (tokens && tokens[0]) return (row) => row.index.includes(tokens[0]) || row.index.includes(tokens[1]);
  const parts = text.replace(/(?:\+7|8)(?:[ ().-]*\d){10}\b/g, numberKey).split(" ");
  return (row) => parts.every((part) => row.index.includes(part));
}

const names = new Intl.Collator("ru", { sensitivity: "base", numeric: true });

export function directoryOrder(mode) {
  const key = mode.startsWith("company") ? "company" : "name";
  const direction = mode.endsWith("-desc") ? -1 : 1;
  return (a, b) => {
    if (!a[key] !== !b[key]) return a[key] ? -1 : 1;
    return direction * names.compare(a[key] || "", b[key] || "")
      || names.compare(a.name || a.company, b.name || b.company)
      || (a.id || a.company_id) - (b.id || b.company_id);
  };
}
