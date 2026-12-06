#!/usr/bin/env python3
"""Back up submitted tasks, application data and referenced drawings."""

import os
import re
import sqlite3
import tarfile
from contextlib import closing
from datetime import datetime, timezone
from pathlib import Path
from tempfile import TemporaryDirectory


database = Path(os.environ["LEADS_DB"]).resolve(strict=True)
output = Path(os.environ["BACKUP_DIRECTORY"]).resolve()
content_config = os.environ.get("SITE_CONTENT_FILE")
drawings = os.environ.get("DRAWING_DIRECTORY")


def main():
    output.mkdir(mode=0o700, parents=True, exist_ok=True)
    stamp = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%SZ")
    destination = output / f"primestanki-{stamp}.tar.gz"
    with TemporaryDirectory(prefix="primestanki-backup-", dir=output) as temp:
        paths = Path(temp)
        snapshot = paths / "leads.sqlite3"
        with closing(sqlite3.connect(database.as_uri() + "?mode=ro", uri=True)) as live, closing(sqlite3.connect(snapshot)) as copy:
            live.backup(copy)
            table = copy.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='drawings'").fetchone()
            files = [value[0] for value in copy.execute("SELECT file_id FROM drawings")] if table else []
        archive = paths / "backup.tar.gz"
        with tarfile.open(archive, "w:gz") as bundle:
            bundle.add(snapshot, arcname="leads.sqlite3")
            if content_config:
                bundle.add(Path(content_config), arcname="site.json")
            if drawings:
                for file_id in files:
                    if not re.fullmatch(r"[a-f0-9]{32}", file_id):
                        raise ValueError("Invalid drawing reference")
                    bundle.add(Path(drawings) / file_id, arcname="drawings/" + file_id)
        archive.chmod(0o600)
        archive.replace(destination)
    print(destination)


if __name__ == "__main__":
    main()
