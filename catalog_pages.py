"""Server-rendered catalog and shared website chrome."""

import json
import hashlib
import os
from copy import deepcopy
from html import escape
from pathlib import Path
from urllib.parse import urlsplit

from brand_guard import has_forbidden_name
from pricing import effective_series, public_prices
from site_data import STOCK_LABELS, load_site_data


ROOT = Path(__file__).resolve().parent
SITE_ORIGIN = os.environ.get("SITE_ORIGIN", "https://primestanki.ru").rstrip("/")
origin = urlsplit(SITE_ORIGIN)
if origin.scheme not in {"https", "http"} or not origin.netloc or origin.path or origin.query or origin.fragment:
    raise ValueError("SITE_ORIGIN must be the public site origin without a path")

CATEGORIES = json.loads((ROOT / "data" / "catalog.json").read_text(encoding="utf-8"))
CANONICAL_BY_OP = {
    "sheet": "lazernaya-rezka-lista",
    "tube": "dlya-rezki-trub-i-profilya",
    "bend": "gibochnye-stanki",
    "turn": "tokarnoe-oborudovanie",
    "mill": "frezernye-stanki-po-metallu",
    "weld": "lazernaya-svarka-i-ochistka",
    "punch": "probivnye-pressy",
    "parts": "raskhodnye-materialy-dlya-metalloobrabatyvayushchikh-stankov",
}

def browser_data(filename, variable):
    """Read the JSON value shared with the browser's classic script."""
    script = (ROOT / "assets" / filename).read_text(encoding="utf-8")
    return json.loads(script.split(f"window.{variable} = ", 1)[1].strip().removesuffix(";"))


SERIES = browser_data("series.js", "primeSeries")
SERIES_BY_ID = {item["id"]: item for items in SERIES.values() for item in items}
OP_BY_SERIES = {item["id"]: op for op, items in SERIES.items() for item in items}
BASE_SELECTOR = browser_data("selector-data.js", "primeSelector")
PUBLISHED, STOCK_BY_SERIES = load_site_data(SERIES_BY_ID, BASE_SELECTOR)
if has_forbidden_name(json.dumps(PUBLISHED, ensure_ascii=False)):
    raise ValueError("SITE_CONTENT_FILE contains a forbidden name")
for key, item in SERIES_BY_ID.items():
    item.update(PUBLISHED["series"].get(key, {}))
    item["available"] = sum(unit["status"] == "available" for unit in STOCK_BY_SERIES[key])
SELECTOR = deepcopy(BASE_SELECTOR)
for op, steps in {**SELECTOR["ladders"], "conditions": SELECTOR["conditions"]}.items():
    for step in steps:
        patch = PUBLISHED["questionOverrides"].get(f'{op}/{step["key"]}', {})
        labels = patch.get("labels", {})
        step.update({key: value for key, value in patch.items() if key != "labels"})
        step["values"] = [[key, labels.get(key, label)] for key, label in step["values"]]
TABLE_LABELS = {
    "single": "Один рабочий стол",
    "cabin": "Защитная кабина",
    "swap": "Смена палет",
    "wide": "Широкоформатная обработка",
}
ROLE_LABELS = {"weld": "Лазерная сварка", "clean": "Лазерная очистка"}
MATERIAL_LABELS = {
    "steel": "Сталь", "stainless": "Нержавеющая сталь", "aluminum": "Алюминий",
    "copper": "Медь и латунь", "galvanized": "Оцинковка", "other": "Другой материал",
}
FORMS_AVAILABLE = bool(os.environ.get("LEADS_DB") and os.environ.get("LEADS_PRIVACY_URL"))


def case_id(item):
    source = item["title"] + "\n" + item["material"]
    return "case-" + hashlib.sha256(source.encode()).hexdigest()[:12]


def evidence_data():
    return [
        {"href": "/cases/#" + case_id(item), "title": item["title"], "operation": item.get("operation"),
         "material": item.get("materialKey"), "thicknessMm": item.get("thicknessMm")}
        for item in PUBLISHED["cases"]
    ]


def selector_series():
    prices = public_prices()
    return {
        op: [
            {**item, "limits": {key: value for key, value in item.get("limits", {}).items() if key != "source"}}
            for item in (effective_series(base, prices) for base in items)
        ]
        for op, items in SERIES.items()
    }


def category_path(slug):
    return f"/catalog/{slug}/"


def series_path(item):
    return category_path(item["category"]) + item["id"] + "/"


def selector_metadata(op, noindex):
    canonical = category_path(CANONICAL_BY_OP[op]) if op in CANONICAL_BY_OP else "/"
    link = f'<link rel="canonical" href="{escape(SITE_ORIGIN + canonical)}">'
    robots = '\n  <meta name="robots" content="noindex,follow">' if noindex else ""
    return link + robots


def schema(kind, **fields):
    data = json.dumps({"@context": "https://schema.org", "@type": kind, **fields}, ensure_ascii=False)
    return '<script type="application/ld+json">' + data.replace("<", r"\u003c") + "</script>"


def site_header(active):
    links = (
        ("selector", "/", "Подбор"),
        ("catalog", "/catalog/", "Каталог"),
        ("stock", "/stock/", "На складе"),
    )
    nav_links = []
    for key, path, label in links:
        current = ' aria-current="true"' if key == active else ""
        nav_links.append(f'<a class="motion-nav-link" href="{path}"{current}>{label}</a>')
    utility = (
        '<button type="button" data-open="help">Помощь</button>'
        '<button type="button" data-open="tasks">Мои задачи</button>'
        if active == "selector" else
        '<a href="/?panel=help">Помощь</a>'
        '<a href="/?panel=tasks">Мои задачи</a>'
    )
    about_current = ' aria-current="page"' if active == "about" else ""
    utility += f'<a href="/about/"{about_current}>О нас</a>'
    phone = PUBLISHED["company"].get("phone", "")
    digits = "".join(char for char in phone if char in "+0123456789")
    call = f'<a class="header-phone" href="tel:{escape(digits)}">{escape(phone)}</a>' if digits else ""
    if os.environ.get("PRIME_PREVIEW_MODE") == "1":
        call = '<a class="header-phone preview-mode" href="/preview-info/">Локальное превью</a>'
    return f"""<header class="topbar">
      <a class="brand" href="/" aria-label="Прайм Станки — главная"><img src="/dark.svg" alt="" width="149" height="45"></a>
      <div class="site-nav-slot" data-nav-section="{active}">
      <div class="framer-nav-host" data-framer-nav inert></div>
      <details class="motion-nav">
        <summary class="motion-nav-toggle">
          <span class="motion-nav-open">Меню</span>
          <span class="motion-nav-close">Закрыть</span>
        </summary>
        <nav class="motion-nav-panel" aria-label="Основная навигация">
          <div class="motion-nav-links">{''.join(nav_links)}</div>
          <div class="motion-nav-utility">{utility}</div>
        </nav>
      </details>
      </div>
      {call}
    </header>"""


def page(title, description, path, body, structured_data=""):
    active_section = {"/stock/": "stock", "/about/": "about"}.get(path, "catalog")
    return f"""<!doctype html>
<html lang="ru">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>{escape(title)} — Прайм Станки</title>
  <meta name="description" content="{escape(description)}">
  <meta property="og:title" content="{escape(title)} — Прайм Станки">
  <meta property="og:description" content="{escape(description)}">
  <meta property="og:url" content="{escape(SITE_ORIGIN + path)}">
  <link rel="canonical" href="{escape(SITE_ORIGIN + path)}">
  <link rel="icon" href="/Vector.svg" type="image/svg+xml">
  <link rel="stylesheet" href="/styles.css">
  <script defer src="/assets/navigation.js"></script>
  <script type="module" src="/assets/framer-nav/mount.mjs"></script>
  <!-- site-analytics -->
  {structured_data}
</head>
  <body class="catalog-page">
  <a class="skip-link" href="#main">Перейти к содержанию</a>
  {site_header(active_section)}
  <main id="main" class="catalog-shell">{body}</main>
  <footer class="catalog-footer" aria-label="Разделы сайта">
    <a href="/parts/">Расходники</a><a href="/cases/">Кейсы</a><a href="/service/">Сервис</a>
    <a href="/leasing/">Лизинг</a><a href="/blog/">Руководства</a><a href="/about/">О нас</a><a href="/contacts/">Контакты</a>
    <!-- analytics-settings -->
  </footer>
</body>
</html>"""


def price_label(item):
    value = item.get("priceFrom")
    if value is None:
        return "Цена по запросу"
    formatted = f"{value:,.2f}".rstrip("0").rstrip(".").replace(",", "\u00a0").replace(".", ",")
    return f"Ориентир от {formatted} ₽"


def selector_link(op, item=None):
    role = item.get("role") if item else None
    suffix = "/" + role if role in ROLE_LABELS else ""
    query = f'?series={item["id"]}' if item else ""
    return f'<a class="search-submit catalog-cta" href="/podbor/{op}{suffix}{query}">Подобрать под мою задачу</a>'


def breadcrumb(items):
    links = " / ".join(f'<a href="{escape(path)}">{escape(label)}</a>' for path, label in items)
    return f'<nav class="catalog-crumbs" aria-label="Хлебные крошки">{links}</nav>'


def heading(title, description):
    return f"<h1>{escape(title)}</h1><p class=\"intro\">{escape(description)}</p>"


def card(path, name, description, price=None):
    price_html = f'<p class="series-price">{escape(price)}</p>' if price else ""
    return f"""<li class="catalog-card">
      <h2><a href="{escape(path)}">{escape(name)}</a></h2>
      <p>{escape(description)}</p>
      {price_html}
    </li>"""


def catalog_index():
    title = "Каталог оборудования"
    description = "Станки для металлообработки, расходные материалы и запчасти."
    featured = ("lazernaya-rezka-lista", "lazernaya-svarka-i-ochistka")
    roots = [slug for slug, category in CATEGORIES.items() if not category["parent"]]
    cards = "".join(card(category_path(slug), CATEGORIES[slug]["title"], "Серии и модели") for slug in (*featured, *roots))
    return page(title, description, "/catalog/", heading(title, description) + f'<ul class="catalog-grid">{cards}</ul>',
                schema("Organization", name="Прайм Станки", url=SITE_ORIGIN + "/", logo=SITE_ORIGIN + "/dark.svg"))


def catalog_category(slug):
    prices = public_prices()
    category = CATEGORIES[slug]
    path = category_path(slug)
    title = category["title"]
    children = [key for key, row in CATEGORIES.items() if row["parent"] == slug]
    cards = [card(category_path(key), CATEGORIES[key]["title"], "Серии и модели") for key in children]
    linked_slugs = {slug}
    if slug == "lazernaya-rezka-lista":
        linked_slugs.add("dlya-rezki-lista-so-smennym-stolom-i-zashchitnoy-kabinoy")
    cards += [
        card(series_path(item), item["name"], f'Моделей в серии: {item["models"]}' if item["models"] else "", price_label(item))
        for item in (effective_series(base, prices) for base in SERIES_BY_ID.values() if base["category"] in linked_slugs)
    ]
    crumbs = [("/catalog/", "Каталог")]
    if category["parent"]:
        parent = category["parent"]
        crumbs.append((category_path(parent), CATEGORIES[parent]["title"]))
    description = "Серии, модели и ориентиры цен."
    body = (
        breadcrumb(crumbs) + heading(title, description)
        + (selector_link(category["op"]) if category["op"] else "")
        + f'<ul class="catalog-grid">{"".join(cards)}</ul>'
    )
    return page(title, description, path, body)


def catalog_series(item):
    item = effective_series(item, public_prices())
    slug = item["category"]
    category = CATEGORIES[slug]
    op = OP_BY_SERIES[item["id"]]
    path = series_path(item)
    purpose = ROLE_LABELS.get(item.get("role")) or category["title"]
    table = TABLE_LABELS.get(item.get("table"))
    table_row = f'<div><dt>Исполнение</dt><dd>{escape(table)}</dd></div>' if table else ""
    limits = item.get("limits", {})
    specifications = "".join(
        f'<div><dt>{escape(MATERIAL_LABELS[material])}</dt><dd>До {mm:g} мм</dd></div>'
        for material, mm in limits.get("materialThicknessMm", {}).items()
    )
    if "workAreaMm" in limits:
        width, length = limits["workAreaMm"]
        specifications += f"<div><dt>Рабочая зона</dt><dd>{width:g} × {length:g} мм</dd></div>"
    stock = f'Свободно единиц: {item["available"]}' if item["available"] else "Уточняется перед расчётом"
    lead = f'<div><dt>Срок</dt><dd>{item["leadDays"]:g} дн.</dd></div>' if "leadDays" in item else ""
    limit_note = "" if specifications else "<p>Допустимые материалы и размеры нужно подтвердить для выбранной модели.</p>"
    body = (
        breadcrumb([("/catalog/", "Каталог"), (category_path(slug), category["title"])])
        + heading(item["name"], purpose)
        + f"""<dl class="catalog-facts">
          <div><dt>Цена</dt><dd>{escape(price_label(item))}</dd></div>
          <div><dt>Наличие</dt><dd>{stock}</dd></div>
          {lead}
        </dl>
        {selector_link(op, item)}
        <details class="catalog-detail">
          <summary>Характеристики и комплектация</summary>
          <dl class="catalog-facts">
            <div><dt>Моделей в серии</dt><dd>{item["models"]}</dd></div>
            {table_row}{specifications}
          </dl>
          {limit_note}
        </details>"""
    )
    for key, title in (("included", "Что входит в поставку"), ("options", "Опции")):
        if item.get(key):
            entries = "".join(f"<li>{escape(value)}</li>" for value in item[key])
            body += f'<details class="catalog-detail"><summary>{title}</summary><ul>{entries}</ul></details>'
    if item.get("documents"):
        entries = "".join(f'<li><a href="{escape(doc["url"])}">{escape(doc["title"])}</a></li>' for doc in item["documents"])
        body += f'<details class="catalog-detail"><summary>Документы</summary><ul>{entries}</ul></details>'
    if item.get("video"):
        body += f'<p><a class="outline" href="{escape(item["video"])}">Смотреть видео</a></p>'
    configs = item.get("configurations", [])
    if configs:
        def money_attributes(config):
            return f'data-price="{config["price"]}" data-days="{config.get("leadDays", 0):g}"'
        bases = "".join(f'<option value="{config["id"]}" {money_attributes(config)}>{escape(config["name"])}</option>'
                        for config in configs if not config["optional"])
        options = "".join(f'<label class="config-option"><input type="checkbox" name="extra" value="{config["id"]}" '
                          f'{money_attributes(config)}> {escape(config["name"])}</label>' for config in configs if config["optional"])
        quote_link = f"/podbor/{op}?series={item['id']}" + ("&amp;panel=quote" if FORMS_AVAILABLE else "")
        quote_label = "Запросить расчёт" if FORMS_AVAILABLE else "Продолжить подбор"
        body += (
            '<section class="catalog-detail"><h2>Комплектация</h2>'
            f'<form class="staff-form" id="series-config"><label>Базовый пакет <select name="package">{bases}</select></label>'
            f'{options}<output aria-live="polite"></output><a class="outline" href="{quote_link}">{quote_label}</a></form>'
            '<script defer src="/assets/configuration.js"></script></section>'
        )
    if item["variants"]:
        rows = "".join(
            f'<tr id="{escape(model["code"].lower())}"><th scope="row">{escape(model["code"])}</th>'
            f'<td>{escape(price_label(model))}</td></tr>' for model in item["variants"]
        )
        body += (f'<details class="catalog-detail"><summary>Модели в серии ({item["models"]})</summary>'
                 '<table class="catalog-models"><thead><tr><th>Код</th><th>Цена</th></tr></thead>'
                 f'<tbody>{rows}</tbody></table></details>')
    offer = {}
    if configs:
        prices = [config["price"] for config in configs if not config["optional"] and config["price"] > 0]
        if prices:
            offer["offers"] = {"@type": "AggregateOffer", "priceCurrency": "RUB", "lowPrice": min(prices), "offerCount": len(prices)}
    return page(item["name"], purpose, path, body,
                schema("Product", name=item["name"], category=category["title"], description=purpose, url=SITE_ORIGIN + path, **offer))


def stock_page():
    title = "На складе"
    units = [unit for unit in PUBLISHED["stock"] if unit["status"] != "shipped"]
    description = "Наличие и статус конкретных единиц оборудования." if units else "Подтверждённых складских позиций пока нет в каталоге."
    cards = []
    for unit in units:
        item = SERIES_BY_ID[unit["seriesId"]]
        media = (
            f'<img class="stock-photo" src="{escape(unit["photo"])}" alt="{escape(item["name"])}" loading="lazy">'
            if unit.get("photo") else ""
        )
        video = f'<a href="{escape(unit["video"])}">Видео станка</a>' if unit.get("video") else ""
        reserve = (
            f'<a class="outline" href="/podbor/{OP_BY_SERIES[item["id"]]}?series={item["id"]}&amp;stock={unit["id"]}&amp;panel=reserve">Запросить бронь</a>'
            if FORMS_AVAILABLE and unit["status"] == "available" else ""
        )
        cards.append(f"""<li class="catalog-card">{media}
          <h2><a href="{series_path(item)}">{escape(item["name"])}</a></h2>
          <p>{escape(unit["city"])} · {STOCK_LABELS[unit["status"]]}</p>
          <p>Серийный номер {escape(unit["serial"])} · поступил {escape(unit["receivedAt"])}</p>
          {video}
          {reserve}
        </li>""")
    return page(title, description, "/stock/", heading(title, description)
                + (f'<ul class="catalog-grid">{"".join(cards)}</ul>' if cards else '<a class="outline" href="/catalog/">Посмотреть каталог</a>'))


def resolve_catalog_page(path):
    if path == "/catalog/":
        return catalog_index()
    if path == "/stock/":
        return stock_page()
    parts = path.strip("/").split("/")
    if parts[0] != "catalog" or len(parts) not in {2, 3}:
        return None
    slug = parts[1]
    if slug not in CATEGORIES:
        return None
    if len(parts) == 2:
        return catalog_category(slug)
    item = SERIES_BY_ID.get(parts[2])
    return catalog_series(item) if item and item["category"] == slug else None


def catalog_redirect(path):
    parts = path.strip("/").split("/")
    if len(parts) == 3 and parts[:2] == ["catalog", "lazernaya-rezka-lista"]:
        item = SERIES_BY_ID.get(parts[2])
        if item and item["category"] == "dlya-rezki-lista-so-smennym-stolom-i-zashchitnoy-kabinoy":
            return series_path(item)
    return None


def sitemap():
    paths = ["/", "/catalog/", "/parts/", "/service/", "/leasing/", "/blog/", "/about/", "/contacts/"]
    if any(unit["status"] != "shipped" for unit in PUBLISHED["stock"]):
        paths.append("/stock/")
    if PUBLISHED["cases"]:
        paths.append("/cases/")
    paths.extend(category_path(slug) for slug in CATEGORIES)
    paths.extend(series_path(item) for item in SERIES_BY_ID.values())
    urls = "\n".join(f"  <url><loc>{escape(SITE_ORIGIN + path)}</loc></url>" for path in paths)
    return f'<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n{urls}\n</urlset>\n'
