// On a Letterboxd film page you opened: read its ids and rating, hand them to background.js. Nothing is added to the page.
// Answering "film?" lets the popup's Next film reuse this tab.
chrome.runtime.onMessage.addListener((msg, sender, reply) => { if (msg === "film?") reply(true); });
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
  chrome.runtime.sendMessage({ type: "page", page: { slug, tmdb, imdb, rating: found ? Number(found) : null } });
})();
