"""Expiring access links and a private page for a submitted equipment task."""

import hashlib
import json
import re
import secrets
import time
from contextlib import closing
from html import escape
from urllib.parse import quote

from catalog_pages import heading, page
from leads import open_db
from drawings import ENABLED as DRAWINGS_ENABLED, list_drawings


OWNER_LINK_AGE = 86400
SESSION_AGE = 7 * 86400
REFERENCE = r"[0-9a-f]{16}"
TOKEN = re.compile(r"[A-Za-z0-9_-]{43}")
STATUS = {"new": "Заявка получена", "in_progress": "Инженер уточняет задачу", "quoted": "Расчёт подготовлен", "completed": "Работа завершена"}
CHECKLIST = {
    "specification": "Подготовить чертёж или описание детали",
    "site": "Проверить место установки и подключение",
    "schedule": "Согласовать срок запуска",
}
ACTION_LABELS = {
    "quote": "Запрос расчёта", "demo": "Запрос видеопоказа", "engineer": "Связь с инженером",
    "trial": "Запрос пробной обработки", "reserve": "Запрос брони", "order": "Заказ расходников и запчастей",
}


def create_tables(db):
    db.execute("""CREATE TABLE IF NOT EXISTS task_access (
        token_hash TEXT PRIMARY KEY, reference TEXT NOT NULL,
        kind TEXT NOT NULL, expires_at INTEGER NOT NULL
    )""")
    db.execute("CREATE INDEX IF NOT EXISTS task_access_reference ON task_access(reference, kind)")
    db.execute("""CREATE TABLE IF NOT EXISTS task_status (
        reference TEXT PRIMARY KEY, status TEXT NOT NULL DEFAULT 'new',
        engineer TEXT NOT NULL DEFAULT '', note TEXT NOT NULL DEFAULT ''
    )""")
    db.execute("""CREATE TABLE IF NOT EXISTS task_checklist (
        reference TEXT NOT NULL, item TEXT NOT NULL, PRIMARY KEY (reference, item)
    )""")


def token_hash(token):
    return hashlib.sha256(token.encode()).hexdigest()


def insert_token(db, reference, kind, expiry):
    token = secrets.token_urlsafe(32)
    db.execute("INSERT INTO task_access VALUES (?, ?, ?, ?)", (token_hash(token), reference, kind, expiry))
    return token


def task_path(reference):
    return f"/task/{reference}/"


def new_access(reference, reader=False):
    now = int(time.time())
    kind = "reader_entry" if reader else "owner_entry"
    expiry = now + (SESSION_AGE if reader else OWNER_LINK_AGE)
    with closing(open_db()) as db, db:
        create_tables(db)
        db.execute("DELETE FROM task_access WHERE expires_at <= ?", (now,))
        token = insert_token(db, reference, kind, expiry)
    return task_path(reference) + "?access=" + quote(token)


def redeem(reference, access):
    if not TOKEN.fullmatch(access or ""):
        return None
    now = int(time.time())
    digest = token_hash(access)
    with closing(open_db()) as db, db:
        create_tables(db)
        db.execute("BEGIN IMMEDIATE")
        row = db.execute(
            """SELECT kind, expires_at FROM task_access
               WHERE token_hash = ? AND reference = ? AND expires_at > ? AND kind IN ('owner_entry', 'reader_entry')""",
            (digest, reference, now),
        ).fetchone()
        if not row:
            return None
        kind, expires = row
        if kind == "owner_entry":
            db.execute("DELETE FROM task_access WHERE token_hash = ?", (digest,))
        session_age = SESSION_AGE if kind == "owner_entry" else min(expires - now, SESSION_AGE)
        role = "owner" if kind == "owner_entry" else "reader"
        token = insert_token(db, reference, role, now + session_age)
    return token, session_age


def authorized_task(reference, session):
    if not TOKEN.fullmatch(session or ""):
        return None
    with closing(open_db()) as db, db:
        create_tables(db)
        row = db.execute(
            """SELECT a.kind, l.payload, l.created_at, s.status, s.engineer, s.note
               FROM task_access AS a JOIN leads AS l ON l.reference = a.reference
               LEFT JOIN task_status AS s ON s.reference = l.reference
               WHERE a.token_hash = ? AND a.reference = ? AND a.expires_at > ?
                 AND a.kind IN ('owner', 'reader')""",
            (token_hash(session), reference, int(time.time())),
        ).fetchone()
    if not row:
        return None
    kind, raw, created, status, engineer, note = row
    return kind, json.loads(raw), created, status or "new", engineer or "", note or ""


def revoke_readers(reference):
    with closing(open_db()) as db, db:
        create_tables(db)
        db.execute("DELETE FROM task_access WHERE reference = ? AND kind IN ('reader_entry', 'reader')", (reference,))


def checklist_items(reference):
    with closing(open_db()) as db, db:
        create_tables(db)
        return {row[0] for row in db.execute("SELECT item FROM task_checklist WHERE reference=?", (reference,))}


def update_checklist(reference, items):
    if not set(items) <= CHECKLIST.keys():
        raise ValueError("Неизвестный пункт списка.")
    with closing(open_db()) as db, db:
        create_tables(db)
        db.execute("DELETE FROM task_checklist WHERE reference=?", (reference,))
        db.executemany("INSERT INTO task_checklist VALUES (?, ?)", [(reference, item) for item in set(items)])


def task_page(reference, record, operation, shared_url=None, revoked=False):
    role, payload, _created, status, engineer, note = record
    path = task_path(reference)
    summary = STATUS.get(status, STATUS["new"])
    info = [(item["question"], item["label"]) for item in payload["passport"]]
    info.insert(0, ("Направление", operation))
    if payload.get("series"):
        info.insert(1, ("Серия", payload["series"]["name"]))
    if payload.get("priceFrom") is not None:
        info.append(("Ориентир цены", f'от {payload["priceFrom"]:,.0f} ₽'.replace(",", " ")))
    if payload.get("configuration"):
        config = payload["configuration"]
        info.append(("Комплектация", ", ".join(config["names"])))
        info.append(("Стоимость комплектации", f'{config["price"]:,.0f} ₽'.replace(",", " ")))
        if config["leadDays"]:
            info.append(("Ориентир по сроку", f'{config["leadDays"]:g} дн.'))
    if payload.get("slot"):
        info.append(("Время видеопоказа", payload["slot"]["startsAt"].replace("T", " ")))
    if payload.get("stockUnit"):
        info.append(("Серийный номер", payload["stockUnit"]["serial"]))
    for line in payload.get("order", []):
        info.append((line["name"], f'{line["quantity"]} шт.'))
    rows = "".join(f"<div><dt>{escape(label)}</dt><dd>{escape(value)}</dd></div>" for label, value in info)
    detail = f"<p>Инженер: {escape(engineer)}</p>" if engineer else ""
    if note:
        detail += f"<p>{escape(note)}</p>"
    actions = f'<a class="outline" href="{path}passport.pdf">Скачать паспорт PDF</a>'
    if role == "owner":
        actions += (f'<form method="post" action="{path}share"><button class="outline">Создать ссылку для коллеги</button></form>'
                    f'<form method="post" action="{path}revoke"><button class="plain">Отозвать ссылки коллег</button></form>')
        if payload.get("order") and payload.get("operation") == "parts":
            order = {item["article"]: item["quantity"] for item in payload["order"]}
            actions += (
                f'<a class="outline" href="/parts/" data-repeat-order="{escape(json.dumps(order))}">Повторить заказ</a>'
                '<script defer src="/assets/task.js"></script>'
            )
        if payload["action"] == "trial" and DRAWINGS_ENABLED:
            available = "".join(f'<li><a href="{path}files/{file_id}">{escape(name)}</a></li>'
                                for file_id, name, _ in list_drawings(reference))
            detail += (
                f'<section class="catalog-detail"><h2>Чертежи</h2><ul>{available}</ul>'
                f'<form data-drawing-upload="{path}files" class="staff-form">'
                '<label>Файл DXF, DWG, STEP или PDF <input name="drawing" type="file" '
                'accept=".dxf,.dwg,.step,.stp,.pdf" required></label>'
                '<button class="outline">Загрузить чертёж</button><p role="status"></p></form>'
                '<script defer src="/assets/task.js"></script></section>'
            )
    done = checklist_items(reference)
    if role == "owner":
        checks = "".join(
            f'<label class="config-option"><input type="checkbox" name="item" value="{key}"'
            f'{" checked" if key in done else ""}> {escape(label)}</label>' for key, label in CHECKLIST.items()
        )
        checklist = (
            f'<details class="catalog-detail"><summary>Подготовка к запуску</summary><form class="staff-form" '
            f'method="post" action="{path}checklist">{checks}<button class="outline">Сохранить список</button></form></details>'
        )
    else:
        checks = "".join(f'<li>{escape(label)} · {"готово" if key in done else "предстоит"}</li>' for key, label in CHECKLIST.items())
        checklist = f'<details class="catalog-detail"><summary>Подготовка к запуску</summary><ul>{checks}</ul></details>'
    notice = ""
    if shared_url:
        notice = (
            '<p>Ссылка только для чтения действует неделю. Контактные данные в ней скрыты.</p>'
            f'<label>Ссылка для коллеги <input class="task-share" value="{escape(shared_url)}" readonly></label>'
        )
    elif revoked:
        notice = "<p>Доступ по ссылкам коллег отозван.</p>"
    action_label = ACTION_LABELS.get(payload["action"], "Заявка")
    if payload["action"] == "order" and payload.get("operation") != "parts":
        action_label = "Заказ оборудования"
    body = (
        heading("Паспорт задачи", f"№ {reference.upper()} · {summary}")
        + f'<p>{escape(action_label)}</p>{detail}'
        + f'<dl class="catalog-facts">{rows}</dl><div class="task-actions">{actions}</div>{notice}{checklist}'
    )
    return page("Паспорт задачи", "Состояние и параметры задачи", path, body)


def denied_page():
    return page("Открыть задачу", "Доступ по ссылке", "/",
                heading("Задача недоступна", "Ссылка может быть использована, отозвана или просрочена.")
                + '<a href="/" class="outline">Перейти к подбору</a>')
