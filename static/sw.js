/* SafeWalk service worker: keeps the app usable without internet. Served from /sw.js so it controls the whole site.
   - App pages and scripts: network first (fresh when online), cached copy when offline.
   - Emergency-relevant API reads (profile, contacts, saved places, reports, nearby help, settings): last good copy is kept.
   - Map libraries and map tiles you have already viewed are kept (bounded).
   POST requests (SOS, reports) are never cached or replayed here; the app queues SOS alerts itself and shows their real status. */
const V = 'v1', SHELL = 'sw-shell-' + V, API = 'sw-api-' + V, MEDIA = 'sw-media-' + V;
const PAGES = ['/', '/login', '/register', '/account', '/static/manifest.webmanifest', '/static/icons/icon-192.png',
  '/static/css/index.css', '/static/css/reports.css', '/static/css/safety.css', '/static/css/navigation.css', '/static/css/assistant.css', '/static/css/account.css', '/static/css/auth.css',
  '/static/js/index.js', '/static/js/account-bridge.js', '/static/js/placepicker.js', '/static/js/report-form.js', '/static/js/reports.js', '/static/js/deviation.js', '/static/js/alerts.js', '/static/js/safety-monitor.js',
  '/static/js/navigation.js', '/static/js/nearby.js', '/static/js/nav-ui.js', '/static/js/codeword-core.js', '/static/js/voice-logic.js', '/static/js/sos-flow.js', '/static/js/codeword-listener.js', '/static/js/assistant.js',
  '/static/js/offline.js', '/static/js/native-bridge.js', '/static/js/account.js', '/static/js/auth.js', '/static/js/login.js', '/static/js/register.js'];
const API_READS = [/^\/api\/auth\/me$/, /^\/api\/locations$/, /^\/api\/contacts$/, /^\/api\/settings$/, /^\/api\/capabilities$/, /^\/api\/reports\/map/, /^\/api\/nearby/, /^\/api\/sos\/history$/, /^\/api\/sounds(\/[a-z_]+\/file)?$/];
const MEDIA_HOSTS = ['cdnjs.cloudflare.com', 'tile.openstreetmap.org', 'fonts.googleapis.com', 'fonts.gstatic.com', 'a.tile.openstreetmap.org', 'b.tile.openstreetmap.org', 'c.tile.openstreetmap.org'];
const TILE_LIMIT = 400;
self.addEventListener('install', e => { e.waitUntil(caches.open(SHELL).then(c => Promise.allSettled(PAGES.map(u => c.add(u)))).then(() => self.skipWaiting())); });
self.addEventListener('activate', e => { e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => ![SHELL, API, MEDIA].includes(k)).map(k => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener('message', e => { if (e.data === 'clear-private') e.waitUntil(Promise.all([caches.delete(API), caches.delete(SHELL)])); });   // on logout: remove cached personal data
const timeout = (p, ms) => new Promise((ok, no) => { const t = setTimeout(() => no(new Error('timeout')), ms); p.then(r => { clearTimeout(t); ok(r); }, e => { clearTimeout(t); no(e); }); });
async function networkFirst(req, cacheName, ms) {
  const c = await caches.open(cacheName);
  try { const r = await timeout(fetch(req), ms); if (r.ok) c.put(req, r.clone()); return r; }
  catch (e) { const hit = await c.match(req); if (hit) return hit; throw e; }
}
async function staleWhileRevalidate(req, cacheName, trim) {
  const c = await caches.open(cacheName), hit = await c.match(req);
  const net = fetch(req).then(r => { if (r.ok || r.type === 'opaque') { c.put(req, r.clone()); if (trim) trimCache(c, trim); } return r; }).catch(() => null);
  return hit || (await net) || Response.error();
}
async function trimCache(c, max) { const ks = await c.keys(); for (let i = 0; i < ks.length - max; i++) await c.delete(ks[i]); }
self.addEventListener('fetch', e => {
  const req = e.request, u = new URL(req.url);
  if (req.method !== 'GET') return;
  if (u.origin === location.origin) {
    if (u.pathname === '/sw.js') return;
    if (API_READS.some(r => r.test(u.pathname))) return e.respondWith(networkFirst(req, API, 4000).catch(() => new Response(JSON.stringify({ error: 'offline' }), { status: 503, headers: { 'Content-Type': 'application/json' } })));
    if (u.pathname.startsWith('/api/')) return;                                       // everything else (routes, geocoding) needs the server
    if (req.mode === 'navigate') return e.respondWith(networkFirst(req, SHELL, 3500).catch(() => caches.match('/').then(r => r || Response.error())));
    return e.respondWith(networkFirst(req, SHELL, 3500));
  }
  if (MEDIA_HOSTS.includes(u.hostname)) e.respondWith(staleWhileRevalidate(req, MEDIA, TILE_LIMIT));
});
