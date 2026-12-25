#!/usr/bin/env python3
"""site/ratings-wanted.json: the films whose Letterboxd rating extension/ should fetch when its user opens their pages.

Films with an IMDb or TMDB id that have tickets on sale, or are already out somewhere (a re-release: it has ratings, so it's
wanted as soon as it shows up). One is wanted when it was never asked, or its rating is over a month old; for a film out more than
three months, over a year old and only if it has a showing again. One without a rating
is asked again weekly, but not before its first release, and then from that day. Never asked come first. Reads site/data/*.json (scraper/build.py) and
state/film-registry.json.
"""
import json
from datetime import date, timedelta
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
NO_RATING_DAYS = 7
RATED_DAYS = 30       # a film out in the last NEW_DAYS
OLD_RATED_DAYS = 365  # an older one, and only when it's showing again
NEW_DAYS = 91


def wanted(films, cards, today):
    out = {}
    for f in films:
        ext = f.get("ext") or {}
        meta = (cards.get(f["id"]) or {}).get("meta") or {}
        released = meta.get("released") or ""  # TMDB's first release anywhere
        old = str(f.get("year") or "9999") < str(today.year)
        out_already = released <= today.isoformat() if released else old
        if not (ext.get("imdb") or ext.get("tmdb")) or not (f.get("status") == "on_sale" or out_already):
            continue
        at = meta.get("lbAt") or ""
        rated = bool(meta.get("lbRating"))
        aged = released < (today - timedelta(days=NEW_DAYS)).isoformat() if released else old
        days = NO_RATING_DAYS if not rated else OLD_RATED_DAYS if aged else RATED_DAYS
        fresh = at > (today - timedelta(days=days)).isoformat()
        if rated and aged and not f.get("shows"):
            continue
        premiere = released or ("" if old else f.get("premiere") or "")  # a re-release's premiere here says nothing
        if at and not rated and premiere:
            if premiere > today.isoformat():
                continue
            fresh = fresh and at >= premiere
        if fresh:
            continue
        out[f["id"]] = {"title": f.get("title") or "", "year": f.get("year") or "", "imdb": ext.get("imdb") or "",
                        "tmdb": ext.get("tmdb") or 0, "at": at}
    return sorted(out.values(), key=lambda w: (w["at"], w["title"]))


def main():
    films = [f for p in sorted((ROOT / "site" / "data").glob("*.json")) for f in json.loads(p.read_text()).get("films", [])]
    cards = json.loads((ROOT / "state" / "film-registry.json").read_text())["films"]
    out = wanted(films, cards, date.today())
    (ROOT / "site" / "ratings-wanted.json").write_text(json.dumps(out, ensure_ascii=False))
    print(f"ratings-wanted.json: {len(out)} films")


if __name__ == "__main__":
    main()
