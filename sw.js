// The app opens from the saved copy right away (no waiting on game-store wifi) and refreshes that copy in the
// background. A release changes CACHE below, so the new worker installs, takes over and the page reloads (main.js).
const CACHE = 'deckpull-v35';
const SHELL = ['./', 'index.html', 'style.css', 'app.js', 'vendor/qrcode.js', 'deck.js', 'collection.js', 'search.js', 'cardscan.js', 'reorg.js', 'sorter.js', 'night.js', 'swap.js', 'return.js', 'config.js', 'sync.js', 'peek.js', 'main.js', 'manifest.webmanifest', 'icon-192.png'];
const KEEP = ['deckpull-img', 'deckpull-vendor', 'deckpull-fonts'];   // kept across releases
self.addEventListener('install', e => { e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL.map(u => new Request(u, {cache:'reload'})))).then(() => self.skipWaiting())); });
self.addEventListener('activate', e => { e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE && !KEEP.includes(k)).map(k => caches.delete(k)))).then(() => self.clients.claim())); });
// cache first; fetch and store on a miss
const keep = (name, req) => caches.open(name).then(c => c.match(req).then(hit => hit || fetch(req).then(r => { if (r.ok || r.type === 'opaque') c.put(req, r.clone()); return r; })));
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET') return;
  if (u.origin === location.origin) {
    if (u.pathname.includes('/vendor/tesseract/')) { e.respondWith(keep('deckpull-vendor', e.request)); return; }   // the 11 MB card reader, once
    const fresh = fetch(e.request, {cache:'no-cache'}).then(r => { if (r.ok) { const c = r.clone(); caches.open(CACHE).then(x => x.put(e.request, c)); } return r; });
    e.respondWith(caches.match(e.request, {ignoreSearch: true}).then(hit => {
      if (hit) { e.waitUntil(fresh.catch(() => {})); return hit; }
      return fresh.catch(() => caches.match('index.html'));
    }));
  } else if (u.hostname === 'cards.scryfall.io') {
    e.respondWith(keep('deckpull-img', e.request));
  } else if (u.hostname === 'fonts.googleapis.com' || u.hostname === 'fonts.gstatic.com') {
    e.respondWith(keep('deckpull-fonts', e.request));
  }
});
