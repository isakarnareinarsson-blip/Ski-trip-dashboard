// Runs in the background: shows notifications and keeps a copy of the page for when there is no signal.
// Every path is worked out from the scope, because the page lives in a subfolder on GitHub Pages.
const CACHE = 'trip-v1';               // change this only to throw away everything saved
const SCOPE = self.registration.scope; // e.g. https://example.github.io/Ski-trip-dashboard/
const at = (path) => new URL(path, SCOPE).href;

const SHELL = ['./', 'manifest.webmanifest',
  ...['look', 'base', 'today', 'drive', 'mountain', 'crew', 'cabin', 'ski', 'games'].map((f) => `css/${f}.css`),
  ...['app', 'core', 'look', 'icons', 'notify', 'weather', 'planner', 'ski', 'data/out', 'data/home',
    'views/today', 'views/drive', 'views/mountain', 'views/crew', 'views/cabin', 'views/games'].map((f) => `js/${f}.js`),
  'icons/icon.svg', 'icons/icon-192.png', 'icons/badge-96.png'].map(at);
const PINNED = [
  'https://cdn.jsdelivr.net/npm/leaflet@1.9.4/dist/leaflet.css',
  'https://cdn.jsdelivr.net/npm/leaflet@1.9.4/dist/leaflet.js',
  'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.45.4/dist/umd/supabase.js',
];
const FONTS = 'https://fonts.googleapis.com/css2?family=Instrument+Sans:wght@400;500;600;700&family=Overpass:wght@400;600;700;900&display=swap';

self.addEventListener('install', (e) => {
  self.skipWaiting(); // a new version takes over at once instead of waiting for every tab to close
  e.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    const save = async (url, options) => { const r = await fetch(url, options); if (r.ok) await cache.put(url, r.clone()); return r; };
    // allSettled: one missing file must not stop the install.
    await Promise.allSettled([
      ...SHELL.map((u) => save(u, { cache: 'no-cache' })),
      ...PINNED.map((u) => save(u, { mode: 'cors', credentials: 'omit' })),
      save(FONTS, { mode: 'cors', credentials: 'omit' }).then(async (r) => {
        const files = [...(await r.text()).matchAll(/url\((https:\/\/fonts\.gstatic\.com\/[^)]+)\)/g)].map((m) => m[1]);
        await Promise.allSettled(files.map((u) => save(u, { mode: 'cors', credentials: 'omit' })));
      }),
    ]);
  })());
});

self.addEventListener('activate', (e) => e.waitUntil((async () => {
  for (const k of await caches.keys()) if (k.startsWith('trip-') && k !== CACHE) await caches.delete(k);
  await self.clients.claim();
})()));

/* ---------- offline ---------- */
let slowUntil = 0; // after one slow answer, use saved files straight away for a while

async function networkFirst(e) {
  const { request } = e;
  const key = request.mode === 'navigate' ? at('./') : request.url;
  const cache = await caches.open(CACHE);
  const saved = await cache.match(key);
  // no-cache asks the server whether the file changed, so nobody sits on an old version.
  const fresh = fetch(request.url, { cache: 'no-cache', credentials: 'same-origin' }).then(async (r) => {
    if (r.ok) await cache.put(key, r.clone()).catch(() => {});
    return r;
  });
  e.waitUntil(fresh.catch(() => {}));
  if (!saved) return fresh;
  const wait = Date.now() < slowUntil ? 250 : 4000;
  let timer;
  const late = new Promise((done) => { timer = setTimeout(() => { slowUntil = Date.now() + 30000; done(saved); }, wait); });
  try {
    const r = await Promise.race([fresh, late]);
    return r.status >= 500 ? saved : r;
  } catch { return saved; } finally { clearTimeout(timer); }
}

async function cacheFirst(e) {
  const cache = await caches.open(CACHE);
  const saved = await cache.match(e.request.url);
  if (saved) return saved;
  const r = await fetch(e.request.url, { mode: 'cors', credentials: 'omit' });
  if (r.ok) e.waitUntil(cache.put(e.request.url, r.clone()).catch(() => {}));
  return r;
}

self.addEventListener('fetch', (e) => {
  const { request } = e;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.href.startsWith(SCOPE)) {
    if (!url.href.startsWith(at('dev/'))) e.respondWith(networkFirst(e));
  } else if (PINNED.includes(url.href) || url.hostname === 'fonts.gstatic.com' || url.hostname === 'fonts.googleapis.com') {
    e.respondWith(cacheFirst(e)); // these addresses never change content
  }
  // Everything else (the trip data, weather, map tiles, cameras) goes straight to the network and is never saved here.
});

/* ---------- notifications ---------- */
const inScope = (url) => { try { const u = new URL(url || './#crew', SCOPE).href; return u.startsWith(SCOPE) ? u : at('./#crew'); } catch { return at('./#crew'); } };

self.addEventListener('push', (e) => {
  let d = {};
  try { d = e.data?.json() || {}; } catch { /* unreadable message: still show something, phones demand it */ }
  if (typeof d !== 'object') d = {};
  e.waitUntil(self.registration.showNotification(String(d.title || 'Trysil'), {
    body: String(d.body || 'Something new from the group. Tap to open.'),
    icon: at('icons/icon-192.png'), badge: at('icons/badge-96.png'),
    tag: String(d.tag || 'trip'), renotify: true, data: { url: inScope(d.url) },
  }));
});

self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const url = inScope(e.notification.data?.url);
  e.waitUntil((async () => {
    const open = (await self.clients.matchAll({ type: 'window', includeUncontrolled: true })).filter((c) => c.url.startsWith(SCOPE));
    const page = open.find((c) => c.focused) || open.find((c) => c.visibilityState === 'visible') || open[0];
    if (page) {
      try { await page.focus(); page.postMessage({ go: new URL(url).hash || '#crew' }); return; } catch { /* fall through and open a new one */ }
    }
    await self.clients.openWindow(url);
  })());
});
