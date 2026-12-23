// Keeps the list of films cinecrab wants, saves what content.js read, for any film page, straight to cinecrab's database. It never opens or fetches a
// Letterboxd page: the only pages read are the ones you open.
importScripts("config.js");
const WEEK = 7 * 864e5;

const get = (k) => chrome.storage.local.get(k);
const set = (v) => chrome.storage.local.set(v);
const keys = (f) => [f.imdb, f.tmdb && `tmdb${f.tmdb}`].filter(Boolean);
const link = (f) => `https://letterboxd.com/${f.imdb ? `imdb/${f.imdb}` : `tmdb/${f.tmdb}`}/`;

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

// Wanted films not saved or skipped in the last week (the site takes a few hours to catch up).
async function left() {
  const list = await wanted();
  const { done = {} } = await get("done");
  const todo = list.filter((f) => !keys(f).some((k) => Date.now() - done[k] < WEEK)).map((f) => ({ ...f, url: link(f) }));
  const { error } = await get("error"); // "!" on the icon while a rating couldn't be uploaded
  await chrome.action.setBadgeBackgroundColor({ color: error ? "#b00020" : "#456" });
  await chrome.action.setBadgeText({ text: error ? "!" : todo.length ? String(todo.length) : "" });
  return todo;
}

async function mark(film) {
  const { done = {} } = await get("done");
  for (const k of keys(film)) done[k] = Date.now();
  await set({ done });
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
async function secret() {
  let { key: k } = await get("key");
  if (!k) {
    k = [...crypto.getRandomValues(new Uint8Array(32))].map((b) => b.toString(16).padStart(2, "0")).join("");
    await set({ key: k });
  }
  return k;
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
      while (queue.length) {
        const { slug, tmdb, imdb, rating } = queue[0];
        const r = await fetch(`${url}/rest/v1/rpc/save_lb_rating`, {
          method: "POST",
          headers: { apikey, "Content-Type": "application/json" },
          body: JSON.stringify({ key: await secret(), slug, tmdb: tmdb || null, imdb: imdb || null, rating }),
        });
        if (!r.ok) throw new Error((await r.json().catch(() => ({}))).message || `the database answered ${r.status}`);
        const sent = JSON.stringify(queue[0]);
        queue = (await get("queue")).queue.filter((q) => JSON.stringify(q) !== sent);
        await set({ queue });
      }
      await set({ error: "" });
    } catch (e) {
      await set({ error: `Upload failed: ${e.message}` });
    }
  });
  return uploading;
}

// Every film page you open is saved, whether cinecrab asked for it or not: it may be in a cinema later.
async function save(page) {
  const { queue = [] } = await get("queue");
  await set({ queue: [...queue.filter((q) => q.slug !== page.slug), page] });
  await mark(page);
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
    skip: () => mark(msg.film),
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
chrome.alarms.create("refresh", { periodInMinutes: 60 });
chrome.alarms.onAlarm.addListener(async () => { await left(); await reloadIfUpdated(); });
