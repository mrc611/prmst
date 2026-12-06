"""Send stored applications to the configured CRM and high-priority alerts."""

import json
import os
import re
import smtplib
import sqlite3
import ssl
import time
from contextlib import closing
from datetime import datetime, time as wall_time, timedelta, timezone
from email.message import EmailMessage
from threading import Thread
from urllib.parse import urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener
from zoneinfo import ZoneInfo


BITRIX = os.environ.get("BITRIX_WEBHOOK_URL", "").rstrip("/")
AMO = os.environ.get("AMO_ACCOUNT_URL", "").rstrip("/")
AMO_TOKEN = os.environ.get("AMO_ACCESS_TOKEN", "")
AMO_PASSPORT_FIELD = os.environ.get("AMO_PASSPORT_FIELD_ID", "")
TELEGRAM_TOKEN = os.environ.get("TELEGRAM_BOT_TOKEN", "")
TELEGRAM_CHAT = os.environ.get("TELEGRAM_ALERT_CHAT_ID", "")
CRM = "bitrix" if BITRIX else "amo" if AMO and AMO_TOKEN and AMO_PASSPORT_FIELD.isdecimal() else ""
TELEGRAM = bool(TELEGRAM_CHAT and re.fullmatch(r"[0-9]+:[A-Za-z0-9_-]+", TELEGRAM_TOKEN))
MAIL_HOST = os.environ.get("SMTP_HOST", "")
MAIL_PORT = int(os.environ.get("SMTP_PORT", "465"))
MAIL_FROM = os.environ.get("SMTP_FROM", "")
MAIL_USER = os.environ.get("SMTP_USER", "")
MAIL_PASSWORD = os.environ.get("SMTP_PASSWORD", "")
MAIL = bool(MAIL_HOST and MAIL_FROM and (not MAIL_USER or MAIL_PASSWORD))
_timezone = os.environ.get("SLA_TIMEZONE")
SLA_ZONE = ZoneInfo(_timezone) if _timezone else None
SLA_START = int(os.environ.get("SLA_START_HOUR", "9"))
SLA_END = int(os.environ.get("SLA_END_HOUR", "18"))
if not 0 <= SLA_START < SLA_END <= 23:
    raise ValueError("Invalid working hours")


class NoRedirects(HTTPRedirectHandler):
    def redirect_request(self, *_):
        return None


HTTPS = build_opener(NoRedirects())


def create_outbox(db):
    db.execute("""CREATE TABLE IF NOT EXISTS outbox (
        reference TEXT NOT NULL, channel TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'pending',
        attempts INTEGER NOT NULL DEFAULT 0, next_attempt INTEGER NOT NULL DEFAULT 0,
        remote_id TEXT, PRIMARY KEY (reference, channel)
    )""")


def enqueue(db, reference, payload):
    create_outbox(db)
    channels = ["crm"]
    if payload["grade"] == "A":
        channels.append("telegram")
    if contact_kind(payload["contact"]) == "EMAIL" and (payload["action"] == "quote" or payload["grade"] in {"C", "D"}):
        channels.append("mail")
    db.executemany("INSERT OR IGNORE INTO outbox(reference, channel) VALUES (?, ?)",
                   [(reference, channel) for channel in channels])


def deliver_json(url, payload, headers=None):
    parsed = urlsplit(url)
    if parsed.scheme != "https" or not parsed.hostname or parsed.username or parsed.fragment:
        raise ValueError("Invalid integration address")
    request = Request(url, method="POST", data=json.dumps(payload, ensure_ascii=False).encode(), headers={
        "Content-Type": "application/json; charset=utf-8", **(headers or {})
    })
    with HTTPS.open(request, timeout=7) as reply:
        result = json.loads(reply.read(1_000_000))
    if isinstance(result, dict) and (result.get("error") or result.get("ok") is False):
        raise ValueError("Integration rejected the request")
    return result


def passport_summary(reference, payload):
    lines = [f"Прайм Станки · {reference}", f'Класс {payload["grade"]} · {payload["score"]} баллов',
             f'Контакт: {payload["name"]} · {payload["contact"]}', f'Действие: {payload["action"]}']
    if payload.get("series"):
        lines.append("Серия: " + payload["series"]["name"])
    if payload.get("slot"):
        lines.append("Видеопоказ: " + payload["slot"]["startsAt"])
    if payload.get("stockUnit"):
        lines.append("Серийный номер: " + payload["stockUnit"]["serial"])
    if payload.get("materialNote"):
        lines.append("Заготовка: " + payload["materialNote"])
    lines.extend(f'{item["article"]} · {item["name"]} · {item["quantity"]} шт.' for item in payload.get("order", []))
    lines.extend(item["question"] + ": " + item["label"] for item in payload["passport"])
    lines.extend(f"{key}: {value}" for key, value in payload.get("utm", {}).items() if value)
    return "\n".join(lines)


def contact_kind(contact):
    return "EMAIL" if "@" in contact and not contact.startswith("@") else "PHONE" if not contact.startswith("@") else ""


def send_crm(reference, payload):
    contact = payload["contact"]
    kind = contact_kind(contact)
    low = payload["grade"] == "D"
    title = f'Прайм Станки · {payload["grade"]} · {reference}'
    summary = passport_summary(reference, payload)
    if CRM == "bitrix":
        fields = {"COMMENTS": summary, "SOURCE_ID": "WEB",
                  **{key.upper(): value for key, value in payload.get("utm", {}).items()}}
        if low:
            fields["NAME"] = payload["name"]
            if kind:
                fields[kind] = [{"VALUE": contact, "VALUE_TYPE": "WORK"}]
        else:
            fields["TITLE"] = title
        method = "crm.contact.add.json" if low else "crm.deal.add.json"
        result = deliver_json(BITRIX + "/" + method, {"FIELDS": fields})
        return str(result["result"])
    headers = {"Authorization": "Bearer " + AMO_TOKEN}
    field_values = ([{"field_code": kind, "values": [{"value": contact}]}] if kind else [])
    customer = {"name": payload["name"], "custom_fields_values": field_values}
    if low:
        result = deliver_json(AMO + "/api/v4/contacts", [customer], headers)
        return str(result["_embedded"]["contacts"][0]["id"])
    result = deliver_json(AMO + "/api/v4/leads/complex", [{
        "name": title, "request_id": reference,
        "_embedded": {"contacts": [customer], "tags": [{"name": "Прайм Станки " + payload["grade"]}]},
        "custom_fields_values": [{"field_id": int(AMO_PASSPORT_FIELD), "values": [{"value": summary}]}],
    }], headers)
    return str(result[0]["id"])


def send_alert(reference, payload, site_origin, overdue=False):
    title = f'Прайм Станки · просрочена реакция на заявку {payload["grade"]}' if overdue else "Прайм Станки · заявка A"
    data = deliver_json(f"https://api.telegram.org/bot{TELEGRAM_TOKEN}/sendMessage", {
        "chat_id": TELEGRAM_CHAT,
        "text": f'{title}\n№ {reference} · {payload["score"]} баллов\n{site_origin}/admin/',
        "link_preview_options": {"is_disabled": True},
    })
    return str(data["result"]["message_id"])


def send_mail(reference, payload, site_origin):
    from passport_pdf import passport_pdf
    from tasks import new_access

    owner_url = site_origin + new_access(reference)
    operations = {
        "sheet": "Резка листового металла", "tube": "Резка трубы и профиля", "bend": "Гибка металла",
        "turn": "Токарная обработка", "mill": "Фрезерная обработка", "weld": "Сварка или очистка",
        "punch": "Пробивка отверстий", "parts": "Расходники и запчасти",
    }
    message = EmailMessage()
    message["From"] = MAIL_FROM
    message["To"] = payload["contact"]
    message["Subject"] = f"Прайм Станки · паспорт задачи № {reference}"
    message.set_content(
        "Заявка получена. Паспорт задачи приложен к письму.\n\n"
        "Открыть задачу и проверить статус: " + owner_url +
        "\n\n" + "Персональная ссылка действует 24 часа."
    )
    document = passport_pdf(reference, payload, operations[payload["operation"]], time.strftime("%Y-%m-%d"))
    message.add_attachment(document, maintype="application", subtype="pdf", filename=f"prime-task-{reference}.pdf")
    context = ssl.create_default_context()
    if MAIL_PORT == 465:
        connection = smtplib.SMTP_SSL(MAIL_HOST, MAIL_PORT, timeout=7, context=context)
    else:
        connection = smtplib.SMTP(MAIL_HOST, MAIL_PORT, timeout=7)
    with connection as client:
        if MAIL_PORT != 465:
            client.starttls(context=context)
        if MAIL_USER:
            client.login(MAIL_USER, MAIL_PASSWORD)
        errors = client.send_message(message)
        if errors:
            raise ValueError("Mail delivery was rejected")
    return "accepted"


def working_minutes(created, now):
    start = datetime.fromisoformat(created).astimezone(SLA_ZONE)
    end = now.astimezone(SLA_ZONE)
    day, minutes = start.date(), 0
    while day <= end.date():
        if day.weekday() < 5:
            opening = datetime.combine(day, wall_time(SLA_START), SLA_ZONE)
            closing_time = datetime.combine(day, wall_time(SLA_END), SLA_ZONE)
            interval = min(end, closing_time) - max(start, opening)
            minutes += max(0, interval.total_seconds() / 60)
        day += timedelta(days=1)
    return minutes


def check_due_tasks(db_factory):
    from tasks import create_tables

    while True:
        try:
            now = datetime.now(timezone.utc)
            cutoff = (now - timedelta(days=30)).isoformat()
            with closing(db_factory()) as db, db:
                create_outbox(db)
                create_tables(db)
                candidates = db.execute("""SELECT l.reference, l.created_at, l.payload FROM leads l
                    LEFT JOIN task_status s ON s.reference=l.reference
                    WHERE l.created_at>=? AND (s.status IS NULL OR s.status='new')
                      AND NOT EXISTS (SELECT 1 FROM outbox o WHERE o.reference=l.reference AND o.channel='sla')""",
                                        (cutoff,)).fetchall()
                for reference, created, raw in candidates:
                    grade = json.loads(raw)["grade"]
                    deadline = {"A": 15, "B": (SLA_END - SLA_START) * 60}.get(grade)
                    if deadline and working_minutes(created, now) >= deadline:
                        db.execute("INSERT OR IGNORE INTO outbox(reference, channel) VALUES (?, 'sla')", (reference,))
        except (sqlite3.Error, OSError):
            pass
        time.sleep(60)


def consume(db_factory, channel, sender):
    while True:
        job = None
        try:
            with closing(db_factory()) as db, db:
                create_outbox(db)
                now = int(time.time())
                db.execute("BEGIN IMMEDIATE")
                job = db.execute("""SELECT o.reference, o.attempts, l.payload FROM outbox o
                    JOIN leads l ON l.reference = o.reference
                    WHERE channel = ? AND status IN ('pending', 'sending') AND next_attempt <= ?
                    ORDER BY next_attempt, l.created_at LIMIT 1""", (channel, now)).fetchone()
                if job:
                    db.execute("UPDATE outbox SET status='sending', next_attempt=? WHERE reference=? AND channel=?",
                               (now + 90, job[0], channel))
            if job:
                reference, attempts, raw = job
                try:
                    remote_id = sender(reference, json.loads(raw))
                    values = ("sent", 0, remote_id)
                except (OSError, ValueError, KeyError, TypeError, IndexError):
                    delay = min(3600, 10 * 2 ** min(attempts, 9))
                    values = ("pending", int(time.time()) + delay, None)
                with closing(db_factory()) as db, db:
                    db.execute("""UPDATE outbox SET status=?, next_attempt=?, remote_id=?, attempts=attempts+1
                               WHERE reference=? AND channel=?""", (*values, reference, channel))
        except (sqlite3.Error, OSError):
            job = None
        if not job:
            time.sleep(3)


def start_delivery(db_factory, site_origin):
    jobs = []
    if CRM:
        jobs.append(("crm", send_crm))
    if TELEGRAM:
        jobs.append(("telegram", lambda reference, payload: send_alert(reference, payload, site_origin)))
        if SLA_ZONE:
            jobs.append(("sla", lambda reference, payload: send_alert(reference, payload, site_origin, overdue=True)))
            Thread(target=check_due_tasks, args=(db_factory,), daemon=True).start()
    if MAIL:
        jobs.append(("mail", lambda reference, payload: send_mail(reference, payload, site_origin)))
    for channel, sender in jobs:
        Thread(target=consume, args=(db_factory, channel, sender), daemon=True).start()
