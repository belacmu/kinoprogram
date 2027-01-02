# Cinecrab — spec

Browse what's on at the cinemas in a region **by film** instead of by date, and get a daily email
when films become bookable. Regions: **Oslo**, **Westman** (Brandon / Virden area, Manitoba), **Winnipeg** and
**Costa del Sol**.
For one person and a few friends; must cost nothing to run.

## Sources

| Source | Covers | How |
| --- | --- | --- |
| Filmweb | Every Oslo cinema on Filmweb (ODEON, Saga, Ringen, Vega, Klingenberg, Colosseum, Vika, Symra, Gimle, Kunstnernes Hus) | Public GraphQL API `movieinfoqs.filmweb.no/graphql`: `getCurrentMovies` (on sale) and `getUpcomingMovies` (announced) |
| Cinemateket | Cinemateket i Oslo (Tancred, Lillebil) | HTML: `/forestillinger/side-N` for the film list, each film page for its showings, ticket links and facts |
| Revier Film Club | Free screenings at the Revier hotel (Kongens gate 5), Wednesdays and Fridays 18:00 | The program is members-only (Eventbrite now lists no events): `filmklubb.revier.no/api/filmklubb-program`, read with the maintainer's own session cookie (`REVIER_COOKIE` secret, the whole `Cookie` header value; it expires, and then Revier is reported as failed). Free, members only, "Fully booked" when no places are left; posters come from TMDB since Revier's links expire. Without the cookie it falls back to Eventbrite: one event per screening named "Title (year, 1t 40m)", director as the summary ("Regi: …"). Read through Eventbrite's API (`organizers/117564493841/events`, expanded with ticket availability; one request, private token in `EVENTBRITE_TOKEN`); without a token, the organizer page's embedded JSON and each event page instead. Free, but a seat must be reserved, so a showing counts as on sale while Eventbrite has places; "Fully booked" when it doesn't. |
| Cinema Neuf | The film club at Chateau Neuf: Mondays, Thursdays and Fridays in term, 18+ | The tab-separated programme file its site reads, `semesters/<year>/<Spring\|Fall>/Program_….tsv` (this semester and the next). The file holds the club's working notes; only the status is read (cancelled rows left out, free ones marked). 60 kr plus a film club membership |
| Oslo Filmrullklubb | Film prints in Laben at Kulturhuset, some Wednesdays and Fridays | The site's WordPress API: a post whose title has a film's year and a date is a screening (19:00). Screenings elsewhere and double bills are left out. 140 kr plus a film club membership, at the door |
| Deichman Bjørvika | The main library's film screenings (Kinoen, Kinosalen), free | Its Hoopla ticket shop's public JSON API (`/api/public/v3.0/organizations/915950447`; behind a queue-it redirect that only needs cookies kept). The event list holds everything the library does; the film showings are those labelled "Filmvisning" / "Film og samtale" (the "Barnas kino:", "Film fra Sør:" and "Filmvisning:" prefixes and a trailing ". Lør kl. 14" are stripped from the title; year, running time and English subtitles come from the facts line in the description). A film-and-talk night or a double bill keeps its event name and is type Talks & events. Bookable when the event has ticket types (`available_ticket_types`), otherwise "Free tickets from <date>" (tickets open a week ahead, children's screenings the same morning). School and kindergarten "Utekino" screenings are for booked groups and left out. |
| Sommerro | Hotel Sommerro's film evenings: a dinner, brunch or tea **package** and a film, prepaid | HTML: `/kultur/filmopplevelser/` has one block per screening (film, year, date, "(Utsolgt)" / "(Få plasser igjen)"); each series page gives what the package includes, which goes in each showing's note (not the film: it depends on the series). Sold out shows as "Sold out", a few left in the note. Booking is a widget on the site, so a showing links to its series page. |

**Costa del Sol** (Spanish time, twice a day):

| Source | Covers | How |
| --- | --- | --- |
| CarteleraCines.es | Alfil, mk2 Miramar, Kinépolis La Cañada, Red Dog | Read-only JSON-RPC endpoint, up to 14 days per cinema; sessions marked `VOSE` are original language. Lags behind the cinemas for new films. |
| mk2 Miramar's own site | mk2 Miramar, original-language (VOSE) sessions | HTML: the `/vose` page has one block per day (a few weeks of dates) with every film, time and ticket link. Replaces CarteleraCines' VOSE sessions for Miramar (its dubbed ones stay); if the page fails or changes, CarteleraCines' are used. Films merge by title. |

**Manitoba** (Westman and Winnipeg, times in Manitoba time): CinemaClock for about the next week at every cinema,
MovieScout beyond it (advance sales months ahead).

| Source | Covers | How |
| --- | --- | --- |
| CinemaClock | Every cinema both regions show except Strand and Roxy, and the Cinematheque, about the next week | Server-rendered theatre pages, twice a day |
| MovieScout | Beyond CinemaClock's week: Landmark Brandon, the four Winnipeg Cineplex cinemas and Landmark Grant Park (advance sales months ahead), and whatever the small Westman theatres list; Strand (Melita) and Roxy (Neepawa) entirely | Public showtimes API, **used with MovieScout's permission for this small personal project** on the condition we poll it sparingly. One fetch a day for both regions, one request a second, at most 150 requests a day (normally ~70), cached in `state/moviescout.json` (the day's count is logged in it). **Discovery**: the films playing near a point between the regions (Portage la Prairie) on a date, one request per date (`movies/list/near`, at most 10 films; a full answer two weeks or more out is asked again per city): every date 7–30 days out daily, later dates out to 120 days weekly, plus the Thursday/Friday of each "coming soon" release daily. **Times**: each film and date found, near each city (`showtimes?movie_id&date&lat&lng`), when first seen and again 10 days out. A film with no showings at our cinemas near a city is parked for that city and its first showing there (`showtimes/first-showing`) is checked daily if it plays in the other region (weekly otherwise), so the second region adding it is found the next day. Strand and Roxy: per theatre, the next 14 days, each date every 3 days. A cinema whose CinemaClock page fails gets its next week from MovieScout instead. Titles seen on MovieScout are remembered with their ids, so a film CinemaClock lists keeps its MovieScout id (watchlist, "new") and gets exact IMDb/TMDB ids. |
| MovieScout "coming soon" | Both regions' **Coming soon**: chain releases opening in Canada (has a MovieGlu id, not flagged indie), about 3 months ahead, shown as "Opens in Canada … not scheduled here yet" until a cinema in the region lists showtimes | National upcoming list, 1–2 requests a day. MovieScout also gives each film's exact IMDb/TMDB ids (one request per film, cached), used for links instead of title matching. |
| Evans Theatre | Westman: Brandon University's cinema, whole season | Static site, one page per film |
| Dave Barber Cinematheque | Winnipeg: about a month ahead, a ticket link per showing | Its own site (Filmbot): the calendar and Coming soon pages for the films, each film's page for dates, times, ticket links and facts |

Westman cinemas: Landmark Brandon, Evans Theatre, Gaiety (Glenboro), Derrick (Virden), Avalon (Souris), Strand (Melita),
Roxy (Neepawa), Community Theatre (Carnduff), Moosomin. Winnipeg cinemas: Scotiabank Theatre, Cineplex McGillivray,
Cineplex Kildonan Place, SilverCity St. Vital, Landmark Grant Park, Cinema City Northgate and Garden City Cinemas
(second-run; not on MovieScout, so only CinemaClock's week), and the Cinematheque.
What MovieScout's sparing use doesn't give: times on a far date that a cinema adds after the film was found there
appear 10 days out; a one-off event more than 30 days out that isn't on a release date can take up to a week to
appear; for a day or two after the cinemas publish their next week, the days CinemaClock doesn't reach yet show
only advance showings. MovieScout has no ticket links: its showings link the cinema's page.

Landmark itself refuses automated requests (tested 2026-10-01, even from a Canadian VPN exit), so
it isn't fetched directly. Cineplex's site and API are behind bot protection, so neither is fetched.
Small theatres sell at the door: their showings link to the theatre page and count as "on sale".

Descriptions: a film matched on TMDB shows TMDB's overview (English). The texts the cinemas and listing sites wrote
are theirs, so the scrapers don't collect them, and a film not matched on TMDB has no description. See `external.py`.

A film shown at more than one source is merged into one entry (normalised title, production year within ±1, so
two different films with the same title stay separate). Version suffixes such as "– 70mm" and a
trailing "(1946)" in the title are ignored when matching; the latter is used as the year.
Another version ("Donnie Darko - Director's Cut", "... Extended Edition") is looked up by its full title first; if nothing matches, as the film itself, without comparing running times. It keeps its listing title.
Matching doesn't settle anything for good. A year taken from the premiere only matches a film's own title. A match is thrown out as soon as the listing's production year and director both contradict it; the listing is matched again, never to that film, and taken off the film record it had joined (its showings, and plans for them, go with it).

## Meal packages

A showing that comes with a meal (Sommerro always; Vega's dinner screenings when Filmweb says so in the showing's
info) carries the tag **Meal + film** (🍽 on its showing), and Sommerro's note says it's a prepaid package and what it includes. It costs
far more than a cinema ticket, so the tag keeps it from passing as a normal showing; it is also a format filter on the
film page like IMAX. Films that only play as a meal package are never "new" or "newly announced" (they're always on
offer), so they don't reach the email or What's new. Prices aren't published in a scrapable way, so none are shown.

## Cheaper tickets (Oslo)

The point is to make cheaper alternatives easy to spot, not to compare every price (scraper/prices.py).

- **Cheap**: free, under 160 kr for an ordinary adult ticket, or half price with Kinoklubb. Babykino never counts (it is for
  parents with babies); seniorkino does.
- **Prices** are read from the ticket page at Cinemateket, Vega and Kunstnernes Hus (read again after 14 days; up to 250 pages
  a run, soonest showings first). Deichman is free, Nordisk's seniorkino 120 kr. Other Nordisk and ODEON showings have no price:
  Nordisk's seat page reserves seats just by being opened, and ODEON's booking page refuses automated visits.
- **ODEON deal**: each run searches LetsDeal. While a deal runs, ODEON showings get its price and a link: the premium ticket for
  IMAX, iSense, ScreenX, LUXE and VIP, the weekday ticket Monday to Thursday.
- **Campaigns**: `scraper/campaigns.json`, kept by hand, a list of `{"from", "to", "price" or "half": true, "cinemas", "label",
  "url", "need"}` (`need`: what it takes, if not everyone gets it; dates YYYY-MM-DD, `cinemas` empty for all). Den store kinodagen (first Saturday of November, Nordisk and ODEON) is built in.
- **Kinoklubb** comes from Filmweb's flag on each showing.
- **Film clubs** (Cinema Neuf, Oslo Filmrullklubb, and Vega Filmklubb, found by what Vega's film page says): the ticket
  reads "* with film club membership", free or not, and the showing's page links to Norsk filmklubbforbund's sign-up (one
  membership works at every club). The price shown is the ticket alone. Student-only clubs are not listed; Revier's
  membership is free and is only mentioned in its note.
- A price not everyone gets says so: the chip is hollow and the ticket reads "* with Kinoklubb" or "* with LetsDeal code"; a
  solid chip is a price anyone pays.
- On the site: a chip on the showing's ticket and page ("Free", "½ price", or the price when it is cheap, needs a code, or
  is over 250 kr), an outlined percent mark after the details under a poster
  when any showing it lists is cheap (a "Kinoklubb %" badge in its place when one is half price for members; the poster itself says
  nothing about price), a **Cheap** toggle on a film's page when some of its showings are cheap and some
  aren't, and a **Price: Cheap** filter (kept on the device; the email ignores it).

## Definitions

- **On sale**: a film with at least one future showing that has a ticket link.
- **Announced**: a film Filmweb lists as upcoming, or a film with showings whose tickets are not on sale yet.
- **New**: a film that becomes on sale after having **no** on-sale showings for more than 7 days
  (or never). A new version or format of a film already on sale (e.g. a 70mm run) is not new.
  The first run records a baseline and reports nothing.
- **Newly announced**: a film that gets a concrete Norwegian date (Filmweb premiere date, or
  showings) for the first time while not yet on sale. Films with no date don't trigger until they
  get one; a film dropping from on sale back to announced doesn't trigger.
- **Dubbed showing**: tagged "Norsk tale" for a film not produced in Norway.
- **English subtitles**: Filmweb tag "Engelsk tekst", or Cinemateket fact "Tekst: Engelsk".

## Site (GitHub Pages)

- Poster grid; clicking a poster opens the film with all its showings grouped by day, each with a
  ticket link. Deep link: `#film/<id>`. Its "…" menu also has **Google search** (the title and year, in a new tab). A Share button (the system share sheet on touch devices, "Copy link" on a computer) gives `f/<region>/<id>/` instead: a small generated page (scripts/write-film-pages.py, run by both deploy workflows) with that film's title, text and poster for link previews, which then opens the film; chat apps never see the `#` part.
- Region switcher (Oslo / Westman / Winnipeg / Costa del Sol), remembered per browser; `?r=westman` links to a region.
- **One grid with section headers, by when films play**: Playing from today (or tomorrow; a picked day says Playing on it) · From later this week · From next week ·
  Later in <month> · <month>… A film "starts" at its first showing, or its confirmed premiere if
  earlier. Films without a date are left out (they appear only when you search for them).
  - The first section is a chosen day, Today by default (so nothing asks you to pick); once nothing
    more is on today under your filters, it's the next day something is (usually tomorrow), still
    counting as the default.
  - A day control in the bar: a calendar icon with a label (just the icon only on very narrow
    bars): "Date ▾" on Today, which counts as no filter, or the picked day
    ("Thu 15 Oct ▾"), highlighted like active filters. It opens a month picker with a Today button
    beside the month arrows, as in most calendars (days with nothing playing under the current
    filters are greyed out).
  - Under the cinemas, a card says when its showings are and how many, not their times (those are on the
    film page): over several days, the range ("Fri 30 Oct – 6 Nov") with "6 shows" on the next line; several
    showings on one day, "Today · 3 shows"; a single showing, just its day and time ("Tomorrow 19:00").
    It covers the showings that pass your filters, from the shown day on.
  - Picking a day shows the page as it will be then: that day's films first, with that day's
    cinemas on the cards, and nothing from later days: the list ends with **Show all dates**,
    which drops the day. Its section can't be collapsed. A film opened from there starts at (and highlights) that day.
    The section stays even when empty, saying nothing's on. The day isn't remembered: reloading
    goes back to Today; switching region keeps it. Searching ignores it.
- **Feed** (reached from the Feed tab, `#feed`; replaces "What's new"): what happened lately, as posts, newest first (no day
  headings; each post says how long ago). A post is one kind of event with
  its films: "9 new films on sale", "10 new films announced", "More showings added for Dune" (only for films on your watchlist),
  "Santi added 4 films to their watchlist" (one post per kind, per friend, per day). Posts with more
  than 5 (desktop) / 6 (phone) films show that many and **Show N more** expands them. Cards are the
  usual ones (hearts, hiding, opening a film on top; closing it returns to the feed). Events are the
  last 30 days, after tracking began, and pass the same filters as the list (types, cinemas, language;
  not Tickets or the Watchlist switch); hidden films are left out. A divider, "New since your last
  visit", separates posts newer than the last time the feed was left (kept on the device); the Feed
  tab carries a number badge (red, up to 9+, announced to screen readers) counting the posts not seen yet while you're
  on Films; someone who has never opened the feed gets the last three days counted. Signed out, a card invites signing in to see
  friends' picks. Events come from one log (below), so every kind of event appears in the same system.
- **Feed filter**: a row of chips at the top, pinned under the header while you scroll (All · Friends · On sale · Announced); pick one kind of update
  to see only those, or All. Remembered on the device. "On sale" covers both films whose tickets went on
  sale and films already on sale that got more showings.
- **Friends filter with nothing to show** (signed out, no friends yet): the Feed shows the same card as the Friends
  tab on Films (sign-in prompt, or "Add your first friend" with your code and the box for theirs).
- **Poster size in the feed** matches Films: the same column rule and side padding (posts follow the same edge rules as the Films sections: full width, square corners, under 561px), so posters are the same size, or a hair smaller on wide desktops.
- **Under a poster in the feed**: just the title and one short line about what the post is about (the
  heading already says what happened): on sale → the cinemas on one line (cut off with … if long), then the usual date range; announced → the first date, premiere or
  "Expected …"; more showings → "+2 showings · Saga"; a friend's pick → nothing more.
- **Navigation**: two destinations, **Feed** and **Films** (`#feed`, `#films`; no hash = Films for now; `#new`
  = Feed; `#film/…` links open on Films). A floating, translucent capsule at the bottom on phones (under 640px), links
  beside the title in the header from 640px up (tablets and desktop); both mark the current page with a solid red pill and white text. Tapping the current one again returns that page to its default view, at the top: Films goes to All films with today
  and no search (your saved filters stay); the Feed goes to All with every post collapsed. Filters,
  search and the list switch belong to Films only.
- Section headers stick below the top bar; clicking one collapses it to a single line (count + first
  titles). The jump bar links to each section (opening it if collapsed) and has Collapse all /
  Expand all.
- Header: the same height and spacing at every width (a fixed-size title); the title (and on desktop the Feed / Films
  links), then one menu button on the right. There is no separate location button.
- **The menu button** (top right) is a menu for everyone: an avatar with the initial when signed in (Profile, Location,
  Friends, Email notifications, Preferences, Sign out), a person icon when not (Location, Sign in or register).
  **Location** opens a panel with the four regions (Oslo, Westman, Winnipeg, Costa del Sol); one tap sets it. It is
  kept on the device (and in the address as `?r=` for anything but Oslo); signed in, it is also saved in the account
  (`prefs.region`), so a new device opens on it (a `?r=` link still wins; a new account starts with the location in use).
  First visit on a device whose time zone is Winnipeg or Madrid/Canary: a one-time banner, "Showing Oslo. In Winnipeg?
  [Show Winnipeg] [Keep Oslo]". Everyone else just gets Oslo.
- **The header stays on screen** from 640px up (the Feed / Films links are part of it); the controls and the
  filters sidebar pin directly under it. On phones the bottom capsule is always visible instead.
- **Switching Feed ⇄ Films** is a switch of what's visible: the films list stays drawn while the Feed shows (it's redrawn in a
  quiet moment after anything changes it, or at once if you switch first).
- **Loading**: until the programme arrives the page shows grey placeholders (a placeholder section of posters on Films;
  the filter row plus two placeholder posts on the Feed) under its normal top, replaced in place when the data comes.
  Nothing jumps while the page loads: the current tab is marked from the first paint, the header buttons
  wait for the fonts, the selected list tab keeps room for its count, and the filters sidebar is drawn at once (the
  cinema list fills in when the programme arrives). The first 12 posters load immediately, the rest as they near
  the screen.
- **Controls layout (one set of rules, every width)**: the All films / Watchlist / Friends switch comes first. Search
  (placeholder "Search") and **Date** (always showing its name, to the right of search; the search field is what
  gives way) prefer the top line beside the switch, from 640px. The **Filters** button is always first on the left,
  never alone on a line unless chips are with it: with chips (shown beside it, "Clear all" at the end, scrolling
  sideways when many) it takes the last line, directly above the films; with no chips it joins the top line
  ([Filters] [switch] [search] [Date]) when that all fits, else it shares a line with search and Date under the
  switch. On phones the switch has its own line, search and Date share the Filters line, and take a line of their
  own above it only if the chips leave under 200px there. Typing in search on a phone gives it the whole row.
- **The header stays on screen** from 640px up (the Feed / Films links are part of it); the controls and the
  filters sidebar pin directly under it. On phones the bottom capsule is always visible instead.
- **Loading**: until the programme arrives the page shows grey placeholders (a placeholder section of posters on Films;
  the filter row plus two placeholder posts on the Feed) under its normal top, replaced in place when the data comes.
  Nothing jumps while the page loads: the current tab is marked from the first paint, the header buttons
  wait for the fonts, the selected list tab keeps room for its count, and the filters sidebar is drawn at once (the
  cinema list fills in when the programme arrives). The first 12 posters load immediately, the rest as they near
  the screen.
- **Controls layout (one set of rules, every width)**: the All films / Watchlist / Friends switch has the first line.
  Search (placeholder "Search") and **Date** (always showing its name, to the right of search; the search field is
  what gives way) want the next line, with the **Filters** button (always first, on the left) and the filters in force
  (chips, "Clear all" after the last; when they don't fit on one line they wrap onto more): [Filters] [chips] [search] [Date]. When the chips
  leave under 200px for search and Date there, those two move up beside the switch (on phones, onto a line of their
  own under it), and Filters and the chips stay together on the last line, directly above the films. The Filters
  button is never alone on a line unless chips are with it. Typing in search on a phone gives it the whole row.
- **The header stays on screen** from 640px up (the Feed / Films links are part of it); the controls and the
  filters sidebar pin directly under it. On phones the bottom capsule is always visible instead.
- **Loading**: until the programme arrives the page shows grey placeholders (a placeholder section of posters on Films;
  the filter row plus two placeholder posts on the Feed) under its normal top, replaced in place when the data comes.
  Nothing jumps while the page loads: the current tab is marked from the first paint, the header buttons
  wait for the fonts, the selected list tab keeps room for its count, and the filters sidebar is drawn at once (the
  cinema list fills in when the programme arrives). The first 12 posters load immediately, the rest as they near
  the screen.
- **Controls layout (one set of rules, every width)**: the All films / Watchlist / Friends switch comes first, with
  the search field (placeholder "Search") beside it from 640px (on phones it takes the line below). The **Date** button
  always shows its name (never an icon) and sits at the right of the search field at every width: the search
  field is what gives way.
  directly above the films, is the **Filters** button, always first and against the left, with the filters in force
  (chips, "Clear all" at the end; they scroll sideways when many) beside it. Typing in search on a phone gives the
  search field the whole row.
- **Filters sidebar on desktop (1000px and up)**: the Filters button is a toggle (dark while the
  sidebar is open). Closing it hides the sidebar and centres the content in the Feed's column (860px);
  the choice is remembered. Below 1000px the button opens the bottom sheet instead.
- Top bar (the filters): **All films | ♥ Watchlist | Friends** (three tabs; the film count shows
  only on the selected tab; icons show only when the switch is wide enough, else text only), then a
  search field (always a field, phones too; Escape clears it), the day control, and on narrow
  screens a Filters button. From 900px wide the 370px switch and the bar share one row; below that
  the switch has its own full-width row (phones and tablets alike). The day control keeps its label
  and the search field gives way; while you type in a narrow search field it takes the whole bar.
- Defaults: order within sections is best rated first; only Films are shown (Shorts, Live & stage and
  Talks & events are opt-in; searching still finds every type); picking a specific cinema switches
  Tickets to "On sale", and going back to all cinemas switches it back to "All". Tickets
  (All / On sale / Not on sale yet) narrows the grid.
- Filters live in a sidebar (a bottom sheet on narrow screens, closed by its backdrop, its button or by dragging it down, with Reset and "Show N films" pinned
  at the bottom): Order within sections (by date / best rated first / fewest showings first), Tickets,
  Types, Cinemas (two columns), and Oslo's language options.
- Films without tickets on sale have dimmed posters and a "Not on sale yet" tag.
- Search covers every film, including undated ones, and says plainly when nothing matches.
- Film page links: Letterboxd (with its average rating), IMDb, Rotten Tomatoes, Metacritic, found via
  Wikidata and cached in `state/external.json`. Only confident matches (IMDb id, film not series,
  year ±1 using the Norwegian premiere year when Filmweb has no production year, running time
  within 10 min, a single candidate) get direct links; otherwise a Letterboxd search link.
  Letterboxd is always reached via the IMDb id, never via Wikidata's stored slug. The Letterboxd pill opens the film's own page
  whenever we know it exactly (its slug, or its IMDb/TMDB id): with the average rating when there is one, else "Letterboxd ↗";
  only a film we know nothing about gets "Search ↗". A film's card keeps its slug and rating; films not in the listings without
  them get theirs from the Letterboxd step ("Film information", below).
- Filters: search (Norwegian, English and original title, director, series), time window, my
  cinemas, hide Norwegian dubs, English subtitles only. Nothing is hidden by default.
- **English titles** are always shown when we found a genuine one (not just the untranslated
  original) for a confidently matched film, with the Norwegian title underneath on the film page.
- On the film page, beside the poster under its buttons (under the poster on phones), two menus narrow its showings, each highlighted like an active filter once
  something is picked: **Cinemas** (several can be picked; only when it plays at two or more) and **Format** (IMAX,
  ScreenX, SUPREME, Engelsk tekst, Dubbed, …: whatever its showings carry, except "Norsk tekst", and only those on
  some showings but not all). Picked formats all apply (IMAX + Engelsk tekst = IMAX showings with English
  subtitles); one no remaining showing has is dimmed, and picking it picks it alone instead. Spelling variants
  ("MIRAGE", "Mirage") count as one format. A menu stays open while you pick in it.
- Under them, a strip of days (All days, then each day with showings under what's picked) lists one day or all.
  It's one row that scrolls sideways, fading at an edge with more days beyond it: swiped on phones, with ‹ › arrows
  at both ends on wider screens (only when the days don't all fit; each dimmed at its end). Picking a day keeps the
  strip where it was. Opened while a day is picked on the main page, the film page lists that day (if the film plays
  then), still opening at the top, with that day scrolled into view; otherwise all days.
- **Types**: Films · Shorts · Live & stage (opera, ballet, theatre, concerts) · Talks & events
  (lectures, archive evenings, mystery screenings, launches). Classified from explicit signals only
  (title patterns, Filmweb genre/show type, under 45 min = short); non-film items carry a badge.
  Only films are listed by default; shorts, live & stage and talks are turned on under **Preferences**
  (account menu when signed in, the page footer for everyone, or the line under the list that says how many
  are turned off). Preferences are kept on the device and in the account, and also apply to the email.
  Searching always finds every type.
- **Filters** panel: Sort films by (one choice), Tickets (one choice), Spoken language (one choice, where the region has
  dubbing: any / original language only, plus English or Norwegian audio in Costa del Sol) and Subtitles (Oslo:
  any / English subtitles), Genre (several, a film with any of them; TMDB's genres only, so they're the same everywhere and a film not matched on TMDB has none), Decade (several: 2020s back to 1970s and Before 1970; only decades with something on are offered, and a film of unknown year is hidden while one is picked; a listing without a year takes TMDB's). The two language choices are separate and can be combined and Cinemas (several; busiest first). Every pick-any-number filter with more than eight options lists the first six, and any picked, until "Show more".
  The filters in force show as removable chips under the toolbar, with "Clear all". While any are on,
  the Filters button moves from the search bar to the start of that line (its chips after it, wrapping onto more lines); with none it is
  back in the bar. Several cinemas make one chip ("5 cinemas"). Picking a cinema also sets
  Tickets to "On sale" (the cinema counts are showings on sale), and clearing the cinemas resets it.
- Norwegian-dub and English-subtitle filters are Oslo-only (hidden in Westman, ignored in its email).
- Oslo Coming soon drops films that premiere within 14 days but only have showings elsewhere in
  Norway (e.g. festival titles in Bergen), and films that premiered 3+ days ago with no showings
  anywhere. Filmweb's upcoming list is national, so this is checked per film via its showings.
- No login needed to browse; filters are remembered in the browser.
- **Sign in** with a one-time code (enter email → type the 6-digit code from the email; no
  password; works across devices). Signed-in users get:
  settings and watchlist synced across devices, the daily email, and friends.
- **Watchlist without an account**: anyone can tap hearts; the list is kept on the device. The
  Watchlist tab shows a box while signed out ("Keep your watchlist safe" + **Sign in or register**).
  On first sign-in the device's list is added to the account (existing accounts get it merged in).
- **Not showing in <location>**: at the top of the Watchlist tab, above the day, a section of the watchlist films this location
  doesn't list (any more, or yet), **shut by default** (its header shows the count and a few titles; not remembered across reloads,
  like other sections). Not while searching, or with a date picked. The most recently shown here first ("Last shown 2 Nov"), then the rest by title ("No
  showings here"). **Only this location counts: nothing says where else a film plays or played.** Hearts work as usual; there's no
  hide button. The films are looked up with `resolve_films` (one call for all the ids, once per visit), so an old id still finds its
  film; needs Supabase configured (else the section isn't there). Films with no TMDB match show their title card and year only.
- **A film this location doesn't list** (from that section, an old share link or a past plan's link) opens a film page from its
  card: poster, title, year, running time, director, description, Letterboxd and the heart, without the share / hide menu, then
  "No showings in Oslo right now. Last shown here 2 Nov." An id no film is known by opens nothing, as before.
- **A film page with no showings here** says one of two things. Before its cinema premiere (the date is today or later), or announced
  with no date: "Cinema premiere Fri 29 Jan 2027. No showings announced in Oslo yet." (no date part when there is none; the same for
  a new film and an old one coming back). Otherwise: "No showings in Oslo right now.", plus "Last shown here 2 Nov." for a film that
  played here (known for films no longer listed). A cinema premiere date that has passed is never shown. Then what the watchlist
  heart will do, as before.
- **Watch at home**: on any film page with no showings here, under that note, where the film can be watched at home in the
  location's own country (Norway for Oslo, Canada for Westman and Winnipeg, Spain for Costa del Sol; never another country, and the
  country isn't named: it's always this location's). **Only when there's something to act on**:
  - **Services known**: laid out like the showings, a day-style row per kind ("Stream · subscription", "Free · no cost", "Free ·
    with ads", "Rent · pay per view", "Buy · to keep"), each service a stub with its logo and name that opens TMDB's page of all
    options and prices for that country; "Data from JustWatch" (required: TMDB's data comes from JustWatch).
  - **None yet, a digital release ahead**: "Not available yet. Digital release: 12 Dec, usually to rent or buy first." (TMDB's
    digital release type; it usually means renting or buying first, streaming later, so it isn't called streaming.)
  - **Nothing, and no date ahead** (always the case for a film not in cinemas yet), or not checked: nothing at all.
  A page with showings never shows it.
- **When where to watch is checked**: it comes with a film's details (below, "Film information"), for every country and every film
  matched on TMDB, on one schedule for all films (no watchlists involved): a film that has just left the cinemas and has nothing to
  watch yet is checked weekly, and the day after a digital release, since that's when people wait to see where it turns up.
  Results are kept per country in `watch_options` (public, like the programme), the digital release date in `options.digital`,
  also when there's nothing.
- **Display name**: not on the sign-in form. Right after signing in, an account with no name is asked once ("What should friends
  call you?", Google's name filled in, skippable). Without one, friends see the email. Changeable under Profile. Only friends see it.
- **Friend code**: everyone has a short code, e.g. `K7Q-M4P` (6 characters, no look-alikes such as
  0/O, 1/I/L). Entry is forgiving: lowercase, spaces or a missing dash all work.
- **Friends tab** (also the account menu's Friends item): lists every film on a friend's watchlist
  (watchlist films first, then most friends first), straight under the controls. With no friends yet,
  an "Add your first friend" card sits where the films would be: your code beside **Copy invite link**
  and a box to enter a friend's code with **Add friend** inside its right end (disabled until a code is
  typed). An **Add a friend** round button next to the switch (always there on this tab) opens a dialog (a bottom
  sheet on phones) with the same two controls plus "Your friends" with **Remove** (confirmed).
  **Filters** has a Friends group on this tab (pick one or more friends, counts per friend; none = all
  friends). Signed out: a Sign in prompt. Display name stays in the account menu.
- **Sharing** sends a link to `/invite/?friend=CODE`, plus the code written out ("Add me on Cinecrab:
  <link>, or code K7Q-M4P"), so it can be typed in without opening the link. `/invite/` is a small static page with
  its own preview for chat apps ("Add me as a friend on Cinecrab" with the site's image; it can't name the sender,
  there being no server), which sends people straight on to `/?friend=CODE`. Older `/?friend=CODE` links still work.
- **Opening the link**: signed in → the friend is added at once ("You and Anna are now friends").
  Signed out → the page offers both **Sign in** (then adds the friend) and the code with **Copy**
  and "Or open Cinecrab from your Home Screen and enter this code under Friends". This covers
  iPhone home-screen web apps: links always open in Safari, which keeps a separate login, but the
  friendship lives in the database, so the app sees it on its next load.
- Friendships are mutual and made by redeeming a code; no request/accept step. Removing deletes it
  for both, silently; reconnecting needs a code again. Adding yourself or an existing friend does
  nothing.
- **On posters**: small stacked initials of friends with the film on their watchlist (up to 3,
  then "+N"), separate from your own ♥.
- **Film sheet**: "On Anna's and Jon's watchlists".
- Film ids are global (see "Film and showing ids"), so a friend's watchlist film shows up in every region that lists it.

Data (Supabase):
- `profiles` gains `display_name` and `friend_code` (unique, generated at sign-up and backfilled).
- `friendships (a, b, created_at)`: one row per pair, `a < b`. Users can read and delete rows they're
  in; no direct inserts.
- `redeem_friend_code(code)` (security definer) creates the friendship and returns the friend's name.
- `friends_watchlists()` (security definer) returns each friend's id, display name and watchlist,
  never their email-only fields such as prefs or the unsubscribe token (the email is only returned
  as the name fallback).

## Film and showing ids

Design and reasoning: [docs/stable-ids.md](docs/stable-ids.md).
- **A film's id** is the first listing id it was ever seen with (e.g. `fw-EDI20261336`), frozen, and the same in every region. Every
  listing id it has had since is an alias. A new listing joins a known film through a known listing id, else its TMDB id, else its
  IMDb id. By title only in one case: a listing with no TMDB or IMDb id takes the known film with the same title (or English
  title) and year, when the running times agree and there is only one such film (small venues often list a film by its
  Norwegian title alone). Two known films that turn out to be one are merged: the newer points at the older, nothing is deleted.
- **In the JSON**, `id` is the film's id and `ids` every id it is known by (its id first, then its listing ids, then older aliases),
  so anything saved under an old id (watchlists, hidden films, links) still finds the film. Entries of one region that are the same
  film (same TMDB id, e.g. a film and its IMAX re-release) are one entry. Each showing has an `id`: `"<film id>|<start>|<cinema>"`
  when first seen, frozen.
- **In Supabase**, `films`, `film_aliases` and `showings` are written by each programme update (`scraper/filmids.py`, functions
  `sync_films` and `sync_showings`, secret key only; anyone may read them). A film in no region's data, or an upcoming showing missing
  from its region's update, gets `gone_at`; films are never deleted. Not within 3 hours of its start (sources drop showings once sales
  close), and not at a cinema with under half the showings the database saw for it in the last day (a failing source must not mark
  its programme gone; a cinema whose programme really shrank is held back a day at most). A gone showing replaced by one new showing of the same film at the same
  cinema on the same day gets `replaced_by`. If Supabase can't be read, the ids come from `state/film-registry.json` and nothing is
  written; the site never depends on it. While plans still use the old showing ids (until stage 2), the site matches plans, friends'
  plans and invites against any of the film's `ids`, and `scripts/write-film-pages.py` writes a film's preview page under each of
  its ids, so links and plans made before a film's id changed keep working.
- **Watchlists** (`profiles.watchlist`) hold stable film ids. A database trigger (`stamp_watchlist_adds`) turns any other id the app
  saves (an older listing id, a merged film) into its film's id, drops repeats, and keeps each film's add time (`watchlist_added`)
  across renames, so a renamed film never shows up as a friend's new pick again; an id no film is known by is kept as it is. When the
  update merges two films, `sync_films` re-saves the watchlists that had the old id. Hidden films (`prefs.hidden`) keep whatever ids
  they were saved under; they still match through `ids`.
- **Film cards** (`films.meta`, also in `state/film-registry.json`): each film keeps what the site needs to show it after it has left
  every cinema: English title, poster (TMDB's where there is one), director, running time, kind, genres, countries, description,
  Letterboxd slug, and `last`, the last day it played in each region. Each update adds what it learns about the films it lists (an
  empty value never wipes a known one; a merged film's card gets the other's values); a film no longer listed keeps its card. TMDB's
  part comes from the details step (below); a film without a TMDB match keeps only what its listings said, or its title and year.
- **Finished showings aren't kept**, unless someone had a plan for them: each update deletes the showings that started over two
  days ago and that no plan points at (`prune_showings`). Plans are never deleted this way, so a past plan still has its showing (film,
  cinema, time; the film's card for the rest). `state/film-registry.json` keeps only recent showings.
- **`resolve_films(ids)`** (public) gives, for each id asked for (a watchlist's, an old link's), the film it is now (through aliases
  and merges), its card and the regions where it has upcoming showings: one call for everything the app needs about films that
  aren't in the loaded region's data.
- **Watchlist films from before the registry** (it began 2026-11-14): a film that left the cinemas before then was never in
  `films`, so a watchlist id for it was unknown and the film missing from "Not showing". Each update looks at the signed-in
  watchlists' unknown ids: one whose listing had a TMDB/IMDb match (`state/listing-history.json`) becomes an alias of the film
  known under that match, or a new (gone) film under that id, from TMDB (title and year; its card is then filled like any other),
  and its details fetched first. Ids with no match stay unknown. A browser-only watchlist can't be seen, so isn't recovered.
- **Ratings by hand** (`extension/`): Letterboxd refuses the update job, so a browser extension reads the rating from film pages the
  repository's owner opens themself, every film page, wanted or not; it never opens or fetches one. It lists the films in `ratings-wanted.json` (on sale, or already out elsewhere such as a re-release, and never asked,
  a rating over a month old, or for a film out more than three months, over a year old and showing again; or no rating: weekly, but not before the premiere), under the ids cinecrab has for a film opened from the list, and saves each straight to the database (`lb_ratings`, through
  `save_lb_rating`, which needs the extension's key). Ratings are matched by TMDB / IMDb id, so one saved early applies when
  the film turns up. The site asks for its unrated films' ratings on load (the table can't be listed); the next update copies them to
  the films' cards, for the email.
- **Film information: three steps, each with one job** (each update):
  1. **Matching** (`external.enrich`, per listing): which film a listing is: its TMDB and IMDb ids, Rotten Tomatoes / Metacritic
     links and English title, by the careful rules above. `state/external.json` keeps only these matches.
  2. **Details** (`scraper/details.py`, per film, after film ids are worked out): **one TMDB request** per film,
     `/movie/{id}` with credits, release dates and watch providers: poster, description, running time, director, original language,
     English title (only where matching gave none), where to watch in every country and digital release dates. Kept on the film's
     card (`tmdbPoster`, `blurb`, `lang`, `tmdbAt`, …) and in `watch_options`. **When** (`details.next_fetch`), the same for every film:
     never fetched, now (recovered watchlist films, then listed ones, then the rest); listed, every 30 days; left the cinemas within
     about six months (its last showing anywhere, from the card) and nothing to watch yet, weekly, or the day after a digital release
     if sooner; left recently with somewhere to watch, every 30 days; left longer ago (or never shown since the registry began),
     every 90 days. At most 250 a run. Listed films then take their details from their cards: TMDB's poster where the
     cinema's is missing or a still (Cinemateket, Revier), or as the fallback (`poster2`) for listings from Westman's and Costa del
     Sol's sources (by the listing's own id); TMDB's description; for Costa del Sol, the original language if matching gave none.
     A film is "matched" when it has a TMDB id and its listing a match (a conflicting match gets none of TMDB's).
  3. **Letterboxd** (`scraper/letterboxd.py`, per film): the film's page and average rating, asked by its exact IMDb/TMDB id
     (Letterboxd resolves them), kept on the card (`lb`, `lbRating`, `lbAt`). **When**: never asked, now (listed films first); a
     listed film, again every 7 days; any other film, every 90 days (ratings of films no longer showing barely move). At most 120 a run; none more
     that run if Letterboxd refuses; a film Letterboxd doesn't have counts as asked. Listed films then take their page and rating
     from their cards.
  What the matching cache held before steps 2 and 3 existed (posters, descriptions, Letterboxd slugs and ratings, the old one-off
  lookups) moved to the cards once, automatically, so nothing was asked twice.
- `state/listing-history.json` (made once by `scripts/film-history.py` from the git history of `state/external.json`) links old
  listing ids to their films through TMDB/IMDb ids.

## The event log (the feed's source)

- **Catalog events**: `scraper/build.py` writes them each run into `state/*.json` (`events`) and
  `site/data/*.json`, newest first, kept 60 days: `sale` (went on sale), `announced` (got a date) and
  `showings` (a film that had fewer than 5 upcoming showings got more; with `n`, `cinemas` and `before`, how many it had). Each has a stable id
  (`type|film|time`), so a run only adds what's new and the log fills itself in from the existing
  stamps (`onSaleSince`, `announcedSince`, `shows`).
- **Friend events**: films friends added to their watchlists, from `profiles.watchlist_added` through
  the `friends_feed()` function (a name, an id, a film id and a UTC time; friends only). Needs the
  database update in `supabase/schema.sql`; without it the feed just shows no friend posts.
- **`leaving`** events (a watchlist film hits the emails' stricter "last chance" rule) are in the log too; the feed doesn't show them yet.
- The daily email reads this same log (plus friends' adds) and has no event rules of its own: what counts as news
  (including "more showings" only for films that had fewer than 5 upcoming showings) is decided once, in
  `build.log_events`, and the email only decides who gets which (their cinemas, language, watchlist, hidden films).
  With no log in the state it works the events out with that same function.

## Daily email

- Sent at about 09:00 local time per region, to subscribers who chose that region (default Oslo),
  only when their personalised list is non-empty.
- **New on sale**: films that became new since the previous email, filtered by the subscriber's
  settings (my cinemas, hide dubs, English subtitles only). Watchlist films appear first, and can
  be set to always be included regardless of filters.
- **Newly announced** (can be turned off): films newly announced since the previous email, with
  their premiere date. Filters apply only where showings are known.
- **On your watchlist** (top): watchlist films newly on sale; a watchlist film with fewer than 5
  showings that got another one (`state` `shows`, kept by build.py for films with few showings;
  this alone sends an email); and "Last chance", by a stricter rule than the site's (at most 2
  showings left, the last within 5 days, and the cinema listing a week beyond it), mentioned once.
  Newly announced watchlist films aren't repeated here; they have a filled heart in Newly announced.
- **Friends' new picks** (bottom): films friends added to their watchlists since the previous email
  (`profiles.watchlist_added`, stamped by a database trigger). Never sends an email on its own.
- Every email has a one-click unsubscribe link.

## Infrastructure (all free tiers)

- **GitHub Actions** runs `scraper/build.py` several times a day (refreshes the site data; scheduled at 17 minutes past, as GitHub
  delays and drops runs at :00) and `scraper/digest.py` once a day after 09:00 local. State (`state/seen.json`) is committed back to
  the repo. The regions are listed once, in `REGIONS` (`scraper/build.py`); the workflows read it through `scripts/regions.py`.
- **When something fails**: a region whose sources crash, or whose fresh data has under half the films of its last data file, keeps
  its last data and state (set `KINO_ACCEPT_DROP=1` to publish a real drop); the other regions, the deploy, the email and the state
  save go ahead, and the run is marked failed at the end so it shows. The deploy gets a second try 30 s after a failure; the email only goes out once the site is deployed, so it never announces showings the site doesn't show yet. If both tries fail, the email waits for the next run that deploys (the state is still saved, and the email covers everything since the last one sent). An email
  that can't be sent is skipped (and the run marked failed); the others go out, and nobody gets the same email twice.
- **GitHub Pages** hosts `site/` plus the generated `data/films.json`.
- **Supabase** (free) stores accounts (email one-time-code auth, plus optional "Continue with Google" via Supabase OAuth with PKCE, hidden in the Home Screen app) and a `profiles` row per user:
  settings, watchlist, subscription, unsubscribe token. Row-level security limits each user to
  their own row; the daily job reads subscribers with the secret key.
- **Gmail** (dedicated account, app password) sends the emails over SMTP.

## Showings and "I'm going"

On phones the film sheet is a card: it slides up, and is closed by dragging it down (from its top, or from anywhere once scrolled to
the top), by its backdrop or by its Close button; a handle stands in for the ×. Going to a showing and back slides sideways.

Clicking a showing no longer jumps to the ticket site. It opens that showing's own page inside the film sheet.
This is the agreed design, and it is built: the pages, the Going card (I'm going, Seats, Invite), plans saved to the
account (`plans`, see `supabase/schema.sql`: run it once in Supabase), friends' plans on showing pages and in the Feed's Coming up,
invite links, and guests. Signed out with no accounts available, plans stay on the device.

**The page.** The film's header is drawn by one shared function (poster, title, details, Letterboxd pill, Watchlist, "…" menu,
blurb), so the film sheet and a showing's page are identical above the divider. Below it, the showings zone changes: a
"‹ All showings" pill sits where the cinema and format menus were (only when the film has other showings), then the showing's
card: big date, time · cinema on one line, then hall, tags (red) and the cinema's note in small type, **Tickets** button
top right, and the Going list in the same card. Sold out or not on sale: the Tickets button shows the status instead. Every
showing has its own link: `#film/<film id>/<time>|<cinema>`. A film with only one showing opens straight on that showing's page.

**One look for both.** The film's list and the showing page share a ticket look: in the list, each day is headed by its name
only (Today, Tomorrow, Thu 27 Nov; no numeric date), and each showing is a rounded card, lightly tinted grey (between the page grey and white), with a thin outline and a dotted red
("perforated") left edge, big time, bold cinema, then hall, tags, note, status and friends going. The showing page's card has
the same tint and dotted edge. When you're going, the edge (and the list card's outline) turns green.

**Going.** Personal, per showing, retractable at any time. One tap on **I'm going**; guests (not signed in) give a name first.
Seats are optional: a **Row** box and a **Seats** box, shown as a quiet line under the person's name ("Row 4 · Seats 7–8"), yours and everyone else's (kept in the `seats` column as `4|7–9`; older free text shows as just the seats), entered in the plan box (below), shown with your name to whoever can see you're going, never
on the card itself.

**Who sees it.** Anyone who opens the showing (through an invite link, or friends who go too, since they join your party) sees
that you're going; the plan box says so in a quiet line under your name at its top ("Anyone who opens this showing can see you're going."). The
one choice is **Show in friends' feeds** (`tell_friends`, signed in only): a Yes | No pair, Yes green with a people icon, No grey
with a lock, with one line under it that changes with it ("Shows in their Feed." / "Hidden from their Feed.").
Yes also covers the film's showings and the daily email.

**Your place in the list** is always the first tile under the "Going · N" heading (with **Invite someone ↗** at the heading's
right once you're going, so it stays in view). Before you've joined it is a dashed tile: "Want to join?" / "Nobody is going yet."
and **I'm going** (guests also get a name box, which they fill first). Nothing else is said there.

**The plan box.** Tapping I'm going (or, once going, your tile) opens one box in its place, inside the showing's card (no second
dialog): your circle and name with the line on who can see it, a little space, then each setting as its label (with a quiet line under it) at the
left and its control at the right (Show in friends' feeds; Seats, "Optional", with Row and Seat(s) boxes, each named in small caps above it and with an
example as placeholder, "4" / "7-9"), then a footer under a
hairline with **Cancel** / **Save**, and once going also a red text **Not going** at the left. Nothing saves until Save (a guest's anonymous account is made
on their first Save); Enter in a seat box is Save. Show in friends' feeds starts where you left it last time (kept on the device).
Once going, your row looks like everyone else's (no box of its own), marked by a ring round your circle and a "You" tag: your name, seats under it, an outlined **✎ Edit** pill at the right, and under that "Visible here
and in friends' feeds" (people icon) or "Visible on this showing only" (lock); guests just "Visible on this showing"; tapping the row anywhere opens the box. `save_plan` takes `p_tell`
(null leaves it as it is, so an older page changing seats never shows friends a plan that wasn't).

**Invite** is an action: it copies your private link (`?inv=<token>`), and joining through it puts
someone in your party. There is no site-wide "everyone" level; admin pinned showings are a separate feature.

**Taking yourself off** (**Not going** in the plan box) deletes your plan, and your invite link goes with it. So when that would cut you off
from the people going with you, the page asks first ("Not going after all?", the browser's own confirm, as for removing a friend):
- **Others in your group who aren't your friends, and you didn't join through anyone's link** (e.g. guests you invited): "Anna and Jon
  are going with you through your invite link. If you take yourself off, your link stops working: you won't be able to see them here
  any more, and nobody else can join through it." They stay going; you'd only find them again through one of *their* invite links.
- **You joined through someone's link**: "You joined through an invite link. You'll be taken off the list of who's going, and you'll
  only see the others again through that link."
- Going alone, or only with friends (whose plans you see anyway): no question.

**Guests.** A guest is a Supabase anonymous user: a real user id with no email. Creating an account links an email to that same
user, so nothing is copied or claimed. Needs anonymous sign-in switched on in Supabase, the `handle_new_user` trigger to cope
with a null email, and bot protection. Retracting going is always possible. No plus-ones (enter several seats), no guest caps,
no remembered default.

**A plan points at its showing** (`plans.showing_id` is a foreign key to `showings`, see "Film and showing ids"). The film, cinema,
time, region and ticket link come from the showing, never from the app, and showings are never deleted, so a plan and a shared page
still work after the schedule drops the showing. `save_plan(showing, seats, joined_via)` is the only way to write a plan; it refuses a
new plan for a showing the cinema no longer lists. A dropped showing's page says "The cinema no longer lists this showing"; one the
cinema moved to another time that day (`replaced_by`) says so, with **Move my plan** (`move_plan()`), which keeps your invite link and
party. Coming up marks such plans "Time changed" or "No longer listed". A plan row holds only the person, the showing, seats, the invite
token, who it joined through and the party; the daily email reads friends' plans with their showings through `plans_going_since()`.
- **Your seats** on a showing's page are on one line ("Row 4, Seats 7–9" and a pencil), like everyone else's, when your line has room
  for that and your whole name; otherwise in the two-line tag.

**Feed.** "Coming up" (your plans and your friends', soonest first) sits at the top of the Films tab, above the filters, with a status per row: "✓ You're going" or "Anna, Dan going". Signed in, your own "You're going" says whether it's in your friends' feeds: green with a people icon if it is, still green but with the lock in the plain text colour (black, or white in dark mode) if not (guests get the green check). Friends going also appear in the Feed as posts ("Anna is going to …"), and the Feed badge counts them. The film sheet's showing buttons carry a green check (you) and friends' initials.

**How the pieces work**
- Each plan has a private `invite_token`. **Invite** copies the showing link with `?inv=<token>`. Opening it (no account needed) calls
  `plan_by_invite(token)`: the inviter's name and seats, then anyone who joined through it, and a "Anna is going. Join in?" banner.
- A guest gives a name, then tapping **I'm going** signs them in anonymously (`signInAnonymously`) and saves a plan whose `joined_via`
  is that token. If the schedule no longer has the showing, the page is rebuilt from the copy the plan kept.
- **What's new:** `site/updates.json` is a list of `{at, title, bullets, images?}` (`images`: screenshots, `{src, dark, w, h, alt}`, files under `site/updates/`; the email shows the text only); each entry is a Feed post ("What's new in Cinecrab", dated by `at` like any post, no version numbers, nothing to dismiss) for 30 days, but only for people whose first visit on that device was before `at` (`kino:firstSeen`; a device that already has a watchlist or has seen the feed counts as old). The daily email shows entries since its last send in a "What's new in Cinecrab" section, never triggering an email by itself. To announce something, add an entry to the file.
- **Daily email:** a "Friends are going" section lists showings friends said they're going to since the last email (it never triggers an email by itself). It reads them with the secret key through `plans_going_since()`.
- **Invite link and merging:** `plan_by_invite(token)` returns the whole merged party, so one link also reveals the names and seats of friends of the host and their guests. Friend codes make a friendship instantly with no attempt limit; rate-limiting `redeem_friend_code` is a known follow-up.
- **Merging:** when you go to a showing, your party is merged with the parties of your friends who are going to it (and with the invite you joined through), so everyone connected sees everyone, and friends of friends can reach each other's guests. Done inside `save_plan`.
- Friends' plans come from `friends_plans(since)` (only plans with Tell friends on): chips on the showing page, and the Feed's
  **Coming up** (yours and friends', soonest first, up to 8).
- Signing in properly after being a guest: plans made on this device carry over (they are kept locally and added to the account),
  but the guest's old server rows are left behind, so someone you invited may see both names. Linking the email to the anonymous
  user instead would avoid that.

**Not built yet**
- Per-showing link previews ("Mia is going to X, Sat 19:00 at Saga"): a small edge function serving preview tags and then
  redirecting. Until then a showing link previews as the site.
- Notifications, plans for past showings, and the "Everyone" admin level.

**Next:** per-showing link previews.

## Later / out of scope for v1

- **Feed tab badge for friends' new plans**: a small badge on the Feed tab when a friend newly says they're going to something (a
  showing you haven't answered), cleared when you open the Feed. It needs a "seen up to" time for plans, like `feedSeen` for posts
  (`friends_plans` already returns `created_at`). Idea noted during the showing-page work; not built.

- **Filmweb: possibly replace it with the cinemas' own sources.** Filmweb's terms ([brukervilkår](https://www.filmweb.no/filmnytt/brukervilkar),
  March 2024) allow personal, non-commercial use, but reproducing its content needs its written consent, and its national
  programme is the kind of database the Norwegian database right (åndsverkloven § 24) protects. Filmweb is an aggregator: all
  of its Oslo ticket links go to the cinemas' own ticketing (checked November 2026: nfkino.no for Colosseum, Gimle,
  Klingenberg, Ringen, Saga and Symra; odeonkino.no for ODEON Oslo; checkout.ebillett.no for Kunstnernes Hus and Vega),
  so it gets nothing from our links but its film-page link. Its pages don't say where its programme comes from; most
  likely those same ticketing systems. Options: ask Filmweb (kundeservice@filmweb.no), or fetch Nordisk Film Kino, ODEON
  and Ebillett directly (three scrapers, each with its own terms to check). Low risk as it is; left alone for now.
- More Oslo-area venues (Deichman, Cinema Neuf, Weird and Wonderful Cinema, FilmrullKlubb).
- Derrick Theatre (Virden): Facebook only; best route is getting it listed on CinemaClock.
- Push notifications.
- Friends: rate
  limiting wrong code attempts; "Get a new code".
