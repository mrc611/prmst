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
from datetime import datetime, timezone
from uuid import uuid4
from contextlib import closing
from html import escape
from pathlib import Path
from tempfile import NamedTemporaryFile
from threading import Lock

from brand_guard import has_forbidden_name
from catalog_pages import BASE_SELECTOR, ROOT, SERIES_BY_ID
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


def staff_intro(description):
    return f'<p class="staff-intro">{escape(description)}</p>'


STAFF_ICONS = {
    "crm": '<path d="M4.75 4.25h14.5A2.75 2.75 0 0 1 22 7v10a2.75 2.75 0 0 1-2.75 2.75H4.75A2.75 2.75 0 0 1 2 17V7a2.75 2.75 0 0 1 2.75-2.75zm0 1.5c-.69 0-1.25.56-1.25 1.25v.34l8.5 5.28 8.5-5.28V7c0-.69-.56-1.25-1.25-1.25H4.75zM20.5 9.13l-7.74 4.81a1.5 1.5 0 0 1-1.52 0L3.5 9.13V17c0 .69.56 1.25 1.25 1.25h14.5c.69 0 1.25-.56 1.25-1.25V9.13z"/>',
    "refunds": '<path d="M4.25 4h15.5A2.25 2.25 0 0 1 22 6.25v11.5A2.25 2.25 0 0 1 19.75 20H4.25A2.25 2.25 0 0 1 2 17.75V6.25A2.25 2.25 0 0 1 4.25 4zm0 1.5c-.41 0-.75.34-.75.75v11.5c0 .41.34.75.75.75h15.5c.41 0 .75-.34.75-.75V6.25c0-.41-.34-.75-.75-.75H4.25zm7.75 2.25a5 5 0 1 1-4.9 6h1.56a3.5 3.5 0 1 0 .01-3.5H11v-1.5H6.25V7.5H7.7l1.3 1.5h3v-1.25z"/>',
    "prices": '<path d="M6.25 2h7.19c.6 0 1.17.24 1.59.66l6.31 6.31c.88.88.88 2.3 0 3.18l-7.19 7.19a2.25 2.25 0 0 1-3.18 0l-6.31-6.31A2.25 2.25 0 0 1 4 11.44V4.25C4 3.01 5.01 2 6.25 2zm0 1.5a.75.75 0 0 0-.75.75v7.19c0 .2.08.39.22.53l6.31 6.31c.29.29.77.29 1.06 0l7.19-7.19c.29-.29.29-.77 0-1.06l-6.31-6.31a.75.75 0 0 0-.53-.22H6.25zM8.5 5.25a2.25 2.25 0 1 1 0 4.5 2.25 2.25 0 0 1 0-4.5zm0 1.5a.75.75 0 1 0 0 1.5.75.75 0 0 0 0-1.5z"/>',
    "content": '<path d="M12 2.25c5.38 0 9.75 2.1 9.75 4.69V17c0 2.59-4.37 4.69-9.75 4.69S2.25 19.59 2.25 17V6.94c0-2.59 4.37-4.69 9.75-4.69zm0 1.5c-4.66 0-8.25 1.7-8.25 3.19s3.59 3.19 8.25 3.19 8.25-1.7 8.25-3.19S16.66 3.75 12 3.75zM3.75 9.16c1.7 1.02 4.55 1.78 8.25 1.78s6.55-.76 8.25-1.78v3.31c0 1.49-3.59 3.19-8.25 3.19s-8.25-1.7-8.25-3.19V9.16zm0 4.9c1.7 1.02 4.55 1.78 8.25 1.78s6.55-.76 8.25-1.78v2.94c0 1.49-3.59 3.19-8.25 3.19s-8.25-1.7-8.25-3.19v-2.94z"/>',
    "site": '<path d="M12 2.25c5.38 0 9.75 4.37 9.75 9.75s-4.37 9.75-9.75 9.75S2.25 17.38 2.25 12 6.62 2.25 12 2.25zm0 1.5c-1.42 0-2.74.96-3.74 2.53-.42.66-.77 1.44-1.04 2.3h9.56c-.27-.86-.62-1.64-1.04-2.3-1-1.57-2.32-2.53-3.74-2.53zM6.36 8.58A12.1 12.1 0 0 0 5.8 11h-2a8.2 8.2 0 0 1 2.56-2.42zm11.28 0A8.2 8.2 0 0 1 20.2 11h-2a12.1 12.1 0 0 0-.56-2.42zM3.8 12.5h2c.08.86.27 1.67.56 2.42a8.2 8.2 0 0 1-2.56-2.42zm14.4 0h2a8.2 8.2 0 0 1-2.56 2.42c.29-.75.48-1.56.56-2.42zm-9.98 0h7.56c-.27.86-.62 1.64-1.04 2.3-1 1.57-2.32 2.53-3.74 2.53s-2.74-.96-3.74-2.53c-.42-.66-.77-1.44-1.04-2.3zm-2.56 4.92c1.7 1.28 4.03 2.08 6.34 2.08s4.64-.8 6.34-2.08a8.2 8.2 0 0 1-1.96 1.27 8.8 8.8 0 0 1-4.38 1.06 8.8 8.8 0 0 1-4.38-1.06 8.2 8.2 0 0 1-1.96-1.27z"/>',
}

SEARCH_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12.948 3.93c3.939 0 7.133 3.193 7.133 7.133s-3.193 7.133-7.133 7.133c-1.697 0-3.256-.593-4.48-1.583L5.21 19.871A.75.75 0 0 1 4.15 18.81l3.256-3.257c-.995-1.226-1.591-2.789-1.591-4.491 0-3.939 3.193-7.133 7.133-7.133zm0 1.5c-3.111 0-5.633 2.522-5.633 5.633s2.522 5.633 5.633 5.633 5.633-2.522 5.633-5.633-2.522-5.633-5.633-5.633z"/></svg>'
MENU_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4.25 7h15.5a.75.75 0 0 1 0 1.5H4.25A.75.75 0 0 1 4.25 7zm0 4.25h15.5a.75.75 0 0 1 0 1.5H4.25a.75.75 0 0 1 0-1.5zm0 4.25h15.5a.75.75 0 0 1 0 1.5H4.25a.75.75 0 0 1 0-1.5z"/></svg>'
BELL_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M13 3.25A5.75 5.75 0 0 1 18.75 9v6A2.75 2.75 0 0 1 16 17.75H8A2.75 2.75 0 0 1 5.25 15V9A5.75 5.75 0 0 1 11 3.25h2zm0 1.5h-2A4.25 4.25 0 0 0 6.75 9v6A1.25 1.25 0 0 0 8 16.25h8A1.25 1.25 0 0 0 17.25 15V9A4.25 4.25 0 0 0 13 4.75zm1 14.5a.75.75 0 1 1 0 1.5h-4a.75.75 0 1 1 0-1.5h4z"/></svg>'
CHAT_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M11.999 3.9c4.771 0 8.669 3.508 8.669 7.877s-3.898 7.877-8.669 7.877a9.35 9.35 0 0 1-3.669-.747l.245.098-3.944 1.058a.75.75 0 0 1-.938-.821l.02-.098.878-3.278-.146-.224c-.669-1.077-1.053-2.287-1.109-3.549l-.007-.316c0-4.369 3.898-7.877 8.669-7.877zm0 1.5c-3.976 0-7.169 2.873-7.169 6.377 0 1.259.413 2.465 1.179 3.5a.75.75 0 0 1 .122.641l-.634 2.361 2.933-.786a.75.75 0 0 1 .394.001l.094.033a7.85 7.85 0 0 0 3.081.627c3.976 0 7.169-2.873 7.169-6.377S15.975 5.4 11.999 5.4z"/></svg>'


def private_page(title, body, user, active="", query=""):
    sections = (("crm", "/admin/crm", "Заявки", CRM_ROLES), ("refunds", "/admin/refunds", "Возвраты", CRM_ROLES),
                ("prices", "/admin/prices", "Прайсы поставщиков", PRICE_ROLES),
                ("content", "/admin/content", "Данные сайта", CONTENT_ROLES))
    links = []
    for key, href, label, roles in sections:
        if user[1] in roles:
            current = ' aria-current="page"' if key == active else ""
            icon = f'<svg viewBox="0 0 24 24" aria-hidden="true">{STAFF_ICONS[key]}</svg>'
            links.append(f'<a class="staff-nav-link" href="{href}"{current}>{icon}<span>{label}</span></a>')
    links.append(f'<div class="staff-nav-sep" aria-hidden="true"></div>'
                 f'<a class="staff-nav-link" href="/" target="_blank" rel="noopener">'
                 f'<svg viewBox="0 0 24 24" aria-hidden="true">{STAFF_ICONS["site"]}</svg><span>Открыть сайт</span></a>')
    initial = escape(user[0][:1].upper())
    role_label = ROLE_LABELS[user[1]]
    user_name = escape(user[0])
    can_crm = user[1] in CRM_ROLES
    toolbar_links = ""
    if can_crm:
        toolbar_links = (f'<a class="staff-icon" href="/admin/crm" aria-label="Новые заявки" title="Новые заявки">{BELL_ICON}</a>'
                         f'<a class="staff-icon" href="/admin/refunds" aria-label="Возвраты и обращения" title="Возвраты и обращения">{CHAT_ICON}</a>')
    if active == "refunds":
        search = (f'<form class="staff-search" action="/admin/refunds" method="get" role="search">'
                  f'{SEARCH_ICON}<input type="search" name="q" value="{escape(query)}" maxlength="80" '
                  'placeholder="Поиск возвратов…" aria-label="Поиск возвратов"></form>')
    elif active in {"prices", "content"}:
        search = ""
    else:
        search = (f'<form class="staff-search" action="/admin/crm" method="get" role="search">'
                  f'{SEARCH_ICON}<input type="search" name="q" value="{escape(query)}" maxlength="80" '
                  'placeholder="Поиск по заявкам…" aria-label="Поиск по заявкам"></form>')
    if active == "prices":
        create = '<a class="staff-create" href="#upload">Загрузить</a>'
    elif active == "content":
        create = ""
    else:
        create = ('<a class="staff-create" href="/podbor" target="_blank" rel="noopener" '
                  'title="Создать подбор на сайте">Создать</a>')
    return f"""<!doctype html><html lang="ru"><head>
      <meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
      <meta name="robots" content="noindex,nofollow">
      <link rel="stylesheet" href="/assets/staff.css">
      <link rel="stylesheet" href="/assets/motion.css">
      <script defer src="/assets/motion.js"></script>
      <title>{escape(title)} — Прайм Станки</title></head>
      <body class="staff-page">
      <a class="staff-skip" href="#staff-content">Перейти к содержанию</a>
      <div class="staff-app">
        <aside class="staff-sidebar" id="staff-sidebar">
          <a class="staff-brand" href="/admin/" aria-label="Рабочее место Прайм Станки">
            <img src="/light.svg" width="128" height="49" alt="Прайм Станки">
          </a>
          <nav class="staff-nav" aria-label="Рабочее место">
            <div class="staff-nav-label">Рабочее место</div>
            {''.join(links)}
          </nav>
          <div class="staff-user">
            <span class="staff-avatar" aria-hidden="true">{initial}</span>
            <span class="staff-user-name">{user_name}<small>{role_label}</small></span>
          </div>
        </aside>
        <button class="staff-scrim" type="button" aria-label="Закрыть меню" tabindex="-1"></button>
        <div class="staff-shell">
          <header class="staff-topbar">
            <button class="staff-menu" type="button" aria-label="Открыть меню" aria-controls="staff-sidebar"
              aria-expanded="false">{MENU_ICON}</button>
            <h1 class="staff-title">{escape(title)}</h1>
            {search or '<span class="staff-topbar-spacer" aria-hidden="true"></span>'}
            <div class="staff-top-actions">
              {create}
              {toolbar_links}
              <span class="staff-avatar staff-avatar-lg" title="{user_name} · {role_label}" aria-hidden="true">{initial}</span>
            </div>
          </header>
          <main class="staff-main" id="staff-content">{body}</main>
        </div>
      </div>
      <script>
      (function () {{
        var body = document.body;
        var menu = document.querySelector('.staff-menu');
        var scrim = document.querySelector('.staff-scrim');
        function close() {{
          body.classList.remove('staff-nav-open');
          if (menu) menu.setAttribute('aria-expanded', 'false');
        }}
        if (menu) menu.addEventListener('click', function () {{
          var open = body.classList.toggle('staff-nav-open');
          menu.setAttribute('aria-expanded', open ? 'true' : 'false');
        }});
        if (scrim) scrim.addEventListener('click', close);
        document.addEventListener('keydown', function (event) {{
          if (event.key === 'Escape') close();
        }});
      }})();
      </script>
      </body></html>"""


def inbox(user, status_filter="", query=""):
    if user[1] not in CRM_ROLES:
        return private_page("Рабочее место", staff_intro("Выберите доступный раздел в меню."), user)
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
    needle = query.strip().lower()[:80]
    counts = Counter(json.loads(raw)["grade"] for _, raw, _, _ in items)
    # build tabs
    tabs = []
    for key, label in (("", "Все"), *STATUS.items()):
        active = key == (status_filter or "")
        aria = ' aria-current="page"' if active else ""
        tabs.append(f'<a class="staff-tab{" is-active" if active else ""}" '
                    f'href="/admin/crm?status={escape(key)}&q={escape(query)}"{aria}>{escape(label)}</a>')
    tabs_html = "".join(tabs)
    # rows
    rows = []
    for reference, raw, created, status in items:
        state = status or "new"
        if status_filter and state != status_filter:
            continue
        lead = json.loads(raw)
        if needle and needle not in f'{reference} {raw}'.lower():
            continue
        rows.append(f'<tr><th scope="row"><a href="/admin/task/{reference}">{escape(lead["name"])}</a>'
                    f'<small>{escape(reference.upper())}</small></th><td>{escape(created[:10])}</td>'
                    f'<td>{escape(lead["grade"])}</td><td>{escape(STATUS.get(state, STATUS["new"]))}</td></tr>')
    if rows:
        table_html = staff_table(("Клиент и номер", "Дата", "Класс", "Статус"), "".join(rows))
    elif needle:
        table_html = f'<p class="staff-muted">По запросу «{escape(query.strip()[:80])}» заявок не найдено.</p>'
    else:
        table_html = '<p class="staff-muted">Заявок с выбранным статусом пока нет.</p>'
    if deliveries:
        channels = {"crm": "CRM", "email": "Почта", "telegram": "Telegram"}
        states = {"pending": "в очереди", "sent": "отправлено", "error": "ошибка"}
        summary = " · ".join(
            f'{channels.get(channel, channel)} — {count} {states.get(status, status)}'
            for channel, status, count in deliveries)
        delivery_html = f'<p class="staff-muted" style="margin-top:16px">Доставка уведомлений: {escape(summary)}.</p>'
    else:
        delivery_html = ""
    # analytics
    analytics_html = ""
    if funnel:
        captions = {
            "view": "Посетили сайт", "operation": "Выбрали операцию", "parameters": "Уточняли параметры",
            "conditions": "Уточняли условия", "shortlist": "Дошли до подборки", "compare": "Сравнили серии",
            "lead_form": "Открыли форму", "lead_sent": "Отправили заявку", "shop_checkout": "Оформили корзину",
            "shop_sent": "Отправили запрос на счёт",
        }
        entries = "".join(f"<tr><th scope=\"row\">{captions.get(event, 'Событие')}</th><td>{sessions}</td><td>{count}</td></tr>"
                          for event, sessions, count in funnel)
        analytics_html += ('<details class="catalog-detail"><summary>Воронка за 30 дней</summary>'
                           '<table class="catalog-models"><thead><tr><th>Этап</th><th>Сессии</th><th>События</th></tr></thead>'
                           f'<tbody>{entries}</tbody></table></details>')
    if experiments:
        groups = {(cohort, event): count for cohort, event, count in experiments}
        rows = "".join(
            f'<tr><th scope="row">{key.upper()}</th><td>{groups.get((key, "view"), 0)}</td>'
            f'<td>{groups.get((key, "shortlist"), 0)}</td><td>{groups.get((key, "lead_sent"), 0)}</td></tr>' for key in ("a", "b")
        )
        analytics_html += ('<details class="catalog-detail"><summary>Эксперимент первого экрана</summary><table class="catalog-models">'
                           '<thead><tr><th>Вариант</th><th>Просмотры</th><th>Подборки</th><th>Заявки</th></tr></thead>'
                           f'<tbody>{rows}</tbody></table></details>')
    op_options = "".join(f'<option value="{escape(key)}">{escape(value)}</option>' for key, value in OPERATIONS.items())
    grades = "".join(f'<div><dt>Класс {grade}</dt><dd>{counts[grade]}</dd></div>' for grade in ("A", "B", "C", "D"))
    body = f"""<section class="cabinet-screen cabinet-screen--top" data-reveal>
      <p class="cabinet-section-label">Рабочее место</p>
      <h1 class="cabinet-hero-title">Заявки и клиенты</h1>
      <p class="cabinet-hero-sub">Паспорта задач, статусы и работа с клиентами в одном месте.</p>
      <dl class="staff-metrics" style="margin-top:48px">{grades}</dl>
    </section>
    <section class="cabinet-screen" data-reveal>
      <p class="cabinet-section-label">Создание</p>
      <h2 style="font-size:clamp(24px,3vw,40px);font-weight:600;margin:0 0 24px">Новая заявка</h2>
      <details class="staff-surface" open>
        <summary>Создать заявку вручную</summary>
        <form class="staff-form" method="post" action="/admin/crm">
          <input type="hidden" name="csrf" value="{token(user)}">
          <input type="hidden" name="action" value="create">
          <div class="staff-fields">
            <label>Имя клиента <input name="name" maxlength="80" required></label>
            <label>Контакт <input name="contact" maxlength="160" required placeholder="+7... / email / @username"></label>
            <label>Операция <select name="operation">{op_options}</select></label>
            <label>Класс <select name="grade">
              <option value="C">C — средний</option>
              <option value="A">A — высокий</option>
              <option value="B">B — выше среднего</option>
              <option value="D">D — низкий</option>
            </select></label>
          </div>
          <label>Комментарий <textarea name="note" rows="3" maxlength="800"></textarea></label>
          <button class="search-submit">Создать заявку</button>
        </form>
      </details>
    </section>
    <section class="cabinet-screen" data-reveal>
      <p class="cabinet-section-label">Заявки</p>
      <div class="staff-toolbar">
        <nav class="staff-tabs" aria-label="Фильтр заявок">{tabs_html}</nav>
        <form class="staff-mini-search" action="/admin/crm" method="get" role="search">
          <input type="hidden" name="status" value="{escape(status_filter)}">
          {SEARCH_ICON}
          <input type="search" name="q" value="{escape(query)}" placeholder="Поиск заявок"
                 aria-label="Поиск заявок" maxlength="80">
        </form>
      </div>
      {table_html}
      {delivery_html}
    </section>
"""
    if analytics_html:
        body += f'<section class="cabinet-screen" data-reveal><p class="cabinet-section-label">Аналитика</p>{analytics_html}</section>'
    return private_page("Заявки", body, user, "crm", query)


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
    return private_page("Заявка", staff_intro(f"{reference.upper()} · {created[:10]}") + f"""
        <section class="cabinet-screen cabinet-screen--top" data-reveal>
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
        </form>
        </section>""", user, "crm")



REFUND_TONES = {
    "Succeeded": "green",
    "In progress": "yellow",
    "Closed": "gray",
}

REFUND_ROWS = (
    ("Dynamic UIDesign Kit", "UI Design Kit", "Succeeded", "$102.50", "22 Apr, 11:45 AM", "Nina Brooks"),
    ("3D Asset Collection", "Illustration", "In progress", "$88.45", "20 Apr, 9:12 AM", "Finn Wilder"),
    ("Creative 3D Design Toolbox", "UI Design Kit", "Succeeded", "$102.50", "17 Apr, 11:22 AM", "Jasper Lane"),
    ("3D Illustration Essentials", "Illustration", "Closed", "$88.45", "15 Apr, 9:12 AM", "Zara Quinn"),
    ("Dynamic UIDesign Kit", "UI Design Kit", "In progress", "$102.50", "15 Apr, 11:45 AM", "Nina Brooks"),
    ("3D Asset Collection", "Illustration", "Closed", "$55.12", "12 Apr, 9:12 AM", "Finn Wilder"),
    ("Creative 3D Design Toolbox", "UI Design Kit", "Succeeded", "$434.20", "10 Apr, 9:45 AM", "Jasper Lane"),
)


def refunds(user, tab="open", query=""):
    """Refund requests in the Core 2.0 / ui8 visual language."""
    if user[1] not in CRM_ROLES:
        return private_page("Возвраты", staff_intro("Недостаточно прав."), user)

    current = "closed" if tab == "closed" else "open"
    needle = query.strip().lower()[:80]
    matched = [row for row in REFUND_ROWS if not needle or needle in " ".join((*row[:3], *row[5:])).lower()]
    visible = [row for row in matched if (row[2] == "Closed") == (current == "closed")]
    open_count = sum(1 for row in REFUND_ROWS if row[2] != "Closed")

    tabs = []
    for key, label in (("open", "Open requests"), ("closed", "Closed request")):
        active = key == current
        aria = ' aria-current="page"' if active else ""
        count = f'<span class="staff-tab-count">{open_count}</span>' if key == "open" else ""
        tabs.append(f'<a class="staff-tab{" is-active" if active else ""}" '
                    f'href="/admin/refunds?tab={key}"{aria}>{label}{count}</a>')

    rows_html = []
    for (product, kind, status, price, moment, customer) in visible:
        tone = REFUND_TONES[status]
        initial = escape(customer[:1])
        rows_html.append(f"""
        <tr>
          <td class="staff-check-cell">
            <label class="staff-check">
              <input type="checkbox" aria-label="Select {escape(product)}">
              <span aria-hidden="true"></span>
            </label>
          </td>
          <td>
            <div class="staff-product">
              <span class="staff-product-name">{escape(product)}</span>
              <span class="staff-product-type">{escape(kind)}</span>
            </div>
          </td>
          <td><span class="staff-status staff-status--{tone}">{escape(status)}</span></td>
          <td><span class="staff-price">{escape(price)}</span></td>
          <td><span class="staff-time">{escape(moment)}</span></td>
          <td>
            <div class="staff-customer">
              <span class="staff-avatar staff-avatar-xs" aria-hidden="true">{initial}</span>
              <span>{escape(customer)}</span>
            </div>
          </td>
        </tr>""")

    if rows_html:
        table_body = "".join(rows_html)
    else:
        table_body = '<tr><td colspan="6"><div class="staff-empty">No requests found in this tab.</div></td></tr>'

    body = f"""
    <section class="cabinet-screen cabinet-screen--top" data-reveal>
    <div class="staff-toolbar">
      <nav class="staff-tabs" aria-label="Filter requests">{''.join(tabs)}</nav>
      <form class="staff-mini-search" action="/admin/refunds" method="get" role="search">
        <input type="hidden" name="tab" value="{current}">
        {SEARCH_ICON}
        <input type="search" name="q" value="{escape(query)}" placeholder="Search requests"
               aria-label="Search requests" maxlength="80">
      </form>
    </div>
    <div class="staff-table staff-refunds-table" tabindex="0" role="region" aria-label="Table of refunds">
      <table>
        <thead><tr>
          <th scope="col" class="staff-check-cell">
            <label class="staff-check staff-check-all">
              <input type="checkbox" aria-label="Select all refunds">
              <span aria-hidden="true"></span>
            </label>
          </th>
          <th scope="col">Product</th>
          <th scope="col">Status</th>
          <th scope="col">Price</th>
          <th scope="col">Time</th>
          <th scope="col">Customer</th>
        </tr></thead>
        <tbody>{table_body}</tbody>
      </table>
    </div>
    <div class="staff-table-foot">
      <span>Showing {len(visible)} of {len(REFUND_ROWS)}</span>
      <span class="staff-demo-note">Demo data · actions are not saved</span>
    </div>
    </section>
    """
    return private_page("Refunds", body, user, "refunds", query)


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


OPERATIONS = {
    "sheet": "Резка листового металла",
    "tube": "Резка трубы и профиля",
    "bend": "Гибка металла",
    "turn": "Токарная обработка",
    "mill": "Фрезерная обработка",
    "weld": "Сварка или лазерная очистка",
    "punch": "Координатная пробивка",
    "parts": "Расходные материалы и запчасти",
    "consultation": "Консультация",
}


def create_lead(user, data):
    if user[1] not in CRM_ROLES:
        raise PermissionError()
    name = (data.get("name", [""])[0] or "").strip()[:80]
    contact = (data.get("contact", [""])[0] or "").strip()[:160]
    grade = (data.get("grade", ["C"])[0] or "C").strip()
    if grade not in ("A", "B", "C", "D"):
        grade = "C"
    note = (data.get("note", [""])[0] or "").strip()[:800]
    op = (data.get("operation", ["consultation"])[0] or "consultation").strip()
    if op not in OPERATIONS:
        op = "consultation"
    if len(name) < 2:
        raise ValueError("Укажите имя (не короче 2 символов).")
    digits = re.sub(r"\D", "", contact)
    phone = bool(re.fullmatch(r"\+?[0-9() .-]+", contact)) and 7 <= len(digits) <= 15
    email = bool(re.fullmatch(r"[^\s@]+@[^\s@.]+(?:\.[^\s@.]+)+", contact))
    messenger = bool(re.fullmatch(r"@[A-Za-z0-9_]{5,32}", contact))
    if not (phone or email or messenger):
        raise ValueError("Укажите действующий телефон, e-mail или @username.")
    request_id = str(uuid4())
    payload = {
        "action": "quote",
        "name": name,
        "contact": contact,
        "consent": True,
        "privacyUrl": os.environ.get("LEADS_PRIVACY_URL", "/privacy"),
        "operation": op,
        "passport": [
            {"question": "Источник", "label": "Создано в админке"},
            {"question": "Операция", "label": OPERATIONS.get(op, op)},
            {"question": "Комментарий", "label": note or "—"},
        ],
        "series": None,
        "priceFrom": None,
        "utm": {},
        "score": 0,
        "grade": grade,
        "scoreReasons": [],
    }
    raw = json.dumps(payload, ensure_ascii=False, sort_keys=True)
    created = datetime.now(timezone.utc).isoformat()
    reference = uuid4().hex[:16]
    with closing(open_db()) as db, db:
        create_tables(db)
        db.execute("""CREATE TABLE IF NOT EXISTS leads (
            request_id TEXT PRIMARY KEY, reference TEXT NOT NULL UNIQUE,
            created_at TEXT NOT NULL, payload TEXT NOT NULL
        )""")
        db.execute("INSERT INTO leads VALUES (?, ?, ?, ?)", (request_id, reference, created, raw))
        db.execute("INSERT INTO task_status VALUES (?, ?, ?, ?)", (reference, "new", "", note))
        audit(db, user, "create_lead", reference)
    return reference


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
        return private_page("Данные сайта", staff_intro("Для публикации подключите отдельный файл данных.") +
                            f'<section class="cabinet-screen cabinet-screen--top" data-reveal><pre class="content-source">{escape(source)}</pre></section>', user, "content")
    return private_page("Данные сайта", staff_intro("Каталог, остатки и сведения о компании.") + status + f"""
      <section class="cabinet-screen cabinet-screen--top" data-reveal>
      <form class="staff-form" method="post">
        <input type="hidden" name="csrf" value="{token(user)}">
        <label>Содержимое каталога <textarea class="content-source" name="content" rows="24">{escape(source)}</textarea></label>
        <button class="search-submit" name="mode" value="preview">Проверить</button>
        <button class="outline" name="mode" value="publish">Сохранить для публикации</button>
      </form>
      </section>""", user, "content")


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


def price_index(user, status_filter="", query=""):
    with closing(pricing.connect()) as db:
        pricing.schema(db)
        items = db.execute("""SELECT d.id,d.supplier,d.filename,d.effective,d.kind,d.currency,d.status,
                                    (SELECT count(*) FROM price_versions v WHERE v.document=d.id AND (v.previous IS NULL OR v.minor<>v.previous)) applied
                             FROM price_documents d ORDER BY d.id DESC LIMIT 100""").fetchall()
    needle = query.strip().lower()[:80]
    matched = [row for row in items if not needle or needle in f'{row["filename"]} {row["supplier"]}'.lower()]
    if status_filter:
        matched = [row for row in matched if row["status"] == status_filter]
    rows = "".join(f'<tr><th scope="row"><a href="/admin/prices/{row["id"]}">{escape(row["filename"])}</a>'
                   f'<small>{escape(row["supplier"])}</small></th><td>{row["effective"]}</td>'
                   f'<td>{"Публичный" if row["kind"] == "public" else "Закупочный"} · {row["currency"]}</td>'
                   f'<td>{PRICE_DOCUMENT_STATES[row["status"]]}</td><td>{row["applied"]}</td></tr>' for row in matched)
    documents = staff_table(("Файл", "Дата прайса", "Вид", "Статус", "Изменено"), rows) if rows else '<p class="staff-muted">Загруженных документов пока нет.</p>'

    tabs = []
    for key, label in (("", "Все"), *PRICE_DOCUMENT_STATES.items()):
        active = key == (status_filter or "")
        aria = ' aria-current="page"' if active else ""
        tabs.append(f'<a class="staff-tab{" is-active" if active else ""}" '
                    f'href="/admin/prices?status={escape(key)}&q={escape(query)}"{aria}>{escape(label)}</a>')
    toolbar = f"""<div class="staff-toolbar">
      <nav class="staff-tabs" aria-label="Фильтр документов">{''.join(tabs)}</nav>
      <form class="staff-mini-search" action="/admin/prices" method="get" role="search">
        <input type="hidden" name="status" value="{escape(status_filter)}">
        {SEARCH_ICON}
        <input type="search" name="q" value="{escape(query)}" placeholder="Поиск документов"
               aria-label="Поиск документов" maxlength="80">
      </form>
    </div>"""

    return private_page("Прайсы поставщиков", staff_intro("Архив документов, сопоставление кодов и история цен.") + f"""
      <section class="cabinet-screen cabinet-screen--top" data-reveal>
      <section class="staff-surface" id="upload"><h2>Загрузить прайс</h2>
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
      </form></section>
      <h2>Документы</h2>
      {toolbar}
      {documents}
      </section>""", user, "prices", query)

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
    body = (f'<p class="staff-doc-title">{escape(document["filename"])}</p>'
            + staff_intro(f'{document["supplier"]} · {document["effective"]} · {document["currency"]} · {PRICE_DOCUMENT_STATES[document["status"]]}'))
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
