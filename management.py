"""Restricted staff workspace for applications and publication."""

import base64
import binascii
import hashlib
import hmac
import json
import os
import re
import secrets
import sqlite3
import time
from collections import Counter
from contextlib import closing
from html import escape
from pathlib import Path
from tempfile import NamedTemporaryFile
from threading import Lock

from brand_guard import has_forbidden_name
from catalog_pages import BASE_SELECTOR, ROOT, SERIES_BY_ID, heading
from drawings import list_drawings
from leads import open_db
from site_data import CONTENT, validate_site_data
from tasks import STATUS, create_tables
from analytics import experiment_stats, last_month
import pricing


PASSWORD_ITERATIONS = 310000
ROLE_ADMIN = "admin"
ROLES = {ROLE_ADMIN, "content", "product", "sales"}
CRM_ROLES = {ROLE_ADMIN, "sales"}
PRICE_ROLES = {ROLE_ADMIN, "product"}
CONTENT_ROLES = {ROLE_ADMIN, "content", "product"}
CONTENT_SECTIONS = {"content": {"company", "cases", "startExperiment"},
                    "product": {"series", "stock", "demoSlots", "questionOverrides", "scoreWeights"}}
ROLE_LABELS = {ROLE_ADMIN: "Администратор", "sales": "Продажи", "product": "Каталог и цены", "content": "Контент"}
USERS_FILE = os.environ.get("STAFF_USERS_FILE", "")
PROCESS_TOKEN = secrets.token_bytes(32)
MAX_FORM = 262144
CONTENT_LOCK = Lock()


def new_user(password, role):
    if len(password) < 16 or role not in ROLES:
        raise ValueError("Use a passphrase of at least 16 characters and a supported role")
    salt = secrets.token_bytes(16)
    digest = hashlib.pbkdf2_hmac("sha256", password.encode(), salt, PASSWORD_ITERATIONS)
    return {"role": role, "salt": salt.hex(), "digest": digest.hex()}


def authenticate(header):
    if not USERS_FILE or not header.startswith("Basic ") or len(header) > 1024:
        return None
    try:
        username, password = base64.b64decode(header[6:], validate=True).decode().split(":", 1)
        if not re.fullmatch(r"[a-zA-Z0-9._-]{1,48}", username):
            return None
        path = Path(USERS_FILE).resolve()
        if ROOT in path.parents or path.stat().st_mode & 0o007:
            return None
        user = json.loads(path.read_text(encoding="utf-8")).get(username, {})
        salt = bytes.fromhex(user.get("salt", "00" * 16))
        digest = hashlib.pbkdf2_hmac("sha256", password.encode(), salt, PASSWORD_ITERATIONS)
        role = user.get("role")
        if role in ROLES and hmac.compare_digest(digest.hex(), user.get("digest", "")):
            return username, role
    except (OSError, ValueError, UnicodeError, binascii.Error, AttributeError, TypeError):
        return None
    return None


def token(user):
    return hmac.new(PROCESS_TOKEN, user[0].encode(), "sha256").hexdigest()


def audit(db, user, action, reference=""):
    db.execute("""CREATE TABLE IF NOT EXISTS staff_audit (
        created_at INTEGER NOT NULL, username TEXT NOT NULL, action TEXT NOT NULL, reference TEXT NOT NULL
    )""")
    db.execute("INSERT INTO staff_audit VALUES (?, ?, ?, ?)", (int(time.time()), user[0], action, reference))


def private_page(title, body, user, active=""):
    sections = (("crm", "/admin/crm", "Заявки", CRM_ROLES), ("prices", "/admin/prices", "Прайсы поставщиков", PRICE_ROLES),
                ("content", "/admin/content", "Данные сайта", CONTENT_ROLES))
    links = []
    for key, href, label, roles in sections:
        if user[1] in roles:
            current = ' aria-current="page"' if key == active else ""
            links.append(f'<a href="{href}"{current}>{label}</a>')
    return f"""<!doctype html><html lang="ru"><head>
      <meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
      <meta name="robots" content="noindex,nofollow"><link rel="stylesheet" href="/styles.css">
      <link rel="stylesheet" href="/assets/staff.css">
      <title>{escape(title)} — Прайм Станки</title></head>
      <body class="staff-page"><div class="staff-shell">
      <aside class="staff-sidebar"><a class="staff-brand" href="/admin/" aria-label="Рабочее место Прайм Станки"><img src="/light.svg" width="132" height="40" alt="Прайм Станки"></a>
      <nav aria-label="Рабочее место">{''.join(links)}<a href="/">Открыть сайт</a></nav>
      <p class="staff-identity">{escape(user[0])}<small>{ROLE_LABELS[user[1]]}</small></p></aside>
      <main class="staff-main">{body}</main></div></body></html>"""


def inbox(user, status_filter=""):
    if user[1] not in CRM_ROLES:
        return private_page("Рабочее место", heading("Рабочее место", "Выберите доступный раздел в меню."), user)
    with closing(open_db()) as db, db:
        create_tables(db)
        funnel = last_month(db)
        experiments = experiment_stats(db)
        try:
            items = db.execute("""SELECT reference, payload, created_at, status
                FROM leads LEFT JOIN task_status USING(reference) ORDER BY created_at DESC LIMIT 100""").fetchall()
            deliveries = db.execute("SELECT channel, status, count(*) FROM outbox GROUP BY channel, status").fetchall()
        except sqlite3.OperationalError as error:
            if "no such table" not in str(error):
                raise
            items, deliveries = [], []
    counts = Counter(json.loads(raw)["grade"] for _, raw, _, _ in items)
    body = heading("Заявки", "Паспорта задач, статусы и работа с клиентами.")
    grades = "".join(f'<div><dt>Класс {grade}</dt><dd>{counts[grade]}</dd></div>' for grade in ("A", "B", "C", "D"))
    body += f'<dl class="staff-metrics">{grades}</dl>'
    body += '<h2>Последние заявки</h2>'
    selected = " selected " if not status_filter else ""
    options = f'<option value=""{selected}>Все статусы</option>' + "".join(
        f'<option value="{key}"{" selected" if key == status_filter else ""}>{escape(label)}</option>' for key, label in STATUS.items())
    body += f'<form class="staff-inline" action="/admin/crm"><label>Статус <select name="status">{options}</select></label><button class="outline">Показать</button></form>'
    rows = []
    for reference, raw, created, status in items:
        state = status or "new"
        if status_filter and state != status_filter:
            continue
        lead = json.loads(raw)
        rows.append(f'<tr><th scope="row"><a href="/admin/task/{reference}">{escape(lead["name"])}</a>'
                    f'<small>{escape(reference.upper())}</small></th><td>{escape(created[:10])}</td>'
                    f'<td>{escape(lead["grade"])}</td><td>{escape(STATUS.get(state, STATUS["new"]))}</td></tr>')
    if rows:
        body += staff_table(("Клиент и номер", "Дата", "Класс", "Статус"), "".join(rows))
    else:
        body += '<p class="staff-muted">Заявок с выбранным статусом пока нет.</p>'
    if deliveries:
        body += "<p>Доставка: " + escape(" · ".join(f"{channel}/{status}: {count}" for channel, status, count in deliveries)) + "</p>"
    if funnel:
        captions = {
            "view": "Посетили сайт", "operation": "Выбрали операцию", "parameters": "Уточняли параметры",
            "conditions": "Уточняли условия", "shortlist": "Дошли до подборки", "compare": "Сравнили серии",
            "lead_form": "Открыли форму", "lead_sent": "Отправили заявку", "shop_checkout": "Оформили корзину",
            "shop_sent": "Отправили запрос на счёт",
        }
        entries = "".join(f"<tr><th scope=\"row\">{captions.get(event, 'Событие')}</th><td>{sessions}</td><td>{count}</td></tr>"
                          for event, sessions, count in funnel)
        body += ('<details class="catalog-detail"><summary>Воронка за 30 дней</summary>'
                 '<table class="catalog-models"><thead><tr><th>Этап</th><th>Сессии</th><th>События</th></tr></thead>'
                 f'<tbody>{entries}</tbody></table></details>')
    if experiments:
        groups = {(cohort, event): count for cohort, event, count in experiments}
        rows = "".join(
            f'<tr><th scope="row">{key.upper()}</th><td>{groups.get((key, "view"), 0)}</td>'
            f'<td>{groups.get((key, "shortlist"), 0)}</td><td>{groups.get((key, "lead_sent"), 0)}</td></tr>' for key in ("a", "b")
        )
        body += ('<details class="catalog-detail"><summary>Эксперимент первого экрана</summary><table class="catalog-models">'
                 '<thead><tr><th>Вариант</th><th>Просмотры</th><th>Подборки</th><th>Заявки</th></tr></thead>'
                 f'<tbody>{rows}</tbody></table></details>')
    return private_page("Заявки", body, user, "crm")


def staff_table(columns, rows):
    headers = "".join(f'<th scope="col">{escape(column)}</th>' for column in columns)
    return f'<div class="staff-table" tabindex="0" role="region" aria-label="Таблица"><table><thead><tr>{headers}</tr></thead><tbody>{rows}</tbody></table></div>'


def staff_task(user, reference):
    if user[1] not in {ROLE_ADMIN, "sales"}:
        return None
    with closing(open_db()) as db, db:
        create_tables(db)
        try:
            row = db.execute("""SELECT payload, created_at, status, engineer, note
                FROM leads LEFT JOIN task_status USING(reference) WHERE reference=?""", (reference,)).fetchone()
        except sqlite3.OperationalError as error:
            if "no such table" not in str(error):
                raise
            return None
        if row:
            audit(db, user, "view_task", reference)
    if not row:
        return None
    raw, created, status, engineer, note = row
    lead = json.loads(raw)
    rows = "".join(f'<div><dt>{escape(answer["question"])}</dt><dd>{escape(answer["label"])}</dd></div>' for answer in lead["passport"])
    options = "".join(f'<option value="{key}"{" selected" if key == status else ""}>{escape(label)}</option>'
                      for key, label in STATUS.items())
    attachments = "".join(f'<li><a href="/admin/task/{reference}/files/{file_id}">{escape(name)}</a></li>'
                          for file_id, name, _ in list_drawings(reference))
    return private_page("Заявка", heading("Заявка", f"{reference.upper()} · {created[:10]}") + f"""
        <p>{escape(lead["name"])} · {escape(lead["contact"])} · класс {escape(lead["grade"])}
        ({lead["score"]} баллов)</p>
        <dl class="catalog-facts">{rows}</dl>
        <ul>{attachments}</ul>
        <form class="staff-form" method="post">
          <input type="hidden" name="csrf" value="{token(user)}">
          <label>Статус <select name="status">{options}</select></label>
          <label>Инженер <input name="engineer" value="{escape(engineer or '')}" maxlength="100"></label>
          <label>Комментарий для клиента <textarea name="note" maxlength="800" rows="4">{escape(note or '')}</textarea></label>
          <button class="search-submit">Сохранить</button>
        </form>""", user, "crm")


def update_task(user, reference, data):
    if user[1] not in {ROLE_ADMIN, "sales"}:
        raise PermissionError()
    status, engineer, note = (data.get(key, [""])[0].strip() for key in ("status", "engineer", "note"))
    if status not in STATUS or len(engineer) > 100 or len(note) > 800 or has_forbidden_name(engineer + " " + note):
        raise ValueError("Проверьте статус, имя инженера и комментарий.")
    with closing(open_db()) as db, db:
        create_tables(db)
        if not db.execute("SELECT 1 FROM leads WHERE reference=?", (reference,)).fetchone():
            return False
        db.execute("""INSERT INTO task_status VALUES (?, ?, ?, ?) ON CONFLICT(reference)
                    DO UPDATE SET status=excluded.status, engineer=excluded.engineer, note=excluded.note""",
                   (reference, status, engineer, note))
        audit(db, user, "update_task", reference)
    return True


def content_form(user, message="", draft=None):
    if user[1] not in {ROLE_ADMIN, "content", "product"}:
        return None
    writable = os.environ.get("SITE_CONTENT_FILE") and ROOT not in CONTENT.resolve().parents
    source = draft if draft is not None else CONTENT.read_text(encoding="utf-8")
    if user[1] in CONTENT_SECTIONS:
        fields = json.loads(source)
        source = json.dumps({key: value for key, value in fields.items() if key in CONTENT_SECTIONS[user[1]]}, ensure_ascii=False, indent=2)
    status = f"<p>{escape(message)}</p>" if message else ""
    if not writable:
        return private_page("Данные сайта", heading("Данные сайта", "Для публикации подключите отдельный файл данных.") +
                            f'<pre class="content-source">{escape(source)}</pre>', user, "content")
    return private_page("Данные сайта", heading("Данные сайта", "Каталог, остатки и сведения о компании.") + status + f"""
      <form class="staff-form" method="post">
        <input type="hidden" name="csrf" value="{token(user)}">
        <label>Содержимое каталога <textarea class="content-source" name="content" rows="24">{escape(source)}</textarea></label>
        <button class="search-submit" name="mode" value="preview">Проверить</button>
        <button class="outline" name="mode" value="publish">Сохранить для публикации</button>
      </form>""", user, "content")


def update_content(user, data):
    if user[1] not in {ROLE_ADMIN, "content", "product"}:
        raise PermissionError()
    target = CONTENT.resolve()
    if not os.environ.get("SITE_CONTENT_FILE") or target == ROOT or ROOT in target.parents:
        raise PermissionError()
    submitted = json.loads(data.get("content", [""])[0])
    if user[1] in CONTENT_SECTIONS:
        previous = json.loads(target.read_text(encoding="utf-8"))
        if not isinstance(submitted, dict) or set(submitted) - CONTENT_SECTIONS[user[1]]:
            raise PermissionError()
        submitted = {**previous, **submitted}
    verified = validate_site_data(submitted, SERIES_BY_ID, BASE_SELECTOR)
    raw = json.dumps(verified, ensure_ascii=False, indent=2) + "\n"
    if has_forbidden_name(raw):
        raise ValueError("В данных есть запрещённое название.")
    if data.get("mode") != ["publish"]:
        return (f'Данные прошли проверку. Серий с уточнениями: {len(verified["series"])}. '
                f'Складских единиц: {len(verified["stock"])}.', raw)
    with NamedTemporaryFile(mode="w", encoding="utf-8", dir=target.parent, delete=False) as file:
        temporary = Path(file.name)
        try:
            file.write(raw)
            file.flush()
            os.fsync(file.fileno())
            temporary.replace(target)
        finally:
            temporary.unlink(missing_ok=True)
    with closing(open_db()) as db, db:
        audit(db, user, "publish_content")
    return "Данные сохранены. Сайт применит их при следующем запуске.", None


def price_index(user):
    with closing(pricing.connect()) as db:
        pricing.schema(db)
        items = db.execute("""SELECT d.id,d.supplier,d.filename,d.effective,d.kind,d.currency,d.status,
                                    (SELECT count(*) FROM price_versions v WHERE v.document=d.id AND (v.previous IS NULL OR v.minor<>v.previous)) applied
                             FROM price_documents d ORDER BY d.id DESC LIMIT 100""").fetchall()
    rows = "".join(f'<tr><th scope="row"><a href="/admin/prices/{row["id"]}">{escape(row["filename"])}</a>'
                   f'<small>{escape(row["supplier"])}</small></th><td>{row["effective"]}</td>'
                   f'<td>{"Публичный" if row["kind"] == "public" else "Закупочный"} · {row["currency"]}</td>'
                   f'<td>{PRICE_DOCUMENT_STATES[row["status"]]}</td><td>{row["applied"]}</td></tr>' for row in items)
    documents = staff_table(("Файл", "Дата прайса", "Вид", "Статус", "Изменено"), rows) if rows else '<p>Загруженных документов пока нет.</p>'
    return private_page("Прайсы поставщиков", heading("Прайсы поставщиков", "Архив документов, сопоставление кодов и история цен.") + f"""
      <section class="staff-surface"><h2>Загрузить прайс</h2>
      <form class="staff-form" method="post" action="/admin/prices/upload" enctype="multipart/form-data">
        <input type="hidden" name="csrf" value="{token(user)}">
        <div class="staff-fields">
          <label>Поставщик <input name="supplier" maxlength="80" required></label>
          <label>Действует с <input type="date" name="effective" required></label>
          <label>Вид цены <select name="kind" required><option value="">Выберите вид</option>
            <option value="public">Готовая цена для сайта</option><option value="cost">Закупочная</option></select></label>
          <label>Валюта документа <select name="currency" required><option value="">Выберите валюту</option>
            <option>RUB</option><option>USD</option><option>EUR</option><option>CNY</option></select></label>
        </div>
        <label>Документ <input type="file" name="file" accept=".csv,.tsv,.xlsx,.docx,.pdf,.txt" required></label>
        <small>CSV, TSV, XLSX, DOCX, PDF с текстом и TXT до 8 МБ.</small>
        <label class="staff-checkbox"><input type="checkbox" name="ai" value="1"> Разобрать свободный текст через Mistral</label>
        <button class="search-submit">Загрузить и проанализировать</button>
      </form></section><h2>Документы</h2>{documents}""", user, "prices")


PRICE_DOCUMENT_STATES = {"stored": "Сохранён", "ready": "Разобран", "error": "Требует внимания"}
PRICE_ROW_STATES = {
    "applied": "Опубликовано", "unchanged": "Цена совпадает", "unmapped": "Нужен код каталога",
    "conflict": "Разные цены в документе", "currency": "Валюта расходится", "stale": "Есть более свежий прайс",
    "future": "Дата ещё не наступила", "supplier_conflict": "Цена закреплена за другим поставщиком",
    "review": "Найдено ИИ · проверить", "ai_conflict": "Неоднозначный результат ИИ", "cost": "Учтена как закупочная",
}


def price_money(value, unit):
    if value is None:
        return "—"
    whole, fractional = divmod(value, 100)
    return f'{whole:,}'.replace(",", " ") + (f',{fractional:02}' if fractional else "") + f" {unit}"


def price_detail(user, document_id):
    with closing(pricing.connect()) as db:
        pricing.schema(db)
        document = db.execute("SELECT id,supplier,filename,effective,kind,currency,status,note FROM price_documents WHERE id=?",
                              (document_id,)).fetchone()
        if not document:
            return None
        items = db.execute("SELECT * FROM price_rows WHERE document=? ORDER BY line", (document_id,)).fetchall()
        versions = db.execute("SELECT * FROM price_versions WHERE document=? ORDER BY target", (document_id,)).fetchall()
    rows = []
    for item in items:
        confirmation = ""
        if item["state"] == "review" and item["target"] and document["kind"] == "public":
            confirmation = (f'<form method="post" action="/admin/prices/{document_id}">'
                            f'<input type="hidden" name="csrf" value="{token(user)}"><input type="hidden" name="line" value="{item["line"]}">'
                            '<button class="outline" name="action" value="confirm">Опубликовать строку</button></form>')
        evidence = f'<details><summary>Строка источника</summary>{escape(item["source"])}</details>' if item["state"] == "review" else ""
        rows.append(f'<tr><td>{item["line"]}</td><th scope="row">{escape(item["code"])}{evidence}</th><td>{escape(item["target"] or "—")}</td>'
                    f'<td>{price_money(item["previous"], "RUB") if document["kind"] == "public" else "—"}</td>'
                    f'<td>{price_money(item["minor"], document["currency"])}</td><td>{PRICE_ROW_STATES[item["state"]]}{confirmation}</td></tr>')
    history = "".join(f'<tr><th scope="row">{escape(row["target"])}</th><td>{price_money(row["previous"], "RUB")}</td>'
                      f'<td>{price_money(row["minor"], "RUB")}</td><td>{escape(row["username"])}</td><td>{escape(row["recorded_at"])}</td></tr>' for row in versions)
    body = heading(document["filename"], f'{document["supplier"]} · {document["effective"]} · {document["currency"]} · {PRICE_DOCUMENT_STATES[document["status"]]}')
    body += f"""<a class="outline" href="/admin/prices/{document_id}/file">Скачать оригинал</a>
      <section class="staff-surface"><h2>Сопоставление артикула</h2>
      <form class="staff-form" method="post">
        <input type="hidden" name="csrf" value="{token(user)}">
        <div class="staff-fields"><label>Код в документе <input name="code" maxlength="100" required></label>
        <label>Код серии или модели сайта <input name="target" maxlength="100" required></label></div>
        <button class="outline" name="action" value="alias">Сохранить сопоставление и обновить</button>
      </form></section>
      <form class="staff-inline" method="post"><input type="hidden" name="csrf" value="{token(user)}">
        <label class="staff-checkbox"><input type="checkbox" name="ai" value="1"> Отправить свободный текст в Mistral</label>
        <button class="outline" name="action" value="analyze">Повторить анализ</button>
      </form><p class="staff-muted">{escape(document["note"])}</p>"""
    if rows:
        body += staff_table(("Строка разбора", "Артикул", "Код сайта", "Было", "В документе", "Результат"), "".join(rows))
    if history:
        body += '<h2>История публикации</h2>' + staff_table(("Код", "Было", "Стало", "Сотрудник", "Время UTC"), history)
    return private_page("Разбор прайса", body, user, "prices")


def price_action(user, document_id, fields):
    def value(key):
        return fields.get(key, [""])[0]

    action = value("action")
    targets = pricing.targets(SERIES_BY_ID)
    if action == "alias":
        with closing(pricing.connect()) as db:
            row = db.execute("SELECT supplier FROM price_documents WHERE id=?", (document_id,)).fetchone()
        if not row:
            return False
        pricing.save_alias(row["supplier"], value("code"), value("target"), targets)
        return pricing.analyze(document_id, targets, user[0])
    if action == "analyze":
        return pricing.analyze(document_id, targets, user[0], use_ai=value("ai") == "1")
    if action == "confirm" and value("line").isdecimal() and len(value("line")) <= 5:
        pricing.confirm_ai(document_id, int(value("line")), targets, user[0])
        return True
    raise ValueError("Неизвестное действие с прайсом.")
