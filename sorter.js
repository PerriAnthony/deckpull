/* ---------- card sorter: pull a deck's cards out of a box (sort), or scan a pile of cards into a box (intake) ----------
   Both run the same loop: get a card under the camera, read it, decide which of two piles it goes on.
   With no sorter connected you place each card under the camera yourself and the screen names the pile.
   With a sorter connected over USB the device feeds and tips the cards. It speaks one JSON object per line:
   {"feeder":true} feeds one card onto the stage, {"route":{"module":1,"direction":"left"|"right"}} tips it off. */
const SO = Object.assign({mode:'sort', deck:'', box:'', dest:'', foil:false, unread:'keep', hands:true, cam:'', frame:76, swap:false, sound:true},
  (() => { try { return JSON.parse(localStorage.getItem('deckpull-sorter') || '{}'); } catch(e) { return {}; } })(),
  {run:null, stream:null, dev:null, cams:[], busy:''});
const soSave = () => { try { localStorage.setItem('deckpull-sorter', JSON.stringify({mode:SO.mode, deck:SO.deck, box:SO.box, dest:SO.dest, foil:SO.foil, unread:SO.unread, hands:SO.hands, cam:SO.cam, frame:SO.frame, swap:SO.swap, sound:SO.sound})); } catch(e) {} };
const soOn = () => (location.hash || '').slice(1).split('-')[0] === 'sorter';
const soPlural = (n, w) => n + ' ' + w + (n === 1 ? '' : 's');
// Pile A is the small pile (the cards you want, or the ones to check); pile B is everything else.
const SO_PILES = {sort:{a:'Keep', b:'Return'}, intake:{a:'Check by hand', b:'Scanned'}};

/* ---------- matching a read title against the names in one box ---------- */
const soNorm = s => String(s).toLowerCase().replace(/[^a-z0-9]+/g, '');
function soLev(a, b){
  if (a === b) return 0; if (!a.length || !b.length) return a.length + b.length;
  let prev = Array.from({length:b.length + 1}, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[b.length];
}
const soSim = (a, b) => 1 - soLev(a, b) / Math.max(a.length, b.length, 1);
// The title crop can run into the mana cost, so a name also scores against the start of the text, slightly marked
// down so "Forest Bear" still beats "Forest" when the whole text matches it.
function soMatch(title, names){
  const t = soNorm(cleanTitle(title)); if (t.length < 3) return null;
  let best = null, bs = 0, second = 0;
  for (const name of names) {
    const n = soNorm(name.split(' // ')[0]); if (!n) continue;
    const s = Math.max(soSim(t, n), t.length > n.length ? soSim(t.slice(0, n.length), n) - .03 : 0);
    if (s > bs) { second = bs; bs = s; best = name; } else if (s > second) second = s;
  }
  return bs >= .8 && (bs - second >= .08 || (bs >= .93 && bs > second)) ? {name:best, score:bs} : null;
}

/* ---------- camera and reading ---------- */
function soGrab(v, box, rx, ry, rw, rh, scale, flip){
  const cv = grab(v, box, flip ? 1 - rx - rw : rx, flip ? 1 - ry - rh : ry, rw, rh, scale); if (!flip) return cv;
  const out = document.createElement('canvas'); out.width = cv.width; out.height = cv.height;
  const cx = out.getContext('2d'); cx.translate(out.width, out.height); cx.rotate(Math.PI); cx.drawImage(cv, 0, 0); return out;
}
async function soOcr(v, flip, bottom){
  // The page can be redrawn, or the camera switched off, between the two reads: an empty crop means stop, not read.
  const crop = (...r) => { const box = v.isConnected && v.videoWidth ? guideBox(v) : null, cv = box && box.w > 0 ? soGrab(v, box, ...r, flip) : null; return cv && cv.width && cv.height ? cv : null; };
  const top = crop(.05, .035, .74, .075, 2.2); if (!top) return null;
  await ocr.setParameters({tessedit_pageseg_mode:'7'}); const a = await ocr.recognize(top);
  let b = '';
  if (bottom) { const bot = crop(.03, .895, .55, .085, 2.4); if (!bot) return null; await ocr.setParameters({tessedit_pageseg_mode:'6'}); b = (await ocr.recognize(bot)).data.text || ''; }
  return {title:a.data.text || '', bottom:b};
}
// One look at the card, the right way up and then turned round. Returns {res, blank}: res is {name, card?} or null.
async function soLook(run){
  const v = $('#socam'); if (!v || !v.videoWidth) return {res:null, blank:true};
  let blank = true;
  for (const flip of [false, true]) {
    const t = await soOcr(v, flip, run.mode === 'intake'); if (!t) continue;
    const title = cleanTitle(t.title), pb = run.mode === 'intake' ? parseBottom(t.bottom) : null;
    if (title.replace(/[^A-Za-z]/g, '').length >= 4 || pb) blank = false;
    if (run.mode === 'sort') { const m = soMatch(t.title, run.names); if (m) return {res:m, blank:false}; continue; }
    if (title.length < 4 && !pb) continue;
    const key = title.toLowerCase() + '|' + JSON.stringify(pb);
    if (!run.seen.has(key)) { let raw = null; try { raw = await identify(t.title, t.bottom); } catch(e) {} let c = null; if (raw) { c = slim(raw); c.guess = !!raw._guess; delete raw._guess; cacheCards([raw]); } run.seen.set(key, c); }
    const c = run.seen.get(key); if (c) return {res:{name:c.name, card:c}, blank:false};
  }
  return {res:null, blank};
}
const soKey = res => res.card ? res.card.id : res.name;
async function soReadCard(run, tries){
  for (let i = 0; i < tries && !run.stop; i++) { const r = await soLook(run); if (r.res) return r.res; await sleep(120); }
  return null;
}
async function soCamOn(){
  const v = $('#socam'); if (!v) return;
  if (SO.stream) { if (v.srcObject !== SO.stream) { v.srcObject = SO.stream; v.play().catch(() => {}); } return; }
  if (SO.camBusy) return; SO.camBusy = true;
  try {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) throw new Error('no camera');
    // iPhone Safari allows one live camera stream, so close the card and label scanners first
    if (typeof stopCardScan === 'function') stopCardScan(); if (typeof stopScan === 'function') stopScan();
    const size = {width:{ideal:3840}, height:{ideal:2160}};
    let stream;
    try { stream = await navigator.mediaDevices.getUserMedia({video:SO.cam ? {deviceId:{exact:SO.cam}, ...size} : {facingMode:'environment', ...size}, audio:false}); }
    catch(e) { if (!SO.cam) throw e; SO.cam = ''; stream = await navigator.mediaDevices.getUserMedia({video:size, audio:false}); }
    SO.stream = stream;
    if (!soOn() || !SO.run || SO.run.state === 'done') { soCamOff(); return; }
    const el = $('#socam'); if (el) { el.srcObject = stream; el.play().catch(() => {}); }
    try { SO.cams = (await navigator.mediaDevices.enumerateDevices()).filter(d => d.kind === 'videoinput'); const s = $('#socamsel'); if (s) s.innerHTML = soCamOptions(); } catch(e) {}
  } catch(e) { soMsg('Camera blocked or missing. Allow camera access for this site, then come back to this page.'); }
  finally { SO.camBusy = false; }
}
// The guide is centred by the shared .cardguide rule; the sorter only sets how much of the frame it fills.
function soGuideW(){ return 'min(' + SO.frame + 'cqw,calc(92cqh * 63 / 88))'; }
function soCamOff(){ if (SO.stream) SO.stream.getTracks().forEach(t => t.stop()); SO.stream = null; }
const soCamOptions = () => '<option value="">Default camera</option>' + SO.cams.map((d, i) => '<option value="' + esc(d.deviceId) + '"' + (d.deviceId === SO.cam ? ' selected' : '') + '>' + esc(d.label || 'Camera ' + (i + 1)) + '</option>').join('');
function soMsg(t){ if (SO.run) SO.run.msg = t; const m = $('#somsg'); if (m) m.textContent = t; }

/* ---------- the sorter over USB (Web Serial) ---------- */
class SoSerial {
  constructor(port){ this.port = port; this.seq = 0; this.wait = null; this.buf = ''; this.closed = false; this.info = ''; }
  static async open(){
    const port = await navigator.serial.requestPort(); await port.open({baudRate:9600});
    const d = new SoSerial(port); d.listen();
    await sleep(1500);                                    // let a boot banner go by before the first command
    const st = await d.cmd({getStatus:true}, 4000); if (st.error) throw new Error(st.error);
    await d.cmd({setChannelOffset:0}, 4000);
    d.info = 'firmware ' + (st.version || '?') + (st.board ? ' on ' + st.board : '');
    return d;
  }
  async listen(){
    const dec = new TextDecoder(); this.reader = this.port.readable.getReader();
    try { for (;;) { const {value, done} = await this.reader.read(); if (done) break; this.buf += dec.decode(value, {stream:true}); let i; while ((i = this.buf.indexOf('\n')) >= 0) { const line = this.buf.slice(0, i).trim(); this.buf = this.buf.slice(i + 1); if (line) this.line(line); } } } catch(e) {}
    this.closed = true; if (this.wait) this.wait.no(new Error('The sorter disconnected')); if (this.onclose) this.onclose();
  }
  line(s){
    let m; try { m = JSON.parse(s); } catch(e) { return; }
    if (!m || m.event || !this.wait) return;              // progress events and unprompted lines (boot banner, jam notice)
    if ('seq' in m && m.seq !== this.wait.seq) return;    // a late answer to an earlier command
    this.wait.ok(m);
  }
  cmd(o, ms){
    if (this.closed) return Promise.reject(new Error('The sorter is not connected'));
    if (this.wait) return Promise.reject(new Error('The sorter is still busy'));
    const seq = ++this.seq;
    return new Promise((ok, no) => {
      const t = setTimeout(() => { this.wait = null; no(new Error('The sorter did not answer')); }, ms || 8000);
      this.wait = {seq, ok:m => { clearTimeout(t); this.wait = null; ok(m); }, no:e => { clearTimeout(t); this.wait = null; no(e); }};
      const w = this.port.writable.getWriter();
      w.write(new TextEncoder().encode(JSON.stringify({seq, ...o}) + '\n')).then(() => w.releaseLock(), e => { w.releaseLock(); if (this.wait) this.wait.no(e); });
    });
  }
  async close(){ this.closed = true; try { await this.reader.cancel(); } catch(e) {} try { await this.port.close(); } catch(e) {} }
}
const soDir = pile => (pile === 'a') !== !!SO.swap ? 'left' : 'right';
// A tone per side, so the screen need not be watched: one low note for left, two high notes for right, a buzz for unread.
// Browsers only allow sound after a tap, so the context is made by the Start, Resume and Read buttons.
let soAudio = null;
function soSoundOn(){ if (!SO.sound) return; try { const A = window.AudioContext || window.webkitAudioContext; if (!A) return; soAudio = soAudio || new A(); if (soAudio.state === 'suspended') soAudio.resume(); } catch(e) {} }
function soTone(freq, at, len, type){
  const o = soAudio.createOscillator(), g = soAudio.createGain(), t = soAudio.currentTime + at;
  o.type = type || 'sine'; o.frequency.value = freq; g.gain.setValueAtTime(.0001, t); g.gain.exponentialRampToValueAtTime(.35, t + .015); g.gain.exponentialRampToValueAtTime(.0001, t + len);
  o.connect(g); g.connect(soAudio.destination); o.start(t); o.stop(t + len + .02);
}
function soBeep(e){
  if (!SO.sound || !soAudio) return;
  try { if (e.unread) soTone(150, 0, .32, 'sawtooth'); else if (soDir(e.pile) === 'left') soTone(330, 0, .22); else { soTone(880, 0, .1); soTone(880, .15, .1); } } catch(x) {}
}
const soAsk = (o, ms) => SO.dev.cmd(o, ms).catch(e => ({error:String(e.message || e)}));

/* ---------- a run ---------- */
function soSortNeeds(deck){
  const by = {};
  for (const x of plan(deck).pulls) { (by[x.from] = by[x.from] || {})[x.name] = ((by[x.from] || {})[x.name] || 0) + x.qty; }
  return by;
}
function soNewRun(){
  const run = {mode:SO.mode, kept:{}, log:[], nRead:0, nUnread:0, state:'waiting', verdict:null, lastKey:'', pend:'', sawBlank:true, stop:false, looping:false, force:false, msg:'', seen:new Map(), why:''};
  if (SO.mode === 'sort') {
    const d = S.decks[SO.deck], need = d && soSortNeeds(d)[SO.box]; if (!d || !need || !S.locs[SO.box]) return null;
    Object.assign(run, {deck:d.id, box:SO.box, need, total:sum(need), names:Object.keys(S.locs[SO.box].cards)});
  } else { if (!S.locs[SO.dest]) return null; Object.assign(run, {dest:SO.dest, foil:SO.foil, saved:0}); }
  return run;
}
const soFound = run => sum(run.kept);
// Put the card on a pile, and in intake save it to its box straight away, as the phone scanner does.
async function soDecide(run, res){
  const e = {name:res ? res.name : '', unread:!res, pile:'b'};
  if (!res) run.nUnread++; else run.nRead++;
  if (run.mode === 'sort') {
    if (!res) e.pile = SO.unread === 'keep' ? 'a' : 'b';
    else if ((run.need[res.name] || 0) > (run.kept[res.name] || 0)) { e.pile = 'a'; e.kept = true; run.kept[res.name] = (run.kept[res.name] || 0) + 1; }
  } else if (!res) e.pile = 'a';
  else {
    const l = S.locs[run.dest], c = res.card;
    if (l) { l.cards[c.name] = (l.cards[c.name] || 0) + 1; addPrints(l, c.name, [{s:c.set, sn:c.set_name, n:c.cn, f:run.foil, r:c.rarity, c:'near mint', l:'en', p:0, cu:'USD', id:c.id, q:1}]); await put(l); e.saved = {to:l.id, id:c.id, f:run.foil}; e.card = c; run.saved++; }
  }
  run.log.push(e); run.verdict = e;
  if (navigator.vibrate) navigator.vibrate(e.pile === 'a' ? [40, 40, 40] : 25);
  soBeep(e);
  soPaint(run); return e;
}
function soFinish(run, why){ run.state = 'done'; run.why = why || ''; run.stop = true; soCamOff(); if (soOn()) render(); }
async function soPause(run, why){
  run.state = 'paused'; soMsg(why); soPaint(run);
  while (run.state === 'paused' && !run.stop) await sleep(200);
}
async function soLoop(run){
  if (run.looping) return; run.looping = true;
  try {
    await getOcr(soMsg); if (run.state === 'waiting') soMsg(SO.dev ? 'Starting…' : 'Place a card in the frame.');
    while (!run.stop && run.state !== 'done') {
      if (run.state === 'paused') { await sleep(200); continue; }
      const v = $('#socam'); if (!v || !v.videoWidth) { await sleep(250); continue; }
      if (SO.dev) await soDeviceStep(run); else await soHandStep(run);
      if (run.mode === 'sort' && run.state !== 'done' && soFound(run) >= run.total) soFinish(run, 'Every card the deck needs from this box is in the Keep pile.');
    }
  } catch(e) { soMsg('Something went wrong: ' + (e.message || e)); }
  run.looping = false;
}
async function soDeviceStep(run){
  soMsg('Feeding a card…');
  const f = await soAsk({feeder:true}, 20000); if (run.stop) return;
  if (f.error || f.detected === false) {
    if (f.empty) return soFinish(run, 'The hopper is empty.');
    return soPause(run, 'The sorter stopped: ' + (f.error || 'no card arrived') + '. Clear it, then press Resume.');
  }
  await sleep(150); soMsg('Reading…');
  const res = await soReadCard(run, 3); if (run.stop) return;
  const e = await soDecide(run, res);
  const r = await soAsk({route:{module:1, direction:soDir(e.pile)}}, 20000);
  if (r.error) return soPause(run, 'The sorter stopped: ' + r.error + '. Put the card on the ' + SO_PILES[run.mode][e.pile] + ' pile, then press Resume.');
}
// No sorter: read whenever a new card settles in the frame (two matching looks in a row), or when asked to.
async function soHandStep(run){
  if (run.force) {
    run.force = false; soMsg('Reading…');
    const res = await soReadCard(run, 3); await soDecide(run, res);
    run.lastKey = res ? soKey(res) : ''; run.pend = ''; run.sawBlank = false; soMsg('Put it on the pile shown, then place the next card.'); return;
  }
  if (!SO.hands) { await sleep(150); return; }
  const r = await soLook(run);
  if (r.blank) { run.sawBlank = true; run.pend = ''; }
  else if (r.res) {
    const k = soKey(r.res);
    if (k === run.lastKey && !run.sawBlank) run.pend = '';
    else if (run.pend !== k) run.pend = k;
    else { await soDecide(run, r.res); run.lastKey = k; run.pend = ''; run.sawBlank = false; soMsg('Put it on the pile shown, then place the next card.'); }
  }
  await sleep(200);
}
function soAttach(){
  const run = SO.run; if (!soOn() || !run || run.state === 'done') { soCamOff(); return; }
  run.stop = false; soCamOn(); soLoop(run);
}
window.addEventListener('hashchange', () => { if (!soOn()) { if (SO.run) SO.run.stop = true; soCamOff(); } });
document.addEventListener('keydown', e => {
  if (e.code !== 'Space' || !soOn() || !SO.run || SO.run.state === 'done' || SO.dev || e.target.closest('input,select,textarea,button')) return;
  e.preventDefault(); SO.run.force = true;
});

/* ---------- screens ---------- */
ROUTES.sorter = () => {
  header('Card sorter', DESKTOP.matches ? 'boxes' : 'scan');
  setTimeout(soAttach, 0);
  const run = SO.run;
  return !run ? soSetupHtml() : run.state === 'done' ? soDoneHtml(run) : soRunHtml(run);
};
function soDeviceHtml(){
  if (SO.dev) return '<div class="card"><div class="row"><div class="grow"><b>Sorter connected</b><div class="small mut">' + esc(SO.dev.info) + '</div></div><button class="btn" data-act="sodisc">Disconnect</button></div>' +
    '<div class="btnrow" style="margin-top:10px"><button class="btn" data-act="sotest" data-t="feed">Feed one card</button><button class="btn" data-act="sotest" data-t="a">Tip to pile A</button><button class="btn" data-act="sotest" data-t="b">Tip to pile B</button></div>' +
    '<label class="row small" style="gap:8px;margin-top:10px"><input type="checkbox" id="soswap"' + (SO.swap ? ' checked' : '') + '>Swap the two piles (tick this if cards tip the wrong way)</label></div>';
  return '<div class="card"><b>No sorter connected</b><div class="small mut" style="margin:4px 0 10px">You place each card under the camera and the screen tells you which pile it goes on. This is the way to test how well your cards are read before building anything.</div>' +
    (navigator.serial ? '<button class="btn" data-act="soconnect">' + (SO.busy || 'Connect a sorter over USB') + '</button>' : '<div class="small mut">Connecting a sorter over USB needs Chrome or Edge on a computer.</div>') + '</div>';
}
function soSetupHtml(){
  let h = '<div class="seg"><button class="' + (SO.mode === 'sort' ? 'on' : '') + '" data-act="somode" data-m="sort">Pull for a deck</button><button class="' + (SO.mode === 'intake' ? 'on' : '') + '" data-act="somode" data-m="intake">Scan cards in</button></div>';
  let can = false;
  if (SO.mode === 'sort') {
    const decks = Object.values(S.decks).sort((a, b) => a.name.localeCompare(b.name));
    if (!decks.length) h += '<div class="note">Import a deck first. Then the sorter can pull its cards out of a box.</div>';
    else {
      if (!S.decks[SO.deck]) SO.deck = decks[0].id;
      const by = soSortNeeds(S.decks[SO.deck]), ids = Object.keys(by).filter(id => S.locs[id]).sort((a, b) => (S.locs[a].type === 'deckbox') - (S.locs[b].type === 'deckbox') || S.locs[a].name.localeCompare(S.locs[b].name));
      if (!by[SO.box]) SO.box = ids[0] || '';
      h += '<label class="f" for="sodeck">Deck</label><select id="sodeck">' + decks.map(d => '<option value="' + esc(d.id) + '"' + (d.id === SO.deck ? ' selected' : '') + '>' + esc(d.name) + '</option>').join('') + '</select>';
      if (!ids.length) h += '<div class="note" style="margin-top:12px"><b>Nothing to pull.</b> This deck needs no cards from your boxes.</div>';
      else {
        const l = S.locs[SO.box], need = by[SO.box]; can = true;
        h += '<label class="f" for="sobox">Box to sort</label><select id="sobox">' + ids.map(id => '<option value="' + esc(id) + '"' + (id === SO.box ? ' selected' : '') + '>' + esc(S.locs[id].name + ' (' + soPlural(sum(by[id]), 'card') + ' needed)') + '</option>').join('') + '</select>' +
          '<div class="note" style="margin-top:12px">The deck needs <b>' + soPlural(sum(need), 'card') + '</b> from ' + esc(l.name) + ', which holds ' + sum(l.cards) + '. Cards the deck needs go on the <b>Keep</b> pile and the rest on the <b>Return</b> pile.</div>' +
          '<label class="f" for="sounread">A card that can\'t be read goes on</label><select id="sounread"><option value="keep"' + (SO.unread === 'keep' ? ' selected' : '') + '>The Keep pile (safest)</option><option value="return"' + (SO.unread === 'return' ? ' selected' : '') + '>The Return pile</option></select>';
      }
    }
  } else {
    const locs = Object.values(S.locs);
    if (!locs.length) h += '<div class="note">Add a box first. Scanned cards are saved into it.</div>';
    else {
      if (!S.locs[SO.dest]) SO.dest = (locs.find(l => l.type !== 'deckbox') || locs[0]).id; can = true;
      h += '<label class="f" for="sodest">Save scanned cards to</label><select id="sodest">' + locOptions(SO.dest) + '</select>' +
        '<label class="row" style="gap:8px;margin-top:14px"><input type="checkbox" id="sofoil"' + (SO.foil ? ' checked' : '') + '>These cards are foils</label>' +
        '<div class="note" style="margin-top:12px">Each card that is read is saved to the box at once and goes on the <b>Scanned</b> pile. A card that can\'t be read goes on the <b>Check by hand</b> pile and is not saved.</div>';
    }
  }
  h += '<div class="sec">Sorter</div>' + soDeviceHtml();
  return h + '<div class="btnrow"><button class="btn pri" data-act="sostart"' + (can ? '' : ' disabled') + '>Start</button></div>';
}
function soStatusHtml(run){
  if (run.mode === 'sort') return '<b>' + esc(S.decks[run.deck] ? S.decks[run.deck].name : 'Deck') + '</b> from ' + esc(S.locs[run.box] ? S.locs[run.box].name : 'box') + '<div class="small mut">' + soFound(run) + ' of ' + run.total + ' found · ' + soPlural(run.log.length, 'card') + ' seen' + (run.nUnread ? ' · ' + run.nUnread + ' unread' : '') + '</div>';
  return 'Scanning into <b>' + esc(S.locs[run.dest] ? S.locs[run.dest].name : 'box') + '</b><div class="small mut">' + run.saved + ' saved' + (run.nUnread ? ' · ' + run.nUnread + ' to check by hand' : '') + '</div>';
}
function soVerdictHtml(run){
  const e = run.verdict; if (!e) return '<div class="soverdict"><b>Ready</b><span>' + (SO.dev ? 'The sorter feeds the cards.' : 'Place the first card in the frame.') + '</span></div>';
  const left = soDir(e.pile) === 'left';
  return '<div class="soverdict side ' + (left ? 's-left ' : 's-right ') + (e.pile === 'b' ? 'p-b' : e.unread ? 'p-check' : 'p-a') + '"><b>' + (left ? '◀ LEFT' : 'RIGHT ▶') + '</b><span><strong>' + esc(SO_PILES[run.mode][e.pile]) + '</strong> · ' + (e.unread ? 'Could not read this card' : esc(e.name)) + '</span></div>';
}
function soLogHtml(run){
  if (!run.log.length) return '';
  return '<div class="sec">Cards so far (' + run.log.length + ')</div><div class="card"><ul class="list">' + run.log.map((e, i) => ({e, i})).reverse().slice(0, 30).map(({e, i}) =>
    '<li' + (e.undone ? ' style="opacity:.45"' : '') + '>' + (e.unread ? '' : thumb(e.card || cardOf(e.name), 30)) + '<span class="grow">' + (e.unread ? 'Unreadable card' : esc(e.name)) + '<span class="small mut" style="display:block">' + esc(e.undone ? 'Undone' : SO_PILES[run.mode][e.pile] + ' pile' + (e.card ? ' · ' + e.card.set.toUpperCase() + ' #' + e.card.cn + (e.saved && e.saved.f ? ' · foil' : '') + (e.card.guess ? ' · printing guessed from the name' : '') : '')) + '</span></span>' +
    (!e.undone && (e.kept || e.saved) ? '<button class="btn" style="min-height:34px;padding:0 10px" data-act="soundo" data-i="' + i + '">Undo</button>' : '') + '</li>').join('') + '</ul></div>';
}
function soRunHtml(run){
  const paused = run.state === 'paused';
  return '<div class="card" id="sostatus" style="padding:10px 14px;margin-bottom:10px">' + soStatusHtml(run) + '</div><div id="soverdict">' + soVerdictHtml(run) + '</div>' +
    '<div class="scanbox card-scan"><video id="socam" playsinline muted></video><div class="cardguide" style="width:' + soGuideW() + '"><i class="tband"></i><i class="bband"></i></div></div>' +
    '<p id="somsg" class="mut small" style="text-align:center;margin:8px 0">' + esc(run.msg || 'Starting camera…') + '</p>' +
    '<div class="btnrow" style="margin-top:0">' + (paused ? '<button class="btn pri" data-act="soresume">Resume</button>' : SO.dev ? '<button class="btn" data-act="sopause">Pause</button>' : '<button class="btn pri" data-act="soread">Read this card</button><button class="btn" data-act="sounreadable">Can\'t be read</button>') + '<button class="btn" data-act="sofinish">Finish</button></div>' +
    (SO.dev ? '' : '<label class="row small" style="gap:8px;margin-top:10px"><input type="checkbox" id="sohands"' + (SO.hands ? ' checked' : '') + '>Read each new card by itself. Untick to read only when you press the button or the space bar.</label>') +
    '<details class="card" style="margin-top:12px;padding:10px 14px"><summary class="small"><b>Camera setup</b></summary><label class="f" for="socamsel">Camera</label><select id="socamsel">' + soCamOptions() + '</select>' +
    '<label class="f" for="soframe">Frame size. Make the outline match the edges of the card.</label><input type="range" id="soframe" min="30" max="96" value="' + SO.frame + '" style="width:100%">' +
    '<label class="row small" style="gap:8px;margin-top:10px"><input type="checkbox" id="soswap"' + (SO.swap ? ' checked' : '') + '>Swap left and right</label>' +
    '<label class="row small" style="gap:8px;margin-top:8px"><input type="checkbox" id="sosound"' + (SO.sound ? ' checked' : '') + '>Play a sound for each side (one low note for left, two high notes for right)</label></details>' +
    '<div id="solog">' + soLogHtml(run) + '</div>';
}
function soPaint(run){
  if (!soOn() || SO.run !== run) return;
  const s = $('#sostatus'), v = $('#soverdict'), l = $('#solog');
  if (!s || !v || !l || (run.state === 'paused') !== !!$('[data-act="soresume"]')) { render(); return; }
  s.innerHTML = soStatusHtml(run); v.innerHTML = soVerdictHtml(run); l.innerHTML = soLogHtml(run);
}
function soDoneHtml(run){
  const seen = run.log.length, rate = seen ? Math.round(run.nRead / seen * 100) : 0;
  let h = (run.why ? '<div class="note">' + esc(run.why) + '</div>' : '') + '<div class="card"><b>' + (seen ? 'Read ' + run.nRead + ' of ' + soPlural(seen, 'card') + ' (' + rate + '%)' : 'No cards were seen') + '</b>' + (run.nUnread ? '<div class="small mut">' + soPlural(run.nUnread, 'card') + ' could not be read' + (run.mode === 'intake' ? ' and ' + (run.nUnread === 1 ? 'is' : 'are') + ' on the Check by hand pile, not saved.' : SO.unread === 'keep' ? '. Look through the Keep pile for ' + (run.nUnread === 1 ? 'it' : 'them') + '.' : '.') + '</div>' : '') + '</div>';
  if (run.mode === 'sort') {
    const d = S.decks[run.deck], home = d && S.locs[d.home], kept = Object.entries(run.kept).filter(([, q]) => q > 0), n = soFound(run);
    const left = Object.entries(run.need).map(([name, q]) => [name, q - (run.kept[name] || 0)]).filter(([, q]) => q > 0);
    h += '<div class="sec">In the Keep pile (' + n + ' of ' + run.total + ')</div><div class="card"><ul class="list">' + (kept.map(([name, q]) => '<li>' + thumb(cardOf(name), 30) + '<span class="qty">' + q + '×</span><span class="grow">' + esc(name) + '</span></li>').join('') || '<li class="mut">None of the deck\'s cards were found.</li>') + '</ul></div>';
    if (left.length) h += '<div class="sec">Not found in this box (' + left.reduce((a, [, q]) => a + q, 0) + ')</div><div class="card"><ul class="list">' + left.map(([name, q]) => '<li><span class="qty">' + q + '×</span><span class="grow">' + esc(name) + '</span></li>').join('') + '</ul></div>';
    h += '<div class="btnrow">' + (n && home ? '<button class="btn pri" data-act="soconfirm">Confirm ' + soPlural(n, 'card') + ' moved to ' + esc(home.name) + '</button>' : '') + '<button class="btn" data-act="sodiscard">' + (n ? 'Discard this run' : 'Back') + '</button></div>' +
      (n ? '<div class="small mut" style="margin-top:8px">Nothing changes in your boxes until you confirm.</div>' : '');
  } else {
    const l = S.locs[run.dest];
    h += '<div class="note">' + soPlural(run.saved, 'card') + ' saved to <b>' + esc(l ? l.name : 'the box') + '</b>. Put the Scanned pile in that box.</div>' +
      '<div class="btnrow">' + (l ? '<button class="btn pri" data-go="loc-' + esc(l.id) + '" data-act="soclear">Open ' + esc(l.name) + '</button>' : '') + '<button class="btn" data-act="sodiscard">Scan more</button></div>';
  }
  return h + soLogHtml(run);
}

/* ---------- actions ---------- */
ACTIONS.somode = (id, a) => { SO.mode = a.dataset.m; soSave(); render(); };
ACTIONS.sostart = () => { const run = soNewRun(); if (!run) { toast('Choose what to sort first'); return; } SO.run = run; soSave(); soSoundOn(); render(); };
ACTIONS.soread = () => { soSoundOn(); if (SO.run) SO.run.force = true; };
ACTIONS.sounreadable = async () => { const run = SO.run; if (!run || run.state === 'done') return; await soDecide(run, null); run.lastKey = ''; run.pend = ''; run.sawBlank = false; };
ACTIONS.sopause = () => { const run = SO.run; if (run && run.state !== 'done') { run.state = 'paused'; soMsg('Paused after this card.'); render(); } };
ACTIONS.soresume = () => { const run = SO.run; if (run && run.state === 'paused') { run.state = 'waiting'; soSoundOn(); soMsg(''); render(); } };
ACTIONS.sofinish = () => { if (SO.run) soFinish(SO.run, ''); };
ACTIONS.sodiscard = () => { if (SO.run) SO.run.stop = true; SO.run = null; soCamOff(); render(); };
ACTIONS.soclear = () => { SO.run = null; };
ACTIONS.soundo = async (id, a) => {
  const run = SO.run, e = run && run.log[+a.dataset.i]; if (!e || e.undone) return;
  if (e.kept) run.kept[e.name]--;
  if (e.saved) {
    const l = S.locs[e.saved.to];
    if (l && l.cards[e.name]) { l.cards[e.name]--; if (!l.cards[e.name]) delete l.cards[e.name]; const arr = (l.prints || {})[e.name] || [], p = arr.find(y => y.id === e.saved.id && !!y.f === !!e.saved.f); if (p) { p.q--; if (!p.q) arr.splice(arr.indexOf(p), 1); } await put(l); }
    run.saved--;
  }
  e.undone = true; run.nRead--; if (run.verdict === e) run.verdict = null;
  if (run.state === 'done') render(); else soPaint(run);
};
ACTIONS.soconfirm = async (id, a) => {
  const run = SO.run, d = run && S.decks[run.deck]; if (!d || !S.locs[d.home]) return;
  const moves = Object.entries(run.kept).filter(([, q]) => q > 0).map(([name, qty]) => ({name, qty, from:run.box, to:d.home})); if (!moves.length) return;
  a.disabled = true; await applyMoves(moves);
  const n = moves.reduce((s, m) => s + m.qty, 0);
  lastUndo = moves.map(m => ({name:m.name, qty:m.qty, from:m.to, to:m.from}));
  d.log = [...(d.log || []).slice(-9), {at:Date.now(), moved:n}]; await put(d);
  SO.run = null; toast('Done. ' + soPlural(n, 'card') + ' moved to ' + S.locs[d.home].name); location.hash = 'pull-' + d.id;
};
ACTIONS.soconnect = async () => {
  if (SO.busy) return; SO.busy = 'Connecting…'; render();
  try { const d = await SoSerial.open(); d.onclose = () => { if (SO.dev === d) { SO.dev = null; toast('The sorter disconnected'); if (soOn()) render(); } }; SO.dev = d; toast('Sorter connected'); }
  catch(e) { if (e && e.name !== 'NotFoundError') toast('Could not connect: ' + (e.message || e)); }
  SO.busy = ''; if (soOn()) render();
};
ACTIONS.sodisc = async () => { const d = SO.dev; SO.dev = null; if (d) await d.close(); render(); };
ACTIONS.sotest = async (id, a) => {
  if (!SO.dev) return; const t = a.dataset.t;
  const r = await soAsk(t === 'feed' ? {feeder:true} : {route:{module:1, direction:soDir(t)}}, 20000);
  toast(r.error ? 'Sorter: ' + r.error : t === 'feed' ? (r.detected === false ? 'No card arrived' : 'Card fed') : 'Tipped ' + soDir(t));
};
// Entry points from the pull list and a box page.
ACTIONS.sosort = (id, a) => { SO.mode = 'sort'; SO.deck = a.dataset.deck; SO.box = a.dataset.loc; SO.run = null; soSave(); location.hash = 'sorter'; };
ACTIONS.sointake = id => { SO.mode = 'intake'; SO.dest = id; SO.run = null; soSave(); location.hash = 'sorter'; };
document.addEventListener('change', e => {
  const t = e.target, map = {sodeck:'deck', sobox:'box', sodest:'dest', sounread:'unread'};
  if (map[t.id]) { SO[map[t.id]] = t.value; soSave(); if (!SO.run) render(); }
  else if (t.id === 'sofoil') { SO.foil = t.checked; soSave(); }
  else if (t.id === 'sohands') { SO.hands = t.checked; soSave(); }
  else if (t.id === 'soswap') { SO.swap = t.checked; soSave(); if (SO.run && SO.run.state !== 'done') soPaint(SO.run); }
  else if (t.id === 'sosound') { SO.sound = t.checked; soSave(); soSoundOn(); }
  else if (t.id === 'socamsel') { SO.cam = t.value; soSave(); soCamOff(); soCamOn(); }
});
document.addEventListener('input', e => {
  if (e.target.id !== 'soframe') return;
  SO.frame = +e.target.value; soSave(); const g = $('.cardguide'); if (g) g.style.width = soGuideW();
});
