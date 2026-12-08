"""Published specifications, stock and company information."""

import json
import os
import re
from collections import defaultdict
from datetime import date, datetime
from pathlib import Path
from urllib.parse import urlsplit


ROOT = Path(__file__).resolve().parent
CONTENT = Path(os.environ.get("SITE_CONTENT_FILE", ROOT / "data" / "site.json"))
MATERIALS = {"steel", "stainless", "aluminum", "copper", "galvanized", "other"}
STOCK_LABELS = {"available": "Свободен", "reserved": "В резерве", "shipped": "Отгружен"}
SERIES_FIELDS = {"priceFrom", "leadDays", "limits", "included", "options", "documents", "video", "compatibleWith", "configurations", "photo"}
SERIES_ID = re.compile(r"[a-z0-9][a-z0-9-]{0,79}")
SCORE_DEFAULTS = {
    "confirmed_fit": 15, "budget_covers_price_from": 15, "site_ready": 5,
    "launch_within_three_months": 15, "show_or_reservation_request": 20, "trial_request": 20,
}


def public_url(value):
    if not isinstance(value, str) or re.search(r"[\s\\]", value):
        return False
    try:
        parts = urlsplit(value)
    except ValueError:
        return False
    return (value.startswith("/") and not value.startswith("//")) or (
        parts.scheme == "https" and bool(parts.hostname) and not parts.username
    )


def number(value, lower=1, upper=10**10):
    return type(value) in {int, float} and lower <= value <= upper


def text(value, maximum=300):
    return isinstance(value, str) and 0 < len(value.strip()) <= maximum


def validate_site_data(data, ids, selector=None):
    if not isinstance(data, dict):
        raise ValueError("SITE_CONTENT_FILE must be a JSON object")
    series = data.get("series", {})
    stock = data.get("stock", [])
    company = data.get("company", {})
    cases = data.get("cases", [])
    slots = data.get("demoSlots", [])
    questions = data.get("questionOverrides", {})
    score_weights = data.get("scoreWeights", {})
    experiment = data.get("startExperiment")
    if not isinstance(series, dict) or not isinstance(stock, list) or not isinstance(company, dict) or not isinstance(cases, list) or not isinstance(slots, list):
        raise ValueError("Invalid content sections")
    for key, fields in series.items():
        if key not in ids or not isinstance(fields, dict) or set(fields) - SERIES_FIELDS:
            raise ValueError(f"Unknown series or field: {key}")
        if "priceFrom" in fields and fields["priceFrom"] is not None and not number(fields["priceFrom"]):
            raise ValueError(f"Invalid price: {key}")
        if "leadDays" in fields and not number(fields["leadDays"], 0, 1000):
            raise ValueError(f"Invalid lead time: {key}")
        if "limits" in fields:
            limits = fields["limits"]
            if not isinstance(limits, dict) or not text(limits.get("source")):
                raise ValueError(f"Missing evidence reference: {key}")
            thickness = limits.get("materialThicknessMm", {})
            if (not isinstance(thickness, dict) or set(thickness) - MATERIALS
                    or any(not number(value, .01, 1000) for value in thickness.values())):
                raise ValueError(f"Invalid material thickness: {key}")
            bed = limits.get("workAreaMm")
            if bed is not None and (not isinstance(bed, list) or len(bed) != 2 or not all(number(n, 1, 100000) for n in bed)):
                raise ValueError(f"Invalid working area: {key}")
        for field in ("included", "options"):
            if field in fields and (not isinstance(fields[field], list) or not all(text(item) for item in fields[field])):
                raise ValueError(f"Invalid {field}: {key}")
        if "video" in fields and not public_url(fields["video"]):
            raise ValueError(f"Invalid video: {key}")
        if "photo" in fields and not public_url(fields["photo"]):
            raise ValueError(f"Invalid photo: {key}")
        documents = fields.get("documents", [])
        if (not isinstance(documents, list) or not all(isinstance(item, dict) and text(item.get("title"))
                                                       and public_url(item.get("url")) for item in documents)):
            raise ValueError(f"Invalid documents: {key}")
        compatibility = fields.get("compatibleWith", [])
        if not isinstance(compatibility, list) or not all(isinstance(item, str) and item in ids for item in compatibility):
            raise ValueError(f"Invalid compatibility: {key}")
        configurations = fields.get("configurations", [])
        if not isinstance(configurations, list) or len(configurations) > 30:
            raise ValueError(f"Invalid configurations: {key}")
        config_ids = set()
        for config in configurations:
            if (not isinstance(config, dict) or not isinstance(config.get("id"), str) or not SERIES_ID.fullmatch(config["id"])
                    or config["id"] in config_ids or not text(config.get("name"), 100)
                    or type(config.get("price")) is not int or not number(config["price"], 0)
                    or type(config.get("optional")) is not bool
                    or not number(config.get("leadDays", 0), 0, 1000)):
                raise ValueError(f"Invalid configuration: {key}")
            config_ids.add(config["id"])
        if configurations and all(config["optional"] for config in configurations):
            raise ValueError(f"Configurations must include a base package: {key}")
    unit_ids = set()
    for unit in stock:
        if (not isinstance(unit, dict) or not isinstance(unit.get("id"), str)
                or not SERIES_ID.fullmatch(unit["id"]) or unit["id"] in unit_ids
                or unit.get("seriesId") not in ids or unit.get("status") not in STOCK_LABELS
                or not text(unit.get("serial"), 80) or not text(unit.get("city"), 80)):
            raise ValueError("Invalid or duplicate stock unit")
        date.fromisoformat(unit.get("receivedAt", ""))
        for field in ("photo", "video"):
            if field in unit and not public_url(unit[field]):
                raise ValueError(f"Invalid stock media: {unit['id']}")
        unit_ids.add(unit["id"])
    for item in cases:
        if not isinstance(item, dict) or not all(text(item.get(key), 1600) for key in ("title", "material", "description")):
            raise ValueError("Invalid case")
        if "video" in item and not public_url(item["video"]):
            raise ValueError("Invalid case video")
        if "materialKey" in item and item["materialKey"] not in MATERIALS:
            raise ValueError("Invalid case material")
        if "thicknessMm" in item and not number(item["thicknessMm"], .01, 1000):
            raise ValueError("Invalid case thickness")
        if "operation" in item and (not selector or item["operation"] not in selector["ladders"]):
            raise ValueError("Invalid case operation")
    slot_ids = set()
    for slot in slots:
        if (not isinstance(slot, dict) or not isinstance(slot.get("id"), str) or not SERIES_ID.fullmatch(slot["id"])
                or slot["id"] in slot_ids or not text(slot.get("startsAt"), 40)
                or not datetime.fromisoformat(slot["startsAt"]).tzinfo):
            raise ValueError("Invalid or duplicate demo slot")
        slot_ids.add(slot["id"])
    if not isinstance(score_weights, dict) or set(score_weights) - SCORE_DEFAULTS.keys() or not all(
        type(value) is int and 0 <= value <= 40 for value in score_weights.values()
    ):
        raise ValueError("Invalid lead score weights")
    if not isinstance(questions, dict):
        raise ValueError("Invalid question overrides")
    if experiment is not None and (
        not isinstance(experiment, dict) or not isinstance(experiment.get("id"), str)
        or not SERIES_ID.fullmatch(experiment["id"])
        or not isinstance(experiment.get("titles"), list) or len(experiment["titles"]) != 2
        or not all(text(title, 100) for title in experiment["titles"])
    ):
        raise ValueError("Invalid start screen experiment")
    known_questions = {}
    if selector:
        groups = {**selector["ladders"], "conditions": selector["conditions"]}
        known_questions = {f'{op}/{step["key"]}': step for op, steps in groups.items() for step in steps}
    for key, fields in questions.items():
        if key not in known_questions or not isinstance(fields, dict) or set(fields) - {"title", "hint", "labels"}:
            raise ValueError(f"Unknown question or field: {key}")
        if any(field in fields and not text(fields[field], 160) for field in ("title", "hint")):
            raise ValueError(f"Invalid question text: {key}")
        variants = dict(known_questions[key]["values"])
        labels = fields.get("labels", {})
        if not isinstance(labels, dict) or set(labels) - variants.keys() or not all(text(value, 80) for value in labels.values()):
            raise ValueError(f"Invalid answer labels: {key}")
    for key in ("telegram", "whatsapp", "max", "privacy", "serviceMap"):
        if key in company and not public_url(company[key]):
            raise ValueError(f"Invalid company link: {key}")
    for key in ("legalName", "taxId", "phone", "email", "address", "service", "warranty"):
        if key in company and not text(company[key], 1600):
            raise ValueError(f"Invalid company value: {key}")
    return {"series": series, "stock": stock, "company": company, "cases": cases, "demoSlots": slots,
            "questionOverrides": questions, "scoreWeights": score_weights, "startExperiment": experiment}


def load_site_data(ids, selector):
    data = validate_site_data(json.loads(CONTENT.read_text(encoding="utf-8")), ids, selector)
    stock_by_series = defaultdict(list)
    for unit in data["stock"]:
        stock_by_series[unit["seriesId"]].append(unit)
    return data, stock_by_series
