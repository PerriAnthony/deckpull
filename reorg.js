/* ---------- Reorganize: file the whole collection like a card store ----------
   Pick the boxes to sort, an order (colour, set, A–Z) and how many cards fit in a box. The app works out how many
   boxes that takes, creates the new ones, then lists, box by box, which cards to pull and where each goes.
   Every tick moves the cards in the app too. Only the setup is saved (S.meta.reorg); the moves are worked out
   again from where the cards are now, so the list shrinks as you go and survives a sync to another device.
   reorgMoves() returns the remaining moves as {from, to, name, print, q, key} for other screens (the sorter). */

const COLOURS = ['White', 'Blue', 'Black', 'Red', 'Green', 'Multicolour', 'Colourless', 'Lands', 'No card data'];
const REORG_ORDERS = {
  store:{label:'Colour, then A–Z (like a card store)', keys:['color', 'name']},
  colorset:{label:'Colour, then set, then A–Z', keys:['color', 'set', 'name']},
  set:{label:'Set, oldest first, then collector number', keys:['set', 'num']},
  setcolor:{label:'Set, then colour, then A–Z', keys:['set', 'color', 'name']},
  name:{label:'A–Z', keys:['name']}
};
// Sort levels can be combined in any order (e.g. set, then colour, then A–Z); the presets above just fill them in.
const REORG_KEYS = {color:'Colour', set:'Set (oldest first)', name:'Name A–Z', num:'Collector number', type:'Card type', rarity:'Rarity'};
const RG_TYPES = ['Creature', 'Planeswalker', 'Battle', 'Instant', 'Sorcery', 'Artifact', 'Enchantment', 'Land'], RG_RARITY = ['mythic', 'rare', 'uncommon', 'common'];
const keysOf = cfg => (cfg.keys && cfg.keys.length ? cfg.keys : (REORG_ORDERS[cfg.order] || REORG_ORDERS.store).keys);
const keysLabel = keys => keys.map(k => REORG_KEYS[k].replace(' (oldest first)', '')).join(', then ');
let reorgUndo = [];

function colourOf(c){
  if (!c) return 8;
  const front = (c.type || '').split(' // ')[0];
  if (/\bLand\b/.test(front) && !/Creature/.test(front)) return 7;
  const col = c.colors || []; if (col.length > 1) return 5; if (col.length === 1) return 'WUBRG'.indexOf(col[0]); return 6;
}
const gkey = (n, x) => n + '|' + (x ? (x.id || (x.s || '') + '#' + (x.n || '')) + '|' + (x.f ? 1 : 0) : '-|0');
function groupCard(n, x){ return (x && x.id && CARD.get('id:' + x.id)) || (x && x.s && x.n && CARD.get('sn:' + x.s + '|' + x.n)) || cardOf(n); }
function sortVal(g, k){
  const c = g.card;
  if (k === 'color') return colourOf(c);
  if (k === 'set') return c ? (c.released || '9999') + (c.set || '') : '~';
  if (k === 'num') { const cn = c ? String(c.cn || '') : ''; return (parseInt(cn, 10) || 0) * 1000 + (cn.replace(/^\d+/, '').charCodeAt(0) || 0); }
  if (k === 'type') { if (!c) return 9; const f = (c.type || '').split(' // ')[0]; const i = RG_TYPES.findIndex(t => f.includes(t)); return i < 0 ? 8 : i; }
  if (k === 'rarity') { const i = c ? RG_RARITY.indexOf(c.rarity) : -1; return i < 0 ? 4 : i; }
  return g.name.toLowerCase();
}
function cmpGroups(keys){ return (a, b) => { for (const k of keys) { const x = sortVal(a, k), y = sortVal(b, k); if (x < y) return -1; if (x > y) return 1; } return a.key < b.key ? -1 : 1; }; }
function primaryLabel(g, k){
  if (k === 'color') return COLOURS[colourOf(g.card)];
  if (k === 'set') return g.card ? (g.card.set || '').toUpperCase() : '?';
  if (k === 'type') return [...RG_TYPES, 'Other', 'No card data'][sortVal(g, 'type')];
  if (k === 'rarity') return ['Mythic', 'Rare', 'Uncommon', 'Common', 'Other'][sortVal(g, 'rarity')];
  if (k === 'num') return '#' + (g.card ? g.card.cn : '?');
  return (g.name[0] || '?').toUpperCase();
}

// Every copy in the chosen boxes, grouped by name + printing + finish, with where each group sits now.
function reorgGroups(ids){
  const G = new Map();
  for (const id of ids) {
    const l = S.locs[id]; if (!l) continue;
    for (const [n, q] of Object.entries(l.cards)) {
      let covered = 0;
      for (const x of (l.prints || {})[n] || []) {
        const k = Math.min(x.q || 0, q - covered); if (k <= 0) continue; covered += k;
        const key = gkey(n, x); const g = G.get(key) || {key, name:n, print:x, card:groupCard(n, x), q:0, at:{}}; G.set(key, g);
        g.q += k; g.at[id] = (g.at[id] || 0) + k;
      }
      if (q - covered > 0) { const key = gkey(n, null); const g = G.get(key) || {key, name:n, print:null, card:cardOf(n), q:0, at:{}}; G.set(key, g); g.q += q - covered; g.at[id] = (g.at[id] || 0) + q - covered; }
    }
  }
  return [...G.values()];
}
// Split the sorted groups into boxes of about `cap` cards. A name is never split across two boxes, and with
// `brk` a new box starts whenever the first sort key (colour or set) changes.
function reorgSlots(cfg, ids){
  const o = {keys:keysOf(cfg)}, groups = reorgGroups(ids).sort(cmpGroups(o.keys));
  const slots = []; let cur = null, prevName = '', prevP = null;
  for (const g of groups) {
    const p = sortVal(g, o.keys[0]);
    const full = cur && cur.n >= cfg.cap && g.name !== prevName, change = cur && cfg.brk && !['name', 'num'].includes(o.keys[0]) && p !== prevP;
    if (!cur || full || change) { cur = {n:0, groups:[]}; slots.push(cur); }
    cur.groups.push(g); cur.n += g.q; prevName = g.name; prevP = p;
  }
  // Name each box by its sort levels: the levels it shares, then the range on the first one that differs,
  // e.g. "LEA · White – Black", "Red · A – K".
  for (const s of slots) {
    const a = s.groups[0], z = s.groups[s.groups.length - 1], parts = [];
    for (const k of o.keys) { const pa = k === 'name' ? (a.name[0] || '?').toUpperCase() : primaryLabel(a, k), pz = k === 'name' ? (z.name[0] || '?').toUpperCase() : primaryLabel(z, k); if (pa === pz) { parts.push(pa); continue; } parts.push(pa + ' – ' + pz); break; }
    s.label = parts.join(' · '); s.from = a.name; s.to = z.name;
  }
  return slots;
}
function reorgScope(cfg){ return [...new Set([...(cfg.ids || []), ...(cfg.targets || [])])].filter(id => S.locs[id]); }
function reorgMoves(cfg){
  cfg = cfg || S.meta.reorg; if (!cfg) return [];
  const slots = reorgSlots(cfg, reorgScope(cfg)), t = cfg.targets.filter(id => S.locs[id]), out = [];
  slots.forEach((s, i) => { const to = t[Math.min(i, t.length - 1)]; if (!to) return;
    s.groups.forEach((g, j) => { for (const [from, q] of Object.entries(g.at)) if (from !== to && q > 0) out.push({from, to, name:g.name, print:g.print, q, key:g.key, card:g.card, slot:i, pos:j}); }); });
  return out;
}

// Move q copies of one printing+finish from one box to another, keeping their printing details.
async function moveExact(from, to, name, key, q){
  const a = S.locs[from], b = S.locs[to]; if (!a || !b) return 0;
  let n = Math.min(q, a.cards[name] || 0); if (n <= 0) return 0;
  const arr = (a.prints || {})[name] || [], moved = [];
  if (key.split('|')[1] === '-') { const loose = (a.cards[name] || 0) - arr.reduce((s, x) => s + (x.q || 0), 0); n = Math.min(n, loose); if (n <= 0) return 0; }
  else { let left = n; for (const x of arr.slice()) { if (left <= 0) break; if (gkey(name, x) !== key) continue; const k = Math.min(left, x.q || 0); moved.push({...x, q:k}); x.q -= k; left -= k; if (!x.q) arr.splice(arr.indexOf(x), 1); } n -= left; if (!arr.length && a.prints) delete a.prints[name]; }
  if (n <= 0) return 0;
  a.cards[name] -= n; if (a.cards[name] <= 0) delete a.cards[name];
  b.cards[name] = (b.cards[name] || 0) + n; if (moved.length) addPrints(b, name, moved);
  await put(a); await put(b); return n;
}

ROUTES.reorg = () => {
  header('Reorganize', 'boxes');
  return S.meta.reorg ? reorgRun(S.meta.reorg) : reorgSetup();
};

let reorgDraft = null;
function reorgSetup(){
  const pool = Object.values(S.locs).filter(l => l.type !== 'deckbox').sort((a, b) => a.name.localeCompare(b.name));
  if (!reorgDraft) reorgDraft = {ids:pool.map(l => l.id), keys:['color', 'name'], cap:1000, brk:true, reuse:false, prefix:'Sorted'};
  const d = reorgDraft; d.ids = d.ids.filter(id => S.locs[id]);
  let h = '<div class="note">Pick the boxes to sort and how you want them filed. DeckPull works out how many boxes it takes, then walks you through each box: what to pull and where it goes. Deckboxes are left alone so your decks stay together.</div>';
  if (!pool.length) return h + '<div class="card"><p>Add a storage box or binder first.</p><a class="btn" href="#boxes">Boxes</a></div>';
  h += '<div class="sec">Boxes to sort</div><div class="card"><ul class="list">' + pool.map(l => '<li><label class="row grow" style="gap:10px"><input type="checkbox" class="rgbox" value="' + esc(l.id) + '"' + (d.ids.includes(l.id) ? ' checked' : '') + '>' + locIcon(l) + '<span class="grow">' + esc(l.name) + '</span><span class="qty">' + sum(l.cards).toLocaleString() + '</span></label></li>').join('') + '</ul></div>';
  h += '<div class="sec">How to file them</div><div class="card"><label class="f" for="rgorder" style="margin-top:0">Quick pick</label><select id="rgorder"><option value="">Custom: ' + esc(keysLabel(d.keys)) + '</option>' + Object.entries(REORG_ORDERS).map(([k, v]) => '<option value="' + k + '"' + (v.keys.join() === d.keys.join() ? ' selected' : '') + '>' + v.label + '</option>').join('') + '</select>' +
    '<div class="rglevels">' + Array.from({length:Math.min(d.keys.length + 1, 4)}, (_, i) => i).map(i => '<label class="f" for="rgk' + i + '">' + (i ? 'then by' : 'Sort by') + '</label><select id="rgk' + i + '" class="rgk" data-i="' + i + '">' + (i ? '<option value="">—</option>' : '') + Object.entries(REORG_KEYS).filter(([k]) => k === d.keys[i] || !d.keys.slice(0, i).includes(k)).map(([k, v]) => '<option value="' + k + '"' + (k === d.keys[i] ? ' selected' : '') + '>' + v + '</option>').join('') + '</select>').join('') + '</div>' +
    '<label class="f" for="rgcap">Cards per box</label><input id="rgcap" type="number" min="20" step="10" inputmode="numeric" value="' + d.cap + '">' +
    '<label class="row small" style="gap:8px;margin-top:12px"><input type="checkbox" id="rgbrk"' + (d.brk ? ' checked' : '') + '>Start a new box when the ' + REORG_KEYS[d.keys[0]].replace(' (oldest first)', '').replace(' A–Z', '').toLowerCase() + ' changes</label>' +
    '<label class="row small" style="gap:8px;margin-top:8px"><input type="checkbox" id="rgreuse"' + (d.reuse ? ' checked' : '') + '>Reuse the boxes above instead of starting fresh ones</label>' +
    (d.reuse ? '' : '<label class="f" for="rgprefix">New boxes are called</label><input id="rgprefix" type="text" value="' + esc(d.prefix) + '">') + '</div>';
  const slots = reorgSlots(d, d.ids), total = slots.reduce((a, s) => a + s.n, 0), nodata = slots.reduce((a, s) => a + s.groups.filter(g => !g.card).reduce((x, g) => x + g.q, 0), 0);
  const reuse = d.reuse ? d.ids : [], fresh = Math.max(0, slots.length - reuse.length);
  h += '<div class="sec">The plan</div><div class="card"><p style="margin-top:0"><b>' + total.toLocaleString() + ' cards</b> into <b>' + slots.length + ' box' + (slots.length === 1 ? '' : 'es') + '</b>' + (fresh ? ', ' + fresh + ' of them new' : '') + '.</p><ul class="list">' +
    slots.map((s, i) => '<li><span class="qty">' + (i + 1) + '</span><span class="grow"><b>' + esc(i < reuse.length ? S.locs[reuse[i]].name : d.prefix + ' ' + (i + 1) + ' · ' + s.label) + '</b><span class="small mut" style="display:block">' + esc(s.from + ' → ' + s.to) + '</span></span><span class="qty">' + s.n.toLocaleString() + '</span></li>').join('') + '</ul>' +
    (nodata ? '<p class="small mut">' + nodata + ' cards have no card data yet and go at the end. Refresh prices on the Boxes tab to fetch it first.</p>' : '') +
    '<p class="small mut">Cards with no known printing are filed by Scryfall\'s default printing.</p></div>';
  h += '<div class="btnrow"><button class="btn pri wide" data-act="rgstart"' + (total ? '' : ' disabled') + '>' + (fresh ? 'Create ' + fresh + ' new box' + (fresh === 1 ? '' : 'es') + ' and start' : 'Start') + '</button></div>';
  return h;
}
document.addEventListener('change', e => {
  if (!reorgDraft || !e.target.closest || !e.target.closest('#view')) return;
  const d = reorgDraft, id = e.target.id;
  if (e.target.classList.contains('rgbox')) d.ids = [...document.querySelectorAll('.rgbox:checked')].map(x => x.value);
  else if (id === 'rgorder') { if (e.target.value) d.keys = REORG_ORDERS[e.target.value].keys.slice(); }
  else if (e.target.classList.contains('rgk')) { const i = +e.target.dataset.i; d.keys = d.keys.slice(0, i); if (e.target.value) d.keys.push(e.target.value); if (!d.keys.length) d.keys = ['name']; }
  else if (id === 'rgcap') d.cap = Math.max(20, +e.target.value || 1000);
  else if (id === 'rgbrk') d.brk = e.target.checked;
  else if (id === 'rgreuse') d.reuse = e.target.checked;
  else if (id === 'rgprefix') d.prefix = e.target.value.trim() || 'Sorted';
  else return;
  if (location.hash === '#reorg') render();
});
ACTIONS.rgstart = async () => {
  const d = reorgDraft; if (!d) return;
  const slots = reorgSlots(d, d.ids), targets = d.reuse ? d.ids.slice(0, slots.length) : [];
  for (let i = targets.length; i < slots.length; i++) { const l = {kind:'loc', id:uid('l'), type:'box', name:d.prefix + ' ' + (i + 1) + ' · ' + slots[i].label, cards:{}}; await put(l); targets.push(l.id); }
  S.meta.reorg = {ids:d.ids.slice(), keys:d.keys.slice(), cap:d.cap, brk:d.brk, targets, started:Date.now()};
  await put(S.meta); reorgDraft = null; reorgUndo = []; render();
};

function reorgRun(cfg){
  const moves = reorgMoves(cfg), scope = reorgScope(cfg), total = scope.reduce((a, id) => a + sum(S.locs[id].cards), 0), left = moves.reduce((a, m) => a + m.q, 0);
  const slots = reorgSlots(cfg, scope), extra = slots.length - cfg.targets.filter(id => S.locs[id]).length;
  let h = '<div class="hero"><div class="mut small">' + esc('Filed by ' + keysLabel(keysOf(cfg)).toLowerCase()) + '</div><div class="row" style="align-items:flex-end;margin-top:6px"><div class="big">' + (total - left).toLocaleString() + '<span style="font-size:22px;opacity:.7">/' + total.toLocaleString() + '</span></div><div class="grow mut small" style="padding-bottom:6px">cards in the right box</div></div>' +
    '<div class="bar" style="margin-top:10px;background:rgba(255,255,255,.18)"><i style="width:' + (total ? (total - left) / total * 100 : 0) + '%;background:var(--gold)"></i></div></div>';
  if (extra > 0) h += '<div class="note" style="border-left:4px solid var(--miss)">Your collection grew: it now needs ' + extra + ' more box' + (extra === 1 ? '' : 'es') + '. For now the overflow goes into the last box. <button class="btn" data-act="rgmore">Add ' + extra + '</button></div>';
  if (reorgUndo.length) h += '<div class="btnrow" style="margin-top:0"><button class="btn" data-act="rgundo">Undo last move</button></div>';
  if (!moves.length) {
    const empty = cfg.ids.filter(id => S.locs[id] && !cfg.targets.includes(id) && !sum(S.locs[id].cards));
    h += '<div class="note" style="border-left:4px solid var(--ok)"><b>All sorted.</b> Every card is in its new box.</div>';
    h += '<div class="sec">Your boxes now</div><div class="card"><ul class="list">' + cfg.targets.filter(id => S.locs[id]).map(id => '<li>' + locIcon(S.locs[id]) + '<a class="grow" href="#loc-' + esc(id) + '">' + esc(S.locs[id].name) + '</a><span class="qty">' + sum(S.locs[id].cards).toLocaleString() + '</span></li>').join('') + '</ul></div>';
    h += '<div class="btnrow"><a class="btn" href="#labels">Print QR labels</a>' + (empty.length ? '<button class="btn" data-act="rgclean">Remove ' + empty.length + ' empty old box' + (empty.length === 1 ? '' : 'es') + '</button>' : '') + '<button class="btn pri" data-act="rgfinish">Finish</button></div>';
    return h;
  }
  // one step per box to empty, the most cards first; inside it, cards grouped by where they go, in filing order
  const bySrc = {}; for (const m of moves) (bySrc[m.from] = bySrc[m.from] || []).push(m);
  const steps = Object.entries(bySrc).sort((a, b) => b[1].reduce((s, m) => s + m.q, 0) - a[1].reduce((s, m) => s + m.q, 0));
  h += '<p class="small mut">Open one box at a time. Tap a card when it\'s in its new box, or move a whole group at once. Every tap updates your collection.</p>';
  steps.forEach(([src, ms], i) => {
    const n = ms.reduce((s, m) => s + m.q, 0), byT = {}; ms.forEach(m => (byT[m.to] = byT[m.to] || []).push(m));
    h += '<details class="card rgstep"' + (i === 0 ? ' open' : '') + '><summary class="row" style="gap:10px"><span class="qty">' + (i + 1) + '</span><span class="grow"><b>Open ' + esc(S.locs[src].name) + '</b><span class="small mut" style="display:block">pull ' + n.toLocaleString() + ' card' + (n === 1 ? '' : 's') + '</span></span></summary>';
    for (const [to, list] of Object.entries(byT).sort((a, b) => a[1][0].slot - b[1][0].slot)) {
      list.sort((a, b) => a.pos - b.pos);
      const tq = list.reduce((s, m) => s + m.q, 0);
      h += '<div class="row" style="margin:12px 0 4px;gap:8px"><div class="sec grow" style="margin:0">→ ' + esc(S.locs[to].name) + ' (' + tq + ')</div><button class="btn" style="min-height:34px;padding:0 10px" data-act="rgall" data-from="' + esc(src) + '" data-to="' + esc(to) + '">Moved all ' + tq + '</button></div><ul class="list">' +
        list.slice(0, 150).map(m => '<li>' + thumb(m.card, 30) + '<span class="qty">' + m.q + '×</span><span class="grow">' + esc(m.name) + '<span class="small mut" style="display:block">' + esc([m.print && m.print.s ? m.print.s.toUpperCase() + (m.print.n ? ' #' + m.print.n : '') : '', m.print && m.print.f ? 'foil' : '', COLOURS[colourOf(m.card)]].filter(Boolean).join(' · ')) + '</span></span><button class="btn" style="min-height:34px;padding:0 10px" data-act="rgone" data-from="' + esc(src) + '" data-to="' + esc(to) + '" data-key="' + esc(m.key) + '" data-name="' + esc(m.name) + '" data-q="' + m.q + '">Moved</button></li>').join('') +
        (list.length > 150 ? '<li class="small mut">…and ' + (list.length - 150) + ' more. Move these, then the rest appear.</li>' : '') + '</ul>';
    }
    h += '</details>';
  });
  h += '<div class="btnrow"><button class="btn" data-act="rgstop">Stop reorganizing</button></div>';
  return h;
}
async function rgMove(list){
  const done = [];
  for (const m of list) { const n = await moveExact(m.from, m.to, m.name, m.key, m.q); if (n) done.push({...m, q:n}); }
  if (done.length) reorgUndo.push(done);
  render(); return done.reduce((a, m) => a + m.q, 0);
}
ACTIONS.rgone = async (id, a) => { const n = await rgMove([{from:a.dataset.from, to:a.dataset.to, name:a.dataset.name, key:a.dataset.key, q:+a.dataset.q}]); if (n) toast(n + '× ' + a.dataset.name + ' → ' + S.locs[a.dataset.to].name); };
ACTIONS.rgall = async (id, a) => { const list = reorgMoves().filter(m => m.from === a.dataset.from && m.to === a.dataset.to); const n = await rgMove(list); toast(n + ' cards moved to ' + S.locs[a.dataset.to].name); };
ACTIONS.rgundo = async () => { const last = reorgUndo.pop(); if (!last) return; for (const m of last.slice().reverse()) await moveExact(m.to, m.from, m.name, m.key, m.q); toast('Moved back'); render(); };
ACTIONS.rgmore = async () => {
  const cfg = S.meta.reorg, slots = reorgSlots(cfg, reorgScope(cfg));
  for (let i = cfg.targets.filter(id => S.locs[id]).length; i < slots.length; i++) { const l = {kind:'loc', id:uid('l'), type:'box', name:'Sorted ' + (i + 1) + ' · ' + slots[i].label, cards:{}}; await put(l); cfg.targets.push(l.id); }
  await put(S.meta); render();
};
ACTIONS.rgstop = async () => { if (!confirm('Stop reorganizing? Cards you already moved stay where they are, and the new boxes are kept.')) return; delete S.meta.reorg; await put(S.meta); reorgUndo = []; location.hash = 'boxes'; };
ACTIONS.rgfinish = async () => { delete S.meta.reorg; await put(S.meta); reorgUndo = []; toast('Collection reorganized'); location.hash = 'boxes'; };
ACTIONS.rgclean = async () => {
  const cfg = S.meta.reorg; const empty = cfg.ids.filter(id => S.locs[id] && !cfg.targets.includes(id) && !sum(S.locs[id].cards));
  for (const id of empty) await drop(S.locs[id]);
  toast(empty.length + ' empty box' + (empty.length === 1 ? '' : 'es') + ' removed'); render();
};
