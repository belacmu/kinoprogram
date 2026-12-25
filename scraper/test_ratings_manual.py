"""Tests for the ratings extension/ saves (letterboxd.manual) and the list it works from. Run: python3 scraper/test_ratings_manual.py"""
import importlib.util
import sys
from datetime import date
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
import filmids  # noqa: E402
import letterboxd  # noqa: E402

spec = importlib.util.spec_from_file_location("wanted", Path(__file__).parent.parent / "scripts" / "write-ratings-wanted.py")
w = importlib.util.module_from_spec(spec)
spec.loader.exec_module(w)


def test_manual():
    reg = filmids.Registry()
    reg.films = {"a": {"title": "A", "tmdb": 1, "meta": {}},
                 "b": {"title": "B", "imdb": "tt2", "meta": {"lbAt": "2026-12-20", "lbRating": 3.0}}}
    row = lambda slug, tmdb, imdb, day, rating: {"slug": slug, "tmdb": tmdb, "imdb": imdb, "rating": rating, "at": day + "T10:00:00+00:00"}
    letterboxd.manual(reg, [row("a-film", 1, "tt1", "2026-11-01", 3.82),  # opened long before the film turned up
                            row("b-film", None, "tt2", "2026-12-01", 1),  # older than the card
                            row("not-showing", 9, "tt9", "2026-12-22", 2)])
    assert reg.films["a"]["meta"] == {"lb": "a-film", "lbAt": "2026-11-01", "lbRating": 3.82}, reg.films["a"]["meta"]
    assert reg.films["b"]["meta"] == {"lbAt": "2026-12-20", "lbRating": 3.0}
    assert reg.touched == {"a"}


def test_wanted():
    film = lambda i, **kw: {"id": i, "title": i, "status": "on_sale", "ext": {"imdb": "tt" + i}, **kw}
    films = [film(i) for i in ("never", "fresh", "old", "norating")] + [
        film("announced", status="announced"), film("upcoming", premiere="2027-01-10"), film("premiered", premiere="2026-12-20"),
        film("rerelease", status="announced", premiere="2027-01-10"), film("oldyear", status="announced", year="2015"),
        {"id": "noid", "title": "n", "status": "on_sale"}]
    cards = {"fresh": {"meta": {"lbAt": "2026-12-10", "lbRating": 3}}, "old": {"meta": {"lbAt": "2026-11-01", "lbRating": 3}},
             "norating": {"meta": {"lbAt": "2026-12-10"}}, "upcoming": {"meta": {"lbAt": "2026-11-01"}},
             "premiered": {"meta": {"lbAt": "2026-12-19"}},
             "rerelease": {"meta": {"released": "2019-10-18"}}, "announced": {"meta": {"released": "2027-03-01"}}}
    got = [x["title"] for x in w.wanted(films, cards, date(2026, 12, 23))]
    assert got == ["never", "oldyear", "rerelease", "old", "norating", "premiered"], got

    # Out more than three months: asked again after a year, and only when it has a showing.
    show = [{"t": "2026-12-30T18:00"}]
    films = [film("recent", shows=show), film("yearold", shows=show), film("noshow"), film("new")]
    cards = {i: {"meta": {"released": "2020-01-01", "lbAt": at, "lbRating": 3}}
             for i, at in (("recent", "2026-10-01"), ("yearold", "2025-12-01"), ("noshow", "2025-12-01"))}
    cards["new"] = {"meta": {"released": "2026-11-01", "lbAt": "2026-11-01", "lbRating": 3}}
    got = [x["title"] for x in w.wanted(films, cards, date(2026, 12, 23))]
    assert got == ["yearold", "new"], got


for name, fn in list(globals().items()):
    if name.startswith("test_"):
        fn()
print("manual ratings ok")
