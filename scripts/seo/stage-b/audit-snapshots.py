#!/usr/bin/env python3
"""Check content, script identity and route coverage of a Stage B snapshot set."""

import argparse
import hashlib
from html.parser import HTMLParser
import json
from pathlib import Path
import sys


class IndexableHTML(HTMLParser):
    def __init__(self, html):
        super().__init__()
        self.h1 = []
        self.heading = None
        self.script = None
        self.scripts = []
        self.private = False
        self.feed(html)

    def handle_starttag(self, tag, attrs):
        attrs = dict(attrs)
        if tag == "h1":
            self.heading = []
        if tag == "script":
            self.script = (attrs.get("src"), attrs.get("type"), [])
        if "customer-screen" in attrs.get("class", "").split() or (attrs.get("id") == "root" and "inert" in attrs):
            self.private = True

    def handle_data(self, content):
        if self.heading is not None:
            self.heading.append(content)
        if self.script is not None:
            self.script[2].append(content)

    def handle_endtag(self, tag):
        if tag == "h1" and self.heading is not None:
            self.h1.append(" ".join("".join(self.heading).split()))
            self.heading = None
        if tag == "script" and self.script is not None:
            src, kind, text = self.script
            self.scripts.append((src, kind, "".join(text)))
            self.script = None


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("snapshots", type=Path)
    parser.add_argument("spa", type=Path)
    parser.add_argument("--count", required=True, type=int)
    args = parser.parse_args()
    root = args.snapshots.resolve(strict=True)
    spa = args.spa.read_bytes()
    reference = IndexableHTML(spa.decode("utf-8"))
    manifest = json.loads((root / "manifest.json").read_text(encoding="utf-8"))
    if hashlib.sha256(spa).hexdigest() != manifest["spaSHA256"] or len(manifest["routes"]) != args.count:
        raise ValueError("Incorrect SPA revision or snapshot count")
    total = 0
    for path, item in manifest["routes"].items():
        filename = (root / item["file"]).resolve(strict=True)
        expected = "home.html" if path == "/" else path.removeprefix("/") + "/index.html"
        if not filename.is_relative_to(root) or item["file"] != expected:
            raise ValueError(f"Incorrect snapshot path: {path}")
        data = filename.read_bytes()
        if hashlib.sha256(data).hexdigest() != item["sha256"]:
            raise ValueError(f"Corrupted snapshot: {path}")
        parsed = IndexableHTML(data.decode("utf-8"))
        if parsed.private or parsed.scripts != reference.scripts or item["heading"] not in parsed.h1:
            raise ValueError(f"Missing public heading or altered SPA scripts: {path}")
        total += len(data)
    print(json.dumps({"verified_routes":args.count,"scripts_byte_identical":True,"html_bytes":total,"spaSHA256":manifest['spaSHA256'],"dataSHA256":manifest['dataSHA256']},indent=2))


if __name__ == "__main__":
    try:
        main()
    except (KeyError, OSError, ValueError) as error:
        sys.exit(f"Prerender audit failed: {error}")
