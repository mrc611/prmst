import { models } from "./models.js";
import { parseRoute, routeHash } from "./routes.js";
import { reviewTables } from "./review.js";
import { companyFields, searchIndex, searchPredicate, directoryOrder } from "./directory.js";
import { icon, element, amount, dateValue, dayLabel, relativeDay, phoneText, avatar, selectField, searchInput } from "./ui.js";

const main = document.querySelector("#main");
const nav = document.querySelector("#nav");
const message = document.querySelector("#message");
const quick = document.querySelector("#quick");
const query = quick.querySelector("input");
const matches = document.querySelector("#matches");
const actions = document.querySelector("#actions");
let user;
let page = 0;
let boardMode = "board";
let dealScroll = 0;
let contactFilter = "";
let contactQuery = "";
let contactOffset = 0;
let dealFilter = "";
let dealQuery = "";
let ownerFilter = "";
let taskFilter = "due";
let directoryRequest;
let directoryTime = 0;
let directorySort = "name";
let searchSequence = 0;
let pendingRoute = parseRoute(location.hash);
const drafts = new Map();
let activeBoard = null;

// Closing stages ("tunnels"): the two built-in ones plus any custom tunnel
// configured in the stage editor. Kept in sync with the pipeline payload.
const closedStages = new Set(["won", "lost"]);
function normalizePipeline(rows) {
  const list = Array.isArray(rows) ? rows : [];
  if (!list.length) return list;
  const normalized = list.map(row => ({ ...row, tunnel: row.tunnel ?? (row.key === "won" || row.key === "lost") }));
  closedStages.clear();
  for (const row of normalized) if (row.tunnel) closedStages.add(row.key);
  return normalized;
}

function viewContext() {
  return { boardMode, dealScroll: main.querySelector('.board')?.scrollLeft ?? dealScroll,
    contactFilter, contactQuery, contactOffset, dealFilter, dealQuery, ownerFilter, taskFilter, directorySort,
    scrollY: window.scrollY };
}

function rememberContext() {
  if (!user || !history.state?.crmRoute) return;
  history.replaceState({ ...history.state, context: viewContext() }, "");
}

function restoreContext(context) {
  if (!context) return;
  ({ boardMode, dealScroll, contactFilter, contactQuery, contactOffset, dealFilter,
    dealQuery, ownerFilter, taskFilter, directorySort } = { ...viewContext(), ...context });
}

// Drafts live only in this tab and are cleared when the user signs out.
function keepDraft(key, editor) {
  const fields = [...editor.querySelectorAll('input,select,textarea')].filter(field => field.type !== 'file' && field.type !== 'password');
  const saved = drafts.get(key);
  fields.forEach((field, index) => {
    if (saved?.[index] === undefined || field.tagName === 'SELECT') return;
    if (field.type === 'checkbox') field.checked = saved[index];
    else field.value = saved[index];
  });
  const remember = () => drafts.set(key, fields.map(field => field.type === 'checkbox' ? field.checked : field.value));
  editor.addEventListener('input', remember);
  editor.addEventListener('change', remember);
  if (saved) editor.prepend(element('small', 'Черновик восстановлен', 'draft-hint'));
  return () => drafts.delete(key);
}

for (const event of ['input', 'change']) main.addEventListener(event, () => queueMicrotask(rememberContext));
let scrollFrame;
document.addEventListener('scroll', () => {
  cancelAnimationFrame(scrollFrame);
  scrollFrame = requestAnimationFrame(rememberContext);
}, true);

function directory() {
  if (!directoryRequest || Date.now() - directoryTime > 30000) {
    directoryTime = Date.now();
    directoryRequest = api("directory").then((rows) => {
      for (const row of rows) row.index = searchIndex(row, (row.terms || "").split(" ").map((word) => stages[word] || lossReasons[word]));
      return rows;
    }).catch((error) => {
      directoryRequest = undefined;
      throw error;
    });
  }
  return directoryRequest;
}
let noticeTimer;

function notify(text, error = false) {
  clearTimeout(noticeTimer);
  message.className = error ? "error" : "";
  message.setAttribute("role", error ? "alert" : "status");
  message.textContent = text;
  if (text) noticeTimer = setTimeout(() => { message.textContent = ""; }, error ? 9000 : 4000);
}

async function api(path, payload) {
  const options = payload === undefined ? {} : {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  };
  if (path === 'me') options.signal = AbortSignal.timeout(10000);
  const response = await fetch("/api/" + path, options);
  if (response.ok && payload !== undefined) directoryRequest = undefined;
  if (response.status === 204) return;
  const result = await response.json();
  if (response.status === 401 && user && path !== "login") showLogin();
  if (!response.ok) throw new Error(result.error);
  return result;
}

function run(action) {
  return async (event) => {
    event?.preventDefault();
    notify("");
    try {
      await action();
      rememberContext();
    } catch (error) {
      notify(error.message, true);
    }
  };
}

function button(label, action, symbol, style) {
  const node = element("button", label, style);
  node.type = "button";
  if (symbol) node.prepend(icon(symbol));
  node.onclick = run(action);
  return node;
}

function screen(title, section, route = { view: section }) {
  page++;
  activeBoard = null;
  main.dataset.section = section || "";
  const heading = element("h1", title);
  heading.tabIndex = -1;
  main.replaceChildren(heading);
  document.title = title + " · Праймстанки";
  matches.hidden = true;
  query.setAttribute("aria-expanded", "false");
  query.value = "";
  ++searchSequence;
  for (const item of nav.querySelectorAll("[data-key]")) {
    if (item.dataset.key === section) item.setAttribute("aria-current", "page");
    else item.removeAttribute("aria-current");
  }
  const target = route ? routeHash(route) : "";
  const changed = !route || target !== location.hash;
  if (route) {
    const previous = history.state?.crmRoute;
    const sameRoute = JSON.stringify(previous) === JSON.stringify(route);
    const state = { crmRoute: route, depth: history.state?.depth || 0, context: viewContext() };
    if (!previous || sameRoute) history.replaceState(state, "", target);
    else history.pushState({ ...state, depth: state.depth + 1 }, "", target);
  }
  if (changed) {
    window.scrollTo(0, 0);
    if (user && document.body.dataset.view === "workspace") heading.focus({ preventScroll: true });
  }
}

function showLoading(label = "Загружаем данные…") {
  const box = element("div", undefined, "loading");
  box.setAttribute("role", "status");
  box.setAttribute("aria-live", "polite");
  box.append(element("span", undefined, "spinner"), element("span", label));
  main.append(box);
  return box;
}

function goBack(fallback = showContacts) {
  if (history.state?.depth > 0) history.back();
  else void run(fallback)();
}

async function restoreRoute(route) {
  if (!user) return;
  switch (route?.view) {
    case "deals": return showDeals();
    case "contacts": return showContacts();
    case "contact": return openRecord(route.contact, route.deal);
    case "company": {
      const rows = await directory();
      const company = rows.find((row) => row.company_id === route.company);
      return company ? showCompany(company) : showContacts();
    }
    case "import": return showImport();
    case "cms": return showCMS();
    case "settings": return showSettings();
    case "tasks":
    default: return showTasks();
  }
}

window.addEventListener("popstate", (event) => {
  if (!user) return;
  const route = event.state?.crmRoute || parseRoute(location.hash);
  if (!route) return;
  const context = event.state?.context;
  restoreContext(context);
  void run(async () => {
    await restoreRoute(route);
    window.scrollTo(0, context?.scrollY || 0);
  })();
});

function form(fields, label, action) {
  const node = element("form");
  for (const [name, title, type] of fields) {
    const input = element("input");
    input.type = type;
    input.name = name;
    input.required = true;
    if (name === "email") input.autocomplete = "username";
    if (type === "password") {
      input.autocomplete = label === "Войти" || name === "current" ? "current-password" : "new-password";
      if (input.autocomplete === "new-password") input.placeholder = "От 12 символов";
    }
    node.append(labeled(title, input));
  }
  const status = element("p", undefined, "form-status");
  status.setAttribute("role", "alert");
  status.hidden = true;
  const submit = element("button", label);
  submit.append(icon("arrow"));
  node.append(status, submit);
  node.onsubmit = async (event) => {
    event.preventDefault();
    status.hidden = true;
    submit.disabled = true;
    try {
      await action(Object.fromEntries(new FormData(node)));
    } catch (error) {
      status.textContent = error.message;
      status.hidden = false;
      notify(error.message, true);
    } finally {
      submit.disabled = false;
    }
  };
  return node;
}

function showLogin() {
  history.replaceState(null, "", location.pathname);
  drafts.clear();
  directoryRequest = undefined;
  user = null;
  nav.hidden = true;
  nav.replaceChildren();
  matches.replaceChildren();
  actions.replaceChildren();
  document.querySelector("#account").replaceChildren();
  document.querySelector("#exit").replaceChildren();
  document.body.dataset.view = "login";
  contactQuery = contactFilter = dealQuery = dealFilter = ownerFilter = "";
  contactOffset = 0;
  taskFilter = "due";
  screen("Вход в CRM", undefined, null);
  const signIn = form([["email", "Логин или рабочая почта", "text"], ["password", "Пароль", "password"]], "Войти", async (input) => {
    user = await api("login", input);
    await showAccount();
  });
  signIn.className = "auth-form";
  main.append(signIn);
}

async function showAccount() {
  nav.hidden = false;
  document.body.dataset.view = user.mustChangePassword ? "password" : "workspace";
  const identity = document.querySelector("#account");
  identity.replaceChildren(avatar(user.email), element("span", user.email));
  const logout = button("Выйти", async () => {
    await api("logout", {});
    pendingRoute = null;
    showLogin();
  }, "exit", "plain");
  document.querySelector("#exit").replaceChildren(logout);
  if (user.mustChangePassword) {
    screen("Смена временного пароля");
    nav.replaceChildren();
    main.append(form([["current", "Временный пароль", "password"], ["password", "Новый пароль", "password"]], "Сменить пароль", async (input) => {
      await api("password", input);
      showLogin();
      notify("Пароль изменён. Войдите с новым паролем.");
    }));
    return;
  }
  const workspaceSections = [
    ["tasks", "Панель инструментов", showTasks, "calendar", "Панель"],
    ["deals", "Сделки", showDeals, "board"],
    ["contacts", "Контакты", showContacts, "users"],
  ];
  const adminSections = [];
  if (user.role !== "manager") {
    adminSections.push(["cms", "Управление сайтом", showCMS, "machine", "Сайт"]);
    adminSections.push(["settings", "Настройки", showSettings, "settings"]);
  }
  nav.replaceChildren();
  const addGroup = (label, hint, rows) => {
    const group = element("div", undefined, "nav-group");
    group.setAttribute("role", "group");
    group.setAttribute("aria-label", label);
    group.append(element("p", label, "nav-label"));
    if (hint) group.append(element("p", hint, "nav-hint"));
    for (const [key, title, action, symbol, short] of rows) {
      const item = button("", action, symbol);
      item.dataset.key = key;
      item.setAttribute("aria-label", title);
      item.append(element("span", title, "nav-text"));
      if (short) {
        item.classList.add("has-short");
        item.append(element("span", short, "nav-short"));
      }
      group.append(item);
    }
    nav.append(group);
  };
  addGroup("Рабочее пространство", "Сводка, сделки и контакты", workspaceSections);
  if (adminSections.length) addGroup("Управление", "", adminSections);
  const topAction = (title, action, symbol, style) => {
    const node = button("", action, symbol, style);
    node.append(element("span", title, "action-label"));
    node.setAttribute("aria-label", title);
    return node;
  };
  actions.replaceChildren(
    topAction("Сделка", newDeal, "plus", "primary top-action"),
    topAction("Контакт", newContact, "users", "top-action"),
  );
  const savedRoute = history.state?.crmRoute || pendingRoute;
  restoreContext(history.state?.context);
  pendingRoute = null;
  if (savedRoute) await restoreRoute(savedRoute);
  else await showTasks();
}

quick.prepend(icon("search"));
let activeMatch = -1;
function closeMatches() {
  matches.hidden = true;
  query.setAttribute("aria-expanded", "false");
  query.removeAttribute("aria-activedescendant");
  activeMatch = -1;
}
function highlightMatch(index) {
  const options = [...matches.querySelectorAll("[role=option]")];
  if (!options.length) return;
  activeMatch = (index + options.length) % options.length;
  options.forEach((option, position) => {
    const active = position === activeMatch;
    option.setAttribute("aria-selected", String(active));
    option.classList.toggle("is-active", active);
  });
  const current = options[activeMatch];
  query.setAttribute("aria-activedescendant", current.id);
  current.scrollIntoView({ block: "nearest" });
}
function chooseMatch(index) {
  const option = [...matches.querySelectorAll("[role=option]")][index];
  if (!option) return;
  closeMatches();
  option.click();
}
function renderMatches(rows) {
  matches.replaceChildren();
  activeMatch = -1;
  rows.slice(0, 6).forEach((row, index) => {
    const isContact = !!row.id;
    const title = isContact ? row.name : row.company;
    const number = row.phones?.[0] || row.company_phones?.[0] || "";
    const subtitle = [isContact ? row.company : "", row.position, number ? phoneText(number) : ""].filter(Boolean).join(" · ");
    const item = button("", () => isContact ? openRecord(row.id) : showCompany(row), isContact ? "users" : "machine", "plain match");
    item.id = "match-" + index;
    item.setAttribute("role", "option");
    item.setAttribute("aria-selected", "false");
    const body = element("span", undefined, "match-body");
    body.append(element("strong", title || "Без названия"), element("small", subtitle || "Телефон не указан"));
    item.append(body, element("span", isContact ? "Контакт" : "Компания", "match-kind"));
    matches.append(item);
  });
  const all = button("Все результаты · " + rows.length, () => quick.requestSubmit(), "arrow", "plain match-all");
  all.id = "match-all";
  all.setAttribute("role", "option");
  all.setAttribute("aria-selected", "false");
  matches.append(all);
  matches.hidden = false;
  query.setAttribute("aria-expanded", "true");
}
function showMatchEmpty() {
  matches.replaceChildren();
  const box = element("div", undefined, "match-empty");
  box.append(element("strong", "Ничего не найдено"),
    element("small", "Проверьте написание или откройте все контакты."),
    button("Открыть контакты", () => quick.requestSubmit(), "arrow"));
  matches.append(box);
  matches.hidden = false;
  query.setAttribute("aria-expanded", "true");
}
quick.onsubmit = run(() => {
  closeMatches();
  contactQuery = query.value.trim();
  contactOffset = 0;
  contactFilter = "";
  return showContacts();
});
const smallScreen = matchMedia("(max-width: 760px)");
function searchHint() {
  query.placeholder = smallScreen.matches ? "Поиск по базе" : "Клиент, телефон, ИНН или станок";
}
searchHint();
smallScreen.addEventListener("change", searchHint);
query.onfocus = () => { void run(directory)(); };
query.oninput = run(async () => {
  const value = query.value.trim();
  const token = ++searchSequence;
  if (!value) { closeMatches(); matches.replaceChildren(); return; }
  const rows = (await directory()).filter(searchPredicate(value));
  if (token !== searchSequence || !quick.contains(document.activeElement)) return;
  if (!rows.length) { showMatchEmpty(); return; }
  renderMatches(rows);
});
query.onkeydown = (event) => {
  if (matches.hidden) {
    if (event.key === "ArrowDown" && query.value.trim()) query.dispatchEvent(new Event("input"));
    return;
  }
  if (event.key === "ArrowDown") { event.preventDefault(); highlightMatch(activeMatch + 1); }
  else if (event.key === "ArrowUp") { event.preventDefault(); highlightMatch(activeMatch - 1); }
  else if (event.key === "Enter") {
    if (activeMatch >= 0) { event.preventDefault(); chooseMatch(activeMatch); }
    else if (query.value.trim()) { event.preventDefault(); closeMatches(); quick.requestSubmit(); }
  } else if (event.key === "Escape") { event.preventDefault(); closeMatches(); }
};
document.addEventListener("pointerdown", (event) => {
  if (!quick.contains(event.target)) closeMatches();
});
document.addEventListener("keydown", (event) => {
  if (document.body.dataset.view !== "workspace") return;
  if (event.key === "Escape") closeMatches();
  if (event.key === "Escape") {
    const editor = event.target.closest(".record-editor-panel,.stage-editor-inline,.quick-comment,.quick-outcome,.cms-product-editor");
    const cancel = editor?.querySelector("button.plain");
    if (cancel) { event.preventDefault(); cancel.click(); return; }
  }
  if ((event.metaKey || event.ctrlKey) && event.code === "KeyK") {
    event.preventDefault();
    query.focus();
    query.select();
  }
});

async function openRecord(id, dealID) {
  const current = page;
  const [contact] = await api("contacts?contact=" + id);
  if (current !== page) return;
  if (!contact) throw new Error("Контакт недоступен");
  const board = main.querySelector(".board");
  if (board) dealScroll = board.scrollLeft;
  await showContact(contact, dealID);
}

function newDeal() {
  recordEditor("Новая сделка", [
    ["company", "Компания", "text", "", true],
    ["contactName", "Контакт", "text", "", true],
    ["title", "Название сделки", "text", "", true],
    ["equipment", "Оборудование", "model"],
    ["amount", "Сумма, ₽", "number"],
    ["ownerID", "Ответственный", "owner"],
  ], async (input) => {
    await api("deals", { ...input, stage: "new" });
    directoryRequest = undefined;
    await showDeals();
    notify("Сделка создана");
  });
}

function newContact(company, anchor) {
  recordEditor(company ? "Контакт · " + company.company : "Новый контакт", [
    ["name", "Имя", "text"], ["phone", "Телефон", "tel"], ["email", "Email", "email"],
    ["ownerID", "Ответственный", "owner"], ["position", "Должность", "text"], ...(!company ? [["company", "Компания", "text"], ["inn", "ИНН", "text"]] : []),
  ], async (input) => {
    const { id } = await api("contacts", { ...input, companyID: company?.company_id });
    await openRecord(id);
  }, anchor);
}

function isOpen(deal) {
  return !closedStages.has(deal.stage);
}

function urgency(deal, today) {
  if (!isOpen(deal)) return 4;
  if (!deal.next_call) return 2;
  if (deal.next_call < today) return 0;
  return deal.next_call === today ? 1 : 3;
}

function nextStep(deal, today) {
  const rank = urgency(deal, today);
  const label = ["Просрочено", "Звонок сегодня", "Без перезвона", "Звонок", stages[deal.stage]][rank];
  const text = rank === 0 || rank === 3 ? label + " · " + dayLabel(deal.next_call) : label;
  const node = element("span", text, "due rank-" + rank);
  node.prepend(icon(rank === 4 ? "check" : "clock"));
  return node;
}

function totalAmount(deals) {
  const known = deals.filter((deal) => deal.amount !== null);
  if (!known.length) return "—";
  return amount(known.reduce((sum, deal) => sum + Math.round(Number(deal.amount) * 100), 0) / 100);
}

function suggestedCallDate(outcome, base = new Date()) {
  const when = new Date(base);
  if (outcome === "unanswered") {
    when.setDate(when.getDate() + 1);
    return dateValue(when);
  }
  if (outcome === "no_date") {
    const day = when.getDate();
    when.setDate(1);
    when.setMonth(when.getMonth() + 2);
    const last = new Date(when.getFullYear(), when.getMonth() + 1, 0).getDate();
    when.setDate(Math.min(day, last));
    if (when.getDay() === 6) when.setDate(when.getDate() + 2);
    if (when.getDay() === 0) when.setDate(when.getDate() + 1);
    return dateValue(when);
  }
  return "";
}

function dateChips(input, today) {
  const wrap = element("div", undefined, "date-chips");
  const shifted = (days) => {
    const date = new Date(today + "T12:00:00");
    date.setDate(date.getDate() + days);
    return dateValue(date);
  };
  for (const [label, days] of [["Сегодня", 0], ["Завтра", 1], ["Через неделю", 7]]) {
    wrap.append(button(label, () => {
      input.value = shifted(days);
      input.dispatchEvent(new Event("input", { bubbles: true }));
      input.dispatchEvent(new Event("change", { bubbles: true }));
    }, null, "chip"));
  }
  return wrap;
}

async function showTasks() {
  screen("Панель инструментов", "tasks", { view: "tasks" });
  const current = page;
  const today = dateValue();
  showLoading("Загружаем сводку…");
  const [tasks, deals, pipelineSettings] = await Promise.all([
    api("callbacks?today=" + today + "&future=1"), api("deals"), api("workspace/pipeline"),
  ]);
  if (current !== page) return;
  main.querySelector(".loading")?.remove();
  normalizePipeline(pipelineSettings.value);
  const open = deals.filter(isOpen).sort((a, b) => urgency(a, today) - urgency(b, today));
  let items = tasks.slice().sort((a, b) => a.due_on.localeCompare(b.due_on) || a.id - b.id);
  const expanded = new Map();
  const date = element("span", new Date().toLocaleDateString("ru", { weekday: "long", day: "numeric", month: "long" }), "date");
  main.querySelector("h1").append(date);

  const metrics = element("div", undefined, "metrics");
  const tiles = {};
  const buckets = () => ({
    late: items.filter((task) => task.due_on < today),
    today: items.filter((task) => task.due_on === today),
    future: items.filter((task) => task.due_on > today),
  });
  for (const [title, target, tileKey, symbol] of [
    ["Просрочено", "late", "late", "clock"],
    ["На сегодня", "today", "today", "phone"],
    ["В работе", "open", "open", "board"],
    ["Сумма в работе", "open", "amount", "machine"],
  ]) {
    const tile = button("", () => {
      if (target === "open") {
        dealFilter = "open";
        dealQuery = ownerFilter = "";
        return showDeals();
      }
      taskFilter = target;
      render();
    }, null, "metric");
    tile.dataset.target = target;
    tile.append(icon(symbol), element("span", title), element("strong", ""));
    tiles[tileKey] = tile;
    metrics.append(tile);
  }

  const tabDefs = [["due", "К звонку"], ["late", "Просрочено"], ["today", "Сегодня"], ["future", "Позже"]];
  function taskListFor(key) {
    const found = buckets();
    if (key === "late") return found.late;
    if (key === "today") return found.today;
    if (key === "future") return found.future;
    return [...found.late, ...found.today];
  }
  function updateMetrics() {
    const found = buckets();
    tiles.late.querySelector("strong").textContent = String(found.late.length);
    tiles.today.querySelector("strong").textContent = String(found.today.length);
    tiles.open.querySelector("strong").textContent = String(open.length);
    tiles.amount.querySelector("strong").textContent = totalAmount(open);
    tiles.late.classList.toggle("is-late", found.late.length > 0);
    tiles.late.classList.toggle("is-active", taskFilter === "late");
    tiles.today.classList.toggle("is-active", taskFilter === "today");
  }

  function emptyTasks() {
    const messages = {
      due: ["На сегодня звонков нет", "Все запланированные звонки закрыты. Откройте контакты, чтобы назначить новые."],
      late: ["Просроченных звонков нет", "Запланированные звонки — во вкладках «Сегодня» и «Позже»."],
      today: ["На сегодня звонков нет", "Посмотрите ближайшие перезвоны в «Позже» или откройте контакты."],
      future: ["Перезвонов на будущие даты нет", "Назначьте следующий шаг из карточки сделки или контакта."],
    }[taskFilter] || ["Звонков нет", "Откройте контакты, чтобы назначить перезвон."];
    const box = element("div", undefined, "empty");
    box.append(icon("calendar"), element("strong", messages[0]), element("p", messages[1], "muted"),
      button("Открыть контакты", showContacts, "users"));
    return box;
  }

  function outcomePanel(task) {
    const draft = expanded.get(task.id);
    const panel = element("form", undefined, "quick-outcome");
    panel.setAttribute("aria-label", "Итог звонка · " + (task.name || "контакт"));
    panel.append(element("h3", "Итог звонка · " + (task.name || "контакт")));
    const outcomesBox = element("fieldset", undefined, "outcome-options");
    outcomesBox.append(element("legend", "Исход разговора"));
    let selected = draft?.outcome || "";
    const note = element("textarea");
    note.rows = 2;
    note.placeholder = "Коротко: что обсудили и что обещали прислать";
    note.value = draft?.note || "";
    const due = element("input");
    due.type = "date";
    due.value = draft?.due || "";
    const block = element("input");
    block.type = "checkbox";
    block.checked = !!draft?.block;
    const blockField = labeled("Отметить контакт «Не беспокоить»", block);
    blockField.className = "checkbox-field";
    const dueLabel = labeled("Дата следующего звонка", due);
    const dateHint = element("small", undefined, "date-hint");
    const dateRow = element("div", undefined, "quick-dates");
    const chips = dateChips(due, today);
    dateRow.append(dueLabel, chips, dateHint);
    const noteLabel = labeled("Комментарий", note);
    const status = element("p", undefined, "inline-status");
    status.setAttribute("role", "alert");
    const save = element("button", "Сохранить итог", "primary");
    const cancel = button("Отмена", () => { expanded.delete(task.id); render(); }, null, "plain");
    const actions = element("div", undefined, "quick-outcome-actions");
    actions.append(status, cancel, save);
    const choices = {};
    const remember = () => expanded.set(task.id, { outcome: selected, note: note.value, due: due.value, block: block.checked });
    function refreshOutcome() {
      for (const [key, choice] of Object.entries(choices)) choice.setAttribute("aria-pressed", String(key === selected));
      const declined = selected === "declined";
      const hasDate = selected === "agreed" || selected === "no_date" || selected === "unanswered";
      dueLabel.hidden = !hasDate;
      chips.hidden = selected !== "agreed";
      blockField.hidden = !declined;
      dateHint.hidden = !hasDate;
      if (selected === "agreed") {
        dueLabel.firstChild.textContent = "Дата следующего звонка";
        dateHint.textContent = due.value ? "Перезвон «" + relativeDay(due.value, today) + "»" : "Укажите дату, о которой договорились";
      } else if (hasDate) {
        dueLabel.firstChild.textContent = "Дата перезвона";
        dateHint.textContent = "CRM предлагает перезвон «" + relativeDay(due.value, today) + "». Дату можно изменить.";
      }
      save.textContent = selected === "declined" ? "Сохранить отказ" : "Сохранить итог";
    }
    for (const [key, title] of Object.entries(outcomes)) {
      const choice = button(title, () => {
        if (selected === key) return;
        selected = key;
        if (key === "agreed") due.value = "";
        else if (key === "no_date" || key === "unanswered") due.value = suggestedCallDate(key);
        else due.value = "";
        remember();
        refreshOutcome();
      });
      choices[key] = choice;
      outcomesBox.append(choice);
    }
    note.oninput = remember;
    due.oninput = () => { remember(); refreshOutcome(); };
    block.onchange = remember;
    panel.onsubmit = async (event) => {
      event.preventDefault();
      status.textContent = "";
      if (!selected) {
        status.textContent = "Выберите исход разговора";
        outcomesBox.querySelector("button")?.focus();
        return;
      }
      if (selected === "agreed" && !due.value) {
        status.textContent = "Укажите дату следующего звонка";
        due.focus();
        return;
      }
      const payload = {
        contactID: task.contact_id,
        dealID: task.deal_id ?? null,
        outcome: selected,
        note: note.value.trim(),
        dueOn: selected === "declined" ? "" : due.value,
        block: selected === "declined" && block.checked,
      };
      const previousDue = task.due_on;
      const wasBlocked = task.do_not_call;
      if (selected === "declined") {
        items = items.filter((row) => row !== task);
        if (payload.block) task.do_not_call = true;
      } else {
        task.due_on = payload.dueOn;
        items.sort((a, b) => a.due_on.localeCompare(b.due_on) || a.id - b.id);
      }
      expanded.delete(task.id);
      render();
      const savedText = {
        agreed: "Договорённость сохранена",
        no_date: "Итог звонка сохранён",
        unanswered: "Итог звонка сохранён",
        declined: "Отказ сохранён",
      }[selected];
      const dueNote = payload.dueOn ? " · перезвон " + relativeDay(payload.dueOn, today).toLowerCase() : selected === "declined" ? " · перезвон отменён" : "";
      notify(savedText + dueNote);
      try {
        await api("calls", payload);
      } catch (error) {
        task.due_on = previousDue;
        task.do_not_call = wasBlocked;
        if (!items.includes(task)) {
          items = [...items, task].sort((a, b) => a.due_on.localeCompare(b.due_on) || a.id - b.id);
        }
        expanded.set(task.id, { outcome: selected, note: payload.note, due: payload.dueOn, block: payload.block });
        if (current === page) render();
        notify(error.message, true);
      }
    };
    panel.append(outcomesBox, noteLabel, dateRow, blockField, actions);
    refreshOutcome();
    return panel;
  }

  function taskRow(task) {
    const row = element("article", undefined, "task");
    row.dataset.id = String(task.id);
    const openTask = button("", () => openRecord(task.contact_id, task.deal_id), null, "plain person task-person");
    const info = element("span");
    info.append(element("strong", task.name || "Без имени"),
      element("small", [task.company, task.title || "Без сделки"].filter(Boolean).join(" · ")));
    openTask.append(avatar(task.name), info);
    openTask.setAttribute("aria-label", "Открыть карточку · " + (task.name || "контакт"));
    const meta = element("div", undefined, "task-meta");
    const when = element("span", undefined, "task-when" + (task.due_on < today ? " late" : ""));
    when.append(icon("clock"), document.createTextNode(relativeDay(task.due_on, today)));
    meta.append(when);
    if (task.phone && !task.do_not_call) {
      const phone = element("a", undefined, "task-phone");
      phone.href = phoneURI(task.phone);
      phone.append(icon("phone"), document.createTextNode(phoneText(task.phone)));
      phone.title = "Позвонить · " + phoneText(task.phone);
      meta.append(phone);
    } else if (task.do_not_call) meta.append(element("span", "Не беспокоить", "task-blocked"));
    const controls = element("div", undefined, "task-controls");
    const isOpenPanel = expanded.has(task.id);
    const outcomeBtn = button("Итог звонка", () => {
      if (expanded.has(task.id)) expanded.delete(task.id);
      else expanded.set(task.id, null);
      render();
      if (expanded.has(task.id)) {
        list.querySelector(`.task[data-id="${task.id}"] .outcome-options button, .task[data-id="${task.id}"] textarea`)?.focus();
      }
    }, "note", "plain outcome-toggle");
    outcomeBtn.setAttribute("aria-expanded", String(isOpenPanel));
    outcomeBtn.setAttribute("aria-controls", "outcome-" + task.id);
    const done = button("", () => finishTask(task, "done"), "check", "plain icon-btn");
    done.title = "Выполнено";
    done.setAttribute("aria-label", "Отметить выполненным · " + (task.name || "контакт"));
    const cancel = button("", () => finishTask(task, "cancelled"), "close", "plain icon-btn");
    cancel.title = "Отменить перезвон";
    cancel.setAttribute("aria-label", "Отменить перезвон · " + (task.name || "контакт"));
    const openBtn = button("", () => openRecord(task.contact_id, task.deal_id), "arrow", "plain icon-btn");
    openBtn.title = "Открыть карточку";
    openBtn.setAttribute("aria-label", "Открыть карточку · " + (task.name || "контакт"));
    controls.append(outcomeBtn, done, cancel, openBtn);
    row.append(openTask, meta, controls);
    if (isOpenPanel) {
      const panel = outcomePanel(task);
      panel.id = "outcome-" + task.id;
      row.append(panel);
    }
    return row;
  }

  async function finishTask(task, status) {
    const at = items.indexOf(task);
    if (at < 0) return;
    items.splice(at, 1);
    expanded.delete(task.id);
    render();
    notify(status === "done" ? "Перезвон выполнен" : "Перезвон отменён");
    try {
      await api("callbacks/" + task.id + "/status", { status });
    } catch (error) {
      items = [...items, task].sort((a, b) => a.due_on.localeCompare(b.due_on) || a.id - b.id);
      if (current === page) render();
      notify(error.message, true);
    }
  }

  const columns = element("div", undefined, "overview");
  const queue = element("section", undefined, "panel queue");
  const pipeline = element("section", undefined, "panel pipeline");
  const queueHead = element("div", undefined, "queue-head");
  queueHead.append(element("h2", "Перезвоны"), element("span", "Кому звонить сегодня и что просрочено", "muted queue-caption"));
  const tabs = element("div", undefined, "tabs");
  tabs.setAttribute("role", "group");
  tabs.setAttribute("aria-label", "Период перезвонов");
  const list = element("div", undefined, "task-list");
  function render() {
    if (!tabDefs.some(([key]) => key === taskFilter)) taskFilter = "due";
    const found = buckets();
    const counts = { due: found.late.length + found.today.length, late: found.late.length, today: found.today.length, future: found.future.length };
    tabs.replaceChildren();
    for (const [key, label] of tabDefs) {
      const tab = button("", () => { taskFilter = key; render(); });
      tab.append(element("span", label), element("span", String(counts[key]), "tab-count"));
      tab.setAttribute("aria-pressed", String(key === taskFilter));
      tabs.append(tab);
    }
    list.replaceChildren();
    const rows = taskListFor(taskFilter);
    for (const task of rows) list.append(taskRow(task));
    if (!rows.length) list.append(emptyTasks());
    updateMetrics();
  }
  render();
  queue.append(queueHead, tabs, list);
  pipeline.append(element("h2", "Открытые сделки"));
  if (open.length) {
    for (const deal of open.slice(0, 6)) {
      const item = button("", () => openRecord(deal.primary_contact_id, deal.id), null, "summary-row plain");
      const body = element("span", undefined, "summary-body");
      body.append(element("strong", deal.title), element("small", [deal.company, deal.contact_name].filter(Boolean).join(" · ")));
      item.append(body, nextStep(deal, today));
      pipeline.append(item);
    }
  } else {
    const empty = element("div", undefined, "empty compact");
    empty.append(icon("board"), element("p", "Открытых сделок пока нет", "muted"), button("Создать сделку", newDeal, "plus"));
    pipeline.append(empty);
  }
  pipeline.append(button("Вся воронка", () => { dealFilter = dealQuery = ownerFilter = ""; return showDeals(); }, "arrow", "plain pipeline-link"));
  columns.append(queue, pipeline);
  main.append(metrics, columns);
}

async function showDeals() {
  const priorScroll = main.querySelector(".board")?.scrollLeft ?? dealScroll;
  screen("Сделки", "deals", { view: "deals" });
  const current = page;
  showLoading("Загружаем воронку…");
  const [pipeline, deals] = await Promise.all([api("workspace/pipeline"), api("deals")]);
  if (current !== page) return;
  main.querySelector(".loading")?.remove();
  pipeline.value = normalizePipeline(pipeline.value);
  for (const key of Object.keys(stages)) delete stages[key];
  for (const row of pipeline.value) stages[row.key] = row.label;
  const today = dateValue();
  const toolbar = element("div", undefined, "toolbar");
  const canEditStages = user.role !== "manager";
  let stagesEditable = false;
  let stageTools = null;
  async function saveStages(value, transfers = {}) {
    const result = await api("workspace/pipeline", { version: pipeline.version, value, transfers });
    if (result?.version != null) pipeline.version = result.version;
  }
  function syncStagesModel(rows) {
    pipeline.value = normalizePipeline(rows);
    for (const key of Object.keys(stages)) delete stages[key];
    for (const row of pipeline.value) stages[row.key] = row.label;
  }
  function rollbackStages(error) {
    notify(error.message, true);
    if (page === current) void showDeals();
  }
  if (canEditStages) {
    const addStage = button("Добавить этап", () => {
      const key = "custom_" + crypto.randomUUID().slice(0, 8);
      recordEditor("Новый этап", [["name", "Название этапа", "text"]], ({name}) => {
        const rows = [...pipeline.value];
        // New work stages go in front of the tunnels, never between them.
        const firstTunnel = rows.findIndex(row => closedStages.has(row.key));
        rows.splice(firstTunnel < 0 ? rows.length : firstTunnel, 0, {key, label: name.trim(), tunnel: false});
        syncStagesModel(rows);
        render();
        void saveStages(rows).catch(rollbackStages);
      }, toolbar);
    }, "plus");
    addStage.title = "Добавить этап воронки";
    const addTunnel = button("Добавить туннель", () => {
      const key = "custom_" + crypto.randomUUID().slice(0, 8);
      recordEditor("Новый туннель", [["name", "Название туннеля", "text"]], ({name}) => {
        const rows = [...pipeline.value];
        const lastTunnel = rows.reduce((found, row, index) => closedStages.has(row.key) ? index : found, -1);
        rows.splice(lastTunnel < 0 ? rows.length : lastTunnel + 1, 0, {key, label: name.trim(), tunnel: true});
        syncStagesModel(rows);
        render();
        void saveStages(rows).catch(rollbackStages);
      }, toolbar);
    }, "plus");
    addTunnel.title = "Добавить туннель закрытия";
    addStage.hidden = true;
    addTunnel.hidden = true;
    const editStages = button("", () => {
      stagesEditable = !stagesEditable;
      editStages.setAttribute("aria-pressed", String(stagesEditable));
      editStages.title = stagesEditable ? "Завершить редактирование этапов" : "Редактировать этапы";
      editStages.setAttribute("aria-label", stagesEditable ? "Завершить редактирование этапов" : "Редактировать этапы");
      editStages.replaceChildren(icon(stagesEditable ? "check" : "edit"));
      addStage.hidden = !stagesEditable;
      addTunnel.hidden = !stagesEditable;
      stageFlipFrom = captureStageRects();
      render();
    }, "edit", "plain icon-btn stage-edit-toggle");
    editStages.setAttribute("aria-pressed", "false");
    editStages.title = "Редактировать этапы";
    editStages.setAttribute("aria-label", "Редактировать этапы");
    stageTools = element("div", undefined, "stage-tools-bar");
    stageTools.append(editStages, addStage, addTunnel);
  }
  for (const deal of deals) deal.index = searchIndex(deal, [stages[deal.stage], lossReasons[deal.loss_reason]]);
  const search = searchInput("Поиск по всем полям сделки");
  search.value = dealQuery;
  const filter = selectField("Статус сделки", {
    "": "Все сделки", open: "В работе", urgent: "К звонку", missing: "Без перезвона", closed: "Завершённые",
  });
  filter.value = dealFilter;
  const owners = [...new Set(deals.map((row) => row.owner).filter(Boolean))].sort();
  const responsible = selectField("Ответственный", { "": "Все сотрудники", ...Object.fromEntries(owners.map((email) => [email,email])) });
  responsible.value = owners.includes(ownerFilter) ? ownerFilter : "";
  ownerFilter = responsible.value;
  const switcher = element("div", undefined, "tabs");
  const board = element("div");
  const status = element("p", undefined, "board-status");
  let dragged;
  let draggedCard;
  const isClosedStage = (stage) => closedStages.has(stage);
  const tunnelTone = (stage) => stage === "won" ? "tunnel-won" : stage === "lost" ? "tunnel-lost" : "tunnel-custom";
  const tunnelIcon = (stage) => stage === "won" ? "trophy" : stage === "lost" ? "ban" : "flag";
  const matchesFilters = (deal) => {
    if (ownerFilter && deal.owner !== ownerFilter) return false;
    if (dealFilter === "open" && !isOpen(deal)) return false;
    if (dealFilter === "closed" && isOpen(deal)) return false;
    if (dealFilter === "urgent" && urgency(deal, today) > 1) return false;
    if (dealFilter === "missing" && urgency(deal, today) !== 2) return false;
    return searchPredicate(dealQuery)(deal);
  };
  // Closing stages live in bottom "tunnels" instead of board columns:
  // dropping a card there closes the deal, clicking shows closed deals.
  // The overlay is rebuilt from the pipeline model so custom tunnels and
  // renames appear without reloading the page.
  const tunnels = element("div", undefined, "closed-tunnels");
  const tunnelTray = element("div", undefined, "tunnel-tray");
  tunnelTray.hidden = true;
  const tunnelRow = element("div", undefined, "tunnel-row");
  const tunnelNodes = {};
  let tunnelOpenStage = "";
  let suppressCardClickUntil = 0;
  const tunnelSettings = element("section", undefined, "tunnel-settings");
  tunnelSettings.setAttribute("aria-label", "Настройка туннелей");
  tunnelSettings.hidden = true;
  let tunnelFlipFrom = null;
  function renderTunnelOverlay() {
    tunnelRow.replaceChildren();
    for (const key of Object.keys(tunnelNodes)) delete tunnelNodes[key];
    for (const row of pipeline.value.filter(row => isClosedStage(row.key))) {
      const stage = row.key;
      const label = row.label;
      const tunnel = element("section", undefined, "tunnel " + tunnelTone(stage));
      tunnel.dataset.stage = stage;
      tunnel.setAttribute("role", "button");
      tunnel.tabIndex = 0;
      tunnel.setAttribute("aria-label", label + ". Перетащите сюда сделку, чтобы закрыть этап, или нажмите, чтобы посмотреть завершённые сделки");
      tunnel.title = label + " — перетащите сюда карточку";
      const mouth = element("span", undefined, "tunnel-mouth");
      mouth.setAttribute("aria-hidden", "true");
      mouth.append(icon(tunnelIcon(stage)));
      const text = element("span", undefined, "tunnel-text");
      const count = element("span", "0", "tunnel-count");
      const sum = element("small", "", "tunnel-sum");
      text.append(element("span", label, "tunnel-label"), element("span", " · ", undefined), count, sum);
      tunnel.append(mouth, text);
      tunnelNodes[stage] = { tunnel, count, sum };
      tunnelNodes[stage].label = label;
      const toggle = () => {
        if (Date.now() < suppressCardClickUntil) return;
        tunnelOpenStage = tunnelOpenStage === stage ? "" : stage;
        renderTunnelTray();
      };
      tunnel.addEventListener("click", toggle);
      tunnel.addEventListener("keydown", (event) => {
        if (event.key === "Enter" || event.key === " ") { event.preventDefault(); toggle(); }
      });
      tunnelRow.append(tunnel);
    }
    tunnels.hidden = !Object.keys(tunnelNodes).length;
    if (tunnelOpenStage && !tunnelNodes[tunnelOpenStage]) tunnelOpenStage = "";
  }
  tunnels.append(tunnelTray, tunnelRow);
  function syncTunnelCounts(rows) {
    for (const stage of Object.keys(tunnelNodes)) {
      const entries = rows.filter((deal) => deal.stage === stage);
      tunnelNodes[stage].count.textContent = String(entries.length);
      tunnelNodes[stage].sum.textContent = entries.length ? " · " + totalAmount(entries) : "";
    }
  }
  function renderTunnelTray() {
    const show = !!tunnelOpenStage && !!tunnelNodes[tunnelOpenStage] && boardMode === "board" && !stagesEditable;
    tunnelTray.hidden = !show;
    if (!show) return;
    const stage = tunnelOpenStage;
    const entries = deals.filter((deal) => deal.stage === stage && matchesFilters(deal));
    tunnelTray.replaceChildren(element("h3", tunnelNodes[stage].label + " · " + entries.length));
    if (!entries.length) tunnelTray.append(element("p", "Нет сделок", "vacant"));
    for (const deal of entries) {
      const row = element("div", undefined, "tunnel-tray-row");
      const open = button("", () => openRecord(deal.primary_contact_id, deal.id), "arrow", "plain icon-btn");
      open.title = "Открыть карточку";
      open.setAttribute("aria-label", "Открыть сделку «" + deal.title + "»");
      row.append(element("span", deal.title + (deal.company ? " · " + deal.company : ""), "tunnel-tray-title"),
        element("span", deal.amount == null ? "" : amount(deal.amount), "tunnel-tray-amount"), open);
      tunnelTray.append(row);
    }
  }
  function neighborIndex(key, step) {
    const rows = pipeline.value;
    const index = rows.findIndex(row => row.key === key);
    if (index < 0) return -1;
    let next = index + step;
    while (next >= 0 && next < rows.length && isClosedStage(rows[next].key) !== isClosedStage(key)) next += step;
    return next >= 0 && next < rows.length ? next : -1;
  }
  function shiftStage(key, step) {
    const index = pipeline.value.findIndex(row => row.key === key);
    const next = neighborIndex(key, step);
    if (index < 0 || next < 0) return;
    const rows = [...pipeline.value];
    [rows[index], rows[next]] = [rows[next], rows[index]];
    stageFlipFrom = captureStageRects();
    tunnelFlipFrom = captureTunnelRects();
    syncStagesModel(rows);
    render();
    void saveStages(rows).catch(rollbackStages);
  }
  function captureTunnelRects() {
    const rects = new Map();
    for (const card of tunnelSettings.querySelectorAll(".tunnel-setting[data-stage]")) {
      const rect = card.getBoundingClientRect();
      rects.set(card.dataset.stage, { x: rect.left, y: rect.top });
    }
    return rects;
  }
  function applyTunnelFlip() {
    const from = tunnelFlipFrom;
    tunnelFlipFrom = null;
    if (!from || prefersReducedMotion) return;
    for (const card of tunnelSettings.querySelectorAll(".tunnel-setting[data-stage]")) {
      const previous = from.get(card.dataset.stage);
      if (!previous) continue;
      const rect = card.getBoundingClientRect();
      const dx = previous.x - rect.left, dy = previous.y - rect.top;
      if (!dx && !dy) continue;
      card.animate([{ transform: "translate(" + dx + "px," + dy + "px)" }, { transform: "none" }],
        { duration: 320, easing: "cubic-bezier(.32,1.18,.58,1)" });
    }
  }
  function renderTunnelSettings() {
    tunnelSettings.replaceChildren();
    if (!stagesEditable) return;
    const head = element("div", undefined, "tunnel-settings-head");
    head.append(element("h2", "Туннели"),
      element("small", "Закрывающие этапы: на доске они появляются только во время переноса карточки."));
    const strip = element("div", undefined, "tunnel-settings-row");
    for (const tunnel of pipeline.value.filter(item => isClosedStage(item.key))) {
      const label = tunnel.label;
      const card = element("article", undefined, "tunnel-setting " + tunnelTone(tunnel.key));
      card.dataset.stage = tunnel.key;
      const mouth = element("span", undefined, "tunnel-mouth");
      mouth.setAttribute("aria-hidden", "true");
      mouth.append(icon(tunnelIcon(tunnel.key)));
      const title = inlineField("Название туннеля", label, async name => {
        const previous = pipeline.value;
        const rows = previous.map(item => item.key === tunnel.key ? { ...item, label: name } : item);
        syncStagesModel(rows);
        try { await saveStages(rows); }
        catch (error) { syncStagesModel(previous); throw error; }
      });
      title.classList.add("tunnel-setting-title");
      const entries = deals.filter(deal => deal.stage === tunnel.key);
      const meta = element("small",
        entries.length ? "Сделок: " + entries.length + " · " + totalAmount(entries) : "Нет сделок",
        "tunnel-setting-meta");
      const tools = element("div", undefined, "stage-tools2");
      for (const [step, symbol, hint] of [[-1, "←", "Сдвинуть туннель влево"], [1, "→", "Сдвинуть туннель вправо"]]) {
        const control = button(symbol, () => shiftStage(tunnel.key, step), null, "plain icon-btn");
        control.disabled = neighborIndex(tunnel.key, step) < 0;
        control.title = hint + " · " + label;
        control.setAttribute("aria-label", hint + " · " + label);
        tools.append(control);
      }
      card.append(mouth, title, meta, tools);
      strip.append(card);
    }
    tunnelSettings.append(head, strip);
  }
  function recountBoard() {
    const shown = [];
    for (const column of board.children) {
      const cards = [...column.querySelectorAll(".deal-card[data-id]")];
      const rows = cards.map(node => deals.find(row => String(row.id) === node.dataset.id)).filter(Boolean);
      shown.push(...rows);
      const count = column.querySelector("h2 > span");
      if (count) count.textContent = String(rows.length);
      const subtotal = column.querySelector(".subtotal");
      if (subtotal) subtotal.textContent = totalAmount(rows);
      if (!rows.length && !column.querySelector(".vacant") && boardMode === "board") column.append(element("p", "Нет сделок", "vacant"));
    }
    status.textContent = "Сделок: " + shown.length + "   ·   Сумма: " + totalAmount(shown);
    syncTunnelCounts(deals.filter(matchesFilters));
    renderTunnelTray();
  }
  async function relocateCard(deal, destination, card) {
    if (card.dataset.saving) return;
    const applyMove = () => {
      const target = [...board.children].find(column => column.dataset.stage === deal.stage);
      if (!target) { card.remove(); recountBoard(); return; }
      const hiddenByFilter = (dealFilter === "open" && !isOpen(deal)) ||
        (dealFilter === "closed" && isOpen(deal)) ||
        (dealFilter === "urgent" && urgency(deal, today) > 1) ||
        (dealFilter === "missing" && urgency(deal, today) !== 2);
      if (hiddenByFilter) card.remove();
      else {
        target.querySelector(".vacant")?.remove();
        target.append(card);
        card.querySelector(".due")?.replaceWith(nextStep(deal, today));
      }
      recountBoard();
    };
    const syncFromServer = async () => {
      const updated = await api("deals");
      if (page !== current) return;
      for (const row of updated) {
        const existing = deals.find(value => String(value.id) === String(row.id));
        if (existing) Object.assign(existing, row);
      }
      applyMove();
    };
    if (destination === "lost") {
      await moveDeal(deal, destination, syncFromServer, card);
      return;
    }
    const previousStage = deal.stage;
    const previousParent = card.parentElement;
    const previousSibling = card.nextElementSibling;
    card.dataset.saving = "true";
    card.setAttribute("aria-busy", "true");
    card.draggable = false;
    deal.stage = destination;
    deal.index = searchIndex(deal, [stages[deal.stage], lossReasons[deal.loss_reason]]);
    applyMove();
    try {
      const result = await api(`deals/${deal.id}/stage`, { expected: previousStage, stage: destination });
      if (result?.version) deal.version = result.version;
      notify("Сделка перемещена · " + stages[destination]);
    } catch (error) {
      deal.stage = previousStage;
      deal.index = searchIndex(deal, [stages[deal.stage], lossReasons[deal.loss_reason]]);
      if (previousParent?.isConnected) {
        previousParent.querySelector(".vacant")?.remove();
        if (previousSibling?.isConnected && previousSibling.parentElement === previousParent) previousParent.insertBefore(card, previousSibling);
        else previousParent.append(card);
      }
      card.querySelector(".due")?.replaceWith(nextStep(deal, today));
      recountBoard();
      notify(error.message, true);
    } finally {
      delete card.dataset.saving;
      card.removeAttribute("aria-busy");
      card.draggable = false;
    }
  }
  const prefersReducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  // One gesture, two meanings: a press released without moving opens the
  // deal (the card surface expands into the detail screen, iOS-style);
  // press-and-pull past the slop starts the inertial drag instead. In
  // list mode there is no drag, so a tap simply opens.
  const cardInteractive = "input,select,textarea,a,summary,button,[contenteditable],.inline-field,.inline-edit-wrap,.card-actions,.comment-btn";
  const cardClickSlop = 7;
  let expandingDeal = false;
  async function openDealFromCard(deal, card) {
    if (expandingDeal) return;
    expandingDeal = true;
    const plainOpen = async () => { await openRecord(deal.primary_contact_id, deal.id); };
    const cleanup = (surface, content) => {
      surface?.remove();
      content?.remove();
      card?.classList.remove("card-expand-source");
      document.body.classList.remove("card-expanding");
    };
    try {
      const startRect = card?.isConnected ? card.getBoundingClientRect() : null;
      const targetRect = main.getBoundingClientRect();
      if (prefersReducedMotion || !startRect?.width || !startRect?.height || !targetRect?.width) {
        await run(plainOpen)().catch(() => {});
        return;
      }
      const cardStyle = getComputedStyle(card);
      const canvasColor = getComputedStyle(document.documentElement).backgroundColor || "#111315";
      const surface = element("div", undefined, "card-expand-surface");
      surface.setAttribute("aria-hidden", "true");
      surface.style.left = startRect.left + "px";
      surface.style.top = startRect.top + "px";
      surface.style.width = startRect.width + "px";
      surface.style.height = startRect.height + "px";
      const content = card.cloneNode(true);
      content.classList.add("card-expand-content");
      content.removeAttribute("data-id");
      content.removeAttribute("data-dragging");
      content.removeAttribute("aria-busy");
      content.inert = true;
      content.setAttribute("aria-hidden", "true");
      content.style.left = startRect.left + "px";
      content.style.top = startRect.top + "px";
      content.style.width = startRect.width + "px";
      content.style.height = startRect.height + "px";
      document.body.append(surface, content);
      card.classList.add("card-expand-source");
      document.body.classList.add("card-expanding");
      // Navigate underneath the expanding surface in parallel: by the
      // time the surface has grown to fill main, the detail is rendered
      // below it and the crossfade swaps one for the other seamlessly.
      let navigationError = null;
      const navigation = plainOpen().catch((error) => { navigationError = error; });
      const expand = surface.animate([
        { left: startRect.left + "px", top: startRect.top + "px", width: startRect.width + "px", height: startRect.height + "px",
          borderRadius: "12px", backgroundColor: cardStyle.backgroundColor, borderColor: cardStyle.borderColor,
          boxShadow: "0 10px 28px rgba(0,0,0,.35)", offset: 0 },
        { borderRadius: "4px", backgroundColor: canvasColor, borderColor: "transparent",
          boxShadow: "0 18px 46px rgba(0,0,0,.45)", offset: 0.62 },
        { left: targetRect.left + "px", top: targetRect.top + "px", width: targetRect.width + "px", height: targetRect.height + "px",
          borderRadius: "0px", offset: 1 },
      ], { duration: 460, easing: "cubic-bezier(.32,1.18,.58,1)", fill: "forwards" });
      // Opacity is animated on its own linear timeline: the surface must stay
      // opaque until the detail screen is rendered underneath, then dissolve.
      surface.animate([
        { opacity: 1, offset: 0 },
        { opacity: 1, offset: 0.66, easing: "ease-in-out" },
        { opacity: 0, offset: 1 },
      ], { duration: 460, easing: "linear", fill: "forwards" });
      // Content is glued to the expanding surface: it travels to main's
      // top-left corner and magnifies by the same ratio, so you fly *into*
      // the card (iOS zoom) instead of leaving it behind on a dark sheet.
      content.style.transformOrigin = "top left";
      const uniform = Math.min(targetRect.width / startRect.width, targetRect.height / startRect.height);
      content.animate([
        { left: startRect.left + "px", top: startRect.top + "px" },
        { left: targetRect.left + "px", top: targetRect.top + "px" },
      ], { duration: 460, easing: "cubic-bezier(.32,1.18,.58,1)", fill: "forwards" });
      content.animate([
        { transform: "scale(1)" },
        { transform: "scale(" + uniform.toFixed(3) + ")" },
      ], { duration: 460, easing: "cubic-bezier(.32,1.18,.58,1)", fill: "forwards" });
      content.animate([
        { opacity: 1, offset: 0 },
        { opacity: 1, offset: 0.55, easing: "ease-in-out" },
        { opacity: 0, offset: 1 },
      ], { duration: 320, easing: "linear", fill: "forwards" });
      await navigation;
      if (navigationError) {
        // Roll the surface back into the card instead of leaving a blank page.
        for (const anim of surface.getAnimations()) anim.cancel();
        notify(navigationError.message, true);
        const back = surface.animate([
          { left: targetRect.left + "px", top: targetRect.top + "px", width: targetRect.width + "px", height: targetRect.height + "px",
            borderRadius: "0px", backgroundColor: canvasColor, borderColor: "transparent", opacity: 1 },
          { left: startRect.left + "px", top: startRect.top + "px", width: startRect.width + "px", height: startRect.height + "px",
            borderRadius: "12px", backgroundColor: cardStyle.backgroundColor, borderColor: cardStyle.borderColor, opacity: 1 },
        ], { duration: 260, easing: "cubic-bezier(.34,1.08,.64,1)", fill: "forwards" });
        content.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 180, easing: "ease-out", fill: "forwards" });
        await back.finished.catch(() => {});
        cleanup(surface, content);
        return;
      }
      // Detail settles under the still-growing surface, so by the time the
      // surface dissolves the content is already in place.
      for (const child of [...main.children]) child.animate([
        { opacity: 0, transform: "translateY(10px) scale(.995)" },
        { opacity: 1, transform: "none" },
      ], { duration: 300, easing: "cubic-bezier(.34,1.08,.64,1)", fill: "backwards" });
      await expand.finished.catch(() => {});
      cleanup(surface, content);
    } finally {
      expandingDeal = false;
    }
  }
  // Pointer drag with inertia: the clone trails the cursor, tilts with
  // velocity and keeps flying toward its target after pointer-up.
  function startCardDrag(event, deal, card) {
    if (card.dataset.saving || expandingDeal) return;
    if (event.pointerType === "mouse" && event.button !== 0) return;
    if (event.target.closest(cardInteractive)) return;
    const startX = event.clientX, startY = event.clientY;
    let active = false, cancelled = false, finished = false;
    let clone = null, frame = 0, grabDX = 0, grabDY = 0;
    let posX = 0, posY = 0, velX = 0, velY = 0, pointerX = startX, pointerY = startY;
    let targetZone = null, activeZone = null, boardRect = null, lastHitX = -1e9, lastHitY = -1e9;
    const onKey = (keyEvent) => { if (keyEvent.key === "Escape") cancelled = true; };
    const applyTransform = () => {
      // iOS-like touch drag: a light tilt with speed, never a wild swing.
      const tilt = Math.max(-3, Math.min(3, velX * 0.016));
      // Only the transform string is written: no layout reads in the loop.
      clone.style.transform = "translate3d(" + Math.round(posX) + "px," + Math.round(posY) + "px,0) rotate(" + tilt.toFixed(2) + "deg) scale(1.02)";
    };
    const setDropZone = (zone) => {
      if (zone === activeZone) return;
      activeZone?.removeAttribute("data-drop-target");
      activeZone = zone;
      activeZone?.setAttribute("data-drop-target", "");
    };
    const tick = () => {
      if (finished) return;
      if (pointerX < boardRect.left + 56 && board.scrollLeft > 0) board.scrollLeft -= 14;
      else if (pointerX > boardRect.right - 56) board.scrollLeft += 14;
      const step = prefersReducedMotion ? 1 : 0.5;
      const nextX = pointerX - grabDX, nextY = pointerY - grabDY;
      const prevX = posX, prevY = posY;
      posX += (nextX - posX) * step;
      posY += (nextY - posY) * step;
      velX = velX * 0.55 + (posX - prevX) * 0.45;
      velY = velY * 0.55 + (posY - prevY) * 0.45;
      applyTransform();
      // Hit testing forces layout, so it runs only after a real move
      // (>9px) — at most a few times per second, not 60 times.
      if (Math.abs(pointerX - lastHitX) + Math.abs(pointerY - lastHitY) > 9) {
        lastHitX = pointerX;
        lastHitY = pointerY;
        const under = document.elementFromPoint(pointerX, pointerY);
        const zone = under?.closest?.("[data-stage]") || null;
        const valid = zone && zone.dataset.stage !== deal.stage && (board.contains(zone) || tunnels.contains(zone));
        targetZone = valid ? zone : null;
        setDropZone(targetZone);
      }
      frame = requestAnimationFrame(tick);
    };
    const activate = () => {
      active = true;
      dragged = deal;
      draggedCard = card;
      const rect = card.getBoundingClientRect();
      grabDX = startX - rect.left;
      grabDY = startY - rect.top;
      posX = rect.left;
      posY = rect.top;
      boardRect = board.getBoundingClientRect();
      clone = card.cloneNode(true);
      clone.removeAttribute("data-id");
      clone.classList.add("drag-clone");
      clone.style.width = rect.width + "px";
      document.body.append(clone);
      applyTransform();
      card.setAttribute("data-dragging", "");
      board.classList.add("dragging");
      tunnels.classList.add("drag-active");
      document.body.classList.add("card-dragging");
      window.addEventListener("keydown", onKey);
      frame = requestAnimationFrame(tick);
    };
    const cleanup = () => {
      finished = true;
      cancelAnimationFrame(frame);
      window.removeEventListener("keydown", onKey);
      document.body.classList.remove("card-dragging");
      board.classList.remove("dragging");
      tunnels.classList.remove("drag-active");
      setDropZone(null);
      card.removeAttribute("data-dragging");
      clone?.remove();
      dragged = null;
      draggedCard = null;
    };
    const onMove = (moveEvent) => {
      pointerX = moveEvent.clientX;
      pointerY = moveEvent.clientY;
      if (!active && boardMode === "board" && Math.abs(pointerX - startX) + Math.abs(pointerY - startY) > cardClickSlop) {
        activate();
        event.preventDefault();
      }
      if (active) moveEvent.preventDefault();
    };
    const onUp = (upEvent) => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
      if (!active) {
        // Plain tap/click (released within the slop, still on the card,
        // not on a field or button): dive into the deal. A cancel or a
        // release that wandered off the card never opens anything.
        const moved = Math.abs(upEvent.clientX - startX) + Math.abs(upEvent.clientY - startY);
        const target = upEvent.target instanceof Element ? upEvent.target : null;
        if (upEvent.type === "pointerup" && !cancelled && moved <= cardClickSlop &&
          target && card.contains(target) && !target.closest(cardInteractive)) {
          void openDealFromCard(deal, card);
        }
        return;
      }
      suppressCardClickUntil = Date.now() + 300;
      const swallowClick = (clickEvent) => {
        window.removeEventListener("click", swallowClick, true);
        if (Date.now() < suppressCardClickUntil) { clickEvent.preventDefault(); clickEvent.stopPropagation(); }
      };
      window.addEventListener("click", swallowClick, true);
      const under = document.elementFromPoint(upEvent.clientX, upEvent.clientY);
      const zone = cancelled ? null : (targetZone || under?.closest?.("[data-stage]"));
      const stage = zone && zone.dataset.stage !== deal.stage && (board.contains(zone) || tunnels.contains(zone)) ? zone.dataset.stage : null;
      const origin = card.getBoundingClientRect();
      let destX = origin.left, destY = origin.top;
      if (zone && stage) {
        const zoneRect = zone.getBoundingClientRect();
        destX = zoneRect.left + Math.max(8, (zoneRect.width - clone.offsetWidth) / 2);
        destY = zone.classList.contains("tunnel")
          ? zoneRect.top + Math.max(8, (zoneRect.height - clone.offsetHeight) / 2)
          : zoneRect.top + 96;
      }
      cancelAnimationFrame(frame);
      board.classList.remove("dragging");
      // Keep the tunnels on screen until the card finishes its flight, then
      // cleanup() retracts them — they exist only while a card is in motion.
      setDropZone(null);
      clone.style.transition = prefersReducedMotion
        ? "transform .18s ease"
        : "transform .34s cubic-bezier(.32,1.18,.58,1)";
      clone.style.transform = "translate3d(" + Math.round(destX) + "px," + Math.round(destY) + "px,0) rotate(0deg) scale(1)";
      window.setTimeout(() => {
        const destination = stage;
        cleanup();
        if (destination && card.isConnected && page === current) {
          void run(() => relocateCard(deal, destination, card))();
        }
      }, prefersReducedMotion ? 180 : 360);
    };
    window.addEventListener("pointermove", onMove, { passive: false });
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
  }
  // Stage reorder FLIP (GSAP Flip-style): capture column positions before a
  // re-render, then animate them springily to their new slots instead of
  // teleporting — used by the stage arrows and the edit-mode toggle.
  let stageFlipFrom = null;
  function captureStageRects() {
    const rects = new Map();
    for (const section of board.querySelectorAll("section[data-stage]")) {
      const rect = section.getBoundingClientRect();
      rects.set(section.dataset.stage, { x: rect.left, y: rect.top });
    }
    return rects;
  }
  function applyStageFlip() {
    const from = stageFlipFrom;
    stageFlipFrom = null;
    if (!from || prefersReducedMotion) return;
    for (const section of board.querySelectorAll("section[data-stage]")) {
      const previous = from.get(section.dataset.stage);
      if (!previous) continue;
      const rect = section.getBoundingClientRect();
      const dx = previous.x - rect.left, dy = previous.y - rect.top;
      if (!dx && !dy) continue;
      section.animate(
        [{ transform: "translate(" + dx + "px," + dy + "px)" }, { transform: "none" }],
        { duration: 340, easing: "cubic-bezier(.32,1.18,.58,1)" });
    }
  }
  // iOS edit-mode sway: a slow, continuous rock around the centre — never a
  // nervous random jitter. Each element owns its own amplitude, period and
  // phase, so stage titles never move in lockstep; easing is easeInOutSine
  // in both directions, so the motion turns around without ever stopping.
  const jiggleSessions = [];
  const jiggleRandom = (min, max) => min + Math.random() * (max - min);
  const swayEase = "cubic-bezier(0.37,0,0.63,1)";
  function stopStageJiggle(settle = true) {
    for (const session of jiggleSessions) {
      const node = session.el;
      const current = node.isConnected ? getComputedStyle(node).transform : "none";
      session.anim?.cancel();
      if (settle && node.isConnected && current !== "none") {
        const back = node.animate(
          [{ transform: current }, { transform: "none" }],
          { duration: 180, easing: "cubic-bezier(0.22,1,0.36,1)" });
        back.onfinish = () => back.cancel();
      }
    }
    jiggleSessions.length = 0;
  }
  function startStageJiggle() {
    stopStageJiggle(false);
    if (!stagesEditable || prefersReducedMotion) return;
    const nodes = [...new Set(board.querySelectorAll(
      ".stages-editable .stage-head h2 .inline-field, .stages-editable .stage-tools2"))];
    for (const node of nodes) {
      const tools = node.classList.contains("stage-tools2");
      // Peak angle under 0.25° with a ~1.2–1.6s full cycle: the rhythm of iOS
      // edit mode, not a shake. Long stage titles stay calm and readable.
      const angle = tools ? jiggleRandom(0.12, 0.18) : jiggleRandom(0.16, 0.24);
      const half = tools ? jiggleRandom(640, 820) : jiggleRandom(580, 760);
      node.style.transformOrigin = jiggleRandom(49, 51).toFixed(1) + "% " + jiggleRandom(49, 51).toFixed(1) + "%";
      const anim = node.animate(
        [{ transform: "rotate(" + (-angle).toFixed(2) + "deg)" }, { transform: "rotate(" + angle.toFixed(2) + "deg)" }],
        { duration: half, iterations: Infinity, direction: "alternate", easing: swayEase, fill: "both" });
      // Start each element at its own point of the swing; no shared start.
      anim.currentTime = jiggleRandom(0, half * 2);
      jiggleSessions.push({ el: node, anim });
    }
  }
  function render() {
    stopStageJiggle(false);
    const scroll = board.scrollLeft;
    board.className = boardMode;
    board.classList.toggle("stages-editable", stagesEditable);
    board.replaceChildren();
    switcher.replaceChildren();
    for (const [mode, title] of [["board", "Канбан"], ["list", "Список"]]) {
      const item = button(title, () => { boardMode = mode; render(); }, mode);
      item.setAttribute("aria-pressed", String(mode === boardMode));
      switcher.append(item);
    }
    const visible = deals.filter(matchesFilters).sort((a,b) => urgency(a,today) - urgency(b,today) || (a.next_call || "").localeCompare(b.next_call || ""));
    status.textContent = "Сделок: " + visible.length + "   ·   Сумма: " + totalAmount(visible);
    // Tunnels are not board columns: in edit mode they live in their own
    // settings strip, and normally they appear only as drop targets while a
    // card is being dragged. The "Завершённые" filter shows them as plain
    // columns so closed deals stay reachable without dragging.
    for (const [stage, label] of Object.entries(stages)) {
      if (isClosedStage(stage) && (stagesEditable || (boardMode === "board" && dealFilter !== "closed"))) continue;
      const entries = visible.filter((deal) => deal.stage === stage);
      if (boardMode === "list" && !entries.length) continue;
      const column = element("section");
      column.dataset.stage = stage;
      if (stagesEditable) column.classList.add("stage-editable");
      const heading = element("h2");
      if (canEditStages && stagesEditable) {
        heading.append(inlineField("Название этапа", label, async name => {
          const previous = pipeline.value;
          const rows = pipeline.value.map(row => row.key === stage ? {...row, label: name} : row);
          syncStagesModel(rows);
          try { await saveStages(rows); }
          catch (error) { syncStagesModel(previous); throw error; }
        }));
      } else heading.append(label);
      heading.append(element("span", String(entries.length)));
      const head = element("div", undefined, "stage-head");
      head.append(heading);
      const create = button("", () => newBoardDeal(stage), "plus", "plain icon-btn");
      create.title = "Создать сделку в этапе «" + label + "»";
      create.setAttribute("aria-label", "Создать сделку в этапе " + label);
      const headActions = element("div", undefined, "stage-actions");
      headActions.append(create);
      head.append(headActions);
      const subrow = element("div", undefined, "stage-subrow");
      subrow.append(element("small", totalAmount(entries), "subtotal"));
      if (canEditStages && stagesEditable) {
        const actions = element("div", undefined, "stage-tools2");
        for (const [step, symbol, hint] of [[-1, "←", "Сдвинуть этап влево"], [1, "→", "Сдвинуть этап вправо"]]) {
          const control = button(symbol, () => shiftStage(stage, step), null, "plain icon-btn");
          control.disabled = neighborIndex(stage, step) < 0;
          control.title = hint + " · " + label;
          control.setAttribute("aria-label", hint + " · " + label);
          actions.append(control);
        }
        subrow.append(actions);
      }
      column.append(head, subrow);

      for (const deal of entries) {
        const card = element("article", undefined, "deal-card");
        card.dataset.id = String(deal.id);
        card.draggable = false;
        card.title = "Нажмите, чтобы открыть сделку · перетащите, чтобы изменить этап";
        card.onpointerdown = (event) => startCardDrag(event, deal, card);
        const saveDealField = async (key, value) => {
          const previous = {title: deal.title, equipment: deal.equipment, amount: deal.amount};
          const payload = {title: previous.title, equipment: previous.equipment || "", amount: previous.amount || "", version: deal.version, [key]: value};
          deal[key] = key === "amount" ? (value === "" ? null : value) : value;
          deal.index = searchIndex(deal, [stages[deal.stage], lossReasons[deal.loss_reason]]);
          try {
            const result = await api("deals/" + deal.id, payload);
            if (result?.version) deal.version = result.version;
            recountBoard();
          } catch (error) { Object.assign(deal, previous); throw error; }
        };
        const top = element("div", undefined, "card-top");
        const titleField = inlineField("Название", deal.title, value => saveDealField("title", value), "text", deal.title);
        titleField.classList.add("card-title");
        const cardActions = element("div", undefined, "card-actions");
        const moveStage = button("", () => moveDeal(deal, undefined, async () => { if (page === current) await showDeals(); }, card), "move", "plain icon-btn");
        moveStage.title = "Изменить этап";
        moveStage.setAttribute("aria-label", "Изменить этап сделки «" + deal.title + "»");
        const open = button("", () => openDealFromCard(deal, card), "arrow", "plain icon-btn");
        open.title = "Открыть карточку";
        open.setAttribute("aria-label", "Открыть карточку сделки «" + deal.title + "»");
        cardActions.append(moveStage, open);
        top.append(titleField, cardActions);
        const canRename = owner => user.role !== "manager" || owner === user.id;
        const partyText = (value) => { const node = element("span", value || "—", "party-text"); if (value) node.title = value; return node; };
        const company = canRename(deal.company_owner_id) ? inlineField("Название компании", deal.company, async name => {
          const previous = deal.company;
          deal.company = name;
          deal.index = searchIndex(deal, [stages[deal.stage], lossReasons[deal.loss_reason]]);
          try {
            const result = await api("companies/" + deal.company_id, { name, inn:deal.inn, phones:deal.company_phones || [],
              details:{region:deal.region || "", ...deal.details}, version:deal.company_version });
            if (result?.version) deal.company_version = result.version;
          } catch (error) { deal.company = previous; throw error; }
        }) : partyText(deal.company);
        const person = canRename(deal.contact_owner_id) ? inlineField("ФИО контакта", deal.contact_name, async name => {
          const previous = deal.contact_name;
          deal.contact_name = name;
          deal.index = searchIndex(deal, [stages[deal.stage], lossReasons[deal.loss_reason]]);
          try {
            const result = await api("contacts/" + deal.primary_contact_id, {name, position:deal.position || "", email:deal.email || "",
              doNotCall:deal.do_not_call, version:deal.contact_version});
            if (result?.version) deal.contact_version = result.version;
          } catch (error) { deal.contact_name = previous; throw error; }
        }) : partyText(deal.contact_name);
        const party = element("div", undefined, "card-party");
        const separator = element("span", "·", "card-sep");
        separator.setAttribute("aria-hidden", "true");
        party.append(company, separator, person);
        const meta = element("div", undefined, "card-meta");
        const amountField = inlineField("Сумма", deal.amount, value => saveDealField("amount", value), "number",
          deal.amount == null ? "Без суммы" : amount(deal.amount), value => value === "" ? "Без суммы" : amount(value));
        amountField.classList.add("amount-field");
        const equipmentField = inlineField("Оборудование", deal.equipment, value => saveDealField("equipment", value), "model",
          deal.equipment || "Оборудование");
        const ownerShort = deal.owner ? deal.owner.split("@")[0] : "";
        const ownerNode = user.role === "manager" ? partyText(ownerShort || "Не назначен") :
          inlineField("Ответственный", deal.owner_id, async value => {
            const previousID = deal.owner_id;
            const previousOwner = deal.owner;
            deal.owner_id = value ? Number(value) : null;
            deal.owner = value ? (assigneeEmails.get(String(value)) || previousOwner || "") : "";
            deal.index = searchIndex(deal, [stages[deal.stage], lossReasons[deal.loss_reason]]);
            try {
              const result = await api("assign/deals/" + deal.id, {ownerID:Number(value), version:deal.version});
              if (result?.version) deal.version = result.version;
              if (ownerFilter && deal.owner !== ownerFilter) render(); else recountBoard();
            } catch (error) { deal.owner_id = previousID; deal.owner = previousOwner; throw error; }
          }, "owner", ownerShort || "Не назначен");
        meta.append(amountField, equipmentField, ownerNode);
        card.onfocusin = () => { card.draggable = false; };
        card.onfocusout = event => { if (!card.contains(event.relatedTarget)) card.draggable = false; };
        const excerpt = element("p", deal.last_comment || "", "excerpt");
        const comments = button("", () => quickComment(deal, comments, excerpt), "note", "plain icon-btn comment-btn");
        if (deal.comments) comments.append(element("span", String(deal.comments), "card-badge"));
        comments.title = deal.comments ? "Комментарий · " + deal.comments : "Добавить комментарий";
        comments.setAttribute("aria-label", (deal.comments ? "Комментарий к сделке «" + deal.title + "»: " + deal.comments + ". Добавить ещё" : "Добавить комментарий к сделке «" + deal.title + "»"));
        const foot = element("div", undefined, "card-foot");
        foot.append(nextStep(deal, today), comments);
        card.append(top, party, meta, excerpt, foot);
        column.append(card);
      }
      if (!entries.length) column.append(element("p", "Нет сделок", "vacant"));
      board.append(column);
    }
    renderTunnelOverlay();
    const showTunnels = boardMode === "board" && !stagesEditable && Object.keys(tunnelNodes).length > 0;
    // Tunnels are an overlay that exists only while a card is being dragged
    // (app.js adds .drag-active on drag start). They never take layout space.
    if (tunnelOpenStage && !showTunnels) tunnelOpenStage = "";
    syncTunnelCounts(visible);
    renderTunnelTray();
    if (!board.children.length) board.append(element("p", "Сделки не найдены"));
    board.scrollLeft = scroll;
    tunnelSettings.hidden = !stagesEditable;
    renderTunnelSettings();
    applyStageFlip();
    applyTunnelFlip();
    if (stagesEditable) startStageJiggle();
  }
  search.oninput = () => { dealQuery = search.value; render(); };
  filter.onchange = () => { dealFilter = filter.value; render(); };
  responsible.onchange = () => { ownerFilter = responsible.value; render(); };
  toolbar.append(search, filter, responsible, ...(stageTools ? [stageTools] : []), switcher);
  main.append(toolbar, status, tunnelSettings, board, tunnels);
  activeBoard = { deals, render };
  render();
  board.scrollLeft = priorScroll;
  board.onscroll = () => { dealScroll = board.scrollLeft; };
}

function phoneURI(value) {
  const [base, extension] = value.split(/(?:доб\.?|вн\.?|ext\.?|#)\s*:?\s*/i);
  const number = base.replace(/[^\d+]/g, "");
  return "tel:" + number + (extension ? ";ext=" + extension.replace(/\D/g, "") : "");
}

function modelOptions(input) {
  const list = element("datalist");
  list.id = "models-" + (++modelListID);
  for (const model of models) list.append(new Option(model, model));
  input.placeholder = "Код модели или тип оборудования";
  input.setAttribute("list", list.id);
  return list;
}
let modelListID = 0;

const assigneeEmails = new Map();
async function ownerOptions(input, selectedID) {
  input.disabled = true;
  const options = await api("assignees");
  for (const {id,email} of options) assigneeEmails.set(String(id), email);
  if (!selectedID) input.append(new Option("Не назначен", "", true, true));
  for (const {id,email} of options) input.append(new Option(email, id, false, id === selectedID));
  input.disabled = false;
}

let inlineFieldID = 0;
function inlineField(label, value, save, type = "text", display = value, format) {
  const container = element("div", undefined, "inline-field");
  let current = value ?? "";
  let saving = false;
  const displayFor = (raw, input) => {
    if (format) return format(raw);
    if (type === "owner") {
      if (!raw) return "Не назначен";
      return input?.selectedOptions?.[0]?.textContent || assigneeEmails.get(String(raw)) || String(raw);
    }
    if (type === "number") return raw === "" ? "" : amount(raw);
    return String(raw ?? "");
  };
  const paintTrigger = (text) => {
    trigger.textContent = text || "Заполнить";
    trigger.classList.toggle("missing", !text);
    trigger.title = text;
    trigger.setAttribute("aria-label", "Изменить · " + label + (text ? ": " + text : ""));
  };
  const trigger = button(display || "Заполнить", () => { if (!saving) openEditor(current, ""); }, null, "plain field-value" + (display ? "" : " missing"));
  trigger.setAttribute("aria-label", "Изменить · " + label + (display ? ": " + display : ""));
  if (display) trigger.title = String(display);
  function openEditor(initial, errorText) {
    const wrap = element("div", undefined, "inline-edit-wrap");
    const form = element("form", undefined, "inline-edit-form" + (type === "multiline" ? " multiline" : ""));
    const input = element(type === "owner" ? "select" : type === "multiline" ? "textarea" : "input");
    const status = element("p", errorText || undefined, "inline-status");
    status.id = "inline-field-error-" + (++inlineFieldID);
    status.setAttribute("role", "alert");
    input.className = "inline-edit-input";
    input.setAttribute("aria-label", label);
    input.setAttribute("aria-describedby", status.id);
    // Edit in exactly the size of the value being replaced: copy the
    // trigger's computed typography and padding onto the input.
    const style = getComputedStyle(trigger);
    for (const prop of ["font-size", "font-weight", "font-family", "line-height", "letter-spacing"]) {
      input.style.setProperty(prop, style.getPropertyValue(prop));
    }
    input.style.padding = style.padding;
    input.style.margin = style.margin;
    // Reserve room for the overlay check/cancel buttons inside the input.
    input.style.paddingRight = window.matchMedia("(pointer:coarse)").matches ? "96px" : "78px";
    // Rubber layout: freeze the container at its current rendered width
    // while editing so the overlay buttons never push neighbours around.
    const frozenWidth = container.getBoundingClientRect().width;
    if (frozenWidth > 0) container.style.width = frozenWidth + "px";
    if (type !== "multiline") input.style.minHeight = trigger.getBoundingClientRect().height + "px";
    else input.rows = 3;
    if (type !== "owner") {
      if (type === "model") form.append(modelOptions(input));
      else if (type !== "multiline") input.type = type;
      if (type === "number") { input.min = 0; input.step = "0.01"; input.inputMode = "decimal"; }
      input.value = initial ?? "";
      input.size = Math.max(4, Math.min(30, String(initial ?? "").length + 2));
    }
    const submit = button("", null, "check", "inline-edit-btn submit");
    submit.onclick = null;
    submit.type = "submit";
    submit.title = "Сохранить · " + label;
    submit.setAttribute("aria-label", "Сохранить · " + label);
    const close = () => { container.style.width = ""; container.replaceChildren(trigger); trigger.focus(); };
    const cancel = button("", close, "close", "plain inline-edit-btn");
    cancel.title = "Отмена · " + label;
    cancel.setAttribute("aria-label", "Отмена · " + label);
    form.append(input, submit, cancel);
    wrap.append(form, status);
    container.replaceChildren(wrap);
    if (type === "owner") {
      ownerOptions(input, current).catch(error => { status.textContent = error.message; });
    }
    form.onkeydown = (event) => {
      if (event.key === "Escape") { event.preventDefault(); close(); }
      if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) form.requestSubmit();
    };
    form.onsubmit = async (event) => {
      event.preventDefault();
      if (saving) return;
      const raw = type === "owner" ? input.value : input.value.trim();
      if (raw === String(current ?? "")) return close();
      // Optimistic: show the new value immediately, save in the background.
      const previousText = trigger.textContent;
      const previousMissing = trigger.classList.contains("missing");
      paintTrigger(displayFor(raw, input));
      container.classList.add("is-saving");
      container.setAttribute("aria-busy", "true");
      container.style.width = "";
      container.replaceChildren(trigger);
      saving = true;
      try {
        await save(raw);
        current = raw;
        saving = false;
        container.classList.remove("is-saving");
        container.removeAttribute("aria-busy");
        if (trigger.isConnected) trigger.focus();
      } catch (error) {
        saving = false;
        container.classList.remove("is-saving");
        container.removeAttribute("aria-busy");
        trigger.textContent = previousText;
        trigger.classList.toggle("missing", previousMissing);
        trigger.title = previousText === "Заполнить" ? "" : previousText;
        trigger.setAttribute("aria-label", "Изменить · " + label + (previousMissing ? "" : ": " + previousText));
        if (trigger.isConnected) openEditor(raw, error.message);
      }
    };
    input.focus();
    input.select?.();
  }
  container.append(trigger);
  return container;
}

function responsible(kind, id, ownerID, name, version, refresh) {
  if (user.role === "manager") return name || "Не назначен";
  return inlineField("Ответственный", ownerID, async value => {
    await api("assign/" + kind + "/" + id, {ownerID:Number(value), version});
    void Promise.resolve(refresh()).catch(error => notify(error.message, true));
  }, "owner", name || "Не назначен");
}

function splitPhones(text) {
  return text.split(/[,;\n]+/).map(s => s.trim()).filter(Boolean);
}

let fileDropGuardInstalled = false;
function companyPanel(row, reload, hooks = {}) {
  const editable = user.role !== "manager" || row.company_owner_id === user.id;
  const fields = {region: row.region || "", ...row.details};
  const phones = row.company_phones || [];
  const save = async (changes, skipReload = false) => {
    const result = await api("companies/" + row.company_id, {name:row.company, inn:row.inn, phones, details:fields,
      version:row.company_version, ...changes});
    if (changes.name !== undefined) row.company = changes.name;
    if (changes.inn !== undefined) row.inn = changes.inn;
    if (changes.phones) row.company_phones = changes.phones;
    if (changes.details) Object.assign(fields, changes.details);
    if (result?.version) row.company_version = result.version;
    if (!skipReload) void reload().catch(error => notify(error.message, true));
  };
  const cell = (label, key, value, type) => editable ?
    inlineField(label, value, v => save({[key]:key === "phones" ? splitPhones(v) : v}), type) : value;
  const links = element("div", undefined, "record-links");
  for (const phone of phones) {
    const link = element("a", editable ? ("Позвонить" + (phones.length > 1 ? " · " + (links.children.length+1) : "")) : phoneText(phone));
    link.href = phoneURI(phone);
    links.append(link);
  }
  if (editable) links.prepend(cell("Телефоны компании","phones",phones.join("\n"),"multiline"));
  const rows = [
    ["Название", cell("Название компании","name",row.company)], ["ИНН", cell("ИНН","inn",row.inn)],
    ["Ответственный", responsible("companies",row.company_id,row.company_owner_id,row.company_owner,row.company_version,reload)],
    ["Телефоны", links],
  ];
  const labels = {...companyFields, comment:"Комментарии", originalINN:"ИНН из файла"};
  const more = [];
  for (const key of new Set([...Object.keys(labels), ...Object.keys(fields)])) {
    const label = labels[key] || key.replace(/^extra:\d+:/, "");
    if (key === "originalINN" && !fields[key]) continue;
    const value = editable ? inlineField(label, fields[key], v => save({details:{...fields,[key]:v}}),
      key === "comment" ? "multiline" : "text") : fields[key];
    (fields[key] || ["comment","city","companyEmail","kpp"].includes(key) ? rows : more).push([label,value]);
  }
  const panel = recordPanel("Компания",rows);
  if (editable && more.length) {
    const disclosure = element("details", undefined, "company-info");
    disclosure.append(element("summary", "Другие реквизиты"),recordPanel("Реквизиты",more).querySelector("dl"));
    panel.append(disclosure);
  }
  if (editable && row.inn) {
    const result = element("div");
    const fetchDetails = button("Сверить по ИНН в DaData", async () => {
      fetchDetails.disabled = true;
      try {
        const response = await api("party",{inn:row.inn});
        result.replaceChildren();
        const missing = {};
        for (const [k,v] of Object.entries(response)) {
          if (!v) continue;
          result.append(element("p",(labels[k] || "Компания") + " · " + v));
          if (k !== "company" && !fields[k]) missing[k] = v;
        }
        if (!result.children.length) result.append(element("p","Организация не найдена"));
        if (Object.keys(missing).length) result.append(button("Заполнить пустые поля", () => save({details:{...fields,...missing}})));
        else if (result.children.length > 1) result.append(element("small","Свободных полей для заполнения нет"));
      } catch (error) {
        fetchDetails.disabled = false;
        throw error;
      }
    });
    panel.append(fetchDetails,result);
  }
  if (editable) {
    if (!fileDropGuardInstalled) {
      fileDropGuardInstalled = true;
      for (const type of ["dragover", "drop"]) {
        window.addEventListener(type, (event) => {
          if (event.dataTransfer?.types?.includes("Files")) event.preventDefault();
        });
      }
    }
    const dropzone = element("div", undefined, "company-dropzone");
    dropzone.tabIndex = 0;
    dropzone.setAttribute("aria-label", "Файл с реквизитами компании. Перетащите сюда документ или выберите файл кнопкой ниже");
    const dzIcon = element("span", undefined, "dropzone-icon");
    dzIcon.setAttribute("aria-hidden", "true");
    dzIcon.append(icon("upload"));
    const fileInput = element("input");
    fileInput.type = "file";
    fileInput.className = "dropzone-file";
    fileInput.accept = ".pdf,.doc,.docx,.xls,.xlsx,.ods,.odt,.rtf,.txt,.csv,.json,.xml,.html,.png,.jpg,.jpeg";
    fileInput.setAttribute("aria-label", "Выбрать файл с реквизитами");
    dropzone.addEventListener("keydown", (event) => {
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        fileInput.click();
      }
    });
    const pick = element("label", "Выбрать файл", "dropzone-pick");
    pick.append(fileInput);
    const status = element("p", undefined, "dropzone-status");
    status.setAttribute("aria-live", "polite");
    const preview = element("div", undefined, "requisites-preview");
    preview.hidden = true;
    dropzone.append(dzIcon, element("strong", "Перетащите сюда файл с реквизитами"),
      element("small", "PDF, Word, Excel, изображение или текст · ИНН, КПП, ОГРН, банк и счёт, адрес, телефоны, email и контактные лица подтянутся в карточку"),
      pick, status, preview);
    let applyItems = [];
    const showPreview = (data) => {
      applyItems = [];
      preview.replaceChildren(element("h3", "Найдено в файле — проверьте и заполните"));
      for (const note of data.notes || []) preview.append(element("p", note, "requisites-note"));
      const addItem = (label, value, apply, existing, person) => {
        const check = element("input");
        check.type = "checkbox";
        check.checked = !existing;
        const text = element("span");
        text.append(element("strong", label + " · "), document.createTextNode(value));
        if (existing) text.append(element("small", "уже заполнено: " + existing));
        const item = element("label", undefined, "requisites-item");
        item.append(check, text);
        preview.append(item);
        applyItems.push({ check, apply, person });
      };
      const changed = (current, next) => current && current !== next ? String(current) : "";
      if (data.name) addItem("Название", data.name, (changes) => { changes.name = data.name; }, changed(row.company, data.name));
      if (data.inn) addItem("ИНН", data.inn, (changes) => { changes.inn = data.inn; }, changed(row.inn, data.inn));
      if (data.phones?.length) {
        const merged = [...new Set([...phones, ...data.phones])];
        addItem("Телефоны компании", data.phones.join(", "), (changes) => { changes.phones = merged; },
          phones.length ? phones.join(", ") : "");
      }
      for (const [key, value] of Object.entries(data.details || {})) {
        addItem(labels[key] || key, value, (changes) => { changes.details[key] = value; }, changed(fields[key], value));
      }
      for (const person of data.persons || []) {
        const value = [person.position, person.email, ...(person.phones || [])].filter(Boolean).join(" · ");
        const exists = hooks.personExists?.(person.name);
        addItem("Контакт", person.name + (value ? " · " + value : ""), null, exists ? "такое лицо уже есть" : "", person);
      }
      const applyButton = button("Заполнить карточку", null, "check");
      const cancelButton = button("Отмена", () => { preview.hidden = true; applyItems = []; }, null, "plain");
      applyButton.onclick = async () => {
        const selected = applyItems.filter((item) => item.check.checked && !item.check.disabled);
        if (!selected.length) { status.textContent = "Отметьте хотя бы одно заполнение"; return; }
        const changes = { details: { ...fields } };
        const personsToAdd = [];
        for (const item of selected) {
          if (item.person) personsToAdd.push({ item, person: item.person });
          else item.apply(changes);
        }
        const snapshot = { name: row.company, inn: row.inn, phones: [...(row.company_phones || [])], fields: { ...fields } };
        if (changes.name !== undefined) row.company = changes.name;
        if (changes.inn !== undefined) row.inn = changes.inn;
        if (changes.phones) row.company_phones = changes.phones;
        Object.assign(fields, changes.details);
        const optimistic = personsToAdd.map(({ person }) => hooks.addPersonOptimistic?.(person) || null);
        const committed = new Set();
        applyButton.disabled = true;
        status.textContent = "Заполняем карточку…";
        try {
          for (let i = 0; i < personsToAdd.length; i++) {
            const { person, item } = personsToAdd[i];
            const { id } = await api("contacts", {
              name: person.name, position: person.position || "", email: person.email || "",
              phones: person.phones || [], phone: person.phones?.[0] || "",
              companyID: row.company_id,
              ownerID: user.role === "manager" ? user.id : (row.company_owner_id || user.id),
            });
            optimistic[i]?.commit?.(id);
            committed.add(i);
            item.check.disabled = true;
            item.check.checked = false;
          }
          await save(changes, true);
          notify("Карточка заполнена из файла");
          preview.hidden = true;
          applyItems = [];
          status.textContent = "";
          await reload();
        } catch (error) {
          row.company = snapshot.name;
          row.inn = snapshot.inn;
          row.company_phones = snapshot.phones;
          for (const key of Object.keys(fields)) if (!(key in snapshot.fields)) delete fields[key];
          Object.assign(fields, snapshot.fields);
          optimistic.forEach((handle, i) => { if (!committed.has(i)) handle?.rollback?.(); });
          status.textContent = error.message + (committed.size ? " · Уже созданные контакты остались, снимите их отметки перед повтором" : "");
          applyButton.disabled = false;
          notify(error.message, true);
        }
      };
      preview.append(applyButton, cancelButton);
      preview.hidden = false;
    };
    const handleFile = async (file) => {
      if (!file) return;
      dropzone.classList.remove("drag-over");
      preview.hidden = true;
      status.textContent = "Читаем файл…";
      dropzone.setAttribute("aria-busy", "true");
      try {
        const ext = (file.name.split(".").pop() || "").toLowerCase();
        const response = await fetch("/api/companies/" + row.company_id + "/requisites?ext=" + encodeURIComponent(ext), {
          method: "POST", headers: { "Content-Type": "application/octet-stream" }, body: file,
        });
        const data = await response.json();
        if (!response.ok) throw new Error(data.error);
        const found = data.name || data.inn || Object.keys(data.details || {}).length || data.persons?.length || data.phones?.length;
        if (!found) {
          status.textContent = "В файле не нашлось реквизитов или контактов. Попробуйте другой файл";
          return;
        }
        status.textContent = "";
        showPreview(data);
      } catch (error) {
        status.textContent = error.message;
        notify(error.message, true);
      } finally {
        dropzone.removeAttribute("aria-busy");
        fileInput.value = "";
      }
    };
    fileInput.onchange = () => { void handleFile(fileInput.files[0]); };
    dropzone.addEventListener("dragenter", (event) => { event.preventDefault(); dropzone.classList.add("drag-over"); });
    dropzone.addEventListener("dragover", (event) => {
      event.preventDefault();
      event.dataTransfer.dropEffect = "copy";
      dropzone.classList.add("drag-over");
    });
    dropzone.addEventListener("dragleave", (event) => {
      if (!dropzone.contains(event.relatedTarget)) dropzone.classList.remove("drag-over");
    });
    dropzone.addEventListener("drop", (event) => {
      event.preventDefault();
      void handleFile(event.dataTransfer.files?.[0]);
    });
    panel.append(dropzone);
  }
  return panel;
}

async function newCompany() {
  recordEditor("Новая компания", [
    ["name","Название компании","text"],["inn","ИНН","text"],["phone","Телефоны","tel"],
    ["companyEmail","Email компании","email"],["comment","Комментарии","text"],["ownerID","Ответственный","owner"],
  ],async ({name,inn,phone,ownerID,...details}) => {
    const {id} = await api("companies",{name,inn,ownerID,phones:splitPhones(phone),details});
    await refreshCompany(id);
  });
}

async function refreshCompany(id) {
  const row = (await directory()).find(item => item.company_id === id);
  if (row) await showCompany(row);
  else await showContacts();
}

async function showCompany(row) {
  screen(row.company, "contacts", { view: "company", company: row.company_id });
  const current = page;
  const editable = user.role !== "manager" || row.company_owner_id === user.id;
  main.prepend(button("Назад", () => goBack(), "back", "plain back"));
  const grid = element("div", undefined, "record-layout");
  const people = element("div", undefined, "record-related company-people");
  const peopleState = { rows: [] };
  const quickForm = element("form", undefined, "person-quick-add");
  const qName = element("input"); qName.required = true; qName.placeholder = "ФИО";
  const qPosition = element("input"); qPosition.placeholder = "Должность";
  const qPhone = element("input"); qPhone.placeholder = "Телефон · можно несколько через запятую";
  const qEmail = element("input"); qEmail.type = "email"; qEmail.placeholder = "Email";
  const qStatus = element("p", undefined, "inline-status");
  qStatus.setAttribute("role", "status");
  const quickSubmit = button("Добавить лицо", null, "plus");
  quickSubmit.type = "submit";
  quickSubmit.onclick = null;
  quickForm.append(element("h3", "Новое контактное лицо"),
    labeled("Имя", qName), labeled("Должность", qPosition),
    labeled("Телефон", qPhone), labeled("Email", qEmail), qStatus, quickSubmit);
  function addPersonOptimistic(person) {
    const temp = { ...person, id: 0, phones: person.phones || [] };
    peopleState.rows.push(temp);
    renderPeople();
    return {
      commit(id) { temp.id = id; renderPeople(); },
      rollback() {
        peopleState.rows = peopleState.rows.filter((entry) => entry !== temp);
        renderPeople();
      },
    };
  }
  function renderPeople() {
    people.replaceChildren();
    if (!peopleState.rows.length) people.append(element("p", "Нет контактных лиц", "vacant"));
    for (const person of peopleState.rows) {
      const item = element("div", undefined, "company-person" + (person.id ? "" : " is-pending"));
      if (!person.id) item.setAttribute("aria-busy", "true");
      const open = button("", () => { if (person.id) void run(() => openRecord(person.id))(); }, null,
        "plain person company-person-open");
      open.disabled = !person.id;
      const info = element("span");
      info.append(element("strong", person.name || "Без имени"), element("small",
        [person.position, ...(person.phones || []).map(phoneText), person.email].filter(Boolean).join(" · ")));
      open.append(avatar(person.name || "?"), info);
      item.append(open);
      people.append(item);
    }
    if (editable) people.append(quickForm);
  }
  quickForm.onsubmit = async (event) => {
    event.preventDefault();
    const person = {
      name: qName.value.trim(), position: qPosition.value.trim(),
      email: qEmail.value.trim(), phones: splitPhones(qPhone.value),
    };
    if (!person.name) return;
    const handle = addPersonOptimistic(person);
    qStatus.textContent = "";
    try {
      const { id } = await api("contacts", {
        ...person, phone: person.phones[0] || "", companyID: row.company_id,
        ownerID: user.role === "manager" ? user.id : (row.company_owner_id || user.id),
      });
      handle.commit(id);
      qName.value = qPosition.value = qPhone.value = qEmail.value = "";
      qName.focus();
      notify("Контактное лицо добавлено");
    } catch (error) {
      handle.rollback();
      qName.value = person.name;
      qPosition.value = person.position;
      qPhone.value = person.phones.join(", ");
      qEmail.value = person.email;
      qStatus.textContent = error.message;
      qName.focus();
      notify(error.message, true);
    }
  };
  const hooks = {
    personExists: (name) => peopleState.rows.some((person) =>
      (person.name || "").toLowerCase() === String(name || "").toLowerCase()),
    addPersonOptimistic,
  };
  grid.append(companyPanel(row, () => refreshCompany(row.company_id), hooks),
    recordPanel("Контакты компании", [], null, people));
  main.append(grid);
  renderPeople();
  const directoryRows = await directory();
  if (page !== current) return;
  peopleState.rows = directoryRows
    .filter((item) => item.company_id === row.company_id && item.id)
    .map((item) => ({ id: item.id, name: item.name, position: item.position, email: item.email, phones: item.phones || [] }));
  renderPeople();
}

function quickComment(deal, trigger, excerpt) {
  const footer=trigger.parentElement;
  const existing=footer.querySelector(".quick-comment");
  if(existing){existing.querySelector("textarea").focus();return;}
  const editor = element("form");
  editor.className="quick-comment";
  const input = element("textarea");
  input.required = true;
  input.placeholder = "Напишите комментарий…";
  const status = element("p", undefined, "inline-status");
  status.setAttribute("role", "status");
  const submit = element("button", "Отправить");
  let clearDraft = () => {};
  const close=()=>{clearDraft();editor.remove();if(trigger.isConnected)trigger.focus();};
  editor.append(element("small",deal.company+" · "+deal.contact_name),labeled("Комментарий",input),status,submit,button("Отмена",close,null,"plain"));
  clearDraft = keepDraft('comment:' + deal.id, editor);
  input.onkeydown = (event) => {
    if ((event.ctrlKey || event.metaKey) && event.key === "Enter" && !submit.disabled) editor.requestSubmit();
  };
  const paintComment = () => {
    excerpt.textContent = deal.last_comment || "";
    trigger.replaceChildren(icon("note"));
    if (deal.comments) trigger.append(element("span", String(deal.comments), "card-badge"));
    trigger.title = deal.comments ? "Комментарий · " + deal.comments : "Добавить комментарий";
    trigger.setAttribute("aria-label", deal.comments ? "Комментарий к сделке «" + deal.title + "»: " + deal.comments + ". Добавить ещё" : "Добавить комментарий к сделке «" + deal.title + "»");
  };
  editor.onsubmit = run(async () => {
    const text = input.value.trim();
    if (!text || submit.disabled) return;
    submit.disabled = true;
    const previous = {last_comment: deal.last_comment, comments: deal.comments, activity_text: deal.activity_text, index: deal.index};
    deal.last_comment = text;
    deal.comments = (deal.comments || 0) + 1;
    deal.activity_text = [deal.activity_text, text].filter(Boolean).join(" ");
    deal.index = searchIndex(deal, [stages[deal.stage], lossReasons[deal.loss_reason]]);
    paintComment();
    clearDraft();
    editor.remove();
    if (trigger.isConnected) trigger.focus();
    notify("Комментарий добавлен");
    try {
      await api("calls", { contactID: deal.primary_contact_id, dealID: deal.id, outcome: "note", note: text });
    } catch (error) {
      Object.assign(deal, previous);
      paintComment();
      status.textContent = error.message;
      submit.disabled = false;
      footer.append(editor);
      input.focus();
      notify(error.message, true);
    }
  });
  footer.append(editor);
  input.focus();
}

async function showContacts() {
  screen("Контакты", "contacts", { view: "contacts" });
  const current = page;
  const results = element("section", undefined, "panel contact-list");
  const pager = element("div", undefined, "pager");
  const toolbar = element("div", undefined, "toolbar");
  const input = searchInput("Поиск по всем полям, включая комментарии");
  input.value = contactQuery;
  const filter = selectField("Статус контакта", { "": "Все записи", available: "Можно звонить", blocked: "Не беспокоить", independent: "Без компании", unassigned: "Без контакта" });
  filter.value = contactFilter;
  const sort = selectField("Сортировка", {
    name: "По контактам · А–Я", "name-desc": "По контактам · Я–А",
    company: "По компаниям · А–Я", "company-desc": "По компаниям · Я–А",
  });
  sort.value = directorySort;
  toolbar.append(input, sort, filter, button("Компания",newCompany,"plus"));
  if (user.role !== "manager") toolbar.append(button("Импорт", showImport, "upload"));
  main.append(toolbar, results, pager);
  showLoading("Загружаем контакты…");
  const rows = [...await directory()];
  if (page !== current) return;
  main.querySelector(".loading")?.remove();
  rows.sort(directoryOrder(directorySort));
  function search() {
    const match = searchPredicate(contactQuery);
    const visible = rows.filter((contact) => {
      if (contactFilter === "available" && (contact.do_not_call || !contact.phones.length && !contact.company_phones?.length)) return false;
      if (contactFilter === "blocked" && !contact.do_not_call) return false;
      if (contactFilter === "independent" && contact.company_id) return false;
      if (contactFilter === "unassigned" && contact.id) return false;
      return match(contact);
    });
    if (contactOffset >= visible.length) contactOffset = 0;
    const contacts = visible.slice(contactOffset, contactOffset + 100);
    results.replaceChildren();
    pager.replaceChildren();
    const total = visible.length;
    if (!total) {
      const empty = element("div", undefined, "empty");
      empty.append(icon("users"), element("strong", "Контакты не найдены"),
        element("p", "Проверьте запрос или сбросьте фильтр.", "muted"),
        button("Сбросить поиск", () => {
          contactQuery = contactFilter = "";
          input.value = "";
          filter.value = "";
          contactOffset = 0;
          search();
        }, null, "plain"));
      results.append(empty);
      return;
    }
    results.append(element("p", "Найдено: " + total, "board-status"));
    const heading = element("div", undefined, "contact-row table-heading");
    for (const title of ["Контакт", "Компания", "Телефон", "Email"]) heading.append(element("span", title));
    results.append(heading);
    for (const contact of contacts) {
      const row = element("article", undefined, "contact-row");
      const open = button("", () => contact.id ? openRecord(contact.id) : showCompany(contact), null, "person plain");
      const info = element("span");
      info.append(element("strong", contact.name || "Без контакта"), element("small", contact.position || ""));
      open.append(contact.id ? avatar(contact.name) : icon("users"), info);
      const company = contact.company_id ? button(contact.company, () => showCompany(contact), null, "plain company-link") : element("span", "—");
      if (contact.inn) company.append(element("small", "ИНН " + contact.inn));
      const phones = element("div");
      if (contact.do_not_call) phones.append(element("small", "Не беспокоить", "late"));
      for (const number of contact.phones.length ? contact.phones : contact.company_phones || []) {
        const link = element(contact.do_not_call ? "span" : "a", phoneText(number));
        if (!contact.do_not_call) link.href = phoneURI(number);
        phones.append(link);
      }
      if (!phones.children.length) phones.append("—");
      const email = contact.email || contact.details?.companyEmail;
      const mail = element(email ? "a" : "span", email || "—");
      if (email) mail.href = "mailto:" + email;
      row.append(open, company, phones, mail);
      results.append(row);
    }
    const previous = button("Назад", () => { contactOffset -= 100; return search(); }, "back");
    previous.disabled = !contactOffset;
    const next = button("Далее", () => { contactOffset += 100; return search(); }, "arrow");
    next.disabled = contactOffset + contacts.length >= total;
    pager.append(element("span", (contactOffset + 1) + "–" + (contactOffset + contacts.length) + " из " + total), previous, next);
  }
  input.oninput = () => {
    contactQuery = input.value;
    contactOffset = 0;
    search();
  };
  filter.onchange = () => {
    contactFilter = filter.value;
    contactOffset = 0;
    search();
  };
  sort.onchange = () => {
    directorySort = sort.value;
    rows.sort(directoryOrder(directorySort));
    contactOffset = 0;
    search();
  };
  search();
}

const stages = {
  new: "Новый контакт", qualified: "Потребность уточнена", proposal_draft: "КП готовится",
  proposal_sent: "КП отправлено", negotiation: "Согласование", won: "Выиграна", lost: "Закрыта с отказом",
};

async function newBoardDeal(stage) {
  const column=[...main.querySelectorAll("section[data-stage]")].find(item=>item.dataset.stage===stage);
  if(!column)return;
  const pending=column.querySelector(".deal-draft");
  if(pending){pending.querySelector("input,select")?.focus();return;}
  const card=element("article",undefined,"deal-card deal-draft");
  card.setAttribute("aria-label","Новая сделка · "+stages[stage]);
  const company=element("input");company.placeholder="Можно указать новую компанию";company.required=true;
  const contact=element("input");contact.placeholder="ФИО контакта";contact.required=true;
  const title = element("input"); title.required = true;
  const equipment = element("input");
  const amountInput = element("input"); amountInput.type = "number"; amountInput.min = "0"; amountInput.step = "0.01";
  const owner = element("select");
  const editor = element("form");
  const status = element("p"); status.setAttribute("role", "status");
  const save = element("button", "Создать сделку");
  let clearDraft = () => {};
  editor.append(element("h3","Новая сделка · "+stages[stage]),labeled("Компания",company),labeled("Контакт",contact),labeled("Название сделки",title),modelOptions(equipment),labeled("Оборудование",equipment),labeled("Сумма, ₽",amountInput),labeled("Ответственный",owner),status,save,button("Отмена",()=>{clearDraft();card.remove();},null,"plain"));
  clearDraft = keepDraft('deal:' + stage, editor);
  editor.onsubmit = run(async () => {
    if(!company.value.trim()) {status.textContent="Введите название компании";company.focus();return;}
    if(!contact.value.trim()) {status.textContent="Введите контакт";contact.focus();return;}
    if(!title.value.trim()) {status.textContent="Введите название сделки";title.focus();return;}
    save.disabled=true;
    const payload={company:company.value.trim(),contactName:contact.value.trim(),ownerID:Number(owner.value)||user.id,title:title.value.trim(),equipment:equipment.value.trim(),amount:amountInput.value,stage};
    const optimistic={id:"tmp-"+crypto.randomUUID(),title:payload.title,equipment:payload.equipment||null,amount:payload.amount?payload.amount:null,stage,owner_id:payload.ownerID,owner:assigneeEmails.get(String(payload.ownerID))||user.email,company:payload.company,company_id:0,contact_name:payload.contactName,primary_contact_id:0,company_version:"",contact_version:"",version:"",comments:0,last_comment:"",activity_text:"",next_call:null,loss_reason:null,do_not_call:false,position:"",email:"",inn:"",details:{},company_phones:[],region:""};
    optimistic.index=searchIndex(optimistic,[stages[stage]]);
    const hook=activeBoard;
    card.remove();
    if (hook?.deals) { hook.deals.unshift(optimistic); hook.render(); }
    try {
      const result=await api("deals",payload);
      optimistic.id=result.id;
      clearDraft();
      void showDeals().catch(error=>notify(error.message,true));
    } catch(error) {
      if (hook?.deals) { const at=hook.deals.indexOf(optimistic); if(at>=0)hook.deals.splice(at,1); hook.render(); }
      const firstCard=column.querySelector(".deal-card");
      if (firstCard) column.insertBefore(card,firstCard); else column.append(card);
      status.textContent=error.message;
      save.disabled=false;
      company.focus();
    }
  });
  card.append(editor);
  const firstCard = column.querySelector(".deal-card");
  if (firstCard) column.insertBefore(card, firstCard); else column.append(card);
  card.scrollIntoView({behavior:"smooth",block:"nearest"});
  void run(()=>ownerOptions(owner,user.id))();
  company.focus();
}

function recordPanel(title, fields, edit, content) {
  const panel = element("section");
  panel.className = "panel record-panel";
  const heading = element("div");
  heading.className = "record-heading";
  heading.append(element("h2", title));
  if (edit) heading.append(button("Изменить", edit));
  panel.append(heading);
  if (fields.length) {
    const list = element("dl");
    for (const [label, value] of fields) {
      if (value === undefined || value === null || value === "") continue;
      const item = element("div");
      const data = element("dd");
      data.append(value);
      item.append(element("dt", label), data);
      list.append(item);
    }
    panel.append(list);
  }
  if (content) panel.append(content);
  return panel;
}

function recordEditor(title, fields, action, anchor) {
  main.querySelector(".record-editor-panel")?.remove();
  const returnFocus = document.activeElement;
  const panel = element("section", undefined, "panel record-editor-panel");
  panel.setAttribute("aria-label", title);
  const editor = element("form");
  for (const [key, label, type, value, required] of fields) {
    const input = element(type === "owner" ? "select" : "input");
    input.name = key;
    if (type === "owner") {
      input.append(new Option(user.email, user.id));
      if (user.role !== "manager") {
        input.replaceChildren();
        void run(() => ownerOptions(input, user.id))();
      } else input.disabled = true;
    } else {
      input.type = type;
      if (type === "checkbox") input.checked = value;
      else input.value = value ?? "";
    }
    if (key === "equipment") editor.append(modelOptions(input));
    if (type === "number") {
      input.step = "0.01";
      input.min = "0";
    }
    if (required ?? (key === "name" || key === "title")) input.required = true;
    const field = labeled(label, input);
    if (type === "checkbox") field.className = "checkbox-field";
    editor.append(field);
  }
  const status = element("p");
  status.className = "inline-status";
  status.setAttribute("role", "alert");
  const save = element("button", "Сохранить");
  let clearDraft = () => {};
  const close = () => {
    clearDraft();
    panel.remove();
    if(returnFocus?.isConnected) returnFocus.focus();
  };
  editor.append(status, save, button("Отмена", close, null, "plain"));
  clearDraft = keepDraft(location.hash + ':' + title, editor);
  editor.onsubmit = run(async () => {
    const values = {};
    for (const input of editor.querySelectorAll("input,select")) {
      values[input.name] = input.name === "ownerID" ? Number(input.value) : input.type === "checkbox" ? input.checked : input.value;
    }
    save.disabled = true;
    status.textContent = "";
    try {
      await action(values);
      clearDraft();
      panel.remove();
    } catch (error) {
      status.textContent = error.message;
    } finally {
      save.disabled = false;
    }
  });
  panel.append(element("h2", title), editor);
  if(anchor?.isConnected) anchor.after(panel);
  else main.prepend(panel);
  panel.scrollIntoView({behavior:"smooth",block:"start"});
  panel.querySelector("input:not([type=checkbox]),select,textarea")?.focus();
}

const outcomes = {
  agreed: "Договорились", no_date: "Поговорили, даты нет",
  unanswered: "Не дозвонились", declined: "Отказ от контакта",
};

const lossReasons = {
  price: "Цена", budget: "Нет бюджета", competitor: "Выбрали другого",
  no_need: "Нет потребности", no_response: "Не отвечает", other: "Другое",
};

function labeled(title, field) {
  const label = element("label", title);
  label.append(field);
  return label;
}

async function moveDeal(deal, destination, refresh = showDeals, anchor) {
  if (destination && destination !== "lost") {
    const expected = deal.stage;
    deal.stage = destination;
    try {
      const result = await api(`deals/${deal.id}/stage`, { expected, stage: destination });
      if (result?.version) deal.version = result.version;
    } catch (error) { deal.stage = expected; throw error; }
    await refresh();
    notify("Сделка перемещена · " + stages[destination]);
    return;
  }
  main.querySelector('.stage-editor-inline')?.remove();
  const returnFocus = document.activeElement;
  const panel = element("section", undefined, "panel stage-editor-inline");
  panel.setAttribute("aria-label", "Изменить этап сделки");
  panel.append(element("h2", destination ? stages[destination] : "Переместить сделку"), element("p", deal.title));
  const editor = stageEditor(deal, destination, () => {
    panel.remove();
    void Promise.resolve(refresh()).catch(error => notify(error.message, true));
  });
  editor.append(button("Отмена", () => { panel.remove(); if (returnFocus?.isConnected) returnFocus.focus(); }, null, "plain"));
  panel.append(editor);
  const context = anchor?.isConnected ? anchor : main.querySelector(".record-layout") || main;
  if (context === main) main.prepend(panel);
  else context.after(panel);
  panel.scrollIntoView({behavior:"smooth",block:"nearest"});
  editor.querySelector('select')?.focus();
}

function stageEditor(deal, destination, onSaved) {
  const editor = element("form");
  const stage = element("select");
  const openGroup = element("optgroup");
  openGroup.label = "В работе";
  const tunnelGroup = element("optgroup");
  tunnelGroup.label = "Туннели";
  for (const [value, label] of Object.entries(stages)) {
    (closedStages.has(value) ? tunnelGroup : openGroup).append(new Option(label, value));
  }
  stage.append(openGroup, tunnelGroup);
  stage.value = destination ?? deal.stage;
  const save = element("button", "Переместить");
  const loss = element("select");
  loss.append(new Option("Выберите причину", ""));
  for (const [value, label] of Object.entries(lossReasons)) loss.append(new Option(label, value));
  const lossLabel = labeled("Причина отказа", loss);
  function refresh() {
    const isLost = stage.value === "lost";
    lossLabel.hidden = !isLost;
    loss.required = isLost;
    if (!isLost) loss.value = "";
    save.textContent = isLost ? "Закрыть с отказом" : closedStages.has(stage.value) ? "Закрыть сделку" : "Переместить";
  }
  stage.onchange = refresh;
  refresh();
  if (!destination) editor.append(labeled("Этап", stage));
  const status = element("p");
  status.className = "inline-status";
  status.setAttribute("role", "status");
  editor.append(lossLabel, status, save);
  editor.onsubmit = run(async () => {
    status.textContent = "";
    if (stage.value === deal.stage) {
      status.textContent = "Выберите другой этап";
      return;
    }
    save.disabled = true;
    try {
      const result = await api(`deals/${deal.id}/stage`, { expected: deal.stage, stage: stage.value,
        lossReason: stage.value === "lost" ? loss.value : "" });
      deal.stage = stage.value;
      deal.loss_reason = stage.value === "lost" ? loss.value : null;
      if (result?.version) deal.version = result.version;
      await onSaved();
      notify("Этап изменён");
    } catch (error) {
      status.textContent = error.message;
    } finally {
      save.disabled = false;
    }
  });
  return editor;
}

async function showContact(contact, initialDeal) {
  screen(contact.name, initialDeal ? "deals" : "contacts", {
    view: "contact", contact: contact.id, deal: initialDeal || null,
  });
  main.prepend(button("Назад", () => goBack(), "back", "plain back"));
  const current = page;
  const [deals, tasks] = await Promise.all([
    api("deals?contact=" + contact.id),
    api("callbacks?today=" + dateValue() + "&future=1&contact=" + contact.id),
  ]);
  if (current !== page) return;
  const selectedDeal = deals.find((item) => String(item.id) === String(initialDeal));
  if (initialDeal && !selectedDeal) throw new Error("Сделка недоступна");
  if (selectedDeal) {
    main.querySelector("h1").textContent = selectedDeal.title;
    document.title = selectedDeal.title + " · Праймстанки";
    const summary = element("div", undefined, "deal-summary");
    for (const [label, value] of [["Компания", selectedDeal.company], ["Контакт", selectedDeal.contact_name],
      ["Сумма сделки", amount(selectedDeal.amount)], ["Ответственный", selectedDeal.owner || "Не назначен"]]) {
      const item = element("div");
      item.append(element("small", label), element("strong", value));
      summary.append(item);
    }
    const next = element("div");
    next.append(element("small", "Следующий контакт"), nextStep(selectedDeal, dateValue()));
    summary.append(next);
    main.append(summary);
  }
  const layout = element("div");
  layout.className = "record-layout record-workspace";
  const details = element("div");
  details.className = "record-details";
  const activity = element("div");
  activity.className = "record-activity";
  layout.append(details, activity);
  main.append(layout);

  const reload = async () => {
    const [fresh] = await api("contacts?contact=" + contact.id);
    if (!fresh) throw new Error("Карточка недоступна");
    const mainTop = main.scrollTop;
    const windowTop = window.scrollY;
    const detailTop = main.querySelector(".record-details")?.scrollTop || 0;
    const activityTop = main.querySelector(".record-activity")?.scrollTop || 0;
    await showContact(fresh, initialDeal);
    main.scrollTop = mainTop;
    window.scrollTo(0, windowTop);
    const detailsBox = main.querySelector(".record-details");
    const activityBox = main.querySelector(".record-activity");
    if (detailsBox) detailsBox.scrollTop = detailTop;
    if (activityBox) activityBox.scrollTop = activityTop;
  };
  if (selectedDeal) {
    let dealPanel;
    const stage = button(stages[selectedDeal.stage], () => moveDeal(selectedDeal, undefined, reload, dealPanel), "move", "stage-chip");
    stage.title = "Изменить этап";
    stage.setAttribute("aria-label", "Изменить этап · " + stages[selectedDeal.stage]);
    const dealField = (label,key,type,display) => inlineField(label,selectedDeal[key],async value => {
      const {title,equipment,amount,version} = selectedDeal;
      const previous = selectedDeal[key];
      selectedDeal[key] = key === "amount" ? (value === "" ? null : value) : value;
      try {
        const result = await api("deals/" + selectedDeal.id,{title,equipment,amount,version,[key]:value});
        if (result?.version) selectedDeal.version = result.version;
      } catch (error) { selectedDeal[key] = previous; throw error; }
      void reload().catch(error => notify(error.message, true));
    },type,display);
    dealPanel = recordPanel("Сделка", [
      ["Название",dealField("Название","title")],
      ["Компания", button(selectedDeal.company, () => showCompany(contact), null, "plain company-link")],
      ["Контакт", button(selectedDeal.contact_name, () => showContact(contact), null, "plain company-link")],
      ["Этап", stage],
      ["Оборудование",dealField("Оборудование","equipment","model")],
      ["Сумма",dealField("Сумма в рублях","amount","number",selectedDeal.amount == null ? "" : amount(selectedDeal.amount))],
      ["Ответственный",responsible("deals",selectedDeal.id,selectedDeal.owner_id,selectedDeal.owner,selectedDeal.version,reload)],
      ["Причина отказа", lossReasons[selectedDeal.loss_reason]],
    ], () => recordEditor("Редактировать сделку", [
      ["title", "Название", "text", selectedDeal.title],
      ["equipment", "Оборудование", "text", selectedDeal.equipment],
      ["amount", "Сумма в рублях", "number", selectedDeal.amount],
    ], async (input) => {
      const result = await api("deals/" + selectedDeal.id, { ...input, version: selectedDeal.version });
      Object.assign(selectedDeal, input);
      if (result?.version) selectedDeal.version = result.version;
      void reload().catch(error => notify(error.message, true));
    }, dealPanel));
    dealPanel.classList.add("deal-data-panel");
    details.append(dealPanel);
  }

  const phones = element("div");
  phones.className = "record-links";
  for (const phone of contact.phones) {
    const link = element(contact.do_not_call ? "span" : "a", phoneText(phone));
    if (!contact.do_not_call) link.href = phoneURI(phone);
    phones.append(link);
  }
  const email = contact.email ? element("a", contact.email) : null;
  if (email) email.href = "mailto:" + contact.email;
  const editable = user.role !== "manager" || contact.owner_id === user.id;
  const contactField = (label,key,type,value = contact[key]) => editable ? inlineField(label,value,async updated => {
    const {name,position,email,version,do_not_call:doNotCall} = contact;
    const previous = contact[key];
    contact[key] = key === "phones" ? splitPhones(updated) : updated;
    try {
      const result = await api("contacts/" + contact.id,{name,position,email,version,doNotCall,[key]:key === "phones" ? splitPhones(updated) : updated});
      if (result?.version) contact.version = result.version;
    } catch (error) { contact[key] = previous; throw error; }
    void reload().catch(error => notify(error.message, true));
  },type) : value;
  if (editable) {
    for (const [i,link] of [...phones.children].entries()) {
      if (contact.do_not_call) link.remove();
      else link.textContent = contact.phones.length > 1 ? "Позвонить · " + (i+1) : "Позвонить";
    }
  }
  if (editable) phones.prepend(contactField("Телефоны","phones","multiline",(contact.original_phones || contact.phones).join("\n")));
  const emailField = element("div");
  if (editable) emailField.append(contactField("Email","email","email"));
  if (email) { if (editable) email.textContent = "Написать"; emailField.append(email); }
  const contactPanel = recordPanel("Контакт", [
    ["ФИО",contactField("ФИО","name")], ["Телефон", phones.children.length ? phones : null],
    ["Компания", contact.company_id ? button(contact.company, () => showCompany(contact), null, "plain company-link") : null], ["ИНН", contact.inn],
    ["Должность",contactField("Должность","position")],
    ["Email", emailField], ["Ответственный",responsible("contacts",contact.id,contact.owner_id,contact.owner,contact.version,reload)],
    ["Связь", editable ? button(contact.do_not_call ? "Не беспокоить" : "Можно звонить", () => details.querySelector(".record-panel:has(.record-links) .record-heading button").click(), null, "plain company-link") : contact.do_not_call ? "Не беспокоить" : null],
  ], editable && (() => recordEditor("Редактировать контакт", [
    ["name", "Имя", "text", contact.name], ["position", "Должность", "text", contact.position],
    ["email", "Email", "email", contact.email], ["phone", "Добавить телефон", "tel"],
    ...(!contact.company_id ? [["company", "Компания", "text"], ["inn", "ИНН", "text"]] : []),
    ["doNotCall", "Не беспокоить", "checkbox", contact.do_not_call],
  ], async (input) => {
    const result = await api("contacts/" + contact.id, { ...input, version: contact.version });
    contact.name = input.name; contact.position = input.position; contact.email = input.email;
    if (input.doNotCall !== undefined) contact.do_not_call = input.doNotCall;
    if (result?.version) contact.version = result.version;
    void reload().catch(error => notify(error.message, true));
  }, contactPanel)));
  contactPanel.classList.add("contact-data-panel");
  details.append(contactPanel);

  if (contact.company_id) {
    details.append(companyPanel(contact, reload));
  }
  const related = element("div");
  related.className = "record-related";
  let relatedPanel;
  
  for (const item of deals.filter((item) => item.id !== selectedDeal?.id)) {
    const link = button(item.title, () => showContact(contact, item.id));
    link.append(element("small", stages[item.stage]));
    related.append(link);
  }
  if (editable && contact.company_id && !selectedDeal) {
    related.append(button("Создать сделку", () => recordEditor("Новая сделка", [
      ["title", "Название", "text", ""], ["equipment", "Оборудование", "text", ""], ["amount", "Сумма в рублях", "number", ""], ["ownerID","Ответственный","owner"],
    ], async (input) => {
      const { id } = await api("deals", { ...input, contactID: contact.id });
      await showContact(contact, id);
    }, relatedPanel)));
  }
  if (!contact.company_id) related.append(button("Указать компанию", () => details.querySelector(".record-heading button").click(), "plus"));
  if (related.children.length) {
    relatedPanel = recordPanel("Связи", [], null, related);
    details.append(relatedPanel);
  }


  const closed = selectedDeal && !isOpen(selectedDeal);
  const blocked = closed || contact.do_not_call;
  const call = element("form", undefined, "panel composer");
  const tabs = element("div", undefined, "tabs");
  let selectedOutcome = blocked ? "no_date" : "agreed";
  const result = element("textarea");
  const due = element("input");
  due.type = "date";
  const block = element("input");
  block.type = "checkbox";
  const save = element("button");
  const decline = labeled("Отметить «Не беспокоить»", block);
  decline.className = "checkbox-field";
  const dueLabel = labeled("Дата перезвона", due);
  const outcomeLabel = element("fieldset", undefined, "outcome-options");
  outcomeLabel.append(element("legend", "Исход звонка"));
  for (const [key, title] of Object.entries(outcomes)) {
    if (blocked && key === "agreed") continue;
    const choice = button(title, () => {
      if (key === selectedOutcome) return;
      selectedOutcome = key;
      refreshComposer();
    });
    choice.dataset.key = key;
    outcomeLabel.append(choice);
  }
  const noteKey = "activity:" + contact.id + ":" + (initialDeal || "contact");
  result.value = drafts.get(noteKey) || "";
  result.oninput = () => drafts.set(noteKey, result.value);
  const noteLabel = labeled("Итог разговора", result);
  const hint = element("small");
  const status = element("p", undefined, "inline-status");
  status.setAttribute("role", "status");
  let mode = blocked ? "note" : "call";
  const task = tasks.find((item) => item.contact_id === contact.id && item.deal_id === (selectedDeal?.id ?? null));
  let chips;
  function refreshComposer() {
    const isCall = mode === "call";
    const declined = isCall && selectedOutcome === "declined";
    outcomeLabel.hidden = !isCall;
    for (const option of outcomeLabel.querySelectorAll("button")) {
      option.setAttribute("aria-pressed", String(option.dataset.key === selectedOutcome));
    }
    dueLabel.hidden = declined || mode === "note" || blocked;
    decline.hidden = !declined || contact.do_not_call;
    result.required = mode === "note";
    noteLabel.firstChild.textContent = isCall ? "Итог разговора" : mode === "note" ? "Комментарий" : "Тема звонка";
    result.placeholder = { scheduled: "Например, согласовать комплектацию и КП", note: "Комментарий к карточке…", call: "Модель станка, материал, размеры заготовки, сроки…" }[mode];
    due.required = !dueLabel.hidden && (mode === "scheduled" || selectedOutcome === "agreed");
    due.value = "";
    block.checked = false;
    const when = new Date();
    if (mode === "scheduled") due.value = task?.due_on || dateValue();
    if (isCall && !blocked && selectedOutcome === "unanswered") due.value = suggestedCallDate("unanswered", when);
    if (isCall && !blocked && selectedOutcome === "no_date") due.value = suggestedCallDate("no_date", when);
    if (chips) chips.hidden = dueLabel.hidden || (isCall && selectedOutcome !== "agreed" && mode !== "scheduled");
    hint.textContent = "";
    const notes = [];
    if (task && mode !== "note" && !blocked) {
      notes.push(declined ? "Открытый перезвон будет отменён" : "Новая дата заменит перезвон на " + dayLabel(task.due_on));
    }
    if (!dueLabel.hidden && isCall && selectedOutcome === "no_date" && !blocked) notes.push("Перезвон через 2 месяца · " + relativeDay(due.value));
    if (dueLabel.hidden && isCall && !blocked && selectedOutcome === "declined") notes.push("Задачи по этому контакту отменятся");
    hint.textContent = notes.join(" · ");
    save.textContent = isCall ? "Сохранить звонок" : mode === "note" ? "Отправить комментарий" : task ? "Перенести звонок" : "Назначить звонок";
    for (const tab of tabs.children) tab.setAttribute("aria-pressed", String(tab.dataset.mode === mode));
  }
  for (const [key, title, symbol] of [["call", "Звонок", "phone"], ["note", "Комментарий", "note"], ["scheduled", "Перезвон", "calendar"]]) {
    if (blocked && key === "scheduled") continue;
    const tab = button(title, () => {
      if (key === mode) return;
      mode = key;
      refreshComposer();
    }, symbol);
    tab.dataset.mode = key;
    tabs.append(tab);
  }
  if (blocked) {
    call.append(element("p", closed ? "Сделка закрыта" : "Контакт просил не беспокоить", "late"));
  }
  refreshComposer();
  const context = element("div", undefined, "context");
  if (deals.length) {
    const target = selectField("Куда записать событие", { "": "Только контакт" });
    for (const item of deals) target.append(new Option(item.title, item.id));
    target.value = selectedDeal?.id ?? "";
    target.onchange = run(async () => {
      await showContact(contact, target.value);
    });
    context.append(labeled("Записать в", target));
  }
  if (task) context.append(element("strong", "Перезвон · " + dayLabel(task.due_on), task.due_on < dateValue() ? "late" : "muted"));
  const actionHeading = element("div", undefined, "record-action-heading");
  actionHeading.append(element("h2", "Работа с клиентом"));
  const shortcuts = element("div", undefined, "contact-shortcuts");
  if (!contact.do_not_call) {
    for (const phone of contact.phones) {
      const link = element("a", phoneText(phone), "contact-shortcut");
      link.href = phoneURI(phone);
      link.prepend(icon("phone"));
      shortcuts.append(link);
    }
  }
  if (contact.email) {
    const link = element("a", contact.email, "contact-shortcut");
    link.href = "mailto:" + contact.email;
    shortcuts.append(link);
  }
  actionHeading.append(shortcuts);
  const submitRow = element("div", undefined, "composer-submit");
  submitRow.append(status, save);
  chips = dateChips(due, dateValue());
  chips.hidden = dueLabel.hidden || (mode === "call" && selectedOutcome !== "agreed");
  call.append(actionHeading, tabs, context, outcomeLabel, noteLabel, dueLabel, chips, decline, hint, submitRow);
  tabs.setAttribute("aria-label", "Действие с клиентом");
  call.onsubmit = run(async () => {
    if (save.disabled) return;
    save.disabled = true;
    status.textContent = "";
    const submittedNote = result.value;
    const payload = { contactID: contact.id, dealID: selectedDeal?.id ?? null,
      outcome: mode === "call" ? selectedOutcome : mode, note: submittedNote,
      dueOn: dueLabel.hidden ? "" : due.value, block: !decline.hidden && block.checked };
    const entry = {
      date: new Date().toISOString(),
      type: mode === "call" ? "call" : mode,
      title: mode === "call" ? outcomes[selectedOutcome] : mode === "scheduled" ? "Перезвон назначен" : "Комментарий",
      actor: user.email,
      note: [submittedNote.trim(), payload.dueOn && mode === "scheduled" ? "Перезвон · " + dayLabel(payload.dueOn) : ""].filter(Boolean).join(" · "),
    };
    entries.unshift(entry);
    renderHistory();
    drafts.delete(noteKey);
    result.value = "";
    refreshComposer();
    const savedText = mode === "call"
      ? (selectedOutcome === "agreed" ? "Договорённость сохранена" : selectedOutcome === "declined" ? "Отказ сохранён" : "Итог звонка сохранён")
      : mode === "scheduled" ? "Перезвон назначен" : "Комментарий добавлен";
    notify(savedText + (payload.dueOn && mode !== "note" ? " · перезвон " + relativeDay(payload.dueOn).toLowerCase() : ""));
    try {
      await api("calls", payload);
      void reload().catch(error => notify(error.message, true));
    } catch (error) {
      const at = entries.indexOf(entry);
      if (at >= 0) entries.splice(at, 1);
      renderHistory();
      result.value = submittedNote;
      status.textContent = error.message;
      save.disabled = false;
      notify(error.message, true);
    }
  });
  result.onkeydown = (event) => {
    if (mode === "note" && (event.ctrlKey || event.metaKey) && event.key === "Enter" && !save.disabled) call.requestSubmit();
  };
  const historyHeading = element("h2", "История общения", "activity-title");
  activity.append(call, historyHeading);
  const [calls, changes] = await Promise.all([
    api("contacts/" + contact.id + "/calls" + (selectedDeal ? "?deal=" + selectedDeal.id : "")),
    selectedDeal ? api("deals/" + selectedDeal.id + "/stages") : [],
  ]);
  if (current !== page) return;
  const entries = [
    ...calls.map((call) => ({
      date: call.created_at, type: outcomes[call.outcome] ? "call" : call.outcome,
      title: outcomes[call.outcome] || (call.outcome === "scheduled" ? "Перезвон назначен" : "Комментарий"),
      actor: call.actor,
      note: [selectedDeal ? (!call.title ? "До сделки" : "") : call.title, call.note, call.due_on && "Перезвон · " + dayLabel(call.due_on)].filter(Boolean).join(" · "),
    })),
    ...changes.map((change) => ({ date: change.created_at, type: "stage",
      title: stages[change.previous_stage] + " → " + stages[change.next_stage],
      note: lossReasons[change.reason] || change.reason, actor: change.actor })),
  ].sort((a, b) => Date.parse(b.date) - Date.parse(a.date));
  const filter = selectField("Тип события", { "": "Все события", call: "Звонки", scheduled: "Перезвоны", note: "Комментарии", stage: "Этапы" });
  const from = element("input");
  const until = element("input");
  from.type = until.type = "date";
  const find = searchInput("Поиск по истории");
  const timeline = element("section", undefined, "timeline");
  const order = selectField("Порядок", { recent: "Сначала новые", oldest: "Сначала старые" });
  let limit = 30;
  function renderHistory() {
    timeline.replaceChildren();
    let lastDay;
    const rows = entries.filter((entry) => {
      const day = dateValue(new Date(entry.date));
      return (!filter.value || filter.value === entry.type) && (!from.value || day >= from.value)
        && (!until.value || day <= until.value) && [entry.note, entry.title, entry.actor].join(" ").toLowerCase().includes(find.value.toLowerCase().trim());
    });
    if (order.value === "oldest") rows.reverse();
    for (const entry of rows.slice(0, limit)) {
      const when = new Date(entry.date);
      const day = dateValue(when);
      if (day !== lastDay) {
        timeline.append(element("h3", when.toLocaleDateString("ru", { dateStyle: "full" })));
        lastDay = day;
      }
      const item = element("article");
      const time = when.toLocaleTimeString("ru", { hour: "2-digit", minute: "2-digit" });
      item.append(icon({call:"phone",stage:"move",note:"note",scheduled:"calendar"}[entry.type]),
        element("strong", entry.title), element("small", [time,entry.actor].filter(Boolean).join(" · ")));
      if (entry.note) item.append(element("p", entry.note));
      if (entry.type === "note") item.classList.add("comment");
      timeline.append(item);
    }
    if (!lastDay) timeline.append(element("p", "Нет событий", "empty"));
    if (limit < rows.length) timeline.append(button("Показать ещё", () => { limit += 30; renderHistory(); }));
  }
  const filters = element("div", undefined, "history-filters");
  const reset = button("Сбросить", () => {
    from.value = until.value = filter.value = find.value = "";
    order.value = "recent";
    limit = 30;
    renderHistory();
  }, null, "plain");
  filters.oninput = () => { limit = 30; renderHistory(); };
  filters.append(find, filter, order, labeled("С", from), labeled("По", until), reset);
  activity.append(filters, timeline);
  renderHistory();
}

function showImport() {
  screen("Импорт компаний и контактов", "contacts", { view: "import" });
  const form = element("form");
  const file = element("input");
  file.type = "file";
  file.accept = ".csv,.tsv,.txt,.xlsx,.xls,.ods,.pdf,.doc,.docx,.odt,.rtf,.html,.json,.xml,.png,.jpg,.jpeg";
  const paste = element("details");
  const pasted = element("textarea");
  pasted.placeholder = "Вставьте строки таблицы с заголовками или текст с реквизитами";
  paste.append(element("summary","Или вставьте данные из буфера обмена"),labeled("Текст или таблица",pasted));
  const preview = element("button", "Проверить импорт");
  const summary = element("section");
  summary.setAttribute("aria-live", "polite");
  form.className = "panel import-start";
  const template = button("Скачать шаблон CSV", () => {
    const headers = "Компания;ИНН;КПП;ОГРН;Юридический адрес;Телефон компании;Email компании;ФИО;Должность;Телефон;Email;Комментарии";
    const link = element("a");
    link.href = URL.createObjectURL(new Blob(["\ufeff", headers], {type:"text/csv;charset=utf-8"}));
    link.download = "primestanki.csv";
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  }, null, "plain");
  form.append(labeled("Файл с данными", file), element("small", "CSV, Excel, ODS, Word, PDF, изображения и текст · до 12 МБ и 20 000 строк · CRM сама распределит ячейки по компаниям и контактам: несколько телефонов и несколько лиц из одной строки сохранятся. Компанию без названия определит по ИНН или корпоративному домену почты."), preview, template);
  const assignee = element("select");
  assignee.append(new Option(user.email,user.id));
  void run(async () => {
    const people = await api("assignees");
    for (const person of people) if (person.id !== user.id) assignee.append(new Option(person.email,person.id));
  })();
  preview.before(paste,labeled("Ответственный за новые записи",assignee));
  const review = element("section", undefined, "panel import-review");
  review.hidden = true;
  main.append(form, summary, button("К контактам", showContacts));
  form.after(review);
  let selection;
  const clearImport = () => {
    review.hidden = true;
    review.replaceChildren();
    selection = undefined;
    summary.className = "";
    summary.replaceChildren();
  };
  file.onchange = () => { pasted.value = ""; clearImport(); };
  pasted.oninput = () => { file.value = ""; clearImport(); };
  assignee.onchange = () => {
    selection = undefined;
    summary.replaceChildren();
    summary.className = "";
  };
  async function send(source, mode, mapping) {
    const headers = { "Content-Type": "text/csv" };
    if (mapping) headers["X-CRM-Import-Mapping"] = JSON.stringify(mapping);
    const params = new URLSearchParams({owner:assignee.value,source:source instanceof File ? "csv" : "document"});
    if (mode) params.set(mode,"1");
    const response = await fetch("/api/contacts/import?" + params, {
      method: "POST", headers, body: source,
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error);
    return data;
  }
  function report(data, applied) {
    summary.replaceChildren(element("h2", applied ? "Результат импорта" : "Предпросмотр"));
    summary.className = "panel";
    if (data.repeated) {
      summary.append(element("p", "Этот файл уже импортирован"));
      return;
    }
    summary.append(element("p", `Строк — ${data.rows} · Новых компаний — ${data.companies} · Совпадений по ИНН — ${data.updated} · Новых контактов — ${data.created} · Дублей контактов — ${data.duplicates} · Пропущено — ${data.skipped}`));
    if (applied) {
      directoryRequest = undefined;
      summary.append(button("Открыть справочник", () => {
        contactQuery = contactFilter = "";
        contactOffset = 0;
        directorySort = "company";
        return showContacts();
      }));
    }
    if (data.issues.length) {
      const details = element("details");
      details.append(element("summary", `Замечания по строкам (${data.issues.length})`));
      const grouped = new Map();
      for (const issue of data.issues) {
        if (!grouped.has(issue.reason)) grouped.set(issue.reason, []);
        grouped.get(issue.reason).push(issue.line);
      }
      const list = element("ol");
      for (const [reason, lines] of grouped) {
        const shown = lines.slice(0, 5).join(", ") + (lines.length > 5 ? "…" : "");
        list.append(element("li", `${reason} — строк: ${lines.length} ( ${shown} )`));
      }
      const download = button("Скачать отчёт", () => {
        const csv = ["Строка;Причина", ...data.issues.map((issue) => `${issue.line};"${issue.reason.replaceAll('"', '""')}"`)].join("\n");
        const url = URL.createObjectURL(new Blob(["\ufeff", csv], { type: "text/csv;charset=utf-8" }));
        const link = element("a");
        link.href = url;
        link.download = "crm-import-report.csv";
        link.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      });
      details.append(list, download);
      summary.append(details);
    }
    if (!applied && data.created + data.companies + data.updated + data.duplicates > 0) {
      const readyFile = selection;
      const apply = button("Импортировать", async () => {
        if (selection !== readyFile) return;
        apply.disabled = true;
        review.inert = true;
        apply.textContent = "Импортируем…";
        preview.disabled = true;
        pasted.disabled = assignee.disabled = file.disabled = true;
        try {
          report(await send(readyFile, "apply"), true);
        } finally {
          review.inert = false;
          apply.textContent = "Импортировать";
          apply.disabled = false;
          preview.disabled = false;
          pasted.disabled = assignee.disabled = file.disabled = false;
        }
      });
      apply.className = "primary";
      summary.append(apply);
    }
  }
  form.onsubmit = run(async () => {
    const source = file.files[0] || (pasted.value.trim() && new File([pasted.value], "table.txt"));
    if (!source) throw new Error("Выберите файл или вставьте текст");
    clearImport();
    preview.disabled = true;
    pasted.disabled = assignee.disabled = file.disabled = true;
    preview.textContent = "Читаем файл…";
    try {
      if (/\.csv$/i.test(source.name)) {
        selection = source;
        summary.className = "panel";
        summary.replaceChildren(element("p", "Проверяем строки…"));
        report(await send(selection), false);
        summary.scrollIntoView({block:"start"});
        return;
      }
      const ext = source.name.split(".").pop().toLowerCase();
      const response = await fetch("/api/contacts/extract?ext=" + encodeURIComponent(ext), {
        method:"POST", headers:{"Content-Type":"application/octet-stream"}, body:source,
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error);
      const reset = () => {
        selection = undefined;
        summary.replaceChildren();
        summary.className = "";
      };
      reviewTables(review, data.tables, button, reset, async (blob) => {
        reset();
        review.inert = pasted.disabled = assignee.disabled = file.disabled = preview.disabled = true;
        try {
          selection = blob;
          summary.className = "panel";
          summary.replaceChildren(element("p", "Проверяем строки…"));
          report(await send(blob), false);
          summary.scrollIntoView({block:"start"});
        } finally {
          review.inert = pasted.disabled = assignee.disabled = file.disabled = preview.disabled = false;
        }
      });
    } finally {
      preview.textContent = "Проверить импорт";
      preview.disabled = false;
      pasted.disabled = assignee.disabled = file.disabled = false;
    }
  });
}

async function showCMS() {
  screen("Управление сайтом", "cms", { view: "cms" });
  const current = page;
  if(user.role==="manager") {main.append(element("p","Управление магазином доступно администратору."));return;}
  const [settings,catalog]=await Promise.all([
    api("workspace/store"),fetch("/store/catalog.json").then(response=>{if(!response.ok)throw new Error("Каталог временно недоступен");return response.json();}),
  ]);
  if(current!==page)return;
  const home=element("section",undefined,"panel");
  home.append(element("h2","Главная страница"));
  const save=async()=>{await api("workspace/store",settings);notify("Изменения опубликованы в магазине");await showCMS();};
  home.append(inlineField("Заголовок",settings.value.title,value=>{settings.value.title=value;return save();}),inlineField("Описание",settings.value.description,value=>{settings.value.description=value;return save();},"multiline"));
  main.append(home);
  const products=element("section",undefined,"panel");
  products.append(element("h2","Каталог · "+catalog.items.length+" позиций"));
  const search=searchInput("Поиск товара по названию или артикулу");
  const list=element("div");
  const render=()=>{list.replaceChildren();for(const item of catalog.items.filter(i=>(i.name+" "+i.code).toLowerCase().includes(search.value.toLowerCase())).slice(0,40)) {
    const row=element("article",undefined,"cms-product-row");
    const heading=element("div",undefined,"toolbar");
    const toggle=button("Редактировать",()=>{editor.hidden=!editor.hidden;toggle.setAttribute("aria-expanded",String(!editor.hidden));if(!editor.hidden)name.focus();},"settings");
    toggle.setAttribute("aria-expanded","false");
    heading.append(element("strong",item.name),element("small",item.code),toggle);
    const editor=element("form",undefined,"cms-product-editor");editor.hidden=true;
    const name=element("input");name.value=item.name;name.required=true;
    name.maxLength=180;
    editor.append(labeled("Название товара",name));const inputs=[];
    for(const [key,value] of Object.entries(item.specs||{})){const field=element("input");field.value=value;field.maxLength=500;inputs.push([key,field]);editor.append(labeled(key,field));}
    const status=element("p",undefined,"inline-status");status.setAttribute("role","status");
    const submit=element("button","Опубликовать изменения");
    editor.append(status,submit,button("Отмена",()=>{editor.hidden=true;toggle.setAttribute("aria-expanded","false");toggle.focus();},null,"plain"));
    editor.onsubmit=run(async()=>{submit.disabled=true;settings.value.products[item.id]={...settings.value.products[item.id],name:name.value,specs:Object.fromEntries(inputs.map(([key,input])=>[key,input.value]))};try{await save();}catch(e){status.textContent=e.message;}finally{submit.disabled=false;}});
    row.append(heading,editor);list.append(row);
  }};search.oninput=render;render();products.append(search,list);main.append(products);
  const panel=element("section",undefined,"panel cms-panel");
  panel.append(element("p","Публичный каталог и внутренняя CRM работают как связанные пространства."),
    element("h2","Клиентский сайт"),
    element("p","Откройте интернет-магазин в отдельной вкладке."),
    button("Открыть интернет-магазин",()=>window.open("/store/","_blank","noopener"),"arrow","primary"),
    element("h2","Каталог оборудования"),
    element("p","Актуальная клиентская версия сайта собрана из проекта Client_primestanki_front."));
  main.append(panel);
}

function showSettings() {
  screen("Настройки", "settings", { view: "settings" });
  const editor = form([["email", "Email", "email"], ["password", "Временный пароль", "password"]], "Добавить сотрудника", async (input) => {
    await api("users", { role: "manager", ...input });
    showSettings();
    notify("Сотрудник создан");
  });
  editor.className = "panel";
  if (user.role === "superuser") {
    const role = selectField("Роль", { manager: "Менеджер", admin: "Администратор" });
    role.name = "role";
    editor.lastElementChild.before(labeled("Роль", role));
  }
  editor.prepend(element("h2", "Новый сотрудник"));
  main.append(element("p", "Создайте сотрудника и передайте временный пароль. При первом входе он сменит пароль на свой.", "muted settings-note"), editor);
}

try {
  user = await api("me");
} catch (error) {
  showLogin();
  if (error.message !== "Войдите в CRM") notify(error.message, true);
}
if (user) await run(showAccount)();
