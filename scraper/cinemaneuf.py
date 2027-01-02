"""Cinema Neuf (the film club at Chateau Neuf, Slemdalsveien 15, Oslo), from the programme file its own site reads:
semesters/<year>/<Spring|Fall>/Program_<Spring|Fall>_<year>.tsv, one row per screening. Anyone over 18 can come; it takes a
film club membership and a ticket. The file also holds the club's working notes, of which only the status is read (a
cancelled row is left out, a free screening marked); prices and rights notes are not published.
"""
import json
import re
import sys
import urllib.error
from datetime import datetime, timedelta
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
from sources import film, get  # noqa: E402

SITE = "https://cinemaneuf.apps.neuf.no"
TICKETS = "https://billetto.no/users/det-norske-studentersamfund--acc690cc-2384-487f-8a5a-6d703bbca946"  # who runs Cinema Neuf
CINEMA = "Cinema Neuf"
PRICE = 60  # the ticket for non-students (cinemaneuf.apps.neuf.no/html/info/info.html), membership on top
STATUS_COLUMN = "Status  / kommentar"


def semester(d):
    return ("Spring" if d.month <= 6 else "Fall", d.year)


def rows(season, year):
    """The programme file's rows; None when that semester has no file."""
    try:
        text = get(f"{SITE}/semesters/{year}/{season}/Program_{season}_{year}.tsv")
    except urllib.error.HTTPError as e:
        if e.code == 404:
            return None
        raise
    lines = text.lstrip("\ufeff").splitlines()
    head = lines[0].split("\t")
    if not {"date", "screeningStartTime", "title", "releaseYear"} <= set(head):
        raise RuntimeError("the programme file's columns have changed")
    return [dict(zip(head, line.split("\t"))) for line in lines[1:]]


def name(title, year):
    """(title, year, original title): the programme writes some as "Cat City (Macskafogó)" or "Suspiria (1977)"."""
    m = re.match(r"(.+?)\s*\(([^()]*)\)$", title)
    if not m:
        return title, year, ""
    inside = m[2].strip()
    if re.fullmatch(r"(19|20)\d\d", inside):
        return m[1], year or inside, ""
    if re.fullmatch(r"short ?film", inside, re.I):
        return m[1], year, ""
    return m[1], year, inside


def fetch_all(now):
    # This semester and the next; the next one's file appears when its programme is ready.
    found = [rows(*semester(now)), rows(*semester(now + timedelta(days=184)))]
    if all(r is None for r in found) and rows(*semester(now - timedelta(days=184))) is None:
        raise RuntimeError("no programme file for last, this or next semester; has the site moved them?")
    films = {}
    for r in (r for part in found if part for r in part):
        status = (r.get(STATUS_COLUMN) or "").strip().lower()
        title, year = (r.get("title") or "").strip(), (r.get("releaseYear") or "").strip()
        if not title or status.startswith("utgår"):
            continue
        try:
            t = datetime.strptime(f"{r['date'].strip()} {r['screeningStartTime'].strip()}", "%Y-%m-%d %H:%M")
        except ValueError:
            continue
        if t < now:  # only what's coming: a past screening must not tie a film now showing elsewhere to this club
            continue
        title, year, original = name(title, year if year.isdigit() else "")
        slug = re.sub(r"[^\w]+", "-", f"{title} {year}".lower()).strip("-")
        f = films.get(slug)
        if not f:
            runtime = re.match(r"\s*(\d+)", r.get("duration") or "")
            f = films[slug] = film(title=title, alt=original, year=year, runtime=int(runtime[1]) if runtime else 0,
                                   director=(r.get("director") or "").strip(),
                                   links=[{"label": "Cinema Neuf", "url": f"{SITE}/html/program.html#{slug}"}])
        gauge = re.search(r"\b(16|35|70)\s?mm\b", r.get("format") or "", re.I)
        f["shows"].append({
            "t": t.strftime("%Y-%m-%dT%H:%M"), "cinema": CINEMA, "screen": "",
            "tags": [f"{gauge[1]}mm"] if gauge else [], "note": "18+ · students pay less",
            "ticket": TICKETS, "status": "", "dub": False, "en": (r.get("subtitles") or "").strip() == "English",
            "club": True, "entry": 0 if status.startswith("gratis") else PRICE,
        })
    return list(films.values())


if __name__ == "__main__":
    print(json.dumps(fetch_all(datetime.now()), ensure_ascii=False, indent=1))
