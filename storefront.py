"""Supporting catalog sections and the request-based parts shop."""

import json
import re
from html import escape
from urllib.parse import parse_qs, quote

from catalog_pages import (CANONICAL_BY_OP, PUBLISHED, SERIES, SERIES_BY_ID, SITE_ORIGIN, case_id,
                           heading, page, price_label, series_path, site_header)
from leads import ENABLED as LEADS_ENABLED, PARTS, PRIVACY_URL
from pricing import effective_series, public_prices


def serialized_data(value):
    return json.dumps(value, ensure_ascii=False).replace("<", r"\u003c")


def parts_page(query):
    title = "Расходники и запчасти"
    op = query.get("q", [""])[0].strip()[:100]
    compatible = query.get("series", [""])[0]
    prices = public_prices()
    items = [
        effective_series(item, prices) for item in PARTS.values() if
        (not op or op.casefold() in item["name"].casefold() or op.casefold() == item["id"])
        and (not compatible or compatible in item.get("compatibleWith", []))
    ]
    compatibility = {key for item in PARTS.values() for key in item.get("compatibleWith", [])}
    options = '<option value="">Все товары</option>' + "".join(
        f'<option value="{key}"{" selected" if key == compatible else ""}>{escape(SERIES_BY_ID[key]["name"])}</option>'
        for key in sorted(compatibility)
    )
    match_path = []
    for item in items:
        controls = f'<button type="button" class="outline" data-add-part="{item["id"]}">В корзину</button>' if LEADS_ENABLED else ""
        match_path.append(f"""<li class="catalog-card"><h2><a href="{series_path(item)}">{escape(item["name"])}</a></h2>
        <p>Артикул {escape(item["id"].upper())}</p><p class="series-price">{escape(price_label(item))}</p>{controls}</li>""")
    description = "Найдите позицию по названию или артикулу."
    body = heading(title, description) + f"""
    <form class="catalog-filters" action="/parts/">
      <label>Поиск <input type="search" name="q" value="{escape(op)}" maxlength="100"></label>
      <label>Совместимость <select name="series">{options}</select></label>
      <button class="outline">Показать</button>
    </form>"""
    if not items:
        body += "<p>По этим условиям товаров нет.</p>"
    if LEADS_ENABLED:
        privacy = escape(PRIVACY_URL)
        details = {key: {"name": item["name"], "priceFrom": effective_series(item, prices)["priceFrom"]}
                   for key, item in PARTS.items()}
        body += f"""<section class="catalog-detail ym-hide-content" id="parts-cart" aria-labelledby="cart-title">
          <h2 id="cart-title">Корзина</h2><div id="parts-lines"></div><p id="cart-total" aria-live="polite"></p>
          <form id="parts-checkout" class="staff-form ym-disable-submit" hidden>
            <label>Ваше имя <input name="name" required minlength="2" maxlength="80" autocomplete="name"></label>
            <label>Телефон, e-mail или @username в Telegram <input name="contact" required maxlength="160"></label>
            <label class="cart-consent"><input name="consent" type="checkbox" required>
              <span>Согласен на обработку контактных данных по <a href="{privacy}" target="_blank" rel="noopener">политике конфиденциальности</a>.</span>
            </label>
            <button class="search-submit">Запросить счёт</button><p role="status"></p>
          </form>
        </section><script type="application/json" id="parts-data">{serialized_data(details)}</script>
        <script defer src="/assets/shop.js"></script>"""
    body += '<ul class="catalog-grid">' + "".join(match_path) + "</ul>"
    return page(title, description, "/parts/", body)


def company_contacts():
    company = PUBLISHED["company"]
    lines = []
    for field, caption in (("legalName", "Компания"), ("taxId", "ИНН"), ("address", "Адрес")):
        if company.get(field):
            lines.append(f'<div><dt>{caption}</dt><dd>{escape(company[field])}</dd></div>')
    for field, caption, scheme in (("phone", "Телефон", "tel:"), ("email", "Почта", "mailto:")):
        if company.get(field):
            number = re.sub(r"[^0-9+]", "", company[field]) if field == "phone" else quote(company[field], safe="@.+-_")
            lines.append(f'<div><dt>{caption}</dt><dd><a href="{scheme}{number}">{escape(company[field])}</a></dd></div>')
    for field, label in (("telegram", "Telegram"), ("whatsapp", "WhatsApp"), ("max", "MAX"), ("privacy", "Политика данных")):
        if company.get(field):
            lines.append(f'<div><dt>{label}</dt><dd><a href="{escape(company[field])}">Открыть</a></dd></div>')
    return '<dl class="catalog-facts">' + "".join(lines) + "</dl>" if lines else ""


ABOUT_PICKS = (
    ("sheet-single", "Лазерная резка листа", "Листовой лазер с одним столом"),
    ("sheet-swap-cabin", "Лазерная резка листа", "Листовой лазер с защитной кабиной"),
    ("mill-001", "Фрезерование", "Пятиосевые фрезерные центры"),
    ("bend-cnc-base", "Гибка", "Листогиб с ЧПУ"),
    ("turn-098", "Токарная обработка", "Токарно-фрезерный центр"),
    ("tube-horizontal", "Лазерная резка трубы", "Лазерный труборез"),
)

ABOUT_OPERATIONS = {
    "sheet": "Резка листа", "tube": "Резка труб", "bend": "Гибка", "mill": "Фрезерование",
    "turn": "Точение", "weld": "Сварка и очистка", "punch": "Пробивка",
}


def about_cards():
    cards = []
    prices = public_prices()
    for key, operation, label in ABOUT_PICKS:
        series = effective_series(SERIES_BY_ID[key], prices)
        path = series_path(series)
        highlight = " about-card-featured" if key == "sheet-swap-cabin" else ""
        cards.append(f"""<article class="about-card{highlight}" data-reveal>
          <p class="about-kicker">{operation}</p>
          <a class="about-card-image" href="{path}" tabindex="-1" aria-hidden="true">
            <img src="/assets/about/{key}.webp" alt="" width="640" height="360" loading="lazy" decoding="async">
          </a>
          <h3><a href="{path}" id="about-{key}">{label}</a></h3>
          <div class="about-card-actions">
            <strong>{escape(price_label(series))}</strong>
            <button type="button" class="about-button about-button-small" hidden data-save="{key}"
              aria-pressed="false" aria-describedby="about-{key}">Сохранить</button>
          </div>
        </article>""")
    return "".join(cards)


def machine_block(name, front="", left=""):
    contents = {"front": front, "left": left}
    faces = "".join(f'<span class="machine-{face}">{contents.get(face, "")}</span>'
                    for face in ("front", "back", "left", "right", "top", "bottom"))
    return f'<div class="machine-block machine-{name}">{faces}</div>'


def about_page():
    description = "Прайм Станки — подбор металлообрабатывающего оборудования с ЧПУ, поставка и запуск."
    counts = {op: len(SERIES[op]) for op in ABOUT_OPERATIONS}
    total = sum(counts.values())
    models = sum(series["models"] for op in ABOUT_OPERATIONS for series in SERIES[op])
    chart = "".join(
        f'<li><a href="/catalog/{CANONICAL_BY_OP[op]}/" aria-label="{name} — серий {counts[op]}" '
        f'style="--bar-height:{counts[op] / max(counts.values()):.1%}"><span class="about-bar" data-bar>'
        f'</span><span class="about-chart-tooltip" aria-hidden="true">{name} · {counts[op]}</span></a></li>'
        for op, name in ABOUT_OPERATIONS.items()
    )
    steps = ("Разбираем задачу", "Подбираем станок", "Согласуем поставку",
             "Проводим пусконаладку", "Обучаем операторов", "Оказываем сервис")
    process = "".join(f'<li data-reveal><span data-step aria-hidden="true"></span>'
                      f'<small>{i:02}</small><strong>{name}</strong></li>' for i, name in enumerate(steps, 1))
    contacts = company_contacts()
    contact_action = '/contacts/' if contacts else '/'
    contact_label = 'Все контакты' if contacts else 'Описать задачу'
    cabinet = machine_block("cabinet", '<i></i><i></i>')
    controls = machine_block("controls", '<img src="/light.svg" alt="" width="84" height="25">', '<i></i>')
    frame = machine_block("frame")
    table = machine_block("table", '<i></i>')
    base = machine_block("base")
    return f"""<!doctype html>
<html lang="ru">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>О нас — Прайм Станки</title>
  <meta name="description" content="{description}">
  <meta property="og:title" content="О нас — Прайм Станки">
  <meta property="og:description" content="{description}">
  <meta property="og:url" content="{escape(SITE_ORIGIN)}/about/">
  <link rel="canonical" href="{escape(SITE_ORIGIN)}/about/">
  <link rel="icon" href="/Vector.svg" type="image/svg+xml">
  <link rel="stylesheet" href="/styles.css">
  <link rel="stylesheet" href="/assets/motion.css">
  <script src="/assets/theme.js"></script>
  <link rel="stylesheet" href="/assets/about/about.css">
  <script defer src="/assets/motion.js"></script>
  <script defer src="/assets/navigation.js"></script>
  <script defer src="/assets/about/about.js"></script>
  <script type="module" src="/assets/framer-nav/mount.mjs"></script>
  <!-- site-analytics -->
</head>
<body class="about-page">
  <a class="about-skip" href="#top">К содержанию</a>
  {site_header("about")}
  <main>
    <div class="about-scene" aria-hidden="true">
      <div class="about-machine-shadow"></div>
      <div class="about-machine" data-machine>{frame}{cabinet}{controls}{base}<div class="about-machine-table">{table}</div></div>
    </div>
    <section id="top" class="about-hero about-grid">
      <div class="about-wrap about-hero-copy">
        <p class="about-kicker"><span class="about-dot" aria-hidden="true"></span> Металлообрабатывающее оборудование с ЧПУ</p>
        <h1 aria-label="Станки с ЧПУ для резки, гибки и точения">
          <span aria-hidden="true"><span data-hero-line>Станки с ЧПУ</span></span>
          <span class="about-rotating-line" aria-hidden="true">
            <span class="about-rotating-prefix"><span data-hero-line>для</span></span>
            <span class="about-word-slot" id="about-hero-word" data-word-slot>
              <span class="about-word-reserve">точения</span>
              <span class="about-word-marker" data-word-marker></span>
              <span class="about-word-window" data-word-window>
                <span data-hero-line data-rotating-word>резки</span><span data-rotating-word hidden>гибки</span><span data-rotating-word hidden>точения</span>
              </span>
            </span>
          </span>
        </h1>
        <div class="about-hero-actions">
          <a href="#catalog" class="about-button about-button-accent" data-button-motion>Смотреть каталог</a>
          <a href="/" class="about-button about-button-outline" data-button-motion>Подобрать станок</a>
          <a href="#contact" class="about-text-link">Ваш подбор <span data-saved-count hidden>· 0</span></a>
          <button type="button" class="about-word-toggle" data-word-toggle aria-label="Остановить смену слова" aria-controls="about-hero-word" hidden>Ⅱ</button>
        </div>
      </div>
    </section>
    <section id="data" class="about-section about-dark">
      <div class="about-wrap about-data">
        <ul class="about-chart" aria-label="Серии оборудования по направлениям" data-reveal>{chart}</ul>
        <div data-reveal>
          <p class="about-kicker">Прайм Станки в цифрах</p>
          <h2 data-blur-reveal>Оборудование для металлообработки</h2>
          <div class="about-figure"><strong data-count="{total}">{total}</strong><span>серий оборудования в каталоге</span></div>
          <dl class="about-stats">
            <div><dt>Моделей</dt><dd data-count="{models}">{models}</dd></div>
            <div><dt>Направлений</dt><dd data-count="{len(counts)}">{len(counts)}</dd></div>
          </dl>
        </div>
      </div>
    </section>
    <div class="about-band" aria-hidden="true"><span data-band>ПРАЙМ СТАНКИ · ЧПУ · ПРАЙМ СТАНКИ</span></div>
    <section id="catalog" class="about-section about-catalog">
      <div class="about-wrap">
        <div class="about-section-head" data-reveal>
          <h2 data-blur-reveal>Каталог станков</h2>
          <a href="/catalog/" class="about-text-link" data-button-motion>Весь каталог</a>
        </div>
        <div class="about-cards">{about_cards()}</div>
      </div>
    </section>
    <section id="process" class="about-section about-dark">
      <div class="about-wrap">
        <p class="about-kicker" data-reveal>Запуск производства</p>
        <h2 data-reveal data-blur-reveal>От задачи до первой детали</h2>
        <ol class="about-steps">{process}</ol>
      </div>
    </section>
    <section id="contact" class="about-section about-grid about-contact">
      <div class="about-wrap about-contact-grid">
        <div class="about-contact-card about-contact-accent" data-reveal>
          <p class="about-kicker">Список оборудования</p>
          <h2>Ваш подбор</h2>
          <p data-saved-empty>Сохраните интересующие серии из каталога, чтобы вернуться к ним позже.</p>
          <ul data-saved-list hidden></ul>
          <p class="about-sr-only" role="status" data-saved-status></p>
        </div>
        <div class="about-contact-card about-dark" data-reveal>
          <p class="about-kicker">Прайм Станки</p>
          <h2>Контакты</h2>
          <p>Подберём оборудование под ваши детали и условия производства.</p>
          {contacts}
          <a href="{contact_action}" class="about-text-link" data-button-motion>{contact_label}</a>
        </div>
      </div>
    </section>
  </main>
  <footer class="about-footer about-dark">
    <div class="about-wrap"><a href="/" aria-label="Прайм Станки — главная"><img src="/light.svg" alt="" width="112" height="34"></a>
    <a href="#data">Показатели</a><a href="#process">Запуск</a><a href="/service/">Сервис</a><a href="/leasing/">Лизинг</a><a href="mailto:hello@primestanki.ru">hello@primestanki.ru</a><!-- analytics-settings --></div>
  </footer>
</body>
</html>"""


def simple_page(path):
    company = PUBLISHED["company"]
    if path == "/contacts/":
        title, description = "Контакты", "Связь по подбору оборудования и обслуживанию."
        body = company_contacts() or '<a href="/" class="outline">Перейти к подбору</a>'
    elif path == "/service/":
        title, description = "Сервис и гарантия", "Обслуживание оборудования и условия гарантии."
        facts = "".join(f"<p>{escape(company[key])}</p>" for key in ("service", "warranty") if company.get(key))
        if company.get("serviceMap"):
            facts += f'<a class="outline" href="{escape(company["serviceMap"])}">Карта сервиса</a>'
        body = facts or "<p>Условия обслуживания зависят от серии и региона. Уточните их при расчёте.</p>"
        body += '<p><a class="outline" href="/contacts/">Контакты</a></p>'
    elif path == "/leasing/":
        title, description = "Лизинг оборудования", "Оцените ежемесячный платёж по своим условиям."
        body = """<form class="staff-form catalog-detail" id="lease-estimate">
          <label>Стоимость оборудования, ₽ <input name="price" type="number" min="1" max="1000000000" required></label>
          <label>Аванс, % <input name="advance" type="number" min="0" max="99" required></label>
          <label>Срок, месяцев <input name="months" type="number" min="1" max="120" required></label>
          <label>Номинальная годовая ставка, % <input name="rate" type="number" min="0" max="100" step="0.1" required></label>
          <button class="search-submit">Оценить платёж</button><output aria-live="polite"></output>
        </form><p>Оценка не учитывает комиссии, страхование и выкупной платёж.</p>
        <section class="catalog-detail"><h2>Себестоимость детали</h2>
        <form class="staff-form" id="part-estimate">
          <label>Материалы и расходники на партию, ₽ <input name="material" type="number" min="0" max="1000000000" step="0.01" required></label>
          <label>Стоимость станко-часа, ₽ <input name="rate" type="number" min="0" max="1000000" step="0.01" required></label>
          <label>Время обработки всей партии, минут <input name="minutes" type="number" min="0" max="1000000" step="0.01" required></label>
          <label>Годных деталей в партии <input name="quantity" type="number" min="1" max="1000000" required></label>
          <button class="search-submit">Рассчитать</button><output aria-live="polite"></output>
        </form></section>
        <script defer src="/assets/leasing.js"></script>"""
    elif path == "/blog/":
        title, description = "Руководства по подбору", "Что подготовить до запроса расчёта."
        body = """<article class="catalog-detail"><h2>Паспорт задачи</h2>
        <p>Укажите операцию, материал, максимальные размеры и объём работ. Самые крупные заготовки лучше описать отдельно.</p>
        <h2>Вопросы для расчёта</h2><p>Сравните состав поставки, требования к площадке, сроки, пусконаладку и обучение.</p>
        <p><a class="outline" href="/">Начать подбор</a></p></article>"""
    else:
        return None
    return page(title, description, path, heading(title, description) + body)


def cases_page(query):
    title = "Кейсы"
    materials = sorted({item["material"] for item in PUBLISHED["cases"]})
    material = query.get("material", [""])[0]
    items = [item for item in PUBLISHED["cases"] if not material or item["material"] == material]
    description = "Примеры выполненных задач." if PUBLISHED["cases"] else "Подтверждённые кейсы появятся после публикации."
    options = "".join(f'<option{" selected" if choice == material else ""}>{escape(choice)}</option>' for choice in materials)
    body = heading(title, description)
    if materials:
        body += '<form class="catalog-filters"><label>Материал <select name="material"><option value="">Все</option>' + options + '</select></label><button class="outline">Показать</button></form>'
    for item in items:
        video = f'<p><a href="{escape(item["video"])}">Смотреть видео</a></p>' if item.get("video") else ""
        body += f'<article class="catalog-detail" id="{case_id(item)}"><h2>{escape(item["title"])}</h2><p>{escape(item["material"])}</p><p>{escape(item["description"])}</p>{video}</article>'
    return page(title, description, "/cases/", body)


def resolve_storefront(path, query_string):
    try:
        query = parse_qs(query_string, max_num_fields=16)
    except ValueError:
        query = {}
    if path == "/about/":
        return about_page()
    if path == "/parts/":
        return parts_page(query)
    if path == "/cases/":
        return cases_page(query)
    return simple_page(path)
