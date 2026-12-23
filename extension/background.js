// Keeps the list of films cinecrab wants, saves what content.js read straight to cinecrab's database. It never opens or fetches a
// Letterboxd page: the only pages read are the ones you open.
importScripts("config.js");
const WEEK = 7 * 864e5;

const get = (k) => chrome.storage.local.get(k);
const set = (v) => chrome.storage.local.set(v);
const key = (f) => f.imdb || `tmdb${f.tmdb}`;
const link = (f) => `https://letterboxd.com/${f.imdb ? `imdb/${f.imdb}` : `tmdb/${f.tmdb}`}/`;
const same = (a, b) => (a.tmdb && a.tmdb === b.tmdb) || (a.imdb && a.imdb === b.imdb);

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
  const todo = list.filter((f) => !(Date.now() - done[key(f)] < WEEK)).map((f) => ({ ...f, url: link(f) }));
  await chrome.action.setBadgeText({ text: todo.length ? String(todo.length) : "" });
  return todo;
}

async function mark(film) {
  const { done = {} } = await get("done");
  done[key(film)] = Date.now();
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
        const { film, slug, rating } = queue[0];
        const r = await fetch(`${url}/rest/v1/rpc/save_lb_rating`, {
          method: "POST",
          headers: { apikey, "Content-Type": "application/json" },
          body: JSON.stringify({ key: await secret(), film, slug, rating }),
        });
        if (!r.ok) {
          const why = (await r.json().catch(() => ({}))).message || `the database answered ${r.status}`;
          if (why !== "Unknown film") throw new Error(why);
        }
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

async function save(page) {
  const film = (await wanted()).find((f) => same(f, page));
  if (!film) return null; // not one cinecrab asked for: nothing is kept or sent
  const { queue = [] } = await get("queue");
  await set({ queue: [...queue.filter((q) => q.film !== film.id), { film: film.id, slug: page.slug, rating: page.rating }] });
  await mark(film);
  await upload();
  const todo = await left();
  const { error } = await get("error");
  return { rating: page.rating, error, left: todo.length, next: todo[0]?.url };
}

chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  const run = {
    page: () => save(msg.page),
    state: async () => { await upload(); return { todo: await left(), ...(await get(["error", "listError", "queue"])), setup: await setupLine() }; },
    skip: () => mark(msg.film),
  }[msg.type];
  run().then(reply, (e) => reply({ error: e.message }));
  return true;
});
chrome.runtime.onStartup.addListener(left);
chrome.runtime.onInstalled.addListener(left);
