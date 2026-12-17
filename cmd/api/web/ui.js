const paths = {
  calendar: "M5 5h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2M7 3v4m10-4v4M3 10h18m-13 5 3 3 5-5",
  board: "M3 4h18v16H3zM9 4v16m6-16v16M3 10h6m6 4h6",
  users: "M15 20v-1a5 5 0 0 0-5-5H7a5 5 0 0 0-5 5v1M8.5 3a4 4 0 1 0 0 8 4 4 0 1 0 0-8M16 4a3.5 3.5 0 0 1 0 7m1 3a5 5 0 0 1 5 5v1",
  settings: "M3 7h3m5 0h10M3 17h10m5 0h3M6 7a2.5 2.5 0 1 0 5 0 2.5 2.5 0 1 0-5 0m7 10a2.5 2.5 0 1 0 5 0 2.5 2.5 0 1 0-5 0",
  search: "M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0m-2 5 6 6",
  plus: "M5 12h14M12 5v14",
  arrow: "M4 12h16m-6-6 6 6-6 6",
  back: "M20 12H4m6-6-6 6 6 6",
  phone: "M4 3h4l2 5-3 2q2 5 7 7l2-3 5 2v4q0 2-4 1C9 19 5 15 3 7q-1-4 1-4Z",
  clock: "M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M12 7v5l3 2",
  upload: "M12 16V3m-5 5 5-5 5 5M3 15v5h18v-5",
  exit: "M9 3H4v18h5m-1-9h13m-5-5 5 5-5 5",
  check: "M4 13l5 5L20 6",
  list: "M8 5h13M3 5h.2M8 12h13M3 12h.2M8 19h13M3 19h.2",
  note: "M5 3h14v13l-5 5H5zM9 8h6m-6 4h4m1 9v-5h5",
  move: "M3 7h17l-4-4M21 17H4l4 4",
  machine: "M3 4h18v14H3zM5 21h14M15 4v14M6 8h6v6H6zm12 0v1",
  trash: "M4 7h16M10 7V5h4v2m-5 0-1 13h8l-1-13M10 11v5m4-5v5",
  close: "M6 6l12 12M18 6L6 18",
  edit: "M12 20h9M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z",
  trophy: "M8 21h8m-4-3v3M7 3h10v5a5 5 0 0 1-10 0V3Zm0 1H4a2 2 0 0 0 2 4h1m10-4h3a2 2 0 0 1-2 4h-1",
  ban: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18Zm-6.4-13L18.4 18.4",
  flag: "M5 21V4m0 1h13l-2.5 4L18 13H5",
};

export function icon(name) {
  const shape = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  shape.setAttribute("viewBox", "0 0 24 24");
  shape.setAttribute("aria-hidden", "true");
  const path = document.createElementNS(shape.namespaceURI, "path");
  path.setAttribute("d", paths[name]);
  shape.append(path);
  return shape;
}

export function element(tag, text, className) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (className) node.className = className;
  return node;
}

export function amount(value) {
  if (value == null) return "Сумма не указана";
  return Number(value).toLocaleString("ru-RU", { maximumFractionDigits: 2 }) + " ₽";
}

export function dateValue(date = new Date()) {
  const two = (number) => String(number).padStart(2, "0");
  return date.getFullYear() + "-" + two(date.getMonth() + 1) + "-" + two(date.getDate());
}

export function dayLabel(day) {
  const date = new Date(day + "T12:00:00");
  return date.toLocaleDateString("ru", {
    day: "numeric", month: "short", year: date.getFullYear() === new Date().getFullYear() ? undefined : "numeric",
  });
}

export function relativeDay(day, today = dateValue()) {
  if (!day) return "";
  const at = new Date(day + "T12:00:00");
  const from = new Date(today + "T12:00:00");
  const diff = Math.round((at - from) / 86400000);
  if (diff === 0) return "Сегодня";
  if (diff === 1) return "Завтра";
  if (diff === -1) return "Вчера";
  return dayLabel(day);
}

export function phoneText(number) {
  return number.replace(/^\+7(\d{3})(\d{3})(\d\d)(\d\d)$/, "+7 ($1) $2-$3-$4");
}

export function avatar(name) {
  const letters = String(name || "?").trim().split(/\s+/).slice(0, 2).map((part) => part[0] || "").join("");
  return element("span", letters.toUpperCase() || "?", "avatar");
}

export function selectField(label, options) {
  const select = element("select");
  select.setAttribute("aria-label", label);
  for (const [value, text] of Object.entries(options)) select.append(new Option(text, value));
  return select;
}

export function searchInput(label) {
  const input = element("input");
  input.type = "search";
  input.placeholder = label;
  input.setAttribute("aria-label", label);
  return input;
}
