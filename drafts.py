"""Anonymous server-side persistence for the selection wizard."""

import hashlib
import re
import secrets
import time
from contextlib import closing

from catalog_pages import SELECTOR
from leads import open_db


COOKIE = "prime_draft"
AGE = 30 * 86400
TOKEN = re.compile(r"[A-Za-z0-9_-]{43}")


def valid_route(path):
    if not isinstance(path, str) or len(path) > 400 or not re.fullmatch(r"/podbor/[a-z0-9/-]+", path):
        return False
    _, _, op, *answers = path.split("/")
    if op not in SELECTOR["ladders"]:
        return False
    steps = SELECTOR["ladders"][op]
    all_steps = steps + ([] if op == "parts" else SELECTOR["conditions"])
    if answers and answers[-1] == "skip":
        answers.pop()
        if op == "parts" or len(answers) < {"sheet": 3, "weld": 2}.get(op, len(steps)):
            return False
    return len(answers) <= len(all_steps) and all(value in dict(step["values"]) for value, step in zip(answers, all_steps))


def create_table(db):
    db.execute("""CREATE TABLE IF NOT EXISTS selector_drafts (
        visitor TEXT PRIMARY KEY, route TEXT NOT NULL, changed_at INTEGER NOT NULL
    )""")


def load_draft(token):
    if not isinstance(token, str) or not TOKEN.fullmatch(token):
        return None
    digest = hashlib.sha256(token.encode()).hexdigest()
    with closing(open_db()) as db, db:
        create_table(db)
        row = db.execute("SELECT route FROM selector_drafts WHERE visitor=? AND changed_at>?",
                         (digest, int(time.time()) - AGE)).fetchone()
    return row[0] if row and valid_route(row[0]) else None


def save_draft(token, route):
    if not valid_route(route):
        raise ValueError("Недопустимый адрес подбора.")
    if not isinstance(token, str) or not TOKEN.fullmatch(token):
        token = secrets.token_urlsafe(32)
    digest = hashlib.sha256(token.encode()).hexdigest()
    now = int(time.time())
    with closing(open_db()) as db, db:
        create_table(db)
        db.execute("""INSERT INTO selector_drafts VALUES (?, ?, ?)
                    ON CONFLICT(visitor) DO UPDATE SET route=excluded.route, changed_at=excluded.changed_at""", (digest, route, now))
        if now % 3600 < 5:
            db.execute("DELETE FROM selector_drafts WHERE changed_at<=?", (now - AGE,))
    return token
