// Keeps the list of films cinecrab wants, saves what content.js read and posts it to GitHub. It never opens or fetches a
// Letterboxd page: the only pages read are the ones you open.
importScripts("config.js");
const REPO = "belacmu/kinoprogram";
const ISSUE = "Letterboxd ratings";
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

async function github(path, body) {
  const { token } = await get("token");
  const r = await fetch(`https://api.github.com/repos/${REPO}/${path}`, {
    method: body ? "POST" : "GET",
    headers: { Authorization: `Bearer ${token}`, Accept: "application/vnd.github+json" },
    body: body && JSON.stringify(body),
    cache: "no-store",
  });
  if (!r.ok) throw new Error(`GitHub answered ${r.status}`);
  return r.json();
}

async function issueNumber() {
  const owner = REPO.split("/")[0];
  const found = (await github(`issues?state=all&creator=${owner}&per_page=100`)).find((i) => i.title === ISSUE && !i.pull_request);
  return (found || (await github("issues", { title: ISSUE, body: "Ratings posted by the extension (see extension/README.md)." }))).number;
}

// One upload at a time; what fails stays queued for the next save or the next time the popup opens.
let uploading = Promise.resolve();
function upload() {
  uploading = uploading.then(async () => {
    let { queue = [], token } = await get(["queue", "token"]);
    if (!queue.length) return;
    if (!token) return set({ error: "Add your GitHub token to upload." });
    try {
      const n = await issueNumber();
      while (queue.length) {
        await github(`issues/${n}/comments`, { body: JSON.stringify(queue[0]) });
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
  await set({ queue: [...queue.filter((q) => q.slug !== page.slug), page] });
  await mark(film);
  await upload();
  const todo = await left();
  const { error } = await get("error");
  return { rating: page.rating, error, left: todo.length, next: todo[0]?.url };
}

chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  const run = {
    page: () => save(msg.page),
    state: async () => { await upload(); return { todo: await left(), ...(await get(["error", "listError", "token", "queue"])), token: !!(await get("token")).token }; },
    token: async () => { await set({ token: msg.token }); await upload(); },
    skip: () => mark(msg.film),
  }[msg.type];
  run().then(reply, (e) => reply({ error: e.message }));
  return true;
});
chrome.runtime.onStartup.addListener(left);
chrome.runtime.onInstalled.addListener(left);
