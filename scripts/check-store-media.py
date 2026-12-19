#!/usr/bin/env python3
"""Audit a built storefront, or compare a G0 candidate against a frozen build."""

import argparse
import hashlib
import json
from pathlib import Path
import re
import sys
from urllib.parse import urlsplit


LEGACY_PATH = re.compile(r"/store/catalog/[a-zA-Z0-9_.-]+\.webp")
G0_PATH = re.compile(r"/media/catalog/[a-z0-9]+(?:-[a-z0-9]+)*/primestanki-[a-z0-9]+(?:-[a-z0-9]+)*-[1-9][0-9]*\.webp")
PHOTO_FIELDS = ("photos", "thumbnails")


def inventory(root, *, candidate=False):
    root = root.resolve()
    catalog = json.loads((root / "store/catalog.json").read_text(encoding="utf-8"))
    categories = {category["id"] for category in catalog["categories"]}
    files = {}
    cards = {}
    source_fields = set()
    path_pattern = G0_PATH if candidate else LEGACY_PATH
    references = 0
    for item in catalog["items"]:
        item_id = item["id"]
        if item_id in cards:
            raise ValueError(f"Duplicate catalog item: {item_id}")
        if not item["photos"] or len(item["photos"]) != len(item["thumbnails"]):
            raise ValueError(f"Missing photos or mismatched thumbnails: {item_id}")
        cards[item_id] = {}
        for field in PHOTO_FIELDS:
            hashes = []
            for url in item[field]:
                if not path_pattern.fullmatch(url):
                    raise ValueError(f"Unexpected {field} URL for {item_id}: {url}")
                if candidate and url.split("/")[3] not in categories:
                    raise ValueError(f"Unknown media category for {item_id}: {url}")
                if url not in files:
                    file = (root / url.lstrip("/")).resolve(strict=True)
                    if not file.is_relative_to(root):
                        raise ValueError(f"Media file is outside the build: {url}")
                    data = file.read_bytes()
                    if len(data) < 20 or data[:4] != b"RIFF" or data[8:12] != b"WEBP" or int.from_bytes(data[4:8], "little") + 8 != len(data):
                        raise ValueError(f"Invalid WebP container: {url}")
                    files[url] = (len(data), hashlib.sha256(data).hexdigest())
                hashes.append(files[url][1])
                references += 1
            cards[item_id][field] = hashes
        for field, value in item.items():
            if "maihong.ru" not in json.dumps(value).lower():
                continue
            host = urlsplit(value).hostname if isinstance(value, str) else None
            if field not in {"source", "sourceUrl"} or host not in {"maihong.ru", "www.maihong.ru"}:
                raise ValueError(f"Unexpected maihong.ru reference for {item_id}: {field}")
            source_fields.add(field)
    if not cards:
        raise ValueError("The catalog is empty")
    return cards, {
        "cards": len(cards),
        "media_references": references,
        "unique_urls": len(files),
        "total_media_bytes": sum(size for size, _ in files.values()),
        "catalog_fields_containing_maihong_ru": sorted(source_fields),
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("baseline", type=Path, help="Frozen build root (contains store/catalog.json)")
    parser.add_argument("candidate", type=Path, nargs="?", help="G0 build root with /media/catalog/ URLs")
    args = parser.parse_args()
    try:
        before, summary = inventory(args.baseline)
        report = {"baseline": summary}
        if args.candidate:
            after, report["candidate"] = inventory(args.candidate, candidate=True)
            if before.keys() != after.keys():
                raise ValueError("Catalog items changed in G0")
            for item_id, photos in before.items():
                if photos != after[item_id]:
                    raise ValueError(f"Media bytes or photo order changed for {item_id}")
            report["byte_identical_per_photo_and_thumbnail"] = True
    except (OSError, ValueError, TypeError, KeyError) as error:
        print(f"Store media gate failed: {error}", file=sys.stderr)
        return 1
    print(json.dumps(report, indent=2))
    return 0


if __name__ == "__main__":
    sys.exit(main())
