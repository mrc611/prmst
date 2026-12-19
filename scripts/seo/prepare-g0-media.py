#!/usr/bin/env python3
"""Create a G0 test artifact from already built media without re-encoding images."""

import argparse
import hashlib
import json
from pathlib import Path
import re
import shutil
import sys


SLUG = re.compile(r"[a-z0-9]+(?:-[a-z0-9]+)*")
OLD_URL = re.compile(r"/store/catalog/[a-zA-Z0-9_.-]+\.webp")
VARIANTS = {"photos": "", "thumbnails": "-thumb"}


def prepare(baseline, staging, worker_template=None):
    baseline = baseline.resolve(strict=True)
    staging = staging.resolve()
    if staging == baseline or staging.is_relative_to(baseline):
        raise ValueError("Use a fresh output directory outside the baseline build")
    catalog_path = baseline / "store/catalog.json"
    catalog = json.loads(catalog_path.read_text(encoding="utf-8"))
    categories = {category["id"] for category in catalog["categories"]}
    # Use a stable owner for shared photos: the first model by code and index.
    # Reuse the same URL even across categories rather than downloading twice.
    mapping = {}
    sources = {}
    used_paths = set()
    for item in sorted(catalog["items"], key=lambda model: model["code"].lower()):
        category, code = item["category"], item["code"].lower()
        if category not in categories or not SLUG.fullmatch(category) or not SLUG.fullmatch(code):
            raise ValueError(f"Invalid category or model code for {item['id']}")
        for field, variant in VARIANTS.items():
            replacements = []
            for number, url in enumerate(item[field], 1):
                if not OLD_URL.fullmatch(url):
                    raise ValueError(f"Not an original local WebP URL: {url}")
                key = (url, field)
                if key not in mapping:
                    source = (baseline / url.lstrip("/")).resolve(strict=True)
                    if not source.is_relative_to(baseline) or not source.is_file():
                        raise ValueError(f"Invalid media input: {url}")
                    alias = f"/media/catalog/{category}/primestanki-{code}{variant}-{number}.webp"
                    if alias in used_paths:
                        raise ValueError(f"Alias assigned to more than one original: {alias}")
                    used_paths.add(alias)
                    mapping[key] = alias
                    sources[alias] = source
                replacements.append(mapping[key])
            item[field] = replacements
        if "source" in item:
            if "sourceUrl" in item and item["sourceUrl"] != item["source"]:
                raise ValueError(f"Conflicting source metadata for {item['id']}")
            item["sourceUrl"] = item.pop("source")
    if not sources:
        raise ValueError("Nothing to copy")
    staging.mkdir(parents=True, exist_ok=False)
    for alias, source in sources.items():
        destination = staging / alias.lstrip("/")
        destination.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(source, destination)
    out_catalog = staging / "store/catalog.json"
    out_catalog.parent.mkdir()
    out_catalog.write_text(json.dumps(catalog, ensure_ascii=False, separators=(",", ":")) + "\n", encoding="utf-8")
    # Embed only the map in the Go build; the original fingerprinted WebP files
    # remain in place for clients whose catalog has not refreshed yet.
    aliases = {alias: url.removeprefix("/store/") for (url, _), alias in mapping.items()}
    alias_json = json.dumps(aliases, sort_keys=True, separators=(",", ":"))
    (out_catalog.parent / "media-catalog-map.json").write_text(alias_json + "\n", encoding="utf-8")
    worker_path = worker_template or baseline / "store/pwa/sw.js"
    if worker_path.is_file():
        worker = worker_path.read_text(encoding="utf-8")
        if worker_template is not None:
            original = (baseline / "store/pwa/sw.js").read_text(encoding="utf-8")
            match = re.search(r"^const immutableAssets = new Set\((\[.*\])\);$", original, re.MULTILINE)
            marker = "/* STORE_IMMUTABLE_ASSETS */[]"
            if not match or worker.count(marker) != 1:
                raise ValueError("Cannot recover the baseline SW immutable asset list")
            worker = worker.replace(marker, json.dumps(json.loads(match[1]), separators=(",", ":")))
        cache_marker, assets_marker = "/* STORE_MEDIA_CACHE */null", "/* STORE_MEDIA_ASSETS */[]"
        if worker.count(cache_marker) == 1 and worker.count(assets_marker) == 1:
            version = hashlib.sha256(alias_json.encode()).hexdigest()[:16]
            worker = worker.replace(cache_marker, json.dumps(f"primestanki-store-media-v1-{version}"))
            worker = worker.replace(assets_marker, json.dumps(sorted(aliases), separators=(",", ":")))
            worker_out = staging / "store/pwa/sw.js"
            worker_out.parent.mkdir()
            worker_out.write_text(worker, encoding="utf-8")
    print(f"Prepared {len(sources)} WebP files and {len(catalog['items'])} catalog items in {staging}")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("baseline", type=Path, help="Frozen build containing store/catalog.json and its WebP files")
    parser.add_argument("staging", type=Path, help="A new directory for the candidate media and catalog; not a deployable build")
    parser.add_argument("--worker-template", type=Path, help="Use a G0 worker template with the snapshot's existing immutable assets")
    args = parser.parse_args()
    try:
        prepare(args.baseline, args.staging, args.worker_template)
    except (OSError, ValueError, TypeError, KeyError) as error:
        sys.exit(f"Could not prepare G0 media: {error}")


if __name__ == "__main__":
    main()
