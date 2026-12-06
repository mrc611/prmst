const operations = {
  sheet: ["Резать лист", "M3 19l17 0 3-4H6z M12 2h3v7h-3z M13.5 9v5 M10 13l-2-2 M17 13l2-2"],
  tube: ["Резать трубу и профиль", "M3 10l10-6 10 5v8l-10 6-10-5z M3 10l10 5 10-6 M13 15v8 M8 10l5 2 5-3"],
  bend: ["Гнуть металл", "M3 18h8l6-11h7 M3 22h21 M10 3v7l3-3 3 3"],
  turn: ["Точить детали", "M3 7h5v15H3z M8 11h9v7H8 M17 14.5h7 M20 11l-3 3.5 3 3.5"],
  mill: ["Фрезеровать", "M10 2h6v9l-3 4-3-4z M6 16h14v5H6z M3 24h21 M10 8l6-3"],
  weld: ["Сваривать или чистить лазером", "M5 6l4-4 9 9-4 4z M17 14l3 3 M20 13l4-1 M17 18l-1 5 M4 22h19 M21 18l2 2"],
  punch: ["Пробивать отверстия", "M10 3h7v7h-7z M12 10h3v7h-3 M3 19h8l2 3h2l2-3h7 M4 6h3 M20 6h3"],
  parts: ["Расходники и запчасти", "M6 4h12l5 8-5 8H6l-4-8z M16 12a3.5 3.5 0 1 1-7 0 3.5 3.5 0 0 1 7 0z"]
};

const materials = [
  ["steel", "Сталь"],
  ["stainless", "Нержавеющая сталь"],
  ["aluminum", "Алюминий"],
  ["copper", "Медь и латунь"],
  ["galvanized", "Оцинковка"],
  ["other", "Другой материал"]
];

const ladders = {
  sheet: [
    { key: "material", title: "Какой материал режете?", values: materials },
    { key: "thickness", title: "Максимальная толщина", values: [["t3", "До 3 мм"], ["t6", "До 6 мм"], ["t10", "До 10 мм"], ["t12", "До 12 мм"], ["t20", "До 20 мм"], ["t25", "До 25 мм"], ["t30", "Больше 25 мм"]] },
    { key: "format", title: "Формат листа", values: [["std", "1500 × 3000 мм"], ["big", "2000 × 6000 мм"], ["bigger", "Больше 2000 × 6000"]] },
    { key: "automation", title: "Загрузка и защита", values: [["manual", "Ручная загрузка"], ["table", "Сменный стол"], ["cabin", "Защитная кабина"]] }
  ],
  tube: [
    { key: "material", title: "Какой материал режете?", values: materials },
    { key: "size", title: "Максимальное сечение", values: [["d60", "До 60 мм"], ["d120", "До 120 мм"], ["d200", "До 200 мм"], ["d400", "Больше 200 мм"]] },
    { key: "length", title: "Длина заготовки", values: [["l3", "До 3 метров"], ["l6", "До 6 метров"], ["l12", "До 12 метров"]] },
    { key: "blank", title: "Что режете", values: [["round", "Круглые трубы"], ["profile", "Профиль и квадрат"], ["both", "И то, и другое"]] }
  ],
  bend: [
    { key: "material", title: "Какой материал гнёте?", values: materials },
    { key: "thickness", title: "Максимальная толщина", values: [["t2", "До 2 мм"], ["t4", "До 4 мм"], ["t8", "До 8 мм"], ["t12", "Больше 8 мм"]] },
    { key: "length", title: "Длина гиба", values: [["l1600", "До 1600 мм"], ["l3200", "До 3200 мм"], ["l4000", "До 4000 мм"], ["lmore", "Больше 4000 мм"]] },
    { key: "control", title: "Управление", values: [["manual", "Ручная подача"], ["controller", "Контроллер"], ["cnc", "ЧПУ"]] }
  ],
  turn: [
    { key: "part", title: "Что точите", values: [["shafts", "Валы и втулки"], ["flanges", "Фланцы и диски"], ["other", "Другие детали"]] },
    { key: "size", title: "Максимальный диаметр", values: [["d300", "До 300 мм"], ["d600", "До 600 мм"], ["d1000", "До 1000 мм"], ["dmore", "Больше 1000 мм"]] },
    { key: "batch", title: "Размер партий", values: [["one", "Единичные детали"], ["series", "Серия"], ["mass", "Массовое производство"]] }
  ],
  mill: [
    { key: "part", title: "Что фрезеруете", values: [["planes", "Плоскости и пазы"], ["shapes", "Детали сложной формы"], ["other", "Другие детали"]] },
    { key: "size", title: "Размер стола", values: [["s600", "До 600 мм"], ["s1000", "До 1000 мм"], ["s2000", "До 2000 мм"], ["smore", "Больше 2000 мм"]] },
    { key: "axes", title: "Число осей", values: [["a3", "3 оси"], ["a4", "4 оси"], ["a5", "5 осей"], ["any", "Пока не знаю"]] }
  ],
  weld: [
    { key: "task", title: "Что нужно делать", values: [["weld", "Сварка"], ["clean", "Очистка"], ["both", "Сварка и очистка"]] },
    { key: "material", title: "Какой материал", values: materials },
    { key: "thickness", title: "Толщина металла", values: [["w2", "До 2 мм"], ["w4", "До 4 мм"], ["w8", "До 8 мм"], ["wmore", "Больше 8 мм"]] },
    { key: "mode", title: "Режим работы", values: [["hand", "Ручной"], ["auto", "Автоматизация"], ["any", "Пока не знаю"]] }
  ],
  punch: [
    { key: "material", title: "Какой материал пробиваете?", values: materials },
    { key: "thickness", title: "Максимальная толщина", values: [["t2", "До 2 мм"], ["t4", "До 4 мм"], ["t6", "До 6 мм"], ["t8", "До 8 мм"]] },
    { key: "format", title: "Формат листа", values: [["std", "1500 × 3000 мм"], ["big", "2000 × 6000 мм"], ["bigger", "Больше 2000 × 6000"]] }
  ],
  parts: [
    { key: "kind", title: "Что нужно", values: [["consumables", "Расходные материалы"], ["spares", "Запчасти"], ["help", "Нужна помощь с выбором"]] },
    { key: "machine", title: "Знаете станок", values: [["own", "Да, знаю серию"], ["unknown", "Нет, нужен подбор"]] }
  ]
};

const conditions = [
  { key: "budget", title: "Бюджет на станок", hint: "Ориентировочный коридор — без него подбор шире.", values: [["b3", "До 3 млн ₽"], ["b8", "3–8 млн ₽"], ["b15", "8–15 млн ₽"], ["b30", "15–30 млн ₽"], ["bmore", "Больше 30 млн ₽"], ["bnone", "Пока не определён"]] },
  { key: "start", title: "Когда нужен запуск", values: [["s1", "До 1 месяца"], ["s3", "1–3 месяца"], ["s6", "3–6 месяцев"], ["slater", "Позже"]] },
  { key: "payment", title: "Как планируете оплачивать", values: [["own", "Свои средства"], ["lease", "Лизинг"], ["tender", "Тендер"], ["undecided", "Пока не решил"]] }
];

const budgetLimit = { b3: 3000000, b8: 8000000, b15: 15000000, b30: 30000000, bmore: Infinity, bnone: null };

const tableNames = { single: "один рабочий стол", cabin: "защитная кабина", swap: "смена палет", wide: "широкоформатная обработка" };

const question = document.querySelector("#question");
const intro = document.querySelector("#intro");
const choices = document.querySelector("#choices");
const shortlist = document.querySelector("#shortlist");
const taskForm = document.querySelector("#task-search");
const taskQuery = document.querySelector("#task-query");
const searchFeedback = document.querySelector("#search-feedback");
const choiceHeading = document.querySelector(".choice-heading");
const sceneActions = document.querySelector("#scene-actions");
const sceneNav = document.querySelector("#scene-nav");
const chipsBox = document.querySelector("#passport-chips");
const panel = document.querySelector("#panel");
const panelContent = document.querySelector("#panel-content");
const countEl = document.querySelector("#count");
const countLabel = document.querySelector("#count-label");
const resultNote = document.querySelector("#result-note");
const resultFacts = document.querySelector("#result-facts");
const catalog = window.primeCatalog;
const seriesData = window.primeSeries || {};
const storageKey = "prime-task";

const operationTerms = {
  sheet: ["лист", "листа", "листовой", "листовую", "лазер", "лазером", "лазерная резка", "резка листа", "раскрой листа", "раскрой металла", "плазма", "плазменная резка", "гильотина"],
  tube: ["труб", "трубу", "трубы", "профил", "профиль", "профиля", "трубный лазер", "резка трубы", "резать трубу", "резать профиль"],
  bend: ["гнуть", "гибка", "согнуть", "сгибать", "листогиб", "листогибочный", "пресс гиб", "пресс-гиб", "гнуть лист", "гнуть трубу"],
  turn: ["точить", "токар", "токарная", "токарный", "вал", "валы", "втулк", "фланец", "диск", "наружная обработка"],
  mill: ["фрезер", "фрезеровать", "фрезерный", "обрабатывающий центр", "чпу центр", "чпу-центр", "корпус", "паз", "плоскость"],
  weld: ["свар", "сварка", "сваривать", "лазерная сварка", "чистка металла", "очистка металла", "очистка лазером", "зачистка"],
  punch: ["пробив", "пробивка", "пробить отверстия", "пробивать отверстия", "координатно-пробивной", "револьверный пресс"],
  parts: ["расходник", "расходники", "расходные материалы", "запчаст", "запчасти", "комплектующие", "сопло", "линза"]
};

let state = { op: "", answers: [], skipped: false };
let compare = [];
let motion;
let returnFocus;

function stepsFor(op) {
  if (!op || !ladders[op]) return [];
  return op === "parts" ? ladders[op] : ladders[op].concat(conditions);
}

function stageIndex() {
  if (!state.op) return 0;
  const params = ladders[state.op];
  const stages = stepsFor(state.op);
  if (state.answers.length >= stages.length) return 3;
  if (state.skipped && state.answers.length >= params.length) return 3;
  return state.answers.length < params.length ? 1 : 2;
}

function answerMap() {
  const map = {};
  const stages = stepsFor(state.op);
  state.answers.forEach((value, index) => {
    if (stages[index]) map[stages[index].key] = value;
  });
  return map;
}

function labelOf(step, value) {
  const found = step && step.values.find(([id]) => id === value);
  return found ? found[1] : "";
}

function routeFromState() {
  if (!state.op) return "";
  const tail = state.answers.map(value => "/" + value).join("");
  return "#podbor/" + state.op + tail + (state.skipped ? "/skip" : "");
}

function go(route) {
  if (location.hash === route) render(true);
  else location.hash = route;
}

function parseRoute() {
  const parts = decodeURIComponent(location.hash.replace(/^#/, "")).split("/").filter(Boolean);
  state = { op: "", answers: [], skipped: false };
  if (parts[0] !== "podbor" || !operations[parts[1]]) return;
  state.op = parts[1];
  const stages = stepsFor(state.op);
  for (const part of parts.slice(2)) {
    if (part === "skip") {
      state.skipped = true;
      continue;
    }
    const step = stages[state.answers.length];
    if (!step || !step.values.some(([id]) => id === part)) break;
    state.answers.push(part);
  }
}

function save() {
  try {
    localStorage.setItem(storageKey, JSON.stringify({ route: routeFromState() }));
  } catch {
    // Navigation remains available when the browser restricts storage.
  }
}

function button(label, className, action) {
  const node = document.createElement("button");
  node.type = "button";
  node.className = className;
  node.textContent = label;
  node.addEventListener("click", action);
  return node;
}

function makeChoice(label, path, action) {
  const card = button("", "choice", action);
  if (path) {
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("viewBox", "0 0 26 26");
    svg.setAttribute("aria-hidden", "true");
    const shape = document.createElementNS(svg.namespaceURI, "path");
    shape.setAttribute("d", path);
    svg.append(shape);
    card.append(svg);
  } else {
    card.append(document.createElement("span"));
  }
  const title = document.createElement("span");
  title.textContent = label;
  card.append(title);
  return card;
}

function animate(items) {
  if (!motion || !items.length) return;
  gsap.killTweensOf(items);
  gsap.fromTo(items, { y: 11, autoAlpha: 0.3 }, {
    y: 0, autoAlpha: 1, duration: 0.32, stagger: 0.023, ease: "power2.out", clearProps: "transform,visibility,opacity"
  });
}

function money(value) {
  if (value == null) return "цена по запросу";
  if (value >= 1000000) {
    const millions = (value / 1000000).toFixed(value % 1000000 ? 2 : 1).replace(".", ",");
    return "от " + millions + " млн ₽";
  }
  return "от " + new Intl.NumberFormat("ru-RU").format(value) + " ₽";
}

function filterSeries() {
  const all = seriesData[state.op] || [];
  const answers = answerMap();
  let items = all.slice();
  if (state.op === "sheet") {
    if (answers.automation === "cabin") items = items.filter(item => item.table === "cabin" || item.table === "swap");
    else if (answers.automation === "table") items = items.filter(item => item.table === "swap");
    if (answers.format === "bigger") items = items.filter(item => item.wide);
  }
  if (state.op === "weld" && answers.task) {
    if (answers.task === "weld") items = items.filter(item => item.role === "weld");
    else if (answers.task === "clean") items = items.filter(item => item.role === "clean");
  }
  if (state.op === "bend" && answers.control === "cnc") items = items.filter(item => !item.id.endsWith("controller"));
  if (state.op === "bend" && answers.control === "controller") items = items.filter(item => item.id.endsWith("controller"));
  const limit = answers.budget ? budgetLimit[answers.budget] : null;
  const within = limit ? items.filter(item => item.priceFrom == null || item.priceFrom <= limit) : items;
  const over = limit ? items.filter(item => item.priceFrom != null && item.priceFrom > limit) : [];
  const sorted = within.slice().sort((a, b) => {
    if (a.priceFrom == null && b.priceFrom == null) return b.models - a.models;
    if (a.priceFrom == null) return 1;
    if (b.priceFrom == null) return -1;
    return a.priceFrom - b.priceFrom || b.models - a.models;
  });
  return { total: all.length, items: sorted, over: over.sort((a, b) => a.priceFrom - b.priceFrom) };
}

function renderLive() {
  resultFacts.replaceChildren();
  resultFacts.hidden = true;
  if (!state.op) {
    countEl.textContent = catalog.total;
    countLabel.textContent = "позиций в каталоге";
    resultNote.textContent = "Выберите операцию, чтобы сузить список оборудования.";
    return;
  }
  const { total, items } = filterSeries();
  if (!total) {
    countEl.textContent = catalog.counts[state.op] ?? 0;
    countLabel.textContent = "позиций в категории";
    resultNote.textContent = "Серии по этому направлению подберёт инженер: каталог ещё не размечен по параметрам.";
    return;
  }
  countEl.textContent = items.length;
  countLabel.textContent = "из " + total + " серий";
  const prices = items.map(item => item.priceFrom).filter(value => value != null);
  const answers = answerMap();
  const parts = [operations[state.op][0]];
  const material = labelOf(ladders[state.op].find(step => step.key === "material"), answers.material);
  if (material) parts.push(material.toLowerCase());
  const thickness = labelOf(ladders[state.op].find(step => step.key === "thickness"), answers.thickness);
  if (thickness) parts.push(thickness.toLowerCase());
  resultNote.textContent = items.length
    ? "Подбор обновлён: " + parts.join(" · ") + "."
    : "Под эти условия серий нет — покажем альтернативу ниже.";
  if (prices.length) {
    const row = document.createElement("div");
    const term = document.createElement("dt");
    term.textContent = "Цена";
    const value = document.createElement("dd");
    value.textContent = money(Math.min(...prices));
    row.append(term, value);
    resultFacts.append(row);
  }
  const stock = document.createElement("div");
  const stockTerm = document.createElement("dt");
  stockTerm.textContent = "Наличие";
  const stockValue = document.createElement("dd");
  stockValue.textContent = "уточним у инженера";
  stock.append(stockTerm, stockValue);
  const limits = document.createElement("div");
  const limitsTerm = document.createElement("dt");
  limitsTerm.textContent = "Материал и толщина";
  const limitsValue = document.createElement("dd");
  limitsValue.textContent = "по паспорту задачи";
  limits.append(limitsTerm, limitsValue);
  resultFacts.append(stock, limits);
  resultFacts.hidden = false;
}

function renderChips() {
  chipsBox.replaceChildren();
  if (!state.op) return;
  const stages = stepsFor(state.op);
  state.answers.forEach((value, index) => {
    const step = stages[index];
    if (!step) return;
    const chip = button(String(index + 1).padStart(2, "0") + " " + labelOf(step, value), "chip", () => {
      state.answers = state.answers.slice(0, index);
      state.skipped = false;
      go(routeFromState());
    });
    chip.title = "Вернуться к вопросу: " + step.title;
    chipsBox.append(chip);
  });
  const reset = button("Начать заново", "chip chip-reset", () => go(""));
  if (state.answers.length) chipsBox.append(reset);
}

function passportText(seriesName = "") {
  const lines = ["Задача: " + (state.op ? operations[state.op][0] : "")];
  if (seriesName) lines.push("Серия: " + seriesName);
  const stages = stepsFor(state.op);
  state.answers.forEach((value, index) => {
    const step = stages[index];
    if (step) lines.push(step.title + ": " + labelOf(step, value));
  });
  if (state.skipped) lines.push("Условия: пропущены");
  return lines.join("\n");
}

async function copyPassport(seriesName, node) {
  const text = passportText(seriesName);
  try {
    await navigator.clipboard.writeText(text);
    if (node) {
      const original = node.textContent;
      node.textContent = "Паспорт скопирован";
      setTimeout(() => { node.textContent = original; }, 1800);
    }
  } catch {
    showSearchMessage("Не удалось скопировать автоматически. Паспорт задачи:\n" + text);
  }
}

function renderOperations() {
  taskForm.hidden = false;
  choiceHeading.hidden = false;
  sceneActions.hidden = false;
  question.textContent = "Опишите задачу";
  intro.textContent = "Выберите направление — дальше уточним параметры.";
  for (const [key, [title, path]] of Object.entries(operations)) {
    choices.append(makeChoice(title, path, () => go("#podbor/" + key)));
  }
}

function renderQuestion() {
  const stages = stepsFor(state.op);
  const index = state.answers.length;
  const step = stages[index];
  taskForm.hidden = true;
  choiceHeading.hidden = true;
  sceneActions.hidden = true;
  question.textContent = step.title;
  const level = index < ladders[state.op].length ? "Параметры" : "Условия";
  intro.textContent = "Шаг " + (index + 1) + " из " + stages.length + " · " + level + (step.hint ? ". " + step.hint : "");
  for (const [id, label] of step.values) {
    const card = makeChoice(label, operations[state.op][1], () => {
      state.answers = state.answers.slice(0, index).concat(id);
      state.skipped = false;
      go(routeFromState());
    });
    if (state.answers[index] === id) card.setAttribute("aria-pressed", "true");
    choices.append(card);
  }
  sceneNav.hidden = false;
  sceneNav.append(button("Назад", "plain", () => {
    if (state.answers.length) state.answers = state.answers.slice(0, -1);
    go(state.answers.length || state.op ? routeFromState() : "");
  }));
  if (index >= ladders[state.op].length) {
    sceneNav.append(button("Пропустить условия", "outline", () => {
      state.skipped = true;
      go(routeFromState());
    }));
  }
}

function renderResult() {
  taskForm.hidden = true;
  choiceHeading.hidden = true;
  sceneActions.hidden = true;
  const { total, items, over } = filterSeries();
  question.textContent = "Подборка";
  const answers = answerMap();
  if (!total) {
    intro.textContent = "По этому направлению серии подбирает инженер: каталог ещё не размечен по параметрам.";
    const note = document.createElement("p");
    note.className = "shortlist-note";
    note.textContent = "Мы сохранили паспорт задачи. Отправьте его инженеру — он вернётся с 1–3 сериями и ценой.";
    shortlist.append(note);
    shortlist.append(button("Скопировать паспорт задачи", "outline", event => copyPassport("", event.currentTarget)));
    shortlist.append(button("Изменить параметры", "plain", () => {
      state.answers = state.answers.slice(0, ladders[state.op].length - 1);
      go(routeFromState());
    }));
    return;
  }
  if (!items.length) {
    intro.textContent = "Под выбранные условия подходящих серий нет.";
    const note = document.createElement("p");
    note.className = "shortlist-note";
    const alternative = over[0];
    note.textContent = alternative
      ? "Ближайшая по цене серия — «" + alternative.name + "», " + money(alternative.priceFrom) + ". Можно рассмотреть лизинг или изменить бюджет."
      : "Можно изменить бюджет или снять ограничение по формату — пересчитаем подбор.";
    shortlist.append(note);
    if (alternative) shortlist.append(seriesCard(alternative, answers, "Ближайшая по цене"));
          shortlist.append(button("Изменить условия", "plain", () => {
      state.answers = state.answers.slice(0, ladders[state.op].length);
      state.skipped = false;
      go(routeFromState());
    }));
    return;
  }
  intro.textContent = items.length + " из " + total + " серий — показываем до трёх, от меньшей цены.";
  for (const item of items.slice(0, 3)) shortlist.append(seriesCard(item, answers));
  const actions = document.createElement("div");
  actions.className = "shortlist-actions";
  actions.append(button("Скопировать паспорт задачи", "outline", event => copyPassport("", event.currentTarget)));
  actions.append(button("Изменить условия", "plain", () => {
    state.answers = state.answers.slice(0, ladders[state.op].length);
    state.skipped = false;
    go(routeFromState());
  }));
  shortlist.append(actions);
  renderCompare();
}

function seriesCard(item, answers, badge = "") {
  const card = document.createElement("article");
  card.className = "series";
  const head = document.createElement("div");
  head.className = "series-head";
  const title = document.createElement("h3");
  title.textContent = item.name;
  const price = document.createElement("p");
  price.className = "series-price";
  price.textContent = money(item.priceFrom);
  head.append(title, price);
  card.append(head);
  const meta = document.createElement("p");
  meta.className = "series-meta";
  meta.textContent = item.models + " моделей в серии" + (badge ? " · " + badge : "");
  card.append(meta);
  const facts = document.createElement("dl");
  facts.className = "series-facts";
  const why = document.createElement("div");
  const whyTerm = document.createElement("dt");
  whyTerm.textContent = "Почему подходит";
  const whyValue = document.createElement("dd");
  const reasons = [];
  if (tableNames[item.table]) reasons.push(tableNames[item.table]);
  if (item.role === "weld") reasons.push("сварка");
  if (item.role === "clean") reasons.push("очистка");
  reasons.push(item.models + " моделей — есть из чего выбрать");
  if (answers.budget && budgetLimit[answers.budget] && item.priceFrom != null) reasons.push("укладывается в бюджет");
  why.append(whyTerm, whyValue);
  whyValue.textContent = reasons.join(", ") + (item.priceFrom == null
    ? ". Цену, материал и толщину подтвердит инженер."
    : ". Материал и толщину подтвердит инженер.");
  facts.append(why);
  card.append(facts);
  const actions = document.createElement("div");
  actions.className = "series-actions";
  const selected = compare.includes(item.id);
  const compareToggle = button(selected ? "В сравнении" : "Сравнить", "plain compare-toggle", () => toggleCompare(item.id));
  compareToggle.setAttribute("aria-pressed", String(selected));
  compareToggle.dataset.compareId = item.id;
  if (!selected && compare.length >= 3) {
    compareToggle.disabled = true;
    compareToggle.title = "Сравнить можно до трёх серий";
  }
  actions.append(button("Спросить про серию", "outline", event => copyPassport(item.name, event.currentTarget)), compareToggle);
  card.append(actions);
  return card;
}

function toggleCompare(id) {
  const index = compare.indexOf(id);
  if (index >= 0) compare.splice(index, 1);
  else if (compare.length < 3) compare.push(id);
  render(false);
  const toggle = shortlist.querySelector('[data-compare-id="' + id + '"]');
  if (toggle) toggle.focus({ preventScroll: true });
}

function renderCompare() {
  if (!compare.length) return;
  const all = seriesData[state.op] || [];
  const picked = compare.map(id => all.find(item => item.id === id)).filter(Boolean);
  if (!picked.length) {
    compare = [];
    return;
  }
  const box = document.createElement("section");
  box.className = "compare";
  box.setAttribute("aria-label", "Сравнение серий");
  const head = document.createElement("div");
  head.className = "compare-head";
  const title = document.createElement("h3");
  title.textContent = "Сравнение · " + picked.length + " из 3";
  head.append(title, button("Очистить", "plain compare-clear", () => {
    compare = [];
    render(false);
  }));
  const scroll = document.createElement("div");
  scroll.className = "compare-scroll";
  const table = document.createElement("table");
  table.className = "compare-table";
  const thead = document.createElement("thead");
  const headRow = document.createElement("tr");
  headRow.append(document.createElement("th"));
  for (const item of picked) {
    const th = document.createElement("th");
    th.scope = "col";
    th.textContent = item.name;
    headRow.append(th);
  }
  thead.append(headRow);
  const tbody = document.createElement("tbody");
  const rows = [
    ["Цена «от»", item => money(item.priceFrom)],
    ["Моделей в серии", item => String(item.models)],
    ["Наличие", () => "уточним у инженера"]
  ];
  for (const [label, value] of rows) {
    const row = document.createElement("tr");
    const th = document.createElement("th");
    th.scope = "row";
    th.textContent = label;
    row.append(th);
    for (const item of picked) {
      const td = document.createElement("td");
      td.textContent = value(item);
      row.append(td);
    }
    tbody.append(row);
  }
  table.append(thead, tbody);
  scroll.append(table);
  const note = document.createElement("p");
  note.className = "compare-note";
  note.textContent = "Материал, максимальную толщину и комплектацию подтвердим по паспорту задачи.";
  box.append(head, scroll, note);
  shortlist.append(box);
}

function render(focus = false) {
  if (!panel.hidden) closePanel(false);
  const stage = stageIndex();
  if (stage !== 3) compare = [];
  document.querySelectorAll(".steps li").forEach((step, position) => {
    step.classList.toggle("done", position < stage);
    step.classList.toggle("active", position === stage);
    if (position === stage) step.setAttribute("aria-current", "step");
    else step.removeAttribute("aria-current");
  });
  document.querySelector("#selection").textContent = state.op ? operations[state.op][0] : "Выбор задачи";
  choices.hidden = false;
  shortlist.hidden = false;
  choices.replaceChildren();
  shortlist.replaceChildren();
  sceneNav.hidden = true;
  sceneNav.replaceChildren();
  renderChips();
  renderLive();
  if (stage === 0) renderOperations();
  else if (stage === 3) renderResult();
  else renderQuestion();
  if (state.op) save();
  if (focus) {
    question.focus({ preventScroll: true });
    animate([...choices.children]);
    animate([...shortlist.children]);
  }
}

function showSearchMessage(message, suggestions = []) {
  searchFeedback.replaceChildren();
  searchFeedback.hidden = false;
  const text = document.createElement("p");
  text.textContent = message;
  searchFeedback.append(text);
  if (suggestions.length) {
    const list = document.createElement("div");
    list.className = "search-suggestions";
    for (const [label, key] of suggestions) {
      list.append(button(label, "suggestion", () => {
        taskQuery.value = "";
        searchFeedback.hidden = true;
        go("#podbor/" + key);
      }));
    }
    searchFeedback.append(list);
  }
  animate([...searchFeedback.querySelectorAll(".suggestion")]);
}

function findTaskLocally(query, fallbackMessage = "") {
  const normalized = query.trim().toLocaleLowerCase("ru-RU").replace(/[ё]/g, "е").replace(/\s+/g, " ");
  if (!normalized) {
    taskQuery.focus();
    showSearchMessage("Опишите операцию или введите код модели.");
    return;
  }

  const models = normalized.length >= 2 ? catalog.models.filter(([code]) => code.toLocaleLowerCase("ru-RU").includes(normalized)).slice(0, 5) : [];
  const exactModel = models.find(([code]) => code.toLocaleLowerCase("ru-RU") === normalized);
  if (exactModel) {
    const route = "#podbor/" + exactModel[1];
    if (fallbackMessage) showSearchMessage(fallbackMessage, [["Модель " + exactModel[0], exactModel[1]]]);
    else go(route);
    return;
  }

  const ranked = Object.entries(operationTerms).map(([key, terms]) => {
    const matches = terms.filter(term => normalized.includes(term.replace(/[ё]/g, "е")));
    return { key, score: Math.max(0, ...matches.map(term => term.length)), matches };
  }).filter(item => item.score > 0).sort((a, b) => b.score - a.score);

  let resolved = ranked.length && (ranked.length === 1 || ranked[0].score > ranked[1].score) ? ranked[0].key : "";
  const hasTubeOrProfile = /труб|профил/.test(normalized);
  const hasSheet = /лист/.test(normalized);
  const hasWeldOrClean = /свар|очист|зачист/.test(normalized);
  const genericLaser = /лазер/.test(normalized) && !hasTubeOrProfile && !hasSheet && !hasWeldOrClean;
  if (genericLaser) resolved = "";
  if (hasTubeOrProfile && !hasSheet && !hasWeldOrClean && /рез|лазер|раскро/.test(normalized)) resolved = "tube";
  if (hasSheet && !hasWeldOrClean && /рез|лазер|раскро/.test(normalized)) resolved = "sheet";
  if (resolved) {
    if (fallbackMessage) showSearchMessage(fallbackMessage + " По ключевым словам подходит направление:", [[operations[resolved][0], resolved]]);
    else go("#podbor/" + resolved);
    return;
  }

  const suggestions = [];
  if (genericLaser) {
    suggestions.push([operations.sheet[0], "sheet"], [operations.tube[0], "tube"], [operations.weld[0], "weld"]);
  }
  if (ranked.length) {
    for (const item of ranked.slice(0, 4)) {
      if (!suggestions.some(([, key]) => key === item.key)) suggestions.push([operations[item.key][0], item.key]);
    }
  }
  for (const [code, key] of models) {
    suggestions.push(["Модель " + code + " · " + operations[key][0], key]);
    if (suggestions.length >= 5) break;
  }
  if (suggestions.length) {
    showSearchMessage((fallbackMessage ? fallbackMessage + " " : "") + "Нашёл несколько подходящих направлений. Выберите нужное:", suggestions.slice(0, 5));
  } else {
    const material = /нержав|нерж/.test(normalized) ? "Нержавеющая сталь"
      : /алюмин/.test(normalized) ? "Алюминий"
      : /сталь|стали|сталью/.test(normalized) ? "Сталь"
      : /металл/.test(normalized) ? "Металл"
      : "";
    const words = normalized.split(/[^a-zа-я0-9-]+/i).filter(word => word.length > 2);
    const related = Object.entries(operationTerms).filter(([, terms]) => terms.some(term => words.some(word => term.includes(word) || word.includes(term))));
    const fallback = related.slice(0, 3).map(([key]) => [operations[key][0], key]);
    showSearchMessage((fallbackMessage ? fallbackMessage + " " : "") + (material
      ? "Материал учтён: " + material + ". Чтобы сузить подбор, укажите операцию или выберите направление ниже."
      : "Не смог точно определить операцию. Попробуйте указать, что нужно сделать с металлом, или выберите направление ниже."), fallback);
  }
}

taskForm.addEventListener("submit", async event => {
  event.preventDefault();
  const task = taskQuery.value.trim();
  if (!task) {
    taskQuery.focus();
    showSearchMessage("Опишите операцию или введите код модели.");
    return;
  }
  if (task.length > 1200) {
    showSearchMessage("Сократите описание до 1200 символов.");
    return;
  }
  const modelQuery = task.toLocaleLowerCase("ru-RU").trim();
  if (catalog.models.some(([code]) => code.toLocaleLowerCase("ru-RU") === modelQuery)
    || (/^[a-z0-9-]+$/i.test(modelQuery) && catalog.models.some(([code]) => code.toLocaleLowerCase("ru-RU").includes(modelQuery)))) {
    findTaskLocally(task);
    return;
  }
  const submit = taskForm.querySelector(".search-submit");
  submit.disabled = true;
  taskQuery.readOnly = true;
  submit.setAttribute("aria-busy", "true");
  showSearchMessage("Сверяем описание с направлениями каталога…");
  try {
    const response = await fetch("/api/ai-select", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ task })
    });
    const result = await response.json();
    if (!response.ok) {
      findTaskLocally(task, result.error || "ИИ-подбор временно недоступен.");
    } else if (result.operationKey && Object.hasOwn(operations, result.operationKey)) {
      const confidence = Number(result.confidence);
      const description = [result.summary, result.clarifyingQuestion].filter(Boolean).join(" ");
      const note = (confidence < 0.55 ? "Предварительно подходит направление: " : "Подходит направление: ")
        + operations[result.operationKey][0] + (description ? ". " + description : ".");
      showSearchMessage(note, [["Продолжить подбор · " + operations[result.operationKey][0], result.operationKey]]);
    } else {
      const note = [result.summary, result.clarifyingQuestion].filter(Boolean).join(" ")
        || "Не удалось однозначно определить операцию. Выберите направление из каталога ниже.";
      showSearchMessage(note);
    }
  } catch {
    findTaskLocally(task, "ИИ-сервер сейчас недоступен.");
  } finally {
    submit.disabled = false;
    taskQuery.readOnly = false;
    submit.removeAttribute("aria-busy");
  }
});

taskQuery.addEventListener("input", () => {
  if (taskQuery.value.trim()) {
    const value = taskQuery.value.trim().toLocaleLowerCase("ru-RU").replace(/[ё]/g, "е");
    const models = value.length >= 2 ? catalog.models.filter(([code]) => code.toLocaleLowerCase("ru-RU").includes(value)).slice(0, 3) : [];
    const ranked = Object.entries(operationTerms).map(([key, terms]) => ({ key, score: Math.max(0, ...terms.filter(term => value.includes(term.replace(/[ё]/g, "е"))).map(term => term.length)) })).filter(item => item.score > 0).sort((a, b) => b.score - a.score);
    const genericLaser = /лазер/.test(value) && !/труб|профил|лист|свар|очист|зачист/.test(value);
    const picks = genericLaser
      ? [[operations.sheet[0], "sheet"], [operations.tube[0], "tube"], [operations.weld[0], "weld"]]
      : ranked.slice(0, 3).map(({ key }) => [operations[key][0], key]);
    for (const [code, key] of models) {
      picks.push(["Модель " + code + " · " + operations[key][0], key]);
      if (picks.length >= 4) break;
    }
    if (picks.length) showSearchMessage("Быстрый переход:", picks.slice(0, 4));
    else searchFeedback.hidden = true;
  } else searchFeedback.hidden = true;
});

function closePanel(restore = true) {
  if (panel.hidden) return;
  panel.hidden = true;
  render(false);
  if (!restore) return;
  const target = returnFocus && document.contains(returnFocus) && !returnFocus.closest("#panel") ? returnFocus : question;
  target.focus({ preventScroll: true });
}

function openPanel(mode) {
  if (panel.hidden) returnFocus = document.activeElement;
  panel.hidden = false;
  choices.hidden = true;
  shortlist.hidden = true;
  choiceHeading.hidden = true;
  sceneActions.hidden = true;
  const names = { help: "Помощь с подбором", model: "Поиск модели", tasks: "Мои задачи" };
  document.querySelector("#panel-title").textContent = names[mode];
  panelContent.replaceChildren();
  const copy = document.createElement("p");
  panelContent.append(copy);
  if (mode === "model") {
    copy.textContent = "Введите код модели из каталога.";
    const label = document.createElement("label");
    label.textContent = "Код модели";
    const field = document.createElement("input");
    field.type = "search";
    field.autocomplete = "off";
    label.append(field);
    const matches = document.createElement("div");
    matches.setAttribute("aria-live", "polite");
    panelContent.append(label, matches);
    field.addEventListener("input", () => {
      const query = field.value.trim().toUpperCase();
      matches.replaceChildren();
      if (query.length < 2) return;
      const found = catalog.models.filter(([code]) => code.includes(query)).slice(0, 7);
      if (!found.length) matches.textContent = "Модели с таким кодом не найдены.";
      for (const [code, key] of found) {
        matches.append(button(code + " · " + operations[key][0], "outline", () => {
          closePanel(false);
          go("#podbor/" + key);
        }));
      }
    });
    field.focus();
    return;
  }
  if (mode === "tasks") {
    let saved;
    try { saved = JSON.parse(localStorage.getItem(storageKey)); } catch {}
    if (saved && typeof saved.route === "string" && saved.route.startsWith("#podbor/")) {
      const [, , op, ...rest] = saved.route.split("/");
      copy.textContent = (operations[op] ? operations[op][0] : "Подбор") + (rest.length ? " · " + rest.length + " ответов сохранено" : "");
      panelContent.append(button("Продолжить подбор", "outline", () => {
        closePanel(false);
        go(saved.route);
      }));
      panelContent.append(button("Начать заново", "plain", () => {
        closePanel(false);
        go("");
      }));
    } else copy.textContent = "Выбранная операция появится здесь после начала подбора.";
  } else {
    copy.textContent = "Опишите задачу в поиске на главном экране — подбор начнётся с направления. Если известен код станка, воспользуйтесь поиском модели.";
    panelContent.append(button("Перейти к поиску модели", "outline", () => {
      openPanel("model");
    }));
  }
  document.querySelector("#panel-title").focus();
}

document.querySelectorAll("[data-open]").forEach(node => node.addEventListener("click", () => openPanel(node.dataset.open)));
panel.querySelector(".close").addEventListener("click", () => closePanel());
document.addEventListener("keydown", event => {
  if (event.key === "Escape" && !panel.hidden) closePanel();
});
window.addEventListener("hashchange", () => { parseRoute(); render(true); });
parseRoute();
render();

if (window.gsap) {
  gsap.matchMedia().add("(prefers-reduced-motion: no-preference)", () => {
    motion = true;
    const timeline = gsap.timeline({ defaults: { ease: "power2.out", duration: 0.34 } });
    timeline.from([".passport", "h1", ".intro", ".task-search", ".choice-heading"], { y: 8, opacity: 0.87, stagger: 0.035, clearProps: "transform,opacity" }, 0)
      .from(".choice", { y: 7, opacity: 0.87, stagger: 0.02, clearProps: "transform,opacity" }, 0.04)
      .from(".result", { y: 8, opacity: 0.87, clearProps: "transform,opacity" }, 0.08);
    return () => { motion = false; };
  });
}
