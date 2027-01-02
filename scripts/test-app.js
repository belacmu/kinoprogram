// Browser test of the app's "Not showing" section (Watchlist tab) and the film page of a film this location doesn't list.
//   node scripts/test-app.js [screenshot dir]
// Serves a copy of site/ with the programme data (site/data/ if it's there, else today's from the live site) and a fake Supabase:
// resolve_films answers from FILMS below, watch_options from WATCH. Needs Playwright with Chromium (CI installs it; scripts/test.sh skips this without it).
const { chromium } = require("playwright");
const fs = require("fs");
const http = require("http");
const os = require("os");
const path = require("path");

const ROOT = path.resolve(__dirname, "..");
const LIVE = (process.env.SITE_URL || "https://cinecrab.com/").replace(/\/?$/, "/");
const shots = process.argv[2] || "";
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".svg": "image/svg+xml", ".png": "image/png", ".webmanifest": "application/manifest+json" };

async function site() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cinecrab-app-"));
  fs.cpSync(path.join(ROOT, "site"), dir, { recursive: true, filter: (p) => !/[\\/]site[\\/](data|f)([\\/]|$)/.test(p) });
  fs.writeFileSync(path.join(dir, "config.js"), 'window.KINO_CONFIG = { supabaseUrl: "https://fake.supabase.co", supabaseKey: "sb_publishable_test" };\n');
  fs.mkdirSync(path.join(dir, "data"));
  for (const f of ["films.json", "winnipeg.json"]) {
    const local = path.join(ROOT, "site", "data", f);
    if (fs.existsSync(local)) fs.copyFileSync(local, path.join(dir, "data", f));
    else {
      const r = await fetch(LIVE + "data/" + f);
      if (!r.ok) throw new Error(`Couldn't download ${f} from ${LIVE}: ${r.status}`);
      fs.writeFileSync(path.join(dir, "data", f), Buffer.from(await r.arrayBuffer()));
    }
  }
  const server = http.createServer((req, res) => {
    const p = path.join(dir, decodeURIComponent(new URL(req.url, "http://x").pathname).replace(/\/$/, "/index.html"));
    if (!p.startsWith(dir) || !fs.existsSync(p) || fs.statSync(p).isDirectory()) { res.writeHead(404); res.end(); return; }
    res.writeHead(200, { "Content-Type": TYPES[path.extname(p)] || "application/octet-stream" });
    fs.createReadStream(p).pipe(res);
  });
  await new Promise((ok) => server.listen(0, "127.0.0.1", ok));
  return { dir, server, base: `http://127.0.0.1:${server.address().port}/` };
}

(async () => {
  const { dir, server, base } = await site();
  const oslo = JSON.parse(fs.readFileSync(path.join(dir, "data", "films.json")));
  const wpg = JSON.parse(fs.readFileSync(path.join(dir, "data", "winnipeg.json")));
  const osloIds = new Set(oslo.films.flatMap((f) => f.ids));
  const here = oslo.films.find((f) => f.shows.length);                                  // a film Oslo lists
  const there = wpg.films.find((f) => f.shows.length && !f.ids.some((i) => osloIds.has(i)));  // one only Winnipeg lists
  if (!here || !there) throw new Error("The test data has no Oslo film, or no Winnipeg-only film");
  const Y = +new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Oslo", year: "numeric" }).format(new Date());  // dates in this year (Oslo's, as the app counts) show without the year
  const FILMS = {
    "cm-gone": { id: "cm-gone", title: "The Last Picture Show", year: "1971", tmdb: 25188, imdb: "tt0067328",
      meta: { en: "The Last Picture Show", director: "Peter Bogdanovich", runtime: 118, lb: "the-last-picture-show", lbRating: 3.94,
        blurb: "A group of 1950s high schoolers come of age in a bleak, isolated, atrophied West Texas town.", last: { oslo: `${Y}-01-02` } },
      gone_at: `${Y}-01-03T00:00:00Z`, regions: [] },
    [there.id]: { id: there.id, title: there.title, year: there.year || "", meta: { last: { winnipeg: `${Y}-01-20` } }, gone_at: null, regions: ["winnipeg"] },
    "fw-nomatch": { id: "fw-nomatch", title: "Ukjent kortfilmprogram", year: "", meta: { last: { winnipeg: `${Y}-01-12` } }, gone_at: `${Y}-01-13T00:00:00Z`, regions: [] },
  };
  const ALIASES = { "fw-old-listing": there.id };  // an old listing id of a film only Winnipeg lists (playing there: never said here)
  const calls = [], watchAsked = [], marks = [];
  // Where to watch, as the update stores it: Klara-like film checked with services in Norway (and Canada, never shown on an Oslo
  // page), the short checked with nothing; the Winnipeg film never checked (no row).
  const WATCH = [
    { film_id: "cm-gone", country: "NO", link: "https://www.themoviedb.org/movie/25188/watch?locale=NO", checked_at: `${Y}-01-05T10:00:00+00:00`,
      options: { stream: [{ name: "Netflix", logo: "/nf.jpg" }, { name: "Max", logo: "" }], rent: [{ name: "Apple TV", logo: "/apple.jpg" }] } },
    { film_id: "cm-gone", country: "CA", link: "https://www.themoviedb.org/movie/25188/watch?locale=CA", checked_at: `${Y}-01-05T10:00:00+00:00`,
      options: { stream: [{ name: "Crave", logo: "" }] } },
    { film_id: "fw-nomatch", country: "NO", link: "", checked_at: `${Y}-01-05T10:00:00+00:00`, options: {} },
  ];

  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1100, height: 900 } });
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.route(/^https?:\/\/(?!127\.0\.0\.1|cdn\.jsdelivr\.net)/, async (route) => {
    const url = route.request().url();
    if (!url.startsWith("https://fake.supabase.co/")) return route.abort();  // posters and the like: not needed
    if (url.includes("/rpc/mark_watchlisted")) {
      marks.push(JSON.parse(route.request().postData()).ids);
      return route.fulfill({ status: 204, body: "" });
    }
    if (url.includes("/rpc/resolve_films")) {
      const ids = JSON.parse(route.request().postData()).ids;
      calls.push(ids);
      const rows = ids.map((a) => { const f = FILMS[ALIASES[a] || a]; return f && { asked: a, ...f }; }).filter(Boolean);
      return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(rows) });
    }
    if (url.includes("/rest/v1/watch_options")) {
      const q = new URL(url).searchParams, film = (q.get("film_id") || "").replace(/^eq\./, ""), country = (q.get("country") || "").replace(/^eq\./, "");
      watchAsked.push(`${film}|${country}`);
      const rows = WATCH.filter((w) => w.film_id === film && w.country === country).map(({ options, link, checked_at }) => ({ options, link, checked_at }));
      const one = /vnd\.pgrst\.object/.test(route.request().headers()["accept"] || "");
      if (one && !rows.length) return route.fulfill({ status: 406, contentType: "application/json", body: JSON.stringify({ code: "PGRST116", message: "0 rows" }) });
      return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(one ? rows[0] : rows) });
    }
    return route.fulfill({ status: 200, contentType: "application/json", body: "[]" });
  });
  const watch = [here.id, "cm-gone", "fw-old-listing", "fw-nomatch", "nobody-knows-this"];
  await page.addInitScript((w) => {
    if (sessionStorage.getItem("seeded")) return;
    sessionStorage.setItem("seeded", "1");
    localStorage.setItem("kino:region", JSON.stringify("oslo"));
    localStorage.setItem("kino:watchlist", JSON.stringify(w));
  }, watch);
  let failed = 0;
  const check = (ok, what) => { console.log(`${ok ? "ok  " : "FAIL"} ${what}`); if (!ok) failed++; };
  const shot = (name) => shots && page.screenshot({ path: path.join(shots, name) });

  try {
    await page.goto(base);
    await page.waitForSelector("#grid .card");
    await page.click('[data-list="watch"]');
    await page.waitForFunction(() => document.querySelector("#grid .sec .lbl")?.textContent.startsWith("Not showing"), null, { timeout: 10000 });
    const first = await page.$eval("#grid .sec", (s) => ({ label: s.querySelector(".lbl").textContent, n: s.querySelector(".n").textContent,
      shut: s.classList.contains("shut") }));
    check(first.label === "Not showing in Oslo", `the first section is "Not showing in Oslo" (got "${first.label}")`);
    check(first.n === "3", `it holds the 3 films found; an id no film is known by is left out (got ${first.n})`);
    check(first.shut, "it is shut by default");
    check(calls.length === 1 && calls[0].length === 4 && !calls[0].includes(here.id), `one lookup, only for the ids Oslo doesn't list: ${JSON.stringify(calls[0])}`);
    await shot("1-shut.png");

    const dated = await page.evaluate(() => {
      const has = () => [...document.querySelectorAll("#grid .sec .lbl")].some((l) => l.textContent.startsWith("Not showing"));
      setDay(state.data.films.flatMap((f) => f.shows.map((s) => s.t.slice(0, 10))).sort().find((d) => d > localNow().slice(0, 10)));
      const picked = has();
      setDay("");
      return { picked, after: has() };
    });
    check(!dated.picked && dated.after, `with a date picked it's left out, and comes back without (${JSON.stringify(dated)})`);
    await page.click("#grid .sec:first-of-type h2 button");
    await page.waitForSelector("#grid .sec:first-of-type .card");
    const cards = await page.$$eval("#grid .sec:first-of-type .card", (cs) => cs.map((c) => ({ id: c.dataset.id, meta: c.querySelector(".m").textContent,
      hide: !!c.querySelector("[data-hide]"), on: c.querySelector(".star").getAttribute("aria-pressed") })));
    const meta = (id) => cards.find((c) => c.id === id)?.meta;
    check(cards[0]?.id === "cm-gone" && meta("cm-gone") === "Last shown 2 Jan", `the film last shown here comes first, saying when (${JSON.stringify(cards[0])})`);
    check(meta(there.id) === "No showings here" && meta("fw-nomatch") === "No showings here", `films never shown here say only that (got "${meta(there.id)}", "${meta("fw-nomatch")}")`);
    const sectionText = await page.$eval("#grid .sec:first-of-type", (e) => e.textContent);
    check(!/Winnipeg|Westman|Costa del Sol/.test(sectionText), "nothing in the section mentions another location");
    check(cards.every((c) => !c.hide && c.on === "true"), "hearts on, no hide button");
    await shot("2-open.png");

    await page.click('#grid .card[data-id="cm-gone"] a');
    await page.waitForSelector("#film[open] #filmTitle");
    const sheet = await page.$eval("#film", (d) => ({ title: d.querySelector("#filmTitle").textContent, meta: d.querySelector(".meta").textContent,
      note: d.querySelector(".ghostnote p")?.textContent || "", menu: !!d.querySelector("[data-sheetmenu]"), blurb: d.querySelector("#blurbText")?.textContent || "" }));
    check(sheet.title === "The Last Picture Show" && sheet.meta.includes("1971 · 118 min · Directed by Peter Bogdanovich"), `the header comes from the film's card (${sheet.meta})`);
    check(sheet.note.startsWith("No showings in Oslo right now. Last shown here 2 Jan."), `says there are no showings and when it last played ("${sheet.note}")`);
    check(!sheet.menu && sheet.blurb.includes("bleak"), "its description; no share or hide menu");
    const pill = await page.$eval("#film .lbpill", (a) => ({ text: a.textContent.trim(), href: a.href }));
    check(pill.text === "3.9" && pill.href === "https://letterboxd.com/film/the-last-picture-show/", `Letterboxd: its rating, linking to the film (${JSON.stringify(pill)})`);
    await page.waitForSelector("#film .watchopts", { timeout: 5000 }).catch(() => {});
    const wo = await page.$eval("#film", (d) => {
      const box = d.querySelector(".watchopts");
      return box && { title: box.querySelector("h3").textContent, groups: [...box.querySelectorAll(".worow")].map((g) => g.querySelector("h4").firstChild.textContent + ": "
        + [...g.querySelectorAll(".wostub .t")].map((n) => n.textContent).join(", ")), link: box.querySelector(".wofoot a")?.href || "", text: box.textContent };
    });
    check(wo?.title === "Watch at home", `where to watch, with no country named (${wo?.title})`);
    check(JSON.stringify(wo?.groups) === JSON.stringify(["Stream: Netflix, Max", "Rent: Apple TV"]), `grouped as the update stored them (${JSON.stringify(wo?.groups)})`);
    check(wo?.link.startsWith("https://www.themoviedb.org/") && /Data from JustWatch/.test(wo?.text || ""), "links to all options, credits JustWatch");
    check(!/Crave|Canada/.test(wo?.text || ""), "nothing from another country");
    check(watchAsked.includes("cm-gone|NO") && !watchAsked.some((a) => !a.endsWith("|NO")), `asked only for Norway (${JSON.stringify(watchAsked)})`);
    await shot("3-sheet.png");

    await page.click("#film .btn.wl");
    await page.waitForTimeout(900);
    check(!(await page.evaluate(() => JSON.parse(localStorage.getItem("kino:watchlist")))).includes("cm-gone"), "its heart takes it off the watchlist");
    await page.keyboard.press("Escape");
    await page.waitForTimeout(900);
    check((await page.$eval("#grid .sec:first-of-type .n", (e) => e.textContent)) === "2", "and out of the section");

    await page.goto(base + "#film/fw-nomatch");
    await page.waitForSelector("#film[open] #filmTitle");
    check((await page.$eval("#filmTitle", (e) => e.textContent)) === "Ukjent kortfilmprogram", "a link to a film no location lists opens its page");
    const pill2 = await page.$eval("#film .lbpill", (a) => ({ text: a.textContent.trim(), href: a.href }));
    check(pill2.text.startsWith("Search") && pill2.href.includes("/search/films/"), `Letterboxd: nothing known, a search (${JSON.stringify(pill2)})`);
    await page.waitForTimeout(800);  // its where-to-watch row (checked, nothing found) has arrived by now
    check(watchAsked.includes("fw-nomatch|NO") && !(await page.$("#film .watchopts")), "checked, nothing found and no date: says nothing");

    await page.goto(base + "#film/fw-old-listing");
    await page.waitForSelector("#film[open] .ghostnote");
    const other = await page.$eval("#film", (d) => ({ title: d.querySelector("#filmTitle").textContent, text: d.textContent }));
    check(other.title === there.title, `an old id finds its film (${other.title})`);
    check(!/Winnipeg|Westman|Costa del Sol/.test(other.text) && !/See its showings/.test(other.text), "its page doesn't mention the location where it is playing");
    await page.waitForTimeout(800);
    check(!(await page.$("#film .watchopts")), "a film never checked shows no where-to-watch block");
    await shot("4-other.png");

    if (shots) {  // for looking at: a phone, in dark mode
      await page.setViewportSize({ width: 390, height: 844 });
      await page.emulateMedia({ colorScheme: "dark" });
      await page.goto(base + "?r=oslo#film/cm-gone");
      await page.evaluate(() => localStorage.setItem("kino:region", JSON.stringify("oslo")));
      await page.reload();
      await page.waitForSelector("#film .watchopts", { timeout: 8000 }).catch(() => {});
      await page.$eval("#film .watchopts", (e) => e.scrollIntoView({ block: "center" })).catch(() => {});
      await shot("5-phone-dark.png");
    }
    // Films listed here with no showings. Before its cinema premiere: the date (and a film Filmweb has showings for only in other
    // cities never names them). After it: no date at all. Where to watch either way, or its digital release if nothing yet.
    const sheetOf = async (setup, watchRow) => {
      await page.goto(base);
      await page.waitForSelector("#grid .card");
      const id = await page.evaluate(setup);
      if (watchRow) WATCH.push({ film_id: id, country: "NO", link: "https://www.themoviedb.org/movie/1/watch?locale=NO", checked_at: `${Y}-01-05T10:00:00+00:00`, ...watchRow });
      await page.evaluate((i) => { location.hash = "#film/" + encodeURIComponent(i); }, id);
      await page.waitForSelector("#film[open] .hiddenNote");
      if (watchRow) await page.waitForSelector("#film .watchopts", { timeout: 5000 }).catch(() => {});
      const r = await page.$eval("#film", (d) => ({ text: d.textContent, note: d.querySelector(".days .hiddenNote").textContent,
        line: getComputedStyle(d.querySelector(".days .hiddenNote")).borderTopWidth }));
      await page.keyboard.press("Escape");
      return r;
    };
    const coming = await sheetOf(() => {
      const f = state.data.films[0];
      f.shows = []; f.scope = ""; f.premiere = "2099-01-29"; f.premiereConfirmed = true; f.elsewhere = ["Bergen", "Trondheim"];
      return f.id;
    }, { options: { rent: [{ name: "Viaplay", logo: "" }] } });
    check(/^Cinema premiere Thu 29 Jan 2099\. No showings announced in Oslo yet\./.test(coming.note), `before its cinema premiere: the date ("${coming.note}")`);
    check(!/Bergen|Trondheim/.test(coming.text), "a film showing only in other cities doesn't name them");
    check(/Watch at home/.test(coming.text) && /Viaplay/.test(coming.text), "a listed film with no showings yet also says where to watch it");
    check(coming.line === "0px", `no second line under the header (${coming.line})`);
    const past = await sheetOf(() => {
      const f = state.data.films[1];
      f.shows = []; f.scope = ""; f.premiere = "2020-03-01"; f.premiereConfirmed = true;
      return f.id;
    }, { options: { digital: "2099-12-12" } });
    check(/^No showings in Oslo right now\./.test(past.note) && !/premiere|2020/i.test(past.text), `after its cinema premiere: no date ("${past.note}")`);
    check(/Not available yet\. Digital release: 12 Dec 2099, usually to rent or buy first\./.test(past.text) && !/Norway/.test(past.text),
      "nothing to watch yet: its digital release date, no country named");

    // Hearts don't send anything but the watchlist itself: no "marks" any more.
    await page.goto(base);
    await page.waitForSelector("#grid .card");
    const fresh = await page.$eval("#grid .card .star[aria-pressed='false']", (b) => b.dataset.star);
    await page.click(`#grid .card .star[data-star="${fresh}"]`);
    await page.waitForTimeout(500);
    check(!marks.length && (await page.evaluate(() => JSON.parse(localStorage.getItem("kino:watchlist")))).includes(fresh),
      `a heart adds to the watchlist and sends no marks (${JSON.stringify(marks)})`);

    // Taking yourself off a showing: a warning when it would cut you off from the people going with you.
    const warn = await page.evaluate(() => {
      const f = state.data.films.find((x) => x.shows.length), s = f.shows[0];
      const row = (name, extra) => ({ film_id: f.id, starts: s.t, cinema: s.cinema, name, is_me: false, is_friend: false, ...extra });
      const keep = state.invite;
      const out = {};
      state.invite = { token: "mine", rows: [row("Me", { is_me: true }), row("Anna Guest"), row("Jon")] };
      out.host = leaveWarning(f, s, { going: true, inv: "mine" });
      state.invite = { token: "mine", rows: [row("Me", { is_me: true }), row("Pal", { is_friend: true })] };
      out.friendsOnly = leaveWarning(f, s, { going: true, inv: "mine" });
      state.invite = { token: "mine", rows: [row("Me", { is_me: true })] };
      out.alone = leaveWarning(f, s, { going: true, inv: "mine" });
      out.joined = leaveWarning(f, s, { going: true, inv: "mine", via: "theirs" });
      out.notGoing = leaveWarning(f, s, { going: false });
      state.invite = keep;
      return out;
    });
    check(warn.host.startsWith("Anna Guest and Jon are going with you through your invite link. If you take yourself off, your link stops working"),
      `leaving with guests who came through your link: warned (${warn.host})`);
    check(warn.joined.startsWith("You joined through an invite link."), `leaving after joining through a link: told how to see them again (${warn.joined})`);
    check(!warn.friendsOnly && !warn.alone && !warn.notGoing, "going alone or only with friends: no warning");
    // The real button (Not going, in the plan box your tile opens): it asks first; Cancel keeps you going, OK takes you off.
    const showHash = await page.evaluate(() => {
      const f = state.data.films.find((x) => x.shows.length), s = f.shows[0], id = planId(f, s);
      plans[id] = { going: true, inv: "mine", film: f.id, t: s.t, cinema: s.cinema, region: state.region };
      state.invite = { token: "mine", at: Date.now(), rows: [
        { film_id: f.id, starts: s.t, cinema: s.cinema, name: "Me", is_me: true, is_friend: false },
        { film_id: f.id, starts: s.t, cinema: s.cinema, name: "Anna Guest", is_me: false, is_friend: false }] };
      window.__planId = id;
      return showHref(f, s);
    });
    await page.evaluate((h) => { location.hash = h; }, showHash);
    await page.waitForSelector("#film[open] [data-goedit]");
    await page.click("#film [data-goedit]");
    await page.waitForSelector("#film[open] .gochoose [data-going]");
    const asked = [];
    const answer = (accept) => page.once("dialog", (d) => { asked.push(d.message()); accept ? d.accept() : d.dismiss(); });
    answer(false);
    await page.click("#film [data-going]");
    await page.waitForTimeout(300);
    const kept = await page.evaluate(() => !!plans[__planId]?.going);
    answer(true);
    await page.click("#film [data-going]");
    await page.waitForTimeout(300);
    const gone = await page.evaluate(() => !plans[__planId]?.going);
    check(asked.length === 2 && asked[0].startsWith("Not going after all?") && asked[0].includes("Anna Guest"), `the button asks first (${JSON.stringify(asked[0])})`);
    check(kept && gone, `Cancel keeps you going, OK takes you off (kept: ${kept}, then off: ${gone})`);

    // I'm going opens the plan box (nothing saved yet); its choices survive a redraw; Save keeps "not in friends' feeds" and the seats;
    // Cancel saves nothing.
    await page.evaluate(() => { state.invite = null; state.user = { id: "u-test" }; state.profile = { display_name: "Tester" }; refreshSheet(); });
    await page.waitForSelector("#film[open] .jointile [data-going]");
    await page.click("#film [data-going]");
    await page.waitForSelector("#film .gochoose [data-pre=row]");
    const unsaved = await page.evaluate(() => !plans[__planId]);
    await page.click("#film .gochoose .segc .no");
    await page.fill("#film [data-pre=row]", "4");
    await page.fill("#film [data-pre=seats]", "7-8");
    const kept2 = await page.evaluate(() => { document.activeElement.blur(); refreshSheet(); return [$("film").querySelector("[data-pre=row]").value, $("film").querySelector("[data-pre=seats]").value, toldNow()]; });
    await page.click("#film [data-goconfirm]");
    await page.waitForTimeout(200);
    const saved = await page.evaluate(() => { const p = plans[__planId]; return [!!p?.going, p?.tell, p?.seats, $("film").querySelector(".mytile .vis")?.textContent]; });
    check(unsaved, "I'm going opens the plan box without saving anything yet");
    check(JSON.stringify(kept2) === JSON.stringify(["4", "7-8", false]), `the box's choices survive a redraw (${JSON.stringify(kept2)})`);
    check(saved[0] && saved[1] === false && saved[2] === "4|7-8" && saved[3] === "Visible on this showing only",
      `Save keeps the choice and the seats, and the tile says so (${JSON.stringify(saved)})`);
    await page.click("#film [data-goedit]");
    await page.click("#film .gochoose .segc .yes");
    await page.click("#film [data-gocancel]");
    await page.waitForTimeout(200);
    const cancelled = await page.evaluate(() => [plans[__planId]?.tell, !$("film").querySelector(".gochoose")]);
    check(cancelled[0] === false && cancelled[1], `Cancel closes the box and changes nothing (${JSON.stringify(cancelled)})`);
    await page.evaluate(() => { delete plans[__planId]; state.user = null; state.profile = null; });
    await page.keyboard.press("Escape");

    // The film's list and the showing page share one ticket look; a film with a single showing opens straight on its page.
    const many = await page.evaluate(() => {
      const now = localNow(), f = state.data.films.find((x) => x.shows.filter((s) => s.t >= now).length > 1);
      const s = f.shows.find((x) => x.t >= now);
      s.note = "Introduced by the director";
      return { film: f.id, hash: showHref(f, s) };
    });
    await page.evaluate((id) => { location.hash = "#film/" + encodeURIComponent(id); }, many.film);
    await page.waitForSelector("#film[open] .days .stub");
    const list = await page.evaluate(() => ({
      dates: document.querySelectorAll("#film .day h4 small").length,
      edge: getComputedStyle(document.querySelector("#film .stub")).borderLeftStyle,
    }));
    check(list.dates === 0, "the film's list heads each day by its name only, no numeric date");
    check(list.edge === "dotted", `the list's showings have the dotted ticket edge (${list.edge})`);
    await page.evaluate(() => { location.hash = ""; });
    await page.evaluate((h) => { location.hash = h; }, many.hash);
    await page.waitForSelector("#film[open] .ph9");
    const pageOf = await page.evaluate(() => ({
      back: !!document.querySelector("#film .backrow .back"),
      note: document.querySelector("#film .ph9 .nt")?.textContent || "",
      date: document.querySelector("#film .ph9 .dt")?.textContent || "",
      edge: getComputedStyle(document.querySelector("#film .plan9")).borderLeftStyle,
    }));
    check(pageOf.back && pageOf.date, `a showing page with others: date in the card and an All showings pill (${JSON.stringify(pageOf)})`);
    check(pageOf.note === "Introduced by the director", `the showing page shows the cinema's note (${pageOf.note})`);
    check(pageOf.edge === "dotted", `the showing page's card has the dotted ticket edge (${pageOf.edge})`);
    await page.keyboard.press("Escape");
    await page.waitForTimeout(200);
    // A sheet closed by its address, and another asked for before the close event has arrived: the second one opens.
    await page.evaluate((h) => { location.hash = h; }, many.hash);
    await page.waitForSelector("#film[open] .ph9");
    await page.evaluate((h) => { location.hash = ""; route(); location.hash = h; }, many.hash);
    await page.waitForTimeout(300);
    const reopened = await page.evaluate(() => ({ open: $("film").open, hash: location.hash }));
    check(reopened.open && reopened.hash === many.hash, `a film asked for straight after closing one opens (${JSON.stringify(reopened)})`);
    await page.keyboard.press("Escape");
    await page.waitForTimeout(200);
    const single = await page.evaluate(() => {
      const now = localNow(), f = state.data.films.find((x) => x.shows.some((s) => s.t >= now));
      f.shows = [f.shows.find((s) => s.t >= now)];
      location.hash = "#film/" + encodeURIComponent(f.id);
      return showHref(f, f.shows[0]);
    });
    await page.waitForSelector("#film[open] .ph9");
    const one = await page.evaluate(() => ({ hash: location.hash, back: !!document.querySelector("#film .backrow"), list: !!document.querySelector("#film .days") }));
    const google = await page.$$eval('#sheetMoreMenu a[role="menuitem"]', (as) => { const a = as.find((x) => x.textContent.startsWith("Google search")); return a && { q: new URL(a.href).searchParams.get("q"), target: a.target }; });
    const wanted = await page.evaluate(() => { const f = state.data.films.find((x) => "#film/" + encodeURIComponent(x.id) === location.hash.split("/").slice(0, 2).join("/")); return f && [titleOf(f), f.year].filter(Boolean).join(" "); });
    check(google?.target === "_blank" && !!google.q && (!wanted || google.q === wanted), `the menu's Google search: title and year, in a new tab (${JSON.stringify(google)})`);
    check(one.hash === single && !one.back && !one.list, `one showing: opens straight on its page, no All showings pill (${JSON.stringify(one)})`);
    await page.keyboard.press("Escape");
    await page.waitForTimeout(200);

    // Phones: an open sheet pins the page behind it (iOS would let it scroll, e.g. under the keyboard). A stand-in visualViewport
    // reports a shorter visible area, as iOS does for its address bar and keyboard.
    await page.setViewportSize({ width: 390, height: 844 });
    await page.addInitScript(() => {
      const vv = new EventTarget();
      Object.assign(vv, { width: innerWidth, height: innerHeight, offsetTop: 0, offsetLeft: 0, scale: 1 });
      Object.defineProperty(window, "visualViewport", { get: () => vv });
      window.__vv = vv;
    });
    await page.goto(base);
    await page.waitForSelector("#grid .card");
    await page.evaluate(() => window.scrollTo(0, 900));
    const listAt = await page.evaluate(() => window.scrollY);
    // A card that's on screen (clicking one off screen would make Playwright scroll to it first).
    const inView = await page.evaluateHandle(() => [...document.querySelectorAll("#grid .card a")].find((el) => {
      const r = el.getBoundingClientRect();
      return r.top > 120 && r.bottom < innerHeight - 40;
    }));
    await inView.click();
    await page.waitForSelector("#film[open]");
    await page.waitForTimeout(450);  // the card slides up
    const opened = await page.evaluate(() => ({ pinnedAt, height: parseInt(document.body.style.top) && document.body.scrollHeight }));
    const kb = async (height) => {
      await page.evaluate((h) => { __vv.height = h; __vv.dispatchEvent(new Event("resize")); }, height);
      await page.waitForTimeout(100);
      return page.evaluate(() => {
        const r = document.querySelector("#film").getBoundingClientRect();
        return { top: Math.round(r.top), bottom: Math.round(r.bottom), pinned: document.body.style.position, y: window.scrollY };
      });
    };
    // The sheet isn't moved for the address bar or the keyboard (moving it fought iOS's own scrolling to the box being typed in).
    const bar = await kb(760);
    check(bar.pinned === "fixed" && bar.y === 0, `while a sheet is open the page is pinned (${JSON.stringify(bar)})`);
    check(bar.bottom === 844, `scrolling (the address bar changes the visible height): the sheet stays on the bottom (${JSON.stringify(bar)})`);
    await page.evaluate(() => {
      document.querySelector("#film .days, #film .ghostnote, #film .fhead").insertAdjacentHTML("beforeend", '<input id="testbox">');
      document.getElementById("testbox").focus();
    });
    const typing = await kb(400);
    check(typing.bottom === 844, `typing (keyboard up): the sheet isn't moved; iOS scrolls to the box itself (${JSON.stringify(typing)})`);
    await kb(844);
    await page.keyboard.press("Escape");
    await page.waitForTimeout(450);  // the card slides down, then closes
    const after = await page.evaluate(() => ({ pinned: document.body.style.position, y: window.scrollY }));
    // (The detail after "was": this has failed now and then in CI only, and says whether the page was short or moved.)
    const detail = await page.evaluate(() => ({ height: document.documentElement.scrollHeight, cards: document.querySelectorAll("#grid .card").length }));
    check(after.pinned === "" && after.y === listAt, `closed: the page is free again, where it was (${JSON.stringify(after)}, was ${listAt}; ${JSON.stringify({ opened, detail })})`);
    await shot("6-phone.png");

    // Cheaper tickets: the mark on a ticket, the tag on a poster, and the Cheap filter.
    await page.setViewportSize({ width: 1100, height: 900 });
    await page.goto(base);
    await page.waitForSelector("#grid .card");
    const cheap = await page.evaluate(() => {
      // (films whose cards are on the grid, as some sections start folded, and whose showings can all be booked)
      const onGrid = new Set([...document.querySelectorAll("#grid .card")].map((c) => c.dataset.id));
      const now = localNow(), films = state.data.films.filter((f) => onGrid.has(f.id) && f.shows.filter((s) => s.t >= now).length > 1 && f.shows.every((s) => s.ticket));
      const [a, b] = films;
      for (const f of state.data.films) for (const s of f.shows) { delete s.price; delete s.kk; delete s.offer; }
      a.shows.forEach((s) => { s.price = 100; s.kk = true; });
      b.shows.forEach((s) => { s.price = 200; });
      const marked = (f) => !!document.querySelector(`#grid .card[data-id="${CSS.escape(f.id)}"] .m .sale, #grid .card[data-id="${CSS.escape(f.id)}"] .m .club svg`);
      state.cheap = false; render();
      const sale = [marked(a), marked(b)];  // cheap everywhere, and dear everywhere
      b.shows.filter((s) => s.t >= now)[0].price = 100; render();
      sale.push(marked(b));
      b.shows.forEach((s) => { s.price = 200; });
      state.cheap = true; render();
      const listed = [...document.querySelectorAll("#grid .card")].map((c) => c.dataset.id);
      const tag = !!document.querySelector(`#grid .card[data-id="${CSS.escape(a.id)}"] .m .club`);
      location.hash = "#film/" + encodeURIComponent(a.id);
      return { a: a.id, listed, tag, sale };
    });
    check(cheap.listed.length === 1 && cheap.listed[0] === cheap.a, `the Cheap filter lists only films with a cheap showing (${cheap.listed.length})`);
    check(cheap.tag, "a Kinoklubb film says so under its poster");
    check(JSON.stringify(cheap.sale) === "[true,false,true]", `the sale mark is on a film with any cheap showing (${JSON.stringify(cheap.sale)})`);
    await page.waitForSelector("#film[open] .stub");
    const priced = await page.$eval("#film .stub", (el) => [...el.querySelectorAll(".pr")].map((e) => e.textContent));
    check(JSON.stringify(priced) === JSON.stringify(["½ price"]), `the ticket says its price (${JSON.stringify(priced)})`);
    const need = await page.$eval("#film .stub", (el) => [el.querySelector(".need")?.textContent, el.querySelector(".pr").classList.contains("cond")]);
    check(need[0] === "* with Kinoklubb" && need[1], `a members' price says what it takes (${JSON.stringify(need)})`);
    await shot("7-cheap.png");
    const longList = await page.evaluate(() => {
      state.cheap = false; const films = buildRows().map((r) => r.f);
      for (const f of state.data.films) f.genres = [];
      films[0].genres = ["A", "B", "C", "D", "E", "F", "G", "H", "I", "J"]; renderFilters();
      const shown = () => document.querySelectorAll('input[data-f="genre"]').length, more = () => document.querySelector('button[data-f="more"][value="genres"]');
      const out = [shown(), more()?.textContent];
      more().click(); out.push(shown(), more()?.textContent); more().click(); setGenres(["J"]); renderFilters(); out.push(shown()); setGenres([]); state.cheap = true; render();
      return out;
    });
    check(JSON.stringify(longList) === JSON.stringify([6, "Show 4 more", 10, "Show fewer", 7]), `a long filter list shows the first few and any picked until "Show more" (${JSON.stringify(longList)})`);
    const gen = await page.evaluate(() => {
      state.cheap = false; for (const f of state.data.films) f.genres = [];
      const two = buildRows().slice(0, 2).map((r) => r.f); two[0].genres = ["Drama"]; two[1].genres = ["Comedy", "Horror"];
      setGenres(["Drama", "Horror"]); render();
      const got = buildRows().length, chip = document.querySelector('.achip[data-chip="genres"]')?.textContent.trim();
      removeChip("genres"); const all = buildRows().length; state.cheap = true; render();
      return [got, chip, all > 2];
    });
    check(gen[0] === 2 && gen[1]?.startsWith("2 genres") && gen[2], `the Genre filter lists films with any picked genre (${JSON.stringify(gen)})`);
    const dec = await page.evaluate(() => {
      const years = () => buildRows().map((r) => decadeOf(r.f));
      state.cheap = false; const before = years().length; setDecades(["older"]); render();
      const old = years(), chip = document.querySelector('.achip[data-chip="decades"]')?.textContent.trim();
      removeChip("decades"); const after = years().length; state.cheap = true; render();
      return [before, old.length, old.every((d) => d === "older"), chip, after];
    });
    check(dec[1] < dec[0] && dec[2] && dec[3]?.startsWith("Before 1970") && dec[4] === dec[0], `the Decade filter lists only that decade's films and its chip removes it (${JSON.stringify(dec)})`);
    const club = await page.evaluate(() => { const s = { tags: [], price: 0, club: true }; return [priceNeeds(s), priceHowHtml({ ...s, price: 60 }).includes("Film club members only"), isCheap({ ...s, price: 140 })]; });
    check(club[0] === "film club membership" && club[1] && club[2], `a film club showing says it takes a membership, free or not (${JSON.stringify(club)})`);
    await page.keyboard.press("Escape");
    await page.waitForTimeout(200);
    // The film page's own Cheap toggle: only where some showings are cheap and some aren't.
    await page.evaluate((id) => { state.cheap = false; const f = findFilm(id); f.shows.forEach((s) => { delete s.kk; s.price = 200; }); f.shows.find((s) => s.t >= localNow()).price = 100; render(); location.hash = "#film/" + encodeURIComponent(id); }, cheap.a);
    await page.waitForSelector("#film[open] [data-sheetcheap]");
    const stubs = () => page.$$eval("#film .stub", (els) => els.length);
    const every = await stubs();
    await page.click("#film [data-sheetcheap]");
    const on = [await stubs(), await page.getAttribute("#film [data-sheetcheap]", "aria-pressed")];
    await page.click("#film [data-sheetcheap]");
    check(on[0] === 1 && on[1] === "true" && every > 1 && (await stubs()) === every, `the film page's Cheap toggle narrows the showings and back (${every}, ${JSON.stringify(on)})`);
    await page.keyboard.press("Escape");
    await page.waitForTimeout(200);

    // A picked date lists that day only, in a section that can't be collapsed, and ends with a way to drop the date.
    await page.evaluate(() => { state.q = ""; state.onlyWatch = false; state.onlyFriends = false; setPage("films"); });
    const picked = await page.evaluate(() => {
      const today = localNow().slice(0, 10), day = state.data.films.flatMap((f) => f.shows.map((s) => s.t.slice(0, 10))).sort().find((d) => d > today);
      state.collapsed.add(DAY_KEY);  // collapsed before the date was picked: still shown
      setDay(day);
      return { sections: document.querySelectorAll("#grid .sec").length, cards: document.querySelectorAll("#grid .sec .card").length,
        title: document.querySelector("#grid .sec .lbl").textContent, toggle: !!document.querySelector("#grid .sec [data-sec]"), clear: document.querySelector("#grid [data-dayclear]")?.textContent };
    });
    await page.click("#dayBtn");
    const month = () => page.$eval("#calMenu .calhead b", (b) => b.textContent);
    const before = await month(), next = "#calMenu [data-calnav='1']:not(:disabled)";
    if (await page.$(next)) {
      await page.click(next);
      check(await page.isVisible("#calMenu") && await month() !== before, `next month: the calendar stays open (${before} to ${await month()})`);
    }
    await page.keyboard.press("Escape");
    check(picked.sections === 1 && picked.cards > 0 && /^Playing (on |tomorrow)/.test(picked.title) && !picked.toggle && picked.clear === "Show all dates", `a picked date: its day only, can't be collapsed, offers all dates (${JSON.stringify(picked)})`);
    await page.click("#grid [data-dayclear]");
    check(await page.evaluate(() => state.day === "" && !document.querySelector("#grid [data-dayclear]") && !!document.querySelector("#grid .sec [data-sec]")), "Show all dates drops the date; sections collapse as before");

    check(!errors.length, `no errors on the page ${errors.length ? JSON.stringify(errors) : ""}`);
  } finally {
    await browser.close();
    server.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
  console.log(failed ? `${failed} failed` : "app tests passed");
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
