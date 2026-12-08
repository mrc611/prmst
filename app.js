const operations = {
  sheet: ["Резка листа", "M3 19l17 0 3-4H6z M12 2h3v7h-3z M13.5 9v5 M10 13l-2-2 M17 13l2-2"],
  tube: ["Резать трубу и профиль", "M3 10l10-6 10 5v8l-10 6-10-5z M3 10l10 5 10-6 M13 15v8 M8 10l5 2 5-3"],
  bend: ["Гнуть металл", "M3 18h8l6-11h7 M3 22h21 M10 3v7l3-3 3 3"],
  turn: ["Токарные работы", "M3 7h5v15H3z M8 11h9v7H8 M17 14.5h7 M20 11l-3 3.5 3 3.5"],
  mill: ["Фрезерные работы", "M10 2h6v9l-3 4-3-4z M6 16h14v5H6z M3 24h21 M10 8l6-3"],
  weld: ["Сваривать или чистить лазером", "M5 6l4-4 9 9-4 4z M17 14l3 3 M20 13l4-1 M17 18l-1 5 M4 22h19 M21 18l2 2"],
  punch: ["Пробивать отверстия", "M10 3h7v7h-7z M12 10h3v7h-3 M3 19h8l2 3h2l2-3h7 M4 6h3 M20 6h3"],
  parts: ["Расходники и запчасти", "M6 4h12l5 8-5 8H6l-4-8z M16 12a3.5 3.5 0 1 1-7 0 3.5 3.5 0 0 1 7 0z"]
};

const { ladders, conditions } = window.primeSelector;

const budgetLimit = { b3: 3000000, b8: 8000000, b15: 15000000, b30: 30000000, bmore: Infinity, bnone: null };

const tableNames = { single: "один рабочий стол", cabin: "защитная кабина", swap: "смена палет", wide: "широкоформатная обработка" };

const question = document.querySelector("#question");
const intro = document.querySelector("#intro");
const startTitle = Array.from(question.childNodes, node => node.cloneNode(true));
const startIntro = intro.textContent;
const workspace = document.querySelector(".workspace");
const evidenceBox = document.querySelector("#scene-evidence");
const choices = document.querySelector("#choices");
const shortlist = document.querySelector("#shortlist");
const taskForm = document.querySelector("#task-search");
const taskQuery = document.querySelector("#task-query");
const taskExample = document.querySelector("#task-example");
const searchFeedback = document.querySelector("#search-feedback");
const choiceHeading = document.querySelector(".choice-heading");
const sceneActions = document.querySelector("#scene-actions");
const sceneNav = document.querySelector("#scene-nav");
const chipsBox = document.querySelector("#passport-chips");
const panel = document.querySelector("#panel");
const panelContent = document.querySelector("#panel-content");
const basket = document.querySelector("#selection-basket");
const basketNeeds = document.querySelector("#basket-needs");
const basketNote = document.querySelector("#basket-note");
const basketSeries = document.querySelector("#basket-series");
const catalog = window.primeCatalog;
const seriesData = window.primeSeries || {};
const storageKey = "prime-task";
const taskHistoryKey = "prime-task-history";
const privacyUrl = document.querySelector('meta[name="lead-privacy-url"]')?.content;
const leadActions = {
  quote: ["Запросить расчёт", "Приложим параметры подбора к запросу на расчёт."],
  demo: ["Запросить видеопоказ", "Согласуем время и возможность показать оборудование."],
  engineer: ["Связаться с инженером", "Передадим инженеру паспорт задачи и ваш контакт."],
  trial: ["Пробная обработка", "Укажите материал и размеры. Чертёж можно приложить на странице задачи, когда загрузка подключена."],
  reserve: ["Запросить бронь", "Менеджер проверит наличие и подтвердит условия брони."],
  order: ["Оформить заказ", "Возьмём одну единицу оборудования. Проверим наличие, стоимость и срок поставки."]
};
const utm = captureUtm();
const previewAfter = { sheet: 3, weld: 2 };
const catalogPaths = {
  sheet: "/catalog/lazernaya-rezka-lista/",
  tube: "/catalog/dlya-rezki-trub-i-profilya/",
  bend: "/catalog/gibochnye-stanki/",
  turn: "/catalog/tokarnoe-oborudovanie/",
  mill: "/catalog/frezernye-stanki-po-metallu/",
  weld: "/catalog/lazernaya-svarka-i-ochistka/",
  punch: "/catalog/probivnye-pressy/",
  parts: "/catalog/raskhodnye-materialy-dlya-metalloobrabatyvayushchikh-stankov/"
};

function seriesHref(item, includeState = false) {
  const path = "/catalog/" + item.category + "/" + item.id + "/";
  if (!includeState || !state.op) return path;
  const params = new URLSearchParams();
  const answers = answerMap();
  if (answers.material) params.set("material", answers.material);
  if (answers.thickness) params.set("thickness", answers.thickness);
  if (answers.format) params.set("format", answers.format);
  if (answers.automation) params.set("automation", answers.automation);
  if (answers.size) params.set("size", answers.size);
  if (answers.length) params.set("length", answers.length);
  if (answers.blank) params.set("blank", answers.blank);
  if (answers.part) params.set("part", answers.part);
  if (answers.batch) params.set("batch", answers.batch);
  if (answers.axes) params.set("axes", answers.axes);
  if (answers.task) params.set("task", answers.task);
  if (answers.mode) params.set("mode", answers.mode);
  if (answers.control) params.set("control", answers.control);
  if (answers.kind) params.set("kind", answers.kind);
  if (answers.machine) params.set("machine", answers.machine);
  if (answers.budget) params.set("budget", answers.budget);
  if (answers.start) params.set("start", answers.start);
  if (answers.payment) params.set("payment", answers.payment);
  if (answers.site) params.set("site", answers.site);
  const query = params.toString();
  return query ? path + "?" + query : path;
}

function modelHref([code, operation, seriesId]) {
  const item = seriesData[operation]?.find(series => series.id === seriesId);
  return item ? seriesHref(item) + "#" + code.toLowerCase() : "/podbor/" + operation;
}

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
let returnFocus;
let lastTrackedRoute;
let lastSyncedDraft;
let draftQueue = Promise.resolve();

function captureUtm() {
  const keys = ["utm_source", "utm_medium", "utm_campaign", "utm_content", "utm_term"];
  const query = new URLSearchParams(location.search);
  const values = Object.fromEntries(keys.filter(key => query.has(key)).map(key => [key, query.get(key).slice(0, 200)]));
  try {
    if (Object.keys(values).length) sessionStorage.setItem("prime-utm", JSON.stringify(values));
    else return JSON.parse(sessionStorage.getItem("prime-utm")) || {};
  } catch {
    // The form still works without browser storage.
  }
  return values;
}

function stepsFor(op) {
  if (!op || !ladders[op]) return [];
  return op === "parts" ? ladders[op] : ladders[op].concat(conditions);
}

function stageIndex() {
  if (!state.op) return 0;
  const params = ladders[state.op];
  const stages = stepsFor(state.op);
  if (state.answers.length >= stages.length) return 3;
  if (state.skipped) return 3;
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
  if (!state.op) return "/";
  const tail = state.answers.map(value => "/" + value).join("");
  return "/podbor/" + state.op + tail + (state.skipped ? "/skip" : "");
}

function go(route) {
  const path = route || "/";
  const series = new URLSearchParams(location.search).get("series");
  const operation = path.split("/")[2];
  const preserve = series && seriesData[operation]?.some(item => item.id === series);
  const href = path + (preserve ? "?series=" + encodeURIComponent(series) : "");
  if (location.pathname + location.search !== href || location.hash) history.pushState(null, "", href);
  parseRoute();
  render(true);
}

function parseRoute() {
  const path = location.hash.startsWith("#podbor/") ? "/" + location.hash.slice(1) : location.pathname;
  state = { op: "", answers: [], skipped: false };
  const parsed = readTaskRoute(path);
  if (parsed) {
    state = parsed;
    // Read all selector parameters from query (both ladder answers and conditions)
    const query = new URLSearchParams(location.search);
    const stages = stepsFor(state.op);
    const allKeys = [...new Set(stages.map(s => s.key))];
    for (const key of allKeys) {
      const value = query.get(key);
      if (value) {
        const index = stages.findIndex(s => s.key === key);
        if (index >= 0) {
          while (state.answers.length <= index) {
            state.answers.push("");
          }
          state.answers[index] = value;
        }
      }
    }
    if (path !== routeFromState() || location.hash.startsWith("#podbor/")) {
      history.replaceState(null, "", routeFromState() + location.search);
    }
  }
  const canonical = document.querySelector('link[rel="canonical"]');
  if (canonical) canonical.href = new URL(catalogPaths[state.op] || "/", canonical.href);
}

function readTaskRoute(path) {
  const [, section, op, ...tail] = path.split("/");
  if (section !== "podbor" || !Object.hasOwn(operations, op)) return null;
  const stages = stepsFor(op);
  const answers = [];
  for (const part of tail) {
    const step = stages[answers.length];
    if (!step?.values.some(([id]) => id === part)) break;
    answers.push(part);
  }
  const skipped = op !== "parts" && answers.length >= (previewAfter[op] ?? ladders[op].length)
    && tail.length === answers.length + 1 && tail.at(-1) === "skip";
  return { op, answers, skipped };
}

function save() {
  const route = routeFromState();
  try {
    localStorage.setItem(storageKey, JSON.stringify({ route }));
  } catch {
    // Navigation remains available when the browser restricts storage.
  }
  if (privacyUrl && lastSyncedDraft !== route) {
    lastSyncedDraft = route;
    draftQueue = draftQueue.then(() => fetch("/api/draft", {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ route })
    })).catch(() => {});
  }
}

function storedTaskRoute() {
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey))?.route;
    return typeof saved === "string" ? saved.replace(/^#podbor\//, "/podbor/") : "";
  } catch {
    return "";
  }
}

function submittedTasks() {
  try {
    const tasks = JSON.parse(localStorage.getItem(taskHistoryKey));
    return Array.isArray(tasks) ? tasks.filter(item => /^\/task\/[0-9a-f]{16}\/$/.test(item?.path)) : [];
  } catch {
    return [];
  }
}

function rememberTask(url, reference, op) {
  const path = new URL(url, location.origin).pathname;
  const recent = [{ path, reference, op }, ...submittedTasks().filter(item => item.path !== path)].slice(0, 8);
  try { localStorage.setItem(taskHistoryKey, JSON.stringify(recent)); } catch {}
}

function button(label, className, action) {
  const node = document.createElement("button");
  node.type = "button";
  node.className = className;
  node.textContent = label;
  node.addEventListener("click", action);
  return node;
}

function makeChoice(label, action) {
  const card = button("", "choice", action);
  const title = document.createElement("span");
  title.textContent = label;
  card.append(title);
  return card;
}

function animate() {}

function money(value) {
  if (value == null) return "цена по запросу";
  if (value >= 1000000) {
    const millions = (value / 1000000).toFixed(value % 1000000 ? 2 : 1).replace(".", ",");
    return "от " + millions + " млн ₽";
  }
  return "от " + new Intl.NumberFormat("ru-RU").format(value) + " ₽";
}

function seriesFit(item, answers, operation = state.op) {
  const checks = [];
  if (answers.material && answers.thickness) {
    const openRange = operation === "sheet" && answers.thickness === "t30"
      || operation === "weld" && answers.thickness === "wmore";
    const amount = Number(answers.thickness.slice(1));
    const maximum = item.limits?.materialThicknessMm?.[answers.material];
    checks.push(openRange || !Number.isFinite(amount) || maximum == null ? null : maximum >= amount);
  }
  if (operation === "sheet" && answers.format) {
    const target = { std: [1500, 3000], big: [2000, 6000] }[answers.format];
    const actual = item.limits?.workAreaMm?.slice().sort((a, b) => a - b);
    checks.push(actual && target ? actual.every((value, index) => value >= target[index]) : null);
  }
  return checks.includes(false) ? false : checks.length && checks.every(Boolean) ? true : null;
}

function filterSeries() {
  const all = seriesData[state.op] || [];
  const answers = answerMap();
  let items = all.slice();
  if (state.op === "sheet") {
    if (answers.automation === "cabin") items = items.filter(item => item.table === "cabin" || item.cabin);
    else if (answers.automation === "table") items = items.filter(item => item.table === "swap");
    if (answers.format === "bigger") items = items.filter(item => item.wide);
  }
  if (state.op === "weld" && answers.task) {
    if (answers.task === "weld") items = items.filter(item => item.role === "weld");
    else if (answers.task === "clean") items = items.filter(item => item.role === "clean");
  }
  if (state.op === "bend" && answers.control === "cnc") items = items.filter(item => !item.id.endsWith("controller"));
  if (state.op === "bend" && answers.control === "controller") items = items.filter(item => item.id.endsWith("controller"));
  if (state.op === "parts" && answers.kind === "spares") items = items.filter(item => item.category === "zapchasti");
  if (state.op === "parts" && answers.kind === "consumables") items = items.filter(item => item.category !== "zapchasti");
  items = items.filter(item => seriesFit(item, answers) !== false);
  const limit = answers.budget ? budgetLimit[answers.budget] : null;
  const within = limit ? items.filter(item => item.priceFrom == null || item.priceFrom <= limit) : items;
  const over = limit ? items.filter(item => item.priceFrom != null && item.priceFrom > limit) : [];
  const preferred = new URLSearchParams(location.search).get("series");
  const sorted = within.slice().sort((a, b) => {
    const fit = Number(seriesFit(b, answers) === true) - Number(seriesFit(a, answers) === true);
    if (fit) return fit;
    if (Boolean(a.available) !== Boolean(b.available)) return Number(Boolean(b.available)) - Number(Boolean(a.available));
    if (preferred && (a.id === preferred || b.id === preferred)) return a.id === preferred ? -1 : 1;
    if (a.priceFrom == null && b.priceFrom == null) return b.models - a.models;
    if (a.priceFrom == null) return 1;
    if (b.priceFrom == null) return -1;
    return a.priceFrom - b.priceFrom || (a.leadDays ?? Infinity) - (b.leadDays ?? Infinity) || b.models - a.models;
  });
  return { total: all.length, items: sorted, over: over.sort((a, b) => a.priceFrom - b.priceFrom) };
}

function renderBasket(selection) {
  basket.hidden = state.answers.length === 0;
  basketNeeds.replaceChildren();
  basketSeries.replaceChildren();
  basketSeries.hidden = true;
  if (basket.hidden) {
    basketNote.textContent = "";
    return;
  }
  const steps = stepsFor(state.op);
  const labels = [operations[state.op][0], ...state.answers.map((value, index) => labelOf(steps[index], value))];
  for (const label of labels) {
    const tag = document.createElement("li");
    tag.textContent = label;
    basketNeeds.append(tag);
  }

  let note = "Серии появятся после уточнения параметров.";
  if (selection) {
    const { total, items } = selection;
    if (!total) note = "Подходящие серии уточнит инженер.";
    else if (!items.length) note = "Под выбранные условия серий нет.";
    else note = state.answers.length === steps.length ? "Серии по вашим ответам" : "Предварительные варианты";

    for (const item of items.slice(0, 3)) {
      const row = document.createElement("li");
      const link = document.createElement("a");
      link.href = seriesHref(item, true);
      link.textContent = item.name;
      const price = document.createElement("small");
      price.textContent = money(item.priceFrom);
      row.append(link, price);
      basketSeries.append(row);
    }
    basketSeries.hidden = !items.length;
  }
  if (basketNote.textContent !== note) basketNote.textContent = note;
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
  const reset = button("Начать заново", "chip chip-reset", () => {
    try { localStorage.removeItem(storageKey); } catch {}
    lastSyncedDraft = "";
    go("");
  });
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
  if (state.skipped) lines.push("Часть вопросов пропущена");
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
  if (window.primeExperiment?.title) question.textContent = window.primeExperiment.title;
  else question.replaceChildren(...startTitle.map(node => node.cloneNode(true)));
  intro.textContent = startIntro;
  sceneActions.querySelector("[data-continue-task]")?.remove();
  const draft = storedTaskRoute();
  const saved = readTaskRoute(draft);
  if (saved) {
    const resume = button("Продолжить · " + operations[saved.op][0], "plain", () => go(draft));
    resume.dataset.continueTask = "";
    sceneActions.append(resume);
  }
  for (const [key, [title]] of Object.entries(operations)) {
    if (key === "parts") continue;
    choices.append(makeChoice(title, () => go("/podbor/" + key)));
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
    const card = makeChoice(label, () => {
      state.answers = state.answers.slice(0, index).concat(id);
      state.skipped = false;
      go(routeFromState());
    });
    if (state.answers[index] === id) card.setAttribute("aria-pressed", "true");
    choices.append(card);
  }
  sceneNav.hidden = false;
  sceneNav.append(button("Назад", "plain", () => {
    if (!state.answers.length) {
      go("/");
      return;
    }
    state.answers = state.answers.slice(0, -1);
    go(routeFromState());
  }));
  if (privacyUrl) sceneNav.append(leadButton("engineer", "plain"));
  if (index >= ladders[state.op].length) {
    sceneNav.append(button("Пропустить условия", "outline", () => {
      state.skipped = true;
      go(routeFromState());
    }));
  } else if (index >= previewAfter[state.op]) {
    sceneNav.append(button("Посмотреть серии", "outline", () => {
      state.skipped = true;
      go(routeFromState());
    }));
  }
}

function refineShortlist() {
  state.answers = state.answers.slice(0, ladders[state.op].length);
  state.skipped = false;
  go(routeFromState());
}

function leadButton(action, style, item) {
  return button(leadActions[action][0], style, () => openPanel(action, item));
}

function shortlistActions(actions) {
  const row = document.createElement("div");
  row.className = "shortlist-actions";
  if (privacyUrl) {
    actions.forEach((action, index) => {
      row.append(leadButton(action, index === 0 ? "search-submit" : "outline"));
    });
  }
  row.append(button("Скопировать паспорт задачи", "plain", event => copyPassport("", event.currentTarget)));
  return row;
}

function renderResult({ total, items, over }) {
  taskForm.hidden = true;
  choiceHeading.hidden = true;
  sceneActions.hidden = true;
  question.textContent = "Подборка";
  const answers = answerMap();
  if (!total) {
    intro.textContent = "По этому направлению серии подбирает инженер: каталог ещё не размечен по параметрам.";
    const note = document.createElement("p");
    note.className = "shortlist-note";
    note.textContent = "Паспорт задачи готов. Его можно передать инженеру для уточнения.";
    shortlist.append(note, shortlistActions(["engineer"]));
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
    shortlist.append(shortlistActions(["engineer"]));
    shortlist.append(button("Уточнить подбор", "plain", refineShortlist));
    return;
  }
  intro.textContent = "Показываем до трёх серий с учётом задачи, наличия и цены.";
  for (const item of items.slice(0, 3)) shortlist.append(seriesCard(item, answers));
  const actions = shortlistActions(["quote", "demo", "engineer", "trial", "reserve"]);
  actions.append(button("Уточнить подбор", "plain", refineShortlist));
  shortlist.append(actions);
  renderCompare();
}

function seriesCard(item, answers, badge = "") {
  const card = document.createElement("article");
  card.className = "series";
  if (item.photo) {
    const photo = document.createElement("img");
    photo.className = "series-photo";
    photo.src = item.photo;
    photo.alt = item.name;
    photo.loading = "lazy";
    card.append(photo);
  }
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
  whyTerm.textContent = "Основание для отбора";
  const whyValue = document.createElement("dd");
  const reasons = [];
  if (tableNames[item.table]) reasons.push(tableNames[item.table]);
  if (item.role === "weld") reasons.push("сварка");
  if (item.role === "clean") reasons.push("очистка");
  reasons.push(item.models + " моделей — есть из чего выбрать");
  if (answers.budget && budgetLimit[answers.budget] && item.priceFrom != null &&
      item.priceFrom <= budgetLimit[answers.budget]) reasons.push("цена «от» в пределах бюджета");
  why.append(whyTerm, whyValue);
  if (seriesFit(item, answers) === true) reasons.unshift("выбранные параметры подтверждены характеристиками серии");
  else reasons.push("технические параметры нужно подтвердить");
  if (item.available) reasons.push("в наличии: " + item.available);
  whyValue.textContent = reasons.join(", ") + ".";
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
  actions.append(button("Скопировать паспорт", "outline", event => copyPassport(item.name, event.currentTarget)), compareToggle);
  if (privacyUrl) actions.prepend(leadButton("quote", "outline", item));
    if (catalogPaths[state.op]) {
      const link = document.createElement("a");
      link.className = "plain";
      link.href = seriesHref(item, true);
      link.textContent = "О серии";
      link.setAttribute("aria-label", "О серии «" + item.name + "»");
      actions.append(link);
    }
  card.append(actions);
  return card;
}

function toggleCompare(id) {
  const index = compare.indexOf(id);
  if (index >= 0) compare.splice(index, 1);
  else if (compare.length < 3) compare.push(id);
  window.primeTrack?.("compare", state.answers.length, state.op);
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
    ["Наличие", item => item.available ? "Свободно: " + item.available : "уточним у инженера"]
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
  const selection = stage >= 2 ? filterSeries() : null;
  const basketWasHidden = basket.hidden;
  workspace.toggleAttribute("data-selector-start", stage === 0);
  if (stage !== 3) compare = [];
  document.querySelectorAll(".steps li").forEach((step, position) => {
    step.classList.toggle("done", position < stage);
    step.classList.toggle("active", position === stage);
    if (position === stage) step.setAttribute("aria-current", "step");
    else step.removeAttribute("aria-current");
  });
  document.querySelector("#selection").textContent = state.op ? operations[state.op][0] : "Определяем тип обработки";
  choices.hidden = false;
  shortlist.hidden = false;
  choices.replaceChildren();
  shortlist.replaceChildren();
  sceneNav.hidden = true;
  sceneNav.replaceChildren();
  renderChips();
  renderBasket(selection);
  renderEvidence();
  if (stage === 0) renderOperations();
  else if (stage === 3) renderResult(selection);
  else renderQuestion();
  if (state.op) save();
  const route = routeFromState();
  if (state.op && lastTrackedRoute !== route) {
    const event = stage === 3 ? "shortlist" : state.answers.length === 0 ? "operation" : stage === 2 ? "conditions" : "parameters";
    window.primeTrack?.(event, state.answers.length, state.op);
  }
  lastTrackedRoute = route;
  if (focus) {
    question.focus();
    animate([intro]);
    if (basketWasHidden && !basket.hidden) animate([basket]);
    animate([...choices.children]);
    animate([...shortlist.children]);
  }
}

function renderEvidence() {
  evidenceBox.replaceChildren();
  const { material } = answerMap();
  const examples = (window.primeEvidence || []).filter(item =>
    item.operation === state.op && (!material || item.material === material)
  ).slice(0, 2);
  for (const item of examples) {
    const link = document.createElement("a");
    link.className = "outline";
    link.href = item.href;
    link.textContent = "Кейс · " + item.title;
    evidenceBox.append(link);
  }
  evidenceBox.hidden = examples.length === 0;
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
    for (const [label, key, answers] of suggestions) {
      list.append(button(label, "suggestion", () => {
        taskQuery.value = "";
        searchFeedback.hidden = true;
        go("/podbor/" + [key, ...(answers || [])].join("/"));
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
    location.assign(modelHref(exactModel));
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
    else go("/podbor/" + resolved);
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
  const submittedRoute = routeFromState();
  submit.disabled = true;
  taskExample.disabled = true;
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
    if (routeFromState() !== submittedRoute) return;
    if (!response.ok) {
      findTaskLocally(task, result.error || "ИИ-подбор временно недоступен.");
    } else if (result.operationKey && Object.hasOwn(operations, result.operationKey)) {
      const confidence = Number(result.confidence);
      const description = [result.summary, result.clarifyingQuestion].filter(Boolean).join(" ");
      const note = (confidence < 0.55 ? "Предварительно подходит направление: " : "Подходит направление: ")
        + operations[result.operationKey][0] + (description ? ". " + description : ".");
      const path = readTaskRoute("/podbor/" + [result.operationKey, ...(Array.isArray(result.answers) ? result.answers : [])].join("/"));
      const labels = path?.answers.map((value, index) => labelOf(ladders[result.operationKey][index], value)) || [];
      const options = [["Продолжить подбор · " + operations[result.operationKey][0], result.operationKey]];
      if (labels.length) {
        options.unshift(["Подтвердить · " + labels.join(" · "), result.operationKey, path.answers]);
        options[1][0] = "Выбрать параметры вручную";
      }
      showSearchMessage(note, options);
    } else {
      const note = [result.summary, result.clarifyingQuestion].filter(Boolean).join(" ")
        || "Не удалось однозначно определить операцию. Выберите направление из каталога ниже.";
      showSearchMessage(note);
    }
  } catch {
    if (routeFromState() === submittedRoute) findTaskLocally(task, "ИИ-сервер сейчас недоступен.");
  } finally {
    if (routeFromState() !== submittedRoute) searchFeedback.hidden = true;
    submit.disabled = false;
    taskExample.disabled = false;
    taskQuery.readOnly = false;
    submit.removeAttribute("aria-busy");
  }
});

taskExample.addEventListener("click", () => {
  taskQuery.value = taskExample.dataset.example;
  taskQuery.focus();
  taskQuery.setSelectionRange(taskQuery.value.length, taskQuery.value.length);
  searchFeedback.hidden = true;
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
  const target = returnFocus?.getClientRects().length && !returnFocus.closest("#panel")
    ? returnFocus
    : returnFocus?.closest(".motion-nav")?.querySelector("summary") || question;
  target.focus({ preventScroll: true });
}

function leadField(form, caption, name, limit, autocomplete) {
  const label = document.createElement("label");
  label.textContent = caption;
  const input = document.createElement("input");
  input.name = name;
  input.maxLength = limit;
  input.autocomplete = autocomplete;
  input.required = true;
  label.append(input);
  form.append(label);
  return input;
}

function renderLeadForm(action, item) {
  window.primeTrack?.("lead_form", state.answers.length, state.op);
  const title = document.querySelector("#panel-title");
  const [label, description] = leadActions[action];
  title.textContent = label;
  const intro = document.createElement("p");
  intro.textContent = description;
  const details = document.createElement("details");
  const summary = document.createElement("summary");
  summary.textContent = "Паспорт задачи";
  const passport = document.createElement("p");
  passport.className = "lead-passport";
  passport.textContent = passportText(item?.name);
  details.append(summary, passport);
  const form = document.createElement("form");
  form.className = "lead-form ym-disable-submit";
  const name = leadField(form, "Ваше имя", "name", 80, "name");
  name.minLength = 2;
  const contact = leadField(form, "Телефон, e-mail или @username в Telegram", "contact", 160, "off");
  let quantity;
  if (action === "order") {
    const line = document.createElement("p");
    line.className = "lead-order-line";
    const price = item?.priceFrom != null
      ? " · ориентир от " + new Intl.NumberFormat("ru-RU").format(item.priceFrom) + " ₽"
      : "";
    line.textContent = (item?.name || "Оборудование") + price;
    const quantityLabel = document.createElement("label");
    quantityLabel.textContent = "Количество, шт.";
    quantity = document.createElement("input");
    quantity.type = "number";
    quantity.name = "quantity";
    quantity.min = "1";
    quantity.max = "50";
    quantity.step = "1";
    quantity.value = "1";
    quantity.required = true;
    quantityLabel.append(quantity);
    form.insertBefore(line, name.parentElement);
    form.insertBefore(quantityLabel, name.parentElement);
  }
  let slot;
  let materialNote;
  if (action === "trial") {
    materialNote = leadField(form, "Материал и размеры заготовки", "materialNote", 300, "off");
  }
  if (action === "demo") {
    const label = document.createElement("label");
    label.textContent = "Время видеопоказа";
    slot = document.createElement("select");
    slot.append(new Option("Согласовать время с менеджером", ""));
    label.append(slot);
    label.hidden = true;
    form.append(label);
    fetch("/api/demo-slots").then(response => response.json()).then(data => {
      if (!data.slots?.length) return;
      const format = new Intl.DateTimeFormat("ru-RU", { dateStyle: "long", timeStyle: "short", timeZone: "Europe/Moscow" });
      data.slots.forEach(item => {
        const label = format.format(new Date(item.startsAt)) + " (МСК)" + (item.id.startsWith("preview-") ? " · демо" : "");
        slot.append(new Option(label, item.id));
      });
      label.hidden = false;
    }).catch(() => {});
  }
  const trap = document.createElement("input");
  trap.name = "website";
  trap.autocomplete = "off";
  trap.tabIndex = -1;
  trap.setAttribute("aria-hidden", "true");
  trap.style.position = "absolute";
  trap.style.left = "-9999px";
  trap.style.opacity = "0";
  trap.style.height = "0";
  const consentLabel = document.createElement("label");
  consentLabel.className = "lead-consent";
  const consent = document.createElement("input");
  consent.type = "checkbox";
  consent.required = true;
  const consentText = document.createElement("span");
  consentText.textContent = "Согласен на обработку контактных данных по ";
  const privacy = document.createElement("a");
  privacy.href = privacyUrl;
  privacy.target = "_blank";
  privacy.rel = "noopener";
  privacy.textContent = "политике конфиденциальности";
  consentText.append(privacy);
  consentLabel.append(consent, consentText);
  const submit = document.createElement("button");
  submit.type = "submit";
  submit.className = "search-submit";
  submit.textContent = "Отправить заявку";
  const status = document.createElement("p");
  status.className = "lead-status";
  status.setAttribute("role", "status");
  form.append(trap, consentLabel, submit, status);
  const leadDraftKey = "prime-lead-draft-" + action + "-" + state.op + "-" + (item?.id || "");
  const saveLeadDraft = () => {
    try {
      localStorage.setItem(leadDraftKey, JSON.stringify({
        name: name.value, contact: contact.value,
        materialNote: materialNote ? materialNote.value : "",
        quantity: quantity ? quantity.value : "",
        slot: slot ? slot.value : ""
      }));
    } catch { /* storage may be unavailable */ }
  };
  const clearLeadDraft = () => { try { localStorage.removeItem(leadDraftKey); } catch {} };
  try {
    const saved = JSON.parse(localStorage.getItem(leadDraftKey) || "null");
    if (saved && typeof saved === "object") {
      if (typeof saved.name === "string") name.value = saved.name;
      if (typeof saved.contact === "string") contact.value = saved.contact;
      if (materialNote && typeof saved.materialNote === "string") materialNote.value = saved.materialNote;
      if (quantity && typeof saved.quantity === "string" && saved.quantity) quantity.value = saved.quantity;
      if (slot && typeof saved.slot === "string") slot.value = saved.slot;
    }
  } catch { /* ignore corrupt draft */ }
  for (const field of [name, contact, materialNote, quantity, slot].filter(Boolean)) {
    field.addEventListener("input", saveLeadDraft);
    field.addEventListener("change", saveLeadDraft);
  }

  panelContent.append(intro, details, form);
  name.focus();

  const task = { action, operation: state.op, answers: [...state.answers], series: item?.id || "", utm };
  if (action === "order") task.quantity = 1;
  const requested = new URLSearchParams(location.search);
  if (action === "reserve") task.stockUnit = requested.get("stock") || "";
  if (action === "quote" && item && requested.get("config")) {
    task.config = requested.get("config");
    task.extras = requested.get("extras")?.split(",") || [];
  }
  let fingerprint;
  let requestId;
  form.addEventListener("submit", async event => {
    event.preventDefault();
    if (submit.disabled) return;
    const data = { ...task, name: name.value.trim(), contact: contact.value.trim(), consent: consent.checked, website: trap.value };
    if (slot) data.slot = slot.value;
    if (materialNote) data.materialNote = materialNote.value.trim();
    if (quantity) data.quantity = Math.min(50, Math.max(1, Math.floor(Number(quantity.value) || 1)));
    const nextFingerprint = JSON.stringify(data);
    if (nextFingerprint !== fingerprint) {
      requestId = crypto.randomUUID();
      fingerprint = nextFingerprint;
    }
    submit.disabled = true;
    status.textContent = "Отправляем заявку…";
    try {
      const response = await fetch("/api/leads", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ ...data, requestId }),
        signal: AbortSignal.timeout(15000)
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Не удалось отправить заявку.");
      if (!result.reference) throw new Error("Сервер не подтвердил получение заявки.");
      window.primeTrack?.("lead_sent", task.answers.length, task.operation);
      clearLeadDraft();
      if (!form.isConnected) return;
      title.textContent = "Заявка принята";
      const confirmation = document.createElement("p");
      confirmation.textContent = "Номер заявки: " + result.reference + ".";
      const taskLink = document.createElement("a");
      taskLink.className = "outline";
      taskLink.textContent = "Открыть задачу и скачать PDF";
      taskLink.href = result.taskUrl;
      taskLink.addEventListener("click", () => rememberTask(taskLink.href, result.reference, task.operation));
      panelContent.replaceChildren(confirmation, taskLink, button("Вернуться к подбору", "plain", () => closePanel()));
      title.focus();
    } catch (error) {
      status.textContent = error.name === "TimeoutError"
        ? "Ответ задерживается. Повторите отправку, чтобы получить номер заявки."
        : error instanceof TypeError ? "Соединение прервалось. Повторите отправку." : error.message;
      submit.disabled = false;
    }
  });
}

function openPanel(mode, item) {
  if (panel.hidden) returnFocus = document.activeElement;
  panel.hidden = false;
  choices.hidden = true;
  shortlist.hidden = true;
  choiceHeading.hidden = true;
  sceneActions.hidden = true;
  sceneNav.hidden = true;
  const names = { help: "Помощь с подбором", model: "Поиск модели", tasks: "Мои задачи" };
  if (Object.hasOwn(leadActions, mode)) {
    renderLeadForm(mode, item);
    return;
  }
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
      for (const model of found) {
        const [code, key] = model;
        matches.append(button(code + " · " + operations[key][0], "outline", () => {
          closePanel(false);
          location.assign(modelHref(model));
        }));
      }
    });
    field.focus();
    return;
  }
  if (mode === "tasks") {
    const savedRoute = storedTaskRoute();
    const savedTask = readTaskRoute(savedRoute);
    if (savedTask) {
      copy.textContent = operations[savedTask.op][0] + (savedTask.answers.length ? " · Ответов сохранено: " + savedTask.answers.length : "");
      panelContent.append(button("Продолжить подбор", "outline", () => {
        closePanel(false);
        go(savedRoute);
      }));
      panelContent.append(button("Начать заново", "plain", () => {
        try { localStorage.removeItem(storageKey); } catch {}
        lastSyncedDraft = "";
        closePanel(false);
        go("");
      }));
    } else copy.textContent = "Незавершённый подбор появится здесь после выбора направления.";
    for (const item of submittedTasks()) {
      const link = document.createElement("a");
      link.href = item.path;
      link.className = "outline";
      link.textContent = (operations[item.op]?.[0] || "Задача") + " · № " + item.reference;
      panelContent.append(link);
    }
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
window.addEventListener("popstate", () => { parseRoute(); render(true); });
parseRoute();
// Restore an in-progress selector from localStorage when the URL has no route of its own.
if (!state.op) {
  const draftRoute = storedTaskRoute();
  const draft = readTaskRoute(draftRoute);
  if (draft) {
    state = draft;
    history.replaceState(null, "", routeFromState() + location.search);
  }
}
render();
if (privacyUrl && !state.op && !storedTaskRoute()) {
  fetch("/api/draft").then(response => response.json()).then(data => {
    if (!state.op && !storedTaskRoute() && readTaskRoute(data.route || "")) {
      try { localStorage.setItem(storageKey, JSON.stringify({ route: data.route })); } catch {}
      if (panel.hidden) render(false);
    }
  }).catch(() => {});
}

const entryUrl = new URL(location.href);
const entryPanel = entryUrl.searchParams.get("panel");
if (entryPanel === "help" || entryPanel === "tasks" || entryPanel === "model" ||
    (privacyUrl && state.op && Object.hasOwn(leadActions, entryPanel))) {
  entryUrl.searchParams.delete("panel");
  history.replaceState(null, "", entryUrl.pathname + entryUrl.search + entryUrl.hash);
  const item = seriesData[state.op]?.find(series => series.id === entryUrl.searchParams.get("series"));
  openPanel(entryPanel, item);
}

