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
SERIES_SOURCES = json.loads((ROOT / "data" / "series-sources.json").read_text(encoding="utf-8"))
SPECS_FILE = ROOT / "data" / "specs.json"
SPECS = json.loads(SPECS_FILE.read_text(encoding="utf-8")) if SPECS_FILE.exists() else {}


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
    utility += '<button type="button" data-theme-toggle aria-label="Переключить тему" aria-pressed="false">Тема</button>'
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
  <link rel="stylesheet" href="/assets/motion.css">
  <script src="/assets/theme.js"></script>
  <script defer src="/assets/motion.js"></script>
  <script defer src="/assets/navigation.js"></script>
  <script defer src="/assets/vendor/gsap.min.js"></script>
  <script defer src="/assets/ui-motion.js"></script>
  <script defer src="/assets/gallery.js"></script>
  <script type="module" src="/assets/framer-nav/mount.mjs"></script>
  <!-- site-analytics -->
  {structured_data}
</head>
  <body class="catalog-page">
  <a class="skip-link" href="#main">Перейти к содержанию</a>
  {site_header(active_section)}
  <main id="main" class="catalog-shell">{body}</main>
  <footer class="catalog-footer" aria-label="Разделы сайта">
    <a href="/service/">Сервис</a>
    <a href="/leasing/">Лизинг</a><a href="/blog/">Руководства</a><a href="/about/">О нас</a>
    <a href="mailto:hello@primestanki.ru">hello@primestanki.ru</a>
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


def series_specs(item):
    source = SERIES_SOURCES.get(item["id"])
    return SPECS.get(source, []) if source else []


def product_gallery(item):
    photos = item.get("photos") or ([item["photo"]] if item.get("photo") else [])
    name = escape(item["name"])
    if not photos:
        return '<span class="product-hero-blank" aria-hidden="true"></span>'
    if len(photos) == 1:
        return f'<img class="product-hero-photo" src="{escape(photos[0])}" alt="{name}" loading="lazy">'
    thumbs = "".join(
        f'<button class="gallery-thumb{" is-active" if index == 0 else ""}" type="button" '
        f'data-gallery-thumb="{index}" aria-label="Фото {index + 1}" aria-pressed="{str(index == 0).lower()}">'
        f'<img src="{escape(photo)}" alt="" loading="lazy"></button>'
        for index, photo in enumerate(photos)
    )
    return f"""<div class="product-gallery" data-gallery>
          <div class="product-gallery-stage">
            <img class="product-hero-photo" data-gallery-image src="{escape(photos[0])}" alt="{name}">
            <button class="gallery-arrow gallery-prev" type="button" data-gallery-prev aria-label="Предыдущее фото">←</button>
            <button class="gallery-arrow gallery-next" type="button" data-gallery-next aria-label="Следующее фото">→</button>
            <span class="gallery-count" data-gallery-count aria-live="polite">1 / {len(photos)}</span>
          </div>
          <div class="product-gallery-thumbs">{thumbs}</div>
        </div>"""


def differing_cells(models, title):
    """Indexes of values that disagree with the row's most common value."""
    values = [model["values"].get(title, "").strip() for model in models]
    counts = {}
    for value in values:
        if value:
            counts[value] = counts.get(value, 0) + 1
    if len(counts) < 2:
        return set()
    mode = max(counts, key=counts.get)
    if counts[mode] == 1:
        return {index for index, value in enumerate(values) if value}
    return {index for index, value in enumerate(values) if value and value != mode}


def specs_html(item):
    groups = series_specs(item)
    if not groups:
        return ""
    models, titles = [], []
    for group in groups:
        models.extend(group["models"])
        for title in group["titles"]:
            if title not in titles:
                titles.append(title)
    if len(models) == 1 and not models[0]["name"]:
        rows = "".join(f'<tr><th scope="row">{escape(title)}</th><td>{escape(value)}</td></tr>'
                       for title, value in models[0]["values"].items())
        table = f'<table class="spec-table spec-table--single"><tbody>{rows}</tbody></table>'
        legend = ""
    else:
        used = [title for title in titles if any(model["values"].get(title) for model in models)]
        head = "".join(f'<th scope="col">{escape(model["name"])}</th>' for model in models)
        has_differences = False
        rows = []
        for title in used:
            differ = differing_cells(models, title)
            has_differences = has_differences or bool(differ)
            cells = []
            for index, model in enumerate(models):
                cell_class = ' class="spec-diff"' if index in differ else ""
                cells.append(f'<td{cell_class}>{escape(model["values"].get(title, "—"))}</td>')
            cells = "".join(cells)
            rows.append(f'<tr><th scope="row">{escape(title)}</th>{cells}</tr>')
        table = ('<div class="spec-scroll"><table class="spec-table">'
                 f'<thead><tr><th scope="col">Параметр</th>{head}</tr></thead><tbody>{"".join(rows)}</tbody></table></div>')
        legend = ('<p class="spec-legend">Акцентом отмечены значения, которые отличаются '
                  'от остальных моделей в этом параметре.</p>') if has_differences else ""
    return f"""<section class="product-specs" id="specs">
          <p class="product-kicker">Характеристики</p>
          <h2 class="product-specs-title">Модели и параметры</h2>
          {table}
          {legend}
        </section>"""


def price_short(item):
    value = item.get("priceFrom")
    if value is None:
        return None
    return "от " + f"{value:,.0f}".replace(",", "\u00a0") + "\u00a0₽"


def selector_link(op, item=None, selector_params=None, link_class="search-submit catalog-cta"):
    role = item.get("role") if item else None
    suffix = "/" + role if role in ROLE_LABELS else ""
    
    # Build the return URL with selector state
    if selector_params:
        # Ladder parameters that go in the path
        ladder_keys = ["material", "thickness", "format", "automation", "size", "length", "blank",
                       "part", "batch", "axes", "task", "mode", "control", "kind", "machine"]
        ladder_values = [selector_params[k] for k in ladder_keys if k in selector_params]
        
        # Conditions that go as query params
        condition_keys = ["budget", "start", "payment", "site"]
        condition_params = {k: selector_params[k] for k in condition_keys if k in selector_params}
        
        # Build path
        path = "/podbor/" + op + suffix
        if ladder_values:
            path += "/" + "/".join(ladder_values)
        
        # Build query string
        query_parts = []
        if item:
            query_parts.append(f"series={item['id']}")
        for k, v in condition_params.items():
            query_parts.append(f"{k}={v}")
        query = "?" + "&".join(query_parts) if query_parts else ""
        
        return f'<a class="{link_class}" href="{escape(path + query)}">Подобрать под мою задачу</a>'
    
    # Fallback: just series parameter
    query = f'?series={item["id"]}' if item else ""
    return f'<a class="{link_class}" href="/podbor/{op}{suffix}{query}">Подобрать под мою задачу</a>'


def order_action(op, item, selector_params=None):
    """Open the checkout panel with a single unit of this series."""
    if not FORMS_AVAILABLE:
        return selector_link(op, item)
    suffix = "/" + item["role"] if item.get("role") in ROLE_LABELS else ""
    href = f'/podbor/{op}{suffix}?series={item["id"]}&amp;panel=order&amp;qty=1'
    return (f'<div class="product-actions"><a class="search-submit catalog-cta" href="{href}">'
            'Оформить заказ · 1 шт.</a>'
            + selector_link(op, item, selector_params, link_class="outline product-secondary")
            + '</div>')


def breadcrumb(items):
    links = " / ".join(f'<a href="{escape(path)}">{escape(label)}</a>' for path, label in items)
    return f'<nav class="catalog-crumbs" aria-label="Хлебные крошки">{links}</nav>'


def heading(title, description):
    return f"<h1>{escape(title)}</h1><p class=\"intro\">{escape(description)}</p>"


def card(path, name, description, price=None, photo=None):
    price_html = f'<span class="catalog-tile-price">{escape(price)}</span>' if price else ""
    photo_html = (f'<img src="{escape(photo)}" alt="" loading="lazy">'
                  if photo else '<span class="catalog-tile-blank" aria-hidden="true"></span>')
    meta_html = f'<span class="catalog-tile-meta">{escape(description)}</span>' if description else ""
    return f"""<li class="catalog-tile">
      <a class="catalog-tile-link" href="{escape(path)}">
        <span class="catalog-tile-arrow" aria-hidden="true">↗</span>
        <span class="catalog-tile-media">{photo_html}</span>
        <span class="catalog-tile-foot">
          <span class="catalog-tile-copy">
            <h2 class="catalog-tile-title">{escape(name)}</h2>
            {meta_html}
          </span>
          {price_html}
        </span>
      </a>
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
        card(series_path(item), item["name"], f'Моделей в серии: {item["models"]}' if item["models"] else "", price_short(item), item.get("photo"))
        for item in (effective_series(base, prices) for base in SERIES_BY_ID.values() if base["category"] in linked_slugs)
    ]
    crumbs = [("/catalog/", "Каталог")]
    if category["parent"]:
        parent = category["parent"]
        crumbs.append((category_path(parent), CATEGORIES[parent]["title"]))
    description = "Серии, модели и ориентиры цен."
    body = (
        breadcrumb(crumbs) + heading(title, description)
        + (selector_link(category["op"], item=None, selector_params={}) if category["op"] else "")
        + f'<ul class="catalog-grid">{"".join(cards)}</ul>'
    )
    return page(title, description, path, body)


def catalog_series(item, query=""):
    from urllib.parse import parse_qs
    params = parse_qs(query) if query else {}
    # Extract selector state from query params
    selector_params = {k: v[0] for k, v in params.items() if k in {
        "material", "thickness", "format", "automation", "size", "length", "blank",
        "part", "batch", "axes", "task", "mode", "control", "kind", "machine",
        "budget", "start", "payment", "site"
    }}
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
    photo_html = product_gallery(item)
    stats = [f'<li><span>Моделей в серии</span><strong>{item["models"]}</strong></li>']
    if item.get("priceFrom") is not None:
        money = f'{item["priceFrom"]:,.0f}'.replace(",", "\u00a0") + "\u00a0₽"
        stats.append(f'<li><span>Цена, ориентир</span><strong>{money}</strong></li>')
    availability = f'{item["available"]} ед.' if item["available"] else "Под заказ"
    stats.append(f'<li><span>Наличие</span><strong>{availability}</strong></li>')
    if "leadDays" in item:
        stats.append(f'<li><span>Срок поставки</span><strong>{item["leadDays"]:g} дн.</strong></li>')
    thickness_data = limits.get("materialThicknessMm") or {}
    if thickness_data:
        stats.append(f'<li><span>Макс. толщина</span><strong>до {max(thickness_data.values()):g} мм</strong></li>')
    work_area = limits.get("workAreaMm")
    if work_area:
        stats.append(f'<li><span>Рабочая зона</span><strong>{work_area[0]:g} × {work_area[1]:g} мм</strong></li>')
    body = (
        breadcrumb([("/catalog/", "Каталог"), (category_path(slug), category["title"])])
        + f"""<section class="product-hero">
          <div class="product-hero-media">{photo_html}</div>
          <div class="product-hero-info">
            <p class="product-kicker">{escape(table or category["title"])}</p>
            <h1>{escape(item["name"])}</h1>
            <p class="product-purpose">{escape(purpose)}</p>
            <dl class="product-facts">
              <div><dt>Цена</dt><dd>{escape(price_label(item))}</dd></div>
              <div><dt>Наличие</dt><dd>{escape(stock)}</dd></div>
              {lead}
            </dl>
            {order_action(op, item, selector_params)}
          </div>
        </section>
        <section class="product-highlights" aria-label="Ключевые параметры">
          <p class="product-highlights-kicker">Ключевые параметры</p>
          <ul class="product-stats">{''.join(stats)}</ul>
        </section>"""
    )
    specs = specs_html(item)
    if specs:
        body += specs
    else:
        body += f"""<details class="catalog-detail">
          <summary>Характеристики и комплектация</summary>
          <dl class="catalog-facts">
            <div><dt>Моделей в серии</dt><dd>{item["models"]}</dd></div>
            {table_row}{specifications}
          </dl>
          {limit_note}
        </details>"""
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


def resolve_catalog_page(path, query=""):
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
    return catalog_series(item, query) if item and item["category"] == slug else None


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
