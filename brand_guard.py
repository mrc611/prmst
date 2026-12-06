"""Check material included in the public deployment for forbidden names."""

import json
import re
import sys
import unicodedata
from pathlib import Path


ROOT = Path(__file__).resolve().parent
POLICY = json.loads((ROOT / "data" / "brand-policy.json").read_text(encoding="utf-8"))
WORDS = [re.sub(r"[\W_]", "", word.casefold()) for word in POLICY["words"]]
FACTORY_PATTERNS = [re.compile(pattern) for pattern in POLICY["patterns"]]
TEXT = {".html", ".js", ".mjs", ".json", ".css", ".svg", ".txt", ".xml", ".md", ".py", ".vtt", ".srt"}
MEDIA = {".png", ".jpg", ".jpeg", ".gif", ".webp", ".pdf", ".mp4", ".webm"}


def has_forbidden_name(value):
    normalized = unicodedata.normalize("NFKC", value).casefold()
    compact = re.sub(r"[\W_]", "", normalized)
    return any(word in compact for word in WORDS) or any(pattern.search(normalized) for pattern in FACTORY_PATTERNS)


def paths():
    yield from (ROOT / name for name in ("index.html", "styles.css", "app.js", "Vector.svg", "dark.svg", "light.svg", "catalog_pages.py"))
    yield from (ROOT / name for name in ("data/catalog.json", "data/site.json"))
    yield from (item for item in (ROOT / "assets").rglob("*") if item.is_file())


def inspect(path):
    if has_forbidden_name(path.relative_to(ROOT).as_posix()):
        return "имя файла"
    suffix = path.suffix.casefold()
    if suffix in TEXT and has_forbidden_name(path.read_text(encoding="utf-8", errors="replace")):
        return "содержимое файла"
    if suffix in MEDIA:
        data = path.read_bytes()
        # Inspect text stored in ordinary EXIF, XMP and file headers without scanning binary pixel data.
        markers = (b"Exif\x00\x00", b"<x:xmpmeta", b"http://ns.adobe.com/xap/", b"iTXt", b"tEXt", b"/Info")
        for marker in markers:
            start = data.find(marker)
            if start != -1 and has_forbidden_name(data[start:start + 16384].decode("utf-8", errors="ignore")):
                return "метаданные"
    return None


if __name__ == "__main__":
    failures = [(item.relative_to(ROOT), reason) for item in paths() if (reason := inspect(item))]
    for path, reason in failures:
        print(f"{path}: {reason}", file=sys.stderr)
    if failures:
        sys.exit(1)
    print("Brand check: OK")
