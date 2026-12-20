#!/usr/bin/env python3
"""Download public G0 storefront assets for a paired loopback test of A."""

import argparse
from concurrent.futures import ThreadPoolExecutor
import hashlib
import json
from pathlib import Path
import re
import sys
from urllib.request import HTTPRedirectHandler, ProxyHandler, build_opener


ORIGIN = "https://primestanki.ru"
PUBLIC = (
    "/store/catalog.json", "/store/content.json", "/store/prime-logo.svg",
    "/store/pwa/sw.js", "/store/pwa/app.webmanifest", "/store/pwa/icon-180.png",
    "/store/pwa/icon-192.png", "/store/pwa/icon-512.png",
)
PHOTO = re.compile(r"/store/catalog/[\w.-]+\.[0-9a-f]{16}\.(?:520|1440)\.webp", re.ASCII)
MODEL = re.compile(rb"/store/oree-ph3015\.[0-9a-f]{16}\.usdz")


class NoRedirects(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def download(path):
    opener = build_opener(ProxyHandler({}), NoRedirects())
    for attempt in range(3):
        try:
            with opener.open(ORIGIN + path, timeout=25) as response:
                if response.geturl() != ORIGIN + path or response.status != 200:
                    raise ValueError(f"Unexpected response for {path}")
                data = response.read(16 * 1024 * 1024 + 1)
                if not data or len(data) > 16 * 1024 * 1024:
                    raise ValueError(f"Unexpected public asset size: {path}")
                return data
        except OSError:
            if attempt == 2:
                raise


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("output", type=Path)
    parser.add_argument("--sha256", required=True, help="The exact public HTML revision accepted as baseline")
    args = parser.parse_args()
    args.output.mkdir(parents=True, exist_ok=False)
    html = download("/")
    if hashlib.sha256(html).hexdigest() != args.sha256:
        raise ValueError("Public HTML changed; record a new baseline before testing G0")
    (args.output / "index.html").write_bytes(html)

    def save(path):
        data = download(path)
        if PHOTO.fullmatch(path):
            revision = path.rsplit(".", 3)[-3]
            if not hashlib.sha256(data).hexdigest().startswith(revision):
                raise ValueError(f"Public photo does not match its revision: {path}")
        target = args.output / path.lstrip("/")
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(data)
        return data

    catalog = json.loads(save("/store/catalog.json"))
    aliases = {url for item in catalog["items"] for field in ("photos", "thumbnails") for url in item[field]}
    manifest = json.loads(save("/store/media-catalog-map.json"))
    alias_shape = re.compile(r"/media/catalog/[a-z0-9-]+/primestanki-[a-z0-9-]+-[1-9][0-9]*\.webp")
    if not aliases or aliases != manifest.keys() or any(not alias_shape.fullmatch(path) for path in aliases):
        raise ValueError("Unexpected public G0 media mapping")
    photos = {"/store/" + relative for relative in manifest.values()}
    if not all(PHOTO.fullmatch(url) for url in photos):
        raise ValueError("Unexpected G0 backing media URL")
    models = {path.decode("ascii") for path in MODEL.findall(html)}
    if len(models) != 1:
        raise ValueError("Expected one fingerprinted showroom model")
    assets = sorted(photos | models | (set(PUBLIC) - {"/store/catalog.json"}))
    with ThreadPoolExecutor(max_workers=8) as workers:
        for _ in workers.map(save, assets):
            pass
    if download("/") != html or download("/store/catalog.json") != (args.output / "store/catalog.json").read_bytes():
        raise ValueError("Public release or catalog changed during snapshot")
    print(f"Snapshot: {len(catalog['items'])} products, {len(photos)} media files, HTML {args.sha256}")


if __name__ == "__main__":
    try:
        main()
    except (KeyError, OSError, TypeError, ValueError) as error:
        sys.exit(f"Snapshot failed: {error}")
