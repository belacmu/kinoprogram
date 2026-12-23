"""Tests for the ratings extension/ posts (letterboxd.manual) and the list it works from. Run: python3 scraper/test_ratings_manual.py"""
import importlib.util
import json
import os
import sys
from datetime import date, datetime, timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
import filmids  # noqa: E402
import letterboxd  # noqa: E402

spec = importlib.util.spec_from_file_location("wanted", Path(__file__).parent.parent / "scripts" / "write-ratings-wanted.py")
w = importlib.util.module_from_spec(spec)
spec.loader.exec_module(w)


def comment(day, login="me", **body):
    return {"created_at": f"{day}T10:00:00Z", "user": {"login": login}, "body": json.dumps(body)}


def test_manual():
    reg = filmids.Registry()
    reg.films = {"a": {"title": "A", "tmdb": 1, "imdb": "tt1", "meta": {}},
                 "b": {"title": "B", "imdb": "tt2", "meta": {"lbAt": "2026-12-20", "lbRating": 3.0}}}
    reg.aliases = {"a": "a", "b": "b"}
    letterboxd.manual(reg, [comment("2026-12-22", slug="a-film", tmdb=1, rating=3.82),
                            comment("2026-12-01", slug="b-film", imdb="tt2", rating=1.0),  # older than the card
                            comment("2026-12-22", slug="../x", tmdb=1, rating=1),
                            comment("2026-12-22", slug="a-film", tmdb=1, rating=9),
                            {"created_at": "2026-12-22T10:00:00Z", "body": "hello"}])
    assert reg.films["a"]["meta"] == {"lb": "a-film", "lbAt": "2026-12-22", "lbRating": 3.82}
    assert reg.films["b"]["meta"] == {"lbAt": "2026-12-20", "lbRating": 3.0}
    assert reg.touched == {"a"}


def test_only_the_owner():
    os.environ.update(GITHUB_REPOSITORY="me/repo", GITHUB_TOKEN="x")
    def fake(path):
        if path.startswith("issues?"):
            assert "creator=me" in path
            return [{"number": 7, "title": letterboxd.ISSUE}, {"number": 8, "title": "Other"}]
        assert path.startswith("issues/7/comments")
        return [comment("2026-12-22", "stranger", slug="x"), comment("2026-12-22", "Me", slug="y")]
    letterboxd._github = fake
    got = letterboxd.posted(datetime(2026, 12, 23, tzinfo=timezone.utc))
    assert [json.loads(c["body"])["slug"] for c in got] == ["y"], got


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
