"""Run: python3 scraper/test_prices.py"""

from datetime import date

import prices

ROW = ('<div class="row item"><div class="col-xs-12 name">{}</div>\n'
       '    <div class="col-xs-6 text-center price">\n  {}\n </div></div>')


def page(*rows):
    return "".join(ROW.format(*r) for r in rows)


def test_ebillett():
    assert prices.ebillett_price(page(("Vegavenn 2026", 100), ("Ordinær", 180), ("Student", 150))) == 180
    assert prices.ebillett_price(page(("Vegavenn 2026", 100), ("Hundrings på mandag", 100))) == 100
    assert prices.ebillett_price(page(("Vegavenn 2026", 100))) is None  # a members' price is nobody else's
    assert prices.ebillett_price("<h1>Uuuups!</h1>") is None


def test_cinemateket():
    p = '<p class="select-tickets__ticket-price"><span class="sr-only">Pris: </span>NOK 100</p>'
    assert prices.cinemateket_price(p) == 100


DEAL = """<h1>Kinobilletter hos ODEON</h1>
<p>Hverdagsbillett</p><p>Kan KUN benyttes mandag-torsdag</p><b>99 kr</b><s>169 kr</s>
<p>Ordinær kinobillett</p><p>Dekker ordinær visning alle dager</p><b>119 kr</b><s>169 kr</s>
<p>Gullbillett for IMAX, Isense, ScreenX og Luxe</p><p>Dekker IMAX; LUXE, VIP seter</p><b>159 kr</b><s>279 kr</s>
<p>Medium popcorn meny</p><b>65 kr</b><s>115 kr</s>"""


def test_deal_page():
    assert prices.deal_prices(DEAL) == {"weekday": 99, "regular": 119, "premium": 159}
    assert prices.deal_prices(DEAL + "<b>DEAL AVSLUTTET</b>") == {}
    assert prices.deal_prices("<h1>Spa</h1>") == {}


def show(cinema, t="2027-01-05T18:00", tags=(), ticket="", screen=""):
    return {"cinema": cinema, "t": t, "tags": list(tags), "ticket": ticket, "screen": screen}


def test_mark():
    deal = {"url": "https://letsdeal.no/deal/x", "weekday": 99, "regular": 119, "premium": 159}
    tue, sat = "2027-01-05T18:00", "2027-01-09T18:00"
    shows = [show("ODEON Oslo", tue), show("ODEON Oslo", sat), show("ODEON Oslo", tue, ["IMAX"]),
             show("Deichman Bjørvika"), show("Symra", tags=["Seniorkino"]), show("Saga"),
             show("Vega Kino", ticket="u", tags=["Babykino"]), show("Vega Kino", ticket="u")]
    prices.mark(shows, {"u": {"price": 180}}, deal, [])
    assert [s.get("price") for s in shows] == [99, 119, 159, 0, 120, None, None, 180]
    assert shows[0]["offer"]["url"] == deal["url"] and shows[0]["offer"]["need"] == "LetsDeal code" and "offer" not in shows[5]
    prices.mark(shows, {}, None, [])  # the deal has ended: nothing left over from it
    assert "price" not in shows[0] and "offer" not in shows[0]


def test_campaigns():
    assert prices.half_price_day(2026) == date(2026, 11, 7)
    day = prices.campaigns(date(2027, 1, 1))
    s = show("Saga", "2027-11-06T18:00")
    prices.mark([s], {}, None, day)
    assert s["offer"]["half"] and "price" not in s
    s = show("Saga", "2027-01-20T18:00")
    prices.mark([s], {}, None, [{"from": "2027-01-18", "to": "2027-01-24", "price": 100, "label": "100 år"}])
    assert s["price"] == 100 and s["offer"]["label"] == "100 år"


if __name__ == "__main__":
    for name, test in list(globals().items()):
        if name.startswith("test_"):
            test()
            print("ok", name)
