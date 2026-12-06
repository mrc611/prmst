"""First-party, consented funnel events with no contact data."""

import hashlib
import os
import re
import time
from contextlib import closing

from leads import ENABLED as LEADS_ENABLED, open_db
from catalog_pages import PUBLISHED


_counter = os.environ.get("METRIKA_ID", "")
COUNTER = int(_counter) if re.fullmatch(r"[1-9][0-9]{0,11}", _counter) else None
ENABLED = LEADS_ENABLED and (os.environ.get("ANALYTICS_ENABLED") == "1" or COUNTER is not None)
EVENTS = {"view", "operation", "parameters", "conditions", "shortlist", "compare", "lead_form", "lead_sent",
          "shop_checkout", "shop_sent"}
OPERATIONS = {"sheet", "tube", "bend", "turn", "mill", "weld", "punch", "parts"}


def markup():
    if not ENABLED:
        return ""
    return (f'<meta name="prime-analytics" content="{COUNTER or 0}">'
            '<script defer src="/assets/analytics.js"></script>')


def inject(html):
    settings = '<button class="plain" type="button" data-analytics-settings>Настройки аналитики</button>' if ENABLED else ""
    return html.replace("<!-- site-analytics -->", markup()).replace("<!-- analytics-settings -->", settings)


def create_table(db):
    db.execute("""CREATE TABLE IF NOT EXISTS funnel_events (
        event TEXT NOT NULL, session TEXT NOT NULL, operation TEXT NOT NULL,
        step INTEGER NOT NULL, created_at INTEGER NOT NULL
    )""")
    db.execute("CREATE INDEX IF NOT EXISTS funnel_events_by_time ON funnel_events(created_at)")
    db.execute("""CREATE TABLE IF NOT EXISTS funnel_experiments (
        experiment TEXT NOT NULL, cohort TEXT NOT NULL, session TEXT NOT NULL,
        event TEXT NOT NULL, created_at INTEGER NOT NULL,
        PRIMARY KEY (experiment, cohort, session, event)
    )""")


def record_event(data):
    if not isinstance(data, dict):
        return False
    event, session, operation, step = (data.get(key) for key in ("event", "session", "operation", "step"))
    if not isinstance(event, str) or event not in EVENTS or not isinstance(session, str) or not re.fullmatch(r"[0-9a-f-]{36}", session):
        return False
    if not isinstance(operation, str) or (operation and operation not in OPERATIONS) or type(step) is not int or not 0 <= step <= 20:
        return False
    digest = hashlib.sha256(session.encode()).hexdigest()
    now = int(time.time())
    experiment = PUBLISHED.get("startExperiment")
    cohort = data.get("cohort")
    with closing(open_db()) as db, db:
        create_table(db)
        db.execute("INSERT INTO funnel_events VALUES (?, ?, ?, ?, ?)", (event, digest, operation, step, now))
        if experiment and cohort in ("a", "b"):
            db.execute("INSERT OR REPLACE INTO funnel_experiments VALUES (?, ?, ?, ?, ?)",
                       (experiment["id"], cohort, digest, event, now))
        if now % 3600 < 5:
            db.execute("DELETE FROM funnel_events WHERE created_at < ?", (now - 90 * 86400,))
            db.execute("DELETE FROM funnel_experiments WHERE created_at < ?", (now - 90 * 86400,))
    return True


def last_month(db):
    if not ENABLED:
        return []
    create_table(db)
    return db.execute("""SELECT event, COUNT(DISTINCT session), COUNT(*) FROM funnel_events
        WHERE created_at >= ? GROUP BY event ORDER BY event""", (int(time.time()) - 30 * 86400,)).fetchall()


def experiment_stats(db):
    if not ENABLED or not PUBLISHED.get("startExperiment"):
        return []
    experiment = PUBLISHED["startExperiment"]["id"]
    create_table(db)
    return db.execute("""SELECT cohort, event, COUNT(*) FROM funnel_experiments WHERE experiment=?
        AND event IN ('view', 'shortlist', 'lead_sent') GROUP BY cohort, event""", (experiment,)).fetchall()
