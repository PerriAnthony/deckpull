// Network first for the app shell so updates show up right away; cached copy when offline.
const CACHE = 'deckpull-v34';
const SHELL = ['./', 'index.html', 'style.css', 'app.js', 'vendor/qrcode.js', 'deck.js', 'collection.js', 'search.js', 'cardscan.js', 'reorg.js', 'sorter.js', 'night.js', 'config.js', 'sync.js', 'peek.js', 'main.js', 'manifest.webmanifest', 'icon-192.png'];
self.addEventListener('install', e => { e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).then(() => self.skipWaiting())); });
self.addEventListener('activate', e => { e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET') return;
  if (u.origin === location.origin) {
    e.respondWith(fetch(e.request, {cache:'no-cache'}).then(r => { const c = r.clone(); caches.open(CACHE).then(x => x.put(e.request, c)); return r; }).catch(() => caches.match(e.request, {ignoreSearch: true}).then(r => r || caches.match('index.html'))));
  } else if (u.hostname === 'cards.scryfall.io') {
    e.respondWith(caches.open('deckpull-img').then(c => c.match(e.request).then(hit => hit || fetch(e.request).then(r => { if (r.ok || r.type === 'opaque') c.put(e.request, r.clone()); return r; }))));
  }
});
