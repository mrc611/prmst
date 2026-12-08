"""Validate, score and persist incoming equipment requests."""

import json
import os
import re
import sqlite3
from pricing import effective_series, public_prices
from contextlib import closing
from datetime import datetime, timezone
from pathlib import Path
from uuid import UUID, uuid4

from catalog_pages import PUBLISHED, ROOT, SELECTOR, SERIES, STOCK_BY_SERIES
from outbox import enqueue
from site_data import SCORE_DEFAULTS


_db_path = os.environ.get("LEADS_DB", "")
DB = Path(_db_path).resolve() if _db_path else None
PRIVACY_URL = os.environ.get("LEADS_PRIVACY_URL", "").strip()
if DB and (DB == ROOT or ROOT in DB.parents):
    raise ValueError("LEADS_DB must be outside the application directory")
if PRIVACY_URL and not re.fullmatch(r"/(?![/\\])[^\s\\]*|https://[^/\s\\]+(?:/[^\s\\]*)?", PRIVACY_URL):
    raise ValueError("LEADS_PRIVACY_URL must be an HTTPS URL or a site path")

ENABLED = bool(DB and PRIVACY_URL)
SCORE_WEIGHTS = {**SCORE_DEFAULTS, **PUBLISHED["scoreWeights"]}
ACTIONS = {"quote", "demo", "engineer", "trial", "reserve", "order"}
UTM_FIELDS = ("utm_source", "utm_medium", "utm_campaign", "utm_content", "utm_term")
BUDGET = {"b3": 3000000, "b8": 8000000, "b15": 15000000, "b30": 30000000}
PARTS = {item["id"]: item for item in SERIES["parts"]}


class LeadError(ValueError):
    pass


def field(data, key, limit):
    value = data.get(key, "")
    if not isinstance(value, str) or len(value) > limit:
        raise LeadError("Проверьте длину полей заявки.")
    return value.strip()


def validate_passport(data):
    op = field(data, "operation", 12)
    if op not in SELECTOR["ladders"]:
        raise LeadError("Выберите направление подбора.")
    steps = SELECTOR["ladders"][op]
    if op != "parts":
        steps = steps + SELECTOR["conditions"]
    answers = data.get("answers")
    if not isinstance(answers, list) or len(answers) > len(steps):
        raise LeadError("Проверьте параметры задачи.")
    passport = []
    for step, answer in zip(steps, answers):
        labels = dict(step["values"])
        if not isinstance(answer, str) or answer not in labels:
            raise LeadError("В паспорте есть неизвестный ответ.")
        passport.append({"key": step["key"], "value": answer, "label": labels[answer], "question": step["title"]})
    series_id = field(data, "series", 80)
    series = next((item for item in SERIES[op] if item["id"] == series_id), None)
    if series_id and not series:
        raise LeadError("Эта серия отсутствует в выбранном направлении.")
    if series:
        series = effective_series(series, public_prices())
    selected = {"id": series_id, "name": series["name"]} if series else None
    return op, passport, selected, series


def confirmed_fit(op, series, answers):
    if not series or op not in {"sheet", "weld"} or not answers.get("material"):
        return False
    limits = series.get("limits", {})
    maximum = limits.get("materialThicknessMm", {}).get(answers["material"])
    thickness = answers.get("thickness", "")
    if maximum is None or thickness in {"t30", "wmore"} or not thickness[1:].isdecimal() or maximum < int(thickness[1:]):
        return False
    if op == "weld":
        return answers.get("task") == series.get("role") and answers.get("mode") != "auto"
    area = limits.get("workAreaMm")
    required = {"std": (1500, 3000), "big": (2000, 6000)}.get(answers.get("format"))
    if not area or not required or not all(a >= b for a, b in zip(sorted(area), required)):
        return False
    return ((answers.get("automation") != "cabin" or series.get("cabin") or series.get("table") == "cabin")
            and (answers.get("automation") != "table" or series.get("table") == "swap"))


def score_lead(op, action, series, answers):
    matches = []
    if confirmed_fit(op, series, answers):
        matches.append("confirmed_fit")
    maximum = BUDGET.get(answers.get("budget"))
    if maximum and series and series.get("priceFrom") is not None:
        if series["priceFrom"] <= maximum:
            matches.append("budget_covers_price_from")
    if answers.get("site") == "ready":
        matches.append("site_ready")
    if answers.get("start") in {"s1", "s3"}:
        matches.append("launch_within_three_months")
    if action in {"demo", "reserve"}:
        matches.append("show_or_reservation_request")
    if action == "trial":
        matches.append("trial_request")
    reasons = {name: SCORE_WEIGHTS[name] for name in matches if SCORE_WEIGHTS[name]}
    score = sum(reasons.values())
    return score, "A" if score >= 70 else "B" if score >= 40 else "C" if score >= 15 else "D", reasons


def order_lines(data):
    order = data.get("order")
    if not isinstance(order, list) or not 1 <= len(order) <= 25:
        raise LeadError("Добавьте расходники или запчасти в корзину.")
    lines = []
    seen = set()
    prices = public_prices()
    for line in order:
        if not isinstance(line, dict):
            raise LeadError("Проверьте корзину.")
        article, quantity = line.get("article"), line.get("quantity")
        if (not isinstance(article, str) or article not in PARTS or article in seen
                or type(quantity) is not int or not 1 <= quantity <= 500):
            raise LeadError("Проверьте позицию и количество в корзине.")
        seen.add(article)
        item = effective_series(PARTS[article], prices)
        lines.append({"article": article, "quantity": quantity, "name": item["name"], "priceFrom": item["priceFrom"]})
    return lines


def series_order(data, series):
    """One order line for a machine series; defaults to a single unit."""
    if not series:
        raise LeadError("Выберите оборудование для заказа.")
    quantity = data.get("quantity", 1)
    if type(quantity) is not int or not 1 <= quantity <= 50:
        raise LeadError("Проверьте количество оборудования в заказе.")
    return [{
        "article": series["id"], "quantity": quantity, "name": series["name"],
        "priceFrom": series.get("priceFrom"),
    }]


def configured_price(data, series):
    base = field(data, "config", 80)
    if not base:
        return None
    available = {config["id"]: config for config in (series or {}).get("configurations", [])}
    extras = data.get("extras", [])
    if (base not in available or available[base]["optional"] or not isinstance(extras, list) or len(extras) > 29
            or any(not isinstance(key, str) or key not in available or not available[key]["optional"] for key in extras)
            or len(extras) != len(set(extras))):
        raise LeadError("Выбранная комплектация недоступна. Откройте карточку серии заново.")
    lines = [available[key] for key in [base, *extras]]
    return {
        "names": [line["name"] for line in lines],
        "price": sum(line["price"] for line in lines),
        "leadDays": max(line.get("leadDays", 0) for line in lines),
    }


def demo_slots():
    if not PUBLISHED["demoSlots"]:
        return []
    with closing(open_db()) as db, db:
        db.execute("CREATE TABLE IF NOT EXISTS demo_bookings (slot_id TEXT PRIMARY KEY, reference TEXT NOT NULL UNIQUE)")
        booked = {row[0] for row in db.execute("SELECT slot_id FROM demo_bookings")}
    now = datetime.now(timezone.utc)
    return [slot for slot in PUBLISHED["demoSlots"] if slot["id"] not in booked and datetime.fromisoformat(slot["startsAt"]) > now]


def build_lead(data):
    if not isinstance(data, dict):
        raise LeadError("Проверьте поля заявки.")
    if data.get("website"):
        raise LeadError("Не удалось принять заявку.")
    action = field(data, "action", 12)
    if action not in ACTIONS:
        raise LeadError("Выберите тип заявки.")
    name = field(data, "name", 80)
    if len(name) < 2:
        raise LeadError("Укажите имя.")
    contact = field(data, "contact", 160)
    digits = re.sub(r"\D", "", contact)
    phone = re.fullmatch(r"\+?[0-9() .-]+", contact) and 7 <= len(digits) <= 15
    email = re.fullmatch(r"[^\s@]+@[^\s@.]+(?:\.[^\s@.]+)+", contact)
    messenger = re.fullmatch(r"@[A-Za-z0-9_]{5,32}", contact)
    if not (phone or email or messenger):
        raise LeadError("Укажите действующий телефон, e-mail или имя в Telegram в формате @username.")
    if data.get("consent") is not True:
        raise LeadError("Подтвердите согласие на обработку контактных данных.")
    try:
        request_id = str(UUID(field(data, "requestId", 36), version=4))
        if request_id != data.get("requestId"):
            raise ValueError()
    except ValueError:
        raise LeadError("Обновите страницу и отправьте заявку ещё раз.") from None
    op, passport, selected, series = validate_passport(data)
    if action == "order" and op != "parts" and not series:
        raise LeadError("Выберите оборудование для заказа.")
    utm_source = data.get("utm", {})
    if not isinstance(utm_source, dict):
        raise LeadError("Проверьте данные заявки.")
    utm = {key: field(utm_source, key, 200) for key in UTM_FIELDS if key in utm_source}
    answers = {item["key"]: item["value"] for item in passport}
    score, grade, reasons = score_lead(op, action, series, answers)
    payload = {
        "action": action, "name": name, "contact": contact,
        "consent": True, "privacyUrl": PRIVACY_URL,
        "operation": op, "passport": passport, "series": selected, "priceFrom": series.get("priceFrom") if series else None,
        "utm": utm, "score": score, "grade": grade, "scoreReasons": reasons,
    }
    if action == "demo":
        slot_id = field(data, "slot", 80)
        if slot_id:
            slot = next((slot for slot in PUBLISHED["demoSlots"] if slot["id"] == slot_id), None)
            if not slot:
                raise LeadError("Выберите другое время видеопоказа.")
            payload["slot"] = slot
    if action == "trial":
        payload["materialNote"] = field(data, "materialNote", 300)
        if not payload["materialNote"]:
            raise LeadError("Укажите материал и размеры заготовки.")
    if action == "reserve":
        unit_id = field(data, "stockUnit", 80)
        unit = next((unit for unit in STOCK_BY_SERIES.get(series["id"], []) if unit["id"] == unit_id and unit["status"] == "available"), None) if series else None
        if unit_id and not unit:
            raise LeadError("Единица уже недоступна для брони.")
        if unit:
            payload["stockUnit"] = {"id": unit_id, "serial": unit["serial"]}
    if action == "order":
        payload["order"] = order_lines(data) if op == "parts" else series_order(data, series)
    if action == "quote":
        configuration = configured_price(data, series)
        if configuration:
            payload["configuration"] = configuration
    return request_id, payload


def open_db():
    DB.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
    fd = os.open(DB, os.O_CREAT | os.O_WRONLY, 0o600)
    try:
        if os.fstat(fd).st_mode & 0o007:
            raise PermissionError("The leads database must not be accessible to other users")
    finally:
        os.close(fd)
    return sqlite3.connect(DB, timeout=5)


def save_lead(request_id, payload):
    raw = json.dumps(payload, ensure_ascii=False, sort_keys=True)
    created = datetime.now(timezone.utc).isoformat()
    reference = uuid4().hex[:16]
    with closing(open_db()) as db, db:
        db.execute("""CREATE TABLE IF NOT EXISTS leads (
            request_id TEXT PRIMARY KEY, reference TEXT NOT NULL UNIQUE,
            created_at TEXT NOT NULL, payload TEXT NOT NULL
        )""")
        db.execute(
            "INSERT INTO leads VALUES (?, ?, ?, ?) ON CONFLICT(request_id) DO NOTHING",
            (request_id, reference, created, raw),
        )
        stored_reference, stored_payload = db.execute(
            "SELECT reference, payload FROM leads WHERE request_id = ?", (request_id,)
        ).fetchone()
        if stored_payload != raw:
            raise LeadError("Данные заявки изменились. Отправьте форму ещё раз.")
        if "slot" in payload:
            db.execute("CREATE TABLE IF NOT EXISTS demo_bookings (slot_id TEXT PRIMARY KEY, reference TEXT NOT NULL UNIQUE)")
            slot_id = payload["slot"]["id"]
            booking = db.execute("SELECT reference FROM demo_bookings WHERE slot_id=?", (slot_id,)).fetchone()
            if booking and booking[0] != stored_reference:
                raise LeadError("Это время уже занято. Выберите другое.")
            if not booking:
                if datetime.fromisoformat(payload["slot"]["startsAt"]) <= datetime.now(timezone.utc):
                    raise LeadError("Это время уже прошло. Выберите другое.")
                db.execute("INSERT INTO demo_bookings VALUES (?, ?)", (slot_id, stored_reference))
        enqueue(db, stored_reference, payload)
    return stored_reference
