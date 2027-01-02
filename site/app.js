"use strict";
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const local = {
  get(k, d) { try { const v = localStorage.getItem("kino:" + k); return v === null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem("kino:" + k, JSON.stringify(v)); } catch {} },
};

// The current tab is marked from the first paint (before the programme arrives), so it doesn't pop in.
(() => {
  const feed = /^#(feed|new)$/.test(location.hash);
  document.querySelector(`#mainNav [data-page="${feed ? "feed" : "films"}"]`)?.setAttribute("aria-current", "");
  document.body.classList.toggle("page-feed", feed);
})();

// ---------------------------------------------------------------- regions + time (data is in the region's local time)
const REGIONS = [
  { key: "oslo", name: "Oslo", file: "films.json", tz: "Europe/Oslo", country: "NO", countryName: "Norway" },
  { key: "westman", name: "Westman", file: "westman.json", tz: "America/Winnipeg", country: "CA", countryName: "Canada" },
  { key: "winnipeg", name: "Winnipeg", file: "winnipeg.json", tz: "America/Winnipeg", country: "CA", countryName: "Canada" },
  { key: "costadelsol", name: "Costa del Sol", file: "costadelsol.json", tz: "Europe/Madrid", country: "ES", countryName: "Spain" },
];
let clockFmt = null;
function setClock(tz) {
  clockFmt = new Intl.DateTimeFormat("sv-SE", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
}
setClock("Europe/Oslo");
const localNow = () => clockFmt.format(new Date()).replace(" ", "T"); // "2026-10-01T10:40" in the region's time zone
const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const asDate = (t) => { const [y, m, d] = t.slice(0, 10).split("-").map(Number); return new Date(Date.UTC(y, m - 1, d)); };
const addDays = (day, n) => { const d = asDate(day); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
function dayLabel(t, { short = false } = {}) {
  const day = t.slice(0, 10), today = localNow().slice(0, 10);
  if (day === today) return "Today";
  if (day === addDays(today, 1)) return "Tomorrow";
  const d = asDate(day);
  const base = `${WEEKDAYS[d.getUTCDay()]} ${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`;
  return short || day.slice(0, 4) === today.slice(0, 4) ? base : `${base} ${day.slice(0, 4)}`;
}
const hhmm = (t) => t.slice(11, 16);

// ---------------------------------------------------------------- state
// One grid of films grouped by when they play; what went on sale or was announced lately is in "What's new".
const TIX = [["all", "All"], ["on", "On sale"], ["off", "Not on sale yet"]];
const DECADES = [["2020", "2020s"], ["2010", "2010s"], ["2000", "2000s"], ["1990", "1990s"], ["1980", "1980s"], ["1970", "1970s"], ["older", "Before 1970"]];
// Genres are TMDB's (scraper/details.py), so they read the same everywhere.
const hasGenre = (f, picked) => (f.genres || []).some((g) => picked.includes(g));
const decadeOf = (f) => (!f.year ? "" : +f.year < 1970 ? "older" : String(f.year - (f.year % 10)));  // "" when the year isn't known
// Order of films inside each section.
const WITHIN = [["rating", "Best rated first"], ["date", "By date"], ["fewest", "Fewest showings first"]];
const DEFAULT_HIDE = ["short", "stage", "talk"];  // by default only films are shown
const DEFAULTS_V = 2;                             // bump to re-apply new defaults to saved settings
const DEFAULT_PREFS = { cinemas: [], hideDubbed: false, englishSubs: false, audioEnNo: false, hidden: {}, watchlistAlways: true, announcements: true, regions: ["oslo"], frequency: "daily", hideKinds: DEFAULT_HIDE, defaultsV: DEFAULTS_V };
// Settings saved before these defaults existed get the new "films only" default once.
const withDefaults = (saved) => ({ ...DEFAULT_PREFS, ...saved, ...(saved.defaultsV === DEFAULTS_V ? {} : { hideKinds: DEFAULT_HIDE, defaultsV: DEFAULTS_V }) });
const sameSet = (a, b) => a.length === b.length && a.every((x) => b.includes(x));
const KINDS = [["film", "Films"], ["short", "Shorts"], ["stage", "Live & stage"], ["talk", "Talks & events"]];
const KIND_BADGE = { short: "Shorts", stage: "Live & stage", talk: "Talk / event" };
const kindShown = (f) => !(state.prefs.hideKinds || []).includes(f.kind || "film");
const MONTH_NAMES = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

const urlRegion = new URLSearchParams(location.search).get("r");
const regionUnset = !urlRegion && local.get("region", null) === null;  // nobody has picked (or been shown) a location on this device yet
const state = {
  data: null,
  region: REGIONS.some((r) => r.key === urlRegion) ? urlRegion : local.get("region", "oslo"),
  tix: local.get("tix", "all"),
  genres: local.get("genres", []),    // genres picked (kept on this device): a film with any of them; none = all
  decades: local.get("decades", []),  // release decades picked (kept on this device); none = all
  within: local.get("within2", "rating"),
  onlyWatch: false,
  cheap: local.get("cheap", false),  // Oslo: only cheap showings (kept on this device, like the Tickets filter)
  friendSel: [],        // Friends tab, in the filters: ids of the friends picked (none = all friends)
  page: "films",        // the films list (default) or the feed
  friendEvents: [],     // what friends added to their watchlists: {id, name, film, at}
  feedOpen: new Set(),  // posts expanded to show all their films
  feedKinds: local.get("feedKinds", []).map((k) => (k === "showings" ? "sale" : k)),  // kinds of updates picked in the feed's filter (none = all)
  onlyFriends: false,   // the Friends tab: films on your friends' watchlists
  day: "",              // the day the first section shows; "" = today. Not remembered across reloads
  calMonth: "",         // the month the date picker shows ("2026-10")
  q: "",
  prefs: withDefaults(local.get("prefs", {})),
  watchlist: new Set(local.get("watchlist", [])),
  collapsed: new Set(), // "view:sectionKey" of collapsed sections; deliberately not remembered across reloads
  showAll: false,       // film sheet: show showings hidden by filters
  sheetCinemas: new Set(), // film sheet: cinema tags clicked to narrow its showings
  sheetCheap: false,      // film sheet: only its cheap showings
  sheetTags: new Set(),    // film sheet: format tags (IMAX, Engelsk tekst, …) picked to narrow its showings, by tagKey
  sheetDay: "",            // film sheet: the one day whose showings are listed; "" = all days
  user: null,           // { id, email }
  pendingEmail: (() => { try { return sessionStorage.getItem("kino:pendingEmail") || ""; } catch { return ""; } })(),
  profile: null,        // { subscribed, ... }
  blurbOpen: "",        // film sheet: the film whose description is expanded
  openGroups: new Set(), // filter panel: the long lists of options shown in full ("Show more")
  friends: [],          // [{ id, name, list: Set of film ids }]: people who added each other by code
  friendsAt: 0,          // when the friends were last loaded
  guest: null,          // an anonymous account made by joining someone's showing: {id}. Counts for plans, not as being signed in
  friendPlansAll: [], friendPlansAt: 0,  // friends' upcoming plans (friends_plans), every region
  invite: null,         // the invite link being looked at: {token, rows: who is going through it}
  updates: [],           // what's new in Cinecrab (site/updates.json)
  goDraft: null,         // the open plan box's unsaved choices: {id, tell, row, seats}
  goOpen: "",            // the showing whose plan box is open: setting up "I'm going", or (once going) changing it
  inviteLoading: "",     // the invite token being fetched
  friendsError: false,  // the last load failed
  acctView: "",         // account dialog: "" = settings, "friends" = the friends screen
  pendingFriend: (() => { try { return sessionStorage.getItem("kino:pendingFriend") || ""; } catch { return ""; } })(),  // a code from an invite link, waiting for sign-in
};

// ---------------------------------------------------------------- filters (keep in step with scraper/digest.py: show_ok)
// "My cinemas" is one list across regions; only the ones in the region being viewed apply.
const myCinemas = () => state.prefs.cinemas.filter((c) => state.data?.cinemas.includes(c));
const UNDERSTOOD_AUDIO = ["en", "no", "nb"];  // audio languages that need no Spanish (Costa del Sol)
const DUBBING_REGIONS = ["oslo", "costadelsol"];  // where the data says which showings are dubbed
function showMatches(s, now) {
  if (s.t < now) return false;
  const p = state.prefs, mine = myCinemas();
  if (mine.length && !mine.includes(s.cinema)) return false;
  if (state.region === "costadelsol" && p.audioEnNo && !UNDERSTOOD_AUDIO.includes(s.lang)) return false;  // English or Norwegian audio
  if (DUBBING_REGIONS.includes(state.region) && p.hideDubbed && s.dub) return false;  // "Original language only"
  if (state.region === "oslo" && p.englishSubs && !s.en) return false;
  if (cheapOnly() && !isCheap(s)) return false;
  return true;
}
// Cheaper tickets, Oslo (scraper/prices.py; SPEC.md, "Cheaper tickets"). Babykino is for parents with babies, so it never counts.
const CHEAP_MAX = 160, DEAR_OVER = 250;
const cheapOnly = () => state.region === "oslo" && state.cheap;
const isBaby = (s) => s.tags.some((t) => /babykino/i.test(t));
const isCheap = (s) => !isBaby(s) && !!(s.kk || s.offer?.half || (s.price != null && s.price < CHEAP_MAX));
// What a showing's ticket says: a price only when it's cheap, takes a step to get, or is well above normal.
function priceMark(s) {
  if (isBaby(s)) return "";
  const p = s.price;
  if (p === 0) return "Free";
  if (s.kk || (p == null && s.offer?.half)) return "½ price";
  return p != null && (p < CHEAP_MAX || p > DEAR_OVER || s.offer) ? `${p} kr` : "";
}
// What it takes to get the price shown, when not everyone does: a membership, or a code to buy first. The chip is then
// hollow, and the ticket says what it takes; a solid chip is a price anyone pays.
const priceNeeds = (s) => !priceMark(s) ? "" : s.club ? "film club membership" : s.price === 0 ? "" : s.kk ? "Kinoklubb" : s.offer?.need || "";
const priceMarkHtml = (s) => priceMark(s) ? `<span class="pr${isCheap(s) ? "" : " dear"}${priceNeeds(s) ? " cond" : ""}">${esc(priceMark(s))}</span>` : "";
// On the showing's own page the chip sits by the date; under the showing's details, what it takes and where to get it.
const KINOKLUBB_URL = "https://www.kinoklubb.no/";
const FILMCLUB_URL = "https://www.filmklubbmedlem.no/registrer";  // Norsk filmklubbforbund: one membership works at every club
function priceHowHtml(s) {
  if (!priceMark(s)) return "";
  const link = (label, url) => safeUrl(url) ? `<a href="${esc(safeUrl(url))}" target="_blank" rel="noopener">${esc(label)} ↗</a>` : esc(label);
  const how = [s.offer ? [s.offer.need, link(s.offer.label, s.offer.url)] : null, s.kk ? [true, link("Kinoklubb members only", KINOKLUBB_URL)] : null,
    s.club ? [true, link("Film club members only. One membership covers all clubs", FILMCLUB_URL)] : null]
    .filter(Boolean).map(([condition, html]) => `<div>${condition ? "* " : ""}${html}</div>`);
  return how.length ? `<div class="how">${how.join("")}</div>` : "";
}
const isWatched = (f) => f.ids.some((id) => state.watchlist.has(id));
// The watchlist is one list across regions (ids are per cinema listing); only the films in the region being viewed count.
const watchedHere = () => state.data.films.filter(isWatched).length;
const friendsHere = () => state.data.films.filter((f) => friendsShown(f).length).length;  // films here that a friend has on their watchlist

// Hiding a film: prefs.hidden maps film id -> the film's onSaleSince when it was hidden. It stays hidden while that same
// run continues; if the film goes off sale and comes back later (a new onSaleSince, the same rule as "newly on sale"),
// it shows again. Hiding is never permanent.
const eyeOn = `<svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true"><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/><circle cx="12" cy="12" r="3" fill="none" stroke="currentColor" stroke-width="2"/></svg>`;
const eyeOff = `<svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true"><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/><circle cx="12" cy="12" r="3" fill="none" stroke="currentColor" stroke-width="2"/><path d="M4 4l16 16" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>`;
function isHidden(f) {
  const since = f.ids.map((i) => state.prefs.hidden?.[i]).find((v) => v !== undefined);
  if (since === undefined) return false;
  return !(since && f.onSaleSince && f.onSaleSince > since);
}
// A film hidden while it was only announced: once it has a sale date, remember it so a later return can show it again. It only
// counts as a change to save once the account's own list is loaded (before that, a stale local entry would win over the account's).
function adoptSaleDates() {
  let changed = false;
  for (const f of state.data.films) for (const i of f.ids) if (state.prefs.hidden?.[i] === "" && f.onSaleSince) {
    state.prefs.hidden[i] = f.onSaleSince; if (state.profile) hidChange(i, f.onSaleSince); changed = true;
  }
  return changed;
}
function unhideFilm(f) { for (const i of f.ids) if (state.prefs.hidden && i in state.prefs.hidden) { delete state.prefs.hidden[i]; hidChange(i); } }
// Hiding or unhiding moves the card to its new place in the section; slide it there instead of jumping.
let flipFrom = null;
function flipBegin(id) { flipFrom = { id, rects: new Map([...document.querySelectorAll("#grid .card")].map((c) => [c.dataset.id, c.getBoundingClientRect()])) }; }
function flipRun(fadeFrom = null) {
  const prev = flipFrom; flipFrom = null;
  if (!prev || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  for (const c of document.querySelectorAll("#grid .card")) {
    const a = prev.rects.get(c.dataset.id);
    if (!a) continue;
    const b = c.getBoundingClientRect(), dx = a.left - b.left, dy = a.top - b.top;
    if (dx || dy) c.animate([{ transform: `translate(${dx}px, ${dy}px)` }, { transform: "none" }], { duration: 450, easing: "cubic-bezier(.2, .8, .2, 1)" });
    if (fadeFrom !== null && c.dataset.id === prev.id) for (const el of c.querySelectorAll(".poster img, .poster .ph, .m, h3")) el.animate([{ opacity: fadeFrom }, {}], { duration: 450 });
  }
}
// A press first shows its own result right on the button (and the dimming/filling), and only a moment later does the card
// slide to its new place, so the press clearly registered before anything moves.
const SETTLE_MS = 450;
let renderTimer = null;
const pop = (el) => { el.classList.remove("pop"); void el.offsetWidth; el.classList.add("pop"); };  // a quick "it registered" bounce
// The card that was pressed: in the feed or in the grid.
const cardEl = (id) => (state.page === "feed" ? $("feedPage") : $("grid")).querySelector(`.card[data-id="${CSS.escape(id)}"]`);
function settleThenRender(id) {
  clearTimeout(renderTimer);
  renderTimer = setTimeout(() => { renderTimer = null; flipBegin(id); render(); flipRun(); }, SETTLE_MS);
}
function flushRender() { if (renderTimer) { clearTimeout(renderTimer); renderTimer = null; render(); } }
function toggleHidden(f) {
  flushRender();
  const wasHidden = isHidden(f);
  if (wasHidden) unhideFilm(f);
  else { state.prefs.hidden = { ...(state.prefs.hidden || {}), [f.id]: f.onSaleSince || "" }; hidChange(f.id, f.onSaleSince || ""); }
  savePrefs();
  const card = cardEl(f.id), btn = card?.querySelector(".hide");
  if (card) card.classList.toggle("hid", !wasHidden);  // dims (or undims) with a fade
  if (btn) { btn.innerHTML = wasHidden ? eyeOff : eyeOn; btn.title = wasHidden ? "Hide this film" : "Show this film again"; btn.setAttribute("aria-label", btn.title); pop(btn); }
  if ($("film").open) { if (wasHidden) openFilm(f.id); else $("film").close(); }
  if (!wasHidden) toast(`Hidden ${titleOf(f)}`, () => toggleHidden(f));
  settleThenRender(f.id);
}
// "New" = went on sale (or, for announced films, first got a date) in the last 7 days, after tracking began.
function isRecent(since) {
  if (!since || since <= state.data.baseline) return false;
  return since.slice(0, 10) >= addDays(localNow().slice(0, 10), -7);
}
const isNew = (f) => isRecent(f.status === "on_sale" ? f.onSaleSince : f.announcedSince);
function textMatch(f, q) {
  return !q || `${f.title} ${f.alt} ${f.ext?.en || ""} ${f.director} ${f.series.join(" ")}`.toLowerCase().includes(q);
}
// English title when scraper/external.py found a confident, genuine one; otherwise the Norwegian title.
const titleOf = (f) => f.ext?.en || f.title;
const otherTitles = (f) => [...new Set([f.title, f.ext?.en, f.alt].filter((t) => t && t !== titleOf(f)))];
const byTitle = (a, b) => titleOf(a.f).localeCompare(titleOf(b.f), "nb");

// When a film "starts" here: its first showing, or its (confirmed) premiere if that's earlier,
// e.g. it premiered last week and is still playing. No showings: the confirmed premiere, else none.
function startDay(f, shows) {
  const first = shows[0]?.t.slice(0, 10);
  const prem = f.premiereConfirmed ? f.premiere : "";
  if (first) return prem && prem < first ? prem : first;
  return prem || "";
}

// The day the first section shows: the one picked; otherwise today, or, once nothing more is on today
// (under the filters), the next day something is. A picked day that has passed counts as not picked.
const pickedDay = (today) => (state.day > today ? state.day : "");
function chosenDay(today) {
  if (pickedDay(today)) return state.day;
  const now = localNow();
  let next = "";
  for (const f of state.data.films) {
    const t = filmShows(f, now, now)?.shows[0]?.t;
    if (!t) continue;
    if (t.startsWith(today)) return today;
    if (!next || t < next) next = t;
  }
  return next ? next.slice(0, 10) : today;
}
const DAY_KEY = "0000";
// "on" for a picked day, which lists that day only; "from" otherwise, with later dates following
function dayTitle(chosen, today) {
  const near = chosen === today || chosen === addDays(today, 1), day = near ? dayLabel(chosen).toLowerCase() : dayLabel(chosen);
  if (chosen !== pickedDay(today)) return `Playing from ${day}`;
  return near ? `Playing ${day}` : `Playing on ${day}`;
}
// Section labels for the "When it's playing" view. The first section is the chosen day (today unless another is
// picked); the rest group films by their next showing after it, so picking a day shows the page as it will be then.
function whenSection(row, today, chosen = today) {
  // A film's day = its next showing; films without showings use their confirmed premiere.
  const day = row.shows[0]?.t.slice(0, 10) || row.start;
  if (!day) return { key: "9999", label: "Date not set" };
  if (row.shows.length && day === chosen) return { key: DAY_KEY, label: dayTitle(chosen, today) };
  const dow = asDate(today).getUTCDay();                    // 0 = Sunday
  const weekEnd = addDays(today, (7 - dow) % 7);            // this coming Sunday
  if (day <= weekEnd) return { key: "0001", label: "From later this week" };
  if (day <= addDays(weekEnd, 7)) return { key: "0002", label: "From next week" };
  const [y, m] = day.split("-").map(Number);
  const [ty, tm] = today.split("-").map(Number);
  const label = y === ty && m === tm ? `Later in ${MONTH_NAMES[m - 1]}` : `${MONTH_NAMES[m - 1]}${y !== ty ? " " + y : ""}`;
  return { key: day.slice(0, 7), label };
}

// "What's new" groups, by when it happened.
function sinceSection(since, today, before) {
  if (!since || since <= state.data.baseline) return { key: "9", label: before };
  const day = since.slice(0, 10);
  if (day === today) return { key: "0", label: "Today" };
  if (day === addDays(today, -1)) return { key: "1", label: "Yesterday" };
  if (day >= addDays(today, -6)) return { key: "2", label: "Earlier this week" };
  if (day >= addDays(today, -13)) return { key: "3", label: "Last week" };
  return { key: "4", label: "Earlier" };
}

// A film's showings from `from` on that pass the filters, and whether it's on sale; null when the filters leave it out.
// `all` ignores the Tickets filter and the Watchlist switch ("What's new" has neither).
function filmShows(f, now, from, q = "", all = false) {
  if (!textMatch(f, q) || (!q && !kindShown(f))) return null;  // searching finds every type
  if (!all && state.onlyWatch && !isWatched(f)) return null;
  if (!all && state.onlyFriends && !friendsShown(f).length) return null;
  const shows = f.shows.filter((s) => s.t >= from && showMatches(s, now));
  if (f.shows.length && !shows.length) return null; // has showings, none match the filters
  if (cheapOnly() && !shows.length && !q) return null;  // nothing on sale or announced yet: no cheap showing to list
  const bookable = shows.filter((s) => s.ticket);
  const onSale = f.status === "on_sale" && bookable.length > 0;
  if (!all && state.tix === "on" && !onSale) return null;
  if (!all && state.tix === "off" && onSale) return null;
  return { shows: onSale ? bookable : shows, onSale, all: shows };
}

// Whether the list starts with the chosen-day section (searching always covers every date).
const dayMode = () => !state.q.trim();

function buildRows() {
  const now = localNow(), today = now.slice(0, 10), q = state.q.trim().toLowerCase();
  const chosen = dayMode() ? chosenDay(today) : today, later = chosen !== today;
  const rows = [];
  for (const f of state.data.films) {
    // A picked day hides everything before it: only showings from that day on count.
    if (state.decades.length && !state.decades.includes(decadeOf(f))) continue;  // a film of unknown year is in none
    if (state.genres.length && !hasGenre(f, state.genres)) continue;
    const m = filmShows(f, now, later ? chosen + "T00:00" : now, q);
    if (!m) continue;
    const row = { f, shows: m.shows, onSale: m.onSale, hidden: isHidden(f), watched: isWatched(f), start: startDay(f, m.all) };
    if (!row.start && !q) continue; // undated films only turn up when you search for them
    row.sec = whenSection(row, today, chosen);
    if (dayMode() && pickedDay(today) && row.sec.key !== DAY_KEY) continue;  // a picked day lists that day only
    if (later && row.sec.key === DAY_KEY) row.dayShows = row.shows.filter((s) => s.t.startsWith(chosen));
    rows.push(row);
  }
  rows.sort((a, b) => {
    if (a.sec.key !== b.sec.key) return a.sec.key.localeCompare(b.sec.key);
    if (a.hidden !== b.hidden) return a.hidden ? 1 : -1;  // hidden films are dimmed and always last in their section
    if (a.watched !== b.watched) return a.watched ? -1 : 1;  // watchlist films come first
    if (state.onlyFriends) { const d = friendsShown(b.f).length - friendsShown(a.f).length; if (d) return d; }  // Friends tab: the ones most friends want first
    return byWithin(a, b);
  });
  return rows;
}

// The "Order within sections" choice, for two rows ({ f, shows, start }); the grid and "What's new" share it.
const t0 = (r) => r.shows[0]?.t || (r.start ? r.start + "T00:00" : "9999");
const rating = (r) => r.f.ext?.lbRating ?? -1;
function byWithin(a, b) {
  if (state.within === "rating") return rating(b) - rating(a) || t0(a).localeCompare(t0(b)) || byTitle(a, b);
  if (state.within === "fewest") { // one-off screenings first; films with no showings yet (just a premiere) last
    const n = (r) => r.shows.length || Infinity;
    return n(a) - n(b) || t0(a).localeCompare(t0(b)) || byTitle(a, b);
  }
  return t0(a).localeCompare(t0(b)) || byTitle(a, b);
}

// ---------------------------------------------------------------- render: controls + filter sidebar
function activeFilters() {
  return (state.tix !== "all" ? 1 : 0)
    + (myCinemas().length ? 1 : 0)
    + (DUBBING_REGIONS.includes(state.region) && state.prefs.hideDubbed ? 1 : 0)
    + (state.region === "oslo" && state.prefs.englishSubs ? 1 : 0)
    + (cheapOnly() ? 1 : 0)
    + (state.decades.length ? 1 : 0)
    + (state.genres.length ? 1 : 0)
    + (state.region === "costadelsol" && state.prefs.audioEnNo ? 1 : 0)
    + (state.onlyFriends && state.friendSel.length ? 1 : 0);
}

// The tabs: All films, Watchlist, Friends. The selected one says how many films are listed (the number the list below shows).
const clip = async (text) => { try { await navigator.clipboard.writeText(text); return true; } catch { return false; } };
// A code pasted on its own, inside an invite link ("?friend=K7QM4P") or inside the invite message ("... code K7Q-M4P ...").
const extractCode = (t) => {
  t = String(t || "").trim();
  return t.match(/[?&]friend=([A-Za-z0-9-]+)/)?.[1] || (t.length <= 12 ? t : t.match(/code\s+([A-Za-z0-9-]{6,8})/i)?.[1] || t);
};
// The link goes through /invite/ (a small page with its own preview text for chat apps, which sends people on to the app).
const inviteLink = () => location.href.split(/[?#]/)[0] + "invite/?friend=" + state.profile.friend_code;
const inviteText = () => `Add me on Cinecrab: ${inviteLink()} or enter my code ${fmtCode(state.profile.friend_code)} under Friends`;
// The Friends tab's panel: share your code and add a friend's; with friends, a line of them (open the panel to add more). Rebuilt
// only when something it shows changed, so a half-typed code isn't lost.
// Watchlist tab, signed out: the list lives on this device only; an account keeps it safe and syncs it.
function renderWatchInvite() {
  const el = $("wlInvite");
  el.hidden = !(state.onlyWatch && sb && state.authReady && !state.user);
  if (el.hidden || el.firstChild) return;
  el.innerHTML = `<svg class="wlico" width="22" height="22" viewBox="0 0 24 24" aria-hidden="true"><path d="M7 18a4.5 4.5 0 0 1-.6-8.96A6 6 0 0 1 18 8.5a4.75 4.75 0 0 1-.5 9.5z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/></svg>
    <div class="wlmsg"><strong>Keep your watchlist safe</strong><span>It's saved on this device only. Register or sign in to open it from any device.</span></div>
    <button type="button" class="btn accent small" data-wl="signin">Sign in or register</button>`;
}
let friendsPanelSig = "";
function renderFriendsPanel(force = false) {
  const el = $("friendsPanel");
  el.hidden = !state.onlyFriends || !!(state.user && state.friends.length);  // with friends, adding one is the button's dialog
  if (!state.onlyFriends) return;
  const p = state.profile;
  const sig = JSON.stringify([!!state.user, !!p, p?.friend_code, state.friends.map((f) => [f.id, f.name]), state.profileFailed, typeof sb !== "undefined" && !!sb]);
  if (!force && sig === friendsPanelSig) return;
  if (!force && el.contains(document.activeElement) && document.activeElement.value) return;
  friendsPanelSig = sig;
  state.friendSel = state.friendSel.filter((id) => state.friends.some((x) => x.id === id));
  const html = friendsNeedHtml();
  el.innerHTML = html;
  el.hidden = !html;
}
// What the Friends view shows when there's nothing to list yet: no accounts, the sign-in prompt, loading, or the first-friend card.
// "" once there are friends. Used by the Friends tab on Films and by the Friends filter in the Feed.
function friendsNeedHtml() {
  const p = state.profile;
  if (typeof sb === "undefined" || !sb) return `<h2 class="fh">Friends</h2><p class="fp">Friends need an account, which isn't available right now.</p>`;
  if (!state.user) return `<h2 class="fh">See what your friends want to watch</h2><p class="fp">Sign in, add your friends with a code, and the films on their watchlists show up here, and on the posters.</p>
      <button type="button" class="btn accent" data-fr="signin">Sign in</button>`;
  if (!p || !p.friend_code) return `<p class="fp">${state.profileFailed ? "Couldn't load your account. Try again in a moment." : "Loading…"}</p>`;
  return state.friends.length ? "" : `<h2 class="fh">Add your first friend</h2><p class="fp">Swap codes to see each other's watchlists, here and on the posters.</p>${friendsBody(p)}`;
}
// Your code, the box for a friend's, and your friends with Remove: on the Friends tab while there are no friends, else in the dialog.
function friendsBody(p) {
  const manage = state.friends.length ? `<div class="fmanage"><div class="subh">Your friends (${state.friends.length})</div>${state.friends.map((fr) => `<div class="frow"><span>${esc(fr.name)}</span><button type="button" class="linkbtn" data-fr="remove" data-id="${esc(fr.id)}">Remove</button></div>`).join("")}</div>` : "";
  return `<div class="fcols">
      <div class="fcol"><div class="subh">Your code</div>
        <div class="fline"><div class="fcode" aria-label="Your friend code">${esc(fmtCode(p.friend_code))}</div><button type="button" class="btn dark small" data-fr="share">Copy invite link</button></div></div>
      <form class="fcol" data-fr-form><label class="subh">Enter a friend's code</label>
        <div class="fline"><input type="text" name="code" placeholder="Enter their code" autocapitalize="characters" autocomplete="off" autocorrect="off" spellcheck="false" maxlength="200">
          <button type="submit" class="btn accent small" disabled>Add friend</button></div></form>
    </div>${manage}`;
}
function renderFriendsDialog() {
  const p = state.profile;
  $("addFriendBtn").hidden = !(state.onlyFriends && sb);  // always there on the Friends tab, so it's the one familiar way in
  if (!$("friendsAdd").open) return;
  if (!p?.friend_code) { $("friendsAdd").close(); return; }
  const body = $("friendsAddBody");
  if (body.contains(document.activeElement) && document.activeElement.value) return;  // don't lose a half-typed code
  body.innerHTML = `<h2>Add a friend</h2><p>Swap codes to see each other's watchlists.</p>${friendsBody(p)}`;
}
function renderListSwitch(count = null) {
  const cur = state.onlyFriends ? "friends" : state.onlyWatch ? "watch" : "all";
  for (const b of $("listSwitch").querySelectorAll("[data-list]")) {
    const on = b.dataset.list === cur;
    b.setAttribute("aria-pressed", on);
    b.querySelector(".cnt").textContent = on && count !== null && !(cur === "friends" && !state.user) ? ` · ${count}` : "";
  }
}
function setList(name) {
  state.onlyWatch = name === "watch"; state.onlyFriends = name === "friends";
  if (state.page !== "films") { setPage("films"); return; }
  render(); window.scrollTo({ top: 0 });
}
function showFriendsTab() { if ($("account").open) $("account").close(); setList("friends"); }
function renderControls() {
  renderDayControl();
  renderListSwitch();
  const n = activeFilters();
  $("filtersBtn").textContent = n ? `Filters · ${n}` : "Filters";
  $("filtersBtn").setAttribute("aria-pressed", n > 0);
  renderFilters();
}

const OPTIONS_COLLAPSE_AT = 8, OPTIONS_SHOWN = 6;  // a filter with more options than this lists only the first few until "Show more"
function renderFilters() {
  const now = localNow(), cinemaCounts = {};
  for (const f of state.data?.films || []) for (const s of f.shows) if (s.ticket && s.t >= now) cinemaCounts[s.cinema] = (cinemaCounts[s.cinema] || 0) + 1;
  const mine = myCinemas();
  // One choice: a list of radio buttons. Any number: pills with a check mark. (Both are real inputs inside labels.)
  const radio = (attrs, checked, label) => `<label class="radio"><input type="radio" ${attrs}${checked ? " checked" : ""}><span>${label}</span></label>`;
  const ck = (attrs, checked, label, n) =>
    `<label class="opt-chip"><input type="checkbox" ${attrs}${checked ? " checked" : ""}><span>${label}</span>${n != null ? `<span class="n">${n}</span>` : ""}</label>`;
  // A pick-any-number filter's options ([value, label, count], most relevant first) with its "Show more" and "Clear
  // selection". One rule for every such filter: a long list shows its first few, and any that are picked, until opened.
  const group = (key, attr, options, picked) => {
    const long = options.length > OPTIONS_COLLAPSE_AT, open = state.openGroups.has(key);
    const listed = long && !open ? options.filter(([v], i) => i < OPTIONS_SHOWN || picked.includes(v)) : options, more = options.length - listed.length;
    return `<div class="chips">${listed.map(([v, l, n]) => ck(`data-f="${attr}" value="${esc(v)}"`, picked.includes(v), esc(l), n)).join("")}</div>
      <div class="fgrow">${long && (more || open) ? `<button class="linkbtn" data-f="more" value="${key}">${more ? `Show ${more} more` : "Show fewer"}</button>` : ""}
      ${picked.length ? `<button class="linkbtn" data-f="${key}-clear">Clear selection</button>` : ""}</div>`;
  };
  // Cinemas, busiest first.
  const order = [...(state.data?.cinemas || [])].sort((a, b) => (cinemaCounts[b] || 0) - (cinemaCounts[a] || 0) || a.localeCompare(b));
  // Spoken language and subtitles are separate choices (they can be combined). Spoken: any, original language only (not dubbed)
  // and, in Costa del Sol, English or Norwegian audio. Subtitles (Oslo): any, or only showings with English subtitles.
  const spokenNow = state.region === "costadelsol" && state.prefs.audioEnNo ? "audio" : state.prefs.hideDubbed ? "original" : "any";
  const spokenOptions = [["any", "Any", ""], ["original", "Original language only", state.region === "costadelsol" ? "Not dubbed into Spanish" : "Not dubbed into Norwegian"],
    ...(state.region === "costadelsol" ? [["audio", "English or Norwegian audio", "Spoken in English or Norwegian"]] : [])];
  const subsOptions = [["any", "Any", ""], ["subs", "English subtitles", "Only showings with English subtitles"]];
  const radioD = (attrs, checked, label, desc) => `<label class="radio"><input type="radio" ${attrs}${checked ? " checked" : ""}><span>${label}${desc ? `<small>${desc}</small>` : ""}</span></label>`;
  // Decades with something on (and any picked), counted over the kinds of film that are listed.
  const decadeCounts = {}, genreCounts = {};
  for (const f of state.data?.films || []) {
    if ((state.prefs.hideKinds || []).includes(f.kind || "film") || !f.shows.some((s) => s.t >= now)) continue;
    decadeCounts[decadeOf(f)] = (decadeCounts[decadeOf(f)] || 0) + 1;
    for (const g of f.genres || []) genreCounts[g] = (genreCounts[g] || 0) + 1;
  }
  const genres = [...new Set([...Object.keys(genreCounts), ...state.genres])].sort((a, b) => (genreCounts[b] || 0) - (genreCounts[a] || 0) || a.localeCompare(b));
  const decades = DECADES.filter(([v]) => decadeCounts[v] || state.decades.includes(v));
  const focused = document.activeElement?.closest?.("#filtersBody") ? document.activeElement.dataset.f + "|" + (document.activeElement.value || "") : "";
  $("filtersBody").innerHTML = `
    <fieldset class="fg"${state.onlyFriends && state.friends.length ? "" : " hidden"}><legend>Friends <span class="hint">${state.friendSel.length ? `${state.friendSel.length} chosen` : "All"}</span></legend>
      <div class="fghint">Pick one or more. The numbers are films here on their watchlist.</div>
      ${group("friends", "friend", state.friends.map((fr) => [fr.id, shortName(fr.name), (state.data?.films || []).filter((f) => f.ids.some((i) => fr.list.has(i))).length]), state.friendSel)}
    </fieldset>
    <fieldset class="fg"><legend>Sort films by</legend>
      <div class="fghint">Within each group of films.</div>
      ${WITHIN.map(([v, l]) => radio(`name="within" data-f="within" value="${v}"`, state.within === v, l)).join("")}
    </fieldset>
    <fieldset class="fg"><legend>Tickets</legend>
      ${TIX.map(([v, l]) => radio(`name="tix" data-f="tix" value="${v}"`, state.tix === v, l)).join("")}
    </fieldset>
    <fieldset class="fg"${state.region === "oslo" ? "" : " hidden"}><legend>Price</legend>
      ${radioD('name="price" data-f="price" value="any"', !state.cheap, "Any", "")}
      ${radioD('name="price" data-f="price" value="cheap"', state.cheap, "Cheap", `Under ${CHEAP_MAX} kr, or half price with Kinoklubb`)}
    </fieldset>
    <fieldset class="fg"${DUBBING_REGIONS.includes(state.region) ? "" : " hidden"}><legend>Spoken language</legend>
      ${spokenOptions.map(([v, l, d]) => radioD(`name="spoken" data-f="spoken" value="${v}"`, spokenNow === v, l, d)).join("")}
    </fieldset>
    <fieldset class="fg"${state.region === "oslo" ? "" : " hidden"}><legend>Subtitles</legend>
      ${subsOptions.map(([v, l, d]) => radioD(`name="subs" data-f="subs" value="${v}"`, (state.prefs.englishSubs ? "subs" : "any") === v, l, d)).join("")}
    </fieldset>
    <fieldset class="fg"${genres.length ? "" : " hidden"}><legend>Genre <span class="hint">${state.genres.length ? `${state.genres.length} chosen` : "All"}</span></legend>
      ${group("genres", "genre", genres.map((g) => [g, g, genreCounts[g] || 0]), state.genres)}
    </fieldset>
    <fieldset class="fg"${decades.length ? "" : " hidden"}><legend>Decade <span class="hint">${state.decades.length ? `${state.decades.length} chosen` : "All"}</span></legend>
      ${group("decades", "decade", decades.map(([v, l]) => [v, l, decadeCounts[v] || 0]), state.decades)}
    </fieldset>
    <fieldset class="fg"><legend>Cinemas <span class="hint">${mine.length ? `${mine.length} chosen` : "All"}</span></legend>
      <div class="fghint">${state.data ? "Pick one or more. The numbers are showings on sale." : "Loading the cinemas…"}</div>
      ${group("cinemas", "cinema", order.map((c) => [c, c, cinemaCounts[c] || 0]), mine)}
    </fieldset>
`;
  $("filtersReset").hidden = !activeFilters();
  if (focused) { // keep keyboard focus on the control that was just changed
    const [f, v] = focused.split("|");
    [...$("filtersBody").querySelectorAll(`[data-f="${f}"]`)].find((el) => (el.value || "") === v)?.focus();
  }
}

// ---------------------------------------------------------------- render: grid
// "Last chance": from the time the build sets for a film about to stop playing (scraper/build.py: mark_last_chance).
const endingNote = (f) => (f.lastChance && f.lastChance <= localNow() ? "Last chance" : "");

const whereList = (shows) => {
  const cinemas = [...new Set(shows.map((s) => s.cinema))];
  return cinemas.length > 2 ? `${cinemas.slice(0, 2).join(", ")} +${cinemas.length - 2}` : cinemas.join(", ");
};

// The tag for a film with no bookable showings: the showings' own status when they all share one ("Sold out"),
// otherwise "Not on sale yet".
function noSaleTag(shows) {
  const st = new Set(shows.map((s) => s.status));
  return `<span class="nosaletag">${esc(st.size === 1 && shows[0].status || "Not on sale yet")}</span>`;
}

// What a card says about its showings (the times themselves are on the film's page):
//   several days:        "Fri 30 Oct – 6 Nov" and, on its own line, "6 shows"
//   several on one day:  "Today · 3 shows"
//   one showing:         "Tomorrow 19:00" (the time says it; no "1 show")
function showsLine(shows) {
  const today = localNow().slice(0, 10), first = shows[0], firstDay = first.t.slice(0, 10), lastDay = shows.at(-1).t.slice(0, 10);
  const endLabel = (day) => day === today ? "Today" : day === addDays(today, 1) ? "Tomorrow" : `${asDate(day).getUTCDate()} ${MONTHS[asDate(day).getUTCMonth()]}`;
  const cls = firstDay === today ? " today" : "";
  const count = `<span class="nw">${shows.length} shows</span>`;  // keep "11 shows" and the dates whole on narrow cards
  if (shows.length === 1) return `<span class="nw${cls}">${dayLabel(first.t, { short: true })} ${hhmm(first.t)}</span>`;
  if (lastDay === firstDay) return `<span class="nw${cls}">${dayLabel(first.t, { short: true })}</span> · ${count}`;
  return `<span class="nw${cls}">${dayLabel(first.t, { short: true })} – ${endLabel(lastDay)}</span><br>${count}`;
}
function cardMeta(row) {
  const { f, shows, onSale, dayShows } = row;
  if (onSale) {
    const ending = endingNote(f);
    // a picked day (or today): that day's cinemas, with the range of showings from then on
    return `<b>${esc(whereList(dayShows || shows))}</b><br>${showsLine(shows)}` + (ending ? `<br><span class="leave">${esc(ending)}</span>` : "");
  }
  if (shows.length) return `${showsLine(shows)}<br>${noSaleTag(dayShows || shows)}`;
  if (f.scope === "Canada" && f.premiere) return `Opens in Canada ${dayLabel(f.premiere)}<br><span class="nosaletag">Not scheduled here yet</span>`;
  if (f.premiere) {
    const d = asDate(f.premiere);
    const when = f.premiereConfirmed ? `Premiere ${dayLabel(f.premiere)}` : `Expected ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
    return `${when}<br><span class="nosaletag">Not on sale yet</span>`;
  }
  return `<span class="nosaletag">Date not set</span>`;
}

let posterEager = 0;  // the first posters of a render load at once; the rest as they near the screen
// The title on a poster with no image. --n, its longest word's length, shrinks the type until that word fits (.ph in style.css).
const phText = (title) => `<span style="--n:${Math.max(1, ...title.split(/[\s-]+/).map((w) => w.length))}">${esc(title)}</span>`;
function posterHtml(f) {
  return `<div class="poster">${f.poster
    ? `<img ${posterEager-- > 0 ? 'loading="eager" fetchpriority="high"' : 'loading="lazy"'} src="${esc(f.poster)}" alt="" onerror="${f.poster2 ? `this.onerror=function(){this.remove()};this.src='${esc(f.poster2)}'` : "this.remove()"}">`
    : ""}<div class="ph"${f.poster ? ' aria-hidden="true" style="z-index:-1"' : ""}>${phText(titleOf(f))}</div></div>`;
}

// Letterboxd rating on the poster: the number, then a star (the star only ever means a rating).
function ratingHtml(f) {
  const r = f.ext?.lbRating;
  if (r == null) return "";
  const label = `Letterboxd rating ${r.toFixed(1)} out of 5`;
  return `<span class="lbr pillr" title="${label}" aria-label="${label}">${r.toFixed(1)}${STAR}</span>`;
}
// Watchlist heart (inline SVG so it's crisp and the same everywhere).
const moreIcon = `<svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true"><circle cx="5" cy="12" r="1.9" fill="currentColor"/><circle cx="12" cy="12" r="1.9" fill="currentColor"/><circle cx="19" cy="12" r="1.9" fill="currentColor"/></svg>`;
const shareIcon = `<svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 15V3m0 0L7.5 7.5M12 3l4.5 4.5M5 12v7a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-7" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
const linkIcon = `<svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true"><path d="M10 14a4.5 4.5 0 0 0 6.4 0l3-3a4.5 4.5 0 0 0-6.4-6.4l-1 1M14 10a4.5 4.5 0 0 0-6.4 0l-3 3a4.5 4.5 0 0 0 6.4 6.4l1-1" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
const searchIcon = `<svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true"><circle cx="10.5" cy="10.5" r="6.5" fill="none" stroke="currentColor" stroke-width="2"/><path d="M15.5 15.5L20 20" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>`;
const googleUrl = (f) => `https://www.google.com/search?q=${encodeURIComponent([titleOf(f), f.year].filter(Boolean).join(" "))}`;
// The system share sheet on phones and tablets (touch); on a computer a plain "Copy link", as most sites do.
const canShare = !!navigator.share && matchMedia("(pointer: coarse)").matches;
const heart = (filled) => `<svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 21s-7.5-4.7-9.6-9.3C.9 8.3 3 4.5 6.7 4.5c2 0 3.6 1 5.3 3 1.7-2 3.3-3 5.3-3 3.7 0 5.8 3.8 4.3 7.2C19.5 16.3 12 21 12 21z" fill="${filled ? "currentColor" : "none"}" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/></svg>`;

// ---------------------------------------------------------------- friends on films
// Friends' watchlists come from the account (friends_watchlists); a film shows the initials of those who want to see it.
const shortName = (n) => /^[^@\s]+@[^@\s]+$/.test(n) ? n.split("@")[0] : String(n || "");  // a name that's still an email shows its first part
const fmtCode = (c) => String(c || "").replace(/^(.{3})(.+)$/, "$1-$2");
// On the Friends tab with friends picked in the filters, only they count.
const friendsShown = (f) => friendsOn(f).filter((fr) => !state.friendSel.length || state.friendSel.includes(fr.id));
const friendsOn = (f) => state.friends.filter((fr) => f.ids.some((i) => fr.list.has(i)));
function initialsOf(name) {
  const w = shortName(name).split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  return ((w[0]?.[0] || "?") + (w.length > 1 ? w[1][0] : "")).toUpperCase();
}
const friendHue = (id) => [...String(id)].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 360, 7);
const nameList = (names) => names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
const friendsLine = (fs) => `On ${nameList(fs.map((fr) => shortName(fr.name) + "’s"))} watchlist${fs.length > 1 ? "s" : ""}`;
function friendsStack(f) {
  const fs = friendsOn(f);
  if (!fs.length) return "";
  const dots = fs.slice(0, 3).map((fr) => `<span class="fdot" style="--h:${friendHue(fr.id)}">${esc(initialsOf(fr.name))}</span>`).join("")
    + (fs.length > 3 ? `<span class="fdot more">+${fs.length - 3}</span>` : "");
  return `<span class="fstack" role="img" aria-label="${esc(friendsLine(fs))}" title="${esc(friendsLine(fs))}">${dots}</span>`;
}

// A poster's price mark, after its details: a circled percent sign when a showing it lists is cheap; when one of them is half
// price for members, a "Kinoklubb %" badge instead.
const PERCENT = `<path d="M8.5 15.5l7-7"/><circle cx="9" cy="9" r="1.3"/><circle cx="15" cy="15" r="1.3"/>`;
// The space before the mark is its own (wider) one: it vanishes when the mark starts a line, and the mark then sits a touch left
// of the text, so that its rounded edge looks aligned with it.
const MARK_GAP = `<span class="mgap"> </span>`;
function saleMarkHtml(row) {
  if (state.region !== "oslo" || row.ghost) return "";
  const now = localNow(), day = dayMode() ? pickedDay(now.slice(0, 10)) : "";
  const shows = (row.shows || row.f.shows || []).filter((s) => !isBaby(s) && s.t >= now && (!day || s.t.startsWith(day)));
  if (shows.some((s) => s.kk)) return `${MARK_GAP}<span class="club">Kinoklubb<svg viewBox="6 6 12 12" aria-hidden="true">${PERCENT}</svg></span>`;
  if (!shows.some(isCheap)) return "";
  return `${MARK_GAP}<span class="sale" role="img" aria-label="Has cheap showings" title="Has cheap showings"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="11"/>${PERCENT}</svg></span>`;
}

function cardHtml(row) {
  const { f } = row;
  const flag = (isNew(f) ? `<span class="flag">New</span>` : "") + (KIND_BADGE[f.kind] ? `<span class="kind">${KIND_BADGE[f.kind]}</span>` : "")
    + ratingHtml(f)
    + (row.ghost ? "" : `<button type="button" class="hide" data-hide="${esc(f.id)}" aria-label="${row.hidden ? "Show" : "Hide"} this film" title="${row.hidden ? "Show this film again" : "Hide this film"}">${row.hidden ? eyeOn : eyeOff}</button>`);
  const on = isWatched(f);
  return `<li class="card${row.onSale ? "" : " nosale"}${row.hidden ? " hid" : ""}" data-id="${esc(f.id)}">
    <a href="#film/${esc(f.id)}">${posterHtml(f).replace('<div class="poster">', `<div class="poster">${flag}${friendsStack(f)}`)}
      <h3>${esc(titleOf(f))}</h3><div class="m">${row.meta ?? cardMeta(row)}${saleMarkHtml(row)}</div></a>
    <button class="star${on ? " on" : ""}" data-star="${esc(f.id)}" aria-pressed="${on}" aria-label="${on ? "Remove from" : "Add to"} watchlist" title="${on ? "On your watchlist" : "Add to watchlist"}">${heart(on)}</button>
  </li>`;
}

function renderGrid() {
  posterEager = 12;
  $("qClear").hidden = !state.q;
  const rows = buildRows();
  const sections = [];
  for (const r of rows) {
    if (!sections.length || sections.at(-1).key !== r.sec.key) sections.push({ key: r.sec.key, label: r.sec.label, rows: [] });
    sections.at(-1).rows.push(r);
  }
  const picked = dayMode() ? pickedDay(localNow().slice(0, 10)) : "";
  const isFixed = (s) => !!picked && s.key === DAY_KEY;  // the picked day's section can't be collapsed
  const isCollapsed = (s) => !isFixed(s) && sectionShut(s.key);
  let empty = "No films match these filters.", offerClear = true;  // "Clear filters" only when the filters are why nothing shows
  if (state.q.trim()) empty = `Nothing matching “${esc(state.q.trim())}” in ${esc(state.data.location)}'s listings yet.`;
  else if (state.onlyWatch && !state.watchlist.size) { empty = "Your watchlist is empty. Tap the heart on any poster to add it; it'll be highlighted when tickets go on sale."; offerClear = false; }
  else if (state.onlyFriends && !state.user) empty = "";
  else if (state.onlyFriends && !state.friends.length) { empty = "Once your friends add films to their watchlists, they'll show up here."; offerClear = false; }
  else if (state.onlyFriends && !friendsHere()) { empty = `Nothing on your friends' watchlists is in ${esc(state.data.location)}'s listings yet.`; offerClear = !!state.friendSel.length; }
  else if (state.onlyWatch && !watchedHere()) { empty = `Nothing on your watchlist is in ${esc(state.data.location)}'s listings. Tap the heart on any poster to add it; it'll be highlighted when tickets go on sale.`; offerClear = false; }
  // The chosen-day section is always there (unless searching), even empty, so it says plainly that nothing's on that day.
  const today = localNow().slice(0, 10), chosen = chosenDay(today);
  const withDay = dayMode() && !(state.onlyWatch && !watchedHere()) && !(state.onlyFriends && !friendsHere());
  if (withDay && sections[0]?.key !== DAY_KEY) sections.unshift({ key: DAY_KEY, label: dayTitle(chosen, today), rows: [] });
  // Watchlist tab: films on it that this location doesn't list, above everything, shut until opened. Not while searching or with a date picked.
  const listed = sections.length;
  if (state.onlyWatch && !state.q.trim() && !picked) {
    ensureGhosts();
    const gone = goneHere();
    if (gone.length) sections.unshift({ key: GONE_KEY, label: `Not showing in ${state.data.location}`, rows: gone.map((g) => ({ f: g, ghost: true, onSale: false, hidden: false, meta: ghostMeta(g) })) });
  }
  const dayEmpty = `${state.onlyWatch ? "Nothing on your watchlist is" : state.onlyFriends ? "Nothing on your friends' watchlists is" : "Nothing is"} playing ${chosen === today ? "for the rest of today" : `on ${dayLabel(chosen)}`}${activeFilters() ? " with these filters" : ""}.`;
  // When nothing (or nothing on the day) turns up, offer a way back out of the search and filters.
  const q = state.q.trim(), nf = activeFilters();
  const clearBtn = (withSearch) => (withSearch && q) || nf
    ? ` <button class="linkbtn" data-clearall="${withSearch ? "q" : "f"}">${withSearch && q && nf ? "Clear search and filters" : withSearch && q ? "Clear search" : "Clear filters"}</button>` : "";
  state.sections = sections;
  $("filtersShow").textContent = `Show ${rows.length} film${rows.length === 1 ? "" : "s"}`;
  renderListSwitch(rows.length);
  renderFriendsPanel();
  renderFriendsDialog();
  renderWatchInvite();
  renderActiveChips();
  // A picked day ends here: rather than running on into later dates, offer to drop it.
  const dayEnd = picked ? `<p class="dayend"><button type="button" class="btn dark small" data-dayclear>Show all dates</button></p>` : "";
  $("grid").innerHTML = (sections.length ? sections.map((s, i) => {
    const shut = isCollapsed(s), isDay = withDay && s.key === DAY_KEY;
    const peek = shut ? `<span class="peek">${esc(s.rows.slice(0, 4).map((r) => titleOf(r.f)).join(" · "))}${s.rows.length > 4 ? " …" : ""}</span>` : "";
    const title = `<span class="lbl">${esc(s.label)}</span> <span class="n">${s.rows.length}</span>`;
    const head = isFixed(s) ? `<div class="fixed">${title}</div>` : `<button data-sec="${i}" aria-expanded="${!shut}" aria-controls="secgrid-${i}">
        ${title}${peek}<span class="chev" aria-hidden="true"><svg width="16" height="16" viewBox="0 0 24 24"><path d="M6 9l6 6 6-6" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/></svg></span>
      </button>`;
    return `<section class="sec${shut ? " shut" : ""}" id="sec-${i}">
      <h2 class="sech">${head}</h2>
      ${shut ? "" : isDay && !s.rows.length ? `<p class="dayempty">${esc(dayEmpty)}${clearBtn(false)}</p>` : `<ul class="grid" id="secgrid-${i}">${s.rows.map(cardHtml).join("")}</ul>`}</section>`;
  }).join("") + (!listed && empty ? `<p class="empty">${empty}${offerClear || q ? clearBtn(true) : ""}</p>` : "")
    : empty ? `<p class="empty">${empty}${offerClear || q ? clearBtn(true) : ""}</p>` : "") + dayEnd;
  const hk = hiddenKindsLine();
  $("hiddenKinds").hidden = !hk;
  $("hiddenKinds").innerHTML = hk;
}

// ---------------------------------------------------------------- render: the day control in the bar
// Today is the unfiltered default, so the button just says "Date"; once another day is picked
// it names that day and is highlighted, like active filters. Narrow bars show only the icon.
const calIcon = `<svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true"><rect x="3.5" y="5" width="17" height="15.5" rx="2" fill="none" stroke="currentColor" stroke-width="2"/><path d="M3.5 10h17M8 3v4M16 3v4" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>`;
function renderDayControl() {
  // goes by what was picked: rolling on to tomorrow because today is over still counts as the default
  const today = localNow().slice(0, 10), picked = pickedDay(today), d = picked && asDate(picked);
  const name = !picked ? "Date" : picked === addDays(today, 1) ? "Tomorrow" : `${WEEKDAYS[d.getUTCDay()]} ${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`;
  $("dayBtn").innerHTML = `${calIcon}<span class="lbl">${name}</span><span class="chev" aria-hidden="true">▾</span>`;
  $("dayBtn").classList.toggle("on", !!picked);
  $("dayBtn").setAttribute("aria-label", picked ? `Date: ${longDate.format(d)}` : "Pick a date");
}

// The last day anything is listed, from the cinemas' published horizons.
const lastListedDay = () => Object.values(state.horizon || {}).reduce((a, t) => (t > a ? t : a), "").slice(0, 10);
// How many films the chosen-day section would hold on each day of a month (only today onwards).
function dayCounts(month, today, last) {
  const now = localNow(), counts = {};
  const [y, m] = month.split("-").map(Number), len = new Date(Date.UTC(y, m, 0)).getUTCDate();
  for (let i = 1; i <= len; i++) {
    const day = `${month}-${String(i).padStart(2, "0")}`;
    if (day < today || day > last) continue;
    counts[day] = 0;
    for (const f of state.data.films) {
      const r = filmShows(f, now, day === today ? now : day + "T00:00");
      if (r?.shows[0]?.t.startsWith(day)) counts[day]++;
    }
  }
  return counts;
}
const longDate = new Intl.DateTimeFormat("en-GB", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" });
// A month grid (weeks start on Monday). Days with nothing playing under the current filters can't be picked.
function calHtml() {
  const today = localNow().slice(0, 10), chosen = chosenDay(today), last = lastListedDay() || today;
  const month = state.calMonth, [y, m] = month.split("-").map(Number);
  const lead = (new Date(Date.UTC(y, m - 1, 1)).getUTCDay() + 6) % 7, counts = dayCounts(month, today, last);
  const cells = Array.from({ length: lead }, () => `<span></span>`);
  for (let i = 1, len = new Date(Date.UTC(y, m, 0)).getUTCDate(); i <= len; i++) {
    const day = `${month}-${String(i).padStart(2, "0")}`, n = counts[day] || 0;
    const label = `${longDate.format(asDate(day))}, ${n ? `${n} film${n > 1 ? "s" : ""}` : "nothing playing"}`;
    cells.push(`<button class="cday${day === today ? " now" : ""}" data-dayset="${day === today ? "" : day}" data-cal="${day}" aria-pressed="${day === chosen}" aria-label="${label}"${n ? "" : " disabled"}>${+day.slice(8)}</button>`);
  }
  // Header like most calendars: the month, then Today (always there, even when today has nothing left) and the arrows.
  return `<div class="calhead">
      <b>${MONTH_NAMES[m - 1]} ${y}</b>
      <button class="caltoday" data-dayset="">Today</button>
      <button class="calnav" data-calnav="-1" aria-label="Previous month"${month <= today.slice(0, 7) ? " disabled" : ""}>‹</button>
      <button class="calnav" data-calnav="1" aria-label="Next month"${month >= last.slice(0, 7) ? " disabled" : ""}>›</button></div>
    <div class="calgrid">${["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((d) => `<span class="wd" aria-hidden="true">${d.slice(0, 2)}</span>`).join("")}${cells.join("")}</div>`;
}
function openCal() {
  const menu = $("calMenu");
  if (menu.hidden) { state.calMonth = chosenDay(localNow().slice(0, 10)).slice(0, 7); menu.innerHTML = calHtml(); }
  toggleMenu($("dayBtn"), menu);
  if (!menu.hidden) (menu.querySelector('.cday[aria-pressed="true"]:not(:disabled)') || menu.querySelector(".cday:not(:disabled)") || menu.querySelector(".caltoday"))?.focus();
}
// Bring the first section up to just under the pinned bar (the page title stays scrolled away); never scrolls down.
function scrollToFirstSection() {
  // the bar's exact height (--stick-top is rounded), rounded up so not even a sliver of the title shows
  const target = Math.max(0, Math.ceil($("grid").getBoundingClientRect().top + window.scrollY - $("controls").getBoundingClientRect().height));
  if (window.scrollY > target) window.scrollTo({ top: target });
}
// Picking a day (Today too, even if it already was) shows the first section.
function setDay(day) {
  closeMenus();
  if (day !== state.day) { state.day = day; render(); }
  scrollToFirstSection();
  $("dayBtn").focus({ preventScroll: true });
}
$("dayBtn").addEventListener("click", openCal);
$("calMenu").addEventListener("click", (e) => {
  const t = e.target.closest("[data-calnav],[data-dayset]");
  if (!t) return;
  if (t.dataset.calnav) {
    const [y, m] = state.calMonth.split("-").map(Number), d = new Date(Date.UTC(y, m - 1 + +t.dataset.calnav, 1));
    state.calMonth = d.toISOString().slice(0, 7);
    $("calMenu").innerHTML = calHtml();
    $("calMenu").querySelector(`[data-calnav="${t.dataset.calnav}"]:not(:disabled)`)?.focus();
    return;
  }
  setDay(t.dataset.dayset);
});
// Arrow keys move through the month's days (a week up or down), skipping days with nothing playing.
document.addEventListener("keydown", (e) => {
  const from = e.target.closest?.(".cday");
  const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }[e.key];
  if (!from || !step) return;
  e.preventDefault();
  for (let day = addDays(from.dataset.cal, step); day.slice(0, 7) === state.calMonth; day = addDays(day, step)) {
    const b = $("calMenu").querySelector(`[data-cal="${day}"]`);
    if (b && !b.disabled) { b.focus(); return; }
  }
});

function render() {
  if (!state.data) return;  // the programme hasn't arrived yet (an account finishing loading can ask for a redraw first)
  renderNav();
  if (state.page === "feed") { filmsDirty = true; renderFeed(); prepareFilms(); return; }
  renderComing(); renderControls(); renderGrid();
  filmsDirty = false;
}

// ---------------------------------------------------------------- the feed
// The default page: what happened, as posts. A post is one kind of thing with its films: "3 new films on sale", "16 new films
// announced", "More showings for Dune", "Santi added 4 films to their watchlist". Events come from the programme data
// (state.data.events, written by the scraper) and from friends (state.friendEvents); the same filters as the list apply.
const FEED_DAYS = 30;
// Someone's first visit on this device: updates from before it aren't news to them. A device that already has a watchlist or has seen the
// feed counts as having been here from the start.
if (!local.get("firstSeen", "")) local.set("firstSeen", local.get("watchlist", null) !== null || local.get("feedSeen", "") ? "2000-01-01T00:00" : new Date().toISOString().slice(0, 16));
const postShown = () => (innerWidth >= 700 ? 5 : 6);  // one row on desktop, two rows of three on phones
// Posts sit side by side when there's room (from 640px; see .posts in style.css). Posters are the size a full-width post
// gives them: the columns a post as wide as the feed would have (150px or more, 16px apart, inside 2 x 18px padding and
// 2 x 1px border). Two posts in a row share it half and half, when each one's posters fit in half the row (posts of
// showings and app updates need 340px). Posters may be up to 10% smaller to fit, and are the same size in every half-width post. Headings
// in a row are given the same height so the posters line up.
const postN = (n) => ` style="--n:${Math.max(1, n)}"`;
function sizeFeedCols() {
  const el = $("feedPage"), W = el.clientWidth, inner = W - 38;
  if (inner <= 0) return;
  const k = Math.max(1, Math.floor((inner + 16) / 166)), col = Math.floor(((inner - 16 * (k - 1)) / k) * 100) / 100;
  el.style.setProperty("--pcol", `${col}px`);
  const posts = [...el.querySelectorAll(".posts > .post")];
  for (const p of posts) { p.style.width = ""; p.style.removeProperty("--pcol"); const h = p.querySelector(".phead"); if (h) h.style.minHeight = ""; }
  if (innerWidth < 640) return;  // phones: one post under another
  const half = (W - 12) / 2, count = posts.map((p) => +p.style.getPropertyValue("--n"));
  const fit = (i) => (count[i] ? (half - 22) / count[i] - 16 : col);  // the largest posters post i can have in half a row
  const fits = (i) => (count[i] ? fit(i) >= col * 0.9 : half >= 340);
  const pairs = [];
  for (let i = 0; i < posts.length - 1; i++) {
    const j = i + 1;
    if (posts[i].nextElementSibling !== posts[j] || !fits(i) || !fits(j)) continue;  // not across the "already seen" line
    pairs.push([posts[i], posts[j]]);
    i = j;
  }
  // Every half-width post has the same posters: as big as the tightest pair allows.
  const pc = Math.min(col, ...pairs.flat().map((p) => fit(posts.indexOf(p))));
  for (const pair of pairs) {
    for (const p of pair) {
      p.style.width = `${Math.floor(half * 100) / 100}px`;
      if (pc < col) p.style.setProperty("--pcol", `${Math.floor(pc * 100) / 100}px`);
    }
    const heads = pair.map((p) => p.querySelector(".phead")), h = Math.max(...heads.map((x) => x.offsetHeight));
    heads.forEach((x) => { x.style.minHeight = `${h}px`; });
  }
}
addEventListener("resize", sizeFeedCols);
const FEED_ICONS = {  // 24x24, each glyph centred on (12, 12)
  sale: `<path d="M5 6h14a2 2 0 0 1 2 2v2.2a1.8 1.8 0 0 0 0 3.6V16a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-2.2a1.8 1.8 0 0 0 0-3.6V8a2 2 0 0 1 2-2z" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/><path d="M14.5 8.5v1.2M14.5 11.4v1.2M14.5 14.3v1.2" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>`,
  announced: `<path d="M12 3l2.3 6.7L21 12l-6.7 2.3L12 21l-2.3-6.7L3 12l6.7-2.3z" fill="currentColor"/>`,
  update: `<path d="M5 5h14a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2h-7l-4.5 3.5V17H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2z" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/><path d="M8 10h8M8 13h5" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>`,
  showings: `<rect x="4" y="5" width="16" height="14" rx="2" fill="none" stroke="currentColor" stroke-width="2"/><path d="M4 9.5h16" stroke="currentColor" stroke-width="2"/><path d="M12 12.2v4.6M9.7 14.5h4.6" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>`,
};
// A UTC stamp ("2026-10-31T08:28", as the database keeps them) as this location's local time.
const utcToLocal = (s) => {
  try { return new Intl.DateTimeFormat("sv-SE", { timeZone: state.data.tz, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date(s + ":00Z")).replace(" ", "T"); }
  catch { return s; }
};
// The programme's events. Data written before the scraper kept an event log has none: rebuild the two main kinds from the films' stamps.
const catalogEvents = () => state.data.events || state.data.films.flatMap((f) => [
  f.onSaleSince && f.status === "on_sale" ? { type: "sale", film: f.id, at: f.onSaleSince } : null,
  f.announcedSince && f.status === "announced" ? { type: "announced", film: f.id, at: f.announcedSince } : null].filter(Boolean));
// Under a poster in the feed: only what the post is about (the post's heading already says what happened).
function feedMeta(e, f, m) {
  if (e.type === "sale") return `<b class="cin">${esc(whereList(m.shows))}</b><span class="cin dt">${showsLine(m.shows).split("<br>")[0]}</span>`;  // cinemas on one line, then the usual date range
  if (e.type === "showings") return `+${e.n || 1} showing${(e.n || 1) === 1 ? "" : "s"}${e.cinemas?.length ? " · " + esc(whereList(e.cinemas.map((c) => ({ cinema: c })))) : ""}`;
  if (m.shows.length) return `From ${esc(dayLabel(m.shows[0].t.slice(0, 10)))}`;
  if (f.premiere) return f.premiereConfirmed ? `Premiere ${esc(dayLabel(f.premiere))}` : `Expected ${MONTHS[asDate(f.premiere).getUTCMonth()]} ${asDate(f.premiere).getUTCFullYear()}`;
  return "Date not set";
}
function feedEvents() {
  const now = localNow(), oldest = addDays(now.slice(0, 10), 1 - FEED_DAYS), out = [];
  const row = (f, m, at, meta) => ({ f, at, shows: m.shows, onSale: m.onSale, start: startDay(f, m.all), hidden: false, watched: isWatched(f), meta });
  for (const e of catalogEvents()) {
    const f = findFilm(e.film);
    if (!f || !FEED_ICONS[e.type] || e.at <= state.data.baseline || e.at.slice(0, 10) < oldest || isHidden(f)) continue;  // kinds the feed doesn't show yet are skipped
    const m = filmShows(f, now, now, "", true);
    if (!m) continue;
    if (e.type === "sale" && !m.onSale) continue;
    if (e.type === "announced" && f.status !== "announced") continue;
    if (e.type === "showings" && (!m.shows.length || !isWatched(f))) continue;  // more showings are only news for films on your watchlist
    out.push({ type: e.type, at: e.at, key: e.type, row: row(f, m, e.at, feedMeta(e, f, m)) });
  }
  for (const e of state.friendEvents) {
    const f = findFilm(e.film);
    if (!f || e.at.slice(0, 10) < oldest || isHidden(f)) continue;
    const m = filmShows(f, now, now, "", true);
    if (m) out.push({ type: "friend", at: e.at, key: "friend|" + e.id, actor: { id: e.id, name: e.name }, row: row(f, m, e.at, "") });
  }
  return out;
}
// Events of one kind (and, for friends, one friend) on one day become one post, newest first.
function feedPosts(filtered = true) {
  const by = new Map();
  for (const e of feedEvents()) {
    if (filtered && state.feedKinds.length && !state.feedKinds.includes(e.type === "showings" ? "sale" : e.type)) continue;  // more showings count as "On sale"
    const k = `${e.key}|${e.at.slice(0, 10)}`;
    if (!by.has(k)) by.set(k, { key: k, type: e.type, actor: e.actor, at: e.at, rows: [] });
    const p = by.get(k);
    if (e.at > p.at) p.at = e.at;
    if (!p.rows.some((r) => r.f.id === e.row.f.id)) p.rows.push(e.row);
  }
  const posts = [...by.values()].sort((a, b) => b.at.localeCompare(a.at));
  // What's new in Cinecrab: one post per entry of site/updates.json, newer than the visitor's first visit (the post's own time is `at`).
  if (!filtered || !state.feedKinds.length) {
    const oldest = addDays(localNow().slice(0, 10), 1 - FEED_DAYS), first = (local.get("firstSeen", "") || "").slice(0, 16);
    for (const u of state.updates || []) {
      if (!u?.at || !u.title || u.at.slice(0, 10) < oldest || (first && utcToLocal(first) > u.at)) continue;
      posts.push({ key: `update|${u.at}`, type: "update", at: u.at, rows: [], update: u });
    }
    posts.sort((a, b) => b.at.localeCompare(a.at));
  }
  // Friends going to showings: one post per friend per day, with their showings under it (only the ones still to come).
  if (!filtered || !state.feedKinds.length || state.feedKinds.includes("friend")) {
    const now = localNow(), oldest = addDays(now.slice(0, 10), 1 - FEED_DAYS), goes = new Map();
    for (const r of friendPlansHere()) {
      const at = utcToLocal(String(r.created_at || "").slice(0, 16));
      if (r.starts < now || at.slice(0, 10) < oldest) continue;
      const f = findFilm(r.film_id);
      if (f && isHidden(f)) continue;
      const k = `going|${r.friend_id}|${at.slice(0, 10)}`;
      if (!goes.has(k)) goes.set(k, { key: k, type: "going", actor: { id: r.friend_id, name: r.name }, at, rows: [], shows: [] });
      const g = goes.get(k);
      if (at > g.at) g.at = at;
      g.shows.push({ film: r.film_id, title: r.film_title, at: r.starts, cinema: r.cinema, friends: [], you: !!plans[r.showing_id]?.going, hideStatus: true });
    }
    for (const g of goes.values()) { g.shows.sort((a, b) => a.at.localeCompare(b.at)); posts.push(g); }
    posts.sort((a, b) => b.at.localeCompare(a.at));
  }
  for (const p of posts) p.rows.sort((a, b) => b.watched - a.watched || b.at.localeCompare(a.at) || byWithin(a, b));
  return posts;
}
function postText(p) {
  if (p.type === "update") return "What's new in Cinecrab";
  // Headings never name the film: it's right below, on the card or the showing's row.
  if (p.type === "going") return `${esc(shortName(p.actor.name))} is going to ${p.shows.length === 1 ? "one showing" : `${p.shows.length} showings`}`;
  const n = p.rows.length, films = n === 1 ? "one film" : `${n} films`;
  if (p.type === "friend") return `${esc(shortName(p.actor.name))} added ${films} to their watchlist`;
  if (p.type === "sale") return n === 1 ? "One new film on sale" : `${n} new films on sale`;
  if (p.type === "announced") return n === 1 ? "One new film announced" : `${n} new films announced`;
  return `More showings added for ${films}`;
}
function ago(at) {
  const mins = Math.round((Date.parse(localNow() + "Z") - Date.parse(at + "Z")) / 60000);
  if (mins < 2) return "just now";
  if (mins < 60) return `${mins} min ago`;
  if (mins < 60 * 24) return `${Math.floor(mins / 60)} h ago`;
  return dayLabel(at.slice(0, 10));
}
// How far you've read the feed: the newer of this device's mark and the account's (kept in the account's settings, so every device agrees).
const feedSeen = () => { const a = local.get("feedSeen", ""), b = (state.user && state.prefs.feedSeen) || ""; return a > b ? a : b; };
let feedLatest = "";
function markFeedSeen() {
  if (!feedLatest || feedLatest <= feedSeen()) return;
  local.set("feedSeen", feedLatest);
  if (state.user && state.profile) { state.prefs.feedSeen = feedLatest; savePrefs(); }  // the account remembers it too
}
// An update's screenshots: [{src, dark?, w, h, alt}], files of the site (w and h: the size to show it at).
const updateShots = (u) => (u.images || []).map((i) => `<picture class="upshot">${i.dark ? `<source media="(prefers-color-scheme: dark)" srcset="${esc(i.dark)}">` : ""}<img loading="lazy" src="${esc(i.src)}" width="${+i.w}" height="${+i.h}" alt="${esc(i.alt || "")}"></picture>`).join("");
function postHtml(p) {
  if (p.type === "update") return `<article class="post"><header class="phead"><span class="pico k-update"><svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true">${FEED_ICONS.update}</svg></span><div class="ptext"><strong>What's new in Cinecrab</strong><time>${esc(ago(p.at))}</time></div></header>${(p.update.bullets || []).length ? `<ul class="uplist">${p.update.bullets.map((b) => `<li>${esc(b)}</li>`).join("")}</ul>` : ""}${updateShots(p.update)}</article>`;
  if (p.type === "going") return `<article class="post"><header class="phead"><span class="fdot" style="--h:${friendHue(p.actor.id)}">${esc(initialsOf(p.actor.name))}</span><div class="ptext"><strong>${postText(p)}</strong><time>${esc(ago(p.at))}</time></div></header><div class="cu cuin"><ul class="curows">${p.shows.map((r) => comingRow(r)).join("")}</ul></div></article>`;
  const open = state.feedOpen.has(p.key), n = p.rows.length, shown = open ? p.rows : p.rows.slice(0, postShown());
  const icon = p.type === "friend"
    ? `<span class="fdot" style="--h:${friendHue(p.actor.id)}">${esc(initialsOf(p.actor.name))}</span>`
    : `<span class="pico k-${p.type}"><svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true">${FEED_ICONS[p.type]}</svg></span>`;
  return `<article class="post"${postN(shown.length)}>
    <header class="phead">${icon}<div class="ptext"><strong>${postText(p)}</strong><time>${esc(ago(p.at))}</time></div></header>
    <ul class="grid">${shown.map(cardHtml).join("")}</ul>
    ${n > postShown() ? `<button type="button" class="linkbtn postmore" data-post="${esc(p.key)}" aria-expanded="${open}">${open ? "Show fewer" : `Show ${n - postShown()} more`}</button>` : ""}
  </article>`;
}
// The row of kinds at the top of the feed (needs no data, so it's there before the programme arrives).
function feedFilterHtml() {
  const KINDS = [...(sb ? [["friend", "Friends"]] : []), ["sale", "On sale"], ["announced", "Announced"]];
  const chip = (k, label) => `<button type="button" class="chip" data-fk="${k}" aria-pressed="${k ? state.feedKinds[0] === k : !state.feedKinds.length}">${label}</button>`;
  return `<div class="feedfilter" role="group" aria-label="Kinds of updates">${chip("", "All")}${KINDS.map(([k, l]) => chip(k, l)).join("")}</div>`;
}
// Until the programme arrives: the page's own top (the feed's filter row) and grey placeholders where the posts / films will be.
function renderSkeleton() {
  state.page = /^#(feed|new)$/.test(location.hash) ? "feed" : "films";  // the page we open on, known from the address
  const cards = (n) => `<ul class="grid">${'<li class="card sk"><div class="poster"></div><h3></h3><div class="m"></div></li>'.repeat(n)}</ul>`;
  if (/^#(feed|new)$/.test(location.hash)) {
    const post = `<article class="post sk" aria-hidden="true" style="--n:6"><header class="phead"><span class="pico"></span><div class="ptext"><strong class="skbar"></strong><time class="skbar short"></time></div></header>${cards(6)}</article>`;
    $("feedPage").hidden = false;
    $("feedPage").innerHTML = `${feedFilterHtml()}<div class="posts">${post}${post}</div>`;
    sizeFeedCols();
  } else {
    $("grid").innerHTML = `<section class="sec sk" aria-hidden="true"><h2 class="sech"><span class="skbar"></span></h2>${cards(12)}</section>`;
  }
}
// One showing as a row: poster | date, time · cinema (+ who is going), film. Opens the showing. For Coming up and for feed posts.
function comingRow(r, compact) {
  const f = findFilm(r.film), d = asDate(r.at);
  const poster = compact ? "" : f ? posterHtml(f) : `<div class="poster"><div class="ph" aria-hidden="true">${phText(r.title)}</div></div>`;  // a small poster, when we have the film
  // Status, not a button: if you're going, only that. Signed in, it also says whether it's in your friends' feeds: green with people,
  // or green with the lock in plain ink (private); a guest gets a green check. Otherwise who is going, so you can see it's open to you.
  const fn = r.friends.map((x) => shortName(x.name)), fwho = fn.length > 2 ? `${fn.slice(0, 2).join(", ")} +${fn.length - 2}` : fn.join(", ");
  const status = r.hideStatus ? "" : r.note ? `<span class="cstat gone">${esc(r.note)}</span>` : r.you ? `<span class="cstat you${state.user && !r.tell ? " private" : ""}">${state.user ? `<span class="cfeed" role="img" aria-label="${r.tell ? "In friends' feeds:" : "Not in friends' feeds:"}" title="${r.tell ? "In friends' feeds" : "Not in friends' feeds"}">${r.tell ? ICON_FRIENDS : ICON_LOCK}</span>` : `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>`}You're going</span>`
    : `<span class="cstat fr"><span class="cfn">${esc(fwho)} going</span></span>`;
  return `<li><a href="#film/${encodeURIComponent(r.film)}/${encodeURIComponent(r.at + "|" + r.cinema)}">${compact ? "" : `<span class="cposter">${poster}</span>`}<span class="ctext"><span class="cdt">${WEEKDAYS[d.getUTCDay()]} ${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}</span><span class="cline"><span class="ctm"><span class="m">${hhmm(r.at)}</span> · ${esc(r.cinema)}</span></span>${compact ? "" : `<span class="csub">${esc(r.title)}</span>`}</span>${status}<svg class="cgo" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 5l7 7-7 7"/></svg></a></li>`;
}
// Coming up: showings you and your friends (who turned Tell friends on) are going to, soonest first.
function comingUpHtml(film) {  // `film`: only that film's showings, as rows without the poster and the film's name (on the film's own page)
  const now = localNow(), by = new Map();
  const entry = (id, film, title, at, cinema) => by.get(id) || by.set(id, { film, title, at, cinema, people: [], names: [], friends: [], you: false }).get(id);
  for (const [id, p] of Object.entries(plans)) if (p.going && (p.t || id.split("|")[1]) >= now && (!p.region || p.region === state.region)) {
    const [fid, at, cin] = id.split("|");
    entry(id, p.film || fid, p.title || fid, p.t || at, p.cinema || cin).names.push("You"); by.get(id).you = true; by.get(id).tell = p.tell !== false;
    if (p.gone) by.get(id).note = p.replacedBy ? "Time changed" : "No longer listed";
  }
  for (const r of friendPlansHere()) if (r.starts >= now) { const e = entry(r.showing_id, r.film_id, r.film_title, r.starts, r.cinema); e.names.push(r.name); e.friends.push({ id: r.friend_id, name: r.name }); }
  const rows = [...by.values()].filter((r) => !film || r.film === film.id || film.ids.includes(r.film)).sort((a, b) => a.at.localeCompare(b.at)).slice(0, film ? 20 : 8);
  if (!rows.length) return "";
  if (film) return `<section class="cu cufilm" aria-label="Showings you and your friends are going to"><ul class="curows">${rows.map((r) => comingRow(r, true)).join("")}</ul></section>`;
  // Laid out like the showing page's card: date in the display font on top, "time · cinema" under it (who is going at the right of that line),
  // the film underneath. The poster is at the left, top-aligned with the date.
  return `<section class="cu"><ul class="curows">${rows.map((r) => comingRow(r)).join("")}</ul></section>`;
}
// Coming up lives at the top of the Films tab, above the filters.
function renderComing() {
  const el = $("comingUp");
  if (el) el.innerHTML = state.data && state.page === "films" ? comingUpHtml() : "";
}
function renderFeed() {
  if (!state.data) return;  // the skeleton stays until the programme arrives
  posterEager = 12;
  const el = $("feedPage"), seen = feedSeen(), posts = feedPosts();
  feedLatest = [...catalogEvents().map((e) => e.at), ...state.friendEvents.map((e) => e.at), ...posts.filter((x) => x.type === "going" || x.type === "update").map((x) => x.at)].sort().at(-1) || "";
  const parts = [];
  let marked = !seen || !posts.some((p) => p.at > seen) || !posts.some((p) => p.at <= seen);
  for (const p of posts) {
    if (!marked && p.at <= seen) { parts.push(`<div class="newmark" role="separator"><span><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>Everything below you've already seen</span></div>`); marked = true; }
    parts.push(postHtml(p));
  }
  const filter = feedFilterHtml();
  const nudge = sb && state.authReady && !state.user
    ? `<div class="fpanel feednudge"><div class="wlmsg"><strong>See what your friends add</strong><span>Sign in and add friends to get their watchlist picks here.</span></div><button type="button" class="btn accent small" data-feed="signin">Sign in or register</button></div>` : "";
  const needFriends = state.feedKinds[0] === "friend" ? friendsNeedHtml() : "";  // Friends filter, nobody to show: the Friends view's own prompt
  if (needFriends && el.contains(document.activeElement) && document.activeElement.value) return;  // a code is being typed
  if (needFriends) {
    el.innerHTML = `${filter}<div class="fpanel">${needFriends}</div>${state.user && state.profile?.friend_code ? `<p class="nempty">Once your friends add films to their watchlists, they'll show up here.</p>` : ""}`;
    return;
  }
  el.innerHTML = `${filter}${parts.length ? `<div class="posts">${parts.join("")}</div>`
      : state.feedKinds.length ? `<p class="nempty">No updates of this kind yet. <button type="button" class="linkbtn" data-fk="">Show all</button></p>`
      : `<p class="nempty">Nothing new yet. Films show up here as soon as they get a date or tickets go on sale${state.user ? ", and when your friends add films to their watchlists" : ""}.</p>`}
    ${nudge}`;
  sizeFeedCols();
}
$("feedPage").addEventListener("click", (e) => {
  const fk = e.target.closest("[data-fk]");
  if (fk) {
    const k = fk.dataset.fk;
    state.feedKinds = k ? [k] : [];  // one kind at a time, or All
    local.set("feedKinds", state.feedKinds);
    renderFeed();
    return;
  }
  const more = e.target.closest("[data-post]");
  if (more) { const k = more.dataset.post; state.feedOpen.has(k) ? state.feedOpen.delete(k) : state.feedOpen.add(k); renderFeed(); return; }
  if (e.target.closest("[data-feed=signin]")) promptSignIn();
});
// Navigation: Feed and Films. A bar along the bottom on phones and tablets, links in the header on desktop.
function renderNav() {
  $("feedPage").hidden = state.page !== "feed";
  document.body.classList.toggle("page-feed", state.page === "feed");
  for (const a of $("mainNav").querySelectorAll("[data-page]")) a.toggleAttribute("aria-current", a.dataset.page === state.page);
  // Posts not seen yet. Someone who has never opened the feed counts the last three days, so the badge invites them in.
  const seen = feedSeen() || (state.data ? addDays(localNow().slice(0, 10), -3) + "T00:00" : "");
  const fresh = state.page === "feed" || !seen || !state.data ? 0 : feedPosts(false).filter((p) => p.at > seen).length;
  const dot = $("feedDot");
  dot.hidden = !fresh;
  dot.textContent = fresh > 9 ? "9+" : fresh;
  $("feedLink").setAttribute("aria-label", fresh ? `Feed, ${fresh > 9 ? "more than 9" : fresh} new` : "Feed");
}
// The films list stays drawn (just hidden) while the feed is showing, so going back to it is only a switch of what's visible.
// Anything that changes what it shows (a heart, a filter, new data) marks it out of date, and it is redrawn in a quiet moment
// (or at once if you get there first).
let filmsDirty = true, filmsPrepTimer = 0;
function prepareFilms() {
  if (filmsPrepTimer || !state.data) return;
  const run = () => { filmsPrepTimer = 0; if (state.page === "feed" && filmsDirty && state.data) { renderControls(); renderGrid(); filmsDirty = false; } };
  filmsPrepTimer = window.requestIdleCallback ? requestIdleCallback(run, { timeout: 2500 }) : setTimeout(run, 400);
}
function setPage(name) {
  if (state.page === name) return;
  if (state.page === "feed") markFeedSeen();
  state.page = name;
  if (!$("film").open) history.replaceState(null, "", location.pathname + location.search + (name === "feed" ? "#feed" : "#films"));
  if (name === "films" && !filmsDirty) renderNav(); else render();
  window.scrollTo({ top: 0 });
}
$("mainNav").addEventListener("click", (e) => {
  const a = e.target.closest("[data-page]");
  if (a && a.dataset.page === state.page) {  // the current tab again: back to its default view, at the top
    e.preventDefault();
    if (state.page === "feed") { state.feedKinds = []; local.set("feedKinds", []); state.feedOpen.clear(); renderFeed(); }
    else {
      clearSearchQuiet();
      state.day = ""; state.onlyWatch = false; state.onlyFriends = false; state.friendSel = [];  // All films, today, no search (your saved filters stay)
      render();
    }
    window.scrollTo({ top: 0, behavior: "smooth" });
  }
});
const leaveFeed = () => { if (state.page === "feed" && document.visibilityState === "hidden") markFeedSeen(); };
document.addEventListener("visibilitychange", leaveFeed);
window.addEventListener("pagehide", () => { if (state.page === "feed") markFeedSeen(); });

// ---------------------------------------------------------------- film sheet
// ---------------------------------------------------------------- the poster, enlarged
// A bigger version of the poster where the image service allows it (TMDB: w342 -> w780; Cinemateket's: 360x540 -> 900x1350);
// otherwise the one already loaded, shown larger. If an upgraded image fails to load, the next best is tried.
const bigPoster = (url) => String(url).replace("/t/p/w342/", "/t/p/w780/").replace(/([?&])w=\d+&h=\d+/, "$1w=900&h=1350");
function openZoom(id, from) {
  const f = anyFilm(id), dlg = $("zoom");
  if (!f || !f.poster || !from?.querySelector("img")) return;  // no poster image (it failed to load, or there's only the title card)
  const urls = [...new Set([bigPoster(f.poster), f.poster, f.poster2].filter(Boolean))];
  dlg.innerHTML = `<form method="dialog" class="dlg-close zclose"><button class="x" aria-label="Close">×</button></form><img alt="Poster of ${esc(titleOf(f))}">`;
  dlg.setAttribute("aria-label", `Poster of ${titleOf(f)}`);
  const img = dlg.querySelector("img");
  let n = 0;
  img.onerror = () => { if (++n < urls.length) img.src = urls[n]; else dlg.close(); };
  img.src = urls[0];
  dlg.showModal();
}
$("zoom").addEventListener("click", () => $("zoom").close());  // a tap anywhere closes it (Escape and the × do too)
$("zoom").addEventListener("close", () => { $("zoom").innerHTML = ""; });

// A long description is cut to a few lines with "Show more"; the button only appears when something is actually cut.
function fitBlurb() {
  const b = $("film").querySelector(".blurb");
  if (!b) return;
  const p = b.querySelector("p"), btn = b.querySelector("button");
  btn.hidden = !b.classList.contains("open") && p.scrollHeight <= p.clientHeight + 1;
}
window.addEventListener("resize", () => { if ($("film").open) fitBlurb(); });

// "#film/ID" is a film's sheet; "#film/ID/SHOWING" is one showing's page inside it (SHOWING = "time|cinema", encoded).
function hashParts() {
  const m = location.hash.match(/^#film\/([^/?]+)(?:\/([^?]+))?(?:\?(.*))?$/);
  if (!m) return { id: "", show: "", inv: "" };
  const dec = (x) => { try { return decodeURIComponent(x); } catch { return ""; } };  // a broken %-escape is just "nothing"
  const inv = new URLSearchParams(m[3] || "").get("inv") || "";
  return { id: dec(m[1]), show: m[2] ? dec(m[2]) : "", inv: /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(inv) ? inv : "" };
}
const showKey = (s) => `${s.t}|${s.cinema}`;
const showHref = (f, s) => `#film/${encodeURIComponent(f.id)}/${encodeURIComponent(showKey(s))}`;

function findFilm(id) { return state.data.films.find((f) => f.id === id || f.ids.includes(id)); }

// ---------------------------------------------------------------- films not in this region's listings
// A watchlist film (or an old link's film) that this region's data doesn't have: the database resolves its id to the film it is now
// (resolve_films: through old listing ids and merges) with the card the scraper keeps for every film (films.meta). Only what concerns
// this location is shown: never where else it plays or played. It becomes a film object shaped like the programme's, with no showings (`ghost` set), so cards,
// hearts and the film header work as usual. state.ghosts: any id asked for, or a film's own id -> its ghost, or null (no film known).
state.ghosts = new Map();
let ghostsLoading = null, ghostsFailedAt = 0;
const GONE_KEY = "gone", GONE_OPEN = "gone:open";  // its section is shut unless opened (state.collapsed has GONE_OPEN)
function ghostFilm(r) {
  const m = r.meta || {};
  return { id: r.id, ids: [r.id], title: r.title || r.id, alt: "", year: r.year || "", kind: m.kind || "",
    ext: { en: m.en || "", lb: m.lb || "", imdb: r.imdb || "", tmdb: r.tmdb || "", ...(m.lbRating ? { lbRating: m.lbRating } : {}) }, poster: m.poster || "", poster2: "",
    director: m.director || "", runtime: m.runtime || 0, countries: m.countries || [], genres: m.genres || [], blurb: m.blurb || "",
    links: [], series: [], shows: [], status: "", ghost: { last: m.last || {} } };
}
async function loadGhosts(ids) {
  ids = [...new Set(ids)].filter((i) => i && !state.ghosts.has(i)).slice(0, 500);
  if (!sb || !ids.length) return false;
  const { data, error } = await sb.rpc("resolve_films", { ids });
  if (error) { console.error("Looking up films failed:", error.message); ghostsFailedAt = Date.now(); return false; }
  for (const r of data || []) {
    const g = state.ghosts.get(r.id) || ghostFilm(r);
    if (!g.ids.includes(r.asked)) g.ids.push(r.asked);
    state.ghosts.set(r.id, g); state.ghosts.set(r.asked, g);
  }
  for (const i of ids) if (!state.ghosts.has(i)) state.ghosts.set(i, null);
  return true;
}
// Look up the watchlist films this region doesn't list (once each), then redraw the Watchlist tab.
function ensureGhosts() {
  if (!sb || ghostsLoading || Date.now() - ghostsFailedAt < 60000) return;
  const missing = [...state.watchlist].filter((i) => !state.ghosts.has(i) && !findFilm(i));
  if (!missing.length) return;
  ghostsLoading = loadGhosts(missing).then((ok) => { ghostsLoading = null; if (ok && state.onlyWatch && state.page === "films") renderGrid(); });
}
// A film by any id: this region's, else one looked up.
const anyFilm = (id) => findFilm(id) || state.ghosts.get(id) || null;
// Watchlist films with no listing here: the most recently shown here first, then the rest by title.
function goneHere() {
  const out = new Map();
  for (const id of state.watchlist) {
    if (findFilm(id)) continue;
    const g = state.ghosts.get(id);
    if (g && !out.has(g.id) && !findFilm(g.id)) out.set(g.id, g);
  }
  const lastHere = (g) => g.ghost.last[state.region] || "";
  return [...out.values()].sort((a, b) => lastHere(b).localeCompare(lastHere(a)) || titleOf(a).localeCompare(titleOf(b), "nb"));
}
function shortDay(day) {
  const d = asDate(day), year = d.getUTCFullYear();
  return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}${String(year) === localNow().slice(0, 4) ? "" : " " + year}`;
}
// Under its poster: when it was last shown here.
function ghostMeta(g) {
  const here = g.ghost.last[state.region];
  return here ? `Last shown ${esc(shortDay(here))}` : "No showings here";
}
// Where a film with no showings here (no longer listed, or listed with none yet) can be watched in this location's country (table
// watch_options, filled by the programme update with every film's details from TMDB, whose data comes from JustWatch: credited here).
// A film not yet checked (or not matched on TMDB) has no row, and nothing is shown. state.watchOpts: "film|country" -> row, or null (none).
state.watchOpts = new Map();
const WATCH_KINDS = [["stream", "Stream", "subscription"], ["free", "Free", "no cost"], ["ads", "Free", "with ads"], ["rent", "Rent", "pay per view"], ["buy", "Buy", "to keep"]];
const curRegion = () => REGIONS.find((r) => r.key === state.region) || REGIONS[0];
function loadWatchOpts(g) {
  const key = `${g.id}|${curRegion().country}`;
  if (!sb || state.watchOpts.has(key)) return;
  state.watchOpts.set(key, undefined);  // asking
  sb.from("watch_options").select("options,link,checked_at").eq("film_id", g.id).eq("country", curRegion().country).maybeSingle()
    .then(({ data, error }) => {
      if (error) { console.error("Loading where to watch failed:", error.message); state.watchOpts.delete(key); return; }
      state.watchOpts.set(key, data || null);
      if ($("film").open && anyFilm(hashParts().id)?.id === g.id) refreshSheet();  // the sheet still shows this film: redraw it
    });
}
// Laid out like the showings: one day-style row per kind, each service a stub (its logo and name) that opens all the options.
function watchHtml(g) {
  const row = state.watchOpts.get(`${g.id}|${curRegion().country}`);
  if (!row) return "";  // not checked, or still loading
  const link = safeUrl(row.link);
  const stub = (p) => `<${link ? `a href="${esc(link)}" target="_blank" rel="noopener"` : "span"} class="stub wostub">${p.logo
    ? `<img src="https://image.tmdb.org/t/p/w92${esc(p.logo)}" alt="" loading="lazy" onerror="this.remove()">` : ""}<span class="t">${esc(p.name)}</span></${link ? "a" : "span"}>`;
  const rows = WATCH_KINDS.filter(([k]) => row.options?.[k]?.length)
    .map(([k, label, sub]) => `<div class="day worow"><h4>${label}<small>${sub}</small></h4><div class="stubs">${row.options[k].map(stub).join("")}</div></div>`).join("");
  // Nothing yet, but a digital release ahead (usually to rent or buy first; streaming tends to come later).
  const digital = !rows && row.options?.digital > localNow().slice(0, 10) ? row.options.digital : "";
  // Only when there's something to act on: nothing to watch and no date says nothing (it's obvious for a film not out yet).
  if (!rows && !digital) return "";
  return `<section class="watchopts" aria-labelledby="woTitle"><h3 id="woTitle">Watch at home</h3>${rows
    || `<p class="wonone">Not available yet. Digital release: ${esc(shortDay(digital))}, usually to rent or buy first.</p>`}
    <p class="wofoot">${rows && link ? `<a href="${esc(link)}" target="_blank" rel="noopener">All options and prices ↗</a> · ` : ""}Data from <a href="https://www.justwatch.com" target="_blank" rel="noopener">JustWatch</a></p></section>`;
}
// The film sheet of a film this region doesn't list.
function openGhost(id) {
  const g = state.ghosts.get(id);
  if (g === undefined) {  // not looked up yet: ask, then open it if the link is still the one showing
    loadGhosts([id]).then((ok) => { if (ok && state.ghosts.has(id) && hashParts().id === id) openGhost(id); });
    return;
  }
  if (!g) return;  // no film is known by that id
  if (findFilm(g.id)) { openFilm(g.id); return; }
  const dlg = $("film");
  const here = g.ghost.last[state.region];
  const note = `No showings in ${esc(state.data.location)} right now.${here ? ` Last shown here ${esc(shortDay(here))}.` : ""}`
    + (isWatched(g) ? ` It's on your watchlist, so you'll see it marked as new if it ${here ? "comes back" : `comes to ${esc(state.data.location)}`}.` : "");
  setSheet(dlg, `<form method="dialog" class="dlg-close"><button class="x" aria-label="Close">×</button></form>
    ${filmHead(g)}
    <div class="days ghostnote"><p>${note}</p>${watchHtml(g)}</div>
    <form method="dialog" class="sheetbar"><button class="btn ghost">Close</button></form>`);
  if (!dlg.open) { dlg.showModal(); dlg.scrollTop = 0; dlg.setAttribute("tabindex", "-1"); dlg.focus({ preventScroll: true }); }
  fitBlurb();
  loadWatchOpts(g);
}

// The tags a showing's stub shows. "Norsk tekst" is left out: nearly every Oslo showing has it.
const showTags = (s) => [...s.tags.filter((t) => t !== "Norsk tekst" && t !== "Kinoklubben"), s.dub ? "Dubbed" : ""].filter(Boolean);  // the price mark says Kinoklubb's
const tagKey = (t) => t.toLowerCase();  // Filmweb spells some tags several ways ("MIRAGE", "Mirage")
const hasTag = (s, k) => showTags(s).some((t) => tagKey(t) === k);

// Format tags worth filtering a film's showings by: those on some of its showings but not all, most common first,
// each under its most used spelling. A picked tag stays even if it no longer narrows anything, so it can be unpicked.
function sheetTagList(all) {
  const by = new Map();
  for (const s of all) for (const t of new Set(showTags(s))) {
    const k = tagKey(t), e = by.get(k) || { k, n: 0, spell: {} };
    e.n++; e.spell[t] = (e.spell[t] || 0) + 1; by.set(k, e);
  }
  return [...by.values()].filter((e) => e.n < all.length || state.sheetTags.has(e.k))
    .map((e) => ({ ...e, label: Object.entries(e.spell).sort((a, b) => b[1] - a[1])[0][0] }))
    .sort((a, b) => b.n - a.n || a.label.localeCompare(b.label));
}

const MEAL_TAG = "Meal + film";  // dinner/brunch packages (Sommerro, sometimes Vega): priced far above a cinema ticket

// Who is going to a showing, for its button in the film's list: you (a green check) and friends who told friends (their initials).
function stubGoers(f, s) {
  const id = planId(f, s), ids = planIds(f, s), you = !!plans[id]?.going, fr = friendPlansHere().filter((r) => ids.includes(r.showing_id));
  if (!you && !fr.length) return "";
  const dots = fr.slice(0, 2).map((r) => `<span class="fdot" style="--h:${friendHue(r.friend_id)}">${esc(initialsOf(r.name))}</span>`).join("") + (fr.length > 2 ? `<span class="fdot more">+${fr.length - 2}</span>` : "");
  const label = [you ? "You're going" : "", fr.length ? `${nameList(fr.map((r) => shortName(r.name)))} ${fr.length > 1 ? "are" : "is"} going` : ""].filter(Boolean).join(". ");
  return `<span class="sgoers" role="img" aria-label="${esc(label)}" title="${esc(label)}">${you ? '<span class="sgo-you">✓</span>' : ""}${dots}</span>`;
}
function stubHtml(s, f) {
  const screen = s.screen && s.screen !== s.cinema ? s.screen.replace(s.cinema, "").trim() : "";
  const tags = showTags(s);
  const inner = `<span class="trow"><span class="t">${hhmm(s.t)}</span>${priceMarkHtml(s)}</span><span class="c">${esc(s.cinema)}${screen ? ` · ${esc(screen)}` : ""}</span>`
    + (tags.length ? `<span class="tg">${esc(tags.map((t) => (t === MEAL_TAG ? "🍽 " : "") + t).join(" · "))}</span>` : "")
    + (priceNeeds(s) ? `<span class="need">* with ${esc(priceNeeds(s))}</span>` : "")
    + (s.note ? `<span class="nt">${esc(s.note)}</span>` : "")
    + (!s.ticket ? `<span class="c">${esc(s.status || "Not on sale yet")}</span>` : "");
  return `<a class="stub${s.ticket ? "" : " nosale"}${planOf(f, s)?.going ? " going" : ""}" href="${showHref(f, s)}">${inner}${stubGoers(f, s)}</a>`;
}

// Letterboxd / IMDb / RT / Metacritic links. A direct link only when the scraper matched the film
// confidently (scraper/external.py); otherwise a Letterboxd search, which can't point at the wrong film.
// The Letterboxd link is always at the top, with the rating when there is one; the cinema listing's own links (Filmweb, ...)
// go in the "more" menu.
// Letterboxd's own logos: the white-circle decal for light mode (site/icons/letterboxd.svg) and the dark-circle one for dark mode
// (site/icons/letterboxd-dark.svg); the pill takes its colour from whichever is showing.
const LB_MARK = `<img class="lbmark lb-light" src="icons/letterboxd.svg" alt="" width="32" height="32" onerror="this.remove()"><img class="lbmark lb-dark" src="icons/letterboxd-dark.svg" alt="" width="32" height="32" onerror="this.remove()">`;
const STAR = `<svg class="lbstar" width="12" height="12" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2.5l2.9 6.1 6.6.8-4.9 4.6 1.3 6.6L12 17.3 6.1 20.6l1.3-6.6L2.5 9.4l6.6-.8z" fill="currentColor"/></svg>`;
function extLinks(f) {
  const x = f.ext || {};
  const lb = x.lb ? `https://letterboxd.com/film/${encodeURIComponent(x.lb)}/`
    : x.imdb ? `https://letterboxd.com/imdb/${x.imdb}/` : x.tmdb ? `https://letterboxd.com/tmdb/${x.tmdb}/` : "";
  const rated = !!(lb && x.lbRating);
  // The film's own Letterboxd page whenever we know it exactly (its slug, or its IMDb/TMDB id, which Letterboxd resolves), with the
  // rating if there is one. Only a film we know nothing about gets a Letterboxd search (its original title, plus the year).
  const url = lb || `https://letterboxd.com/search/films/${encodeURIComponent((f.alt || f.title) + (f.year ? " " + f.year : ""))}/`;
  const label = rated ? `<b>${x.lbRating.toFixed(1)}${STAR}</b>` : `<span>${lb ? '<span class="lbw">Letterboxd</span>' : "Search"}<i class="sa" aria-hidden="true"> ↗</i></span>`;
  return {
    top: `<a class="rate lbpill" href="${esc(url)}" target="_blank" rel="noopener" title="${rated ? "Letterboxd rating" : lb ? "This film on Letterboxd" : "Search Letterboxd for this film"}" aria-label="${rated ? `Letterboxd rating ${x.lbRating.toFixed(1)}` : lb ? "This film on Letterboxd" : "Search Letterboxd for this film"}">${LB_MARK}${label}</a>`,
    menu: f.links.map((l) => `<a role="menuitem" href="${esc(l.url)}" target="_blank" rel="noopener"><span class="mi">${linkIcon}</span>${esc(l.label)} ↗</a>`).join(""),
  };
}

// The film's header (poster, title, details, actions): the film sheet and a showing's page both start with this, so they match.
// Redrawing the sheet keeps the poster image that is already loaded, so it doesn't blink on every tap.
// Going between a film and one of its showings slides what's under the header, forwards or back.
function setSheet(dlg, html) {
  const old = dlg.querySelector(".fhead img"), view = () => dlg.querySelector(".showpage") ? "show" : dlg.querySelector(".days") ? "film" : "";
  const title = () => dlg.querySelector("#filmTitle")?.textContent, was = dlg.open ? view() : "", wasTitle = title();
  dlg.innerHTML = `<div class="sgrab" aria-hidden="true"><i></i><i></i><i></i></div>${html}`;
  if (was && view() && was !== view() && title() === wasTitle)
    dlg.querySelector(".showpage, .days").classList.add(view() === "show" ? "slide-on" : "slide-back");
  const fresh = dlg.querySelector(".fhead img");
  if (old && fresh && old.src === fresh.src && old.complete && old.naturalWidth) fresh.replaceWith(old);
}
function filmHead(f) {
  const meta = [KIND_BADGE[f.kind], f.year, f.runtime ? `${f.runtime} min` : "", f.director ? `Directed by ${f.director}` : "", f.countries.slice(0, 3).join(", "), f.genres.slice(0, 3).join(", ")].filter(Boolean).join(" · ");
  const on = isWatched(f), info = isNew(f) ? `<span class="badge new">${f.status === "on_sale" ? "New on sale" : "Newly announced"}</span>` : "", ext = extLinks(f);
  return `<div class="fhead">${f.poster ? `<button type="button" class="pzoom" data-zoom="${esc(f.id)}" aria-label="Enlarge the poster of ${esc(titleOf(f))}">${posterHtml(f)}</button>` : posterHtml(f)}<div class="ftext">
      ${info ? `<div class="badges">${info}</div>` : ""}
      <h2 id="filmTitle">${esc(titleOf(f))}</h2>
      ${otherTitles(f).length ? `<div class="alt">${esc(otherTitles(f).join(" · "))}</div>` : ""}
      <div class="meta">${esc(meta)}</div>
    <div class="fmore">
      <div class="actions">${ext.top}
        <button class="btn wl${on ? " on" : ""}" data-star="${esc(f.id)}" aria-pressed="${on}">${heart(on)}<span class="wll">${on ? "On watchlist" : "Watchlist"}</span></button>
        ${f.ghost ? "" : `<div class="dd"><button class="btn ghost icon" aria-haspopup="menu" aria-expanded="false" aria-controls="sheetMoreMenu" data-sheetmenu="sheetMoreMenu" aria-label="More" title="More">${moreIcon}</button>
          <div class="menu right" id="sheetMoreMenu" role="menu" hidden><button role="menuitem" data-share="${esc(f.id)}"><span class="mi">${canShare ? shareIcon : linkIcon}</span>${canShare ? "Share this film" : "Copy link to this film"}</button><a role="menuitem" href="${esc(googleUrl(f))}" target="_blank" rel="noopener"><span class="mi">${searchIcon}</span>Google search ↗</a>${ext.menu}${ext.menu ? '<div class="menusep"></div>' : ""}<button role="menuitem" data-hide="${esc(f.id)}"><span class="mi">${isHidden(f) ? eyeOn : eyeOff}</span>${isHidden(f) ? "Show this film again" : "Hide this film"}</button></div></div>`}
      </div>
      ${friendsOn(f).length ? `<div class="friendline">${friendsStack(f)}<span>${esc(friendsLine(friendsOn(f)))}</span></div>` : ""}
    </div>
    </div>
    ${f.blurb ? `<div class="blurb${state.blurbOpen === f.id ? " open" : ""}"><p id="blurbText">${esc(f.blurb)}</p><button type="button" class="linkbtn" data-blurb="${esc(f.id)}" aria-controls="blurbText" aria-expanded="${state.blurbOpen === f.id}" hidden>${state.blurbOpen === f.id ? "Show less" : "Show more"}</button></div>` : ""}</div>`;
}

function openFilm(id) {
  const f = findFilm(id);
  if (!f) { openGhost(id); return; }
  const dlg = $("film"), now = localNow(), today = now.slice(0, 10);
  const hp = hashParts();
  // The party is read through a token: the invite link's, your own plan's, or (after you've said you're not going) the one you joined through.
  const showIds = hp.show ? planIds(f, { id: f.shows.find((x) => showKey(x) === hp.show)?.id, t: hp.show.split("|")[0], cinema: hp.show.slice(hp.show.indexOf("|") + 1) }) : [];
  const partyTok = hp.inv || showIds.map((i) => plans[i]?.inv || joinedVia[i]).find(Boolean) || "";
  if (partyTok && state.inviteLoading !== partyTok && !(state.invite?.token === partyTok && Date.now() - state.invite.at < 15000)) loadInvite(partyTok);
  if (hp.show && state.friendPlansAt === 0 && state.user) loadFriendPlans();
  const sh = hp.show && showFor(f, hp.show);
  if (sh) { showingPage(f, sh, dlg); return; }
  const picked = dayMode() && chosenDay(today) !== today ? chosenDay(today) : "";  // the day picked
  const all = f.shows.filter((s) => s.t >= now);
  // Only one showing: open straight on its page (the address says which showing, so going and inviting work as usual).
  if (all.length === 1 && !hp.show) {
    history.replaceState(null, "", location.pathname + location.search + showHref(f, all[0]));
    showingPage(f, all[0], dlg);
    return;
  }
  // Opened while a day is picked on the main page: list that day (if the film plays then), otherwise all days.
  if (!dlg.open) state.sheetDay = dayMode() && pickedDay(today) && all.some((s) => s.t.startsWith(pickedDay(today))) ? pickedDay(today) : "";
  const filtered = state.showAll ? all : all.filter((s) => showMatches(s, now));
  const atCinemas = state.sheetCinemas.size ? filtered.filter((s) => state.sheetCinemas.has(s.cinema)) : filtered;
  // The Cheap toggle is offered where there's something to pick: some showings cheap, some not (as for the poster's mark).
  const ordinary = filtered.filter((s) => !isBaby(s));
  const canCheap = ordinary.some(isCheap) && !ordinary.every(isCheap);
  const atPicked = canCheap && state.sheetCheap ? atCinemas.filter(isCheap) : atCinemas;
  const withTags = (keys) => atPicked.filter((s) => keys.every((k) => hasTag(s, k)));
  const shown = withTags([...state.sheetTags]);  // picked tags all apply: "IMAX" + "Engelsk tekst" = IMAX with English subtitles
  const listed = state.sheetDay ? shown.filter((s) => s.t.startsWith(state.sheetDay)) : shown;
  const hidden = all.length - filtered.length;
  const byDay = {};
  for (const s of listed) (byDay[s.t.slice(0, 10)] ||= []).push(s);
  const meta = [KIND_BADGE[f.kind], f.year, f.runtime ? `${f.runtime} min` : "", f.director ? `Directed by ${f.director}` : "", f.countries.slice(0, 3).join(", "), f.genres.slice(0, 3).join(", ")].filter(Boolean).join(" · ");
  const on = isWatched(f);
  const days = Object.entries(byDay).map(([day, shows]) => `
    <div class="day${day === today ? " today" : ""}${day === picked ? " picked" : ""}"><h4>${dayLabel(day + "T00:00")}</h4>
    <div class="stubs">${shows.map((s) => stubHtml(s, f)).join("")}</div></div>`).join("");
  let empty = "";
  // No showings here: before its cinema premiere (or announced without a date), the date and what's to come; otherwise only that
  // there are none now (a cinema premiere that has passed says nothing any more).
  const ahead = !!f.premiere && f.premiere.slice(0, 10) >= today;
  if (!all.length && f.scope === "Canada" && ahead) empty = `<p class="hiddenNote">Opens in Canadian cinemas ${dayLabel(f.premiere)}. No ${esc(state.data.location)} cinema has scheduled it yet; it moves to On sale as soon as one lists showtimes.${on ? "" : " Add it to your watchlist to have it highlighted then."}</p>`;
  else if (!all.length && (ahead || !f.premiere)) empty = `<p class="hiddenNote">${ahead ? `Cinema premiere ${dayLabel(f.premiere)}${f.premiereConfirmed ? "" : " (not confirmed)"}. ` : ""}No showings announced in ${esc(state.data.location)} yet.${on ? " You'll see it marked as new when tickets go on sale." : " Add it to your watchlist to have it highlighted when tickets go on sale."}</p>`;
  else if (!all.length) empty = `<p class="hiddenNote">No showings in ${esc(state.data.location)} right now.${on ? " You'll see it marked as new when tickets go on sale." : " Add it to your watchlist to have it highlighted when tickets go on sale."}</p>`;
  if (all.length && !listed.length && (state.sheetCinemas.size || state.sheetTags.size || state.sheetDay || (canCheap && state.sheetCheap))) empty = `<p class="hiddenNote">No showings match what you picked. <button class="linkbtn" data-sheetclear="1">Show all</button></p>`;
  const hiddenNote = hidden ? `<p class="hiddenNote">${hidden} showing${hidden > 1 ? "s" : ""} hidden by your filters. <button class="linkbtn" data-showall="1">Show all</button></p>`
    : state.showAll && all.some((s) => !showMatches(s, now)) ? `<p class="hiddenNote"><button class="linkbtn" data-showall="0">Apply my filters</button></p>` : "";
  // Badges that only describe the film; under the poster, the menus and day strip that narrow its showings.
  const info = isNew(f) ? `<span class="badge new">${f.status === "on_sale" ? "New on sale" : "Newly announced"}</span>` : "";
  const ext = extLinks(f), picks = sheetPicks(all, shown, withTags, today, canCheap);
  const stripAt = dlg.open ? dlg.querySelector(".dstrip")?.scrollLeft : undefined;  // re-rendering: keep the strip where it was
  setSheet(dlg, `<form method="dialog" class="dlg-close"><button class="x" aria-label="Close">×</button></form>
    ${filmHead(f)}
    ${comingUpHtml(f)}
    ${picks.menus || picks.strip ? `<div class="showings">${picks.menus ? `<div class="showhead">${picks.menus}</div>` : ""}${picks.strip}</div>` : ""}
    <div class="days">${days}${hiddenNote}${empty}${all.length ? "" : watchHtml(f)}</div>
    <form method="dialog" class="sheetbar"><button class="btn ghost">Close</button></form>`);
  if (!dlg.open) { dlg.showModal(); dlg.scrollTop = 0; dlg.setAttribute("tabindex", "-1"); dlg.focus({ preventScroll: true }); }  // focus the sheet, not the ×, so no ring on it
  fitBlurb();
  if (!all.length) loadWatchOpts(f);  // no showings here: where to watch it instead
  const strip = dlg.querySelector(".dstrip"), dayOn = strip?.querySelector('[aria-pressed="true"]');
  if (!strip) return;
  // Just opened: the picked day in view (centred), only if it's off the end, so "All days" stays visible when it can.
  if (stripAt !== undefined) strip.scrollLeft = stripAt;
  else if (dayOn && dayOn.offsetLeft + dayOn.offsetWidth > strip.clientWidth) strip.scrollLeft = dayOn.offsetLeft - (strip.clientWidth - dayOn.offsetWidth) / 2;
  fitDayStrip(strip);
  strip.addEventListener("scroll", () => fitDayStrip(strip), { passive: true });
}

// ---------------------------------------------------------------- a showing's own page
// Plans: what you've said about a showing, kept on this device and, when signed in (or a guest), in your account (table `plans`).
// Keyed by the showing's id (s.id, made by the scraper; the database's showings table has the same ids).
// {going, tell, seats, inv, via, party, gone, replacedBy, ...a copy of the showing so it still shows if the schedule drops it: film, title,
// cinema, time, region, ticket}. gone / replacedBy come from the database: the cinema no longer lists it / the showing that took its place.
// tell: shown to your friends (Feed, Coming up, the film's showings) or only to the people going with you (the party); see tellSwitch().
// inv is the plan's private invite token and party its party: both are made by the server (save_plan), never here.
const plans = local.get("plans", {});
if (!local.get("plansV2", false)) { for (const p of Object.values(plans)) delete p.inv; local.set("plansV2", true); }  // tokens used to be made here; the server's are the real ones
const planDirty = new Set(local.get("planDirty", []));  // plans changed here and not yet saved to the account
const savedAt = {};  // when each plan was last saved from here (a load that started before must not delete it)
const joinedVia = local.get("joinedVia", {});  // showing -> the invite token you joined through, kept after you leave so you can still see who is going
const planV = {};  // how many times each plan was edited in this page (a save only clears the mark if nothing changed meanwhile)
const planUser = () => state.user || state.guest;  // signed in, or a guest (anonymous account)
const friendPlansHere = () => state.friendPlansAll.filter((r) => r.region === state.region);  // friends' plans in the location being shown
const safeUrl = (u) => (/^https?:\/\//i.test(u || "") ? u : "");  // only web links: never a javascript: URL
// A showing's plan id is "<film id>|<time>|<cinema>". A film's id can change (ids became stable and shared across regions), so a plan
// or a friend's plan saved under one of the film's other ids (f.ids) still belongs to the showing.
const planIds = (f, s) => [...new Set([s.id, ...f.ids.map((i) => `${i}|${showKey(s)}`)].filter(Boolean))];
const planId = (f, s) => planIds(f, s).find((id) => plans[id]) || s.id || `${f.id}|${showKey(s)}`;
const planOf = (f, s) => plans[planId(f, s)];
function setPlan(f, s, patch) {
  const id = planId(f, s), next = patch === null ? null : { ...(plans[id] || {}), ...patch, film: f.id, title: titleOf(f), cinema: s.cinema, t: s.t, region: state.region, ticket: safeUrl(s.ticket) };
  if (next) plans[id] = next; else delete plans[id];
  local.set("plans", plans);
  planDirty.add(id); planV[id] = (planV[id] || 0) + 1; local.set("planDirty", [...planDirty]);
  syncPlansSoon();
  if (state.page === "films") renderComing();
}
let planTimer = 0, planRetry = 0, syncChain = Promise.resolve();
const syncPlansSoon = () => { clearTimeout(planTimer); planTimer = setTimeout(syncPlans, 700); };  // typing seats saves once you pause
// The server takes only the showing, the seats and the invite joined through: the showing's details and ticket link are its own.
const planArgs = (id, p) => ({ p_showing_id: id, p_seats: p.seats || null, p_joined_via: p.via || null, p_tell: p.tell !== false });
// Save what changed here: plans that exist are written, plans that were retracted are deleted. One run at a time; a plan that
// fails is skipped (the rest still save) and everything left is tried again shortly.
function syncPlans() { syncChain = syncChain.then(runSync, runSync); return syncChain; }
async function runSync() {
  const me = planUser();
  if (!me || !sb || !planDirty.size) return;
  let failed = false;
  for (let id of [...planDirty]) {
    const p = plans[id], v = planV[id] || 0;
    let error, res;
    if (p) ({ data: res, error } = await sb.rpc("save_plan", planArgs(id, p)));
    else ({ error } = await sb.from("plans").delete().eq("user_id", me.id).eq("showing_id", id));
    if (error && /^(22|23)/.test(error.code || "")) {  // refused for good (a gone or unknown showing, a value too long): trying again won't help
      console.error("A plan was refused:", error.message); planDirty.delete(id);
      if (p && !p.inv) { delete plans[id]; toast(error.code === "22023" ? "That showing is no longer listed, so you can't join it." : "Couldn't save that: the showing isn't known."); refreshSheet(); }
      continue;
    }
    if (error) { console.error("Saving a plan failed:", error.message); failed = true; continue; }
    let tok = res?.token;
    if (p && res?.showing_id && res.showing_id !== id && plans[id]) {  // saved under an older id: the server's id is the showing's
      plans[res.showing_id] = plans[id]; delete plans[id];
      if ((planV[id] || 0) === v) planDirty.delete(id);
      id = res.showing_id;
    }
    if (p && tok && plans[id]) {
      plans[id].inv = tok; savedAt[id] = Date.now();
      const hp = hashParts();
      if ($("film").open && hp.show && findFilm(hp.id)?.ids.some((i) => `${i}|${hp.show}` === id)) loadInvite(tok, true);  // you went, or changed your seats: the party may have changed
    }
    if ((planV[id] || 0) === v) planDirty.delete(id);  // edited again while saving: stays marked for the next round
  }
  local.set("plans", plans); local.set("planDirty", [...planDirty]);
  clearTimeout(planRetry);
  if (planDirty.size) planRetry = setTimeout(syncPlans, failed ? 20000 : 700);
}
// Signing out, or into a different account, leaves nothing of the last person's plans behind on this device.
function clearPlansState() {
  for (const k of Object.keys(plans)) delete plans[k];
  planDirty.clear(); state.friendPlansAll = []; state.friendPlansAt = 0; state.invite = null; state.goOpen = ""; state.goDraft = null; clearTimeout(planRetry); clearTimeout(planTimer);
  local.set("plans", {}); local.set("planDirty", []); local.set("plansFor", "");
  for (const k of Object.keys(joinedVia)) delete joinedVia[k]; local.set("joinedVia", {});
}
// On sign-in: send this device's unsaved changes, then take the account's plans. The first time an account is used on this device,
// plans made here before signing in are added to it; after that the account is the truth (a plan retracted on another device goes here too).
async function loadPlans() {
  const me = planUser();
  if (!me || !sb) return;
  await syncPlans();
  if (planUser()?.id !== me.id) return;
  const t0 = Date.now();
  const { data, error } = await sb.from("plans").select("showing_id,tell_friends,seats,invite_token,joined_via,party,showing:showings(film_id,title,cinema,starts,region,ticket,gone_at,replaced_by)").eq("user_id", me.id);
  if (planUser()?.id !== me.id) return;  // signed out (or into another account) while loading: this belongs to nobody here any more
  if (error) { console.error("Loading plans failed:", error.message); return; }
  const remote = new Map(data.map((r) => [r.showing_id, r]));
  const firstHere = local.get("plansFor", "") !== me.id;
  for (const [id, r] of remote) if (!planDirty.has(id)) { const sh = r.showing || {}; plans[id] = { going: true, inv: r.invite_token, via: r.joined_via || undefined, party: r.party || undefined, tell: r.tell_friends, seats: r.seats || "", film: sh.film_id, title: sh.title, cinema: sh.cinema, t: sh.starts, region: sh.region, ticket: safeUrl(sh.ticket), gone: !!sh.gone_at, replacedBy: sh.replaced_by || undefined }; }
  // (a plan made here for a showing that has since played isn't sent: finished showings aren't kept, so it would be refused)
  for (const id of Object.keys(plans)) if (!remote.has(id) && !planDirty.has(id) && !((savedAt[id] || 0) >= t0)) { if (firstHere && !(plans[id].t && plans[id].t < localNow())) { planDirty.add(id); planV[id] = (planV[id] || 0) + 1; } else delete plans[id]; }
  local.set("plans", plans); local.set("planDirty", [...planDirty]); local.set("plansFor", me.id);
  await syncPlans();
  if (state.page === "feed") renderFeed(); else renderComing();
  renderNav();
  refreshSheet();
}
// Redraw the open film sheet, unless someone is typing in it (that would take the box away from them).
function refreshSheet() {
  const a = document.activeElement;
  if ($("film").open && location.hash.startsWith("#film/") && !($("film").contains(a) && a.matches("input"))) openFilm(hashParts().id);
}
const myName = () => state.profile?.display_name || local.get("guestName", "");
const showUrl = (f, s) => location.origin + location.pathname + (state.region === "oslo" ? "" : `?r=${encodeURIComponent(state.region)}`) + showHref(f, s);
// A showing from the schedule, or (for an invite link to one the schedule no longer has) rebuilt from the copy the plan kept.
function showFor(f, key) {
  const real = f?.shows.find((x) => showKey(x) === key);
  if (real || !f) return real || null;
  const r = state.invite?.rows[0];
  if (r && f.ids.includes(r.film_id) && `${r.starts}|${r.cinema}` === key) return { id: r.showing_id, t: r.starts, cinema: r.cinema, ticket: safeUrl(r.ticket), tags: [], screen: "", status: "No longer listed", gone: true };
  // Your own plan for a showing the schedule no longer has
  const [id, p] = Object.entries(plans).find(([i, p]) => p.going && `${p.t}|${p.cinema}` === key && f.ids.includes(p.film || i.split("|")[0])) || [];
  return p ? { id, t: p.t, cinema: p.cinema, ticket: safeUrl(p.ticket), tags: [], screen: "", status: "No longer listed", gone: true } : null;
}
// Everyone you can see is going to this showing, as {name, seats, me}: you, then your party (everyone connected through invite links),
// then friends who told friends.
function peopleOf(f, s, plan, name) {
  const id = planId(f, s);
  const out = plan?.going ? [{ name: name || "You", seats: plan.seats || "", me: true }] : [];
  const ids = planIds(f, s), friendRows = friendPlansHere().filter((r) => ids.includes(r.showing_id));
  // The party (an invite link, or your own plan's): everyone but you, and but your friends (their rows come from friends_plans, with
  // their real names) when we have those rows.
  for (const r of state.invite?.rows || []) if (f.ids.includes(r.film_id) && `${r.starts}|${r.cinema}` === showKey(s) && !r.is_me && !(r.is_friend && friendRows.length)) out.push({ name: r.name, seats: r.seats || "", me: false });
  for (const r of friendRows) out.push({ name: r.name, seats: r.seats || "", me: false });
  // Everyone else: by row, then seat; people with no seats come last, alphabetically. (You stay first, as your own line.)
  const num = (s) => { const m = String(s || "").match(/\d+/); return m ? +m[0] : Infinity; };
  const key = (p) => { const { row, seats } = seatParts(p.seats); return { has: !!(row || seats), row: row ? (/^\d+$/.test(row) ? +row : Infinity) : Infinity, rowTxt: row.toLowerCase(), seat: num(seats) }; };
  const mine1 = out.filter((p) => p.me), rest = out.filter((p) => !p.me).sort((a, b) => {
    const x = key(a), y = key(b);
    if (x.has !== y.has) return x.has ? -1 : 1;
    if (x.has) return x.row - y.row || x.rowTxt.localeCompare(y.rowTxt) || x.seat - y.seat || a.name.localeCompare(b.name);
    return a.name.localeCompare(b.name);
  });
  return [...mine1, ...rest];
}
// Seats are kept as "row|seats" ("4|7–9"); older free text without the bar is just shown as the seats.
const seatParts = (v) => { const s = String(v || ""); const [a, b] = s.includes("|") ? s.split("|") : ["", s]; return { row: (a || "").trim(), seats: (b || "").trim() }; };
// "Seat" for one number, "Seats" when there are two or more ("7-9", "7, 8", "7 8").
const seatWord = (seats) => ((String(seats || "").match(/\d+/g) || []).length > 1 ? "Seats" : "Seat");
const PENCIL = `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/></svg>`;
// Seats as a quiet line under the person's name: "Row 4 · Seats 7–9".
const seatSub = (v) => { const { row, seats } = seatParts(v); return [row ? `Row ${row}` : "", seats ? `${seatWord(seats)} ${seats}` : ""].filter(Boolean).join(" · "); };
function seatLabel(v) {
  const { row, seats } = seatParts(v);
  return [row ? `Row ${row}` : "", seats ? `Seats ${seats}` : ""].filter(Boolean).join(", ");
}
const AVATARS = ["#5b2d86", "#8a6a2f", "#2f7a5a", "#a3213a", "#2b6cb0", "#b45309"];
const avatarColor = (n) => AVATARS[[...n].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7) % AVATARS.length];

// Show in friends' feeds: Yes, your friends see it (Feed, Coming up, the film's showings, the daily email); No, only people who open this
// showing see it (through an invite link, or friends who go too and so join your group). One line under it says which.
const TELL_HINT = { on: "Shows in their Feed.", off: "Hidden from their Feed." };
const ICON_FRIENDS = `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="9" cy="8" r="3.5"/><path d="M2.5 20c.8-3.6 3.4-5.5 6.5-5.5s5.7 1.9 6.5 5.5"/><circle cx="17" cy="9" r="2.8"/><path d="M17 14.5c2.4 0 4.2 1.5 4.8 4.5"/></svg>`;
const ICON_LOCK = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7.5a4 4 0 0 1 8 0V11"/></svg>`;
// One setting in the plan box: its label with a quiet line under it at the left, its control at the right.
const boxRow = (label, hint, control, cls = "") => `<div class="brow ${cls}"><span class="bl"><span class="blab">${label}</span><small class="bhint">${hint}</small></span>${control}</div>`;
const tellSwitch = (tell) => boxRow("Show in friends' feeds", tell ? TELL_HINT.on : TELL_HINT.off, `<span class="segc" role="radiogroup" aria-label="Show in friends' feeds">
  <label class="yes"><input type="radio" name="tell" value="1" data-tell="1"${tell ? " checked" : ""}>${ICON_FRIENDS}Yes</label>
  <label class="no"><input type="radio" name="tell" value="0" data-tell="1"${tell ? "" : " checked"}>${ICON_LOCK}No</label></span>`, "tellbox");
const toldNow = () => $("film").querySelector("[data-tell]:checked")?.value !== "0";

// Your plan in one box: who can see it (anyone who opens the showing; signed in, you also choose whether it's in your friends' feeds:
// guests have no friends), seats, then Cancel / Save (once going also Not going). Nothing is saved until Save.
// What's typed or chosen in an open box is kept in state.goDraft, so a redraw (friends' plans arriving, coming back to the tab) puts it back.
function planBox(id, plan, editing, head = "") {
  const d = state.goDraft?.id === id ? state.goDraft : null;
  const { row, seats } = d || seatParts(plan?.seats);
  const tell = d?.tell ?? (editing ? plan?.tell !== false : local.get("goTell", true));
  return `<div class="gochoose${editing ? " editing" : ""}">${head}
    ${state.user ? tellSwitch(tell) : ""}
    ${boxRow("Seats", "Optional", `<span class="seatedit"><label class="sfield"><span>Row</span><input class="seatinp" data-pre="row" value="${esc(row)}" placeholder="4" maxlength="4" inputmode="numeric"></label><label class="sfield"><span>Seat(s)</span><input class="seatinp wide" data-pre="seats" value="${esc(seats)}" placeholder="7-9" maxlength="22"></label></span>`)}
    <div class="gobar">${editing ? `<button class="linkbtn leave" data-going="1">Not going</button><span class="sp"></span>` : ""}<button class="pbtn sm" data-gocancel="1">Cancel</button><button class="gopill" data-goconfirm="1">Save</button></div></div>`;
}

function showingPage(f, s, dlg) {
  const plan = planOf(f, s), day = s.t.slice(0, 10), d = asDate(day);
  const screen = s.screen && s.screen !== s.cinema ? s.screen.replace(s.cinema, "").trim() : "";
  const hall = /^\d+$/.test(screen) ? `Screen ${screen}` : screen, tags = showTags(s).join(" · ");
  const sub = [esc(hall), tags ? `<span class="tg">${esc(tags)}</span>` : ""].filter(Boolean).join(" · ");
  const name = myName(), on = !!plan?.going;
  const more = f.shows.some((x) => x !== s && x.t >= localNow());  // other showings to go back to
  let mine;
  const buy = safeUrl(s.ticket) ? `<a class="tkbtn" href="${esc(safeUrl(s.ticket))}" target="_blank" rel="noopener">Tickets ↗</a>` : `<span class="tkbtn off">${esc(s.status || "Not on sale yet")}</span>`;
  const people = peopleOf(f, s, plan, name);
  const editing = on && state.goOpen === planId(f, s);
  const goBtn = `<button class="gopill" data-going="1">I'm going</button>`;
  const row = (p) => {
    const sub = p.seats ? seatSub(p.seats) : "";
    const who = `<span class="pwho"><span class="pname">${esc(p.name)}</span>${sub ? `<span class="psub">${esc(sub)}</span>` : ""}</span>`;
    // You, once going: a row like everyone else's, marked "You" with a ring round your circle, then whether it's in your friends'
    // feeds and an Edit at the right; tapping it anywhere opens the plan box in its place.
    if (p.me) return `<button class="mytile" data-goedit="1"><span class="prow2 me"><span class="av" style="background:${avatarColor(p.name)}">${esc(p.name[0].toUpperCase())}</span><span class="pwho"><span class="pname">${esc(p.name)}${p.name === "You" ? "" : ` <span class="youtag">You</span>`}</span>${sub ? `<span class="psub">${esc(sub)}</span>` : ""}</span><span class="edit">${PENCIL}Edit</span></span>
      <span class="mfoot"><span class="vis">${!state.user ? "" : plan?.tell !== false ? ICON_FRIENDS : ICON_LOCK}<span>${!state.user ? "Visible on this showing" : plan?.tell !== false ? "Visible here and in friends' feeds" : "Visible on this showing only"}</span></span></span></button>`;
    return `<div class="prow2"><span class="av" style="background:${avatarColor(p.name)}">${esc(p.name[0].toUpperCase())}</span>${who}</div>`;
  };
  // Your line is always the first row of the list, with the I'm going button at its right end (same words either way):
  // not going: "Nobody yet. Be the first." / "Join them." (or a name box for guests); going: your name and seats.
  const others = people.filter((p) => !p.me);
  // Signed in, you choose who sees it (friends, or just this showing). A guest has no friends, so only the people going with them can.
  const note = "";
  const prompt = others.length ? "Want to join?" : "Nobody is going yet.";
  // Both plan boxes start with you (your circle and name): joining the list, or (once going) your place in it being edited.
  // with who can see it as a quiet line under your name, the way seats sit under names in the list
  const meHead = () => `<div class="prow2 me"><span class="av" style="background:${avatarColor(name || "You")}">${esc((name || "You")[0].toUpperCase())}</span><span class="pwho"><span class="pname">${esc(name || "You")}</span><span class="psub multi">Anyone who opens this showing can see you're going.</span></span></div>`;
  if (on && editing) mine = planBox(planId(f, s), plan, true, meHead());
  else if (on) mine = row(people.find((p) => p.me)) + note;
  else if (!on && state.goOpen === planId(f, s)) mine = planBox(planId(f, s), null, false, meHead());
  else if (state.user) mine = `<div class="jointile prow2 yours"><span class="ask"><span class="pname muted">${prompt}</span></span>${goBtn}</div>`;
  else mine = `<div class="jointile"><div class="asktop"><span class="pname muted">${prompt}</span></div><div class="prow2 yours"><input class="inp" data-plan="name" value="${esc(name)}" placeholder="Your name" maxlength="40" autocomplete="given-name" aria-label="Your name">${goBtn}</div></div>`;
  const invite = on ? `<button class="pbtn sm" data-sharershow="1">Invite someone ↗</button>` : "";  // next to the heading, so it stays in view however long the list
  // A showing the cinema no longer lists (or moved to another time that day): say so, and offer to move your plan to the new time.
  const moved = plan?.replacedBy && f.shows.find((x) => x.id === plan.replacedBy);
  const gone = s.gone || plan?.gone;
  if (gone && !on) mine = `<div class="jointile prow2 yours"><span class="ask"><span class="pname muted">This showing is no longer listed.</span></span></div>`;
  const goneNote = !gone || !on ? "" : moved
    ? `<div class="gonenote"><span>The cinema moved this showing to <b>${esc(dayLabel(moved.t))} ${hhmm(moved.t)}</b>.</span><button class="pbtn sm" data-moveplan="1">Move my plan</button></div>`
    : `<div class="gonenote"><span>The cinema no longer lists this showing. Check with the cinema before you go.</span></div>`;
  setSheet(dlg, `<form method="dialog" class="dlg-close"><button class="x" aria-label="Close">×</button></form>
    ${filmHead(f)}
    <div class="showpage">${more ? `<div class="backrow"><a class="pill sm back" href="#film/${encodeURIComponent(f.id)}"><span aria-hidden="true">‹</span> All showings</a></div>` : ""}
    <div class="plan9${on ? " going" : ""}"><div class="ph9"><div class="l"><div class="dtrow"><div class="dt">${WEEKDAYS[d.getUTCDay()]} ${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}</div>${priceMarkHtml(s)}</div><div class="tm"><span class="m">${hhmm(s.t)}</span> · ${esc(s.cinema)}</div>${sub ? `<div class="sub">${sub}</div>` : ""}${priceHowHtml(s)}${s.note ? `<div class="nt">${esc(s.note)}</div>` : ""}</div>${buy}</div>
      <div class="plist">${goneNote}${people.length ? `<div class="wh"><h4>Going · ${people.length}</h4>${invite}</div>` : ""}${mine}${others.map(row).join("")}</div></div></div>
    <form method="dialog" class="sheetbar"><button class="btn ghost">Close</button></form>`);
  if (!dlg.open) { dlg.showModal(); dlg.scrollTop = 0; dlg.setAttribute("tabindex", "-1"); dlg.focus({ preventScroll: true }); }  // focus the sheet, not the ×, so no ring on it
  fitBlurb();
}

// A guest is an anonymous account, made when they first say they're going (so nobody needs an account to join in).
async function guestSignIn(name) {
  if (!sb) return true;  // no accounts here: the plan stays on this device
  if (planUser()) return true;
  let captchaToken_;
  try { captchaToken_ = await captchaToken(); } catch (e) { state.guestError = /clos|cancel/i.test(String(e?.message || e)) ? "the check was cancelled" : `the check failed (${e?.message || e})`; return false; }
  const { data, error } = await sb.auth.signInAnonymously(captchaToken_ ? { options: { captchaToken: captchaToken_ } } : undefined);
  if (error || !data?.user) { console.error("Guest sign-in failed:", error?.message); state.guestError = error?.code === "anonymous_provider_disabled" ? "guest sign-ins are switched off for this site" : (error?.message || "no reply"); return false; }
  state.guest = { id: data.user.id };
  await sb.from("profiles").update({ display_name: name }).eq("id", data.user.id);
  return true;
}
let nameTimer = 0, joining = false;
// The invite link needs the plan saved first: the server makes its private token.
async function inviteUrl(f, s) {
  if (!planOf(f, s)?.inv) await syncPlans();
  const tok = planOf(f, s)?.inv;
  return tok ? showUrl(f, s) + "?inv=" + tok : "";
}
// Does the invite being looked at belong to this very showing?
const inviteFits = (f, s) => { const r = state.invite?.rows[0]; return !!r && f.ids.includes(r.film_id) && `${r.starts}|${r.cinema}` === showKey(s); };
// Taking yourself off a showing can cut you off from the people going with you: your group is reached through your plan's invite
// link, and the link goes with your plan (so does seeing them, unless they're friends). So say so first, when it applies: others in
// your group who aren't your friends, and you didn't join through someone else's link. If you did join through a link, you can still
// see the group through it, which is said too. Otherwise (going alone, or only with friends) nothing is lost and nothing is asked.
function leaveWarning(f, s, plan) {
  if (!plan?.going) return "";
  if (plan.via) return "You joined through an invite link. You'll be taken off the list of who's going, and you'll only see the others again through that link.";
  const rows = state.invite && state.invite.token === plan.inv ? state.invite.rows : [];
  const names = rows.filter((r) => f.ids.includes(r.film_id) && `${r.starts}|${r.cinema}` === showKey(s) && !r.is_me && !r.is_friend)
    .map((r) => shortName(r.name));
  if (!names.length) return "";
  const who = names.length > 3 ? `${names.slice(0, 2).join(", ")} and ${names.length - 2} others` : nameList(names);
  return `${who} ${names.length > 1 ? "are" : "is"} going with you through your invite link. If you take yourself off, your link stops working: you won't be able to see them here any more, and nobody else can join through it.`;
}
// Saying you're going: joining through someone's invite if it is for this very showing.
function goNow(f, s, tell, seats) {
  const inv = inviteFits(f, s) ? state.invite : null;
  setPlan(f, s, { going: true, tell, seats, via: inv?.token, party: inv?.rows[0]?.party || undefined });
}
async function planClick(t) {
  const { id, show } = hashParts(), f = findFilm(id), s = showFor(f, show);
  if (!s) return;
  if (t.dataset.moveplan) {
    const from = planId(f, s), p = plans[from];
    if (!p || !sb || !planUser()) return;
    await syncPlans();
    const { data: dest, error } = await sb.rpc("move_plan", { p_from: from });
    if (error || !dest) { toast(`Couldn't move your plan: ${error?.message || "try again"}`); return; }
    const ns = f.shows.find((x) => x.id === dest);
    plans[dest] = { ...p, gone: false, replacedBy: undefined, ...(ns ? { t: ns.t, cinema: ns.cinema, ticket: safeUrl(ns.ticket) } : {}) };
    delete plans[from];
    local.set("plans", plans);
    toast("Moved to the new time");
    if (ns) location.hash = showHref(f, ns).slice(1); else refreshSheet();
    return;
  }
  if (t.dataset.going) {
    if (joining) return;  // a second tap while the first is still joining
    const nm = $("film").querySelector('[data-plan="name"]')?.value.trim();
    if (!state.user && nm) local.set("guestName", nm);
    if (planOf(f, s)?.going) {
      // Not going: only YOUR row goes. The people you were with stay on the page (the party is still readable through the link you joined by).
      const old = planOf(f, s), warn = leaveWarning(f, s, old);
      if (warn && !confirm(`Not going after all?\n\n${warn}`)) return;
      if (old.via) { joinedVia[planId(f, s)] = old.via; local.set("joinedVia", joinedVia); }
      state.goOpen = ""; state.goDraft = null;
      setPlan(f, s, null);
    }
    else {
      // A guest gives a name first. Then everyone gets the plan box (seats, who sees it); nothing is saved until its Save.
      if (!state.user && !state.guest && sb && !nm) { $("film").querySelector('[data-plan="name"]')?.focus(); toast("Add your name first, so people know who's going."); return; }
      state.goOpen = planId(f, s); state.goDraft = null;
    }
  }
  else if (t.dataset.goconfirm) {
    if (joining) return;  // a second tap while the first is still saving
    const v = (k) => $("film").querySelector(`[data-pre="${k}"]`)?.value.replace(/\|/g, "").trim() || "";
    const tell = state.user ? toldNow() : true, row = v("row"), seats = v("seats"), seat = row || seats ? `${row}|${seats}` : "";
    if (!state.user && !state.guest && sb) {  // a guest: an anonymous account, made on their first Save
      const open = state.goOpen;
      joining = true;
      try { if (!(await guestSignIn(myName()))) { toast(`Couldn't add you: ${state.guestError || "try again in a moment"}.`); return; } }
      finally { joining = false; }
      if (state.goOpen !== open || !$("film").open) return;  // cancelled (or the sheet closed) while signing in: don't save
    }
    if (state.user) local.set("goTell", tell);  // the next showing starts on the same choice
    state.goOpen = ""; state.goDraft = null;
    if (planOf(f, s)?.going) setPlan(f, s, { tell, seats: seat });  // Save
    else goNow(f, s, tell, seat);
  }
  else if (t.dataset.gocancel) { state.goOpen = ""; state.goDraft = null; }
  else if (t.dataset.goedit) { state.goOpen = planId(f, s); state.goDraft = null; }
  else {
    const url = await inviteUrl(f, s);
    if (!url) { toast("Couldn't make the invite link yet. Try again in a moment."); return; }
    if (canShare) { navigator.share({ title: titleOf(f), url }).catch(() => {}); return; }
    navigator.clipboard.writeText(url).then(() => toast("Invite link copied"), () => toast("Couldn't copy the link"));
    return;
  }
  if (!$("film").open || hashParts().show !== show) return;  // closed or moved on while waiting: don't draw it again
  showingPage(f, s, $("film"));
}
// The plan behind an invite link (who is going through it); works without an account.
async function loadInvite(token, force) {
  if (!sb || state.inviteLoading === token) return;
  state.inviteLoading = token;
  const { data, error } = await sb.rpc("plan_by_invite", { token });
  if (state.inviteLoading !== token) return;  // a different invite was asked for meanwhile
  state.inviteLoading = "";
  if (error) { console.error("Loading the invite failed:", error.message); return; }
  state.invite = { token, rows: data || [], at: force ? 0 : Date.now() };
  refreshSheet();
}
// Friends' upcoming plans (those who turned Tell friends on), for the showing pages and the Feed's Coming up.
async function loadFriendPlans() {
  if (!sb || !state.user) return;
  const uid = state.user.id;
  state.friendPlansAt = Date.now();
  const { data, error } = await sb.rpc("friends_plans", { since: localNow().slice(0, 10) + "T00:00" });
  if (state.user?.id !== uid) return;
  if (error) { console.error("Loading friends' plans failed:", error.message); return; }
  state.friendPlansAll = data || [];
  if (state.page === "feed") renderFeed(); else renderComing();
  renderNav();  // the Feed badge counts friends going
  refreshSheet();
}
$("film").addEventListener("input", (e) => {  // a guest's name saves as you type
  const k = e.target.dataset?.plan;
  if (!k) return;
  const { id, show } = hashParts(), f = findFilm(id), s = showFor(f, show);
  if (!s) return;
  if (k === "name") {  // (seats are in the plan box, saved with its button)
    const nm = e.target.value.trim();
    if (!state.user) local.set("guestName", nm);
    if (state.guest && sb) { clearTimeout(nameTimer); nameTimer = setTimeout(() => sb.from("profiles").update({ display_name: nm }).eq("id", state.guest?.id), 700); }
  }
});
// The open box's choices, read from the page into state.goDraft as they change.
function keepDraft() {
  const { id, show } = hashParts(), f = findFilm(id), s = f && showFor(f, show);
  if (!s) return;
  const v = (k) => $("film").querySelector(`[data-pre="${k}"]`)?.value ?? "";
  const tellEl = $("film").querySelector("[data-tell]");
  state.goDraft = { id: planId(f, s), row: v("row"), seats: v("seats"), tell: tellEl ? toldNow() : undefined };
}
$("film").addEventListener("input", (e) => { if (e.target.dataset?.pre) keepDraft(); });
$("film").addEventListener("change", (e) => {  // Show in friends' feeds: the line under it follows
  const k = e.target.dataset?.tell;
  if (!k) return;
  const tell = e.target.value === "1";
  e.target.closest(".tellbox").querySelector(".bhint").textContent = tell ? TELL_HINT.on : TELL_HINT.off;
  keepDraft();
});
$("film").addEventListener("keydown", (e) => {  // Enter in the row or seats box = the box's I'm going / Save
  if (e.key === "Enter" && e.target.dataset?.pre) { e.preventDefault(); $("film").querySelector("[data-goconfirm]")?.click(); }
});


// The strip of days is one row. On wider screens it has arrows at both ends (hidden when every day fits), each dimmed
// once the strip is scrolled to that end; on phones it is swiped.
function fitDayStrip(strip) {
  const max = strip.scrollWidth - strip.clientWidth, [prev, next] = strip.parentElement.querySelectorAll(".dnav");
  strip.parentElement.classList.toggle("fits", max <= 1);
  prev.disabled = strip.scrollLeft <= 1;
  next.disabled = strip.scrollLeft >= max - 1;
  strip.classList.toggle("more-l", !prev.disabled);  // fades the edge that has more days beyond it
  strip.classList.toggle("more-r", !next.disabled && max > 1);
}
addEventListener("resize", () => { const strip = $("film").querySelector(".dstrip"); if (strip) fitDayStrip(strip); });

// The film sheet's Cinemas and Format menus (pick several in each) and its strip of days (one, or all).
// Menus only appear when they can narrow something: two or more cinemas, a tag on some showings but not all.
function sheetPicks(all, shown, withTags, today, canCheap) {
  const cinemas = Object.entries(all.reduce((a, s) => ((a[s.cinema] = (a[s.cinema] || 0) + 1), a), {}));
  const tags = sheetTagList(all), cin = [...state.sheetCinemas], fmt = tags.filter((e) => state.sheetTags.has(e.k));
  const item = (attr, on, label, n, extra = "") => `<button role="menuitemcheckbox" aria-checked="${on}" ${attr}${extra}>${esc(label)}${n ? ` <span class="n">${n}</span>` : ""}</button>`;
  const dd = (id, name, picked, items) => `<div class="dd"><button class="pill sm${picked ? " on" : ""}" aria-haspopup="menu" aria-expanded="false" aria-controls="${id}" data-sheetmenu="${id}"><span class="lbl">${esc(name)}</span><span class="chev" aria-hidden="true">▾</span></button>
    <div class="menu" id="${id}" role="menu" hidden>${items}</div></div>`;
  let menus = "";
  if (cinemas.length > 1) menus += dd("sheetCinMenu", !cin.length ? "All cinemas" : cin.length === 1 ? cin[0] : `${cin[0]} +${cin.length - 1}`, cin.length,
    item('data-sheetclear="cinemas"', !cin.length, "All cinemas", 0, ' class="plain"') + '<div class="menusep"></div>'
    + cinemas.map(([c, n]) => item(`data-sheetcinema="${esc(c)}"`, state.sheetCinemas.has(c), c, n)).join(""));
  // Picked tags all apply ("IMAX" + "Engelsk tekst" = IMAX with English subtitles). One that no showing has together
  // with those picked is dimmed; picking it picks it alone.
  if (tags.length) menus += dd("sheetFmtMenu", fmt.length ? fmt.map((e) => e.label).join(" + ") : "Any format", fmt.length,
    item('data-sheetclear="formats"', !fmt.length, "Any format", 0, ' class="plain"') + '<div class="menusep"></div>'
    + tags.map((e) => {
      const on = state.sheetTags.has(e.k), alone = !on && !withTags([...state.sheetTags, e.k]).length;
      return item(`data-sheettag="${esc(e.k)}"`, on, e.label, e.n, alone ? ` class="alone" title="None of these is also ${esc(fmt.map((x) => x.label).join(" + "))}; picks ${esc(e.label)} alone"` : "");
    }).join(""));
  if (canCheap) menus += `<button type="button" class="pill sm${state.sheetCheap ? " on" : ""}" data-sheetcheap="1" aria-pressed="${state.sheetCheap}">Cheap<svg viewBox="6 6 12 12" aria-hidden="true">${PERCENT}</svg></button>`;
  // Days with showings under what's picked; a picked day stays even if nothing is left on it, so it can be unpicked.
  const days = [...new Set(shown.map((s) => s.t.slice(0, 10)).concat(state.sheetDay || []))].sort();
  const dayBtn = (day, top, bottom) => `<button data-sheetday="${day || "all"}" aria-pressed="${state.sheetDay === day}"><span>${top}</span><b>${bottom}</b></button>`;
  const strip = days.length > 1 || state.sheetDay ? `<div class="dwrap"><button class="dnav" data-daynav="-1" aria-label="Earlier days">‹</button>
    <div class="dstrip" role="group" aria-label="Day">${dayBtn("", "All", "days")}${days.map((day) => {
    const d = asDate(day), name = day === today ? "Today" : day === addDays(today, 1) ? "Tmrw" : WEEKDAYS[d.getUTCDay()];
    return dayBtn(day, name, `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`);
  }).join("")}</div><button class="dnav" data-daynav="1" aria-label="Later days">›</button></div>` : "";
  return { menus: menus ? `<div class="pmenus">${menus}</div>` : "", strip: strip ? `<div class="picks">${strip}</div>` : "" };
}

function route() {
  // The heart in the daily email: add the film to the watchlist, then show it (its button now reads "On your watchlist").
  const w = location.hash.match(/^#watch\/(.+)$/);
  if (w) {
    const id = decodeURIComponent(w[1]), f = findFilm(id);
    if (f && !isWatched(f) && requestWatch(f)) { savePrefs(); render(); }
    history.replaceState(null, "", location.pathname + location.search + "#film/" + encodeURIComponent(id));
  }
  const m = location.hash.match(/^#film\/([^/]+)/);
  const first = !state.routed;
  state.routed = true;
  if (m) {
    if (first && state.page !== "films") { state.page = "films"; render(); }  // a link straight to a film: the films list is behind it
    openFilm(hashParts().id || m[1]);
    return;
  }
  if ($("film").open) { state.closedByRoute = true; $("film").close(); }
  if (location.hash === "#feed" || location.hash === "#new") setPage("feed");  // #new: the old "What's new" link
  else setPage("films");
}

$("film").addEventListener("close", () => {
  state.goOpen = ""; state.goDraft = null;  // a plan box left open without Save is closed with the sheet
  state.showAll = false;
  state.blurbOpen = "";
  state.sheetCinemas.clear();
  state.sheetTags.clear();
  state.sheetCheap = false;
  state.sheetDay = "";
  // Closed by hand: take the film out of the address. Not when route() closed it: the address has moved on, and since this
  // event arrives late, it may already name the next film, which this would undo.
  const byRoute = state.closedByRoute;
  state.closedByRoute = false;
  if (!byRoute && !$("film").open && location.hash.startsWith("#film/")) history.pushState("", document.title, location.pathname + location.search + (state.page === "films" ? "#films" : "#feed"));
  render();  // back in the feed or list: show any heart or hide changes
});
// ---------------------------------------------------------------- the page behind an open dialog stays still
// While any dialog is open the page is pinned where it was (position: fixed at its scroll position, put back on close): iOS lets the
// page behind scroll otherwise, e.g. while the keyboard is up. Nothing else: the sheets aren't moved or resized for the keyboard.
let pinnedAt = null;
function pinPage() {
  const open = !!document.querySelector("dialog[open]"), b = document.body.style;
  if (open && pinnedAt === null) {
    pinnedAt = window.scrollY;
    Object.assign(b, { position: "fixed", top: `-${pinnedAt}px`, left: "0", right: "0" });
  } else if (!open && pinnedAt !== null) {
    Object.assign(b, { position: "", top: "", left: "", right: "" });
    window.scrollTo(0, pinnedAt);
    pinnedAt = null;
  }
}
new MutationObserver(pinPage).observe(document.body, { subtree: true, attributes: true, attributeFilter: ["open"] });
// The status bar's dimming (style.css, #statusdim). Shown again at each change, so it stays above the newest dialog.
function dimStatus() {
  const el = $("statusdim");
  if (!el.showPopover) return;
  if (el.matches(":popover-open")) el.hidePopover();
  if (document.querySelector("dialog[open]") || document.body.classList.contains("filters-open")) el.showPopover();
}
new MutationObserver(dimStatus).observe(document.body, { subtree: true, attributes: true, attributeFilter: ["open"] });
let wasFiltering = false;  // the filter sheet isn't a dialog
new MutationObserver(() => { const on = document.body.classList.contains("filters-open"); if (on !== wasFiltering) { wasFiltering = on; dimStatus(); } })
  .observe(document.body, { attributes: true, attributeFilter: ["class"] });

// Close a modal dialog only on a click on its backdrop. A click on the dialog's own empty space also
// has the dialog as its target, so check that the point lies outside the dialog's box.
function closeOnBackdrop(dlg) {
  dlg.addEventListener("click", (e) => {
    if (e.target !== dlg) return;
    const r = dlg.getBoundingClientRect();
    if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) dlg.id === "film" ? closeFilm() : dlg.close();
  });
}
closeOnBackdrop($("film"));
closeOnBackdrop($("account"));

// ---------------------------------------------------------------- events
// The watchlist syncs as changes (films added, films removed), not as a whole list: sending a whole list from a device that
// is behind would bring back films removed elsewhere. Changes not yet saved to the account are remembered here (and across
// reloads) until they are, and applied on top of the account's list.
const wlPending = { add: new Set(local.get("wlAdd", [])), del: new Set(local.get("wlDel", [])) };
function wlChange(ids, adding) {
  for (const i of ids) { (adding ? wlPending.add : wlPending.del).add(i); (adding ? wlPending.del : wlPending.add).delete(i); }
  local.set("wlAdd", [...wlPending.add]); local.set("wlDel", [...wlPending.del]);
}
const wlApply = (base) => { const w = new Set(base); wlPending.add.forEach((i) => w.add(i)); wlPending.del.forEach((i) => w.delete(i)); return w; };
// Hidden films (prefs.hidden) sync the same way: films hidden (id -> value) and films un-hidden, not the whole map.
const hidPending = { set: local.get("hidSet", {}), del: new Set(local.get("hidDel", [])) };
function hidChange(id, value) {  // value undefined: un-hidden
  if (value === undefined) { hidPending.del.add(id); delete hidPending.set[id]; } else { hidPending.set[id] = value; hidPending.del.delete(id); }
  local.set("hidSet", hidPending.set); local.set("hidDel", [...hidPending.del]);
}
const hidApply = (base) => { const h = { ...base, ...hidPending.set }; hidPending.del.forEach((i) => delete h[i]); return h; };
const sameHidden = (a, b) => Object.keys(a).length === Object.keys(b).length && Object.keys(a).every((k) => a[k] === b[k]);
function savePrefs() { local.set("prefs", state.prefs); local.set("watchlist", [...state.watchlist]); queueSync(); }

function setCollapsed(key, shut) {
  if (key === GONE_KEY) { shut ? state.collapsed.delete(GONE_OPEN) : state.collapsed.add(GONE_OPEN); return; }
  shut ? state.collapsed.add(key) : state.collapsed.delete(key);
}
const sectionShut = (key) => (key === GONE_KEY ? !state.collapsed.has(GONE_OPEN) : state.collapsed.has(key));

document.addEventListener("click", (e) => {
  const t = e.target.closest("[data-sec],[data-collapseall],[data-star],[data-hide],[data-share],[data-showall],[data-sheetcinema],[data-sheettag],[data-sheetcheap],[data-sheetclear],[data-sheetday],[data-sheetmenu],[data-daynav],[data-clearall],[data-dayclear],[data-zoom],[data-blurb],[data-going],[data-moveplan],[data-sharershow],[data-goconfirm],[data-gocancel],[data-goedit],[data-chip],[data-open-prefs],button[data-f]");
  if (!t) return;
  if (t.dataset.zoom) { openZoom(t.dataset.zoom, t); return; }
  if (t.dataset.going || t.dataset.sharershow || t.dataset.moveplan || t.dataset.goconfirm || t.dataset.gocancel || t.dataset.goedit) { planClick(t); return; }
  if (t.dataset.blurb) {
    const b = t.closest(".blurb"), open = b.classList.toggle("open");
    state.blurbOpen = open ? t.dataset.blurb : "";
    t.textContent = open ? "Show less" : "Show more"; t.setAttribute("aria-expanded", open);
    return;
  }
  if (t.dataset.sec) { // collapse / expand; keep the header in view if it was pinned
    const i = +t.dataset.sec, s = state.sections[i], key = s.key;
    // The header pins just below the top bar, so "pinned" means above that line, not above the screen.
    const stick = parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--stick-top")) || 0;
    const pinned = $("sec-" + i).getBoundingClientRect().top < stick - 1;
    setCollapsed(key, !sectionShut(key));
    renderGrid();
    if (pinned) window.scrollBy(0, $("sec-" + i).getBoundingClientRect().top - stick);  // keep this header where it was pinned
    $("grid").querySelector(`[data-sec="${i}"]`)?.focus({ preventScroll: true });
    return;
  }
  if (t.dataset.collapseall) {
    for (const s of state.sections) setCollapsed(s.key, t.dataset.collapseall === "1");
    closeMenus(); renderGrid(); window.scrollTo({ top: 0 }); return;
  }
  if (t.hasAttribute("data-dayclear")) { setDay(""); return; }
  if (t.dataset.clearall === "q") { clearSearch(); if (!activeFilters()) return; }
  if (t.dataset.f === "reset" || t.dataset.clearall) { resetFilters(); return; }
  if (t.dataset.f === "more") { if (!state.openGroups.delete(t.value)) state.openGroups.add(t.value); renderFilters(); return; }
  if (t.dataset.chip) { removeChip(t.dataset.chip); return; }
  if (t.hasAttribute("data-open-prefs")) { openPrefs(); return; }
  if (t.dataset.f === "friends-clear") { state.friendSel = []; render(); return; }
  if (t.dataset.f === "genres-clear") { setGenres([]); render(); return; }
  if (t.dataset.f === "decades-clear") { setDecades([]); render(); return; }
  if (t.dataset.f === "cinemas-clear") {
    setCinemas(state.prefs.cinemas.filter((c) => !state.data.cinemas.includes(c)));
    savePrefs(); render(); return;
  }
  if (t.dataset.share) { e.preventDefault(); shareFilm(findFilm(t.dataset.share)); return; }
  if (t.dataset.hide) { e.preventDefault(); toggleHidden(findFilm(t.dataset.hide)); return; }
  if (t.dataset.star) {
    e.preventDefault();
    const f = anyFilm(t.dataset.star);
    if (!f) return;
    flushRender();
    const was = isWatched(f);
    if (was) { f.ids.forEach((id) => state.watchlist.delete(id)); wlChange(f.ids, false); savePrefs(); }
    else if (requestWatch(f)) savePrefs();
    const now = isWatched(f), star = cardEl(f.id)?.querySelector(".star");
    if (now !== was) {  // show the heart's new state at once, then let the card slide to its new place (watchlist films come first)
      if (star) {
        star.classList.toggle("on", now); star.setAttribute("aria-pressed", now); star.innerHTML = heart(now);
        star.title = now ? "On your watchlist" : "Add to watchlist"; star.setAttribute("aria-label", `${now ? "Remove from" : "Add to"} watchlist`);
        pop(star);
      }
      settleThenRender(f.id);
    }
    if ($("film").open) openFilm(f.id);
    return;
  } else if (t.dataset.sheetmenu) { toggleMenu(t, $(t.dataset.sheetmenu)); return;
  } else if (t.dataset.daynav) {
    const strip = t.parentElement.querySelector(".dstrip");
    strip.scrollBy({ left: Math.sign(+t.dataset.daynav) * strip.clientWidth * 0.8, behavior: "smooth" }); return;
  } else if (t.dataset.sheetcinema || t.dataset.sheettag || t.dataset.sheetcheap || t.dataset.sheetclear || t.dataset.sheetday) {
    const { sheetcinema: c, sheettag: k, sheetcheap: cheap, sheetclear: clear, sheetday: day } = t.dataset;
    if (c) state.sheetCinemas.has(c) ? state.sheetCinemas.delete(c) : state.sheetCinemas.add(c);
    else if (cheap) state.sheetCheap = !state.sheetCheap;
    else if (k) {
      if (state.sheetTags.has(k)) state.sheetTags.delete(k);
      else if (t.classList.contains("alone")) state.sheetTags = new Set([k]);
      else state.sheetTags.add(k);
    } else if (day) state.sheetDay = day === "all" ? "" : day;
    else {
      if (clear !== "formats") state.sheetCinemas.clear();
      if (clear !== "cinemas") state.sheetTags.clear();
      if (clear === "1") state.sheetCheap = false;
      if (clear === "1") state.sheetDay = "";
    }
    // A menu stays open while picking in it, with the same item focused.
    const menu = t.closest(".menu")?.id, focus = menu && [...t.attributes].find((a) => a.name.startsWith("data-sheet"));
    openFilm(hashParts().id);
    if (menu && $(menu)) {
      $(menu).hidden = false;
      $("film").querySelector(`[data-sheetmenu="${menu}"]`).setAttribute("aria-expanded", "true");
      $(menu).querySelector(`[${focus.name}="${CSS.escape(focus.value)}"]`)?.focus();
    }
    return;
  } else if (t.dataset.showall) { state.showAll = t.dataset.showall === "1"; openFilm(hashParts().id); return; }
  render();
  flipRun();
});

// Picking a specific cinema switches Tickets to "On sale"; going back to all cinemas switches it back to "All".
function setCinemas(next) {
  const here = state.data.cinemas, had = state.prefs.cinemas.some((c) => here.includes(c)), has = next.some((c) => here.includes(c));
  state.prefs.cinemas = next;
  if (!had && has) state.tix = "on"; else if (had && !has) state.tix = "all";
  local.set("tix", state.tix);
}

function setDecades(list) { state.decades = list; local.set("decades", list); }
function setGenres(list) { state.genres = list; local.set("genres", list); }
function resetFilters() {
  state.tix = "all"; state.friendSel = [];
  state.cheap = false; local.set("cheap", false);
  setDecades([]); setGenres([]);
  state.prefs.hideDubbed = false; state.prefs.englishSubs = false; state.prefs.audioEnNo = false;
  state.prefs.cinemas = state.prefs.cinemas.filter((c) => !state.data.cinemas.includes(c));
  local.set("tix", "all"); savePrefs(); render();
}
// The filters in force, as removable chips above the list (nothing shows when none are).
function activeChips() {
  const chips = [];
  if (state.tix !== "all") chips.push(["tix", state.tix === "on" ? "Tickets on sale" : "Not on sale yet"]);
  if (DUBBING_REGIONS.includes(state.region) && state.prefs.hideDubbed) chips.push(["dub", "Original language"]);
  if (state.region === "oslo" && state.prefs.englishSubs) chips.push(["en", "English subtitles"]);
  if (cheapOnly()) chips.push(["cheap", "Cheap"]);
  if (state.region === "costadelsol" && state.prefs.audioEnNo) chips.push(["audio", "English or Norwegian audio"]);
  if (state.genres.length) chips.push(["genres", state.genres.length === 1 ? state.genres[0] : `${state.genres.length} genres`]);
  if (state.decades.length === 1) chips.push(["decades", DECADES.find(([v]) => v === state.decades[0])?.[1] || state.decades[0]]);
  else if (state.decades.length > 1) chips.push(["decades", `${state.decades.length} decades`]);
  const mine = myCinemas();  // several cinemas are one chip, to keep the line short (the panel lists them)
  if (mine.length === 1) chips.push(["cinema:" + mine[0], mine[0]]);
  else if (mine.length > 1) chips.push(["cinemas", `${mine.length} cinemas`]);
  return chips;
}
function renderActiveChips() {
  const chips = activeChips(), el = $("activeChips"), btn = $("filtersBtn");
  el.hidden = !chips.length;
  // The chips follow the Filters button, which never moves, and wrap onto further lines; "Clear all" comes after the last one.
  const list = $("chipList");
  list.querySelectorAll(".achip").forEach((n) => n.remove());
  list.insertAdjacentHTML("beforeend", chips.map(([k, l]) => `<button type="button" class="achip" data-chip="${esc(k)}" aria-label="Remove filter: ${esc(l)}">${esc(l)} <span aria-hidden="true">×</span></button>`).join(""));
  $("chipsClear").hidden = chips.length < 2;
  layoutControls();
}
// Where search and Date go. From 640px they prefer the top line, beside the switch. With chips: [switch] [search] [Date] / [Filters] [chips].
// Without chips (the Filters button must not be alone on a line): [Filters] [switch] [search] [Date] if it all fits, else [switch] /
// [Filters] [search] [Date]. On phones they prefer the Filters line, and take a line of their own above it only if the chips leave under
// 200px there. The classes: "tools-top" (search and Date up, Filters and chips last), "all-top" (everything on one line).
const wideControls = matchMedia("(min-width: 640px)");
function layoutControls() {
  const c = $("controls"), width = c.clientWidth, chips = !$("activeChips").hidden;
  if (!width) return;
  const btn = $("filtersBtn").offsetWidth, SWITCH = 370, BAR = 200, GAP = 8;
  // how wide the button and chips would be on one line (they wrap when given less)
  const filters = btn + (chips ? [...$("chipList").children, $("chipsClear")].reduce((w, el) => w + (el.offsetWidth ? GAP + el.offsetWidth : 0), 0) : 0);
  let mode = "";
  if (wideControls.matches && width >= SWITCH + GAP + BAR) mode = chips ? "tools-top" : btn + GAP + SWITCH + GAP + BAR <= width ? "all-top" : "";
  else if (chips && filters + GAP + BAR > width) mode = "tools-top";
  c.classList.toggle("tools-top", mode === "tools-top");
  c.classList.toggle("all-top", mode === "all-top");
}
new ResizeObserver(layoutControls).observe($("controls"));
document.fonts.ready.then(layoutControls);
function removeChip(k) {
  if (k === "all") { resetFilters(); return; }
  if (k === "tix") { state.tix = "all"; local.set("tix", "all"); }
  else if (k === "dub") state.prefs.hideDubbed = false;
  else if (k === "en") state.prefs.englishSubs = false;
  else if (k === "decades") setDecades([]);
  else if (k === "genres") setGenres([]);
  else if (k === "cheap") { state.cheap = false; local.set("cheap", false); }
  else if (k === "audio") state.prefs.audioEnNo = false;
  else if (k === "cinemas") setCinemas(state.prefs.cinemas.filter((x) => !state.data.cinemas.includes(x)));  // this region's cinemas
  else if (k.startsWith("cinema:")) setCinemas(state.prefs.cinemas.filter((x) => x !== k.slice(7)));
  savePrefs(); render();
}

// Shorts, live & stage and talks are turned off by default (Preferences); a line under the list says how many that hides.
function hiddenKindsLine() {
  const hide = state.prefs.hideKinds || [];
  if (!hide.length || state.q.trim() || state.onlyWatch || state.onlyFriends) return "";
  state.prefs.hideKinds = [];  // what the list would hold with everything on
  let rows; try { rows = buildRows(); } finally { state.prefs.hideKinds = hide; }
  const n = {}; for (const r of rows) { const k = r.f.kind || "film"; if (hide.includes(k)) n[k] = (n[k] || 0) + 1; }
  const names = { short: ["short", "shorts"], stage: ["live or stage event", "live and stage events"], talk: ["talk or event", "talks and events"] };
  const parts = KINDS.filter(([k]) => n[k]).map(([k]) => `${n[k]} ${names[k][n[k] === 1 ? 0 : 1]}`);
  const one = Object.values(n).reduce((a, b) => a + b, 0) === 1;
  return parts.length ? `${nameList(parts)} ${one ? "is" : "are"} turned off in <button type="button" class="linkbtn" data-open-prefs>Preferences</button>.` : "";
}

// Filter sidebar: checkboxes and radios.
$("filtersBody").addEventListener("change", (e) => {
  const el = e.target, f = el.dataset.f;
  if (f === "within") { state.within = el.value; local.set("within2", state.within); render(); return; }
  if (f === "tix") { state.tix = el.value; local.set("tix", state.tix); }
  else if (f === "price") { state.cheap = el.value === "cheap"; local.set("cheap", state.cheap); }
  else if (f === "genre") setGenres(el.checked ? [...new Set([...state.genres, el.value])] : state.genres.filter((x) => x !== el.value));
  else if (f === "decade") setDecades(el.checked ? [...new Set([...state.decades, el.value])] : state.decades.filter((x) => x !== el.value));
  else if (f === "friend") state.friendSel = el.checked ? [...new Set([...state.friendSel, el.value])] : state.friendSel.filter((x) => x !== el.value);
  else if (f === "cinema") {
    const list = state.prefs.cinemas;
    setCinemas(el.checked ? [...new Set([...list, el.value])] : list.filter((x) => x !== el.value));
  } else if (f === "spoken") {
    state.prefs.hideDubbed = el.value === "original"; state.prefs.audioEnNo = el.value === "audio";
  } else if (f === "subs") state.prefs.englishSubs = el.value === "subs";
  if (f !== "tix" && f !== "friend" && f !== "price" && f !== "decade" && f !== "genre") savePrefs();
  render();
});
const setFiltersOpen = (open) => {
  document.body.classList.toggle("filters-open", open);
  $("scrim").hidden = !open;
  $("filtersBtn").setAttribute("aria-expanded", open);
  if (open) $("filtersDone").focus();
};
// On desktop the Filters button toggles the sidebar (remembered); below that it opens the sheet.
// It starts closed until it has been opened.
const wideScreen = matchMedia("(min-width: 1000px)");
const syncFiltersBtn = () => $("filtersBtn").setAttribute("aria-expanded", wideScreen.matches ? !document.body.classList.contains("filters-off") : document.body.classList.contains("filters-open"));
document.body.classList.toggle("filters-off", local.get("sidebarOff", true));
wideScreen.addEventListener("change", syncFiltersBtn);
syncFiltersBtn();
$("filtersBtn").addEventListener("click", () => {
  if (!wideScreen.matches) { setFiltersOpen(!document.body.classList.contains("filters-open")); return; }
  local.set("sidebarOff", document.body.classList.toggle("filters-off"));
  syncFiltersBtn();
});
$("filtersDone").addEventListener("click", () => { setFiltersOpen(false); $("filtersBtn").focus(); });
$("scrim").addEventListener("click", () => setFiltersOpen(false));
// A bottom sheet can also be dragged down to close: by its handle or heading, or by its contents once they are at the top.
// `scroller` is the part that scrolls; `active` says whether it is a bottom sheet just now.
function dragToClose(sheet, scroller, active, close) {
  let start = null;  // {x, y, t, dragging} from touchstart
  const end = (e) => {
    if (!start) return;
    const { y, t, dragging } = start, dy = e.changedTouches[0].clientY - y;
    start = null;
    if (!dragging) return;
    sheet.style.transition = "";
    if (e.type === "touchend" && (dy > 100 || (dy > 30 && dy / (e.timeStamp - t) > 0.5))) close();  // far, or a flick
    else sheet.style.transform = "";  // back up from where the finger left it
  };
  sheet.addEventListener("touchstart", (e) => {
    const p = e.touches[0];
    start = active() && e.touches.length === 1 && (!scroller.contains(e.target) || scroller.scrollTop <= 0)
      && !e.target.closest("input:not([type=checkbox]):not([type=radio]), textarea, select") ? { x: p.clientX, y: p.clientY, t: e.timeStamp, dragging: false } : null;
  }, { passive: true });
  sheet.addEventListener("touchmove", (e) => {
    if (!start) return;
    const p = e.touches[0], dy = p.clientY - start.y;
    if (!start.dragging) {
      if (Math.abs(dy) < 6 && Math.abs(p.clientX - start.x) < 6) return;
      if (dy <= Math.abs(p.clientX - start.x)) { start = null; return; }  // upwards or sideways: an ordinary scroll
      start.dragging = true; sheet.style.transition = "none";
    }
    e.preventDefault();
    sheet.style.transform = `translateY(${Math.max(0, dy)}px)`;
  }, { passive: false });
  sheet.addEventListener("touchend", end);
  sheet.addEventListener("touchcancel", end);
}
dragToClose($("filters"), $("filtersBody"), () => !wideScreen.matches, () => { $("filters").style.transform = ""; setFiltersOpen(false); });

// The film's page on phones is a card that slides up; closing it by hand slides it down first.
const phoneSheet = matchMedia("(max-width: 560px)"), stillPlease = matchMedia("(prefers-reduced-motion: reduce)");
function closeFilm() {
  const dlg = $("film"), at = location.hash;
  const done = () => {
    dlg.classList.remove("closing"); dlg.style.transform = "";
    if (dlg.open && location.hash === at) dlg.close();  // not if another page was asked for meanwhile
  };
  if (!phoneSheet.matches || stillPlease.matches) { done(); return; }
  dlg.classList.add("closing"); dlg.style.transform = "translateY(100%)";
  setTimeout(done, 220);
}
dragToClose($("film"), $("film"), () => phoneSheet.matches, closeFilm);
$("film").addEventListener("scroll", () => $("film").classList.toggle("scrolled", $("film").scrollTop > 4), { passive: true });
$("film").addEventListener("cancel", (e) => { e.preventDefault(); closeFilm(); });  // Escape, Android's back gesture
$("film").addEventListener("submit", (e) => { if (e.target.method === "dialog") { e.preventDefault(); closeFilm(); } });  // × and Close
$("filtersShow").addEventListener("click", () => { setFiltersOpen(false); window.scrollTo({ top: 0 }); });

// Search: always a field in the bar. Escape or the × button clears it.
function clearSearchQuiet() { $("q").value = ""; state.q = ""; }
function clearSearch() { $("q").value = ""; state.q = ""; renderGrid(); }
$("q").addEventListener("keydown", (e) => { if (e.key === "Escape" && $("q").value) clearSearch(); });
$("qClear").addEventListener("click", () => { clearSearch(); $("q").focus(); });
document.addEventListener("keydown", (e) => { if (e.key === "Escape" && document.body.classList.contains("filters-open")) setFiltersOpen(false); });
$("q").addEventListener("input", (e) => { state.q = e.target.value; renderGrid(); });
// Pill menus (Location, the date picker): a button that opens a small list of choices.
// A menu opens under its button; one that would run off the screen is lined up with the button's other edge instead (and, if
// it's wider than the room either way, nudged back in).
function keepOnScreen(menu) {
  menu.style.left = menu.style.right = "";
  const vw = document.documentElement.clientWidth, edge = 8;
  const host = menu.closest("dialog"), box = host ? host.getBoundingClientRect() : { left: 0, right: vw };  // a menu in a sheet must stay inside it
  const maxRight = Math.min(vw, box.right) - edge, minLeft = Math.max(0, box.left) + edge;
  if (menu.getBoundingClientRect().right <= maxRight) return;
  menu.style.left = "auto"; menu.style.right = "0";
  const left = menu.getBoundingClientRect().left;
  if (left < minLeft) menu.style.right = `${left - minLeft}px`;
}
function closeMenus() {
  document.querySelectorAll(".menu").forEach((m) => { m.hidden = true; m.style.left = m.style.right = ""; });
  document.querySelectorAll("[aria-haspopup]").forEach((b) => b.setAttribute("aria-expanded", "false"));
}
function toggleMenu(btn, menu) {
  const open = menu.hidden;
  closeMenus();
  if (!open) return;
  menu.hidden = false;
  btn.setAttribute("aria-expanded", "true");
  keepOnScreen(menu);
  (menu.querySelector('[aria-checked="true"]') || menu.querySelector("button, a"))?.focus();
}
document.addEventListener("click", (e) => {
  // a click that redrew its own menu (the calendar's month arrows) has left the page by now: it wasn't outside
  if (e.target.isConnected && !e.target.closest(".dd")) closeMenus();
});
document.addEventListener("keydown", (e) => {
  const menu = e.target.closest?.(".menu:not(.cal)");  // the date picker has its own arrow keys
  if (e.key === "Escape" && document.querySelector(".menu:not([hidden])")) {
    const btn = document.querySelector('[aria-haspopup][aria-expanded="true"]');
    e.preventDefault();  // in the film sheet, Escape closes the menu, not the sheet
    closeMenus(); btn?.focus(); return;
  }
  if (menu && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
    e.preventDefault();
    const items = [...menu.querySelectorAll("button, a")], i = items.indexOf(document.activeElement);
    items[(i + (e.key === "ArrowDown" ? 1 : -1) + items.length) % items.length].focus();
  }
});
$("listSwitch").addEventListener("click", (e) => {
  const b = e.target.closest("[data-list]");
  if (!b) return;
  setList(b.dataset.list);
});

// Section headers stick just below the controls bar; keep that offset in a CSS variable.
const syncStickTop = () => {
  const c = $("controls"), top = document.querySelector(".top");
  // Exact heights, rounded down: offsetHeight rounds to the nearest pixel, so a 63.6px header gave 64 and left a hairline
  // gap under it where the posters scrolling past showed through. Rounded down, the pinned bar tucks under the header instead.
  const hdr = getComputedStyle(top).position === "sticky" ? top.getBoundingClientRect().height : 0;  // the header stays on screen from 640px
  const bar = getComputedStyle(c).position === "sticky" ? c.getBoundingClientRect().height : 0;
  document.documentElement.style.setProperty("--hdr-h", Math.floor(hdr) + "px");
  document.documentElement.style.setProperty("--stick-top", Math.floor(hdr + bar) + "px");
};
new ResizeObserver(syncStickTop).observe($("controls"));
new ResizeObserver(syncStickTop).observe(document.querySelector(".top"));
window.addEventListener("resize", syncStickTop);
window.addEventListener("hashchange", route);

// ---------------------------------------------------------------- the watchlist works without an account
// A signed-out visitor's list stays on this device; signing in later adds it to the account (see wlChange / loadProfile).
function requestWatch(f) { state.watchlist.add(f.id); wlChange([f.id], true); unhideFilm(f); return true; }
function promptSignIn() {
  renderAccount();
  if (!$("account").open) $("account").showModal();
}
// Called once we know who's signed in: finish a watchlist add that was waiting on it.
function settlePendingWatch() {
  const id = state.pendingWatch;
  if (!id) return;
  if (!state.user) { promptSignIn(); return; }
  state.pendingWatch = null;
  const f = findFilm(id);
  if (!f) return;
  state.watchlist.add(f.id);
  wlChange([f.id], true);
  unhideFilm(f);
  state.profile ? savePrefs() : local.set("watchlist", [...state.watchlist]);  // profile not loaded yet: the merge will save it
  if ($("account").open) $("account").close();
  render();
  if ($("film").open) openFilm(f.id);
  toast(`Added ${titleOf(f)} to your watchlist`);
}
// The link to a film's own page (site/f/..., written by scripts/write-film-pages.py): a chat app shows that film's poster
// and title in the preview, which it can't for "#film/..." links (it never sees the fragment).
async function shareFilm(f) {
  const url = new URL(`f/${state.region}/${encodeURIComponent(f.id)}/`, location.href.split(/[?#]/)[0]).href;
  if (canShare) {
    try { await navigator.share({ title: titleOf(f), url }); } catch {}  // closing the sheet counts as an error: nothing to do
    return;
  }
  try { await navigator.clipboard.writeText(url); toast("Link copied"); } catch { toast("Couldn't copy the link"); }
}

function toast(msg, undo, label = "Undo") {
  const t = $("toast");
  t.textContent = "";
  const m = document.createElement("span"); m.textContent = msg; t.append(m);
  if (undo) {
    const b = document.createElement("button");
    b.className = "linkbtn"; b.textContent = label;
    b.onclick = () => { undo(); try { t.hidePopover(); } catch { t.hidden = true; } };
    t.append(b);
  }
  try { t.showPopover(); } catch { t.hidden = false; }
  clearTimeout(toast.t);
  toast.t = setTimeout(() => { try { t.hidePopover(); } catch { t.hidden = true; } }, undo ? 7000 : 3500);
}
$("account").addEventListener("close", () => {
  if (!state.user) {
    state.pendingWatch = null;
    if (!state.pendingEmail) { state.pendingFriend = ""; try { sessionStorage.removeItem("kino:pendingFriend"); } catch {} }  // mid sign-in (code sent) the invite is kept
  }
  state.acctView = "";
});

// ---------------------------------------------------------------- accounts (Supabase magic link)
const cfg = window.KINO_CONFIG || {};

// Sign-ups can be protected by hCaptcha (Supabase: Authentication > Attack Protection). When the site has a site key, every sign-in asks
// for an invisible check first and sends its token along; with no key, nothing changes. Tokens are single-use, so each sign-in gets a new one.
let hcLoading = null, hcWidget = null;
const loadHcaptcha = () => window.hcaptcha ? Promise.resolve() : (hcLoading ||= new Promise((ok, no) => {
  const s = document.createElement("script"); s.src = "https://js.hcaptcha.com/1/api.js?render=explicit"; s.async = true;
  s.onload = ok; s.onerror = () => { hcLoading = null; no(new Error("the captcha could not be loaded")); };
  document.head.appendChild(s);
}));
async function captchaToken() {
  if (!cfg.captchaSiteKey) return undefined;
  await loadHcaptcha();
  if (hcWidget === null) { const box = document.createElement("div"); document.body.appendChild(box); hcWidget = window.hcaptcha.render(box, { sitekey: cfg.captchaSiteKey, size: "invisible" }); }
  const r = await window.hcaptcha.execute(hcWidget, { async: true });
  window.hcaptcha.reset(hcWidget);
  return r.response;
}
const sb = cfg.supabaseUrl && cfg.supabaseKey && window.supabase ? window.supabase.createClient(cfg.supabaseUrl, cfg.supabaseKey, { auth: { flowType: "pkce" } }) : null;
// PKCE: "Sign in with Google" comes back with ?code=… (which supabase-js swaps for a session and removes), not tokens in
// the #fragment, which the app uses for its own pages. The email code and guest sign-ins work the same either way.

// Back from Google with a code to swap for a session (supabase-js removes it from the address once it has).
state.askName = (() => { try { const g = sessionStorage.getItem("kino:google"); sessionStorage.removeItem("kino:google"); return !!g && new URLSearchParams(location.search).has("code"); } catch { return false; } })();

// "Sign in with Google" (Supabase: Authentication > Sign In / Providers > Google), shown once the site's googleSignIn is on.
// Not in the Home Screen app: Google's page would open in Safari, which keeps its own sign-in, so the app would stay signed out.
const standalone = matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;
const googleOn = () => !!(sb && cfg.googleSignIn) && !standalone;
const GOOGLE_G = `<svg width="18" height="18" viewBox="0 0 48 48" aria-hidden="true"><path fill="#EA4335" d="M24 9.5c3.5 0 6.6 1.2 9.1 3.6l6.8-6.8C35.8 2.4 30.3 0 24 0 14.6 0 6.6 5.4 2.7 13.3l7.9 6.2C12.5 13.6 17.8 9.5 24 9.5z"/><path fill="#4285F4" d="M46.1 24.5c0-1.6-.1-3.1-.4-4.5H24v9h12.4c-.5 2.9-2.2 5.3-4.6 6.9l7.4 5.8c4.3-4 6.9-9.9 6.9-17.2z"/><path fill="#FBBC05" d="M10.5 28.5c-.5-1.4-.8-2.9-.8-4.5s.3-3.1.8-4.5l-7.9-6.2C1 16.6 0 20.2 0 24s1 7.4 2.7 10.7l7.8-6.2z"/><path fill="#34A853" d="M24 48c6.5 0 11.9-2.1 15.9-5.8l-7.4-5.8c-2.1 1.4-4.8 2.3-8.5 2.3-6.2 0-11.5-4.1-13.4-9.8l-7.9 6.2C6.6 42.6 14.6 48 24 48z"/></svg>`;
const googleBlock = () => googleOn()
  ? `<button type="button" class="btn ghost google" id="googleBtn">${GOOGLE_G}<span>Continue with Google</span></button><div class="orline"><span>or use your email</span></div>` : "";
async function signInWithGoogle(btn) {
  if (btn) btn.disabled = true;
  try { sessionStorage.setItem("kino:google", "1"); } catch {}  // coming back signed in counts as a fresh sign-in (askForName)
  const back = new URL(location.href); back.searchParams.delete("code");  // come back to the same page (film, tab, region)
  const { error } = await sb.auth.signInWithOAuth({ provider: "google", options: { redirectTo: back.href } });
  if (error) { if (btn) btn.disabled = false; renderAccount(`Couldn't open Google sign-in: ${error.message}`, true); }
  // otherwise the browser is on its way to Google; onAuthStateChange takes over when it comes back
}
let syncTimer = null;

function queueSync() {
  if (!sb || !state.user || !state.profile) return;  // before the account's saved list has loaded, changes stay local and get merged in
  clearTimeout(syncTimer);
  syncTimer = setTimeout(() => saveAccount({}, true), 600);
}
// Saving to the account always starts from what the account has now, with this device's unsaved changes (watchlist and hidden
// films) applied on top, so a device that is behind can't bring back what was removed elsewhere. One save at a time, so two
// can't overwrite each other. withPrefs: also write this device's settings (after the person changed one). Otherwise only
// pending changes are saved, and this is also how changes made on another device reach this one (when the app is opened or
// comes back to the front). Returns whether it worked.
let acctQueue = Promise.resolve();
const saveAccount = (extra = {}, withPrefs = false) => (acctQueue = acctQueue.then(() => saveAccountNow(extra, withPrefs), () => saveAccountNow(extra, withPrefs)));
const pushProfile = (extra = {}) => saveAccount(extra, true);
const syncWatchlist = () => saveAccount({}, false);
async function saveAccountNow(extra, withPrefs) {
  if (!sb || !state.user || !state.profile) return false;
  const uid = state.user.id;
  const { data, error } = await sb.from("profiles").select("prefs,watchlist").eq("id", uid).maybeSingle();
  if (error || !data || state.user?.id !== uid) { if (error) console.error("Saving settings failed:", error.message); return false; }
  const remotePrefs = data.prefs || {}, remoteList = data.watchlist || [];
  const sent = { add: [...wlPending.add], del: [...wlPending.del], set: { ...hidPending.set }, hdel: [...hidPending.del] };
  const list = wlApply(remoteList), hidden = hidApply(remotePrefs.hidden || {});
  const row = { ...extra };
  if (withPrefs) row.prefs = { ...state.prefs, hidden };
  else if (!sameHidden(hidden, remotePrefs.hidden || {})) row.prefs = { ...remotePrefs, hidden };
  if (list.size !== remoteList.length || remoteList.some((i) => !list.has(i))) row.watchlist = [...list];
  if (Object.keys(row).length) {
    const { error: e2 } = await sb.from("profiles").update({ ...row, updated_at: new Date().toISOString() }).eq("id", uid);
    if (e2) { console.error("Saving settings failed:", e2.message); return false; }  // the changes stay pending for the next try
  }
  // Saved now (unless changed again meanwhile).
  sent.add.forEach((i) => { if (wlPending.add.has(i)) wlPending.add.delete(i); });
  sent.del.forEach((i) => { if (wlPending.del.has(i)) wlPending.del.delete(i); });
  Object.entries(sent.set).forEach(([k, v]) => { if (hidPending.set[k] === v) delete hidPending.set[k]; });
  sent.hdel.forEach((i) => { if (hidPending.del.has(i)) hidPending.del.delete(i); });
  local.set("wlAdd", [...wlPending.add]); local.set("wlDel", [...wlPending.del]); local.set("hidSet", hidPending.set); local.set("hidDel", [...hidPending.del]);
  // Show the result (plus anything changed while this was running).
  const shownList = wlApply(list), shownHidden = hidApply(hidden);
  const listChanged = shownList.size !== state.watchlist.size || [...shownList].some((i) => !state.watchlist.has(i));
  const hiddenChanged = !sameHidden(shownHidden, state.prefs.hidden || {});
  if (listChanged || hiddenChanged) {
    state.watchlist = shownList; state.prefs.hidden = shownHidden;
    local.set("watchlist", [...shownList]); local.set("prefs", state.prefs);
    render();
    if ($("film").open && location.hash.startsWith("#film/")) openFilm(hashParts().id);
  }
  return true;
}

async function loadProfile() {
  state.profileFailed = false;
  let { data, error } = await sb.from("profiles").select("subscribed,prefs,watchlist,display_name,friend_code").eq("id", state.user.id).maybeSingle();
  // The friends columns arrive with a database update; until it's been applied, load without them.
  if (error) ({ data, error } = await sb.from("profiles").select("subscribed,prefs,watchlist").eq("id", state.user.id).maybeSingle());
  if (error || !data) {
    console.error("Loading profile failed:", error?.message);
    state.profileFailed = true;
    if ($("account").open) renderAccount();
    return;
  }
  state.profile = data;
  // Merge: the account's settings win if it has any; local watchlist items are added to the account.
  const remote = data.prefs || {};
  const localHidden = state.prefs.hidden || {};
  if (Object.keys(remote).length) state.prefs = withDefaults(remote);
  // A brand-new account takes on this device's list; after that the account's list is the truth, with this device's unsaved
  // changes on top. (Merging the two would bring back films removed on another device.)
  // The same goes for hidden films.
  const first = !Object.keys(remote).length;
  if (first && !state.prefs.region) state.prefs.region = state.region;  // a new account starts with the location in use here
  if (first) { wlChange([...state.watchlist], true); for (const [k, v] of Object.entries(localHidden)) hidChange(k, v); }
  state.watchlist = wlApply(data.watchlist || []);
  state.prefs.hidden = hidApply(remote.hidden || {});
  if (state.data) adoptSaleDates();
  const accountRegion = !urlRegion && state.prefs.region && REGIONS.some((r) => r.key === state.prefs.region) ? state.prefs.region : "";
  local.set("prefs", state.prefs); local.set("watchlist", [...state.watchlist]);
  if (first || wlPending.add.size || wlPending.del.size || hidPending.del.size || Object.keys(hidPending.set).length) await saveAccount({}, first);
  render();
  refreshAvatar();
  if (accountRegion && accountRegion !== state.region) loadRegion(accountRegion);  // the account remembers the location, so a new device opens on it
  if (state.askName) askForName(data);
  else if ($("account").open) renderAccount();  // the dialog may already be open: show the loaded settings
  if (data.friend_code) loadFriends();
  loadPlans();
  loadFriendPlans();
}

let friendsSeq = 0;
// What friends added lately, for the feed (friends_feed). Without the database update it is simply empty.
async function loadFriendFeed() {
  const uid = state.user?.id;
  if (!sb || !uid) return;
  const { data, error } = await sb.rpc("friends_feed");
  if (state.user?.id !== uid) return;
  state.friendEvents = error ? [] : (data || []).map((r) => ({ id: r.friend_id, name: r.name, film: r.film, at: utcToLocal(r.added_at) }));
  if (state.page === "feed") renderFeed();
  renderNav();
}
async function loadFriends() {
  if (!sb || !state.user) return;
  const uid = state.user.id, seq = ++friendsSeq;
  const { data, error } = await sb.rpc("friends_watchlists");
  if (state.user?.id !== uid || seq !== friendsSeq) return;  // signed out or in as someone else meanwhile, or a newer load is under way
  if (error) { console.error("Loading friends failed:", error.message); state.friendsError = true; if ($("account").open && !typing()) renderAccount(); return; }
  loadFriendFeed();
  const fresh = (data || []).map((r) => ({ id: r.friend_id, name: r.name, list: new Set(r.watchlist || []) }));
  const sig = (fs) => JSON.stringify(fs.map((f) => [f.id, f.name, [...f.list].sort()]));
  const same = sig(fresh) === sig(state.friends) && !state.friendsError;
  state.friendsError = false;
  state.friendsAt = Date.now();
  if (same) return;
  state.friends = fresh;
  render();
  if ($("account").open && !typing()) renderAccount();  // not while something is being typed in it
  if ($("film").open && location.hash.startsWith("#film/")) openFilm(hashParts().id);  // a film sheet that's already open
}
const typing = () => { const a = document.activeElement; return $("account").contains(a) && a.matches("input") && !!(a.value || a.defaultValue); };  // a box in the account dialog with text in it
document.addEventListener("visibilitychange", () => {  // coming back to the app: friends may have added you or changed their lists
  if (document.visibilityState !== "visible" || !state.user || !state.profile) return;
  syncWatchlist();
  if (state.profile.friend_code && Date.now() - state.friendsAt > 60000) loadFriends();
  if (Date.now() - state.friendPlansAt > 60000) loadFriendPlans();  // friends may have joined showings meanwhile
});

// Preferences: what else shows in the film list besides films. Kept on this device, and in the account when signed in.
const PREF_KINDS = [["short", "Shorts", "Short film programmes."], ["stage", "Live & stage", "Opera, ballet, theatre and concerts."], ["talk", "Talks & events", "Lectures, workshops, quizzes and special evenings."]];
function openPrefs() { state.acctView = "prefs"; renderAccount(); $("account").showModal(); $("account").scrollTop = 0; }
function renderPrefs(msg) {
  const hide = new Set(state.prefs.hideKinds || []);
  $("accountBody").innerHTML = `<h2 id="accountTitle">Preferences</h2>
    <p class="lead">Films are always listed. Choose what else you'd like to see in the list${state.user ? ", and in your email notifications" : ""}.</p>
    <div class="subh">Also show</div>
    ${PREF_KINDS.map(([k, l, d]) => `<label class="opt"><input type="checkbox" data-pref-kind="${k}"${hide.has(k) ? "" : " checked"}><span>${l}<small>${d}</small></span></label>`).join("")}
    <p class="hint">Searching always finds everything, whatever you choose here.</p>${msg}`;
}
$("account").addEventListener("change", (e) => {
  const k = e.target.dataset?.prefKind;
  if (!k) return;
  const hidden = new Set(state.prefs.hideKinds || []);
  e.target.checked ? hidden.delete(k) : hidden.add(k);
  state.prefs.hideKinds = KINDS.map(([x]) => x).filter((x) => hidden.has(x));
  savePrefs(); render(); renderAccount();
});
$("prefsLink").addEventListener("click", openPrefs);


function renderAccount(message = "", isErr = false) {
  const body = $("accountBody");
  $("account").classList.toggle("wide", (!!state.user && !!state.profile && state.acctView !== "name") || state.acctView === "prefs");
  const msg = message ? `<div class="msg${isErr ? " err" : ""}">${esc(message)}</div>` : "";
  if (state.acctView === "location") { $("account").classList.remove("wide"); renderLocation(); return; }
  if (state.acctView === "prefs") { renderPrefs(msg); return; }
  if (!state.user && state.pendingEmail) { // step 2: type the code from the email
    body.innerHTML = `<h2 id="accountTitle">Enter your code</h2>
      <p>We sent a sign-in code to <b>${esc(state.pendingEmail)}</b>. It works on any device, so you can read the email on your phone and type the code here.</p>
      <form class="signin" id="codeForm"><input id="code" required inputmode="numeric" autocomplete="one-time-code" pattern="[0-9]{6,10}"
        maxlength="10" placeholder="123456" aria-label="Sign-in code">
      <button class="btn accent" type="submit">Sign in</button></form>
      <div class="row" style="margin-top:10px"><button class="linkbtn" id="resendCode">Send a new code</button>
      <button class="linkbtn" id="otherEmail">Use a different email</button></div>${msg}`;
    setTimeout(() => $("code")?.focus(), 0);
    return;
  }
  if (!state.user) { // step 1: email
    const want = state.pendingWatch && findFilm(state.pendingWatch);
    if (state.pendingFriend && !want) {
      const c = state.pendingFriend.replace(/[^A-Za-z0-9]/g, "").toUpperCase();
      body.innerHTML = `<h2 id="accountTitle">Sign in to add a friend</h2>
        <p class="lead">You've been invited to Cinecrab. Sign in or sign up and you'll be friends as soon as you're in.</p>
        ${googleBlock()}<form class="signin" id="signinForm"><input type="email" id="email" required placeholder="you@example.com" autocomplete="email">
        <button class="btn accent" type="submit">Send code</button></form>
        <p class="alt">Using Cinecrab from your Home Screen? Links open in Safari, which keeps its own sign-in. Instead, copy this code, open Cinecrab from your Home Screen and enter it under the Friends tab (Films → Friends).</p>
        <div class="codebox">${esc(fmtCode(c))}</div>
        <div class="row codebtns"><button class="btn ghost" data-friend="copyinvite">Copy code</button></div>${msg}`;
      return;
    }
    body.innerHTML = want ? `<h2 id="accountTitle">Sign in to save to your watchlist</h2>
      <p><b>${esc(titleOf(want))}</b> will be added as soon as you're in. Your watchlist is saved to your account, so it follows you to other devices and you can get an email when films on it go on sale.</p>
      <p>${googleOn() ? "Continue with Google, or enter your email and we'll send a one-time code" : "Enter your email and we'll send a one-time code"}. No password, and new emails get an account automatically.</p>
      ${googleBlock()}<form class="signin" id="signinForm"><input type="email" id="email" required placeholder="you@example.com" autocomplete="email">
      <button class="btn accent" type="submit">Send code</button></form>${msg}` : `<h2 id="accountTitle">Sign in or sign up</h2>
      <p>${googleOn() ? "One click with Google, or enter your email and we'll send you a one-time code" : "Enter your email and we'll send you a one-time code"}. No password. Signing in syncs your watchlist and filters across devices, and lets you get the daily email of films newly on sale.</p>
      ${googleBlock()}<form class="signin" id="signinForm"><input type="email" id="email" required placeholder="you@example.com" autocomplete="email">
      <button class="btn accent" type="submit">Send code</button></form>${msg}`;
    return;
  }
  if (!state.profile) { // signed in, but this account's saved settings haven't arrived yet
    body.innerHTML = `<h2 id="accountTitle">Your account</h2><div class="who">${esc(state.user.email)}</div>
      <p>${state.profileFailed ? "Couldn't load your saved settings. Close this and try again in a moment." : "Loading your settings…"}</p>${msg}`;
    return;
  }
  const p = state.profile;
  if (state.acctView === "name") { renderNameStep(msg); return; }
  if (state.acctView === "email") { renderEmailSettings(msg); return; }
  renderProfile(msg);
}

// ---- account menu (the avatar's dropdown) and its panels: Profile, Friends, Email notifications
const menuIcon = (d) => `<svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true"><path d="${d}" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
const MENU_ICONS = {
  profile: menuIcon("M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4 21c0-4.4 3.6-7 8-7s8 2.6 8 7"),
  prefs: menuIcon("M4 7h9M17 7h3M4 17h3M11 17h9M15 4v6M9 14v6"),
  friends: menuIcon("M9 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7zM2.5 20c0-3.6 2.9-6 6.5-6s6.5 2.4 6.5 6M16 4.3a3.5 3.5 0 0 1 0 6.4M18 14.4c2 .7 3.5 2.4 3.5 5.6"),
  email: menuIcon("M4 6h16a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1zM3.5 7.5l8.5 6 8.5-6"),
  signin: menuIcon("M9 4H6a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h3M14 8l4 4-4 4M18 12H8"),
  location: menuIcon("M12 22s7-6.2 7-12a7 7 0 0 0-14 0c0 5.8 7 12 7 12zM12 12.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5z"),
  signout: menuIcon("M15 4h3a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-3M10 8l-4 4 4 4M6 12h10"),
};
const emailStatus = () => {
  if (!state.profile) return "";
  if (!state.profile.subscribed) return "Off";
  const names = REGIONS.filter((r) => (state.prefs.regions || ["oslo"]).includes(r.key)).map((r) => r.name);
  return `${state.prefs.frequency === "weekly" ? "Weekly" : "Daily"} · ${names.length > 2 ? names.length + " regions" : names.join(", ") || "no region"}`;
};
const prefsStatus = () => {
  const on = PREF_KINDS.filter(([k]) => !(state.prefs.hideKinds || []).includes(k)).map(([, l]) => l);
  return on.length ? `Also ${on.length > 2 ? on.length + " more" : on.join(", ")}` : "Films only";
};
const regionName = () => REGIONS.find((r) => r.key === state.region)?.name || "";
// The menu behind the top-right button, for everyone: the location (set once), and either sign in or the account's own items.
function renderAcctMenu() {
  const item = (k, label, status) => `<button role="menuitem" data-open="${k}"><span class="mi">${MENU_ICONS[k]}</span>${label}${status ? `<small>${esc(status)}</small>` : ""}</button>`;
  if (!state.user) {
    $("acctMenu").innerHTML = `${item("location", "Location", regionName())}${typeof sb !== "undefined" && sb ? `<div class="menusep"></div>${item("signin", "Sign in or register")}` : ""}`;
    return;
  }
  const p = state.profile, name = p?.display_name || "";
  $("acctMenu").innerHTML = `<div class="menuhead">${name ? `<b>${esc(name)}</b>` : ""}<span>${esc(state.user.email)}</span></div><div class="menusep"></div>
    ${item("profile", "Profile")}
    ${item("location", "Location", regionName())}
    ${p?.friend_code ? item("friends", "Friends", state.friends.length ? `${state.friends.length} friend${state.friends.length > 1 ? "s" : ""}` : "Add friends") : ""}
    ${item("email", "Email notifications", emailStatus())}
    ${item("prefs", "Preferences", prefsStatus())}
    <div class="menusep"></div>
    <button role="menuitem" data-open="signout" class="signout"><span class="mi">${MENU_ICONS.signout}</span>Sign out</button>`;
}
// The location panel: one tap, and it's remembered (on this device, and in the account when signed in).
function renderLocation() {
  $("accountBody").innerHTML = `<h2 id="accountTitle">Location</h2><p>Which cinemas' programme to show. You only need to set this once.</p>
    <div class="regions">${REGIONS.map((r) => `<button type="button" class="region" data-region="${r.key}" aria-pressed="${r.key === state.region}">${esc(r.name)}</button>`).join("")}</div>`;
}
function pickRegion(key) {
  if ($("account").open) $("account").close();
  if (key === state.region) return;
  state.prefs.region = key;
  savePrefs();
  loadRegion(key);
}
$("accountBody").addEventListener("click", (e) => { const b = e.target.closest("[data-region]"); if (b) pickRegion(b.dataset.region); });
$("accountBtn").addEventListener("click", () => { renderAcctMenu(); toggleMenu($("accountBtn"), $("acctMenu")); });
$("acctMenu").addEventListener("click", async (e) => {
  const b = e.target.closest("[data-open]");
  if (!b) return;
  closeMenus();
  if (b.dataset.open === "friends") { showFriendsTab(); return; }
  if (b.dataset.open === "signout") { await sb.auth.signOut(); toast("Signed out"); return; }
  state.acctView = b.dataset.open === "signin" ? "" : b.dataset.open;
  renderAccount();
  $("accountBtn").focus();  // where focus returns when the panel closes
  $("account").showModal();
  $("account").scrollTop = 0;
});

// Right after signing in: an account with no name yet is asked for one, once (friends see it instead of the email). Google's
// name is filled in. Otherwise a sign-in that kept the dialog open (see the code form) closes it here.
function askForName(p) {
  state.askName = false;
  const asked = local.get("askedName", []);
  if (!p.display_name && "friend_code" in p && !asked.includes(state.user.id)) {
    local.set("askedName", [...asked, state.user.id].slice(-20));
    state.acctView = "name";
    renderAccount();
    if (!$("account").open) $("account").showModal();
    return;
  }
  if ($("account").open && !state.acctView && !state.pendingFriend && !state.pendingWatch) { $("account").close(); toast("Signed in. Your watchlist and filters now sync across devices."); }
  else if ($("account").open) renderAccount();
  else if (state.user) toast("Signed in. Your watchlist and filters now sync across devices.");
}
function renderNameStep(msg) {
  const suggested = (state.user.metaName || "").slice(0, 40);
  $("accountBody").innerHTML = `<h2 id="accountTitle">You're in</h2>
    <p>What should friends call you? They see this name instead of your email. You can change it any time under Profile.</p>
    <form class="signin" id="nameStepForm"><input type="text" id="stepName" maxlength="40" required value="${esc(suggested)}" placeholder="Your name" autocomplete="name" aria-label="Your name">
    <button class="btn accent" type="submit">Save</button></form>
    <div class="row" style="margin-top:10px"><button class="linkbtn" id="skipName">Skip for now</button></div>${msg}`;
  setTimeout(() => $("stepName")?.focus(), 0);
}

function renderProfile(msg) {
  const p = state.profile;
  $("accountBody").innerHTML = `<h2 id="accountTitle">Profile</h2>
    <div class="subh">Email</div><div class="who">${esc(state.user.email)}</div>
    <p class="hint">What you sign in with, and where notification emails go.</p>
    ${p.friend_code ? `<form class="signin namef" id="nameForm"><label for="dispName" class="subh">Name</label>
      <input type="text" id="dispName" maxlength="40" value="${esc(p.display_name || "")}" placeholder="${esc(state.user.email)}" autocomplete="off">
      <p class="hint">Shown to your friends. Left empty, they see your email.</p>
      <button class="btn ghost" type="submit">Save name</button></form>` : ""}${msg}`;
}

function renderEmailSettings(msg) {
  const p = state.profile, on = !!p.subscribed, freq = state.prefs.frequency || "daily", regs = state.prefs.regions || ["oslo"];
  const n = state.prefs.cinemas.length;
  const filters = [n ? `${n} chosen cinema${n > 1 ? "s" : ""}` : "all cinemas", state.prefs.hideDubbed ? "original language only" : "", state.prefs.englishSubs ? "English subtitles only (Oslo)" : "", state.prefs.audioEnNo ? "English or Norwegian audio only (Costa del Sol)" : ""].filter(Boolean).join(", ");
  const names = REGIONS.filter((r) => regs.includes(r.key)).map((r) => r.name);
  const summary = !on ? "Email is off. You won't get any emails from Cinecrab."
    : !names.length ? "Pick at least one region to get emails."
    : `You'll get ${freq === "weekly" ? "one email on Fridays" : "an email each morning there's news"} for ${nameList(names)}, with films newly on sale${state.prefs.announcements ? " and newly announced films" : ""}${state.prefs.watchlistAlways ? ", plus anything on your watchlist" : ""}.`;
  $("accountBody").innerHTML = `<h2 id="accountTitle">Email notifications</h2>
    <p class="lead">Hear about films as soon as they're on sale, without checking the site. Sent only when there's something new for you, and never more than once a day.</p>
    <label class="opt master"><input type="checkbox" id="optSub"${on ? " checked" : ""}>
      <span>Email me about new films<small>Sent to ${esc(state.user.email)}. Every email has an unsubscribe link.</small></span></label>
    <fieldset class="emailopts"${on ? "" : " disabled"}>
      <div class="subh">How often</div>
      <div class="cardopts">${[["daily", "Daily", "An email each morning, only on days with something new."], ["weekly", "Weekly", "One email on Fridays with everything new that week."]]
        .map(([v, t, d]) => `<label class="cardopt"><input type="radio" name="freq" value="${v}"${freq === v ? " checked" : ""}><b>${t}</b><small>${d}</small></label>`).join("")}</div>
      <div class="subh">Where</div>
      <div class="chips">${REGIONS.map((r) => `<label class="opt-chip"><input type="checkbox" data-optregion="${r.key}"${regs.includes(r.key) ? " checked" : ""}> ${r.name}</label>`).join("")}</div>
      <p class="hint">One email per region, at 9:00 local time.</p>
      <div class="subh">What's included</div>
      <label class="opt"><input type="checkbox" checked disabled><span>Films newly on sale<small>Always included. Your film filters apply: ${esc(filters)}.</small></span></label>
      <label class="opt"><input type="checkbox" id="optAnn"${state.prefs.announcements ? " checked" : ""}>
        <span>Newly announced films<small>Films that just got a Norwegian release date or showings, before tickets are on sale.</small></span></label>
      <label class="opt"><input type="checkbox" id="optWatch"${state.prefs.watchlistAlways ? " checked" : ""}>
        <span>Watchlist films, always<small>Email me when a film on my watchlist goes on sale, even if my filters would hide it.</small></span></label>
    </fieldset>
    <div class="summary">${esc(summary)}</div>${msg}`;
}

const personIcon = `<svg class="ico" width="17" height="17" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="8" r="4" fill="none" stroke="currentColor" stroke-width="2"/><path d="M4 21c0-4.4 3.6-7 8-7s8 2.6 8 7" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>`;
// The header's account button: a filled "Sign in" (a person icon when the header is tight), or a round avatar with an initial.
function paintAccount(signedIn, initial, email = "") {
  const ab = $("accountBtn");
  if (signedIn) ab.textContent = initial; else ab.innerHTML = personIcon;
  ab.classList.toggle("guest", !signedIn);
  ab.classList.toggle("avatar", signedIn);
  ab.setAttribute("aria-label", signedIn ? `Account${email ? ` (${email})` : ""}` : "Menu");
}
// What was last shown (signed in as whom, with which initial) is remembered, so the next visit paints that straight away instead of
// "Sign in" and then the avatar, and doesn't change again once the saved session and the profile have been checked.
const initialOf = (s) => shortName(s)[0]?.toUpperCase() || "?";
function avatarInitial() {
  if (state.profile) return initialOf(state.profile.display_name || state.user.email);
  const c = local.get("acct", null);  // profile not loaded yet: keep what was shown last time for this account
  return c && c.id === state.user.id && c.i ? c.i : initialOf(state.user.email);
}
let lastRealUser = null;
function setUser(session) {
  const anon = !!session?.user?.is_anonymous;
  state.guest = anon ? { id: session.user.id } : null;
  const meta = session?.user?.user_metadata || {};
  state.user = session?.user && !anon ? { id: session.user.id, email: session.user.email, metaName: meta.full_name || meta.name || "" } : null;
  if (lastRealUser && lastRealUser !== (state.user?.id || null)) clearPlansState();  // signed out, or into a different account
  lastRealUser = state.user?.id || null;
  if (state.user) {
    paintAccount(true, avatarInitial(), state.user.email);
    if (!local.get("acct", null)) local.set("acct", { id: state.user.id, i: avatarInitial() });
  } else { paintAccount(false); local.set("acct", null); }
  if (!state.user) closeMenus();
  if (!state.user) { state.profile = null; state.friends = []; state.friendEvents = []; state.acctView = ""; }
  renderAccount();
  fitHeader();
}
function refreshAvatar() {
  if (!state.user) return;
  const i = avatarInitial();
  $("accountBtn").textContent = i;
  if (state.profile) local.set("acct", { id: state.user.id, i });
}

// The header keeps the title and its buttons on one row, compacting only as far as it must (how wide it is depends on
// the location's name and on being signed in): the location loses its pin, then
// "Sign in" becomes an icon, then the location loses its arrow, then the title gets a little smaller. If even that
// doesn't fit, the buttons wrap under the title rather than run off the screen.
const FIT_STEPS = ["fit-title"];
function fitHeader() {
  const top = document.querySelector(".top"), h1 = top.querySelector("h1"), right = top.querySelector(".topright");
  const gap = parseFloat(getComputedStyle(top).columnGap) || 0;
  const nav = top.querySelector(".mainnav"), navW = nav && getComputedStyle(nav).position !== "fixed" ? nav.offsetWidth + gap : 0;  // the nav sits in the row on tablets and desktop
  const fits = () => h1.offsetWidth + gap + navW + right.offsetWidth <= top.clientWidth;
  top.classList.remove(...FIT_STEPS);
  for (const step of FIT_STEPS) { if (fits()) return; top.classList.add(step); }
}
let topWidth = 0;
new ResizeObserver(([e]) => { if (e.contentRect.width !== topWidth) { topWidth = e.contentRect.width; fitHeader(); } }).observe(document.querySelector(".top"));
document.fonts.ready.then(fitHeader);  // the title's font changes its width once it loads

paintAccount(false);  // a person icon until we know better (the saved sign-in is painted next)
if (sb) {
  const seen = local.get("acct", null);
  if (seen && seen.i) paintAccount(true, seen.i);  // as last time, until the saved session has been checked (setUser)
  const sendCode = async (email) => {
    let captcha;
    try { captcha = await captchaToken(); } catch (e) { return `Couldn't send a code: the check failed (${e?.message || e}).`; }
    const { error } = await sb.auth.signInWithOtp({ email, options: { shouldCreateUser: true, ...(captcha ? { captchaToken: captcha } : {}) } });
    if (error) return error.status === 429 || /rate|seconds/i.test(error.message)
      ? "Wait a minute before asking for another code." : `Couldn't send a code: ${error.message}`;
    state.pendingEmail = email;
    try { sessionStorage.setItem("kino:pendingEmail", email); } catch {}
    return "";
  };
  $("account").addEventListener("submit", async (e) => {
    if (e.target.id !== "signinForm" && e.target.id !== "codeForm") return;  // the × button's own form must be allowed to close the dialog
    e.preventDefault();
    const btn = e.target.querySelector("button[type=submit]");
    if (e.target.id === "signinForm") {
      btn.disabled = true;
      const err = await sendCode($("email").value.trim());
      btn.disabled = false;
      renderAccount(err, !!err);
    } else if (e.target.id === "codeForm") {
      btn.disabled = true;
      state.askName = true;  // a fresh sign-in: once the account loads, ask for a name if it has none (askForName)
      const { error } = await sb.auth.verifyOtp({ email: state.pendingEmail, token: $("code").value.trim(), type: "email" });
      btn.disabled = false;
      if (error) { state.askName = false; renderAccount("That code didn't work. Check it, or send a new one (codes expire after an hour).", true); return; }
      state.pendingEmail = "";
      try { sessionStorage.removeItem("kino:pendingEmail"); } catch {}
      // The dialog stays open (on "Loading your settings…") until the account has loaded: askForName then asks for a name, or closes it.
    }
  });
  $("account").addEventListener("change", async (e) => {
    if (e.target.id === "optSub") {
      state.profile = { ...state.profile, subscribed: e.target.checked };
      await pushProfile({ subscribed: e.target.checked });
      renderAccount(e.target.checked ? "Subscribed. You'll get an email in the morning on days when there is something new." : "Unsubscribed.");
    } else if (e.target.name === "freq") {
      state.prefs.frequency = e.target.value; savePrefs(); renderAccount();
    } else if (e.target.dataset.optregion) {
      const k = e.target.dataset.optregion, cur = new Set(state.prefs.regions || ["oslo"]);
      e.target.checked ? cur.add(k) : cur.delete(k);
      state.prefs.regions = REGIONS.map((r) => r.key).filter((x) => cur.has(x));
      savePrefs(); renderAccount();
    } else if (e.target.id === "optAnn") {
      state.prefs.announcements = e.target.checked; savePrefs(); renderAccount();
    } else if (e.target.id === "optWatch") {
      state.prefs.watchlistAlways = e.target.checked; savePrefs(); renderAccount();
    }
  });
  $("account").addEventListener("click", async (e) => {
    if (e.target.closest("#googleBtn")) { signInWithGoogle(e.target.closest("#googleBtn")); return; }
    if (e.target.id === "resendCode") {
      const err = await sendCode(state.pendingEmail);
      renderAccount(err || `New code sent to ${state.pendingEmail}.`, !!err);
    } else if (e.target.id === "otherEmail") {
      state.pendingEmail = "";
      try { sessionStorage.removeItem("kino:pendingEmail"); } catch {}
      renderAccount();
    }
  });
  sb.auth.onAuthStateChange((event, session) => {
    const had = state.user?.id;
    state.authReady = true;
    setUser(session);
    if (state.user && state.user.id !== had) setTimeout(loadProfile, 0);
    else if (state.guest) setTimeout(loadPlans, 0);
    settlePendingWatch();
    renderWatchInvite();
    settlePendingFriend();
  });

  // Friends: add by code, share, remove (the Friends tab), and the name (Profile).
  async function redeemFriendCode(raw) {
    const { data, error } = await sb.rpc("redeem_friend_code", { code: extractCode(raw) });
    if (error) return { msg: "Couldn't add the friend. Try again in a moment.", err: true, retry: true };
    const who = shortName(data.name);
    if (data.status === "ok") { await loadFriends(); return { msg: `You and ${who} are now friends.` }; }
    if (data.status === "already") { await loadFriends(); return { msg: `You and ${who} are already friends.` }; }
    if (data.status === "self") return { msg: "That's your own code. Send it to a friend instead.", err: true };
    return { msg: "That code wasn't recognised. Check it and try again.", err: true };
  }
  let settling = false;
  async function settlePendingFriend() {
    const code = state.pendingFriend;
    if (!code || settling) return;
    if (!state.user) { promptSignIn(); return; }
    settling = true;
    const r = await redeemFriendCode(code);
    settling = false;
    if (!r.retry) {  // an answer, good or bad; a network error keeps the invite for the next try
      state.pendingFriend = "";
      try { sessionStorage.removeItem("kino:pendingFriend"); } catch {}
    }
    if ($("account").open) $("account").close();
    toast(r.msg);
    if (!r.err) showFriendsTab();
  }
  async function unfriend(id) {
    const fr = state.friends.find((x) => x.id === id), me = state.user.id;
    if (!fr || !confirm(`Remove ${fr.name} as a friend? You'll stop seeing each other's watchlists.`)) return "";
    const { data, error } = await sb.from("friendships").delete().or(`and(a.eq.${me},b.eq.${id}),and(a.eq.${id},b.eq.${me})`).select();
    if (error || !data?.length) return "Couldn't remove them. Try again in a moment.";
    await loadFriends();
    return `Removed ${fr.name}.`;
  }
  $("wlInvite").addEventListener("click", (e) => { if (e.target.closest("[data-wl=signin]")) promptSignIn(); });
  // The same controls live in the Friends tab's panel (no friends yet) and in the dialog (opened by "Add friend").
  const syncAdd = (host) => { const i = host.querySelector("[name=code]"), b = host.querySelector("[data-fr-form] [type=submit]"); if (b && i) b.disabled = !i.value.trim(); };
  for (const host of [$("friendsPanel"), $("friendsAddBody"), $("feedPage")]) {
    host.addEventListener("click", async (e) => {
      const b = e.target.closest("[data-fr]");
      if (!b) return;
      const what = b.dataset.fr;
      if (what === "signin") promptSignIn();
      else if (what === "share") toast(await clip(inviteLink()) ? "Invite link copied" : "Couldn't copy the link");
      else if (what === "remove") { const m = await unfriend(b.dataset.id); if (m) toast(m); }
    });
    host.addEventListener("input", () => syncAdd(host));
    host.addEventListener("submit", async (e) => {
      const form = e.target.closest("[data-fr-form]");
      if (!form) return;
      e.preventDefault();
      const input = form.querySelector("[name=code]"), btn = form.querySelector("[type=submit]");
      if (!input.value.trim()) { input.focus(); return; }
      btn.disabled = true;
      const r = await redeemFriendCode(input.value);
      btn.disabled = false;
      toast(r.msg);
      if (!r.err) { input.value = ""; if ($("friendsAdd").open) $("friendsAdd").close(); renderFriendsPanel(true); renderFriendsDialog(); } else syncAdd(host);
    });
  }
  $("addFriendBtn").addEventListener("click", () => {
    if (!state.user) { promptSignIn(); return; }
    if (!state.profile?.friend_code) { toast(state.profileFailed ? "Couldn't load your account. Try again in a moment." : "Loading your account…"); return; }
    $("friendsAdd").showModal(); renderFriendsDialog();
  });
  closeOnBackdrop($("friendsAdd"));
  $("account").addEventListener("click", async (e) => {  // the invite page's "Copy code" (signed out)
    const b = e.target.closest('[data-friend="copyinvite"]');
    if (!b) return;
    const ok = await clip(fmtCode(state.pendingFriend.replace(/[^A-Za-z0-9]/g, "").toUpperCase()));
    renderAccount(ok ? "Code copied." : "Couldn't copy. Select the code and copy it.", !ok);
  });
  $("account").addEventListener("click", (e) => {
    if (e.target.id !== "skipName") return;
    state.acctView = "";
    $("account").close();
    toast("Signed in. You can add a name any time under Profile.");
  });
  $("account").addEventListener("submit", async (e) => {
    if (e.target.id === "nameStepForm") {
      e.preventDefault();
      const v = $("stepName").value.trim().slice(0, 40);
      if (!v) return;
      e.target.querySelector("button").disabled = true;
      state.profile = { ...state.profile, display_name: v };
      const ok = await pushProfile({ display_name: v });
      refreshAvatar();
      if (!ok) { e.target.querySelector("button").disabled = false; renderAccount("Couldn't save your name. Try again in a moment.", true); return; }
      state.acctView = "";
      $("account").close();
      toast(`Thanks, ${v}. You're signed in.`);
      return;
    }
    if (e.target.id === "nameForm") {
      e.preventDefault();
      const v = $("dispName").value.trim().slice(0, 40);
      state.profile = { ...state.profile, display_name: v || null };
      const ok = await pushProfile({ display_name: v || null });
      refreshAvatar();
      renderAccount(ok ? "Name saved." : "Couldn't save your name. Try again in a moment.", !ok);
    }
  });
}

// An invite link (?friend=CODE): remember the code; it's redeemed once we know who's signed in (settlePendingFriend).
function takeFriendLink() {
  const u = new URL(location.href), code = u.searchParams.get("friend");
  if (!code) return;
  u.searchParams.delete("friend");
  history.replaceState(null, "", u.pathname + u.search + u.hash);
  if (!sb) return;
  state.pendingFriend = code.slice(0, 20);
  try { sessionStorage.setItem("kino:pendingFriend", state.pendingFriend); } catch {}
}

async function handleUnsubscribe() {
  const token = new URLSearchParams(location.search).get("unsubscribe");
  if (!token) return;
  history.replaceState(null, "", location.pathname + location.hash);
  const banner = $("banner");
  banner.hidden = false;
  if (!sb) { banner.textContent = "Unsubscribing isn't available right now. Try the link again later."; return; }
  const { data, error } = await sb.rpc("unsubscribe", { token });
  banner.textContent = error ? `Couldn't unsubscribe: ${error.message}` : data ? "You're unsubscribed from the daily email. You can turn it back on under Account." : "That unsubscribe link wasn't recognised. Sign in and turn the email off under Account.";
}

// ---------------------------------------------------------------- boot
// Ratings saved by extension/ show at once, without waiting for the next programme update. Only films the data has no rating
// for: the saved one may be older than the data's, and the update (which compares their dates) brings a newer one.
async function overlayRatings(films) {
  const known = films.filter((f) => !f.ext?.lbRating && (f.ext?.tmdb || f.ext?.imdb));
  if (!sb || !known.length) return;
  try {
    const { data } = await sb.rpc("lb_ratings_for", { tmdbs: known.map((f) => Number(f.ext.tmdb)).filter(Boolean), imdbs: known.map((f) => f.ext.imdb).filter(Boolean) });
    let changed = false;
    for (const f of known) {
      const r = (data || []).find((x) => x.tmdb && x.tmdb === Number(f.ext.tmdb)) || (data || []).find((x) => x.imdb && x.imdb === f.ext.imdb);
      if (!r) continue;
      f.ext.lb = r.slug;
      if (r.rating) f.ext.lbRating = Number(r.rating);
      changed = true;
    }
    if (changed && state.data.films === films) { render(); refreshSheet(); }  // an open film page too
  } catch (e) { console.error("Reading ratings failed:", e.message); }  // the data file's ratings stay
}
async function loadRegion(key) {
  const reg = REGIONS.find((r) => r.key === key) || REGIONS[0];
  state.region = reg.key;
  local.set("region", reg.key);
  setClock(reg.tz);
  const url = new URL(location.href);
  if (reg.key === "oslo") url.searchParams.delete("r"); else url.searchParams.set("r", reg.key);
  history.replaceState(null, "", url.pathname + url.search + url.hash);
  $("sub").textContent = `Loading ${reg.name}…`;
  try {
    const r = await fetch(`${window.KINO_BASE || ""}data/${reg.file}`, { cache: "no-cache" });
    state.data = await r.json();
    // How far ahead each cinema has published: a film that stops well before this is really ending.
    state.horizon = {};
    for (const f of state.data.films) for (const s of f.shows) if (s.t > (state.horizon[s.cinema] || "")) state.horizon[s.cinema] = s.t;
    if (adoptSaleDates()) savePrefs();
  } catch (e) {
    $("sub").textContent = `Couldn't load the ${reg.name} programme. Reload to try again.`;
    $("grid").innerHTML = ""; $("feedPage").innerHTML = "";  // no placeholders for something that isn't coming
    return;
  }
  try { const u = await fetch("updates.json", { cache: "no-cache" }); state.updates = u.ok ? await u.json() : []; } catch { state.updates = []; }  // optional: a missing file is no updates
  const g = state.data.generated;
  $("sub").textContent = `${state.data.location} · ${state.data.sources || "Filmweb + Cinemateket"} · updated ${dayLabel(g, { short: true })} ${hhmm(g)}`;
  // Where the listings come from, and the notice TMDB requires; anything about tickets belongs with the showings.
  const src = (url, name) => `<a href="${url}" target="_blank" rel="noopener">${name}</a>`;
  const SOURCES = {
    oslo: [src("https://www.filmweb.no", "Filmweb"), src("https://www.cinemateket.no", "Cinemateket"), src("https://filmklubb.revier.no", "Revier Film Club"),
      src("https://deichman.hoopla.no", "Deichman Bjørvika"), src("https://www.sommerrohouse.com/kultur/filmopplevelser/", "Sommerro"),
      src("https://cinemaneuf.apps.neuf.no", "Cinema Neuf"), src("https://www.oslofilmrullklubb.no", "Oslo Filmrullklubb")],
    winnipeg: [src("https://moviescout.ca", "MovieScout"), src("https://www.cinemaclock.com", "CinemaClock"), src("https://davebarbercinematheque.com", "Dave Barber Cinematheque")],
    costadelsol: [src("https://www.carteleracines.es", "CarteleraCines.es"), src("https://www.mk2cines.es/miramar-fuengirola/es/miramar-fuengirola/vose", "mk2")],
    westman: [src("https://www.cinemaclock.com", "CinemaClock"), src("https://moviescout.ca", "MovieScout"), src("https://evanstheatre.ca", "Evans Theatre")],
  };
  $("foot").innerHTML = `Listings from ${nameList(SOURCES[reg.key] || SOURCES.westman)}.`
    + (reg.key === "costadelsol" ? " Some ticket links may pay CarteleraCines a commission." : "")
    + " This product uses the TMDB API but is not endorsed or certified by TMDB.";
  document.title = `Cinecrab · ${reg.name}`;
  if (!state.routed) state.page = /^#(feed|new)$/.test(location.hash) ? "feed" : "films";  // which page we open on (Films unless asked for the feed), before anything is drawn
  render();
  route();
  overlayRatings(state.data.films);
}

// First visit on a device whose time zone is one of ours: offer that location (once). Everyone else just gets Oslo.
function maybeRegionHint() {
  if (!regionUnset || state.regionHinted) return;
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || "";
  const guess = tz === "America/Winnipeg" ? "winnipeg" : tz === "Europe/Madrid" || tz === "Atlantic/Canary" ? "costadelsol" : "";
  const target = REGIONS.find((r) => r.key === guess);
  if (!target || target.key === state.region) return;
  state.regionHinted = true;
  const banner = $("banner"), here = regionName();
  banner.innerHTML = `Showing ${esc(here)}. In ${esc(target.name)}? <button type="button" class="linkbtn" data-hint="switch">Show ${esc(target.name)}</button> <button type="button" class="linkbtn" data-hint="keep">Keep ${esc(here)}</button>`;
  banner.hidden = false;
  banner.onclick = (e) => {
    const b = e.target.closest("[data-hint]");
    if (!b) return;
    banner.hidden = true;
    if (b.dataset.hint === "switch") pickRegion(target.key); else { local.set("region", state.region); state.prefs.region = state.region; savePrefs(); }
  };
}
(async function boot() {
  // The top-right buttons are held back (still taking their space) until what they say and how they fit is settled: the location
  // name needs no data, the account button is painted from last time, and the fit waits for the fonts, so they don't change as the
  // page loads.
  renderSkeleton();
  renderDayControl();  // the Date button has its name from the first paint, so the search field beside it doesn't resize
  renderFilters();  // the sidebar's options don't need the programme; the cinemas fill in when it arrives
  const headerFonts = Promise.all([document.fonts.load('600 14px "IBM Plex Sans"'), document.fonts.load('800 40px "Big Shoulders Display"')]).catch(() => {});
  Promise.race([headerFonts, new Promise((r) => setTimeout(r, 600))]).then(() => { fitHeader(); document.querySelector(".top").classList.add("ready"); });
  takeFriendLink();
  await loadRegion(state.region);
  maybeRegionHint();
  handleUnsubscribe();
})();
