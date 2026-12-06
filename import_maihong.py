#!/usr/bin/env python3
"""Export the public catalog to an internal inventory with original photos."""

import argparse
from concurrent.futures import ThreadPoolExecutor
from hashlib import sha256
from html import unescape
import json
from pathlib import Path
import re
import time
from urllib.parse import quote, urljoin, urlsplit, urlunsplit
from urllib.request import Request, urlopen
import xml.etree.ElementTree as ET

ORIGIN = "https://maihong.ru"
CATALOG = ORIGIN + "/catalog/"
MODELS = CATALOG + "?type=horizontal"
IMAGE_TYPES = {
    "image/jpeg": ".jpg", "image/png": ".png", "image/webp": ".webp",
    "image/gif": ".gif", "image/avif": ".avif", "image/bmp": ".bmp",
    "image/tiff": ".tiff",
}


def plain(value):
    return " ".join(unescape(re.sub(r"<[^>]*>", "", value)).split())


def attr(tag, name):
    match = re.search(rf'(?:^|\s){re.escape(name)}\s*=\s*(["\'])(.*?)\1', tag, re.S)
    return unescape(match[2]) if match else ""


def has_class(tag, name):
    return name in attr(tag, "class").split()


def elements(html, tag, class_name=None):
    pattern = rf"(<{tag}\b[^>]*>)(.*?)</{tag}>"
    if class_name:
        pattern = rf"(<{tag}\b(?=[^>]*\b{re.escape(class_name)}\b)[^>]*>)(.*?)</{tag}>"
    for opening, content in re.findall(pattern, html, re.S | re.I):
        if class_name is None or has_class(opening, class_name):
            yield opening, content


def first_text(html, tag, class_name=None):
    return next((plain(content) for _, content in elements(html, tag, class_name)), "")


def page_url(base, href):
    parts = urlsplit(urljoin(base, href))
    if parts.hostname not in ("maihong.ru", "www.maihong.ru"):
        return ""
    if not parts.path.startswith("/catalog/"):
        return ""
    path = parts.path.removesuffix("/.").rstrip("/") + "/"
    return ORIGIN + path + ("?" + parts.query if parts.query else "")


def hrefs(html, base, class_names):
    for opening, content in elements(html, "a"):
        if class_names.intersection(attr(opening, "class").split()):
            url = page_url(base, attr(opening, "href"))
            if url:
                yield url, plain(content)


def child_urls(html, url):
    classes = {"template_item__button", "catalog_table__title_link", "catalog_table__cell_link"}
    children = dict(hrefs(html, url, classes))
    if "?" not in url:
        canonical = canonical_page(html, url)
        children.update((child, name) for child, name in
                        hrefs(html, url, {"tmp-detail__models-machine-btn2"})
                        if child != url and (child.startswith(url) or child.startswith(canonical)))
    return children


def canonical_page(html, url):
    if "?" in url:
        return url
    slug = url.rstrip("/").rsplit("/", 1)[-1]
    candidates = [url]
    for tag in re.findall(r"<link\b[^>]*>", html.split("</head>", 1)[0], re.I):
        if attr(tag, "rel") == "canonical":
            target = page_url(url, attr(tag, "href"))
            if target and target.rstrip("/").rsplit("/", 1)[-1] == slug:
                candidates.append(target)
    return max(candidates, key=lambda source: (source.count("/"), source != url))


def sitemap_urls(xml):
    return [node.text for node in ET.fromstring(xml).iter()
            if node.tag.rsplit("}", 1)[-1] == "loc" and node.text]


class Fetcher:
    def __init__(self, cache):
        self.cache = cache
        self.cache.mkdir(parents=True, exist_ok=True)

    def fetch(self, url):
        key = sha256(url.encode()).hexdigest()
        body_path = self.cache / key
        type_path = self.cache / (key + ".type")
        if body_path.exists() and type_path.exists():
            return body_path.read_bytes(), type_path.read_text()
        parts = urlsplit(url)
        safe_url = urlunsplit(parts._replace(path=quote(parts.path, safe="/%:@!$&'()*+,;=-._~")))
        request = Request(safe_url, headers={"User-Agent": "PRIMESTANKI-Catalog-Inventory/1.0"})
        for attempt in range(3):
            try:
                time.sleep(0.25)
                with urlopen(request, timeout=30) as response:
                    content = response.read()
                    mime_type = response.headers.get_content_type()
                body_path.write_bytes(content)
                type_path.write_text(mime_type)
                return content, mime_type
            except OSError as error:
                if getattr(error, "code", None) in (401, 403, 404, 410) or attempt == 2:
                    raise
                time.sleep(2 ** attempt)

    def html(self, url):
        body, _ = self.fetch(url)
        return body.decode("utf-8-sig", errors="replace")


def collect_pages(fetcher, pool, issues):
    sitemaps = sitemap_urls(fetcher.html(ORIGIN + "/sitemap.xml"))
    pending = {CATALOG, MODELS}
    for sitemap in sitemaps:
        pending.update(url for url in sitemap_urls(fetcher.html(sitemap))
                       if page_url(CATALOG, url))
    pages = {}
    seen = set()
    model_names = {}

    def download(url):
        try:
            return url, fetcher.html(url)
        except OSError as error:
            return url, error

    while pending:
        batch = sorted(pending)
        pending.clear()
        seen.update(batch)
        print(f"Loading {len(batch)} pages ({len(seen)} discovered)", flush=True)
        for url, result in pool.map(download, batch):
            if isinstance(result, OSError):
                issues.append({"stage": "page", "url": url, "error": str(result)})
                continue
            pages[url] = result
            children = child_urls(result, url)
            if url == CATALOG:
                children.update(dict(hrefs(result, url, {"menu_inner__link", "footer_section__link"})))
            for child, name in children.items():
                if "?oid=" in child and name:
                    model_names[child] = name
            pending.update(children.keys() - seen)
    return pages, model_names


def parent_url(url):
    return url.rsplit("/", 2)[0] + "/"


def image_url(page, value):
    url = urljoin(page, value)
    parts = urlsplit(url)
    if parts.hostname in ("maihong.ru", "www.maihong.ru") and parts.path.startswith("/upload/"):
        if re.search(r"\.(?:jpe?g|png|webp|gif|avif|bmp|tiff?)$", parts.path, re.I):
            return url
    return ""


def card_images(html, page):
    for opening in re.findall(r"<a\b[^>]*>", html, re.I):
        if has_class(opening, "catalog_detail__gallery_link"):
            url = image_url(page, attr(opening, "href"))
            if url:
                yield url
    for opening in re.findall(r"<(?:img|div)\b[^>]*>", html, re.I):
        if has_class(opening, "tmp-detail__desc-thumb"):
            for value in re.findall(r"url\(\s*['\"]?([^)'\"]+)", attr(opening, "style")):
                url = image_url(page, value.strip())
                if url:
                    yield url
        if opening.startswith("<img") and has_class(opening, "catalog_detail__image"):
            url = image_url(page, attr(opening, "src"))
            if url:
                yield url


def listing_images(html, page):
    pattern = r'(<a\b[^>]*>)\s*(<img\b[^>]*>)'
    for link, image in re.findall(pattern, html, re.I):
        url = page_url(page, attr(link, "href"))
        source = image_url(page, attr(image, "src"))
        if url and source and has_class(image, "img_contain"):
            yield url, source


def article_number(html):
    pattern = r"<span\b[^>]*>\s*Артикул\s*</span>\s*<span\b[^>]*>([^<]+)</span>"
    match = re.search(pattern, html, re.I)
    return plain(match[1]) if match else ""


def name_key(name):
    return re.sub(r"[^\w]+", "", name.casefold())


def embedded_models(html, page):
    pattern = r'<div\b[^>]*\bclass=["\']tmp-detail__models-machine["\'][^>]*>'
    for block in re.split(pattern, html, flags=re.I)[1:]:
        name = first_text(block, "div", "tmp-detail__models-machine-title")
        if name:
            links = hrefs(block, page, {"tmp-detail__models-machine-btn2"})
            yield name, next((url for url, _ in links), "")


def build_inventory(pages, model_names, issues):
    aliases = {url: canonical_page(html, url) for url, html in pages.items()}
    aliases = {url: target for url, target in aliases.items() if url != target}
    for url in pages:
        if "?" in url:
            continue
        parent = parent_url(url)
        if parent in aliases:
            target = aliases[parent] + url[len(parent):]
            if target in pages and first_text(pages[url], "h1") == first_text(pages[target], "h1"):
                aliases[url] = target
    canonical_pages = {}
    for url, html in pages.items():
        canonical = aliases.get(url, url)
        if canonical not in canonical_pages or canonical == url:
            canonical_pages[canonical] = html
    pages = canonical_pages
    categories = {}
    cards = {}
    models = {}
    model_aliases = {}
    listing = {}
    for url, html in pages.items():
        if "?" not in url and "catalog__main" in html:
            for child, source in listing_images(html, url):
                listing.setdefault(child, source)
        if url in (CATALOG, MODELS):
            continue
        title = first_text(html, "h1")
        if title and "catalog__main" in html and "?" not in url:
            categories[url] = {"url": url, "parent_url": parent_url(url), "name": title}
        elif title and ("tmp-detail__head" in html or "catalog_detail__gallery" in html):
            price = first_text(html, "p", "catalog_detail__price")
            cards[url] = {"url": url, "name": title, "price": price,
                          "photos": list(dict.fromkeys(card_images(html, url)))}
        elif title or "?" not in url:
            issues.append({"stage": "parse", "url": url, "error": f"Unknown page layout: {title}"})

    def add_model(url, product_url, name):
        if url in models:
            return
        card = cards.get(url, {})
        models[url] = {
            "url": url, "product_url": product_url, "name": name,
            "page_title": card.get("name", ""), "price": card.get("price", ""),
            "alternate_urls": [], "photos": card.get("photos", []),
        }

    for url, card in cards.items():
        parent = parent_url(url)
        if "?" not in url and parent in cards:
            add_model(url, parent, article_number(pages[url]) or card["name"])
    for url in list(cards):
        if "?" in url or url in models:
            continue
        offers = list(embedded_models(pages[url], url))
        machine_titles = {name for name, _ in offers}
        for name, model_url in offers:
            model_url = aliases.get(model_url, model_url)
            if model_url and model_url != url and model_url.startswith(url):
                add_model(model_url, url, name)
                models[model_url]["name"] = name
        current_names = {name_key(model["name"]) for model in models.values()
                         if model["product_url"] == url}
        for name in sorted(machine_titles):
            if name and name_key(name) not in current_names:
                model_aliases[(url, name_key(name))] = name

    for url, name in model_names.items():
        base = url.split("?", 1)[0]
        product = aliases.get(base, base)
        if product not in cards:
            continue
        matches = [model for model in models.values()
                   if model["product_url"] == product and name_key(model["name"]) == name_key(name)]
        if len(matches) == 1:
            matches[0]["alternate_urls"].append(url)
            for source in cards.get(url, {}).get("photos", []):
                if source not in matches[0]["photos"]:
                    matches[0]["photos"].append(source)
        else:
            add_model(url, product, name)
        model_aliases.pop((product, name_key(name)), None)
    for (product, _), name in model_aliases.items():
        key = product + "#" + quote(name)
        add_model(key, product, name)
        models[key]["url"] = product
        models[key]["embedded_only"] = True

    names_by_product = {}
    for model in models.values():
        group = (model["product_url"], name_key(model["name"]))
        names_by_product.setdefault(group, []).append(model)
    for group in names_by_product.values():
        if len(group) < 2:
            continue
        for model in group:
            title = model["page_title"]
            if not title or name_key(model["name"]) in name_key(title):
                continue
            code = title.split()[-1]
            slug = model["url"].rstrip("/").rsplit("/", 1)[-1]
            if re.fullmatch(r"(?=.*[a-z])(?=.*\d)[a-z0-9-]+", code, re.I) and name_key(slug).endswith(name_key(code)):
                model["name"] = code

    products = {}
    for url, card in cards.items():
        if "?" in url or url in models:
            continue
        category = parent_url(url)
        while category.startswith(CATALOG) and category not in categories and category != CATALOG:
            category = parent_url(category)
        if not card["photos"] and url in listing:
            card["photos"] = [listing[url]]
        products[url] = {"category_url": category, **card}
    for model in models.values():
        parent = products.get(model["product_url"])
        if parent:
            model["photos"] = [url for url in model["photos"] if url not in parent["photos"]]
            model["shared_photos_from"] = model["product_url"] if parent["photos"] else None
    for alias, canonical in aliases.items():
        record = models.get(canonical) or products.get(canonical) or categories.get(canonical)
        if record:
            record.setdefault("alternate_urls", []).append(alias)
    return categories, products, models


def photo_folder(output, record, key, model=False):
    url = record["product_url"] if model else record["url"]
    path = Path(urlsplit(url).path.removeprefix("/catalog/").strip("/"))
    if model:
        identity = sha256(key.encode()).hexdigest()[:10]
        name = re.sub(r"[^\w.-]+", "-", record["name"], flags=re.UNICODE).strip("-.")[:65]
        path = path / "models" / (f"{name}-{identity}" if name else identity)
    return output / "photos-original" / path


def save_inventory(fetcher, pool, output, categories, products, models, issues):
    grouped = {}
    for records, is_model in ((products, False), (models, True)):
        for key, record in records.items():
            folder = photo_folder(output, record, key, is_model)
            record["photos"] = [{"url": source, "file": None} for source in record["photos"]]
            for number, photo in enumerate(record["photos"], 1):
                grouped.setdefault(photo["url"], []).append((folder, number, photo))

    def download(source):
        try:
            content, mime_type = fetcher.fetch(source)
            if mime_type not in IMAGE_TYPES or not content:
                raise ValueError(f"Unexpected image response: {mime_type}")
            return source, content, IMAGE_TYPES[mime_type], None
        except (OSError, ValueError) as error:
            return source, None, None, str(error)

    print(f"Downloading {len(grouped)} unique photo URLs", flush=True)
    for index, (source, content, extension, error) in enumerate(pool.map(download, grouped), 1):
        if error:
            issues.append({"stage": "photo", "url": source, "error": error})
            continue
        for folder, number, photo in grouped[source]:
            folder.mkdir(parents=True, exist_ok=True)
            file = folder / f"{number:02d}{extension}"
            file.write_bytes(content)
            photo["file"] = str(file.relative_to(output))
        if index % 50 == 0:
            print(f"Processed {index}/{len(grouped)} photos", flush=True)

    related_models = {}
    for key, model in models.items():
        model["id"] = key
        related_models.setdefault(model["product_url"], []).append(key)
    for key, product in products.items():
        product["model_ids"] = sorted(related_models.get(key, []))
    for name, records in (("categories", categories), ("products", products), ("models", models)):
        values = [records[key] for key in sorted(records)]
        write_json(output / f"{name}.json", values)
    write_json(output / "issues.json", issues)
    photos = [photo for records in (products, models) for row in records.values()
              for photo in row["photos"]]
    summary = {
        "categories": len(categories), "products": len(products), "models": len(models),
        "photo_files": sum(bool(photo["file"]) for photo in photos),
        "photo_urls": len(grouped), "issues": len(issues),
    }
    write_json(output / "summary.json", summary)
    print(json.dumps(summary, ensure_ascii=False), flush=True)


def write_json(path, value):
    temporary = path.with_suffix(".tmp")
    temporary.write_text(json.dumps(value, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    temporary.replace(path)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--cache", type=Path, required=True)
    parser.add_argument("--output", type=Path, default=Path("catalog-source"))
    args = parser.parse_args()
    with ThreadPoolExecutor(max_workers=5) as pool:
        fetcher = Fetcher(args.cache)
        issues = []
        pages, model_names = collect_pages(fetcher, pool, issues)
        args.output.mkdir(parents=True, exist_ok=True)
        categories, products, models = build_inventory(pages, model_names, issues)
        save_inventory(fetcher, pool, args.output, categories, products, models, issues)
