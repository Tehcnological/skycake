// skycake viewer's service worker. scripts/app.mjs puts VERSION, SHELL (the app's own files) and DATA_FORMAT in front of this.
// The shell is cached per build; areas the person saved are in their own caches (app/main.ts). Every GET is answered
// from any cache first, then the network.
const SHELL_CACHE = `shell:${VERSION}`;

// One shell file into the cache. Cloudflare Pages answers help.html with a redirect to /help, and a redirected
// response cannot answer a navigation, so such a page is stored as a plain copy under both addresses.
async function keep(cache, url) {
  const r = await fetch(url, { cache: "no-cache" });
  if (!r.ok) throw new Error(`${url}: ${r.status}`);
  if (!r.redirected) return cache.put(url, r);
  const body = await r.blob();
  const copy = () => new Response(body, { status: r.status, statusText: r.statusText, headers: r.headers });
  await Promise.all([cache.put(url, copy()), cache.put(r.url, copy())]);
}

// A saved area file, by the format in its address (app/main.ts save()): this build's, then older ones, which it still reads.
// A newer one, saved before a rollback, is never found, so its area comes from the network. Format 1 (1.2.0 and before) has no mark.
async function saved(url) {
  for (let v = DATA_FORMAT; v > 0; v--) {
    const hit = await caches.match(v > 1 ? `${url}?format=${v}` : url);
    if (hit) return hit;
  }
}

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(SHELL_CACHE).then((c) => Promise.all(SHELL.map((url) => keep(c, url)))).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith("shell:") && k !== SHELL_CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

// Immutable esbuild content-hashed shell chunks: served cache-first immediately without the 2 s network timeout.
const HASHED_CHUNK = /\/(?:chunk|viewer|freeroam|pad|player|quizui|plane)-[A-Z0-9]+\.js$/;

self.addEventListener("fetch", (e) => {
  // A save asks for fresh copies with cache: "reload"; those go to the network.
  if (e.request.method !== "GET" || e.request.cache === "reload") return;
  // The USA and Alaska stream from here and from the chart sites and the FAA's: nothing of theirs is kept.
  const { origin, pathname: path } = new URL(e.request.url);
  if (origin !== location.origin || path.includes("/maps/")) return;
  // Area data (charts, terrain, procedures, plates): cache-first, so saved copies load offline.
  // manifest.json stays network-first so a new FAA cycle shows as soon as it is online.
  if (path.includes("/data/") && !path.endsWith("/data/manifest.json") && e.request.mode !== "navigate") {
    e.respondWith(saved(origin + path).then((hit) => hit ?? fetch(e.request)));
    return;
  }
  // Immutable content-hashed JS chunks: cache-first immediately (no 2,000 ms network wait offline or on slow links).
  if (HASHED_CHUNK.test(path)) {
    e.respondWith(caches.match(e.request).then((hit) => hit ?? fetch(e.request)));
    return;
  }
  // Shell (HTML pages, manifest, unhashed JS/CSS): network first (revalidating HTTP cache), cached copy after 2 s or offline.
  e.respondWith((async () => {
    const cached = await caches.match(e.request, { ignoreSearch: e.request.mode === "navigate" });
    const net = fetch(e.request, { cache: "no-cache" }).then((r) => (r.ok ? r : cached ?? r));
    if (!cached) return net;
    return Promise.race([
      net.catch(() => cached),
      new Promise((done) => setTimeout(() => done(cached), 2000)),
    ]);
  })());
});
