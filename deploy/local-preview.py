#!/usr/bin/env python3
"""Start the full local preview with an isolated database."""

import argparse
import json
import os
import sys
from datetime import datetime, time, timedelta, timezone
from pathlib import Path
from tempfile import NamedTemporaryFile


ROOT = Path(__file__).resolve().parents[1]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port", type=int, default=4183)
    parser.add_argument("--staff-users", type=Path, help="Private Basic Auth users file for the local staff area")
    args = parser.parse_args()
    if not 1024 <= args.port <= 65535:
        parser.error("Use a port between 1024 and 65535")

    state = (Path.home() / ".local" / "state" / "primestanki-preview").resolve()
    if state == ROOT or ROOT in state.parents:
        parser.error("Preview data must be outside the project directory")
    state.mkdir(mode=0o700, parents=True, exist_ok=True)
    if state.stat().st_mode & 0o077:
        parser.error("Preview data directory must be private")

    content = json.loads((ROOT / "data" / "site.json").read_text(encoding="utf-8"))
    if not content.get("demoSlots"):
        moscow = timezone(timedelta(hours=3))
        date = datetime.now(moscow).date() + timedelta(days=1)
        content["demoSlots"] = [
            {"id": f"preview-{date}-{hour}", "startsAt": datetime.combine(date, time(hour), moscow).isoformat()}
            for hour in (11, 15)
        ]
    config = state / "site.json"
    with NamedTemporaryFile(mode="w", encoding="utf-8", dir=state, delete=False) as file:
        temporary = Path(file.name)
        try:
            json.dump(content, file, ensure_ascii=False)
            file.flush()
            temporary.replace(config)
        finally:
            temporary.unlink(missing_ok=True)

    env = {key: os.environ[key] for key in ("HOME", "PATH", "TMPDIR", "LANG", "LC_ALL") if key in os.environ}
    env.update(
        HOST="127.0.0.1",
        PORT=str(args.port),
        SITE_ORIGIN=f"http://127.0.0.1:{args.port}",
        SITE_CONTENT_FILE=str(config),
        LEADS_DB=str(state / "leads.sqlite3"),
        LEADS_PRIVACY_URL="/preview-info/",
        PRIME_PREVIEW_MODE="1",
        PYTHONDONTWRITEBYTECODE="1",
    )
    if args.staff_users:
        env["STAFF_USERS_FILE"] = str(args.staff_users.resolve(strict=True))
    for key in ("MISTRAL_API_KEY", "MISTRAL_MODEL"):
        if key in os.environ:
            env[key] = os.environ[key]
    os.execve(sys.executable, [sys.executable, str(ROOT / "server.py")], env)


if __name__ == "__main__":
    main()
