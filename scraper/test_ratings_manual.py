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
    reg.films = {"a": {"title": "A", "meta": {}}, "b": {"title": "B", "meta": {"lbAt": "2026-12-20", "lbRating": 3.0}}}
    reg.aliases = {"old-a": "a"}
    row = lambda film, day, rating: {"film_id": film, "slug": film + "-film", "rating": rating, "at": day + "T10:00:00+00:00"}
    letterboxd.manual(reg, [row("old-a", "2026-12-22", 3.82), row("b", "2026-12-01", 1), row("gone", "2026-12-22", 2)])
    assert reg.films["a"]["meta"] == {"lb": "old-a-film", "lbAt": "2026-12-22", "lbRating": 3.82}, reg.films["a"]["meta"]
    assert reg.films["b"]["meta"] == {"lbAt": "2026-12-20", "lbRating": 3.0}
    assert reg.touched == {"a"}


def test_wanted():
    films = [{"id": i, "title": i, "ext": {"imdb": "tt" + i}} for i in ("never", "fresh", "old", "norating")] + [{"id": "noid", "title": "n"}]
    cards = {"fresh": {"meta": {"lbAt": "2026-12-10", "lbRating": 3}}, "old": {"meta": {"lbAt": "2026-11-01", "lbRating": 3}},
             "norating": {"meta": {"lbAt": "2026-12-10"}}}
    got = [x["title"] for x in w.wanted(films, cards, date(2026, 12, 23))]
    assert got == ["never", "old", "norating"], got


for name, fn in list(globals().items()):
    if name.startswith("test_"):
        fn()
print("manual ratings ok")
