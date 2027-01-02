// Keeps the list of films cinecrab wants, saves what content.js read, for any film page, straight to cinecrab's database. It never opens or fetches a
// Letterboxd page: the only pages read are the ones you open.
importScripts("config.js");
const WEEK = 7 * 864e5;

const get = (k) => chrome.storage.local.get(k);
const set = (v) => chrome.storage.local.set(v);
const keys = (f) => [f.imdb, f.tmdb && `tmdb${f.tmdb}`].filter(Boolean);
// The ids after "#" are cinecrab's own, read back by content.js: the page Letterboxd sends you to may name others.
const link = (f) => `https://letterboxd.com/${f.imdb ? `imdb/${f.imdb}` : `tmdb/${f.tmdb}`}/#cinecrab=${f.imdb || ""}:${f.tmdb || ""}`;

// Messages arrive in parallel (several tabs at once): every read-then-write of storage takes its turn here.
let turn = Promise.resolve();
function locked(change) {
  const run = turn.then(change);
  turn = run.catch(() => {});
  return run;
}

async function wanted() {
  let { list, listAt } = await get(["list", "listAt"]);
  if (!list || Date.now() - listAt > 36e5) {
    try {
      const r = await fetch(`${SITE}/ratings-wanted.json`, { cache: "no-store" });
      if (!r.ok) throw new Error(`cinecrab answered ${r.status}`);
      list = await r.json();
      await set({ list, listAt: Date.now(), listError: "" });
    } catch (e) {
      await set({ listError: e.message });
    }
  }
  return list || [];
}

// Wanted films, less those skipped in the last week, and those saved that the list hasn't caught up with (it takes the site
// a few hours: an entry last asked before the save). A week at most.
async function left() {
  const list = await wanted();
  const { done = {}, skipped = {} } = await get(["done", "skipped"]);
  const recent = (t) => Date.now() - t < WEEK; // false when there's no t
  const behind = (f, t) => recent(t) && (f.at || "") < new Date(t).toISOString().slice(0, 10);
  const todo = list.filter((f) => !keys(f).some((k) => recent(skipped[k]) || behind(f, done[k]))).map((f) => ({ ...f, url: link(f) }));
  const { error } = await get("error"); // "!" on the icon while a rating couldn't be uploaded
  await chrome.action.setBadgeBackgroundColor({ color: error ? "#b00020" : "#456" });
  await chrome.action.setBadgeText({ text: error ? "!" : todo.length ? String(todo.length) : "" });
  return todo;
}

// name: "done" (saved) or "skipped".
function mark(name, film) {
  return locked(async () => {
    const { [name]: times = {} } = await get(name);
    for (const k of keys(film)) times[k] = Date.now();
    await set({ [name]: times });
  });
}

// Where cinecrab's database is: the site's own public config (site/config.js).
async function database() {
  const text = await (await fetch(`${SITE}/config.js`, { cache: "no-cache" })).text();
  const url = text.match(/supabaseUrl: "([^"]+)"/)?.[1];
  const apikey = text.match(/supabaseKey: "([^"]+)"/)?.[1];
  if (!url || !apikey) throw new Error("cinecrab's database isn't in its config");
  return { url, apikey };
}

// This extension's own secret, made once. The database only holds its SHA-256 (the line the popup shows).
function secret() {
  return locked(async () => {
    let { key: k } = await get("key");
    if (!k) {
      k = [...crypto.getRandomValues(new Uint8Array(32))].map((b) => b.toString(16).padStart(2, "0")).join("");
      await set({ key: k });
    }
    return k;
  });
}
async function setupLine() {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(await secret()));
  const hash = [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
  return `insert into public.lb_keys values ('${hash}') on conflict do nothing;`;
}

// One upload at a time; what fails stays queued for the next save or the next time the popup opens.
let uploading = Promise.resolve();
function upload() {
  uploading = uploading.then(async () => {
    let { queue = [] } = await get("queue");
    if (!queue.length) return;
    try {
      const { url, apikey } = await database();
      const refused = [];
      while (queue.length) {
        const { slug, tmdb, imdb, rating } = queue[0]; // (not .seen, which stays here)
        const r = await fetch(`${url}/rest/v1/rpc/save_lb_rating`, {
          method: "POST",
          headers: { apikey, "Content-Type": "application/json" },
          body: JSON.stringify({ key: await secret(), slug, tmdb: tmdb || null, imdb: imdb || null, rating }),
        });
        if (!r.ok) {
          const why = (await r.json().catch(() => ({}))).message || `the database answered ${r.status}`;
          if (r.status !== 400) throw new Error(why);
          refused.push(`${slug} (${why})`); // bad data: retrying can't help, and would hold back the rest
        }
        const sent = JSON.stringify(queue[0]);
        queue = await locked(async () => {
          const rest = (await get("queue")).queue.filter((q) => JSON.stringify(q) !== sent);
          await set({ queue: rest });
          return rest;
        });
      }
      await set({ error: refused.length ? `Not saved: ${refused.join(", ")}` : "" });
    } catch (e) {
      await set({ error: `Upload failed: ${e.message}` });
    }
  });
  return uploading;
}

// Every film page you open is saved, whether cinecrab asked for it or not: it may be in a cinema later.
async function save(page) {
  await locked(async () => {
    const { queue = [] } = await get("queue");
    await set({ queue: [...queue.filter((q) => q.slug !== page.slug), page] });
  });
  await mark("done", page);
  if (page.seen) await mark("done", page.seen); // the page's own ids, where cinecrab's replaced them
  await set({ last: { slug: page.slug, rating: page.rating } });
  const asked = (await wanted()).some((f) => keys(f).some((k) => keys(page).includes(k)));
  await upload();
  const todo = await left();
  if (!asked) return null; // not on your list: saved, but nothing shown on the page
  const { error } = await get("error");
  return { rating: page.rating, error, left: todo.length, next: todo[0]?.url };
}

chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  const run = {
    page: () => save(msg.page),
    state: async () => { await upload(); return { todo: await left(), ...(await get(["error", "listError", "queue", "last"])), setup: await setupLine() }; },
    skip: () => mark("skipped", msg.film),
  }[msg.type];
  run().then(reply, (e) => reply({ error: e.message }));
  return true;
});
// auto-update.sh writes build.txt after fetching new files; reload to run them.
async function reloadIfUpdated() {
  const build = await fetch(chrome.runtime.getURL("build.txt"), { cache: "no-store" }).then((r) => r.text()).catch(() => "");
  const { running } = await get("running");
  if (!build || build === running) return;
  await set({ running: build }); // before reloading, so it happens once
  chrome.runtime.reload();
}

chrome.runtime.onStartup.addListener(left);
chrome.runtime.onInstalled.addListener(left);
// Keep the number on the icon current while the browser stays open.
chrome.alarms.get("refresh").then((a) => a || chrome.alarms.create("refresh", { periodInMinutes: 60 }));
chrome.alarms.onAlarm.addListener(async () => { await left(); await reloadIfUpdated(); });
