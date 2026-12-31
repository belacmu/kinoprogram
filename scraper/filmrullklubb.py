"""Oslo Filmrullklubb (film prints only, in Laben at Kulturhuset): each screening is a post on oslofilmrullklubb.no, read
through the site's WordPress API. A post titled "The Woman in the Window (1944) 25. november" or "Marilyn Monroe i
«Bus Stop (1956)» 13. januar" is a screening; posts without a film's year and a date are news. Screenings elsewhere and
double bills are left out. It takes a film club membership and a ticket, both bought at the door.
"""
import html
import json
import re
import sys
from datetime import datetime, timedelta
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
from sources import film, get, text  # noqa: E402

API = "https://www.oslofilmrullklubb.no/wp-json/wp/v2/posts?per_page=20&_fields=date,title,link,content"
CINEMA = "Oslo Filmrullklubb"
PRICE = 140  # one ticket (oslofilmrullklubb.no/om-oss), membership on top; passes make it less
START = "19:00"  # "Dørene åpner 18, filmstart litt etter 19"
MONTHS = {m: i + 1 for i, m in enumerate(
    "januar februar mars april mai juni juli august september oktober november desember".split())}
DATE = re.compile(r"(\d{1,2})\.\s*(" + "|".join(MONTHS) + r")\s*$", re.I)


def screening(title, posted):
    """(film title, year, date) from a post's title; None for other posts."""
    when = DATE.search(title)
    years = re.findall(r"\((\d{4})\)", title)
    if not when or len(years) != 1:
        return None
    name = title[:when.start()]
    quoted = re.search(r"«(.+?)\s*\(\d{4}\)\s*»", name)
    name = quoted[1] if quoted else re.sub(r"\s*\(\d{4}\).*$", "", name)
    day = datetime(posted.year, MONTHS[when[2].lower()], int(when[1]))
    if day < posted - timedelta(days=1):  # posted in December for January
        day = day.replace(year=day.year + 1)
    return name.strip(), years[0], day


def fetch_all(now):
    posts = json.loads(get(API))
    if not posts:
        raise RuntimeError("no posts from the Filmrullklubb site")
    films = []
    for p in posts:
        found = screening(html.unescape(p["title"]["rendered"]).strip(), datetime.fromisoformat(p["date"]))
        body = text(p["content"]["rendered"])
        if not found or "Kulturhuset" not in body:
            continue
        title, year, day = found
        start = re.search(r"(?:film|visnings)start[^\d]{0,15}(\d{1,2})(?:[.:](\d\d))?", body, re.I)
        clock = f"{int(start[1]):02d}:{start[2] or '00'}" if start else START
        if f"{day:%Y-%m-%d}T{clock}" < now.strftime("%Y-%m-%dT%H:%M"):  # past: see cinemaneuf.py
            continue
        films.append(film(title=title, year=year, links=[{"label": "Filmrullklubb", "url": p["link"]}], shows=[{
            "t": f"{day:%Y-%m-%d}T{clock}", "cinema": CINEMA, "screen": "Laben, Kulturhuset", "tags": [],
            "note": "Shown on film · tickets at the door", "ticket": p["link"], "status": "", "dub": False, "en": False,
            "club": True, "entry": PRICE,
        }]))
    return films


if __name__ == "__main__":
    print(json.dumps(fetch_all(datetime.now()), ensure_ascii=False, indent=1))
