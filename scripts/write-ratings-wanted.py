#!/usr/bin/env python3
"""site/ratings-wanted.json: the films whose Letterboxd rating extension/ should fetch when its user opens their pages.

Only films with tickets on sale and an IMDb or TMDB id. One is wanted when it was never asked, or has a rating over a month
old. One without a rating is asked again weekly, but not before its premiere (there's rarely an average before people have
seen it), and then from the premiere day. Never asked come first. Reads site/data/*.json (scraper/build.py) and
state/film-registry.json.
"""
import json
from datetime import date, timedelta
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
NO_RATING_DAYS = 7
RATED_DAYS = 30


def wanted(films, cards, today):
    out = {}
    for f in films:
        ext = f.get("ext") or {}
        if f.get("status") != "on_sale" or not (ext.get("imdb") or ext.get("tmdb")):
            continue
        meta = (cards.get(f["id"]) or {}).get("meta") or {}
        at = meta.get("lbAt") or ""
        rated = bool(meta.get("lbRating"))
        fresh = at > (today - timedelta(days=RATED_DAYS if rated else NO_RATING_DAYS)).isoformat()
        premiere = f.get("premiere") or ""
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
