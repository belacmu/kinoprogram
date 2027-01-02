"""Cheaper tickets in Oslo (SPEC.md, "Cheaper tickets").

apply() sets, on showings it knows something about:
  price  an ordinary adult ticket in NOK (0: free)
  kk     the film is a Kinoklubb film here (half price for members): set by sources.py, left as it is
  club   the showing takes a film club membership (set by the club's own source, or here for Vega Filmklubb)
  offer  {"label", "url"}: a price that takes an extra step (an ODEON code from LetsDeal, a campaign)

Prices are read from the ticket page where that page shows one and opening it holds no seats: Cinemateket and eBillett (Vega,
Kunstnernes Hus). Nordisk Film Kino's seat page reserves seats by itself, so it is never opened.
"""

import html
import json
import re
import sys
import urllib.error
from datetime import date, timedelta
from pathlib import Path

import sources

ROOT = Path(__file__).resolve().parent.parent
CACHE = ROOT / "state" / "prices.json"
CAMPAIGNS = Path(__file__).resolve().parent / "campaigns.json"

PER_RUN = 250       # ticket pages read in one run; the rest wait for the next
RECHECK_DAYS = 14   # a price read is trusted this long
NORDISK = {"Colosseum", "Gimle", "Klingenberg", "Ringen", "Saga", "Symra", "Vika"}
ODEON = "ODEON Oslo"
FREE_CINEMA = "Deichman Bjørvika"
SENIOR_PRICE = 120  # nfkino.no/seniorkino
DEALS_SEARCH = "https://letsdeal.no/search?q=odeon"
# Formats that need the premium ("Gullbillett") code.
PREMIUM = re.compile(r"\b(imax|isense|screen ?x|luxe|vip)\b", re.I)


def text(h):
    h = re.sub(r"(?s)<(script|style)[^>]*>.*?</\1>", " ", h)
    return re.sub(r"\s+", " ", html.unescape(re.sub(r"<[^>]+>", " ", h))).strip()


# ---------------------------------------------------------------- ticket pages
def ebillett_price(page):
    """The ordinary adult price on an eBillett purchase page; None if it has none (sales closed, members only)."""
    rows = {text(name): text(price) for name, price in re.findall(
        r'class="col-xs-12 name">(.*?)</div>\s*<div class="col-xs-6 text-center price">(.*?)</div>', page, re.S)}
    for name in ("Ordinær", "Hundrings på mandag"):  # Vega's Mondays have the second in place of the first
        if rows.get(name, "").isdigit():
            return int(rows[name])
    return None


def cinemateket_price(page):
    m = re.search(r'select-tickets__ticket-price">(?:\s*<span[^>]*>.*?</span>)?\s*NOK\s*(\d+)', page, re.S)
    return int(m[1]) if m else None


READERS = (("checkout.ebillett.no/", ebillett_price), ("cinemateket.no/billetter", cinemateket_price))


def reader(url):
    return next((read for part, read in READERS if part in url), None)


def read_prices(shows, cache, today):
    """Fill the cache with the price behind each ticket link that lacks a fresh one, soonest showings first."""
    stale = (today - timedelta(days=RECHECK_DAYS)).isoformat()
    due = [s for s in sorted(shows, key=lambda s: s["t"])
           if reader(s.get("ticket") or "") and cache.get(s["ticket"], {}).get("at", "") < stale]
    read = failed = 0
    for s in due[:PER_RUN]:
        url = s["ticket"]
        try:
            price = reader(url)(sources.get(url))
        except Exception as e:
            failed += 1
            if failed == 1:
                print(f"  ! prices: {url}: {e}", file=sys.stderr)
            if failed >= 10:  # the site is down or refusing: leave it for the next run
                break
            continue
        if price is not None:
            cache[url] = {"price": price, "at": today.isoformat()}
            read += 1
    if due:
        print(f"  prices: {read} read, {failed} failed, {len(due) - min(len(due), PER_RUN)} left for later")


# ---------------------------------------------------------------- Vega Filmklubb
# Vega's own film page says so ("Denne visningen krever filmklubbmedlemskap"); neither Filmweb nor the ticket says it.
VEGA_PAGE = "https://www.vegascene.no/film/"
VEGA_CLUB = re.compile(r"krever\s+(et\s+)?filmklubbmedlemskap", re.I)
VEGA_RECHECK_DAYS = 3


def mark_vega_club(films, cache, today):
    """Set club on Vega's showings of films whose page says they take a membership. The pages read are kept in the cache."""
    stale = (today - timedelta(days=VEGA_RECHECK_DAYS)).isoformat()
    failed = 0
    for f in films:
        shows = [s for s in f["shows"] if s["cinema"] == "Vega Kino"]
        code = next((u.rstrip("/").rsplit("/", 1)[-1] for u in (l["url"] for l in f.get("links") or [])
                     if "filmweb.no/film/" in u), "")
        if not shows or not code:
            continue
        url = VEGA_PAGE + code
        if cache.get(url, {}).get("at", "") < stale and failed < 5:
            try:
                cache[url] = {"club": bool(VEGA_CLUB.search(text(sources.get(url)))), "at": today.isoformat()}
            except urllib.error.HTTPError as e:
                if e.code == 404:  # a film without a page of its own
                    cache[url] = {"club": False, "at": today.isoformat()}
                else:
                    failed += 1
            except Exception as e:  # the site down
                failed += 1
                print(f"  ! prices: {url}: {e}", file=sys.stderr)
        if cache.get(url, {}).get("club"):
            for s in shows:
                s["club"] = True
    return {u for u in cache if u.startswith(VEGA_PAGE)}


# ---------------------------------------------------------------- the ODEON deal on LetsDeal
DEAL_LINES = (("weekday", "Hverdagsbillett"), ("regular", "Ordinær kinobillett"), ("premium", "Gullbillett for"))


def deal_prices(page):
    """{"regular", "weekday", "premium"} (those on offer) from a LetsDeal page selling ODEON tickets; {} if it has ended."""
    t = text(page)
    if "ODEON" not in t or "DEAL AVSLUTTET" in t:
        return {}
    found = {}
    for key, name in DEAL_LINES:
        # The line's own name, its description, then the new price before the old one.
        for m in re.finditer(re.escape(name), t):
            p = re.match(r".{0,200}?(\d{2,3}) kr (\d{2,3}) kr", t[m.end():])
            if p and int(p[1]) < int(p[2]):
                found[key] = int(p[1])
                break
    return found


def odeon_deal():
    """The running ODEON ticket deal as {"url", "regular", …}, or None."""
    search = sources.get(DEALS_SEARCH)
    if "Ingen resultater" in text(search):  # no results (the page still links other deals)
        return None
    for path in list(dict.fromkeys(re.findall(r'href="(?:https://letsdeal\.no)?(/deal/[a-z0-9]+[^"?#]*)', search)))[:6]:
        url = "https://letsdeal.no" + path
        found = deal_prices(sources.get(url))
        if found:
            return {"url": url, **found}
    return None


def deal_price(deal, s):
    """(price, what to buy) for an ODEON showing under the deal, or None."""
    if PREMIUM.search(" ".join(s.get("tags", [])) + " " + s.get("screen", "")):
        options = [("premium", "Gullbillett")]
    else:
        weekday = date.fromisoformat(s["t"][:10]).weekday() < 4  # Monday to Thursday
        options = ([("weekday", "Hverdagsbillett")] if weekday else []) + [("regular", "ordinary ticket"), ("premium", "Gullbillett")]
    return next(((deal[key], what) for key, what in options if key in deal), None)


# ---------------------------------------------------------------- campaigns
def half_price_day(year):
    """Den store kinodagen: the first Saturday of November."""
    first = date(year, 11, 1)
    return first + timedelta(days=(5 - first.weekday()) % 7)


def campaigns(today):
    """The hand-kept list (campaigns.json) and the yearly half-price day."""
    try:
        kept = json.loads(CAMPAIGNS.read_text())
    except FileNotFoundError:
        kept = []
    for year in (today.year, today.year + 1):
        day = half_price_day(year).isoformat()
        kept.append({"from": day, "to": day, "half": True, "cinemas": sorted(NORDISK | {ODEON}),
                     "label": "Half price: Den store kinodagen", "url": ""})
    return kept


def campaign_for(found, s):
    day = s["t"][:10]
    return next((c for c in found if c["from"] <= day <= c["to"] and (not c.get("cinemas") or s["cinema"] in c["cinemas"])), None)


# ---------------------------------------------------------------- all together
def mark(shows, cache, deal, found):
    for s in shows:
        for key in ("price", "offer"):
            s.pop(key, None)
        tags = " ".join(s.get("tags", [])).lower()
        if "babykino" in tags:  # for parents with babies: not a cheaper way in for anyone else
            continue
        if "entry" in s:  # the source knows the ticket price (the film clubs)
            s["price"] = s["entry"]
        elif s["cinema"] == FREE_CINEMA:
            s["price"] = 0
        elif s["cinema"] in NORDISK and "seniorkino" in tags:
            s["price"] = SENIOR_PRICE
        elif s.get("ticket") in cache:
            s["price"] = cache[s["ticket"]]["price"]
        c = campaign_for(found, s)
        offer = deal and s["cinema"] == ODEON and deal_price(deal, s)
        if c:
            if c.get("price") is not None:
                s["price"] = min(c["price"], s.get("price", c["price"]))
            s["offer"] = {"label": c["label"], "url": c.get("url", ""), **({"half": True} if c.get("half") else {}),
                          **({"need": c["need"]} if c.get("need") else {})}
        elif offer:
            s["price"] = offer[0]
            s["offer"] = {"label": f"With a LetsDeal code ({offer[1]})", "url": deal["url"], "need": "LetsDeal code"}


def apply(films, now):
    """Mark Oslo's showings with what's known about their price. Never raises for a site that is down or changed."""
    today = now.date()
    shows = [s for f in films for s in f["shows"] if s["t"] >= now.strftime("%Y-%m-%dT%H:%M")]
    try:
        cache = json.loads(CACHE.read_text())
    except (FileNotFoundError, ValueError):
        cache = {}
    read_prices(shows, cache, today)
    try:
        deal = odeon_deal()
    except Exception as e:
        print(f"  ! prices: LetsDeal: {e}", file=sys.stderr)
        deal = None
    pages = mark_vega_club(films, cache, today)
    mark(shows, cache, deal, campaigns(today))
    keep = {s.get("ticket") for s in shows} | pages
    CACHE.parent.mkdir(parents=True, exist_ok=True)
    CACHE.write_text(json.dumps({u: v for u, v in sorted(cache.items()) if u in keep}, indent=0))
    priced = sum("price" in s for s in shows)
    print(f"  prices: {priced} of {len(shows)} showings have one; ODEON deal: {'on' if deal else 'none'}")
