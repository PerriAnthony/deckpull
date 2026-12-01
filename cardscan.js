/* ---------- card scanner: read the name and set/number off a card with the camera ---------- */
let scanMode = 'cards', cardScan = null, ocr = null, scanDest = '', scanFoil = false, scanAuto = false, scanned = [];

ROUTES.scan = () => {
  if (scanMode === 'labels') { const h = vScan(); return modeBar() + h; }
  header('Scan cards');
  if (!scanDest || !S.locs[scanDest]) scanDest = (Object.values(S.locs).find(l => l.type !== 'deckbox') || Object.values(S.locs)[0] || {}).id || '';
  setTimeout(startCardScan, 0);
  return modeBar() +
    '<div class="row" style="gap:8px;margin-bottom:8px"><select id="scdest" aria-label="Add scanned cards to" style="flex:1">' + (Object.keys(S.locs).length ? locOptions(scanDest) : '<option value="">Add a box first</option>') + '</select><label class="row small" style="gap:6px"><input type="checkbox" id="scfoil"' + (scanFoil ? ' checked' : '') + '>Foil</label><label class="row small" style="gap:6px"><input type="checkbox" id="scauto"' + (scanAuto ? ' checked' : '') + '>Auto add</label></div>' +
    '<div class="scanbox card-scan"><video id="cam" playsinline muted></video><div class="cardguide"><i class="tband"></i><i class="bband"></i></div></div>' +
    '<p id="scanmsg" class="mut small" style="text-align:center;margin:8px 0">Starting camera…</p><div id="scanhit"></div>' +
    '<form id="scman" class="card" style="padding:10px 12px"><input type="search" id="scmanq" autocomplete="off" placeholder="Can\'t scan it? Type the name"><div id="scmanres" class="ac"></div></form>' +
    (scanned.length ? '<div class="sec">Added this session (' + scanned.reduce((a, x) => a + x.q, 0) + ')</div><div class="card"><ul class="list">' + scanned.slice().reverse().slice(0, 30).map((x, i) => '<li>' + thumb(x.c, 30) + '<span class="grow">' + esc(x.c.name) + '<span class="small mut" style="display:block">' + esc(x.c.set.toUpperCase() + ' #' + x.c.cn + (x.f ? ' · foil' : '') + ' → ' + (S.locs[x.to] ? S.locs[x.to].name : '')) + '</span></span><button class="btn" style="min-height:34px;padding:0 10px" data-act="scundo" data-i="' + (scanned.length - 1 - i) + '">Undo</button></li>').join('') + '</ul></div>' : '');
};
function modeBar(){ return '<div class="seg"><button class="' + (scanMode === 'cards' ? 'on' : '') + '" data-act="scmode" data-m="cards">Add cards</button><button class="' + (scanMode === 'labels' ? 'on' : '') + '" data-act="scmode" data-m="labels">Box labels</button></div>'; }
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
async function identify(title, bottom){
  const b = parseBottom(bottom);
  if (b) { try { const c = await sf('/cards/' + b.set + '/' + b.cn); if (c && c.object === 'card') { const tl = cleanTitle(title).toLowerCase(); if (!tl || c.name.toLowerCase().split(' ').some(w => w.length > 3 && tl.includes(w))) return c; } } catch(e) {} }
  const tt = cleanTitle(title); if (tt.length < 4) return null;
  try { const c = await sf('/cards/named?fuzzy=' + encodeURIComponent(tt)); if (c && c.object === 'card') return c; } catch(e) {}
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
  if (!$('#cam') || scanMode !== 'cards') return;
  if (cardScan) { if (cardScan.stream && $('#cam').srcObject !== cardScan.stream) { const v = $('#cam'); v.srcObject = cardScan.stream; v.play().catch(() => {}); const m = $('#scanmsg'); if (m) m.textContent = 'Line the card up with the frame.'; } return; }
  const msg = t => { const m = $('#scanmsg'); if (m) m.textContent = t; };
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) { msg('This browser can\'t open the camera. Type the name below instead.'); return; }
  cardScan = {stop:false, last:'', lastId:'', seen:0};
  try {
    const stream = await navigator.mediaDevices.getUserMedia({video:{facingMode:'environment', width:{ideal:1920}, height:{ideal:1080}, focusMode:'continuous'}, audio:false});
    cardScan.stream = stream; if (cardScan.stop) return stopCardScan();
    const v = $('#cam'); v.srcObject = stream; await v.play();
    await getOcr(msg); msg('Line the card up with the frame. Keep the name and the bottom-left corner sharp.');
    const loop = async () => {
      if (!cardScan || cardScan.stop || !$('#cam')) return;
      try {
        const t = await scanText($('#cam'));
        if (t && (cleanTitle(t.title).length >= 4 || parseBottom(t.bottom))) {
          const key = cleanTitle(t.title).toLowerCase() + '|' + JSON.stringify(parseBottom(t.bottom));
          if (key !== cardScan.last) { cardScan.last = key; const c = await identify(t.title, t.bottom); if (c) showHit(c); }
        }
      } catch(e) {}
      setTimeout(loop, 350);
    };
    loop();
  } catch(e) { msg('Camera blocked. Allow camera access for this site in Settings, or type the name below.'); cardScan = null; }
}
function stopCardScan(){ if (!cardScan) return; cardScan.stop = true; if (cardScan.stream) cardScan.stream.getTracks().forEach(t => t.stop()); cardScan = null; }
let hit = null;
function showHit(raw){
  const c = slim(raw); cacheCards([raw]);
  if (cardScan && c.id === cardScan.lastId && Date.now() - cardScan.seen < 5000) return;
  if (cardScan) { cardScan.lastId = c.id; cardScan.seen = Date.now(); }
  hit = c;
  if (scanAuto && scanDest) { addScanned(c); return; }
  const box = $('#scanhit'); if (!box) return;
  box.innerHTML = '<div class="card row hit">' + thumb(c, 56) + '<div class="grow"><b>' + esc(c.name) + '</b><div class="small mut">' + esc(c.set_name + ' · #' + c.cn) + (marketOf(c, scanFoil) ? ' · ' + usd(marketOf(c, scanFoil)) : '') + '</div><button class="small" style="background:none;border:0;padding:4px 0;color:inherit;text-decoration:underline;cursor:pointer" data-act="scprint">Wrong printing?</button></div><button class="btn pri" data-act="scadd">Add</button></div>';
  if (navigator.vibrate) navigator.vibrate(30);
}
async function addScanned(c){
  const l = S.locs[scanDest]; if (!l) { toast('Choose a box to add to'); return; }
  l.cards[c.name] = (l.cards[c.name] || 0) + 1;
  addPrints(l, c.name, [{s:c.set, sn:c.set_name, n:c.cn, f:scanFoil, r:c.rarity, c:'near mint', l:'en', p:0, cu:'USD', id:c.id, q:1}]);
  await put(l); scanned.push({c, to:l.id, f:scanFoil, q:1}); toast('Added ' + c.name);
  const keep = $('#scanhit') && $('#scanhit').innerHTML; render(); if (!scanAuto && keep) $('#scanhit').innerHTML = '';
}
ACTIONS.scadd = () => { if (hit) addScanned(hit); };
ACTIONS.scundo = async (id, a) => {
  const x = scanned[+a.dataset.i]; if (!x) return; const l = S.locs[x.to];
  if (l && l.cards[x.c.name]) { l.cards[x.c.name]--; if (!l.cards[x.c.name]) delete l.cards[x.c.name]; const arr = (l.prints || {})[x.c.name] || []; const p = arr.find(y => y.id === x.c.id && !!y.f === !!x.f); if (p) { p.q--; if (!p.q) arr.splice(arr.indexOf(p), 1); } await put(l); }
  scanned.splice(+a.dataset.i, 1); render();
};
ACTIONS.scprint = async () => {
  if (!hit) return; const name = hit.name;
  let list = []; try { const r = await sf('/cards/search?q=' + encodeURIComponent('!"' + name + '"') + '&unique=prints&order=released'); list = r.data || []; } catch(e) {}
  sheet('<h2>Which printing?</h2><div class="prints">' + list.map(raw => { const c = slim(raw); return '<button data-act="scpick" data-raw="' + esc(JSON.stringify(raw.id)) + '">' + thumb(c, 70) + '<span class="small">' + esc(c.set.toUpperCase() + ' #' + c.cn) + '</span></button>'; }).join('') + '</div><div class="btnrow"><button class="btn" data-act="close">Cancel</button></div>');
  window._prints = list;
};
ACTIONS.scpick = (id, a) => { const pid = JSON.parse(a.dataset.raw), raw = (window._prints || []).find(x => x.id === pid); close(); if (raw) { if (cardScan) cardScan.lastId = ''; showHit(raw); } };
document.addEventListener('change', e => {
  if (e.target.id === 'scdest') scanDest = e.target.value;
  if (e.target.id === 'scfoil') scanFoil = e.target.checked;
  if (e.target.id === 'scauto') scanAuto = e.target.checked;
});
let scmT = null;
document.addEventListener('input', e => {
  if (e.target.id !== 'scmanq') return;
  clearTimeout(scmT); const q = e.target.value.trim(), box = $('#scmanres'); if (q.length < 2) { box.innerHTML = ''; return; }
  scmT = setTimeout(async () => { try { const r = await sf('/cards/autocomplete?q=' + encodeURIComponent(q)); box.innerHTML = (r.data || []).slice(0, 6).map(n => '<button type="button" data-act="scname" data-name="' + esc(n) + '">' + esc(n) + '</button>').join(''); } catch(x) {} }, 180);
});
document.addEventListener('submit', e => { if (e.target.id === 'scman') e.preventDefault(); });
ACTIONS.scname = async (id, a) => { try { const c = await sf('/cards/named?exact=' + encodeURIComponent(a.dataset.name)); $('#scmanres').innerHTML = ''; $('#scmanq').value = ''; if (cardScan) cardScan.lastId = ''; showHit(c); } catch(e) { toast('Could not load that card'); } };
