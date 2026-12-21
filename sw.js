// Runs in the background: shows notifications and keeps a copy of the page for when there is no signal.
// Every path is worked out from the scope, because the page lives in a subfolder on GitHub Pages.
// Fingerprint of all the app's files together. Run `node tools/version.mjs` after changing any of them.
const VERSION = '2b619092c148';
const CACHE = 'trip-app-' + VERSION;   // one complete set of app files per version
const LIBS = 'trip-libs';              // map, database library and fonts: these never change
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

// Downloads the whole new version and checks it before it may be used. If a file is missing, or the server
// is still handing out some old files, the install fails, the phone keeps the old set and tries again later.
self.addEventListener('install', (e) => e.waitUntil((async () => {
  const files = await Promise.all(SHELL.map(async (u) => {
    const r = await fetch(u, { cache: 'no-cache' });
    if (!r.ok) throw new Error('missing ' + u);
    return [u, r.clone(), new Uint8Array(await r.arrayBuffer())];
  }));
  const all = new Uint8Array(files.reduce((n, f) => n + f[2].length, 0));
  let n = 0;
  for (const f of files) { all.set(f[2], n); n += f[2].length; }
  const hash = [...new Uint8Array(await crypto.subtle.digest('SHA-256', all))].map((x) => x.toString(16).padStart(2, '0')).join('').slice(0, 12);
  if (hash !== VERSION) throw new Error('files do not belong together');
  const cache = await caches.open(CACHE);
  await Promise.all(files.map(([u, r]) => cache.put(u, r)));

  const libs = await caches.open(LIBS);
  const save = async (url) => {
    const old = await libs.match(url);
    if (old) return old;
    const r = await fetch(url, { mode: 'cors', credentials: 'omit' });
    if (r.ok) await libs.put(url, r.clone());
    return r;
  };
  // allSettled: a slow font must not stop the app from being saved.
  await Promise.allSettled([...PINNED.map(save), save(FONTS).then(async (r) => {
    const urls = [...(await r.text()).matchAll(/url\((https:\/\/fonts\.gstatic\.com\/[^)]+)\)/g)].map((m) => m[1]);
    await Promise.allSettled(urls.map(save));
  })]);
})()));

// The page says when it is a good moment to switch, so nobody loses what they are typing.
self.addEventListener('message', (e) => { if (e.data === 'switch') self.skipWaiting(); });

self.addEventListener('activate', (e) => e.waitUntil((async () => {
  for (const k of await caches.keys()) if (k.startsWith('trip-') && k !== CACHE && k !== LIBS) await caches.delete(k);
  await self.clients.claim();
})()));

/* ---------- offline ---------- */
async function fromSet(request) {
  const cache = await caches.open(CACHE);
  return (await cache.match(request.mode === 'navigate' ? at('./') : request.url)) || fetch(request);
}

async function cacheFirst(e) {
  const cache = await caches.open(LIBS);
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
    if (!url.href.startsWith(at('dev/'))) e.respondWith(fromSet(request));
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
