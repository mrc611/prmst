"""Private storage for screened drawings attached to trial requests."""

import os
import re
import shutil
import subprocess
from contextlib import closing
from pathlib import Path
from tempfile import NamedTemporaryFile
from uuid import uuid4

from catalog_pages import ROOT
from leads import open_db


_directory = os.environ.get("DRAWING_DIRECTORY")
DIRECTORY = Path(_directory).resolve() if _directory else None
SCANNER = shutil.which(os.environ.get("CLAMSCAN_BIN", "clamscan"))
ENABLED = bool(DIRECTORY and ROOT not in DIRECTORY.parents and DIRECTORY != ROOT and SCANNER)
MAX_BYTES = 16 * 1024 * 1024
ACCEPT = {".dxf", ".dwg", ".step", ".stp", ".pdf"}
FILE_ID = r"[0-9a-f]{32}"


def create_table(db):
    db.execute("""CREATE TABLE IF NOT EXISTS drawings (
        file_id TEXT PRIMARY KEY, reference TEXT NOT NULL, name TEXT NOT NULL, size INTEGER NOT NULL
    )""")


def accepted_type(name, content):
    ext = Path(name).suffix.lower()
    start = content[:16384]
    return {
        ".pdf": lambda: start.startswith(b"%PDF-") and b"%%EOF" in content[-2048:],
        ".dwg": lambda: re.match(rb"AC10[0-9]{2}", start) is not None,
        ".step": lambda: start.lstrip().startswith(b"ISO-10303-21;"),
        ".stp": lambda: start.lstrip().startswith(b"ISO-10303-21;"),
        ".dxf": lambda: start.startswith(b"AutoCAD Binary DXF") or re.match(rb"\s*0\s+SECTION\s+", start) is not None,
    }.get(ext, lambda: False)()


def save_drawing(reference, filename, content):
    if not ENABLED:
        raise ValueError("Загрузка чертежей пока недоступна.")
    if (not filename or len(filename) > 160 or filename != Path(filename).name
            or re.search(r"[\\\x00-\x1f\x7f]", filename) or Path(filename).suffix.lower() not in ACCEPT
            or not 1 <= len(content) <= MAX_BYTES or not accepted_type(filename, content)):
        raise ValueError("Загрузите корректный DXF, DWG, STEP или PDF до 16 МБ.")
    DIRECTORY.mkdir(mode=0o700, parents=True, exist_ok=True)
    file_id = uuid4().hex
    target = DIRECTORY / file_id
    with closing(open_db()) as db, db:
        create_table(db)
        with NamedTemporaryFile(dir=DIRECTORY, delete=False) as file:
            temporary = Path(file.name)
            try:
                file.write(content)
                file.flush()
                scan = subprocess.run([SCANNER, "--no-summary", str(temporary)], timeout=25, capture_output=True, check=False)
                if scan.returncode != 0:
                    raise ValueError("Проверка безопасности не пройдена. Файл не сохранён.")
                db.execute("BEGIN IMMEDIATE")
                count, = db.execute("SELECT COUNT(*) FROM drawings WHERE reference=?", (reference,)).fetchone()
                if count >= 5:
                    raise ValueError("К одной задаче можно прикрепить до пяти чертежей.")
                db.execute("INSERT INTO drawings VALUES (?, ?, ?, ?)", (file_id, reference, filename, len(content)))
                temporary.replace(target)
                try:
                    db.commit()
                except Exception:
                    target.unlink(missing_ok=True)
                    raise
            finally:
                temporary.unlink(missing_ok=True)
    return file_id


def list_drawings(reference):
    if not ENABLED:
        return []
    with closing(open_db()) as db, db:
        create_table(db)
        return db.execute("SELECT file_id, name, size FROM drawings WHERE reference=? ORDER BY rowid", (reference,)).fetchall()


def get_drawing(reference, file_id):
    row = next((row for row in list_drawings(reference) if row[0] == file_id), None)
    if row:
        return row[1], (DIRECTORY / file_id).read_bytes()
    return None
