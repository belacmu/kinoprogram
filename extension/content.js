// On a Letterboxd film page you opened: read its ids and rating, hand them to background.js, and show what happened.
(async () => {
  const slug = location.pathname.match(/^\/film\/([a-z0-9-]+)\/$/)?.[1];
  if (!slug) return;
  const { tmdbId, tmdbType } = document.body.dataset;
  const tmdb = tmdbType === "tv" ? 0 : Number(tmdbId) || 0;
  const imdb = document.querySelector('a[href*="imdb.com/title/tt"]')?.href.match(/tt\d+/)?.[0] || "";
  if (!tmdb && !imdb) return; // not a film page (a bot check, an error)
  const data = [...document.querySelectorAll('script[type="application/ld+json"]')].map((s) => s.textContent).join();
  const found = data.match(/"ratingValue"\s*:\s*([\d.]+)/)?.[1]
    || document.querySelector('meta[name="twitter:data2"]')?.content.match(/([\d.]+) out of 5/)?.[1];
  const r = await chrome.runtime.sendMessage({ type: "page", page: { slug, tmdb, imdb, rating: found ? Number(found) : null } });
  if (!r) return;
  const box = document.createElement("div");
  box.id = "cinecrab-ratings";
  box.style.cssText = "position:fixed;right:16px;bottom:16px;z-index:2147483647;background:#14181c;color:#fff;border:1px solid #456;border-radius:8px;padding:12px 14px;font:14px/1.4 system-ui,sans-serif";
  const text = document.createElement("div");
  text.textContent = r.error || `Saved for cinecrab: ${r.rating ?? "no rating yet"}`;
  box.append(text);
  if (r.next) {
    const a = document.createElement("a");
    a.href = r.next;
    a.textContent = `Next film (${r.left} left) →`;
    a.style.cssText = "color:#40bcf4;display:inline-block;margin-top:6px";
    box.append(a);
  }
  document.body.append(box);
})();
