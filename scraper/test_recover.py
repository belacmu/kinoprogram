"""Tests for external.recover_films (watchlist films from before the film registry) and film cards keeping Letterboxd ratings.
Run: python3 scraper/test_recover.py"""
import json
import tempfile
import sys
from datetime import datetime
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
import external  # noqa: E402
import filmids  # noqa: E402

NOW = "2026-11-18T12:00:00+00:00"
HISTORY = {"fw-GRI20171335": {"tmdb": 1417, "imdb": "tt0457430"}, "cm-pans-labyrint": {"tmdb": 1417, "imdb": "tt0457430"},
           "cm-donnie-darko": {"imdb": "tt0246578"}, "rv-drive-2011": {"tmdb": 64690, "imdb": "tt0780504"},
           "fw-OLD-HEAT": {"tmdb": 949}}
MOVIES = {1417: {"title": "Pan's Labyrinth", "original_title": "El laberinto del fauno", "release_date": "2006-10-11", "imdb_id": "tt0457430"},
          141: {"title": "Donnie Darko", "release_date": "2001-01-19", "imdb_id": "tt0246578"},
          64690: {"title": "Drive", "release_date": "2011-09-15"}}


def tmdb(asked):
    def get(path, **kw):
        asked.append(path)
        if path.startswith("/find/"):
            return {"movie_results": [{"id": 141}]} if path == "/find/tt0246578" else {"movie_results": []}
        return MOVIES[int(path.rsplit("/", 1)[1])]
    return get


def registry():
    reg = filmids.Registry()
    reg.films = {"fw-heat": {"title": "Heat", "year": "1995", "tmdb": 949, "first": "2026-11-14T00:00:00+00:00"}}
    reg.aliases = {"fw-heat": "fw-heat"}
    return reg


def test_recovers_films_from_the_history():
    reg, asked = registry(), []
    external.tmdb_enabled = lambda: True
    external.tmdb_get = tmdb(asked)
    ids = ["fw-GRI20171335", "cm-pans-labyrint", "cm-donnie-darko", "rv-drive-2011", "fw-OLD-HEAT", "fw-heat", "fw-NOHISTORY"]
    created = external.recover_films(reg, ids, HISTORY, NOW)
    assert created == ["cm-donnie-darko", "cm-pans-labyrint", "rv-drive-2011"], created
    # One film for Pan's Labyrinth: the other cinema's id is its alias (and costs no request).
    assert reg.film_of("fw-GRI20171335") == "cm-pans-labyrint" and asked.count("/movie/1417") == 1
    assert reg.films["cm-pans-labyrint"] == {"title": "Pan's Labyrinth", "year": "2006", "tmdb": 1417, "imdb": "tt0457430",
                                             "merged": None, "first": NOW, "meta": {}}
    # IMDb only: TMDB's id found through /find.
    assert reg.films["cm-donnie-darko"]["tmdb"] == 141 and reg.films["cm-donnie-darko"]["title"] == "Donnie Darko"
    # Already known under another id: linked, not created.
    assert reg.film_of("fw-OLD-HEAT") == "fw-heat" and "fw-OLD-HEAT" not in reg.films
    # No history: stays unknown.
    assert reg.film_of("fw-NOHISTORY") is None
    # Sent to the database like any new film, with its aliases.
    assert set(created) <= reg.touched and reg.new_aliases["fw-GRI20171335"] == ("cm-pans-labyrint", "history")


def test_a_version_falls_back_to_its_film():
    plain = lambda title: (external.without_edition({"title": title, "alt": "", "runtime": 133}) or {}).get("title")
    assert plain("Donnie Darko - Director's Cut") == "Donnie Darko"
    assert plain("Blade Runner: The Final Cut") == "Blade Runner"
    assert plain("Aliens (Extended Edition)") == "Aliens"
    assert plain("Vinyl 25th Anniversary Re-Release") == "Vinyl"
    assert plain("Star Wars (50 års jubileum)") == "Star Wars"
    assert plain("Final Cut") is None and plain("Apocalypse Now Redux") is None and plain("Heat") is None
    asked = []
    listing = {"title": "Donnie Darko - Director's Cut", "alt": "", "runtime": 133}
    look = lambda f: asked.append((f["title"], f["runtime"])) or ({"tmdb": 141} if f["title"] == "Donnie Darko" else None)
    assert external.first_match(look, listing) == {"tmdb": 141}
    assert asked == [(listing["title"], 133), ("Donnie Darko", 0)], asked
    asked.clear()
    assert external.first_match(lambda f: asked.append(f["title"]) or {"tmdb": 1}, listing) == {"tmdb": 1}
    assert asked == [listing["title"]], asked  # a version with its own entry keeps it


def test_a_contradicted_match_is_thrown_out_and_made_again():
    """A 50th anniversary listing had been matched to a new film with the same name, by the year of its premiere."""
    films = {11: ("Star Wars", "1977-05-25", "George Lucas", []),
             1417668: ("Star Wars: Starfighter", "2027-05-26", "Shawn Levy", ["Star Wars"])}

    def get(path, **params):
        if path == "/search/movie":
            return {"results": [{"id": i, "title": t, "original_title": t, "release_date": d} for i, (t, d, _, _) in films.items()]}
        t, day, director, also = films[int(path.split("/")[-1])]
        return {"title": t, "original_title": t, "release_date": day, "runtime": 121,
                "alternative_titles": {"titles": [{"title": a} for a in also]},
                "credits": {"crew": [{"job": "Director", "name": director}]},
                "external_ids": {"imdb_id": f"tt{int(path.split('/')[-1]):07d}"}}

    saved = external.tmdb_get, external.tmdb_enabled, external.wikidata, external.CACHE, external.LOOKUP_PAUSE
    with tempfile.TemporaryDirectory() as tmp:
        external.tmdb_get, external.tmdb_enabled, external.wikidata = get, lambda: True, lambda *a, **k: None
        external.CACHE, external.LOOKUP_PAUSE = Path(tmp) / "external.json", 0
        old = {"tmdb": 1417668, "imdb": "tt1417668", "v": 4, "checked": "2026-12-20", "tmdbChecked": "2026-12-20", "tv": 3}
        external.CACHE.write_text(json.dumps({"cm-star-wars": old}))
        f = {"id": "cm-star-wars", "ids": ["cm-star-wars"], "title": "Star Wars (50 års jubileum)", "alt": "", "year": "1977",
             "director": "George Lucas", "runtime": 121, "premiere": "", "status": "on_sale", "shows": []}
        try:
            for day in (28, 29):  # and it stays that way
                external.enrich([f], datetime(2026, 12, day))
                assert f["ext"]["tmdb"] == 11 and 1417668 in f["rejected"], f
            # A year guessed from the premiere doesn't match by one of a film's other names.
            guess = {**f, "title": "Star Wars", "year": "", "director": "", "runtime": 0, "premiere": "2027-02-19"}
            assert external.tmdb(guess, datetime(2026, 12, 28)) is None
        finally:
            external.tmdb_get, external.tmdb_enabled, external.wikidata, external.CACHE, external.LOOKUP_PAUSE = saved


def test_english_title_kept_when_the_listing_gives_it_as_original():
    saved = external.tmdb, external.tmdb_enabled, external.wikidata, external.CACHE, external.LOOKUP_PAUSE
    with tempfile.TemporaryDirectory() as tmp:
        external.tmdb = lambda f, now=None: {"tmdb": 389, "imdb": "tt0050083", "en": "12 Angry Men", "lang": "en"}
        external.tmdb_enabled, external.wikidata = lambda: True, lambda *a, **k: None
        external.CACHE, external.LOOKUP_PAUSE = Path(tmp) / "external.json", 0
        f = {"id": "cm-12", "ids": ["cm-12"], "title": "12 edsvorne menn", "alt": "12 Angry Men", "year": "1957", "director": "",
             "runtime": 0, "premiere": "", "status": "on_sale", "shows": []}
        try:
            external.enrich([f], datetime(2026, 12, 29))
        finally:
            external.tmdb, external.tmdb_enabled, external.wikidata, external.CACHE, external.LOOKUP_PAUSE = saved
    assert f["ext"]["en"] == "12 Angry Men", f["ext"]


def test_new_matching_rules_retry_the_misses_at_once():
    saved = external.tmdb, external.tmdb_enabled, external.wikidata, external.CACHE, external.LOOKUP_PAUSE
    asked = []
    with tempfile.TemporaryDirectory() as tmp:
        external.tmdb = lambda f, now=None: asked.append(f["title"])
        external.tmdb_enabled, external.wikidata = lambda: True, lambda *a, **k: None
        external.CACHE, external.LOOKUP_PAUSE = Path(tmp) / "external.json", 0
        done = {"v": 4, "checked": "2026-12-28", "tmdbChecked": "2026-12-28", "tv": 3}
        external.CACHE.write_text(json.dumps({"fw-miss": done, "fw-hit": {**done, "tmdb": 1, "imdb": "tt0000001"}}))
        films = [{"id": i, "ids": [i], "title": i, "alt": "", "year": "2001", "director": "", "runtime": 0, "premiere": "",
                  "status": "on_sale", "shows": []} for i in ("fw-miss", "fw-hit")]
        try:
            external.enrich(films, datetime(2026, 12, 29))
            assert asked == ["fw-miss"], asked  # a match made under the old rules stands until its normal re-check
        finally:
            external.tmdb, external.tmdb_enabled, external.wikidata, external.CACHE, external.LOOKUP_PAUSE = saved


def test_budget_and_no_tmdb():
    reg, asked = registry(), []
    external.tmdb_get = tmdb(asked)
    external.tmdb_enabled = lambda: False
    assert external.recover_films(reg, ["rv-drive-2011"], HISTORY, NOW) == [] and not asked
    external.tmdb_enabled = lambda: True
    external.RECOVER_BUDGET = 1
    try:
        assert len(external.recover_films(reg, ["rv-drive-2011", "cm-pans-labyrint"], HISTORY, NOW)) == 1
    finally:
        external.RECOVER_BUDGET = 40


def test_card_keeps_the_rating():
    f = {"title": "Heat", "ext": {"lb": "heat-1995", "lbRating": 4.2}, "shows": []}
    assert filmids.card(f, "oslo") == {"lb": "heat-1995", "lbRating": 4.2}


if __name__ == "__main__":
    tests = [v for k, v in sorted(globals().items()) if k.startswith("test_")]
    for t in tests:
        t()
        print("ok", t.__name__)
    print(f"{len(tests)} passed")
