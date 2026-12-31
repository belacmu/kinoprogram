#!/usr/bin/env python3
"""Fetch all sources, merge by film, track when films go on sale, write one data file per region.

Usage: python3 scraper/build.py [region ...]      (default: all regions)
Regions: oslo -> site/data/films.json, state/seen.json
         westman -> site/data/westman.json, state/seen-westman.json
         winnipeg -> site/data/winnipeg.json, state/seen-winnipeg.json
         costadelsol -> site/data/costadelsol.json, state/seen-costadelsol.json
Each state file holds:
  baseline    when tracking started (films on sale then are never "new")
  lastDigest  when the daily email last went out (digest.py reads and updates it)
  films       {film id: {"since": when it last became on sale, "last": last time seen on sale}}
  dated       {film id: {"first": first seen with a date, "last": last seen with a date}}
              A film is "newly announced" the first time it has a concrete date (a Filmweb
              premiere date, or showings) while not yet on sale.
  shows       {film id: {"last": last seen, "shows": {"<time>|<cinema>": first seen}}} for films with
              few showings, so the digest can tell a watchlist film got another showing ("" = there
              when tracking of the film started).
"""
import json
import os
import re
import sys
import traceback
from datetime import datetime, time, timedelta
from pathlib import Path
from zoneinfo import ZoneInfo

sys.path.insert(0, str(Path(__file__).parent))
import costadelsol  # noqa: E402
import mk2  # noqa: E402
import deichman  # noqa: E402
import external  # noqa: E402
import filmids  # noqa: E402
import cinemaneuf  # noqa: E402
import filmrullklubb  # noqa: E402
import revier  # noqa: E402
import sommerro  # noqa: E402
import sources  # noqa: E402
import details  # noqa: E402
import letterboxd  # noqa: E402
import prices  # noqa: E402
import westman  # noqa: E402
import winnipeg  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent
OFF_SALE_DAYS = 7  # a film must be off sale this long before it counts as new again
FORGET_DATED_DAYS = 90  # forget announced films not seen for this long
FMT = "%Y-%m-%dT%H:%M"
# "Last chance" (see mark_last_chance): from this many days before the day of the last showing...
LAST_CHANCE_SOON = 2
# ...or once at most this many showings are left, the last within this many days...
LAST_CHANCE_SHOWS, LAST_CHANCE_DAYS = 2, 14
# ...as long as the cinema publishes dates this far beyond it (otherwise we just can't see further ahead).
HORIZON_MARGIN = timedelta(days=3)
# The email is stricter (leavingEmail): at most LAST_CHANCE_SHOWS showings left and the last within this many days, and the
# cinema publishing a week beyond it, so a film it calls leaving really is.
EMAIL_LEAVING_DAYS, EMAIL_HORIZON_MARGIN = 5, timedelta(days=7)
# Showings are tracked (track_shows) for films with fewer than this many, enough to catch one with a handful getting more.
TRACK_SHOWS_MAX = 30


ID_PATTERNS = [
    ("fw-", r"filmweb\.no/film/([^/?#]+)"),
    ("cm-", r"cinemateket\.no/filmer/([^/?#]+)"),
    ("lm-", r"landmarkcinemas\.com/movie/([^/?#]+)"),
    ("cc-", r"cinemaclock\.com/movies/([^/?#]+)"),
    ("ev-", r"evanstheatre\.ca/movie/([^/?#]+)"),
    ("db-", r"davebarbercinematheque\.com/movies/([^/?#]+)"),
    ("cl-", r"carteleracines\.es/#([^/?#]+)"),
    ("mk-", r"mk2cines\.es/es/[^/]+/([^/?#]+)"),
    # One Eventbrite event per screening; the slug without running time and event number names the film.
    ("dm-", r"deichman\.hoopla\.no/event/(\d+)"),
    # Every film in a Sommerro series shares the series page, so each film's link carries its own #anchor.
    ("sr-", r"sommerrohouse\.com/events/([^/?#]+)/?#(.+)"),
    ("rv-", r"eventbrite\.[a-z.]+/e/(.+?)(?:-\d+t)?(?:-\d+m)?-tickets-\d+"),
    ("rv-", r"filmklubb\.revier\.no/#([^/?#]+)"),
    ("nf-", r"cinemaneuf\.apps\.neuf\.no/html/program\.html#([^/?#]+)"),
    ("fk-", r"oslofilmrullklubb\.no/\d{4}/\d\d/\d\d/([^/?#]+)"),
]


def film_id(url):
    for prefix, pattern in ID_PATTERNS:
        m = re.search(pattern, url)
        if m:
            return prefix + "-".join(m.groups())
    return re.sub(r"[^a-z0-9]+", "-", url.lower())


def key(title):
    t = title.lower()
    t = re.sub(r"\s*\((restaurert|ny restaurering)[^)]*\)", "", t)
    t = re.sub(r"\s*\(\d{4}\)\s*$", "", t)
    t = re.sub(r"\s+[–—-]\s+(\d+\s*mm|restaurert.*|4k.*|ny kopi.*)$", "", t)
    t = re.sub(r"^(the|a|an)\s+", "", t)
    return re.sub(r"[^0-9a-zæøåäöüéè]+", " ", t).strip()


def years_match(a, b):
    return not a or not b or abs(int(a) - int(b)) <= 1


def merge(primary, extra):
    films = list(primary)
    index = {}
    for f in films:
        for t in (f["title"], f["alt"]):
            if t:
                index.setdefault(key(t), []).append(f)
    for c in extra:
        cands = index.get(key(c["title"]), []) + (index.get(key(c["alt"]), []) if c["alt"] else [])
        match = next((f for f in cands if years_match(f["year"], c["year"])), None)
        if match:
            match["shows"] += c["shows"]
            match["links"] += c["links"]
            match["series"] += c["series"]
            for k in ("alt", "director", "runtime", "blurb", "poster", "year", "premiere"):
                match[k] = match[k] or c[k]
            match["knownIds"] = match.get("knownIds") or c.get("knownIds") or {}
            # Once a cinema here schedules a film, it's no longer only "opening in Canada".
            match["scope"] = "" if (match["shows"] or c["shows"]) else (match.get("scope") or c.get("scope", ""))
        else:
            films.append(c)
    return films


# Film types, from explicit signals only (titles, Filmweb genres/show types, running time).
STAGE = re.compile(r"\b(met opera|opera\b|rbo:|royal ballet|ballet\b|bolshoi|national theatre live|nt live|world tour|"
                   r"live in |live at |live from|live viewing|in concert|concert\b|cheering party)|konsert|\bthe play\b", re.I)
SHORTS = re.compile(r"\b(shorts?|kortfilm(er|program)?)\b", re.I)
TALKS = re.compile(r"^(filmhistorie:|fra nrk-arkivet|jack presenterer!|lansering av)|\b(foredrag|"
                   r"seminar|quiz)\b|\bpresents itself\b|debutantslipp|verksted|\bworkshops?\b", re.I)


def film_kind(f):
    """'stage' (opera, ballet, theatre, concerts), 'talk' (lectures, special events), 'short', or 'film'.
    Mystery movies/screenings are secret films, so they stay 'film'."""
    if f.get("kindHint"):  # set by a source that knows, e.g. a library's film-and-talk evening
        return f["kindHint"]
    genres = " ".join(f.get("genres") or []).lower()
    tags = {t for s in f["shows"] for t in s["tags"]}
    if STAGE.search(f["title"]) or "Opera" in tags or "konsert" in genres:
        return "stage"
    if TALKS.search(f["title"]):
        return "talk"
    if SHORTS.search(f["title"]) or "kortfilm" in genres or 0 < (f.get("runtime") or 0) < 45:
        return "short"
    return "film"


def finalise(films, now):
    now_s = now.strftime(FMT)
    out, named = [], {}
    for f in films:
        shows = {(s["t"], s["cinema"]): s for s in f["shows"] if s["t"] >= now_s}  # same showing from two sources
        f["shows"] = sorted(shows.values(), key=lambda s: s["t"])
        f["links"] = list({l["url"]: l for l in f["links"]}.values())
        f["ids"] = [film_id(l["url"]) for l in f["links"]]
        f["id"] = f["ids"][0]
        other = named.setdefault(f["id"], f["title"])
        if other != f["title"]:  # one id for two films: they would be shown as one. A source is giving them the same link.
            print(f"::warning::{f['title']!r} and {other!r} have the same film id {f['id']}: their link doesn't tell them apart")
        f["series"] = list(dict.fromkeys(f["series"]))
        f["kind"] = film_kind(f)
        f.pop("kindHint", None)
        if not f["shows"] and f.get("checkedNationwide") and f["premiere"]:
            # Checked films premiere within 14 days; by then the cinemas here have normally published
            # showings. Playing elsewhere (e.g. only at a festival in Bergen) but not here: not coming
            # here. If it later gets showings here it reappears as newly on sale, so nothing is lost.
            stale = f["premiere"] <= (now - timedelta(days=3)).strftime("%Y-%m-%d")
            if f["elsewhere"] or stale:
                continue
        if any(s["ticket"] for s in f["shows"]):
            f["status"] = "on_sale"
        elif f["shows"] or (f["premiere"] and f["premiere"] >= (now - timedelta(days=14)).strftime("%Y-%m-%d")) \
                or (not f["premiere"] and f["links"][0]["label"] == "Filmweb"):
            f["status"] = "announced"
        else:
            continue  # premiered a while ago but not playing in this city
        out.append(f)
    return out


def mark_last_chance(films):
    """Set lastChance on films about to stop playing: the time from which the site and the digest show "Last chance".
    The one place this rule lives. There is deliberately no "leaving soon" for films with more showings further out:
    cinemas often add showings later."""
    horizon = {}  # per cinema: the latest showing it has published (how far ahead we can see)
    for f in films:
        for s in f["shows"]:
            horizon[s["cinema"]] = max(horizon.get(s["cinema"], ""), s["t"])
    for f in films:
        shows = [s for s in f["shows"] if s["ticket"]]
        if not shows:
            continue
        last = datetime.strptime(shows[-1]["t"], FMT)
        if datetime.strptime(horizon[shows[-1]["cinema"]], FMT) - last < HORIZON_MARGIN:
            continue
        soon = datetime.combine(last.date() - timedelta(days=LAST_CHANCE_SOON), time())
        few = last - timedelta(days=LAST_CHANCE_DAYS)
        if len(shows) > LAST_CHANCE_SHOWS:  # once the showings before the last few have started
            few = max(few, datetime.strptime(shows[-LAST_CHANCE_SHOWS - 1]["t"], FMT))
        f["lastChance"] = min(soon, few).strftime(FMT)
        if datetime.strptime(horizon[shows[-1]["cinema"]], FMT) - last >= EMAIL_HORIZON_MARGIN:
            leaving = datetime.combine(last.date() - timedelta(days=EMAIL_LEAVING_DAYS), time())
            if len(shows) > LAST_CHANCE_SHOWS:
                leaving = max(leaving, datetime.strptime(shows[-LAST_CHANCE_SHOWS - 1]["t"], FMT))
            f["leavingEmail"] = leaving.strftime(FMT)


def track_shows(films, now, state):
    """Remember when each showing of a film with few showings was first seen (state["shows"]). A film's record is kept a
    while after it drops out, so a film whose only showing has passed and that gets another one is noticed too."""
    now_s = now.strftime(FMT)
    first_run = "shows" not in state
    old = state.get("shows") or {}
    out = {}
    for f in films:
        rec = next((old[i] for i in f["ids"] if i in old), None)
        if len(f["shows"]) >= TRACK_SHOWS_MAX or (rec is None and not f["shows"]):
            continue
        known = {k: v for k, v in (rec or {}).get("shows", {}).items() if k.split("|")[0] >= now_s}  # cancelled ones too
        stamp = now_s if rec is not None and not first_run else ""  # a film new to tracking: what it has now isn't news
        for s in f["shows"]:
            known.setdefault(f"{s['t']}|{s['cinema']}", stamp)
        out[f["id"]] = {"last": now_s, "shows": known}
    cutoff = (now - timedelta(days=OFF_SALE_DAYS + 3)).strftime(FMT)
    for k, v in old.items():
        if k not in out and v["last"] >= cutoff and not any(k in f["ids"] for f in films):
            out[k] = v
    state["shows"] = dict(sorted(out.items()))


EVENT_DAYS = 60
FEW_SHOWS = 5  # "more showings" is news only for a film that had fewer than this many upcoming showings when it got more


def event_ok(e):
    """The rule for what stays in the log: a \"more showings\" event only counts for a film that had few showings before."""
    return e["type"] != "showings" or e.get("before", FEW_SHOWS) < FEW_SHOWS


def log_events(films, now, state, film_of=None):
    """The feed's catalog events (state["events"]): films that went on sale or were announced, and films that got more
    showings. Everything the site's feed (and, later, the daily email) shows comes from this one list.
    film_of(id): the stable id for an old film id, so events logged under a listing id are moved onto the film's stable id."""
    base = state["baseline"]
    if film_of:
        moved = {}
        for e in state.get("events", []):
            fid = film_of(e["film"]) or e["film"]
            if fid != e["film"]:
                e = {**e, "film": fid, "id": f"{e['type']}|{fid}|{e['at']}"}
            moved.setdefault(e["id"], e)
        state["events"] = list(moved.values())
    found = {}
    had_before = {e["id"]: e["before"] for e in state.get("events", []) if e["type"] == "showings" and "before" in e}

    def add(e):
        found[e["id"]] = e
    for f in films:
        if f["onSaleSince"] and f["onSaleSince"] > base and f["status"] == "on_sale":
            add({"id": f"sale|{f['id']}|{f['onSaleSince']}", "type": "sale", "film": f["id"], "at": f["onSaleSince"]})
        if f["announcedSince"] and f["announcedSince"] > base and f["status"] == "announced":
            add({"id": f"announced|{f['id']}|{f['announcedSince']}", "type": "announced", "film": f["id"], "at": f["announcedSince"]})
        rec = next((state["shows"][i] for i in f["ids"] if i in state.get("shows", {})), None)
        by_stamp = {}
        for k, stamp in (rec or {}).get("shows", {}).items():
            if stamp and stamp > base:
                by_stamp.setdefault(stamp, []).append(k)
        for stamp, keys in by_stamp.items():
            eid = f"showings|{f['id']}|{stamp}"
            # How many showings it already had coming up when these were added: kept once logged (later runs can't see the ones that
            # have since been and gone), worked out from what is known now the first time.
            known = (rec or {}).get("shows", {})
            before = had_before.get(eid, sum(1 for k, v in known.items() if k.split("|")[0] >= stamp and (not v or v < stamp)))
            if before >= FEW_SHOWS:
                continue
            add({"id": eid, "type": "showings", "film": f["id"], "at": stamp, "before": before,
                 "n": len(keys), "cinemas": sorted({k.split("|", 1)[1] for k in keys}), "keys": sorted(keys)})
        leaving = f.get("leavingEmail")  # the emails' stricter "last chance" rule (mark_last_chance)
        if leaving and leaving > base and leaving <= now.strftime(FMT):
            add({"id": f"leaving|{f['id']}|{leaving}", "type": "leaving", "film": f["id"], "at": leaving})
    cutoff = (now - timedelta(days=EVENT_DAYS)).strftime(FMT)
    # Showings events logged before this rule (no "before") or for films that already had plenty are dropped.
    merged = {e["id"]: e for e in state.get("events", []) if event_ok(e)}
    merged.update(found)
    state["events"] = sorted((e for e in merged.values() if e["at"] >= cutoff), key=lambda e: (e["at"], e["id"]), reverse=True)


def track(films, now, state_path):
    """Set each film's onSaleSince and update state. Returns the state dict."""
    first_run = not state_path.exists()
    state = {"baseline": None, "lastDigest": None, "films": {}} if first_run else json.loads(state_path.read_text())
    now_s = now.strftime(FMT)
    state["baseline"] = state["baseline"] or now_s
    state["lastDigest"] = state["lastDigest"] or now_s
    seen = state["films"]
    dated_first_run = "dated" not in state
    dated = state.setdefault("dated", {})
    for f in films:
        # Films that only play as a meal package (Sommerro's weekly classics) are never "new": they're always on offer.
        meal_only = bool(f["shows"]) and all(sources.MEAL_TAG in s["tags"] for s in f["shows"])
        # Newly announced: first time this film has a concrete date (any status counts as
        # "known", so a film dropping from on sale back to announced doesn't trigger).
        f["announcedSince"] = ""
        if f["premiere"] or f["shows"]:
            drecs = [dated[i] for i in f["ids"] if i in dated]
            first = min((r["first"] for r in drecs), default=None)
            if not first:
                # Baseline runs and films that go straight on sale never count as announced.
                first = state["baseline"] if dated_first_run or meal_only or f["status"] == "on_sale" else now_s
            for i in f["ids"]:  # kept under the stable id only (older runs keyed it by every listing id)
                dated.pop(i, None)
            dated[f["id"]] = {"first": first, "last": now_s}
            if f["status"] == "announced":
                f["announcedSince"] = first
        recs = [seen[i] for i in f["ids"] if i in seen]
        if f["status"] != "on_sale":
            f["onSaleSince"] = ""
            continue
        last = max((r["last"] for r in recs), default=None)
        gone_too_long = last and datetime.strptime(last, FMT) < datetime.strptime(now_s, FMT) - timedelta(days=OFF_SALE_DAYS)
        since = state["baseline"] if meal_only else now_s if (not recs or gone_too_long) else min(r["since"] for r in recs)
        for i in f["ids"]:
            seen.pop(i, None)
        seen[f["id"]] = {"since": since, "last": now_s}
        f["onSaleSince"] = since
    # Forget films that have been off sale long enough to count as new anyway.
    cutoff = (now - timedelta(days=OFF_SALE_DAYS + 3)).strftime(FMT)
    state["films"] = {k: v for k, v in sorted(seen.items()) if v["last"] >= cutoff}
    dcut = (now - timedelta(days=FORGET_DATED_DAYS)).strftime(FMT)
    state["dated"] = {k: v for k, v in sorted(dated.items()) if v["last"] >= dcut}
    state["lastRun"] = now_s
    return state


def fetch_oslo(now):
    print("Fetching Filmweb …")
    fw = sources.fetch_filmweb("Oslo")
    print(f"  {len(fw)} films, {sum(len(f['shows']) for f in fw)} showings")
    print("Fetching Cinemateket …")
    try:
        cm = sources.fetch_cinemateket()
        print(f"  {len(cm)} films, {sum(len(f['shows']) for f in cm)} showings")
    except Exception as e:
        # Don't let one source failing wipe its films from the "seen" record: records are
        # only pruned after OFF_SALE_DAYS, so a short outage won't make films look new.
        print(f"  ! Cinemateket failed: {e}", file=sys.stderr)
        cm = []
    print("Fetching Revier Film Club …")
    try:
        rv = revier.fetch_all(now)
        print(f"  {len(rv)} films, {sum(len(f['shows']) for f in rv)} showings")
    except Exception as e:
        print(f"  ! Revier failed: {e}", file=sys.stderr)
        rv = []
    films = merge(merge(fw, cm), rv)
    for name, mod in (("Deichman Bjørvika", deichman), ("Sommerro", sommerro),
                      ("Cinema Neuf", cinemaneuf), ("Oslo Filmrullklubb", filmrullklubb)):
        print(f"Fetching {name} …")
        try:
            got = mod.fetch_all(now)
            print(f"  {len(got)} films, {sum(len(f['shows']) for f in got)} showings")
            films = merge(films, got)
        except Exception as e:
            print(f"  ! {name} failed: {e}", file=sys.stderr)
    return films


def fetch_westman(now):
    print("Fetching Westman cinemas …")
    films = []
    for f in westman.fetch_all(now):
        films = merge(films, [f])
    return films


def fetch_winnipeg(now):
    print("Fetching Winnipeg cinemas …")
    films = []
    for f in winnipeg.fetch_all(now):
        films = merge(films, [f])
    return films


def fetch_costadelsol(now):
    print("Fetching Costa del Sol cinemas …")
    films = costadelsol.fetch_all(now)
    # mk2's own site is ahead of the aggregator, so its VOSE sessions replace CarteleraCines' for Miramar (dubbed ones stay).
    try:
        own = mk2.fetch_all(now)
    except Exception as e:  # keep CarteleraCines' Miramar sessions if mk2's site is down or changed
        print(f"  ! {mk2.CINEMA}: {e}", file=sys.stderr)
        return films
    for f in films:
        f["shows"] = [s for s in f["shows"] if not (s["cinema"] == mk2.CINEMA and s["en"])]
    return merge(films, own)


REGIONS = {
    "oslo": {"name": "Oslo", "tz": "Europe/Oslo", "country": "NO", "fetch": fetch_oslo, "first": "Cinemateket",
             "idprefixes": ("fw-", "cm-", "rv-", "dm-", "sr-"), "data": "films.json", "state": "seen.json",
             "sources": "Filmweb + Cinemateket + Revier + Deichman + Sommerro + Cinema Neuf + Filmrullklubb"},
    "westman": {"name": "Westman", "tz": "America/Winnipeg", "country": "CA", "fetch": fetch_westman, "first": "Landmark Brandon",
                "idprefixes": ("lm-", "cc-", "ev-", "https-moviescout"), "data": "westman.json", "state": "seen-westman.json",
                "sources": "CinemaClock + MovieScout + Evans Theatre"},
    "winnipeg": {"name": "Winnipeg", "tz": "America/Winnipeg", "country": "CA", "fetch": fetch_winnipeg, "first": "Cinematheque",
                 "idprefixes": ("cc-", "db-", "https-moviescout"), "data": "winnipeg.json", "state": "seen-winnipeg.json",
                 "sources": "MovieScout + CinemaClock + Cinematheque"},
    "costadelsol": {"name": "Costa del Sol", "tz": "Europe/Madrid", "country": "ES", "fetch": fetch_costadelsol,
                    "first": "Alfil (Fuengirola)", "idprefixes": ("cl-", "mk-"), "data": "costadelsol.json", "state": "seen-costadelsol.json",
                    "sources": "CarteleraCines.es + mk2 Miramar"},
}


# A refreshed region with fewer than this share of the films its last data had (and that had at least COLLAPSE_MIN) is treated as a
# broken source: it keeps its last data and state. Set KINO_ACCEPT_DROP=1 to publish such a drop anyway (a real quiet season).
COLLAPSE_SHARE, COLLAPSE_MIN = 0.5, 10


def collapsed(cfg, films):
    """Why this region's fresh data looks broken compared with its last data file, or "" if it looks fine."""
    path = ROOT / "site" / "data" / cfg["data"]
    if os.environ.get("KINO_ACCEPT_DROP") or not path.exists():
        return ""
    try:
        before = len(json.loads(path.read_text()).get("films", []))
    except (ValueError, OSError):
        return ""
    if before >= COLLAPSE_MIN and len(films) < COLLAPSE_SHARE * before:
        return f"{len(films)} films, down from {before}"
    return ""


def github_output(**values):
    """Outputs for the workflow (update.yml reads "regions" and "failed")."""
    path = os.environ.get("GITHUB_OUTPUT")
    if path:
        with open(path, "a") as f:
            for k, v in values.items():
                f.write(f"{k}={v}\n")


def main(regions=None):
    regions = regions or list(REGIONS)
    built, failed = [], []

    def fail(r, why):
        # One region failing must not stop the others: it keeps its last data file and state (it isn't written below).
        print(f"::error::{REGIONS[r]['name']}: {why}; it keeps its last data", file=sys.stderr)
        failed.append(r)

    for r in regions:
        cfg = REGIONS[r]
        now = datetime.now(ZoneInfo(cfg["tz"])).replace(tzinfo=None)
        print(f"== {cfg['name']}")
        try:
            films = finalise(cfg["fetch"](now), now)
        except Exception as e:
            traceback.print_exc()
            fail(r, f"fetching failed ({e})")
            continue
        why = collapsed(cfg, films)
        if why:
            fail(r, why)
            continue
        built.append([r, cfg, now, films])

    print("Looking up Letterboxd / IMDb links …")
    # What the update knows about films, in three steps (SPEC.md, "Film information"): 1. matching, per listing, here; 2. details from
    # TMDB and 3. Letterboxd, per film, once film ids are worked out (below).
    legacy = {}
    for b in built:
        for f in b[3]:
            f["listing"] = f["id"]  # the listing's own id, for details.apply's poster rule (film ids may come from another region)
    try:  # one call for all regions: the link cache is shared
        skipped = [p for r, cfg in REGIONS.items() if r not in regions for p in cfg["idprefixes"]]  # regions not built this run
        legacy = external.enrich([f for b in built for f in b[3]], datetime.now(ZoneInfo("Europe/Oslo")).replace(tzinfo=None), skipped) or {}
    except Exception as e:  # links are a nice-to-have; never fail the run over them
        print(f"  ! link lookup failed: {e}", file=sys.stderr)

    # Stable film and showing ids (scraper/filmids.py, docs/stable-ids.md).
    print("Film ids …")
    utc = datetime.now(ZoneInfo("UTC"))
    since = (utc - timedelta(days=2)).strftime("%Y-%m-%d")
    reg = filmids.load(since)
    history = filmids.load_history()
    resolved = filmids.resolve(reg, {b[0]: b[3] for b in built}, utc.isoformat(), history)
    for b in built:
        b[3] = resolved[b[0]]

    # Watchlist films that left the cinemas before the registry began: back as films (their details fetched just below).
    recovered = []
    if reg.source == "supabase":
        try:
            recovered = external.recover_films(reg, filmids.watchlisted(), history, utc.isoformat())
        except Exception as e:
            print(f"  ! recovering watchlist films failed: {e}", file=sys.stderr)
    # 2. Details: one TMDB request per film that's due; then the listed films take theirs from their cards.
    print("Film details …")
    listed = {reg.canon(f["id"]) for b in built for f in b[3]}
    pending = details.update(reg, listed, legacy, sorted({cfg["country"] for cfg in REGIONS.values()}), first=recovered)
    # 3. Letterboxd: the film's page and rating, per film by exact id.
    print("Letterboxd …")
    letterboxd.manual(reg)
    letterboxd.update(reg, listed, legacy)
    for b in built:
        details.apply(reg, b[3])
        letterboxd.apply(reg, b[3])

    for r, cfg, now, films in built:
        if r == "oslo":
            try:
                prices.apply(films, now)
            except Exception as e:  # prices are a nice-to-have; never fail the run over them
                print(f"  ! prices failed: {e}", file=sys.stderr)

    for b in list(built):
        r, cfg, now, films = b
        try:
            write_region(r, cfg, now, films, reg)
        except Exception as e:
            traceback.print_exc()
            fail(r, f"writing failed ({e})")
            built.remove(b)

    # Each film's card (filmids.py): what this run's listings say about it.
    for r, cfg, now, films in built:
        filmids.remember(reg, r, films)
    filmids.save_local(reg, since)
    # Every film id in any region's current data (regions not built in this run: their last file), so films in none are marked gone.
    live, complete = set(), not failed
    for r, cfg in REGIONS.items():
        b = next((b for b in built if b[0] == r), None)
        if b:
            live |= {f["id"] for f in b[3]}
            continue
        path = ROOT / "site" / "data" / cfg["data"]
        if not path.exists():
            complete = False
            continue
        for f in json.loads(path.read_text()).get("films", []):
            fid = reg.film_of(f["id"])
            if fid:
                live.add(fid)
    filmids.sync(reg, [(r, now.strftime(FMT), films) for r, cfg, now, films in built], live, complete, since)
    details.flush(pending)  # where to watch, now that films created this run are in the database
    github_output(regions=" ".join(b[0] for b in built), failed=" ".join(failed))
    if failed:
        print(f"Kept the last data for: {', '.join(REGIONS[r]['name'] for r in failed)}", file=sys.stderr)


def write_region(r, cfg, now, films, reg):
    """Track, log events and write one region's data file and state file."""
    state_path = ROOT / "state" / cfg["state"]
    state = track(films, now, state_path)
    if r == "costadelsol":
        costadelsol.mark_dubbed(films)
    mark_last_chance(films)
    track_shows(films, now, state)
    log_events(films, now, state, reg.film_of)
    new = [f for f in films if f["onSaleSince"] and f["onSaleSince"] > state["lastDigest"]]
    ann = [f for f in films if f["announcedSince"] and f["announcedSince"] > state["lastDigest"]]
    print(f"{cfg['name']}: {sum(f['status'] == 'on_sale' for f in films)} on sale, "
          f"{sum(f['status'] == 'announced' for f in films)} announced; since last digest: "
          f"{len(new)} newly on sale, {len(ann)} newly announced")
    for f in new:
        print("  • on sale: " + f["title"])
    for f in ann:
        print("  • announced: " + f["title"])
    cinemas = sorted({s["cinema"] for f in films for s in f["shows"]},
                     key=lambda c: (c != cfg["first"], c.lower()))
    data = ROOT / "site" / "data" / cfg["data"]
    data.parent.mkdir(parents=True, exist_ok=True)
    data.write_text(json.dumps({
        "generated": now.strftime(FMT), "baseline": state["baseline"], "region": r,
        "location": cfg["name"], "tz": cfg["tz"], "sources": cfg["sources"],
        "cinemas": cinemas, "films": films, "events": state["events"],
    }, ensure_ascii=False, separators=(",", ":")))
    state_path.parent.mkdir(parents=True, exist_ok=True)
    state_path.write_text(json.dumps(state, ensure_ascii=False, indent=1))
    print(f"Wrote {data.relative_to(ROOT)} ({data.stat().st_size // 1024} KB)")


if __name__ == "__main__":
    main(sys.argv[1:] or None)
