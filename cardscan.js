/* ---------- card scanner: read the name and set/number off a card with the camera ---------- */
let scanMode = 'cards', cardScan = null, ocr = null, scanDest = '', scanFoil = false, scanAuto = false, scanned = [];

ROUTES.scan = () => {
  if (scanMode === 'labels') { const h = vScan(); return modeBar() + h; }
  header('Scan cards');
  if (!scanDest || !S.locs[scanDest]) scanDest = (Object.values(S.locs).find(l => l.type !== 'deckbox') || Object.values(S.locs)[0] || {}).id || '';
  setTimeout(startCardScan, 0);
  // Laid out to fit the phone screen with no scrolling (body.scanning): the camera takes whatever height is left,
  // and the found card sits in a fixed slot under it, above the tab bar.
  const nSaved = scanned.reduce((a, x) => a + x.q, 0);
  return '<div class="scanwrap"><div class="row" style="gap:8px">' + modeBar() + (nSaved ? '<button class="btn" style="min-height:40px;padding:0 12px" data-act="scsaved">' + nSaved + ' saved</button><button class="btn pri" style="min-height:40px;padding:0 14px" data-act="scdone">Done</button>' : '') + '</div>' +
    '<div class="row" style="gap:8px"><select id="scdest" aria-label="Add scanned cards to" style="flex:1;min-width:0">' + (Object.keys(S.locs).length ? locOptions(scanDest) : '<option value="">Add a box first</option>') + '</select><label class="row small" style="gap:6px"><input type="checkbox" id="scfoil"' + (scanFoil ? ' checked' : '') + '>Foil</label><label class="row small" style="gap:6px"><input type="checkbox" id="scauto"' + (scanAuto ? ' checked' : '') + '>Auto</label><button class="btn" style="min-height:40px;padding:0 12px" data-act="sctype" aria-label="Type a card name">Type</button></div>' +
    '<div class="scanarea"><div class="scanbox card-scan"><video id="cam" playsinline muted autoplay></video><div class="cardguide"><i class="tband"></i><i class="bband"></i></div><p id="scanmsg">' + (cardScan ? 'Fit the card inside the frame' : 'Starting camera…') + '</p></div></div>' +
    '<div id="scanhit">' + (hit && !scanAuto ? hitHtml(hit) : '') + '</div></div>';
};
ACTIONS.sctype = () => {
  sheet('<h2>Type the card name</h2><form id="scman" style="margin:0"><input type="search" id="scmanq" autocomplete="off" placeholder="Card name"><div id="scmanres" class="ac" style="position:static"></div></form><div class="btnrow"><button class="btn" data-act="close">Cancel</button></div>');
  setTimeout(() => { const q = $('#scmanq'); if (q) q.focus(); }, 50);
};
ACTIONS.scsaved = () => {
  if (!scanned.length) { close(); return; }
  sheet('<h2>Saved this session</h2><p class="small mut">Each card was saved to its box when you added it.</p><ul class="list">' + scanned.slice().reverse().slice(0, 60).map((x, i) => '<li>' + thumb(x.c, 30) + '<span class="grow">' + esc(x.c.name) + '<span class="small mut" style="display:block">' + esc(x.c.set.toUpperCase() + ' #' + x.c.cn + (x.f ? ' · foil' : '') + ' → ' + (S.locs[x.to] ? S.locs[x.to].name : '')) + '</span></span><button class="btn" style="min-height:34px;padding:0 10px" data-act="scundo" data-i="' + (scanned.length - 1 - i) + '">Undo</button></li>').join('') + '</ul><div class="btnrow"><button class="btn" data-act="close">Close</button></div>');
};
function modeBar(){ return '<div class="seg"><button class="' + (scanMode === 'cards' ? 'on' : '') + '" data-act="scmode" data-m="cards">Add cards</button><button class="' + (scanMode === 'labels' ? 'on' : '') + '" data-act="scmode" data-m="labels">Box labels</button><button data-go="sorter">Sorter</button></div>'; }
ACTIONS.scmode = (id, a) => { stopCardScan(); stopScan(); scanMode = a.dataset.m; render(); };

async function getOcr(msg){
  if (ocr) return ocr;
  if (!window.Tesseract) await new Promise((ok, no) => { const s = document.createElement('script'); s.src = 'vendor/tesseract/tesseract.min.js'; s.onload = ok; s.onerror = no; document.head.appendChild(s); });
  msg('Loading the card reader (first time only, about 7 MB)…');
  const base = new URL('vendor/tesseract/', location.href).href;
  ocr = await Tesseract.createWorker('eng', 1, {workerPath:base + 'worker.min.js', corePath:base, langPath:base + 'lang', gzip:true, cacheMethod:'write'});
  return ocr;
}

/* crop a region given in card-relative fractions, from the guide box drawn over the video */
function grab(v, box, rx, ry, rw, rh, scale){
  const vw = v.videoWidth, vh = v.videoHeight, ew = v.clientWidth, eh = v.clientHeight;
  const k = Math.max(ew / vw, eh / vh), ox = (vw * k - ew) / 2, oy = (vh * k - eh) / 2;
  const gx = (box.x + rx * box.w + ox) / k, gy = (box.y + ry * box.h + oy) / k, gw = rw * box.w / k, gh = rh * box.h / k;
  const cv = document.createElement('canvas'); cv.width = Math.round(gw * scale); cv.height = Math.round(gh * scale);
  const cx = cv.getContext('2d', {willReadFrequently:true}); cx.filter = 'grayscale(1) contrast(1.6)'; cx.drawImage(v, gx, gy, gw, gh, 0, 0, cv.width, cv.height);
  return cv;
}
function guideBox(v){
  const g = $('.cardguide'); if (!g) return null; const a = g.getBoundingClientRect(), b = v.getBoundingClientRect();
  return {x:a.left - b.left, y:a.top - b.top, w:a.width, h:a.height};
}
function parseBottom(t){
  t = t.toUpperCase().replace(/[|]/g, 'I');
  const lang = t.match(/\b([A-Z0-9]{3,5})\s*[^A-Z0-9\s]{0,3}\s*(EN|DE|FR|IT|ES|JA|JP|PT|KO|RU|ZHS|ZHT|PH)\b/);
  const num = t.match(/\b0*(\d{1,4})\s*\/\s*\d{2,4}\b/) || t.match(/\b[CURMLSTP]\s+0*(\d{1,4})\b/) || t.match(/\b0*(\d{1,4})\s+[CURMLSTP]\b/) || t.match(/\b0*(\d{2,4})\b/);
  return lang && num ? {set:lang[1].toLowerCase(), cn:String(+num[1])} : null;
}
const cleanTitle = t => t.replace(/[^A-Za-z0-9',\- ]/g, ' ').replace(/\s+/g, ' ').trim();
/* Older frames have no set code or number at the bottom, so the card is found from its title line alone. OCR misreads
   letters, so the text is matched against every card name (Scryfall's catalog, cached for a week) by edit distance
   instead of asking Scryfall's fuzzy search, which gives up on a couple of wrong letters. */
let NAMES = null, namesBusy = null;
async function loadNames(){
  if (NAMES) return NAMES; if (namesBusy) return namesBusy;
  namesBusy = (async () => {
    let rec = null; try { rec = (await IDB.all('cards')).find(x => x.k === 'names'); } catch(e) {}
    let list = rec && rec.v && Date.now() - rec.v.at < 7 * DAY ? rec.v.list : null;
    if (!list) { try { const r = await sf('/catalog/card-names'); list = r.data || []; IDB.putMany('cards', [{k:'names', v:{at:Date.now(), list}}]).catch(() => {}); } catch(e) { list = rec && rec.v ? rec.v.list : []; } }
    NAMES = list.map(n => { const f = n.split(' // ')[0].toLowerCase(); return {n, f, k:f.replace(/[^a-z0-9]/g, '')}; });
    namesBusy = null; return NAMES;
  })();
  return namesBusy;
}
function editDist(a, b, max){
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let prev = new Uint16Array(b.length + 1), cur = new Uint16Array(b.length + 1);
  for (let j = 0; j <= b.length; j++) prev[j] = j;
  for (let i = 1; i <= a.length; i++) {
    cur[0] = i; let lo = cur[0];
    for (let j = 1; j <= b.length; j++) { const c = a.charCodeAt(i - 1) === b.charCodeAt(j - 1) ? 0 : 1; cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + c); if (cur[j] < lo) lo = cur[j]; }
    if (lo > max) return max + 1; [prev, cur] = [cur, prev];
  }
  return prev[b.length];
}
// The closest card name to what the camera read, or null when nothing is close enough to trust.
function bestName(text){
  const t = String(text || '').toLowerCase().replace(/[^a-z0-9]/g, ''); if (t.length < 4 || !NAMES) return null;
  const max = Math.max(1, Math.floor(t.length * 0.28));
  let best = null, bd = max + 1;
  for (const x of NAMES) {
    let d = editDist(t, x.k, Math.min(max, bd));
    // the title can be cut short by the frame or the mana cost: also compare with the start of the name
    if (d > max && x.k.length > t.length + 2) { const p = editDist(t, x.k.slice(0, t.length), Math.min(max, bd)); if (p + 1 < d) d = p + 1; }
    if (d < bd || (d === bd && best && x.k.length < best.k.length)) { bd = d; best = x; if (!d) break; }
  }
  return best && bd <= max ? best.n : null;
}
const rawByName = new Map();
// A set and number read off the bottom only counts when the title line reads as that card's name too: glare or a
// smudge can turn "ONE 214" into another set's card (a Myr Convert once came back as a Marvel card).
function titleAgrees(title, name){
  const t = String(title || '').toLowerCase().replace(/[^a-z0-9]/g, ''), k = String(name).split(' // ')[0].toLowerCase().replace(/[^a-z0-9]/g, '');
  if (t.length < 4) return false;
  const max = Math.max(1, Math.floor(Math.min(t.length, k.length) * 0.3));
  return editDist(t, k, max) <= max || (t.length < k.length && editDist(t, k.slice(0, t.length), max) <= max);
}
async function identify(title, bottom){
  const b = parseBottom(bottom);
  if (b) { try { const c = await sf('/cards/' + b.set + '/' + b.cn); if (c && c.object === 'card' && titleAgrees(title, c.name)) return c; } catch(e) {} }
  const tt = cleanTitle(title); if (tt.length < 4) return null;
  await loadNames();
  const nm = bestName(tt);
  if (nm) {
    if (rawByName.has(nm)) return {...rawByName.get(nm), _guess:true};
    try { const c = await sf('/cards/named?exact=' + encodeURIComponent(nm)); if (c && c.object === 'card') { rawByName.set(nm, c); return {...c, _guess:true}; } } catch(e) {}
  }
  if (!NAMES || !NAMES.length) try { const c = await sf('/cards/named?fuzzy=' + encodeURIComponent(tt)); if (c && c.object === 'card') return {...c, _guess:true}; } catch(e) {}
  return null;
}
async function scanText(v){
  const box = guideBox(v); if (!box || !v.videoWidth) return null;
  const top = grab(v, box, .05, .035, .74, .075, 2.2), bot = grab(v, box, .03, .895, .55, .085, 2.4);
  await ocr.setParameters({tessedit_pageseg_mode:'7'}); const a = await ocr.recognize(top);
  await ocr.setParameters({tessedit_pageseg_mode:'6'}); const b = await ocr.recognize(bot);
  return {title:a.data.text || '', bottom:b.data.text || ''};
}
async function startCardScan(){
  if (!$('#cam') || (scanMode !== 'cards' && !location.hash.startsWith('#return'))) return;
  if (cardScan) {
    // A re-render (sync, prices) drew a fresh <video>. Put the live one back instead of re-attaching the stream:
    // iPhone Safari often leaves a re-attached stream black until the page is reloaded.
    const v = $('#cam');
    if (cardScan.video && v !== cardScan.video) { v.replaceWith(cardScan.video); cardScan.video.play().catch(() => {}); }
    else if (cardScan.stream && v.srcObject !== cardScan.stream) { v.srcObject = cardScan.stream; v.play().catch(() => {}); }
    return;
  }
  const msg = t => { const m = $('#scanmsg'); if (m) m.textContent = t; };
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) { msg('This browser can\'t open the camera. Type the name below instead.'); return; }
  cardScan = {stop:false, last:'', lastId:'', seen:0};
  try {
    const stream = await navigator.mediaDevices.getUserMedia({video:{facingMode:'environment', width:{ideal:1920}, height:{ideal:1080}, focusMode:'continuous'}, audio:false});
    cardScan.stream = stream; if (cardScan.stop) return stopCardScan();
    const v = $('#cam'); v.srcObject = stream; cardScan.video = v; await v.play();
    loadNames(); await getOcr(msg); msg('Fit the card inside the frame. Tilt it if there\'s glare.');
    const loop = async () => {
      if (!cardScan || cardScan.stop || !$('#cam')) return;
      try {
        const t = await scanText($('#cam'));
        if (t && (cleanTitle(t.title).length >= 4 || parseBottom(t.bottom))) {
          const key = cleanTitle(t.title).toLowerCase() + '|' + JSON.stringify(parseBottom(t.bottom));
          if (key !== cardScan.last) { cardScan.last = key; cardScan.res = await identify(t.title, t.bottom); }
          const c = cardScan.res;
          if (c) { if (cardScan.cand === c.id) cardScan.hits++; else { cardScan.cand = c.id; cardScan.hits = 1; } if (cardScan.hits >= 2) showHit(c); }
        }
      } catch(e) {}
      setTimeout(loop, 350);
    };
    loop();
  } catch(e) { msg('Camera blocked. Allow camera access for this site in Settings, or type the name below.'); cardScan = null; }
}
function stopCardScan(){ if (!cardScan) return; cardScan.stop = true; if (cardScan.stream) cardScan.stream.getTracks().forEach(t => t.stop()); cardScan = null; }
let hit = null;
// The card the camera found, waiting for Add. Kept in 'hit' and drawn by the route, so a sync or price refresh
// re-rendering the page doesn't wipe it before it's added.
function hitHtml(c){
  const to = S.locs[scanDest];
  return '<div class="card hit"><div class="row">' + thumb(c, 56) + '<div class="grow"><b>' + esc(c.name) + '</b><div class="small mut">' + esc(c.set_name + ' · #' + c.cn) + (scanFoil ? ' · foil' : '') + (marketOf(c, scanFoil) ? ' · ' + usd(marketOf(c, scanFoil)) : '') + '</div>' + (c.guess ? '<div class="small" style="margin-top:4px;color:var(--miss)">Found by name. This card doesn\'t show its set, so check the printing.</div><button class="btn" style="min-height:34px;padding:0 10px;margin-top:6px" data-act="scprint">Choose printing</button>' : '<button class="small" style="background:none;border:0;padding:4px 0;color:inherit;text-decoration:underline;cursor:pointer" data-act="scprint">Wrong printing?</button>') + '</div></div>' +
    '<div class="row" style="gap:8px;margin-top:8px"><button class="btn pri grow" data-act="scadd">' + (to ? 'Add to ' + esc(to.name) : 'Choose a box first') + '</button><button class="btn" data-act="scskip">Skip</button></div><div class="small mut" style="margin-top:6px">Not saved until you tap Add.</div></div>';
}
function showHit(raw){
  const c = slim(raw); c.guess = !!raw._guess; delete raw._guess; cacheCards([raw]);
  if (cardScan && c.id === cardScan.lastId && Date.now() - cardScan.seen < 5000) return;
  if (cardScan) { cardScan.lastId = c.id; cardScan.seen = Date.now(); }
  if (window.scanHook && location.hash.startsWith('#return')) { window.scanHook(c); return; }   // After the game (return.js)
  hit = c;
  if (scanAuto && scanDest && !c.guess) { addScanned(c); return; }
  const box = $('#scanhit'); if (!box) return;
  box.innerHTML = hitHtml(c);
  if (navigator.vibrate) navigator.vibrate(30);
}
async function addScanned(c){
  const l = S.locs[scanDest]; if (!l) { toast('Choose a box to add to'); return; }
  l.cards[c.name] = (l.cards[c.name] || 0) + 1;
  addPrints(l, c.name, [{s:c.set, sn:c.set_name, n:c.cn, f:scanFoil, r:c.rarity, c:'near mint', l:'en', p:0, cu:'USD', id:c.id, q:1}]);
  await put(l); scanned.push({c, to:l.id, f:scanFoil, q:1}); toast('Saved ' + c.name + ' to ' + l.name);
  if (hit && hit.id === c.id) hit = null; render();
}
ACTIONS.scadd = () => { if (hit) addScanned(hit); };
ACTIONS.scskip = () => { hit = null; if (cardScan) { cardScan.last = ''; } const b = $('#scanhit'); if (b) b.innerHTML = ''; };
ACTIONS.scdone = () => {
  const n = scanned.reduce((a, x) => a + x.q, 0), to = [...new Set(scanned.map(x => x.to))].filter(id => S.locs[id]), last = to[to.length - 1];
  stopCardScan(); scanned = []; hit = null;
  toast(n + ' card' + (n === 1 ? '' : 's') + ' saved to ' + to.map(id => S.locs[id].name).join(', '));
  location.hash = last ? 'loc-' + last : 'boxes';
};
ACTIONS.scundo = async (id, a) => {
  const x = scanned[+a.dataset.i]; if (!x) return; const l = S.locs[x.to];
  if (l && l.cards[x.c.name]) { l.cards[x.c.name]--; if (!l.cards[x.c.name]) delete l.cards[x.c.name]; const arr = (l.prints || {})[x.c.name] || []; const p = arr.find(y => y.id === x.c.id && !!y.f === !!x.f); if (p) { p.q--; if (!p.q) arr.splice(arr.indexOf(p), 1); } await put(l); }
  scanned.splice(+a.dataset.i, 1); render(); if ($('#sheet .sheet')) ACTIONS.scsaved();
};
ACTIONS.scprint = async () => {
  if (!hit) return; const name = hit.name;
  let list = []; try { const r = await sf('/cards/search?q=' + encodeURIComponent('!"' + name + '"') + '&unique=prints&order=released'); list = r.data || []; } catch(e) {}
  sheet('<h2>Which printing?</h2><div class="prints">' + list.map(raw => { const c = slim(raw); return '<button data-act="scpick" data-raw="' + esc(JSON.stringify(raw.id)) + '">' + thumb(c, 70) + '<span class="small">' + esc(c.set.toUpperCase() + ' #' + c.cn) + '</span></button>'; }).join('') + '</div><div class="btnrow"><button class="btn" data-act="close">Cancel</button></div>');
  window._prints = list;
};
ACTIONS.scpick = (id, a) => { const pid = JSON.parse(a.dataset.raw), raw = (window._prints || []).find(x => x.id === pid); close(); if (raw) { if (cardScan) cardScan.lastId = ''; showHit(raw); if (hit) hit.guess = false; const b = $('#scanhit'); if (b && hit) b.innerHTML = hitHtml(hit); } };
document.addEventListener('change', e => {
  if (e.target.id === 'scdest') scanDest = e.target.value;
  if (e.target.id === 'scfoil') scanFoil = e.target.checked;
  if ((e.target.id === 'scdest' || e.target.id === 'scfoil') && hit && $('#scanhit')) $('#scanhit').innerHTML = hitHtml(hit);
  if (e.target.id === 'scauto') scanAuto = e.target.checked;
});
let scmT = null;
document.addEventListener('input', e => {
  if (e.target.id !== 'scmanq') return;
  clearTimeout(scmT); const q = e.target.value.trim(), box = $('#scmanres'); if (q.length < 2) { box.innerHTML = ''; return; }
  scmT = setTimeout(async () => { try { const r = await sf('/cards/autocomplete?q=' + encodeURIComponent(q)); box.innerHTML = (r.data || []).slice(0, 6).map(n => '<button type="button" data-act="scname" data-name="' + esc(n) + '">' + esc(n) + '</button>').join(''); } catch(x) {} }, 180);
});
document.addEventListener('submit', e => { if (e.target.id === 'scman') e.preventDefault(); });
ACTIONS.scname = async (id, a) => { try { const c = await sf('/cards/named?exact=' + encodeURIComponent(a.dataset.name)); close(); if (cardScan) cardScan.lastId = ''; showHit(c); } catch(e) { toast('Could not load that card'); } };
