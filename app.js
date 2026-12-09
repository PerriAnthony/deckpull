const APP_URL = location.origin + location.pathname;
const ICON = {
  box:'<svg viewBox="0 0 24 24"><path d="M3 8l9-5 9 5v8l-9 5-9-5z"/><path d="M3 8l9 5 9-5M12 13v8"/></svg>',
  binder:'<svg viewBox="0 0 24 24"><rect x="5" y="3" width="14" height="18" rx="2"/><path d="M9 3v18M5 8h4M5 16h4"/></svg>',
  deckbox:'<svg viewBox="0 0 24 24"><rect x="6" y="3" width="12" height="18" rx="2"/><path d="M6 8h12"/></svg>'
};
const ROUTES = {}, ACTIONS = {};
const DESKTOP = matchMedia('(min-width:1000px) and (pointer:fine)');   // computers: no camera scanning
const TYPE_NAME = {box:'Storage box', binder:'Binder', deckbox:'Deckbox'};
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const APP_VERSION = 35;   // keep equal to the number in sw.js CACHE, shown in Settings
const uid = p => p + Math.random().toString(36).slice(2, 8);
const sum = o => Object.values(o || {}).reduce((a, b) => a + b, 0);
const $ = s => document.querySelector(s);

/* ---------- storage: IndexedDB on this device ---------- */
let S = {locs:{}, decks:{}, meta:{kind:'meta', id:'meta'}, want:{kind:'want', id:'want', cards:{}}};
let ready = false;
const IDB = {
  db: null,
  open(){ return new Promise((ok, no) => { const r = indexedDB.open('deckpull', 1); r.onupgradeneeded = () => { r.result.createObjectStore('docs', {keyPath:'id'}); r.result.createObjectStore('cards', {keyPath:'k'}); }; r.onsuccess = () => { this.db = r.result; ok(); }; r.onerror = () => no(r.error); }); },
  all(store){ return new Promise((ok, no) => { const r = this.db.transaction(store).objectStore(store).getAll(); r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); }); },
  putMany(store, items){ return new Promise((ok, no) => { if (!items.length) return ok(); const t = this.db.transaction(store, 'readwrite'), os = t.objectStore(store); for (const x of items) os.put(x); t.oncomplete = ok; t.onerror = () => no(t.error); }); },
  del(store, key){ return new Promise((ok, no) => { const t = this.db.transaction(store, 'readwrite'); t.objectStore(store).delete(key); t.oncomplete = ok; t.onerror = () => no(t.error); }); },
  clear(store){ return new Promise((ok, no) => { const t = this.db.transaction(store, 'readwrite'); t.objectStore(store).clear(); t.oncomplete = ok; t.onerror = () => no(t.error); }); }
};
function absorb(docs){
  const n = {locs:{}, decks:{}, meta:{kind:'meta', id:'meta'}, want:{kind:'want', id:'want', cards:{}}};
  for (const d of docs) { if (!d || !d.id) continue; if (d.kind === 'meta') n.meta = d; else if (d.kind === 'want') n.want = d; else (d.kind === 'deck' ? n.decks : n.locs)[d.id] = d; }
  S = n; if (S.meta.fx) FX = {...S.meta.fx};
}
function put(doc, local){
  if (!local) { doc._t = Date.now(); if (typeof Sync !== 'undefined') Sync.touch(doc); }   // local: device-only change (exchange rate, price time), not synced
  if (doc.kind === 'meta') S.meta = doc; else if (doc.kind === 'want') S.want = doc; else (doc.kind === 'deck' ? S.decks : S.locs)[doc.id] = doc;
  return IDB.putMany('docs', [JSON.parse(JSON.stringify(doc))]).catch(() => toast('Could not save on this phone'));
}
// Card Kingdom is the default. Before it was, TCGplayer could be saved just because it was the default, so a stored
// 'tcgplayer' only counts once the source has been picked by hand since this change (meta.srcPicked).
function srcKey(){ const s = S.meta.source; return !s || (s === 'tcgplayer' && !S.meta.srcPicked) ? 'cardkingdom' : (SOURCES[s] ? s : 'cardkingdom'); }
function drop(doc){
  delete (doc.kind === 'deck' ? S.decks : S.locs)[doc.id];
  if (typeof Sync !== 'undefined') Sync.gone(doc);
  return IDB.del('docs', doc.id).catch(() => {});
}
async function boot(){
  try {
    await IDB.open();
    absorb(await IDB.all('docs'));
    for (const c of await IDB.all('cards')) CARD.set(c.k, c.v);
    if (!localStorage.getItem('dp-namefix1')) {   // name defaults could have been taken over by a specific printing: rebuild them
      const ks = [...CARD.keys()].filter(k => k.startsWith('n:')); ks.forEach(k => CARD.delete(k));
      for (const k of ks) await IDB.del('cards', k).catch(() => {});
      try { localStorage.setItem('dp-namefix1', '1'); } catch(e) {}
    }
    if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
  } catch(e) { toast('This browser blocked storage, nothing will be saved'); }
  ready = true; render();
  enrich();
}

/* ---------- Scryfall: card data, photos, prices (cached on the phone) ---------- */
const SF = 'https://api.scryfall.com';
const CARD = new Map();          // 'id:<scryfall id>' or 'n:<lowercase name>' -> slim card
const DAY = 864e5;
// Card details barely change. With Card Kingdom prices (from our own daily file) a card is re-read from Scryfall weekly;
// with a Scryfall price source it is re-read daily so its price stays current. Refresh prices now still forces it.
const cardMaxAge = () => srcKey() === 'cardkingdom' ? 7 * DAY : DAY;
let sfLast = 0, sfBusy = '', sfFail = false, sfErr = '';
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function sf(path, body){
  const wait = Math.max(0, sfLast + 120 - Date.now()); sfLast = Date.now() + wait; if (wait) await sleep(wait);
  const r = await fetch(SF + path, body ? {method:'POST', headers:{'Content-Type':'application/json', Accept:'application/json'}, body:JSON.stringify(body)} : {headers:{Accept:'application/json'}});
  if (r.status === 429) { await sleep(1000); return sf(path, body); }
  if (!r.ok && r.status !== 404) { let d = ''; try { d = (await r.json()).details || ''; } catch(x) {} throw new Error('Scryfall ' + r.status + (d ? ': ' + d : '')); }
  return r.json();
}
function slim(c){
  const f = (c.card_faces || [])[0] || {}, im = c.image_uris || f.image_uris || {};
  return {id:c.id, name:c.name, set:c.set, set_name:c.set_name, cn:c.collector_number, rarity:c.rarity, type:c.type_line || f.type_line || '', mana:c.mana_cost || f.mana_cost || '', cmc:c.cmc || 0, ci:c.color_identity || [], small:im.small || '', normal:im.normal || '', prices:c.prices || {}, uri:c.scryfall_uri || '', ts:Date.now(), v:2,
    oracle:c.oracle_text || (c.card_faces || []).map(x => x.oracle_text || '').join('\n'), colors:c.colors || f.colors || [], pt:c.power != null ? c.power + '/' + c.toughness : (f.power != null ? f.power + '/' + f.toughness : ''), loy:c.loyalty || f.loyalty || '',
    legal:Object.fromEntries(['commander', 'standard', 'pioneer', 'modern', 'legacy', 'vintage', 'pauper', 'brawl', 'oathbreaker'].map(k => [k, (c.legalities || {})[k] || ''])), edhrec:(c.related_uris || {}).edhrec || '', rank:c.edhrec_rank || 0, prod:c.produced_mana || [], kw:c.keywords || [], released:c.released_at || '', back:((c.card_faces || [])[1] || {}).image_uris ? c.card_faces[1].image_uris.normal : ''};
}
// byName: these came from a by-name lookup, so they are Scryfall's default printing and can stand in for the name.
// A specific printing (by id, set + number, a scan) never becomes what a bare name shows, so one fancy copy can't
// change the picture and price of every other copy.
function cacheCards(list, byName){
  const rows = [];
  for (const raw of list) {
    const c = slim(raw), dflt = typeof byName === 'function' ? byName(c) : !!byName;
    CARD.set('id:' + c.id, c); rows.push({k:'id:' + c.id, v:c});
    const sk = 'sn:' + c.set + '|' + c.cn; CARD.set(sk, c); rows.push({k:sk, v:c});
    for (const nm of [c.name, c.name.split(' // ')[0]]) { const k = 'n:' + nm.toLowerCase(), old = CARD.get(k); if (dflt || (old && old.id === c.id)) { CARD.set(k, c); rows.push({k, v:c}); } }
  }
  return IDB.putMany('cards', rows).catch(() => {});
}
function deckCardOf(d, n){ const x = d && (d.prints || {})[n]; return (x && x.s && x.n && CARD.get('sn:' + x.s + '|' + x.n)) || cardOf(n); }
// What a deckbox may hold without a put-back: the main deck and sticker sheets, plus the sideboard and maybeboard
// unless the deck is set to keep those elsewhere (d.extrasOut).
function deckKeeps(d){ const k = {...(d.stickers || {})}; for (const [n, q] of Object.entries(d.cards || {})) k[n] = (k[n] || 0) + q; if (!d.extrasOut) for (const sec of ['side', 'maybe']) for (const [n, q] of Object.entries(d[sec] || {})) k[n] = Math.max(k[n] || 0, (d.cards[n] || 0) + q); return k; }
const deckNames = d => [...Object.keys(d.cards), ...Object.keys(d.side || {}), ...Object.keys(d.maybe || {}), ...Object.keys(d.stickers || {})];
function cardOf(name, id){ return (id && CARD.get('id:' + id)) || CARD.get('n:' + String(name).toLowerCase()) || CARD.get('n:' + String(name).split(' // ')[0].toLowerCase()) || null; }
const SOURCES = {tcgplayer:{label:'TCGplayer (via Scryfall)', cur:'USD', get:(p, f) => f ? (p.usd_foil || p.usd_etched || p.usd) : (p.usd || p.usd_foil)}, cardmarket:{label:'Cardmarket (via Scryfall)', cur:'EUR', get:(p, f) => f ? (p.eur_foil || p.eur) : (p.eur || p.eur_foil)}, cardhoarder:{label:'Cardhoarder (MTGO tix)', cur:'TIX', get:p => p.tix},
  cardkingdom:{label:'Card Kingdom (retail, daily)', cur:'USD', ck:true, get:(p, f) => f ? (p.usd_foil || p.usd_etched || p.usd) : (p.usd || p.usd_foil)}};
/* Card Kingdom prices: a daily file built by .github/workflows/prices.yml, keyed by Scryfall id; TCGplayer fills any gaps. */
const CK_URL = 'https://raw.githubusercontent.com/PerriAnthony/deckpull/prices/ck.json';
let CK = null, ckBusy = false;
async function loadCK(force){
  if (ckBusy) return;
  ckBusy = true;
  try {
    if (!CK) { const rows = await IDB.all('cards').catch(() => []); const r = rows.find(x => x.k === 'ck'); if (r) CK = r.v; }
    if (force || !CK || Date.now() - (CK.at || 0) > DAY) {
      const r = await fetch(CK_URL, {cache:'no-store'}); if (!r.ok) throw new Error('Card Kingdom prices ' + r.status);
      const j = await r.json(); CK = {date:j.date, at:Date.now(), p:j.p}; await IDB.putMany('cards', [{k:'ck', v:CK}]).catch(() => {});
    }
  } catch(e) { if (!CK && srcKey() === 'cardkingdom') toast('Couldn\'t load Card Kingdom prices, showing TCGplayer for now'); }
  ckBusy = false; render();
}
let FX = {};
// The price of one printing in the chosen currency, with where it came from. The chosen source goes first; if it has no
// price for this finish, the other sources are tried (Card Kingdom, TCGplayer, Cardmarket) before ever showing a foil at
// its non-foil price, so a foil-only rarity isn't valued like the cheap version.
function priceInfo(c, foil){
  const out = {v:0, from:'', note:'', at:0}; if (!c) return out;
  const key = srcKey(), p = c.prices || {}, ck = CK && CK.p[c.id];
  const via = {
    cardkingdom: f => ck && (f ? ck[1] : ck[0]) ? {v:f ? ck[1] : ck[0], cur:'USD', from:'Card Kingdom retail', at:CK.at} : null,
    tcgplayer: f => { const v = parseFloat(f ? p.usd_foil || p.usd_etched : p.usd); return v ? {v, cur:'USD', from:'TCGplayer market via Scryfall', at:c.ts} : null; },
    cardmarket: f => { const v = parseFloat(f ? p.eur_foil : p.eur); return v ? {v, cur:'EUR', from:'Cardmarket trend via Scryfall', at:c.ts} : null; },
    cardhoarder: () => { const v = parseFloat(p.tix); return v ? {v, cur:'TIX', from:'Cardhoarder (MTGO)', at:c.ts} : null; }
  };
  if (key === 'cardhoarder') { const r = via.cardhoarder(); if (r) Object.assign(out, r); return out; }
  const order = [key, ...['cardkingdom', 'tcgplayer', 'cardmarket'].filter(k => k !== key)];
  let r = null, f = !!foil;
  for (const k of order) if ((r = via[k](f))) break;
  if (!r && f) { for (const k of order) if ((r = via[k](false))) break; if (r) out.note = 'no foil price from any source, showing non-foil'; }
  if (!r) return out;
  if (r.from.split(' ')[0] !== SOURCES[key].label.split(' ')[0]) out.note = out.note || (SOURCES[key].label.split(' (')[0] + ' has no ' + (f ? 'foil ' : '') + 'price for this printing');
  let v = r.v; const to = S.meta.currency || SOURCES[key].cur;
  if (to !== r.cur) { const x = FX[r.cur + to]; if (x) v *= x; else if (r.cur === 'EUR' && FX['EUR' + to] == null) loadRate('EUR', to); }
  out.v = v; out.from = r.from; out.at = r.at; return out;
}
function marketOf(c, foil){ return priceInfo(c, foil).v; }
function curNow(){ const src = SOURCES[srcKey()].cur; if (src === 'TIX') return 'TIX'; const to = S.meta.currency || src; return to === src || FX[src + to] ? to : src; }
const rateAsked = {};
async function loadRate(from, to){
  if (rateAsked[from + to]) return; rateAsked[from + to] = 1;
  try { const j = await (await fetch('https://api.frankfurter.app/latest?from=' + from + '&to=' + to)).json(); if (j.rates && j.rates[to]) { FX[from + to] = j.rates[to]; S.meta.fx = FX; put(S.meta, true); render(); } } catch(e) {}
}
async function loadFx(){
  const src = SOURCES[srcKey()].cur, to = S.meta.currency || src; if (src === 'TIX' || to === src || FX[src + to]) return;
  try { const r = await fetch('https://api.frankfurter.app/latest?from=' + src + '&to=' + to); const j = await r.json(); if (j.rates && j.rates[to]) { FX[src + to] = j.rates[to]; S.meta.fx = FX; put(S.meta, true); render(); } }
  catch(e) { if (S.meta.fx && S.meta.fx[src + to]) FX[src + to] = S.meta.fx[src + to]; }
}
async function linkPrintings(idents){
  const found = {};
  for (let i = 0; i < idents.length; i += 75) { try { const r = await sf('/cards/collection', {identifiers:idents.slice(i, i + 75)}); await cacheCards(r.data || []); for (const c of r.data || []) found[c.set + '|' + c.collector_number] = c; } catch(e) {} }
  for (const l of Object.values(S.locs)) { let ch = false; for (const [n, arr] of Object.entries(l.prints || {})) for (const x of arr) { const c = !x.id && found[x.s + '|' + x.n]; if (c) { x.id = c.id; x.sn = x.sn || c.set_name; x.r = x.r || c.rarity; ch = true; } } if (ch) await put(l); }
}
async function enrich(force){
  if (sfBusy) return;
  const ids = new Set(), names = new Set();
  const want = (name, id) => { const c = cardOf(name, id); const stale = !c || c.v !== 2 || (force && Date.now() - c.ts > 6e5) || Date.now() - c.ts > cardMaxAge(); if (!stale) return; if (id && /^[0-9a-f-]{36}$/i.test(id)) ids.add(id); else names.add(name); };
  const setnums = new Map();   // printings known by set and number but not yet tied to a Scryfall card
  for (const l of Object.values(S.locs)) for (const n of Object.keys(l.cards)) { const pr = (l.prints || {})[n]; if (pr && pr.length) pr.forEach(x => { if (!x.id && x.s && x.n) setnums.set(x.s + '|' + x.n, {set:x.s, collector_number:String(x.n)}); else want(n, x.id); }); else want(n); }
  if (setnums.size) await linkPrintings([...setnums.values()]);
  const snIds = new Set();
  for (const d of Object.values(S.decks)) for (const n of deckNames(d)) {
    want(n); const x = (d.prints || {})[n];
    if (x && x.s && x.n && !CARD.get('sn:' + x.s + '|' + x.n)) snIds.add(x.s + '|' + x.n);
  }
  for (const n of Object.keys(S.want.cards || {})) want(n);
  const idents = [...[...ids].map(id => ({id})), ...[...snIds].map(k => ({set:k.split('|')[0], collector_number:k.split('|')[1]})), ...[...names].map(name => ({name}))];
  if (!idents.length) { resolveNames().then(autoCommanders); return; }
  let done = 0, failed = 0; sfFail = false; sfErr = '';
  for (let i = 0; i < idents.length; i += 75) {
    sfBusy = 'Card data ' + Math.round(done / idents.length * 100) + '%'; syncLabel();
    const chunk = idents.slice(i, i + 75);
    let ok = false;
    for (let t = 0; t < 3 && !ok; t++) {
      try { const res = await sf('/cards/collection', {identifiers: chunk}); await cacheCards(res.data || [], c => !ids.has(c.id) && !snIds.has(c.set + '|' + c.cn)); ok = true; }
      catch(e) { sfErr = String(e && e.message || e); await sleep(800 * (t + 1)); }
    }
    if (!ok) failed += chunk.length;
    done += chunk.length;
    if (i % 750 === 0) render();
  }
  sfFail = failed > 0; sfBusy = ''; if (!failed) { S.meta.pricesAt = Date.now(); put(S.meta, true); } render();
  if (!failed) resolveNames().then(autoCommanders);
  if (failed) toast('Card data missing for ' + failed + ' cards. Tap Refresh prices to retry.');
}
/* Names Scryfall's exact lookup missed (flip cards written "Front / Back", alternate names such as Summoner's Rift for
   Command Tower, typos): look each up by its set and number when the list gave one, otherwise by fuzzy name,
   then rename the card everywhere to its real name so pulls match the collection. */
const unresolved = new Set();
async function resolveNames(){
  const hints = {};
  for (const d of Object.values(S.decks)) for (const n of deckNames(d)) if (!cardOf(n)) hints[n] = hints[n] || (d.prints || {})[n] || {};
  for (const l of Object.values(S.locs)) for (const n of Object.keys(l.cards)) if (!cardOf(n, ((l.prints || {})[n] || [])[0] && l.prints[n][0].id)) hints[n] = hints[n] || ((l.prints || {})[n] || [])[0] || {};
  for (const n of Object.keys(S.want.cards || {})) if (!cardOf(n)) hints[n] = hints[n] || {};
  const todo = Object.entries(hints).filter(([n]) => !unresolved.has(n)).slice(0, 40); if (!todo.length) return;
  let fixed = 0;
  for (const [n, h] of todo) {
    let c = null;
    try { if (h.s && h.n) { const r = await sf('/cards/' + encodeURIComponent(h.s) + '/' + encodeURIComponent(h.n)); if (r && r.object === 'card') c = r; } } catch(e) {}
    if (!c && h.s && !h.n) try { const r = await sf('/cards/named?exact=' + encodeURIComponent(n) + '&set=' + encodeURIComponent(h.s)); if (r && r.object === 'card') c = r; } catch(e) {}
    let byName = false;
    if (!c) try { const r = await sf('/cards/named?fuzzy=' + encodeURIComponent(n.replace(/ \/\/ .*/, ''))); if (r && r.object === 'card') { c = r; byName = true; } } catch(e) {}
    if (!c) { unresolved.add(n); continue; }
    await cacheCards([c], byName);
    if (c.name !== n) { await renameCard(n, c.name); fixed++; }
  }
  render(); if (fixed) { toast(fixed + ' card name' + (fixed > 1 ? 's' : '') + ' matched to Scryfall'); setTimeout(() => enrich(), 500); }
}
// Rename a card in every deck, box and the wishlist (merging with copies already under the new name).
async function renameCard(from, to){
  if (!from || !to || from === to) return;
  const mv = (o, keep) => { if (!o || !(from in o)) return false; if (keep) o[to] = o[from]; else o[to] = (o[to] || 0) + o[from]; delete o[from]; return true; };
  for (const d of Object.values(S.decks)) { let ch = mv(d.cards) | mv(d.side) | mv(d.maybe) | mv(d.stickers); if (d.prints && from in d.prints) { d.prints[to] = d.prints[from]; delete d.prints[from]; ch = 1; } if (d.commander === from) { d.commander = to; ch = 1; } if (ch) await put(d); }
  for (const l of Object.values(S.locs)) { let ch = mv(l.cards); if (l.prints && from in l.prints) { const arr = l.prints[from]; delete l.prints[from]; addPrints(l, to, arr); ch = 1; } if (ch) await put(l); }
  if (mv(S.want.cards)) await put(S.want);
  if (S.meta.tags && from in S.meta.tags) { S.meta.tags[to] = [...new Set([...(S.meta.tags[to] || []), ...S.meta.tags[from]])]; delete S.meta.tags[from]; await put(S.meta); }
}
function syncLabel(){ const el = $('#hdr .sync'); if (el) el.textContent = sfBusy || (sfFail ? 'Card data missing' : Sync.on() ? Sync.badge() : 'On this phone'); }
const thumb = (c, w) => c && c.small ? '<img class="thumb" loading="lazy" alt="" data-cid="' + esc(c.id) + '" src="' + esc(c.small) + '" width="' + (w || 36) + '">' : '<span class="thumb ph" style="width:' + (w || 36) + 'px"></span>';
const CURSYM = {USD:'$', CAD:'CA$', EUR:'€', GBP:'£', AUD:'A$', JPY:'¥', TIX:''};
const usd = v => { const cur = curNow(); const n = (Math.round(v * 100) / 100).toLocaleString(undefined, {minimumFractionDigits:2, maximumFractionDigits:2}); return cur === 'TIX' ? n + ' tix' : (CURSYM[cur] || cur + ' ') + n; };
function locValue(l){
  let t = 0;
  for (const [n, q] of Object.entries(l.cards)) {
    const pr = (l.prints || {})[n] || []; let left = q;
    for (const x of pr) { if (!x.px) t += marketOf(cardOf(n, x.id), x.f) * x.q; left -= x.q; }
    if (left > 0) t += marketOf(cardOf(n)) * left;
  }
  return t;
}
function mana(m){ return String(m || '').replace(/\{([^}]+)\}/g, (_, x) => '<i class="pip pip-' + esc(x.replace('/', '').toLowerCase()) + '">' + esc(x) + '</i>'); }

/* ---------- decklist parsing (Moxfield / Arena / MTGO text) ---------- */
/* Decklist text: Moxfield ("1 Sol Ring (C21) 263 *F*"), MTGO (.txt with a blank line before the sideboard, or .dek XML),
   Arena ("Deck" / "Sideboard" headings), or plain "1 Card" / "Card" lines. Returns cards, side, maybe, commander and printings. */
const DECK_FORMATS = {auto:'Detect automatically', moxfield:'Moxfield (printing and foil)', mtgo:'MTGO (.txt or .dek)', arena:'MTG Arena', plain:'Plain text'};
const HEAD = /^(commanders?|companions?|deck|main|mainboard|main deck|sideboard|side|sb|maybeboard|maybe|considering|tokens?|about|attractions?|stickers?(?: sheets?)?|creatures?|lands?|instants?|sorcery|sorceries|artifacts?|enchantments?|planeswalkers?|battles?|spells|other|ramp|removal|draw)\b[^:]*:?\s*(\(\d+\))?$/i;
function parseList(text, fmt){
  fmt = fmt || 'plain'; text = String(text || '');
  const r = {cards:{}, side:{}, maybe:{}, stickers:{}, commander:null, prints:{}, format:fmt};
  const add = (sec, name, q, pr) => {
    const t = sec === 'side' ? r.side : sec === 'maybe' ? r.maybe : sec === 'stick' ? r.stickers : r.cards; t[name] = (t[name] || 0) + q;
    if (sec === 'cmd' && !r.commander) r.commander = name;
    if (pr && (pr.s || pr.f)) (r.prints[name] = r.prints[name] || []).push({...pr, q, sec: sec === 'cmd' ? 'main' : sec});
  };
  if (/<Deck[\s>]/i.test(text) && /<Cards\b/i.test(text)) {       // MTGO .dek
    r.format = 'mtgo'; const tail = {};
    for (const m of text.matchAll(/<Cards\b([^>]*)\/?>/gi)) { const at = k => ((m[1].match(new RegExp(k + '="([^"]*)"', 'i')) || [])[1] || ''); const n = at('Name').replace(/&amp;/g, '&').replace(/&apos;|&#39;/g, "'"); if (!n) continue; const q = +at('Quantity') || 1; if (/true/i.test(at('Sideboard'))) tail[n] = (tail[n] || 0) + q; else add('main', n, q); }
    return sideOrCommander(r, tail, true);
  }
  const lines = text.split(/\r?\n/).map(x => x.trim());
  const named = lines.some(l => l && !/^(SB:\s*)?\d+\s*x?\s/i.test(l) && HEAD.test(l) && !/^(creatures?|lands?|instants?|sorcery|sorceries|artifacts?|enchantments?|planeswalkers?|battles?|spells|other|ramp|removal|draw)\b/i.test(l));
  const blankSide = fmt === 'mtgo' || (fmt === 'auto' && !named);
  let sec = 'main', seen = false, tail = null;
  for (let line of lines) {
    if (!line) { if (blankSide && seen && !tail) tail = {}; continue; }
    if (line.startsWith('//') || line.startsWith('#')) continue;
    let forced = null; const sb = line.match(/^SB:\s*(.+)$/i); if (sb) { forced = 'side'; line = sb[1]; }
    let m = line.match(/^(\d+)\s*x?\s+(.+)$/i) || line.match(/^x(\d+)\s+(.+)$/i);
    if (!m) {
      if (HEAD.test(line)) { const h = line.toLowerCase(); sec = /^command/.test(h) ? 'cmd' : /^compan|^side|^sb\b/.test(h) ? 'side' : /^maybe|^consider/.test(h) ? 'maybe' : /^sticker/.test(h) ? 'stick' : /^token|^about|^attract/.test(h) ? 'skip' : 'main'; tail = null; continue; }
      if (/^name\s/i.test(line) && sec === 'skip') continue;
      if (fmt === 'mtgo' || fmt === 'arena' || /^\d/.test(line)) continue;
      m = [line, '1', line];                                      // plain "Card Name" means one copy
    }
    if (sec === 'skip') continue;
    let name = m[2], pr = {};
    if (/\s\*(F|E)\*/i.test(name)) { pr.f = true; if (/\*E\*/i.test(name)) pr.etched = true; }
    name = name.replace(/\s\*[A-Z]+\*/gi, '').replace(/\s\^[^^]*\^/g, '').replace(/\s#\S.*$/, '').trim();
    const st = name.match(/\s\(([A-Za-z0-9]{2,6})\)(?:\s+([\w★-]+))?\s*$/) || name.match(/\s\[([A-Za-z0-9]{2,6})(?::([\w-]+))?\]\s*$/);
    if (st) { pr.s = st[1].toLowerCase(); if (st[2]) pr.n = st[2]; name = name.slice(0, st.index).trim(); }
    const b2 = name.match(/^\[([A-Za-z0-9]{2,6})\]\s+(.+)$/); if (b2) { pr.s = b2[1].toLowerCase(); name = b2[2]; }
    if (name.includes('/')) name = name.replace(/\s*\/{1,2}\s*/, ' // ');
    if (!name) continue;
    if (sec === 'stick' && !pr.s) pr.s = 'sunf';
    seen = true;
    if (tail && !forced && sec !== 'stick') { tail[name] = (tail[name] || 0) + (+m[1]); (tail.__p = tail.__p || {})[name] = pr; continue; }
    add(forced || sec, name, +m[1], pr);
  }
  return sideOrCommander(r, tail, fmt === 'mtgo');
}
// Cards after a blank line: a 1-2 card block that makes a deck 100 is the commander; otherwise a sideboard (MTGO) or more main cards.
function sideOrCommander(r, tail, isMtgo){
  if (!tail) return r;
  const ps = tail.__p || {}; delete tail.__p;
  const n = Object.values(tail).reduce((a, b) => a + b, 0), main = Object.values(r.cards).reduce((a, b) => a + b, 0);
  const put1 = (sec, name, q) => { const t = sec === 'side' ? r.side : r.cards; t[name] = (t[name] || 0) + q; if (ps[name] && (ps[name].s || ps[name].f)) (r.prints[name] = r.prints[name] || []).push({...ps[name], q, sec}); };
  if (n && n <= 2 && main + n === 100) { for (const [k, q] of Object.entries(tail)) { put1('main', k, q); if (!r.commander) r.commander = k; } }
  else if (isMtgo || n <= 15) for (const [k, q] of Object.entries(tail)) put1('side', k, q);
  else for (const [k, q] of Object.entries(tail)) put1('main', k, q);
  return r;
}

/* ---------- the core: plan a deck's pulls ---------- */
const deckOfBox = id => Object.values(S.decks).find(d => d.home === id);
function plan(deck){
  const home = S.locs[deck.home] || {cards:{}};
  const have = home.cards || {};
  const pulls = [], missing = [], back = [];
  const others = Object.values(S.locs).filter(l => l.id !== deck.home)
    .sort((a, b) => (a.type === 'deckbox') - (b.type === 'deckbox') || !!b.tray - !!a.tray || a.name.localeCompare(b.name));
  const wantAll = {...(deck.stickers || {}), ...deck.cards};   // sticker sheets travel in the deckbox too
  for (const [name, q] of Object.entries(wantAll)) {
    let need = q - (have[name] || 0);
    for (const l of others) {
      if (need <= 0) break;
      const n = Math.min(need, (l.cards || {})[name] || 0);
      if (n > 0) { pulls.push({name, qty:n, from:l.id, to:deck.home, borrow:l.type === 'deckbox'}); need -= n; }
    }
    if (need > 0) missing.push({name, qty:need});
  }
  const storage = Object.values(S.locs).filter(l => l.type !== 'deckbox'), keepAll = deckKeeps(deck);
  for (const [name, q] of Object.entries(have)) {
    const extra = q - (keepAll[name] || 0);
    if (extra <= 0) continue;
    const owner = Object.values(S.decks).find(d => d.id !== deck.id && d.cards[name] && S.locs[d.home] && ((S.locs[d.home].cards[name] || 0) < d.cards[name]));
    const tray = storage.find(l => l.tray), dest = owner ? S.locs[owner.home] : (tray && isStaple(name) ? tray : storage.find(l => (l.cards || {})[name]) || storage[0]);
    if (dest) back.push({name, qty:extra, from:deck.home, to:dest.id, toDeck: owner ? owner.name : null});
  }
  const inMain = p => deck.cards[p.name] ? Math.min(p.qty, deck.cards[p.name]) : 0;
  const total = sum(deck.cards), inBox = total - pulls.reduce((a, p) => a + inMain(p), 0) - missing.reduce((a, p) => a + inMain(p), 0);
  return {pulls, missing, back, total, inBox};
}
function whereIs(name, exceptId){
  return Object.values(S.locs).filter(l => l.id !== exceptId && (l.cards || {})[name]).map(l => ({loc:l, qty:l.cards[name]}));
}
/* printings: loc.prints[name] = [{s,sn,n,f,r,c,l,p,cu,id,q}] from ManaBox; optional per card */
const pkey = x => [x.s, x.n, x.f, x.c, x.l, x.p, x.id].join('|');
function addPrints(loc, name, list){
  if (!list || !list.length) return;
  loc.prints = loc.prints || {}; const arr = loc.prints[name] = loc.prints[name] || [];
  for (const x of list) { const m = arr.find(y => pkey(y) === pkey(x)); if (m) m.q += x.q; else arr.push({...x}); }
}
function takePrints(loc, name, n){
  const arr = loc.prints && loc.prints[name]; if (!arr) return [];
  const out = [];
  arr.sort((a, b) => (+a.f - +b.f) || ((a.p || 0) - (b.p || 0)));
  while (n > 0 && arr.length) { const x = arr[0], k = Math.min(n, x.q); out.push({...x, q:k}); x.q -= k; n -= k; if (!x.q) arr.shift(); }
  if (!arr.length) delete loc.prints[name];
  return out;
}
const money = (v, cu) => (cu === 'EUR' ? '€' : '$') + (Math.round(v * 100) / 100).toFixed(2);
function paid(loc){ let t = 0, cu = 'USD'; for (const arr of Object.values(loc.prints || {})) for (const x of arr) if (x.p) { t += x.p * x.q; cu = x.cu || cu; } return t ? money(t, cu) : ''; }
function printLine(x){ return [x.s && x.s.toUpperCase() + (x.n ? ' #' + x.n : ''), x.f ? 'Foil' : '', x.c, x.l && x.l !== 'en' ? x.l.toUpperCase() : ''].filter(Boolean).join(' · '); }
async function applyMoves(moves){
  const touched = new Set();
  for (const m of moves) {
    const a = S.locs[m.from], b = S.locs[m.to]; if (!a || !b) continue;
    const have = (a.cards[m.name] || 0); const n = Math.min(have, m.qty); if (n <= 0) continue;
    a.cards[m.name] = have - n; if (!a.cards[m.name]) delete a.cards[m.name];
    for (const t of [a, b]) if (t.tray) (t.known = t.known || {})[m.name] = 1;   // the tray remembers every card that has lived in it
    b.cards[m.name] = (b.cards[m.name] || 0) + n; touched.add(a.id); touched.add(b.id);
    addPrints(b, m.name, takePrints(a, m.name, n));
  }
  await Promise.all([...touched].map(id => put(S.locs[id])));
}

/* ---------- UI helpers ---------- */
// It's an app, not a web page: no pinch zoom (iPhone Safari ignores the viewport setting for that) or double-tap zoom.
['gesturestart', 'gesturechange'].forEach(t => document.addEventListener(t, e => e.preventDefault(), {passive:false}));
let route = '', picks = {}, lastUndo = null;
function toast(msg){ const t = document.createElement('div'); t.className = 'toast'; t.textContent = msg; document.body.appendChild(t); setTimeout(() => t.remove(), 2600); }
function header(title, back){
  $('#hdr').innerHTML = (back ? '<button class="back" aria-label="Back" data-go="' + esc(back) + '">‹</button>' : '') + '<h1></h1>' + '<span class="sync"></span>';
  $('#hdr h1').textContent = title; $('#hdr').classList.toggle('long', title.length > 13); syncLabel();
}
function artOf(name){ const c = name && cardOf(name); return c && c.normal ? c.normal.replace('/normal/', '/art_crop/') : ''; }
const artStyle = name => { const a = artOf(name); return a ? ' style="--art:url(&quot;' + esc(a) + '&quot;)"' : ''; };
function ciPips(name){ const c = name && cardOf(name); return c && c.ci && c.ci.length ? mana(c.ci.map(x => '{' + x + '}').join('')) : ''; }
// The card whose art fronts a deck: one picked by hand, the commander, a legendary creature, else the priciest card.
function deckArt(d){
  if (d.art && d.cards[d.art]) return d.art;
  if (d.commander) return d.commander;
  const names = Object.keys(d.cards), legend = names.find(n => { const c = cardOf(n); return c && /legendary/i.test(c.type) && /creature/i.test(c.type); });
  return legend || names.filter(n => cardOf(n)).sort((a, b) => marketOf(cardOf(b)) - marketOf(cardOf(a)))[0] || '';
}
// Commander decks imported without a Commander heading: if exactly one legendary creature is in the list, it's the commander.
async function autoCommanders(){
  for (const d of Object.values(S.decks)) {
    if (d.commander || (d.format && d.format !== 'commander') || sum(d.cards) < 90) continue;
    const ls = Object.keys(d.cards).filter(n => { const c = cardOf(n); return c && /legendary/i.test(c.type) && /creature|planeswalker/i.test(c.type) && (!/planeswalker/i.test(c.type) || /can be your commander/i.test(c.oracle || '')); });
    if (ls.length === 1) { d.commander = ls[0]; await put(d); toast(ls[0] + ' set as the commander of ' + d.name); }
  }
}
function locIcon(l){ return '<span class="ico k-' + l.type + '">' + ICON[l.type] + '</span>'; }
function statusPill(p){
  if (!p.pulls.length && !p.missing.length && !p.back.length) return '<span class="pill p-ok">Ready to play</span>';
  return (p.pulls.length ? '<span class="pill p-pull">' + p.pulls.reduce((a,x)=>a+x.qty,0) + ' to pull</span> ' : '') + (p.missing.length ? '<span class="pill p-miss">' + p.missing.reduce((a,x)=>a+x.qty,0) + ' missing</span>' : '') + (p.back.length && !p.pulls.length ? '<span class="pill p-ok">' + p.back.length + ' to put back</span>' : '');
}
function meter(p){
  const t = p.total || 1, pu = p.pulls.reduce((a,x)=>a+x.qty,0), mi = p.missing.reduce((a,x)=>a+x.qty,0);
  return '<div class="meter" aria-hidden="true"><i style="width:' + (p.inBox/t*100) + '%;background:var(--ok)"></i><i style="width:' + (pu/t*100) + '%;background:var(--pull)"></i><i style="width:' + (mi/t*100) + '%;background:var(--miss)"></i></div>';
}
function qrSvg(text, cell){
  try { const q = qrcode(0, 'M'); q.addData(text); q.make(); return q.createSvgTag({cellSize: cell || 4, margin: 2, scalable: true}); } catch(e) { return ''; }
}
const linkFor = id => APP_URL + '#loc-' + id;

/* ---------- views ---------- */
function vDecks(){
  header('Decklists');
  const decks = Object.values(S.decks).sort((a, b) => a.name.localeCompare(b.name));
  if (!decks.length && !Object.keys(S.locs).length) return emptyState();
  let h = '<p class="lede">Pick tonight\'s deck. DeckPull tells you what to pull, and from which box.</p>';
  for (const d of decks) {
    const p = plan(d);
    h += '<a class="tap decktile' + (artOf(deckArt(d)) ? ' hasart' : '') + '" href="#deck-' + esc(d.id) + '"' + artStyle(deckArt(d)) + '><div class="art"><span class="mana">' + ciPips(d.commander || deckArt(d)) + '</span></div><div class="body"><div class="deckname">' + esc(d.name) + '</div><div class="small mut">' + esc(d.commander || 'No commander set') + '</div><div class="row" style="margin-top:10px"><div class="grow">' + statusPill(p) + '</div><span class="small mut">' + p.inBox + '/' + p.total + ' in box</span></div>' + meter(p) + '</div></a>';
  }
  h += '<div class="btnrow actions"><button class="btn pri" data-act="import">Import a decklist</button><button class="btn" data-act="newdeck">New empty deck</button>' + (decks.length > 1 ? '<a class="btn" href="#night">Game night</a>' : '') + '<a class="btn" href="#want">Wishlist (' + sum(S.want.cards) + ')</a></div>';
  if (!decks.length) h = '<div class="note">You have boxes but no decks yet. Paste a Moxfield list to add one.</div>' + h;
  return h;
}
function emptyState(){
  return '<div class="empty"><h2>Your cards, in their places</h2><p class="mut">Add your boxes, binders and deckboxes, then import a deck. DeckPull builds the pull list for commander night and moves the cards for you once you confirm.</p>' +
    '<div class="btnrow" style="flex-direction:column"><button class="btn pull wide" data-act="sample">Load the example collection</button><button class="btn wide" data-act="manabox">Import my ManaBox collection</button><button class="btn wide" data-act="newloc">Add my first box</button><button class="btn wide" data-act="import">Import a deck</button></div>' +
    '<p class="small mut" style="margin-top:18px">The example is three storage spots and two decks that share staples. You can clear it later from Boxes.</p></div>';
}
function vDeck(id){
  const d = S.decks[id]; if (!d) return notFound();
  header(d.name, 'decks');
  const p = plan(d), home = S.locs[d.home];
  const pu = p.pulls.reduce((a,x)=>a+x.qty,0), mi = p.missing.reduce((a,x)=>a+x.qty,0);
  let h = '<div class="hero' + (artOf(deckArt(d)) ? ' hasart' : '') + '"' + artStyle(deckArt(d)) + '><div class="mut small">' + esc(d.commander || 'Commander deck') + '</div><div class="row" style="align-items:flex-end;margin-top:6px"><div class="big">' + p.inBox + '<span style="font-size:22px;opacity:.7">/' + p.total + '</span></div><div class="grow mut small" style="padding-bottom:6px">cards in ' + esc(home ? home.name : 'no deckbox') + '</div></div>' + (deckValue(d) ? '<div class="mut small" style="margin-top:4px">Deck value about ' + usd(deckValue(d)) + '</div>' : '') +
    '<div class="stats"><div><b>' + pu + '</b><span>to pull</span></div><div><b>' + mi + '</b><span>missing</span></div><div><b>' + p.back.reduce((a,x)=>a+x.qty,0) + '</b><span>to put back</span></div></div></div>';
  if (p.pulls.length || p.back.length) h += '<a class="btn pull wide" href="#pull-' + esc(d.id) + '">Build it for tonight</a>';
  else if (!p.missing.length) h += '<div class="note"><b>Ready to play.</b> Every card is in its deckbox.</div>';
  if (p.missing.length) {
    h += '<div class="sec">Missing (' + mi + ')</div><div class="card"><ul class="list">' + p.missing.map(m => '<li>' + thumb(cardOf(m.name)) + '<span class="qty">' + m.qty + '×</span><span class="grow">' + esc(m.name) + (marketOf(cardOf(m.name)) ? '<span class="small mut" style="display:block">about ' + usd(marketOf(cardOf(m.name))) + ' to buy</span>' : '') + '</span><span class="where">not in any box</span></li>').join('') + '</ul></div>';
  }
  if (p.pulls.length) {
    h += '<div class="sec">Out of the deckbox right now</div><div class="card"><ul class="list">' + [...p.pulls].sort((a, b) => S.locs[a.from].name.localeCompare(S.locs[b.from].name)).map(x => '<li>' + thumb(cardOf(x.name)) + '<span class="qty">' + x.qty + '×</span><span class="grow">' + esc(x.name) + '</span><span class="where">' + esc(S.locs[x.from].name) + (x.borrow ? '<br>borrowed' : '') + '</span></li>').join('') + '</ul></div>';
  }
  const kept = d.extrasOut ? 0 : ['side', 'maybe'].reduce((a, sec) => a + Object.entries(d[sec] || {}).reduce((b, [n, q]) => b + Math.min(q, Math.max(0, ((home || {cards:{}}).cards[n] || 0) - (d.cards[n] || 0))), 0), 0);
  if (kept) h += '<p class="small mut" style="margin:10px 2px 0">' + kept + ' sideboard or maybeboard card' + (kept === 1 ? ' stays' : 's stay') + ' in the deckbox with this deck.</p>';
  h += '<details class="card" style="margin-top:14px"><summary>Full list · ' + p.total + ' cards</summary>' + groupedList(d) + '</details>';
  h += '<div class="btnrow"><a class="btn" href="#loc-' + esc(d.home) + '">Open deckbox</a><button class="btn" data-act="editdeck" data-id="' + esc(d.id) + '">Update list</button></div><details class="danger"><summary>More</summary><label class="chk" style="border:0"><input type="checkbox" data-extras="' + esc(d.id) + '"' + (d.extrasOut ? '' : ' checked') + '><span class="grow" style="color:var(--ink)">Keep sideboard and maybeboard cards in this deckbox<span class="small mut" style="display:block">Off: they show up as cards to put back.</span></span></label><button class="btn" data-act="deldeck" data-id="' + esc(d.id) + '">Delete this deck</button></details>';
  return h;
}
const TYPES = ['Creature', 'Planeswalker', 'Battle', 'Instant', 'Sorcery', 'Artifact', 'Enchantment', 'Land'];
function typeOf(name){ const c = cardOf(name); if (!c) return 'Other'; const front = c.type.split(' // ')[0]; return TYPES.find(t => front.includes(t)) || 'Other'; }
// What q copies of a deck card are worth: the copies in the deckbox are priced by their own printing and finish
// (ManaBox or an import that kept them), any left over by the decklist's printing, else Scryfall's default printing.
function deckCardPrice(d, n, q){
  if (q == null) q = d.cards[n] || (d.stickers || {})[n] || 0;
  const home = S.locs[d.home], own = (home && (home.prints || {})[n]) || []; let left = q, v = 0;
  for (const x of own) { if (left <= 0) break; const c = (x.id && CARD.get('id:' + x.id)) || (x.s && x.n && CARD.get('sn:' + x.s + '|' + x.n)); if (!c) continue; const k = Math.min(left, x.q || 1), p = marketOf(c, x.f); if (!p) continue; v += p * k; left -= k; }
  if (left > 0) v += marketOf(deckCardOf(d, n), ((d.prints || {})[n] || {}).f) * left;
  return v;
}
function deckValue(d){ return [...Object.entries(d.cards), ...Object.entries(d.stickers || {})].reduce((a, [n, q]) => a + deckCardPrice(d, n, q), 0); }
function groupedList(d){
  const g = {};
  for (const n of Object.keys(d.cards)) { const t = n === d.commander ? 'Commander' : typeOf(n); (g[t] = g[t] || []).push(n); }
  return ['Commander', ...TYPES, 'Other'].filter(t => g[t]).map(t => '<div class="sec" style="margin:14px 0 4px">' + t + ' (' + g[t].reduce((a, n) => a + d.cards[n], 0) + ')</div><ul class="list">' +
    g[t].sort((a, b) => ((cardOf(a) || {}).cmc || 0) - ((cardOf(b) || {}).cmc || 0) || a.localeCompare(b)).map(n => '<li>' + thumb(cardOf(n), 30) + '<span class="qty">' + d.cards[n] + '</span><button class="grow tapname" data-act="cardinfo" data-name="' + esc(n) + '">' + esc(n) + '</button><span class="mana">' + mana((cardOf(n) || {}).mana) + '</span></li>').join('') + '</ul>').join('');
}
function vPull(id){
  const d = S.decks[id]; if (!d) return notFound();
  header('Pull list', 'deck-' + id);
  const p = plan(d);
  const groups = {};
  p.pulls.forEach((x, i) => { const k = x.from; (groups[k] = groups[k] || []).push({...x, key:'p' + i + x.name}); });
  const stops = Object.keys(groups).sort((a, b) => (S.locs[a].type === 'deckbox') - (S.locs[b].type === 'deckbox') || !!S.locs[b].tray - !!S.locs[a].tray);
  const pu = p.pulls.reduce((a,x)=>a+x.qty,0);
  let h = '<p style="margin:0 0 14px"><b>' + esc(d.name) + '</b><br><span class="mut">Walk to ' + (stops.length + (p.back.length ? 1 : 0)) + ' place' + (stops.length + (p.back.length ? 1 : 0) === 1 ? '' : 's') + ', tick each card as it goes in, then confirm.</span></p>';
  if (p.pulls.some(x => S.locs[x.from].type !== 'deckbox')) h += orgNudge();
  if (!p.pulls.length && !p.back.length) h += '<div class="note"><b>Nothing to pull.</b> ' + (p.missing.length ? 'Only cards you don\'t own are missing.' : 'The deck is complete.') + '</div>';
  stops.forEach((lid, si) => {
    const l = S.locs[lid], owner = l.type === 'deckbox' ? deckOfBox(lid) : null;
    h += '<div class="card stop' + (owner ? ' borrow' : '') + (l.tray ? ' tray' : '') + '"><div class="stophead">' + locIcon(l) + '<h3>' + (si + 1) + '. ' + esc(l.name) + '</h3><span class="small mut">' + (n => n + (n === 1 ? ' card' : ' cards'))(groups[lid].reduce((a,x)=>a+x.qty,0)) + '</span></div>';
    if (!owner && ACTIONS.sosort) h += '<button class="btn" style="min-height:36px;margin:2px 0 6px" data-act="sosort" data-deck="' + esc(id) + '" data-loc="' + esc(lid) + '">Sort this box with the card sorter</button>';
    if (owner) h += '<div class="small mut" style="margin-bottom:4px">Borrowing from <b>' + esc(owner.name) + '</b>. That deck will show these as out until you swap them back.</div>';
    h += stopRows(l, groups[lid]) + '</div>';
  });
  if (p.back.length) {
    h += '<div class="card stop back"><div class="stophead"><span class="ico">' + ICON.box + '</span><h3>Put back</h3><span class="small mut">from ' + esc(S.locs[d.home].name) + '</span></div><div class="small mut">These are in the deckbox but not on the list.</div>' +
      p.back.map((x, i) => { const k = 'b' + i + x.name, on = picks[k] === true; return '<label class="chk' + (on ? ' done' : '') + '"><input type="checkbox" data-pick="' + esc(k) + '"' + (on ? ' checked' : '') + '><span class="qty">' + x.qty + '×</span><span class="nm grow">' + esc(x.name) + '</span><span class="where">to ' + esc(x.toDeck ? x.toDeck + ' deckbox' : S.locs[x.to].name) + '</span></label>'; }).join('') + '</div>';
  }
  if (p.missing.length) {
    h += '<div class="card stop miss"><div class="stophead"><span class="ico" style="color:var(--miss)"><svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M12 7v6M12 16v1"/></svg></span><h3>Not in your collection</h3></div><div class="small mut">Proxy, buy, or swap these out of the list.</div><ul class="list" style="margin-top:6px">' +
      p.missing.map(m => '<li><span class="qty">' + m.qty + '×</span><span class="grow">' + esc(m.name) + '</span></li>').join('') + '</ul></div>';
  }
  if (p.pulls.length || p.back.length) h += '<button class="btn" style="margin-top:6px" data-act="tickall" data-id="' + esc(id) + '">Tick everything left</button>';
  return h;
}
function confirmBtn(id){
  const n = pullMoves(S.decks[id]).reduce((a, x) => a + x.qty, 0);
  return n ? '<button class="btn pri wide" data-act="confirm" data-id="' + esc(id) + '">Confirm ' + n + ' card' + (n === 1 ? '' : 's') + ' moved</button>' : '<button class="btn wide" disabled>Tick cards as you pull them</button>';
}
function pullMoves(d, all){
  const p = plan(d), moves = [];
  p.pulls.forEach((x, i) => { if (all || picks['p' + i + x.name] === true) moves.push(x); });
  p.back.forEach((x, i) => { if (all || picks['b' + i + x.name] === true) moves.push(x); });
  return moves;
}
function vBoxes(){
  header('Boxes');
  const locs = Object.values(S.locs);
  if (!locs.length && !Object.keys(S.decks).length) return emptyState();
  const total = locs.reduce((a, l) => a + sum(l.cards), 0), val = locs.reduce((a, l) => a + locValue(l), 0);
  let h = '<div class="hero"><div class="mut small">Your collection</div><div class="row" style="align-items:flex-end;margin-top:6px"><div class="big">' + total.toLocaleString() + '</div><div class="grow mut small" style="padding-bottom:6px">cards in ' + locs.length + ' places</div></div><div class="row" style="margin-top:10px"><div class="grow"><b style="font-size:20px">' + (val ? usd(val) : '—') + '</b><div class="mut small">market value · ' + esc(SOURCES[srcKey()].label.split(' (')[0]) + '</div>' + (sfErr ? '<div class="small" style="opacity:.8">Last error: ' + esc(sfErr) + '</div>' : '') + '</div><button class="btn" style="background:rgba(255,255,255,.14);color:#fff;border:0" data-act="prices">Refresh</button><a class="btn" style="background:rgba(255,255,255,.14);color:#fff;border:0" href="#settings" aria-label="Settings">Settings</a></div>' + (S.meta.pricesAt ? '<div class="small mut" style="margin-top:6px">Prices updated ' + new Date(S.meta.pricesAt).toLocaleString([], {dateStyle:'medium', timeStyle:'short'}) + '</div>' : '') + '</div>';
  h += trayNudge() + sortSelect('boxsort', BOX_SORTS, S.meta.boxSort || 'name');
  for (const t of ['binder', 'box', 'deckbox']) {
    const ls = sortLocs(locs.filter(l => l.type === t)); if (!ls.length) continue;
    h += '<div class="row" style="margin:22px 0 10px"><div class="sec grow" style="margin:0">' + ({binder:'Binders', box:'Storage boxes', deckbox:'Deckboxes'})[t] + ' (' + ls.length + ')</div>' + '</div>';
    h += ls.map(l => { const dk = deckOfBox(l.id); return '<a class="tap loctile k-' + l.type + '" href="#loc-' + esc(l.id) + '"><div class="row">' + locIcon(l) + '<div class="grow"><b>' + esc(l.name) + '</b><div class="small mut">' + sum(l.cards).toLocaleString() + ' cards' + (locValue(l) ? ' · ' + usd(locValue(l)) : '') + (dk ? ' · ' + esc(dk.name) : '') + (l.tray ? ' · <b>Staples tray</b>' : '') + '</div></div><span class="mut">›</span></div></a>'; }).join('');
  }
  h += '<div class="btnrow actions"><button class="btn pri" data-act="newloc">Add a box, binder or deckbox</button><button class="btn" data-act="manabox">ManaBox import</button><a class="btn" href="#labels">QR labels</a><a class="btn" href="#reorg">' + (S.meta.reorg ? 'Continue reorganizing' : 'Reorganize collection') + '</a></div>';
  h += '<details style="margin-top:24px"><summary class="small mut">Backup and reset</summary><p class="small mut">' + (Sync.on() ? 'Your collection syncs to your account. A backup file is still a good idea now and then.' : 'Your collection is saved on this phone only. Save a backup file now and then, and use it to move to another device.') + '</p><div class="btnrow"><button class="btn" data-act="backup">Save backup</button><label class="btn">Restore backup<input type="file" id="restore" accept=".json,application/json" hidden></label></div><div class="btnrow"><button class="btn" data-act="wipe">Clear everything</button></div></details>';
  return h;
}
function vLoc(id){
  const l = S.locs[id]; if (!l) return notFound();
  header(l.name, 'boxes');
  const dk = l.type === 'deckbox' ? deckOfBox(id) : null;
  let h = '<div class="btnrow" style="margin:0 0 12px"><button class="btn pri" data-act="addcards" data-id="' + esc(id) + '">Add cards</button><button class="btn" data-act="rename" data-id="' + esc(id) + '">Settings</button>' + (ACTIONS.sointake && !dk ? '<button class="btn" data-act="sointake" data-id="' + esc(id) + '">Scan in with the sorter</button>' : '') + '</div>';
  if (dk) {
    const p = plan(dk);
    h += '<a class="tap" href="#deck-' + esc(dk.id) + '" style="border-left:6px solid ' + (p.pulls.length || p.missing.length ? 'var(--pull)' : 'var(--ok)') + '"><div class="small mut">This deckbox holds</div><div class="deckname">' + esc(dk.name) + '</div><div style="margin-top:6px">' + statusPill(p) + '</div>' + meter(p) + '</a>' + deckboxPanel(dk);
  }
  h += '<div class="card row"><div class="qr" style="width:96px">' + qrSvg(linkFor(id), 3) + '</div><div class="grow"><b>' + TYPE_NAME[l.type] + '</b><div class="small mut">' + sum(l.cards) + ' cards · ' + Object.keys(l.cards).length + ' different' + (locValue(l) ? ' · worth ' + usd(locValue(l)) : '') + (paid(l) ? ' · paid ' + paid(l) : '') + '</div><div class="small mut">Scan this label with your phone camera to open this page.</div><button class="btn" style="min-height:34px;margin-top:8px" data-act="label3d" data-id="' + esc(id) + '">3D printed label</button></div></div>';
  if (l.tray && l.type !== 'deckbox') h += trayPanel(l);
  h += '<div class="row" style="gap:8px"><input type="search" id="locq" autocomplete="off" autocorrect="off" placeholder="Filter this ' + (l.type === 'deckbox' ? 'deckbox' : l.type) + '" aria-label="Filter cards" style="flex:1">' + sortSelect('cardsort', CARD_SORTS, S.meta.cardSort || 'name') + '</div>';
  h += '<div class="card" style="margin-top:10px"><ul class="list" id="loclist">' + locRows(l, '') + '</ul></div>';
  return h;
}
/* ---------- sorting: boxes on the Boxes page, cards inside a box ---------- */
const BOX_SORTS = {name:'Name A–Z', namedesc:'Name Z–A', valdesc:'Value, highest first', valasc:'Value, lowest first', countdesc:'Most cards', countasc:'Fewest cards'};
const CARD_SORTS = {name:'Name A–Z', namedesc:'Name Z–A', pricedesc:'Price, highest first', priceasc:'Price, lowest first', qty:'Most copies', mv:'Mana value', color:'Color', type:'Card type', rarity:'Rarity', set:'Set'};
function sortSelect(id, opts, cur){ return '<div class="sortbar"><label for="' + id + '" class="small mut">Sort</label><select id="' + id + '">' + Object.entries(opts).map(([k, v]) => '<option value="' + k + '"' + (k === cur ? ' selected' : '') + '>' + v + '</option>').join('') + '</select></div>'; }
function sortLocs(ls){
  const k = S.meta.boxSort || 'name', by = {name:(a, b) => a.name.localeCompare(b.name), namedesc:(a, b) => b.name.localeCompare(a.name), valdesc:(a, b) => locValue(b) - locValue(a), valasc:(a, b) => locValue(a) - locValue(b), countdesc:(a, b) => sum(b.cards) - sum(a.cards), countasc:(a, b) => sum(a.cards) - sum(b.cards)};
  return ls.sort((a, b) => (by[k] || by.name)(a, b) || a.name.localeCompare(b.name));
}
function cardPrice(l, n){ const pr = (l.prints || {})[n] || []; return pr.length ? pr.reduce((a, x) => a + marketOf(cardOf(n, x.id), x.f) * x.q, 0) / Math.max(1, pr.reduce((a, x) => a + x.q, 0)) : marketOf(cardOf(n)); }
const RARITY = {mythic:0, rare:1, uncommon:2, common:3, special:4, bonus:4};
function colorKey(c){ const ci = (c && (c.colors && c.colors.length ? c.colors : c.ci)) || []; if (!ci.length) return /land/i.test((c && c.type) || '') ? 7 : 6; return ci.length > 1 ? 5 : 'WUBRG'.indexOf(ci[0]); }
function sortCardNames(l, names){
  const k = S.meta.cardSort || 'name', c = n => cardOf(n, ((l.prints || {})[n] || [])[0] && l.prints[n][0].id) || {};
  const by = {name:(a, b) => a.localeCompare(b), namedesc:(a, b) => b.localeCompare(a), pricedesc:(a, b) => cardPrice(l, b) - cardPrice(l, a), priceasc:(a, b) => cardPrice(l, a) - cardPrice(l, b), qty:(a, b) => l.cards[b] - l.cards[a],
    mv:(a, b) => (c(a).cmc || 0) - (c(b).cmc || 0), color:(a, b) => colorKey(c(a)) - colorKey(c(b)), type:(a, b) => typeOf(a).localeCompare(typeOf(b)), rarity:(a, b) => (RARITY[c(a).rarity] ?? 5) - (RARITY[c(b).rarity] ?? 5), set:(a, b) => (c(a).set_name || 'zzz').localeCompare(c(b).set_name || 'zzz')};
  return names.sort((a, b) => (by[k] || by.name)(a, b) || a.localeCompare(b));
}
function locRows(l, q){
  const names = sortCardNames(l, Object.keys(l.cards).filter(n => n.toLowerCase().includes(q.toLowerCase())));
  if (!names.length) return '<li class="mut">' + (q ? 'No match' : 'Empty. Add cards or pull a deck into it.') + '</li>';
  return names.map(n => { const pr = (l.prints || {})[n] || []; const mk = cardPrice(l, n);
    const sub = [pr.length === 1 ? printLine(pr[0]) : pr.length > 1 ? pr.length + ' printings' + (pr.some(x => x.f) ? ' · incl. foil' : '') : '', mk ? usd(mk) + (l.cards[n] > 1 ? ' each' : '') : ''].filter(Boolean).join(' · ');
    return '<li>' + thumb(cardOf(n, pr[0] && pr[0].id)) + '<span class="qty">' + l.cards[n] + '×</span><button class="grow tapname" data-act="card" data-id="' + esc(l.id) + '" data-name="' + esc(n) + '"><span>' + esc(n) + '</span>' + (sub ? '<span class="small mut" style="display:block">' + esc(sub) + '</span>' : '') + '</button><button class="btn" style="min-height:36px;padding:0 12px" data-act="move" data-id="' + esc(l.id) + '" data-name="' + esc(n) + '">Move</button></li>'; }).join('');
}
function vFind(){
  header('Where is it?');
  return '<input type="search" id="findq" placeholder="Card name, e.g. Sol Ring" aria-label="Find a card" autocomplete="off"><div id="findres" style="margin-top:12px">' + findRows('') + '</div>';
}
function findRows(q){
  q = q.trim().toLowerCase();
  if (!q) return '<p class="mut small">Search every box, binder and deckbox at once. Each copy lives in exactly one place.</p>';
  const all = {};
  for (const l of Object.values(S.locs)) for (const [n, c] of Object.entries(l.cards)) if (n.toLowerCase().includes(q)) (all[n] = all[n] || []).push({l, c});
  const names = Object.keys(all).sort().slice(0, 40);
  if (!names.length) return '<div class="note">You don\'t own a card matching "' + esc(q) + '".</div>';
  return names.map(n => {
    const wanted = Object.values(S.decks).filter(d => d.cards[n]).map(d => d.name);
    return '<div class="card"><div class="row">' + thumb(cardOf(n), 44) + '<b class="grow">' + esc(n) + '</b><span class="mana">' + mana((cardOf(n) || {}).mana) + '</span></div><ul class="list">' + all[n].map(x => { const pr = (x.l.prints || {})[n] || []; return '<li><span class="qty">' + x.c + '×</span><a class="grow" style="color:inherit" href="#loc-' + esc(x.l.id) + '">' + esc(x.l.name) + (pr.length ? '<span class="small mut" style="display:block">' + esc(pr.map(printLine).join('; ')) + '</span>' : '') + '</a></li>'; }).join('') + '</ul>' + (wanted.length ? '<div class="small mut">Used in ' + esc(wanted.join(', ')) + '</div>' : '') + '</div>';
  }).join('');
}
function vLabels(){
  header('QR labels', 'boxes');
  const locs = Object.values(S.locs).sort((a, b) => a.type.localeCompare(b.type) || a.name.localeCompare(b.name));
  if (!locs.length) return '<div class="note">Add a box first, then its label appears here.</div>';
  let h = '<p class="mut" style="margin:0 0 14px">Stick or print one on each box and deckbox. Scanning it with the phone camera opens that box here, and a deckbox shows what its deck is missing.</p>';
  h += '<div class="labels">' + locs.map(l => '<a class="label" href="#loc-' + esc(l.id) + '"><span class="qr">' + qrSvg(linkFor(l.id), 4) + '</span><b>' + esc(l.name) + '</b><span class="small mut">' + TYPE_NAME[l.type] + '</span></a>').join('') + '</div>';
  h += '<div class="btnrow"><button class="btn pri" data-act="dlabels">Save label sheet (SVG)</button></div><p class="small mut">The SVG works for sticker printing or as an inlay for a 3D printed box lid. For a raised two-colour label you can print, open a box and tap <b>3D printed label</b>.</p>';
  return h;
}
function notFound(){ header('Not found', 'decks'); return '<div class="note">That box or deck isn\'t in your collection. It may have been deleted.</div>'; }

function render(){
  if (!ready) return;
  const gate = Sync.ready() && !Sync.on(); document.body.classList.toggle('gate', gate);
  if (gate) { stopScan(); if (window.stopCardScan) stopCardScan(); $('#view').innerHTML = vAuth(); return; }
  const r = (location.hash || '#decks').slice(1);
  if (r !== route) { if (!r.startsWith('pull-')) picks = {}; route = r; window.scrollTo(0, 0); }
  const [k, ...rest] = r.split('-'); const id = rest.join('-');
  if (k === 'scan' && DESKTOP.matches) { location.replace('#boxes'); return; }
  if (k !== 'scan' && k !== 'return') { stopScan(); if (window.stopCardScan) stopCardScan(); }
  if (r.startsWith('share=')) { $('#view').innerHTML = vShare(r.slice(6)); return; }
  const v = ROUTES[k] ? () => ROUTES[k](id) : ({decks:vDecks, boxes:vBoxes, find:vFind, labels:vLabels, scan:vScan, deck:()=>vDeck(id), pull:()=>vPull(id), loc:()=>vLoc(id)}[k] || vDecks);
  const ae = document.activeElement, keepId = ae && ae.id && ae.matches('#view input[type=search], #view input[type=text]') ? ae.id : null, keepVal = keepId ? ae.value : '', keepPos = keepId ? ae.selectionStart : 0;
  $('#view').innerHTML = v();
  const tab = {deck:'decks', pull:'decks', want:'decks', loc:'boxes', labels:'boxes', settings:DESKTOP.matches ? 'settings' : 'boxes', reorg:'boxes', search:'find'}[k] || k;
  document.querySelectorAll('nav.tabs a').forEach(a => a.classList.toggle('on', a.dataset.tab === tab));
  document.body.classList.toggle('scanning', (k === 'return' && !DESKTOP.matches && !!trayLoc()) || k === 'scan' && typeof scanMode !== 'undefined' && scanMode === 'cards' && !DESKTOP.matches);
  const c = $('#confirm');
  if (k === 'pull' && S.decks[id]) {
    const total = pullMoves(S.decks[id], true).length;
    c.hidden = !total && !lastUndo;
    c.innerHTML = total ? confirmBtn(id) : (lastUndo ? '<button class="btn wide" data-act="undo">Undo last swap</button>' : '');
  } else if (ROUTES[k] && ROUTES[k].bar) { const b = ROUTES[k].bar(id); c.hidden = !b && !lastUndo; c.innerHTML = b || (lastUndo ? '<button class="btn wide" data-act="nightundo">Undo last swap</button>' : ''); } else c.hidden = true;
  pullProgress();
  if (keepId) { const f = document.getElementById(keepId); if (f) { f.value = keepVal; f.focus(); try { f.setSelectionRange(keepPos, keepPos); } catch(x) {} } }
}

/* ---------- sheets ---------- */
function sheet(html){ $('#sheet').innerHTML = '<div class="sheet" data-act="close"><div role="dialog" aria-modal="true">' + html + '</div></div>'; if (!$('#sheet .cardview')) { const f = $('#sheet input:not([type=checkbox]), #sheet textarea'); if (f) f.focus(); } }
function close(){ $('#sheet').innerHTML = ''; }
const locOptions = (sel, filter) => Object.values(S.locs).filter(filter || (() => true)).sort((a, b) => a.name.localeCompare(b.name)).map(l => '<option value="' + esc(l.id) + '"' + (l.id === sel ? ' selected' : '') + '>' + esc(l.name) + '</option>').join('');

function sImport(deck){
  const boxes = locOptions(deck ? deck.home : '', l => l.type === 'deckbox' && (!deckOfBox(l.id) || (deck && deckOfBox(l.id).id === deck.id)));
  const text = deck ? deckText(deck) : '';
  sheet('<h2>' + (deck ? 'Update ' + esc(deck.name) : 'Import a decklist') + '</h2>' +
    '<form id="fimport"><label class="f" for="dname">Deck name</label><input type="text" id="dname" required value="' + esc(deck ? deck.name : '') + '" placeholder="e.g. Atraxa Counters">' +
    '<label class="f" for="dfmt">List format</label><select id="dfmt">' + Object.entries(DECK_FORMATS).map(([k, v]) => '<option value="' + k + '">' + v + '</option>').join('') + '</select>' +
    '<label class="f" for="dlist">Decklist</label><textarea id="dlist" required placeholder="1 Atraxa, Praetors\' Voice (2X2) 190 *F*&#10;1 Sol Ring (C21) 263&#10;&#10;SIDEBOARD:&#10;1 Duress">' + esc(text) + '</textarea>' +
    '<div class="row" style="margin-top:6px"><div id="dprev" class="small mut grow"></div><label class="btn" style="min-height:36px;padding:0 12px">Open a file<input type="file" id="dfile" accept=".txt,.dek,.dec,.mwdeck,text/plain,text/xml" hidden></label></div>' +
    '<p class="small mut" style="margin:6px 0 0">Moxfield: Export → Copy for Moxfield or MTGO. Headings like Commander, Sideboard and Maybeboard are picked up, and so are set codes, collector numbers and *F* foils.</p>' +
    '<label class="f" for="dbox">Deckbox</label><select id="dbox"><option value="__new">New deckbox for this deck</option>' + boxes + '</select>' +
    (deck ? '' : '<label class="check" style="margin-top:12px"><input type="checkbox" id="dadd"> <span><b>Add these cards to my collection</b><span class="small mut" style="display:block">For cards you own that aren\'t in DeckPull yet. They go into the deckbox with their printing and foil. Leave this off to pull the deck from your boxes instead.</span></span></label>' +
      '<label class="check" id="daddsidew" hidden><input type="checkbox" id="daddside" checked> <span>Include the sideboard</span></label>') +
    '<div class="btnrow"><button type="button" class="btn" data-act="close">Cancel</button><button class="btn pri">' + (deck ? 'Save list' : 'Import') + '</button></div></form>');
  const read = () => parseList($('#dlist').value, $('#dfmt').value);
  const prev = () => {
    const p = read(), n = sum(p.cards), sd = sum(p.side), mb = sum(p.maybe), st = sum(p.stickers), np = Object.values(p.prints).flat().length, fo = Object.values(p.prints).flat().filter(x => x.f).length;
    $('#dprev').textContent = n ? [n + ' cards', p.commander ? 'commander ' + p.commander : '', sd ? sd + ' sideboard' : '', mb ? mb + ' maybeboard' : '', st ? st + ' sticker sheet' + (st > 1 ? 's' : '') : '', np ? np + ' with printing' : '', fo ? fo + ' foil' : ''].filter(Boolean).join(' · ') : '';
    if ($('#daddsidew')) $('#daddsidew').hidden = !($('#dadd').checked && sd);
  };
  $('#dlist').addEventListener('input', prev); $('#dfmt').addEventListener('change', prev); if ($('#dadd')) $('#dadd').addEventListener('change', prev); prev();
  $('#dfile').addEventListener('change', async e => {
    const f = e.target.files[0]; if (!f) return; $('#dlist').value = await f.text();
    if (/\.dek$/i.test(f.name)) $('#dfmt').value = 'mtgo';
    if (!$('#dname').value) $('#dname').value = f.name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ');
    prev();
  });
  $('#fimport').addEventListener('submit', async e => {
    e.preventDefault();
    const p = read(), name = $('#dname').value.trim();
    if (!sum(p.cards)) { $('#dprev').textContent = 'No cards found. Check the list format.'; return; }
    const btn = $('#fimport button.pri'); btn.disabled = true; btn.textContent = 'Importing…';
    let home = $('#dbox').value;
    if (home === '__new') { const l = {kind:'loc', id:uid('l'), type:'deckbox', name:'Deckbox · ' + name, cards:{}}; await put(l); home = l.id; }
    const dp = {}; for (const [n, arr] of Object.entries(p.prints)) { const x = arr.find(y => y.sec === 'main') || arr.find(y => y.sec === 'stick') || arr[0]; dp[n] = {s:x.s, n:x.n, f:!!x.f}; }
    const d = deck ? {...deck, name, cards:p.cards, side:p.side, maybe:p.maybe, stickers:p.stickers, commander:p.commander || (p.cards[deck.commander] ? deck.commander : null), prints:dp, home} : {kind:'deck', id:uid('d'), name, cards:p.cards, side:p.side, maybe:p.maybe, stickers:p.stickers, commander:p.commander, prints:dp, format:p.commander ? 'commander' : (sum(p.cards) >= 98 ? 'commander' : 'modern'), home, made:Date.now()};
    if (!deck && $('#dadd') && $('#dadd').checked) await addDeckToCollection(S.locs[home], p, $('#daddside').checked);
    const before = deck ? {...deck.cards} : null; if (deck && JSON.stringify(before) !== JSON.stringify(d.cards)) d.edited = Date.now();
    await put(d); close(); location.hash = 'deck-' + d.id; render(); enrich();
    if (before) swapSheet(d, before);
  });
}
// Put an imported list's cards into a box, with printings looked up on Scryfall where the list names a set.
async function addDeckToCollection(l, p, withSide){
  const take = {...p.cards}; if (withSide) for (const [n, q] of Object.entries(p.side)) take[n] = (take[n] || 0) + q;
  const want = Object.entries(p.prints).flatMap(([n, arr]) => arr.map(x => ({...x, name:n}))).filter(x => x.s && (withSide || x.sec !== 'side'));
  const found = {};
  const ids = [...new Map(want.map(x => [x.s + '|' + (x.n || x.name), x])).values()];
  for (let i = 0; i < ids.length; i += 75) {
    try { const res = await sf('/cards/collection', {identifiers: ids.slice(i, i + 75).map(x => x.n ? {set:x.s, collector_number:x.n} : {set:x.s, name:x.name})}); await cacheCards(res.data || []); for (const c of res.data || []) { found[c.set + '|' + c.collector_number] = c; found[c.set + '|' + c.name] = c; } } catch(e) {}
  }
  for (const [n, q] of Object.entries(take)) {
    l.cards[n] = (l.cards[n] || 0) + q;
    const pr = (p.prints[n] || []).filter(x => withSide || x.sec !== 'side').map(x => { const c = found[x.s + '|' + (x.n || n)]; return {s:x.s, sn:c ? c.set_name : '', n:x.n || (c ? c.collector_number : ''), f:!!x.f, r:c ? c.rarity : '', c:'near mint', l:'en', p:0, cu:'USD', id:c ? c.id : '', q:x.q}; });
    addPrints(l, n, pr);
  }
  await put(l); toast(sum(take) + ' cards added to ' + l.name);
}
function sNewLoc(){
  sheet('<h2>Add a storage spot</h2><form id="floc"><label class="f" for="lname">Name</label><input type="text" id="lname" required placeholder="e.g. Staples box, Blue binder">' +
    '<label class="f" for="ltype">Kind</label><select id="ltype"><option value="binder">Binder</option><option value="box">Storage box</option><option value="deckbox">Deckbox</option></select>' +
    '<label class="f" for="lcards">Cards in it (optional)</label><textarea id="lcards" placeholder="4 Island&#10;1 Sol Ring"></textarea>' +
    '<div class="btnrow"><button type="button" class="btn" data-act="close">Cancel</button><button class="btn pri">Add</button></div></form>');
  $('#floc').addEventListener('submit', async e => { e.preventDefault(); const l = {kind:'loc', id:uid('l'), type:$('#ltype').value, name:$('#lname').value.trim(), cards:parseList($('#lcards').value).cards}; await put(l); close(); location.hash = 'loc-' + l.id; render(); });
}
function sAddCards(id){
  const l = S.locs[id]; let pick = null, n = 1;
  sheet('<h2>Add cards to ' + esc(l.name) + '</h2><p class="small mut" style="margin:0">New copies you just put in this ' + (l.type === 'deckbox' ? 'deckbox' : l.type) + '. To move a card you already own, use Move instead.</p>' +
    '<form id="fone"><label class="f" for="acname">Card</label><input type="search" id="acname" autocomplete="off" placeholder="Start typing a card name"><div id="acres" class="ac"></div>' +
    '<div class="row" style="margin-top:10px"><div class="step"><button type="button" id="aminus" aria-label="Fewer">−</button><span id="an">1</span><button type="button" id="aplus" aria-label="More">+</button></div><label class="row small" style="gap:6px"><input type="checkbox" id="afoil">Foil</label><button class="btn pri grow" id="aadd" disabled>Add</button></div></form>' +
    '<details style="margin-top:14px"><summary class="small">Or paste a list</summary><form id="fadd"><textarea id="acards" placeholder="1 Rhystic Study&#10;3 Forest"></textarea><div class="btnrow"><button class="btn pri">Add list</button></div></form></details>' +
    '<div class="btnrow"><button type="button" class="btn" data-act="close">Done</button></div>');
  let t = null, seq = 0;
  $('#acname').addEventListener('input', e => {
    clearTimeout(t); pick = null; $('#aadd').disabled = true; const q = e.target.value.trim();
    if (q.length < 2) { $('#acres').innerHTML = ''; return; }
    t = setTimeout(async () => { const my = ++seq; try { const r = await sf('/cards/autocomplete?q=' + encodeURIComponent(q)); if (my !== seq) return; $('#acres').innerHTML = (r.data || []).slice(0, 8).map(n => '<button type="button" data-ac="' + esc(n) + '">' + esc(n) + '</button>').join('') || '<div class="small mut">No card by that name</div>'; } catch(x) { pick = q; $('#aadd').disabled = false; $('#acres').innerHTML = '<div class="small mut">Offline, adding by the name as typed</div>'; } }, 180);
  });
  $('#acres').addEventListener('click', e => { const b = e.target.closest('[data-ac]'); if (!b) return; pick = b.dataset.ac; $('#acname').value = pick; $('#acres').innerHTML = ''; $('#aadd').disabled = false; });
  const upd = d => { n = Math.max(1, Math.min(99, n + d)); $('#an').textContent = n; };
  $('#aminus').onclick = () => upd(-1); $('#aplus').onclick = () => upd(1);
  $('#fone').addEventListener('submit', async e => { e.preventDefault(); if (!pick) return; l.cards[pick] = (l.cards[pick] || 0) + n; if ($('#afoil').checked) addPrints(l, pick, [{s:'', sn:'', n:'', f:true, r:'', c:'', l:'', p:0, cu:'USD', id:'', q:n}]); await put(l); toast(n + '× ' + pick + ' added'); $('#acname').value = ''; pick = null; $('#aadd').disabled = true; upd(-99); render(); enrich(); $('#acname').focus(); });
  $('#fadd').addEventListener('submit', async e => { e.preventDefault(); const c = parseList($('#acards').value).cards; for (const [k, q] of Object.entries(c)) l.cards[k] = (l.cards[k] || 0) + q; await put(l); close(); render(); toast(sum(c) + ' cards added'); enrich(); });
}
function sMove(id, name){
  const l = S.locs[id]; let n = 1; const max = l.cards[name] || 0;
  sheet('<h2>Move ' + esc(name) + '</h2><p class="small mut" style="margin:0">From ' + esc(l.name) + ' (' + max + ' here)</p><form id="fmove"><label class="f">How many</label><div class="step"><button type="button" id="mminus" aria-label="Fewer">−</button><span id="mn">1</span><button type="button" id="mplus" aria-label="More">+</button></div>' +
    '<label class="f" for="mto">To</label><select id="mto">' + locOptions('', x => x.id !== id) + '</select>' +
    '<div class="btnrow"><button type="button" class="btn" data-act="close">Cancel</button><button class="btn pri">Move</button></div></form>');
  const upd = d => { n = Math.max(1, Math.min(max, n + d)); $('#mn').textContent = n; };
  $('#mminus').onclick = () => upd(-1); $('#mplus').onclick = () => upd(1);
  $('#fmove').addEventListener('submit', async e => { e.preventDefault(); const to = $('#mto').value; if (!to) return; await applyMoves([{name, qty:n, from:id, to}]); close(); render(); toast('Moved ' + n + '× to ' + S.locs[to].name); });
}
function sRename(id){
  const l = S.locs[id], dk = deckOfBox(id), n = sum(l.cards);
  const others = locOptions('', x => x.id !== id);
  sheet('<h2>' + esc(l.name) + ' settings</h2><form id="fren"><label class="f" for="rn">Name</label><input type="text" id="rn" required value="' + esc(l.name) + '">' +
    '<label class="f" for="rt">Kind</label><select id="rt"' + (dk ? ' disabled' : '') + '>' + ['binder', 'box', 'deckbox'].map(t => '<option value="' + t + '"' + (t === l.type ? ' selected' : '') + '>' + TYPE_NAME[t] + '</option>').join('') + '</select>' +
    (dk ? '<div class="small mut" style="margin-top:4px">This is the deckbox for ' + esc(dk.name) + '. Delete that deck first to change it.</div>' : '<label class="chk" style="border:0"><input type="checkbox" id="rtray"' + (l.tray ? ' checked' : '') + '><span class="grow">This is my staples tray<span class="small mut" style="display:block">Pull lists take cards from it first. Only one box can be the tray.</span></span></label>') +
    '<div class="btnrow"><button type="button" class="btn" data-act="close">Cancel</button><button class="btn pri">Save</button></div></form>' +
    '<details style="margin-top:22px"><summary style="color:var(--miss)">Delete this ' + TYPE_NAME[l.type].toLowerCase() + '</summary>' +
    (dk ? '<p class="small mut">Delete the deck ' + esc(dk.name) + ' first.</p>' :
      (n ? '<label class="f" for="dto">Its ' + n.toLocaleString() + ' cards</label><select id="dto"><option value="">Choose where they go</option>' + others + '<option value="__gone">Remove them from my collection</option></select>' : '<p class="small mut">It\'s empty, so no cards are lost.</p>') +
      '<div class="btnrow"><button type="button" class="btn" id="delgo" style="color:var(--miss)">Delete</button></div>') + '</details>');
  $('#fren').addEventListener('submit', async e => { e.preventDefault(); l.name = $('#rn').value.trim(); if (!dk) l.type = $('#rt').value; const tr = $('#rtray'); if (tr) { if (tr.checked && l.type !== 'deckbox') { for (const o of Object.values(S.locs)) if (o.tray && o.id !== l.id) { delete o.tray; await put(o); } l.tray = true; } else delete l.tray; } await put(l); close(); render(); toast('Saved'); });
  const go = $('#delgo'); if (!go) return;
  go.onclick = async () => {
    const to = n ? $('#dto').value : '';
    if (n && !to) { toast('Choose where its cards go first'); return; }
    if (to === '__gone' && go.dataset.sure !== '1') { go.dataset.sure = '1'; go.textContent = 'Tap again to remove ' + n.toLocaleString() + ' cards'; return; }
    if (n && to !== '__gone') { const b = S.locs[to]; for (const [c, q] of Object.entries(l.cards)) { b.cards[c] = (b.cards[c] || 0) + q; addPrints(b, c, (l.prints || {})[c]); } await put(b); }
    await drop(l); close(); location.hash = 'boxes'; render(); toast(l.name + ' deleted');
  };
}
function sDeleteDeck(id){
  const d = S.decks[id];
  sConfirm('Delete ' + d.name + '?', 'The deck list is removed. Its cards stay in ' + (S.locs[d.home] ? S.locs[d.home].name : 'their deckbox') + ', which becomes a normal deckbox you can rename, change or delete.', 'Delete deck', async () => { await drop(d); location.hash = 'decks'; });
}
function sConfirm(title, body, label, fn){
  sheet('<h2>' + esc(title) + '</h2><p>' + esc(body) + '</p><div class="btnrow"><button class="btn" data-act="close">Cancel</button><button class="btn pri" id="yes">' + esc(label) + '</button></div>');
  $('#yes').onclick = async () => { await fn(); close(); render(); };
}


/* ---------- ManaBox (and other) CSV collection import ---------- */
function parseCSV(text){
  const rows = []; let row = [], f = '', q = false;
  text = String(text).replace(/^﻿/, '');
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"') { if (text[i + 1] === '"') { f += '"'; i++; } else q = false; } else f += c; }
    else if (c === '"') q = true;
    else if (c === ',') { row.push(f); f = ''; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; row.push(f); rows.push(row); row = []; f = ''; }
    else f += c;
  }
  if (f || row.length) { row.push(f); rows.push(row); }
  return rows.filter(r => r.some(x => x.trim()));
}
function readCollection(text){
  const rows = parseCSV(text); if (rows.length < 2) return null;
  const head = rows[0].map(h => h.trim().toLowerCase());
  const col = (...names) => { for (const n of names) { const i = head.indexOf(n); if (i >= 0) return i; } return -1; };
  const P = {s:col('set code', 'edition', 'set'), sn:col('set name'), n:col('collector number', 'card number'), f:col('foil'), r:col('rarity'), c:col('condition'), l:col('language'), p:col('purchase price', 'price'), cu:col('purchase price currency', 'currency'), id:col('scryfall id')};
  const iName = col('name', 'card name', 'card'), iQty = col('quantity', 'count', 'qty'), iBinder = col('binder name', 'binder', 'folder', 'location'), iType = col('binder type');
  if (iName < 0) return null;
  const groups = {}; let skipped = 0;
  for (const r of rows.slice(1)) {
    const name = (r[iName] || '').trim(); if (!name) continue;
    const qty = iQty >= 0 ? parseInt(r[iQty], 10) || 0 : 1; if (qty <= 0) continue;
    const type = iType >= 0 ? (r[iType] || '').trim().toLowerCase() : '';
    if (type === 'list') { skipped += qty; continue; }
    const g = iBinder >= 0 ? ((r[iBinder] || '').trim() || 'ManaBox collection') : '';
    const k = g + '\u0000' + type;
    const G = groups[k] = groups[k] || {binder:g, type, cards:{}};
    G.cards[name] = (G.cards[name] || 0) + qty;
    const v = k => P[k] >= 0 ? (r[P[k]] || '').trim() : '';
    const pr = {s:v('s').toLowerCase(), sn:v('sn'), n:v('n'), f:/^(foil|etched|true|yes)$/i.test(v('f')), r:v('r'), c:v('c').replace(/_/g, ' '), l:v('l'), p:parseFloat(v('p')) || 0, cu:v('cu') || 'USD', id:v('id'), q:qty};
    if (pr.s || pr.id || pr.p) { G.prints = G.prints || {}; addPrints(G, name, [pr]); }
  }
  return {groups:Object.values(groups), hasBinders:iBinder >= 0, skipped};
}
function sManaBox(){
  sheet('<h2>Import from ManaBox</h2><p class="small mut" style="margin:0">In ManaBox, open your collection, tap the menu, choose <b>Export</b> and pick <b>CSV</b>. Then choose that file here. Other apps\' CSV exports with Name and Quantity columns work too.</p>' +
    '<form id="fmb"><label class="f" for="mbfile">CSV file</label><input type="file" id="mbfile" accept=".csv,text/csv,text/plain">' +
    '<details style="margin-top:8px"><summary class="small">Or paste the CSV text</summary><textarea id="mbtext" placeholder="Binder Name,Binder Type,Name,Set code,...,Quantity,..."></textarea></details>' +
    '<div id="mbprev"></div><div class="btnrow"><button type="button" class="btn" data-act="close">Cancel</button><button class="btn pri" id="mbgo" disabled>Import</button></div></form>');
  let data = null;
  const show = text => {
    data = readCollection(text); const box = $('#mbprev'), go = $('#mbgo');
    if (!data || !data.groups.length) { box.innerHTML = '<div class="note" style="margin-top:12px">' + (text.trim() ? 'This file has no Name column I can read.' : '') + '</div>'; go.disabled = true; return; }
    const total = data.groups.reduce((a, g) => a + sum(g.cards), 0);
    let h = '<div class="card" style="margin-top:12px"><b>' + total.toLocaleString() + ' cards found</b>';
    if (data.hasBinders) h += '<div class="small mut" style="margin-top:6px">Choose what each one is.</div><ul class="list">' + data.groups.map((g, i) => { const ex = Object.values(S.locs).find(x => x.name.toLowerCase() === (g.binder || '').toLowerCase()), t = ex ? ex.type : g.type === 'deck' ? 'deckbox' : 'box'; return '<li><span class="grow">' + esc(g.binder) + '<span class="small mut" style="display:block">' + sum(g.cards).toLocaleString() + ' cards' + (ex ? ' · already in DeckPull' : '') + '</span></span><select class="mbk" data-i="' + i + '" style="width:auto"' + (ex ? ' disabled' : '') + '>' + ['binder', 'box', 'deckbox'].map(k => '<option value="' + k + '"' + (k === t ? ' selected' : '') + '>' + TYPE_NAME[k] + '</option>').join('') + '</select></li>'; }).join('') + '</ul>';
    else h += '<label class="f" for="mbto">Put them in</label><select id="mbto"><option value="__new">A new box called "ManaBox collection"</option>' + locOptions('') + '</select>';
    if (data.skipped) h += '<div class="small mut">Skipped ' + data.skipped + ' cards on ManaBox lists (wishlists aren\'t cards you own).</div>';
    h += '<label class="chk" style="border:0"><input type="checkbox" id="mbreplace"><span class="small">Replace what\'s already in boxes with the same name (use this when re-importing)</span></label></div>';
    box.innerHTML = h; go.disabled = false;
  };
  $('#mbfile').addEventListener('change', e => { const f = e.target.files[0]; if (!f) return; const r = new FileReader(); r.onload = () => show(String(r.result)); r.onerror = () => toast('Could not read that file'); r.readAsText(f); });
  $('#mbtext').addEventListener('input', e => show(e.target.value));
  $('#fmb').addEventListener('submit', async e => {
    e.preventDefault(); if (!data) return; $('#mbgo').disabled = true;
    const replace = $('#mbreplace') && $('#mbreplace').checked; let n = 0, made = 0, first = null;
    const groups = data.hasBinders ? data.groups : [{binder: '', type: '', cards: {}, prints: {}}].map(G => { for (const g of data.groups) for (const [c, q] of Object.entries(g.cards)) { G.cards[c] = (G.cards[c] || 0) + q; addPrints(G, c, (g.prints || {})[c]); } return G; });
    for (const [gi, g] of groups.entries()) {
      let l; const kindSel = document.querySelector('.mbk[data-i="' + gi + '"]');
      if (!data.hasBinders && $('#mbto').value !== '__new') l = S.locs[$('#mbto').value];
      const name = g.binder || 'ManaBox collection';
      if (!l) l = Object.values(S.locs).find(x => x.name.toLowerCase() === name.toLowerCase());
      if (!l) { l = {kind:'loc', id:uid('l'), type: kindSel ? kindSel.value : g.type === 'deck' ? 'deckbox' : 'box', name, cards:{}}; made++; }
      else if (replace) { l.cards = {}; l.prints = {}; }
      for (const [c, q] of Object.entries(g.cards)) { l.cards[c] = (l.cards[c] || 0) + q; n += q; addPrints(l, c, (g.prints || {})[c]); }
      if (JSON.stringify(l).length > 250000) { toast(name + ' is too big for one box, split it in ManaBox'); continue; }
      await put(l); first = first || l.id;
    }
    close(); location.hash = made === 1 && first ? 'loc-' + first : 'boxes'; render(); enrich(); toast(n.toLocaleString() + ' cards imported' + (made ? ' into ' + made + ' new box' + (made === 1 ? '' : 'es') : ''));
  });
}

/* ---------- example collection ---------- */
async function loadSample(){
  const L = (name, type, list) => ({kind:'loc', id:uid('l'), type, name, cards:parseList(list).cards});
  const atraxa = `Commander\n1 Atraxa, Praetors' Voice\nDeck\n1 Sol Ring\n1 Arcane Signet\n1 Command Tower\n1 Swords to Plowshares\n1 Swiftfoot Boots\n1 Cultivate\n1 Doubling Season\n1 Deepglow Skate\n1 Inexorable Tide\n1 Evolution Sage\n1 Flux Channeler\n1 Karn's Bastion\n1 Hardened Scales\n1 Corpsejack Menace\n1 Vorinclex, Monstrous Raider\n1 Tezzeret's Gambit\n1 Proliferate Vial\n1 Counterspell\n1 Path to Exile\n1 Exotic Orchard\n4 Forest\n4 Island\n3 Plains\n3 Swamp`;
  const krenko = `Commander\n1 Krenko, Mob Boss\nDeck\n1 Sol Ring\n1 Arcane Signet\n1 Command Tower\n1 Lightning Greaves\n1 Goblin Chieftain\n1 Goblin Warchief\n1 Skirk Prospector\n1 Impact Tremors\n1 Purphoros, God of the Forge\n1 Goblin Matron\n1 Siege-Gang Commander\n1 Beetleback Chief\n1 Shared Animosity\n1 Chaos Warp\n1 Blasphemous Act\n1 Goblin Bombardment\n12 Mountain`;
  const staples = L('Staples box', 'box', `1 Arcane Signet\n1 Command Tower\n1 Swords to Plowshares\n1 Path to Exile\n1 Counterspell\n1 Swiftfoot Boots\n2 Cultivate\n1 Chaos Warp\n1 Exotic Orchard\n1 Rhystic Study\n1 Cyclonic Rift`);
  const lands = L('Basic lands box', 'box', `20 Forest\n20 Island\n20 Plains\n20 Swamp\n20 Mountain\n1 Karn's Bastion`);
  const binder = L('Trade binder', 'binder', `1 Hardened Scales\n1 Corpsejack Menace\n1 Vorinclex, Monstrous Raider\n1 Evolution Sage\n1 Goblin Bombardment\n1 The Great Henge`);
  const kbox = L('Deckbox · Krenko', 'deckbox', krenko.replace('1 Goblin Bombardment\n', ''));
  const abox = L('Deckbox · Atraxa', 'deckbox', `1 Atraxa, Praetors' Voice\n1 Deepglow Skate\n1 Inexorable Tide\n1 Flux Channeler\n1 Tezzeret's Gambit\n1 Proliferate Vial\n4 Forest\n4 Island\n3 Plains\n3 Swamp\n1 Goblin Matron`);
  const P = t => parseList(t);
  const da = {kind:'deck', id:uid('d'), name:'Atraxa Counters', cards:P(atraxa).cards, commander:P(atraxa).commander, home:abox.id, made:Date.now()};
  const dk = {kind:'deck', id:uid('d'), name:'Krenko Goblins', cards:P(krenko).cards, commander:P(krenko).commander, home:kbox.id, made:Date.now()};
  for (const x of [staples, lands, binder, kbox, abox, da, dk]) await put(x);
  location.hash = 'decks'; render(); toast('Example collection loaded'); enrich();
}

async function saveLabels(){
  const locs = Object.values(S.locs); const cols = 3, w = 220, h = 260;
  const parts = locs.map((l, i) => { const x = (i % cols) * w, y = Math.floor(i / cols) * h; const q = qrcode(0, 'M'); q.addData(linkFor(l.id)); q.make(); const n = q.getModuleCount(), c = 180 / n; let r = ''; for (let a = 0; a < n; a++) for (let b = 0; b < n; b++) if (q.isDark(a, b)) r += 'M' + (x + 20 + b * c).toFixed(2) + ' ' + (y + 15 + a * c).toFixed(2) + 'h' + c.toFixed(2) + 'v' + c.toFixed(2) + 'h-' + c.toFixed(2) + 'z'; return '<rect x="' + (x + 5) + '" y="' + (y + 5) + '" width="' + (w - 10) + '" height="' + (h - 10) + '" rx="12" fill="#fff" stroke="#999"/><path d="' + r + '" fill="#000"/><text x="' + (x + w / 2) + '" y="' + (y + 222) + '" font-family="sans-serif" font-size="15" font-weight="700" text-anchor="middle">' + esc(l.name) + '</text>'; });
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="' + cols * w + '" height="' + Math.ceil(locs.length / cols) * h + '">' + parts.join('') + '</svg>';
  download('deckpull-labels.svg', svg, 'image/svg+xml');
}

/* ---------- files: download, backup, restore ---------- */
function download(name, text, type){
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([text], {type})); a.download = name;
  document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
}
function backup(){ download('deckpull-backup-' + new Date().toISOString().slice(0, 10) + '.json', JSON.stringify({app:'deckpull', version:1, saved:new Date().toISOString(), docs:[...Object.values(S.locs), ...Object.values(S.decks), S.meta, S.want]}), 'application/json'); }
async function restore(file){
  try {
    const j = JSON.parse(await file.text()); if (j.app !== 'deckpull' || !Array.isArray(j.docs)) throw 0;
    sConfirm('Restore this backup?', 'It replaces everything on this phone with ' + j.docs.length + ' boxes and decks from ' + String(j.saved || '').slice(0, 10) + '.', 'Restore', async () => { const keep = new Set(j.docs.map(d => d.id)); for (const x of [...Object.values(S.locs), ...Object.values(S.decks)]) if (!keep.has(x.id)) await drop(x); await IDB.clear('docs'); absorb([]); for (const d of j.docs) await put(d); location.hash = 'boxes'; enrich(); });
  } catch(e) { toast('That isn\'t a DeckPull backup file'); }
}

/* ---------- scan a box label with the camera ---------- */
let scan = null;
function vScan(){
  header('Scan a box');
  setTimeout(startScan, 0);
  return '<div class="scanbox"><video id="cam" playsinline muted></video><div class="aim"></div></div><p id="scanmsg" class="mut" style="text-align:center">Point the camera at a DeckPull label.</p>' +
    '<p class="small mut" style="text-align:center">Your phone\'s own camera app can scan the labels too.</p>';
}
async function startScan(){
  if (scan || !$('#cam')) return;
  const msg = t => { const m = $('#scanmsg'); if (m) m.textContent = t; };
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) { msg('This browser can\'t open the camera. Use your phone\'s camera app on the label.'); return; }
  scan = {stop:false};
  try {
    const stream = await navigator.mediaDevices.getUserMedia({video:{facingMode:'environment'}, audio:false});
    scan.stream = stream; if (scan.stop) return stopScan();
    const v = $('#cam'); v.srcObject = stream; await v.play();
    let detect;
    if ('BarcodeDetector' in window) { const bd = new BarcodeDetector({formats:['qr_code']}); detect = async () => { const r = await bd.detect(v); return r[0] && r[0].rawValue; }; }
    else {
      if (!window.jsQR) await new Promise((ok, no) => { const sc = document.createElement('script'); sc.src = 'vendor/jsQR.js'; sc.onload = ok; sc.onerror = no; document.head.appendChild(sc); });
      const cv = document.createElement('canvas'), cx = cv.getContext('2d', {willReadFrequently:true});
      detect = async () => { const w = v.videoWidth, h = v.videoHeight; if (!w) return null; const k = Math.min(1, 640 / w); cv.width = w * k; cv.height = h * k; cx.drawImage(v, 0, 0, cv.width, cv.height); const r = jsQR(cx.getImageData(0, 0, cv.width, cv.height).data, cv.width, cv.height); return r && r.data; };
    }
    const loop = async () => {
      if (!scan || scan.stop) return;
      try { const t = await detect(); if (t) { const m = String(t).match(/#(loc-[a-z0-9]+)/i); if (m && S.locs[m[1].slice(4)]) { stopScan(); location.hash = m[1]; return; } msg(m ? 'That box isn\'t on this phone.' : 'That QR code isn\'t a DeckPull label.'); } } catch(e) {}
      setTimeout(loop, 250);
    };
    loop();
  } catch(e) { msg('Camera blocked. Allow camera access for this site, or use your phone\'s camera app.'); scan = null; }
}
function stopScan(){ if (!scan) return; scan.stop = true; if (scan.stream) scan.stream.getTracks().forEach(t => t.stop()); scan = null; }

/* ---------- events ---------- */
document.addEventListener('click', async e => {
  const g = e.target.closest('[data-go]'); if (g) { location.hash = g.dataset.go; return; }
  const a = e.target.closest('[data-act]'); if (!a) return;
  if (a.dataset.act === 'close' && e.target !== a && a.classList.contains('sheet')) return;
  const id = a.dataset.id;
  switch (a.dataset.act) {
    case 'close': close(); break;
    case 'sample': a.disabled = true; await loadSample(); break;
    case 'import': sImport(); break;
    case 'editdeck': sImport(S.decks[id]); break;
    case 'newloc': sNewLoc(); break;
    case 'manabox': sManaBox(); break;
    case 'addcards': sAddCards(id); break;
    case 'move': sMove(id, a.dataset.name); break;
    case 'card': sCard(id, a.dataset.name); break;
    case 'cardinfo': sCard(null, a.dataset.name); break;
    case 'prices': toast('Refreshing prices from Scryfall'); enrich(true); loadCK(true); break;
    case 'backup': backup(); break;
    case 'rename': sRename(id); break;
    case 'deldeck': sDeleteDeck(id); break;
    case 'wipe': sConfirm('Clear everything?', (Sync.on() ? 'Every box, binder, deckbox and deck is removed from this device and your synced account.' : 'Every box, binder, deckbox and deck is removed from this phone.') + ' Save a backup first if you might want it back.', 'Clear everything', async () => { for (const x of [...Object.values(S.locs), ...Object.values(S.decks)]) await drop(x); location.hash = 'decks'; }); break;
    case 'dlabels': saveLabels(); break;
    case 'confirm': {
      const d = S.decks[id], moves = pullMoves(d); if (!moves.length) return;
      a.disabled = true; await applyMoves(moves);
      lastUndo = moves.map(m => ({name:m.name, qty:m.qty, from:m.to, to:m.from}));
      d.log = [...(d.log || []).slice(-9), {at:Date.now(), moved:moves.reduce((s, m) => s + m.qty, 0)}]; await put(d);
      picks = {}; render(); toast('Done. ' + moves.reduce((s, m) => s + m.qty, 0) + ' cards moved, boxes updated');
      break;
    }
    default: if (ACTIONS[a.dataset.act]) await ACTIONS[a.dataset.act](id, a, e); break;
    case 'tickall': { const d = S.decks[id], p = plan(d); p.pulls.forEach((x, i) => picks['p' + i + x.name] = true); p.back.forEach((x, i) => picks['b' + i + x.name] = true); render(); break; }
    case 'undo': if (lastUndo) { await applyMoves(lastUndo); lastUndo = null; render(); toast('Swap undone'); } break;
  }
});
document.addEventListener('change', e => {
  if (e.target.id === 'restore' && e.target.files[0]) { restore(e.target.files[0]); e.target.value = ''; return; }
  const k = e.target.dataset && e.target.dataset.pick; if (k === undefined) return;
  picks[k] = e.target.checked; e.target.closest('.chk').classList.toggle('done', e.target.checked); pullProgress();
  $('#confirm').innerHTML = route.startsWith('night') ? nightBar() : confirmBtn(route.slice(5));
});
document.addEventListener('input', e => {
  if (e.target.id === 'findq') $('#findres').innerHTML = findRows(e.target.value);
  if (e.target.id === 'boxsort' || e.target.id === 'cardsort') { S.meta[e.target.id === 'boxsort' ? 'boxSort' : 'cardSort'] = e.target.value; put(S.meta); if (e.target.id === 'cardsort') { const l = S.locs[route.slice(4)], q = $('#locq'); if (l) $('#loclist').innerHTML = locRows(l, q ? q.value : ''); } else render(); return; }
  if (e.target.id === 'locq') { const l = S.locs[route.slice(4)]; if (l) $('#loclist').innerHTML = locRows(l, e.target.value); }
});
document.addEventListener('keydown', e => { if (e.key === 'Escape') close(); });
