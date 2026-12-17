#!/usr/bin/env python3
"""Import model specifications for every catalog series from its source page."""

import argparse
from concurrent.futures import ThreadPoolExecutor
from hashlib import sha256
from html import unescape
from html.parser import HTMLParser
import json
from pathlib import Path
import re
import time
import subprocess
from urllib.parse import quote, urlsplit, urlunsplit
from urllib.request import Request, urlopen


ROOT = Path(__file__).resolve().parent
SKIP_TITLES = {"Модель", "Цена", "Цена по акции"}
VOID_TAGS = {"img", "br", "input", "meta", "link", "hr", "source", "area", "base", "col", "embed", "param", "track", "wbr"}


class Node:
    def __init__(self, tag=None, attrs=None, parent=None):
        self.tag = tag
        self.attrs = dict(attrs or ())
        self.children = []
        self.parent = parent

    def classes(self):
        return self.attrs.get("class", "").split()

    def elements(self, class_name=None):
        for child in self.children:
            if isinstance(child, Node):
                if class_name is None or class_name in child.classes():
                    yield child

    def text(self):
        parts = []
        for child in self.children:
            parts.append(child if isinstance(child, str) else child.text())
        return " ".join(" ".join(parts).split())


class Tree(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.root = Node("root")
        self.stack = [self.root]

    def handle_starttag(self, tag, attrs):
        node = Node(tag, attrs, self.stack[-1])
        self.stack[-1].children.append(node)
        if tag not in VOID_TAGS:
            self.stack.append(node)

    def handle_startendtag(self, tag, attrs):
        self.stack[-1].children.append(Node(tag, attrs, self.stack[-1]))

    def handle_endtag(self, tag):
        for index in range(len(self.stack) - 1, 0, -1):
            if self.stack[index].tag == tag:
                del self.stack[index:]
                break

    def handle_data(self, data):
        if data.strip():
            self.stack[-1].children.append(data)


def find_all(node, class_name):
    if class_name in node.classes():
        yield node
    for child in node.children:
        if isinstance(child, Node):
            yield from find_all(child, class_name)


def parse_page(html):
    tree = Tree()
    tree.feed(html)
    groups = []
    for block in find_all(tree.root, "tmp-detail__models-props"):
        fixed = next(iter(find_all(block, "table-fixed")), None)
        wrapper = next(iter(find_all(block, "swiper-wrapper")), None)
        if not fixed or not wrapper:
            continue
        titles = [title.text() for title in
                  find_all(fixed, "tmp-detail__models-machine-row-title")
                  if title.text() not in {"Цена", "Цена по акции"}]
        models = []
        for slide in wrapper.elements("swiper-slide"):
            anchor = next((child for child in slide.elements() if "tmp-detail__models-machine-val" in child.classes()), None)
            if anchor is None:
                continue
            head = next(iter(find_all(anchor, "tmp-detail__models-machine-head")), None)
            name = head.text() if head else anchor.text()
            values = [name]
            for child in slide.elements():
                if child is anchor:
                    continue
                if "tmp-detail__models-machine-val" in child.classes() and not any("price" in cls for cls in child.classes()):
                    values.append(child.text())
            if len(titles) != len(values):
                raise ValueError(f"Specification alignment mismatch: {name}: {len(titles)} titles, {len(values)} cells")
            row = {}
            for title, value in zip(titles, values):
                if title in SKIP_TITLES or title in row or not value:
                    continue
                row[title] = value
            if name and row:
                models.append({"name": name, "url": anchor.attrs.get("href", ""), "values": row})
        if models:
            groups.append({"titles": [title for title in titles if title not in SKIP_TITLES], "models": models})
    if not groups:
        values = {}
        for block in find_all(tree.root, "catalog_detail__parameter"):
            title = next(iter(find_all(block, "catalog_detail__parameter_title")), None)
            value = next(iter(find_all(block, "catalog_detail__parameter_value")), None)
            if title and value and value.text():
                values.setdefault(title.text(), value.text())
        if values:
            groups.append({"titles": list(values),
                           "models": [{"name": "", "url": "", "values": values}]})
    return groups


class Fetcher:
    def __init__(self, cache):
        self.cache = Path(cache)
        self.cache.mkdir(parents=True, exist_ok=True)

    def page(self, url):
        key = self.cache / sha256(url.encode()).hexdigest()
        if key.exists():
            return key.read_text(encoding="utf-8", errors="ignore")
        parts = urlsplit(url)
        safe = urlunsplit(parts._replace(path=quote(parts.path, safe="/%:@!$&'()*+,;=-._~")))
        request = Request(safe, headers={"User-Agent": "PRIMESTANKI-Specs/1.0"})
        for attempt in range(3):
            try:
                time.sleep(0.2)
                text = subprocess.check_output(["curl", "--fail", "--silent", "--show-error", "--location", "--max-time", "40", safe]).decode("utf-8", errors="ignore")
                key.write_text(text, encoding="utf-8")
                return text
            except (OSError, subprocess.SubprocessError):
                if attempt == 2:
                    raise
        return ""


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--cache", type=Path, default=Path("/tmp/primestanki-specs-cache"))
    parser.add_argument("--output", type=Path, default=ROOT / "data" / "specs.json")
    args = parser.parse_args()
    sources = json.loads((ROOT / "data" / "series-sources.json").read_text(encoding="utf-8"))
    urls = sorted(set(sources.values()))
    fetcher = Fetcher(args.cache)
    result, issues = {}, []

    def fetch(url):
        try:
            return url, parse_page(fetcher.page(url)), None
        except (OSError, ValueError, subprocess.SubprocessError) as error:
            return url, [], str(error)

    with ThreadPoolExecutor(max_workers=6) as pool:
        for index, (url, groups, error) in enumerate(pool.map(fetch, urls), 1):
            if error:
                issues.append({"url": url, "error": error})
            result[url] = groups
            if index % 20 == 0:
                print(f"Parsed {index}/{len(urls)}", flush=True)

    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(json.dumps(result, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    args.output.with_suffix(".issues.json").write_text(json.dumps(issues, ensure_ascii=False, indent=2))
    empty = [url for url, groups in result.items() if not groups]
    print(json.dumps({"products": len(urls), "with_specs": len(urls) - len(empty),
                      "empty": len(empty), "issues": len(issues)}, ensure_ascii=False))
    for url in empty[:10]:
        print("NO SPECS", url)


if __name__ == "__main__":
    main()
