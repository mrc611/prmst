#!/usr/bin/env python3
"""Verify a prepared G0 build is correctly served on an isolated loopback stage."""

import argparse
from concurrent.futures import ThreadPoolExecutor
import hashlib
import json
from pathlib import Path
import re
import sys
from urllib.error import HTTPError
from urllib.parse import urlsplit
from urllib.request import ProxyHandler, Request, build_opener


URL = re.compile(r"/media/catalog/[a-z0-9]+(?:-[a-z0-9]+)*/primestanki-[a-z0-9]+(?:-[a-z0-9]+)*-[1-9][0-9]*\.webp")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("origin")
    parser.add_argument("artifact", type=Path)
    parser.add_argument("baseline_store", type=Path, help="frozen store directory containing index.html")
    args = parser.parse_args()
    parsed = urlsplit(args.origin)
    if parsed.scheme != "http" or parsed.hostname != "127.0.0.1" or not parsed.port or parsed.path not in ("", "/") or parsed.query or parsed.fragment or parsed.username is not None:
        raise ValueError("Use a loopback-only staging origin, never the production URL")
    origin = args.origin.rstrip("/")

    def request(path, headers=None):
        return build_opener(ProxyHandler({})).open(Request(origin + path, headers=headers or {}), timeout=15)

    with request("/readyz") as response:
        if json.load(response).get("status") != "ok":
            raise ValueError("Stage is not ready")
    with request("/store/") as response:
        if response.read() != (args.baseline_store / "index.html").read_bytes():
            raise ValueError("Storefront HTML/initial JS differs from the baseline")
    with request("/store/catalog.json") as response:
        live_catalog = json.load(response)
    manifest = json.loads((args.artifact / "store/media-catalog-map.json").read_text(encoding="utf-8"))
    urls = {url for item in live_catalog["items"] for field in ("photos", "thumbnails") for url in item[field]}
    if not urls or urls != manifest.keys() or any(not URL.fullmatch(url) for url in urls):
        raise ValueError("The public catalog does not match the G0 media manifest")

    def verify(url):
        expected = (args.artifact / url.lstrip("/")).read_bytes()
        with request(url) as response:
            if response.status != 200 or response.headers.get_content_type() != "image/webp" or not response.headers.get("ETag") or response.read() != expected:
                raise ValueError(f"Wrong media body or headers: {url}")
            return response.headers["ETag"]

    urls = sorted(urls)
    with ThreadPoolExecutor(max_workers=6) as pool:
        etags = list(pool.map(verify, urls))
    try:
        with request(urls[0], {"If-None-Match": etags[0]}):
            raise ValueError("The media ETag did not return 304")
    except HTTPError as error:
        if error.code != 304:
            raise
    with request("/store/" + manifest[urls[0]]) as response:
        if response.read() != (args.artifact / urls[0].lstrip("/")).read_bytes():
            raise ValueError("The fingerprinted legacy URL no longer serves the original bytes")
    with request("/store/pwa/sw.js") as response:
        expected_worker = (args.artifact / "store/pwa/sw.js").read_bytes()
        if response.headers.get("Service-Worker-Allowed") != "/" or response.read() != expected_worker:
            raise ValueError("The staged worker is wrong or cannot control root navigation")
    print(json.dumps({"catalog_cards": len(live_catalog["items"]), "media_200_with_exact_bytes": len(urls), "html_sha256": hashlib.sha256((args.baseline_store / "index.html").read_bytes()).hexdigest(), "etag_revalidation": 304, "legacy_url_compatible": True, "service_worker_verified": True}, indent=2))


if __name__ == "__main__":
    try:
        main()
    except (OSError, KeyError, TypeError, ValueError) as error:
        sys.exit(f"G0 staging check failed: {error}")
