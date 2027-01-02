"""Tests for scraper/sources.py (cinema listings). Run: python3 scraper/test_sources.py (no network)."""
import json
import sys
from datetime import datetime
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
import build  # noqa: E402
import cinemaneuf  # noqa: E402
import filmrullklubb  # noqa: E402
import prices  # noqa: E402
import deichman  # noqa: E402
import revier  # noqa: E402
import sommerro  # noqa: E402
import sources  # noqa: E402

# A Cinemateket film page, shortened. Like the real one, it links each series twice (here Die Hard's).
CINE_PAGE = """
<h1 class="page-film__heading">Die Hard</h1>
<a class="page-film__concepts-link" href="/serier/mannsroller">Mannsroller</a>
<a class="page-film__concepts-link" href="/serier/jul">Jul på Cinemateket</a>
<table><tr><td class="data-table__key">Visningsformat</td>
<td class="data-table__value">35mm</td></tr>
<tr><td class="data-table__key">Produsert</td>
<td class="data-table__value">USA 1988</td></tr></table>
<div id="all-shows"><ul>
<li class="shows-table__item"><span>to. 10.12.2026</span><span class="shows-table__time">18:00</span>
<span class="shows-table__screen">Tancred</span>
<div class="shows-table__cta"><a href="https://www.cinemateket.no/billetter/1">Kjøp</a></div></li>
</ul></div>
<a class="page-film__concepts-link" href="/serier/mannsroller">Mannsroller</a>
<a class="page-film__concepts-link" href="/serier/jul">Jul på Cinemateket</a>
"""


def test_deichman_day_and_time_left_off():
    for name in ("Barnas kino: Sauen Shaun. Lør kl. 14:00", "Barnas kino: Sauen Shaun lør kl. 14", "Barnas kino: Sauen Shaun,  søn. kl. 12"):
        assert deichman.parse_name(name) == ("Sauen Shaun", True), deichman.parse_name(name)
    assert deichman.parse_name("Mannen som klarte alt") == ("Mannen som klarte alt", False)


def test_sommerro_says_nothing_is_on():
    real = sommerro.get
    try:
        sommerro.get = lambda url: "<p>Vi har for øyeblikket ingen filmvisninger på Sommerro</p>"
        assert sommerro.fetch_all(datetime(2026, 12, 31)) == []
        sommerro.get = lambda url: "<p>something else</p>"  # a changed layout is still an error
        try:
            sommerro.fetch_all(datetime(2026, 12, 31))
        except RuntimeError:
            pass
        else:
            raise AssertionError("no error")
    finally:
        sommerro.get = real


def test_revier_films_are_told_apart():
    real = revier.fetch_program
    try:
        revier.fetch_program = lambda cookie: [
            {"tittel": "About Time", "aar": 2013, "tidspunkt": "2027-01-01T18:00:00"},
            {"tittel": "Die Hard", "aar": 1988, "tidspunkt": "2027-01-02T18:00:00"}]
        films = revier.fetch_members(datetime(2026, 12, 31), "c")
    finally:
        revier.fetch_program = real
    ids = [build.film_id(f["links"][0]["url"]) for f in films]
    assert ids == ["rv-about-time-2013", "rv-die-hard-1988"], ids


def test_film_clubs():
    tsv = ("date\tscreeningStartTime\ttitle\treleaseYear\tdirector\tduration\tformat\tsubtitles\tStatus  / kommentar\n"
           "2027-01-18\t19:00\tMahler\t1974\tKen Russell\t115 min.\t35mm\tEnglish\tBooket\n"
           "2027-01-21\t19:00\tSpawn\t1997\t\t96 min.\tDCP\tEnglish\tutgår\n")
    real = cinemaneuf.get, filmrullklubb.get
    try:
        cinemaneuf.get = lambda url: tsv if "Spring_2027" in url else "date\tscreeningStartTime\ttitle\treleaseYear\n"
        neuf = cinemaneuf.fetch_all(datetime(2027, 1, 2))
        post = lambda title, body, at="2026-12-13T10:00:00": {"date": at, "title": {"rendered": title}, "content": {"rendered": body}, "link": "https://www.oslofilmrullklubb.no/2026/12/13/x/"}
        filmrullklubb.get = lambda url: json.dumps([
            post("Marilyn Monroe i &laquo;Bus Stop (1956)&raquo; 13. januar", "Laben på Kulturhuset. Filmstart litt etter 19"),
            post("Takk for følget i år", "Kulturhuset"), post("It's a Wonderful Life (1946) 16. desember", "Tønsberg Filmhus")])
        club = filmrullklubb.fetch_all(datetime(2027, 1, 2))
    finally:
        cinemaneuf.get, filmrullklubb.get = real
    assert [(f["title"], f["shows"][0]["tags"], f["shows"][0]["entry"]) for f in neuf] == [("Mahler", ["35mm"], 60)], neuf
    assert build.film_id(neuf[0]["links"][0]["url"]) == "nf-mahler-1974"
    assert cinemaneuf.name("Cat City (Macskafogó)", "1986") == ("Cat City", "1986", "Macskafogó")
    assert cinemaneuf.name("Suspiria (1977)", "") == ("Suspiria", "1977", "")
    assert [(f["title"], f["year"], f["shows"][0]["t"]) for f in club] == [("Bus Stop", "1956", "2027-01-13T19:00")], club
    shows = neuf[0]["shows"] + club[0]["shows"]
    prices.mark(shows, {}, None, [])
    assert [(s["price"], s["club"]) for s in shows] == [(60, True), (140, True)], shows


def test_vega_club_films():
    real = prices.sources.get
    try:
        prices.sources.get = lambda url: "<p>OBS! Denne visningen krever filmklubbmedlemskap.</p>" if url.endswith("A1") else "<p>Vanlig</p>"
        films = [{"links": [{"url": f"https://www.filmweb.no/film/{c}"}], "shows": [{"cinema": "Vega Kino"}, {"cinema": "Saga"}]} for c in ("A1", "B2")]
        prices.mark_vega_club(films, {}, datetime(2027, 1, 2).date())
    finally:
        prices.sources.get = real
    assert [[s.get("club", False) for s in f["shows"]] for f in films] == [[True, False], [False, False]], films


def test_cinemateket_series_once():
    url = "https://www.cinemateket.no/filmer/die-hard"
    get = sources.get
    sources.get = lambda u, *a, **k: CINE_PAGE
    try:
        f = sources.cine_film(url, {"title": "Die Hard", "image": ""})
    finally:
        sources.get = get
    assert f["series"] == ["Mannsroller", "Jul på Cinemateket"], f["series"]
    [s] = f["shows"]
    assert (s["t"], s["screen"]) == ("2026-12-10T18:00", "Tancred"), s
    assert s["tags"] == ["35mm", "Mannsroller", "Jul på Cinemateket"], s["tags"]


if __name__ == "__main__":
    tests = [v for k, v in sorted(globals().items()) if k.startswith("test_")]
    for t in tests:
        t()
        print("ok", t.__name__)
    print(f"{len(tests)} passed")
