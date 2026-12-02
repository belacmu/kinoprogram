"""Source health: notice when a scraper quietly stops working, and email the maintainer.

build.py calls `record(name, film_count, error)` for every source it fetches and `save(now)` at the end of the run, which
updates state/health.json (committed with the other state). A source counts as bad for a run when it raised or came back
with no films, which is also how a changed page or an expired login shows up, since the scrapers return nothing then.

The workflow then runs `python scraper/health.py`, which emails GMAIL_USER (the same Gmail account the daily email uses) when a
source has been bad for THRESHOLD runs in a row, reminds every REMIND_DAYS days while it stays broken, and says so when it recovers.
A source that was never seen working is still reported once it has been bad that long.

Environment (only for sending): GMAIL_USER, GMAIL_APP_PASSWORD. Without them the report is printed instead.
"""
import json
import os
import smtplib
import sys
from datetime import datetime
from email.message import EmailMessage
from email.utils import formataddr
from pathlib import Path

PATH = Path(__file__).resolve().parent.parent / "state" / "health.json"
THRESHOLD = 3     # consecutive bad runs before the first alert (the workflow runs about 7 times a day)
REMIND_DAYS = 7   # while a source stays broken, remind this often
FMT = "%Y-%m-%dT%H:%M"

_run = {}  # this run's results: name -> (film count, error text)


def record(name, count, error=""):
    """Note how a source did this run. An exception message goes in `error`; zero films without one still counts as bad."""
    _run[name] = (count, error or ("" if count else "returned no films"))


def load():
    try:
        return json.loads(PATH.read_text())
    except (OSError, ValueError):
        return {}


def save(now):
    """Fold this run's results into state/health.json. Sources not fetched this run (other regions) are left as they were."""
    if not _run:
        return
    state = load()
    now_s = now.strftime(FMT)
    for name, (count, error) in _run.items():
        rec = state.setdefault(name, {"bad": 0, "since": "", "lastOk": "", "alerted": "", "error": "", "count": 0})
        rec["count"] = count
        if error:
            rec["bad"] += 1
            rec["since"] = rec["since"] or now_s
            rec["error"] = error[:300]
        else:
            rec.update(bad=0, since="", lastOk=now_s, error="")
    PATH.parent.mkdir(parents=True, exist_ok=True)
    PATH.write_text(json.dumps(state, ensure_ascii=False, indent=1, sort_keys=True))


def due(state, now):
    """(sources to alert about, sources that recovered), by the rules in the module docstring."""
    broken, recovered = [], []
    for name, rec in sorted(state.items()):
        if rec["bad"] >= THRESHOLD:
            last = rec["alerted"] and datetime.strptime(rec["alerted"], FMT)
            if not last or (now - last).days >= REMIND_DAYS:
                broken.append(name)
        elif rec["alerted"] and not rec["bad"]:
            recovered.append(name)
    return broken, recovered


def compose(state, broken, recovered):
    lines = []
    for name in broken:
        r = state[name]
        lines.append(f"• {name}: not working since {r['since'].replace('T', ' ')} ({r['bad']} runs in a row). {r['error']}"
                     + (f" Last worked {r['lastOk'].replace('T', ' ')}." if r["lastOk"] else ""))
    for name in recovered:
        lines.append(f"• {name}: working again ({state[name]['count']} films).")
    subject = ("Cinecrab: " + ", ".join(broken) + " stopped working") if broken else ("Cinecrab: " + ", ".join(recovered) + " is working again")
    return subject, "\n".join(lines)


def send(subject, body):
    user, pw = os.environ["GMAIL_USER"], os.environ["GMAIL_APP_PASSWORD"]
    msg = EmailMessage()
    msg["From"] = formataddr(("Cinecrab", user))
    msg["To"] = user
    msg["Subject"] = subject
    msg.set_content(body)
    with smtplib.SMTP_SSL("smtp.gmail.com", 465, timeout=60) as smtp:
        smtp.login(user, pw)
        smtp.send_message(msg)


def notify(now, dry_run=False):
    state = load()
    broken, recovered = due(state, now)
    for name, r in sorted(state.items()):
        if r["bad"]:
            print(f"::warning::{name}: {r['error']} ({r['bad']} runs)")
    if not broken and not recovered:
        print("Source health: nothing new to report.")
        return
    subject, body = compose(state, broken, recovered)
    print(subject + "\n" + body)
    if dry_run or not (os.environ.get("GMAIL_USER") and os.environ.get("GMAIL_APP_PASSWORD")):
        print("(not sent)")
        return
    send(subject, body)
    now_s = now.strftime(FMT)
    for name in broken:
        state[name]["alerted"] = now_s
    for name in recovered:
        state[name]["alerted"] = ""
    PATH.write_text(json.dumps(state, ensure_ascii=False, indent=1, sort_keys=True))


if __name__ == "__main__":
    notify(datetime.now(), dry_run="--dry-run" in sys.argv)
