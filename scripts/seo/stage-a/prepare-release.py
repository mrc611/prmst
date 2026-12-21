#!/usr/bin/env python3
"""Prepare a verified Stage A overlay for the currently deployed G0 source tree. No deployment."""

import argparse
import hashlib
from pathlib import Path
import re
import sys
import tempfile


BASE = {
    "cmd/api/main.go": "37cbfb8dbf0d06a0d6c376f871a5fdb0bc29474c6cc4ff225eb4141d290326d6",
    "cmd/api/web/store/index.html": "d64b4fc3d0cd61031a2b5d9459d253172480c4f16e48959049b0a953f0ae0cca",
    "cmd/api/web/store/pwa/sw.js": "e0cad1b60e26f8340ec3a49f4ee6db86d4c41079bb622de744b48ddf11a9e984",
}
CANDIDATE_HTML = "b59efc198a71b6ef47b7a635f844b4047fb7ab75aa579283afd6f54cc3fd26f4"
CANDIDATE_SW = "0e049b18220e326c1bcbfd52681090175a5af02a08b737debfb145618c7c8f56"
ANCHOR = '\tmux.Handle("GET /store", http.RedirectHandler("/store/", http.StatusTemporaryRedirect))'
ROUTES = '''\tdocuments, err := newStoreDocumentHandler(store)
\tif err != nil {
\t\tpanic(err)
\t}
\tfor _, path := range []string{"/catalog", "/catalog/", "/legal/", "/about", "/about/"} {
\t\tmux.HandleFunc("GET "+path, documents)
\t}
'''


def digest(data):
    return hashlib.sha256(data).hexdigest()


def verify(path, expected, root=None):
    path = path.resolve(strict=True)
    if root is not None and not path.is_relative_to(root):
        raise ValueError(f"Input points outside the frozen G0 source: {path.name}")
    data = path.read_bytes()
    if digest(data) != expected:
        raise ValueError(f"Unexpected checksum: {path.name}")
    return data


def generate_worker(template, previous):
    worker = template.read_text(encoding="utf-8")
    old = previous.decode("utf-8")
    for pattern, marker in (
        (r'^const immutableAssets = new Set\((\[.*\])\);$', '/* STORE_IMMUTABLE_ASSETS */[]'),
        (r'^const mediaAssets = new Set\((\[.*\])\);$', '/* STORE_MEDIA_ASSETS */[]'),
        (r'^const mediaCache = ("primestanki-store-media-v1-[0-9a-f]{16}");$', '/* STORE_MEDIA_CACHE */null'),
    ):
        matches = re.findall(pattern, old, re.MULTILINE)
        if len(matches) != 1 or not matches[0] or worker.count(marker) != 1:
            raise ValueError(f"Unrecognized worker input: {marker}")
        worker = worker.replace(marker, matches[0])
    data = worker.encode("utf-8")
    if digest(data) != CANDIDATE_SW:
        raise ValueError("Worker differs from the tested A artifact")
    return data


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("baseline", type=Path, help="Frozen G0 server sources")
    p.add_argument("html", type=Path, help="Rebuilt Stage A HTML")
    p.add_argument("worker_template", type=Path, help="Stage A frontend's site-client/store/pwa/sw.js")
    p.add_argument("output", type=Path, help="New directory for the four-file overlay")
    args = p.parse_args()
    base = args.baseline.resolve(strict=True)
    output = args.output.resolve()
    if output.is_relative_to(base) or output.exists():
        raise ValueError("Use a new output directory outside the frozen G0 source")
    checked = {name: verify(base / name, expected, base) for name, expected in BASE.items()}
    main_go = checked['cmd/api/main.go'].decode("utf-8")
    if main_go.count(ANCHOR) != 1 or 'newStoreMediaHandler(store)' not in main_go:
        raise ValueError("The verified G0 route anchor is not unique or media routing is missing")
    html = verify(args.html, CANDIDATE_HTML)
    from_path = Path(__file__).resolve().parent
    changes = {
        'cmd/api/main.go': main_go.replace(ANCHOR, ROUTES + ANCHOR).encode("utf-8"),
        'cmd/api/store_routes.go': (from_path / 'store_routes.go.txt').read_bytes(),
        'cmd/api/web/store/index.html': html,
        'cmd/api/web/store/pwa/sw.js': generate_worker(args.worker_template, checked['cmd/api/web/store/pwa/sw.js']),
    }
    output.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=output.parent, prefix="a-overlay-") as temp:
        staged = Path(temp) / 'overlay'
        for name, data in changes.items():
            dest = staged / name
            dest.parent.mkdir(parents=True, exist_ok=True)
            dest.write_bytes(data)
        (staged / 'SHA256SUMS').write_text(''.join(f'{digest(data)}  {name}\n' for name, data in changes.items()))
        staged.rename(output)
    print(f'Prepared {len(changes)} verified files in {output}. Nothing was deployed.')


if __name__ == '__main__':
    try:
        main()
    except (OSError, UnicodeError, ValueError) as error:
        sys.exit(f'Stage A overlay refused: {error}')
