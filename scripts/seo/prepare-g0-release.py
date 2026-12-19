#!/usr/bin/env python3
"""Prepare only the verified G0 source overlay. Never builds or deploys a service."""

import argparse
import hashlib
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile


INPUTS = {
    "cmd/api/main.go": "73abb745403abcfb6168395ed0865cff94a0fea04ca627af9df8a459950babbe",
    "cmd/api/web/store/index.html": "d64b4fc3d0cd61031a2b5d9459d253172480c4f16e48959049b0a953f0ae0cca",
    "cmd/api/web/store/catalog.json": "5f91290b76e192971717388c1decdcb2cc225b4a04ba54000db5f3fa32bbb946",
    "cmd/api/web/store/pwa/sw.js": "72c61bb194f77da58a78c7cd1cdd9d137d06d42e94a12e37461fbc19e0790470",
}
ACCEPTED = {
    "cmd/api/main.go": "37cbfb8dbf0d06a0d6c376f871a5fdb0bc29474c6cc4ff225eb4141d290326d6",
    "cmd/api/store_media.go": "300d169c48869f80bbccf59b9bfd56a0764c58fd049bd9f09a99b6573abe7b7e",
    "cmd/api/store_media_test.go": "6fe043cf5ebcf0adb08376abc1a719a29197947ba2439f50a20a80ae2bf7c181",
    "cmd/api/web/store/catalog.json": "99e0ae9759b4acb40cfe36c3608ef209e1772bb6434b2ade7e3ac0a52ee4792e",
    "cmd/api/web/store/media-catalog-map.json": "1edfd20da82e735a0d49bce573f532f7c58ebd691361c0356ecb1eaa8223ebfc",
    "cmd/api/web/store/pwa/sw.js": "e0cad1b60e26f8340ec3a49f4ee6db86d4c41079bb622de744b48ddf11a9e984",
}
ANCHOR = '\tmux.Handle("GET /store", http.RedirectHandler("/store/", http.StatusTemporaryRedirect))'
G0_ROUTE = '\tmedia, err := newStoreMediaHandler(store)\n\tif err != nil {\n\t\tpanic(err)\n\t}\n\tmux.Handle("GET /media/catalog/", media)\n'


def verify(root, manifest):
    for name, expected in manifest.items():
        path = (root / name).resolve(strict=True)
        if not path.is_relative_to(root) or not path.is_file():
            raise ValueError(f"Invalid path in release: {name}")
        if hashlib.sha256(path.read_bytes()).hexdigest() != expected:
            raise ValueError(f"Release checksum mismatch: {name}")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("baseline", type=Path, help="Read-only source tree of the frozen production release")
    parser.add_argument("output", type=Path, help="New directory for the verified overlay")
    args = parser.parse_args()
    source = args.baseline.resolve(strict=True)
    output = args.output.resolve()
    if output.is_relative_to(source) or output.exists():
        raise ValueError("Use a new output directory outside the frozen source tree")
    repo = Path(__file__).resolve().parents[2]
    verify(source, INPUTS)
    main_go = (source / "cmd/api/main.go").read_text(encoding="utf-8")
    if main_go.count(ANCHOR) != 1:
        raise ValueError("Release route anchor is not unique")
    output.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix="g0-prepare-", dir=output.parent) as temp:
        work = Path(temp)
        base_web = source / "cmd/api/web"
        media = work / "media"
        overlay = work / "overlay"
        subprocess.run([sys.executable, str(repo / "scripts/seo/prepare-g0-media.py"), str(base_web), str(media), "--worker-template", str(repo / "scripts/seo/g0-worker.template.js")], check=True)
        subprocess.run([sys.executable, str(repo / "scripts/check-store-media.py"), str(base_web), str(media)], check=True)
        (overlay / "cmd/api/web/store/pwa").mkdir(parents=True)
        (overlay / "cmd/api/main.go").write_text(main_go.replace(ANCHOR, G0_ROUTE + ANCHOR), encoding="utf-8")
        for name in ("cmd/api/store_media.go", "cmd/api/store_media_test.go"):
            shutil.copyfile(repo / name, overlay / name)
        for name in ("catalog.json", "media-catalog-map.json", "pwa/sw.js"):
            shutil.copyfile(media / "store" / name, overlay / "cmd/api/web/store" / name)
        verify(overlay, ACCEPTED)
        (overlay / "SHA256SUMS").write_text("".join(f"{digest}  {name}\n" for name, digest in ACCEPTED.items()), encoding="utf-8")
        overlay.rename(output)
    print(f"Verified all {len(ACCEPTED)} changes against the accepted stage: {output}")


if __name__ == "__main__":
    try:
        main()
    except (OSError, ValueError, subprocess.SubprocessError) as error:
        sys.exit(f"G0 release overlay refused: {error}")
