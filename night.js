/* ---------- Staples tray, game night for several decks, and where a card sits inside a box ----------
   Staples tray: one storage box or binder marked loc.tray. Pull lists take cards from it first, put-backs of staples
   go to it, and its page lists staples that are out in decks and cards worth moving in (in STAPLE_MIN+ decks).
   Game night (#night): pick several decks, get one walk through your boxes that never takes a card one chosen deck
   needs to build another, with a warning for each card the chosen decks fight over.
   Box order (S.meta.org.keys): how the person files cards in storage boxes and binders. Pull lists sort each stop in
   that order, show section headers (Blue, C, DMU…) and say when the last card of a section is ticked. */

const STAPLE_MIN = 3;   // a card is a staple suggestion once it is in this many decks (Anthony, 2026-12-08)
const BASICS = /^(snow-covered )?(plains|island|swamp|mountain|forest|wastes)$/i;
const trayLoc = () => Object.values(S.locs).find(l => l.tray && l.type !== 'deckbox') || null;

// name -> [decks whose main list has it]; basics left out
function stapleDecks(){
  const m = new Map();
  for (const d of Object.values(S.decks)) for (const n of Object.keys(d.cards || {})) { if (BASICS.test(n)) continue; (m.get(n) || m.set(n, []).get(n)).push(d); }
  return m;
}
function isStaple(name){ const t = trayLoc(); return !!(t && ((t.cards || {})[name] || (t.known || {})[name])) || ((stapleDecks().get(name) || []).length >= STAPLE_MIN); }

/* ----- box order: sections inside a box ----- */
const ORG_KEYS = {color:'Colour', name:'Letter (A–Z)', set:'Set', type:'Card type', rarity:'Rarity'};
const ORG_PRESETS = [
  {keys:['color', 'name'], label:'Colour, then letter'},
  {keys:['name'], label:'Letter only (A–Z)'},
  {keys:['set', 'name'], label:'Set, then letter'},
  {keys:['color', 'set', 'name'], label:'Colour, then set, then letter'},
  {keys:['set', 'color', 'name'], label:'Set, then colour, then letter'},
  {keys:['type', 'name'], label:'Card type, then letter'}
];
const orgKeys = () => (S.meta.org && S.meta.org.keys && S.meta.org.keys.length ? S.meta.org.keys : null);
// what the person sees on a divider: every level but the last letter/number, joined (Blue · DMU)
function orgSection(g, keys){ const lv = keys.filter((k, i) => !(i === keys.length - 1 && (k === 'name' || k === 'num'))); return lv.length ? lv.map(k => primaryLabel(g, k)).join(' · ') : primaryLabel(g, keys[0]); }
function orgHint(g, keys){ const last = keys[keys.length - 1]; return last === 'name' && keys.length > 1 ? 'around ' + primaryLabel(g, 'name') : ''; }

// The checklist rows for one stop of a pull list. items: {name, qty, key, note?}. Storage boxes and binders are
// sorted in the person's box order with a header per section; deckboxes keep the order given.
function stopRows(l, items){
  const row = (x, sec) => { const on = picks[x.key] === true; return '<label class="chk' + (on ? ' done' : '') + '"' + (sec ? ' data-sec="' + esc(sec) + '"' : '') + '><input type="checkbox" data-pick="' + esc(x.key) + '"' + (on ? ' checked' : '') + '>' + thumb(cardOf(x.name), 40) + '<span class="qty">' + x.qty + '×</span><span class="nm grow">' + esc(x.name) + (x.note ? '<span class="small mut" style="display:block">' + esc(x.note) + '</span>' : '') + '</span>' + (x.hint ? '<span class="where">' + esc(x.hint) + '</span>' : '') + '</label>'; };
  const keys = orgKeys();
  if (!keys || l.type === 'deckbox') return items.map(x => row(x)).join('');
  const gs = items.map(x => ({...x, key:x.key, card:groupCard(x.name, ((l.prints || {})[x.name] || [])[0]), name:x.name}));
  gs.sort((a, b) => { for (const k of keys) { const p = sortVal(a, k), q = sortVal(b, k); if (p < q) return -1; if (p > q) return 1; } return 0; });
  let h = '', cur = null;
  for (const g of gs) {
    const sec = orgSection(g, keys);
    if (sec !== cur) { h += '<div class="orgsec">' + esc(sec) + '</div>'; cur = sec; }
    h += row({...g, hint:orgHint(g, keys)}, sec);
  }
  return h;
}
// Ticking the last card of a section: say so, and name the next one
document.addEventListener('change', e => {
  const lab = e.target.closest && e.target.closest('label.chk[data-sec]'); if (!lab || !e.target.checked) return;
  const stop = lab.closest('.stop'), sec = lab.dataset.sec; if (!stop) return;
  const same = [...stop.querySelectorAll('label.chk')].filter(x => x.dataset.sec === sec);
  if (same.some(x => !x.querySelector('input').checked)) return;
  const all = [...stop.querySelectorAll('label.chk[data-sec]')], next = all.slice(all.indexOf(lab) + 1).find(x => x.dataset.sec !== sec && !x.querySelector('input').checked);
  const first = all.find(x => x.dataset.sec !== sec && !x.querySelector('input').checked);
  toast('End of the ' + sec + ' section.' + ((next || first) ? ' Next: ' + (next || first).dataset.sec + '.' : ' This box is done.'));
});

function orgCard(){
  const keys = orgKeys() || [], cur = keys.join(','), preset = ORG_PRESETS.find(p => p.keys.join(',') === cur);
  const lv = i => '<select id="orglv' + i + '" aria-label="Level ' + (i + 1) + '"><option value="">' + (i ? 'Nothing more' : 'Not organized') + '</option>' + Object.entries(ORG_KEYS).map(([k, v]) => '<option value="' + k + '"' + (keys[i] === k ? ' selected' : '') + '>' + v + '</option>').join('') + '</select>';
  return '<div class="card" id="orgcard"><b>How your boxes are organized</b><p class="small mut">Pull lists then go through each storage box in this order, show its sections, and tell you when you reach the end of one.</p>' +
    '<label class="f" for="orgpre">Quick pick</label><select id="orgpre"><option value="">' + (keys.length && !preset ? 'Custom' : 'Choose…') + '</option>' + ORG_PRESETS.map((p, i) => '<option value="' + i + '"' + (p === preset ? ' selected' : '') + '>' + p.label + '</option>').join('') + '</select>' +
    '<label class="f">Or set each level</label><div class="row" style="gap:8px;flex-wrap:wrap">' + lv(0) + lv(1) + lv(2) + '</div>' +
    '<p class="small mut" style="margin-top:12px"><b>Tip:</b> put a divider card at the start of every section so the hints match what you see. Colour dividers (White, Blue, Black, Red, Green, Multicolour, Colourless, Lands), A–Z letter tabs, or one divider per set all work, and you can combine them, for example colour dividers with letter tabs inside each colour.' + (S.meta.reorg ? ' Reorganize collection can file every box in this order for you.' : '') + '</p></div>';
}
document.addEventListener('change', async e => {
  const id = e.target.id; if (id !== 'orgpre' && !/^orglv\d$/.test(id)) return;
  let keys;
  if (id === 'orgpre') { if (e.target.value === '') return; keys = ORG_PRESETS[+e.target.value].keys.slice(); }
  else { keys = [0, 1, 2].map(i => $('#orglv' + i).value).filter(Boolean).filter((k, i, a) => a.indexOf(k) === i); }
  if (keys.length && keys[keys.length - 1] !== 'name' && !keys.includes('name')) keys.push('name');   // letter last, so a section is in A–Z order
  S.meta.org = keys.length ? {keys} : null; await put(S.meta); render(); toast(keys.length ? 'Box order saved' : 'Box order cleared');
});
const orgNudge = () => orgKeys() ? '' : '<div class="note small">Tell DeckPull how your boxes are organized (colour, letter, set) and pull lists will go through each box in that order. <a href="#settings">Set it up</a></div>';

/* ----- staples tray: its own panel on the box page, a badge and a nudge on Boxes ----- */
function stapleSuggestions(){
  const t = trayLoc(), out = [];
  for (const [n, ds] of stapleDecks()) {
    if (ds.length < STAPLE_MIN || (t && (t.cards || {})[n])) continue;
    const loose = Object.values(S.locs).filter(l => l.type !== 'deckbox' && !l.tray && (l.cards || {})[n]).reduce((a, l) => a + l.cards[n], 0);
    if (loose) out.push({name:n, decks:ds, loose});
  }
  return out.sort((a, b) => b.decks.length - a.decks.length || a.name.localeCompare(b.name));
}
function trayPanel(l){
  const sd = stapleDecks(), names = [...sd.keys()];
  const outs = [];
  for (const n of names) {
    const ds = sd.get(n); if (!(l.cards[n] || ds.length >= STAPLE_MIN)) continue;
    const inDecks = ds.filter(d => S.locs[d.home] && (S.locs[d.home].cards[n] || 0) > 0).map(d => d.name);
    if (inDecks.length) outs.push({name:n, inDecks});
  }
  outs.sort((a, b) => a.name.localeCompare(b.name));
  const sug = stapleSuggestions();
  let h = '<div class="card stop tray"><div class="stophead"><span class="ico k-box">' + ICON.box + '</span><h3>Staples tray</h3></div><div class="small mut">Pull lists take cards from here first, and staples are put back here.</div>' + (outs.length ? '<a class="btn wide" style="margin-top:10px" href="#return">After the game: scan cards back</a>' : '');
  h += '<div class="sec" style="margin:14px 0 4px">Out in decks right now (' + outs.length + ')</div>' + (outs.length ? '<ul class="list">' + outs.map(o => '<li>' + thumb(cardOf(o.name), 30) + '<span class="grow">' + esc(o.name) + '</span><span class="where">' + esc(o.inDecks.join(', ')) + '</span></li>').join('') + '</ul>' : '<p class="small mut">Every staple is in the tray.</p>');
  if (sug.length) h += '<div class="sec" style="margin:14px 0 4px">Worth moving in (' + sug.length + ')</div><p class="small mut" style="margin:0 0 4px">In ' + STAPLE_MIN + ' or more of your decks and sitting in another box.</p><ul class="list">' + sug.map(s => '<li>' + thumb(cardOf(s.name), 30) + '<span class="grow">' + esc(s.name) + '<span class="small mut" style="display:block">' + s.decks.length + ' decks · ' + s.loose + ' loose</span></span><button class="btn" style="min-height:34px" data-act="traymove" data-id="' + esc(l.id) + '" data-name="' + esc(s.name) + '">Move in</button></li>').join('') + '</ul><button class="btn wide" style="margin-top:8px" data-act="traymoveall" data-id="' + esc(l.id) + '">Move all ' + sug.length + ' in</button>';
  return h + '</div>';
}
async function trayMoveIn(trayId, names){
  const moves = [];
  for (const n of names) for (const l of Object.values(S.locs)) if (l.type !== 'deckbox' && l.id !== trayId && (l.cards || {})[n]) moves.push({name:n, qty:l.cards[n], from:l.id, to:trayId});
  await applyMoves(moves); render();
  toast(moves.reduce((a, m) => a + m.qty, 0) + ' cards moved to the tray');
}
ACTIONS.traymove = (id, a) => trayMoveIn(id, [a.dataset.name]);
ACTIONS.traymoveall = id => trayMoveIn(id, stapleSuggestions().map(s => s.name));
function trayNudge(){
  if (trayLoc() || Object.keys(S.decks).length < STAPLE_MIN) return '';
  const n = stapleSuggestions().length; if (!n) return '';
  return '<div class="note small"><b>' + n + ' card' + (n === 1 ? ' is' : 's are') + ' in ' + STAPLE_MIN + ' or more of your decks.</b> Mark one box as your staples tray (open the box, then Settings) and pull lists will take staples from it first.</div>';
}

/* ----- game night: several decks in one walk ----- */
function nightSel(){ return ((S.meta.night || {}).decks || []).filter(id => S.decks[id]); }
// Every chosen deck keeps what its own deckbox already holds. The rest comes from the tray, then other storage, then
// spare copies in chosen deckboxes, then decks you aren't playing. Decks are served in the order they were picked.
function planMulti(ids){
  const decks = ids.map(id => S.decks[id]).filter(Boolean), homes = new Set(decks.map(d => d.home));
  const avail = {}; for (const l of Object.values(S.locs)) avail[l.id] = {...(l.cards || {})};
  const wantOf = d => ({...(d.stickers || {}), ...d.cards});
  for (const d of decks) { const a = avail[d.home] || {}; for (const [n, q] of Object.entries(deckKeeps(d))) if (a[n]) a[n] -= Math.min(a[n], q); }   // sideboard/maybeboard copies stay put too
  const rank = l => l.tray ? 0 : l.type !== 'deckbox' ? 1 : homes.has(l.id) ? 2 : 3;
  const srcs = Object.values(S.locs).sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name));
  const moves = [], missing = [], clash = [], need = {};
  for (const d of decks) {
    const have = (S.locs[d.home] || {cards:{}}).cards || {};
    for (const [n, q] of Object.entries(wantOf(d))) {
      let left = q - Math.min(have[n] || 0, q); if (left <= 0) continue;
      (need[n] = need[n] || []).push(d);
      for (const l of srcs) {
        if (left <= 0) break; if (l.id === d.home) continue;
        const k = Math.min(left, avail[l.id][n] || 0); if (!k) continue;
        avail[l.id][n] -= k; left -= k;
        moves.push({name:n, qty:k, from:l.id, to:d.home, deck:d.name, borrow:rank(l) === 3});
      }
      if (left > 0) missing.push({name:n, qty:left, deck:d.name});
    }
  }
  // clashes: a card two or more chosen decks want, where you don't own enough for all of them
  const owned = n => Object.values(S.locs).reduce((a, l) => a + ((l.cards || {})[n] || 0), 0);
  const wanted = {}; for (const d of decks) for (const [n, q] of Object.entries(wantOf(d))) (wanted[n] = wanted[n] || []).push({d, q});
  for (const [n, ws] of Object.entries(wanted)) {
    if (ws.length < 2) continue; const tot = ws.reduce((a, w) => a + w.q, 0), own = owned(n);
    if (tot > own) clash.push({name:n, decks:ws.map(w => w.d.name), own, short:missing.filter(m => m.name === n)});
  }
  // spare copies left in chosen deckboxes go home
  const storage = Object.values(S.locs).filter(l => l.type !== 'deckbox'), tray = trayLoc();
  for (const d of decks) {
    const a = avail[d.home] || {};
    for (const [n, q] of Object.entries(a)) {
      if (q <= 0) continue;
      const owner = Object.values(S.decks).find(o => !homes.has(o.home) && o.cards[n] && S.locs[o.home] && (S.locs[o.home].cards[n] || 0) < o.cards[n]);
      const dest = owner ? S.locs[owner.home] : (tray && isStaple(n) ? tray : storage.find(l => (l.cards || {})[n]) || storage[0]);
      if (dest) moves.push({name:n, qty:q, from:d.home, to:dest.id, back:true, deck:owner ? owner.name : ''});
    }
  }
  return {decks, moves, missing, clash};
}
function nightMoves(all){ const p = planMulti(nightSel()); return p.moves.filter((m, i) => all || picks['n' + i + m.name] === true); }
function nightBar(){
  const sel = nightSel(); if (sel.length < 1) return '';
  const n = nightMoves().reduce((a, x) => a + x.qty, 0);
  return n ? '<button class="btn pri wide" data-act="nightgo">Confirm ' + n + ' card' + (n === 1 ? '' : 's') + ' moved</button>' : (nightMoves(true).length ? '<button class="btn wide" disabled>Tick cards as you pull them</button>' : '');
}
ROUTES.night = () => {
  header('Game night', 'decks');
  const sel = nightSel(), decks = Object.values(S.decks).sort((a, b) => a.name.localeCompare(b.name));
  let h = '<p class="mut" style="margin:0 0 12px">Pick the decks you\'re bringing. You get one walk through your boxes, and no deck gives up a card another one needs.</p>';
  h += '<div class="card">' + decks.map(d => { const i = sel.indexOf(d.id); return '<label class="chk"><input type="checkbox" data-night="' + esc(d.id) + '"' + (i >= 0 ? ' checked' : '') + '><span class="nm grow">' + esc(d.name) + '<span class="small mut" style="display:block">' + esc(d.commander || '') + '</span></span>' + (i >= 0 ? '<span class="pill" style="background:var(--line)">' + (i + 1) + '</span>' : '') + '</label>'; }).join('') + '</div>';
  if (sel.length) h += '<a class="btn wide" style="margin-bottom:12px" href="#return">After the game: scan cards back</a>';
  if (!sel.length) return h + '<p class="small mut">Decks are served in the order you tick them when there aren\'t enough copies for everyone.</p>';
  const p = planMulti(sel);
  if (p.clash.length) h += '<div class="card stop miss"><div class="stophead"><span class="ico" style="color:var(--miss)"><svg viewBox="0 0 24 24"><path d="M12 3l10 18H2z"/><path d="M12 10v5M12 18v.5"/></svg></span><h3>Not enough to go around</h3></div>' +
    p.clash.map(c => '<div style="padding:8px 0;border-top:1px solid var(--line)"><b>' + esc(c.name) + '</b><div class="small">' + esc(c.decks.join(' and ')) + ' all want it. You own ' + c.own + '.' + (c.short.length ? ' ' + esc(c.short.map(s => s.deck).join(', ')) + ' goes without: proxy it or swap it out.' : '') + '</div></div>').join('') + '</div>';
  const pu = p.moves.filter(m => !m.back);
  h += orgNudge();
  if (!p.moves.length) h += '<div class="note"><b>Nothing to pull.</b> ' + (p.missing.length ? 'Only cards you don\'t own are missing.' : 'Every deck is complete.') + '</div>';
  else h += '<p class="small mut">' + pu.reduce((a, m) => a + m.qty, 0) + ' cards to pull for ' + sel.length + ' deck' + (sel.length === 1 ? '' : 's') + '. Tick each card as it goes in, then confirm.</p>';
  const groups = {}; p.moves.forEach((m, i) => { if (m.back) return; (groups[m.from] = groups[m.from] || []).push({...m, key:'n' + i + m.name, note:'for ' + m.deck}); });
  const rank = l => l.tray ? 0 : l.type !== 'deckbox' ? 1 : 2;
  Object.keys(groups).sort((a, b) => rank(S.locs[a]) - rank(S.locs[b]) || S.locs[a].name.localeCompare(S.locs[b].name)).forEach((lid, si) => {
    const l = S.locs[lid], owner = l.type === 'deckbox' ? deckOfBox(lid) : null;
    h += '<div class="card stop' + (owner ? ' borrow' : '') + (l.tray ? ' tray' : '') + '"><div class="stophead">' + locIcon(l) + '<h3>' + (si + 1) + '. ' + esc(l.name) + '</h3><span class="small mut">' + groups[lid].reduce((a, x) => a + x.qty, 0) + ' cards</span></div>' +
      (owner && !sel.includes(owner.id) ? '<div class="small mut" style="margin-bottom:4px">Borrowing from <b>' + esc(owner.name) + '</b>, which you aren\'t bringing.</div>' : owner ? '<div class="small mut" style="margin-bottom:4px">Spare copies in <b>' + esc(owner.name) + '</b>\'s deckbox.</div>' : '') +
      stopRows(l, groups[lid]) + '</div>';
  });
  const back = p.moves.map((m, i) => ({...m, key:'n' + i + m.name})).filter(m => m.back);
  if (back.length) h += '<div class="card stop back"><div class="stophead"><span class="ico">' + ICON.box + '</span><h3>Put back</h3></div><div class="small mut">In a deckbox you\'re bringing but not on its list.</div>' +
    back.map(x => { const on = picks[x.key] === true; return '<label class="chk' + (on ? ' done' : '') + '"><input type="checkbox" data-pick="' + esc(x.key) + '"' + (on ? ' checked' : '') + '><span class="qty">' + x.qty + '×</span><span class="nm grow">' + esc(x.name) + '<span class="small mut" style="display:block">from ' + esc(S.locs[x.from].name) + '</span></span><span class="where">to ' + esc(S.locs[x.to].name) + '</span></label>'; }).join('') + '</div>';
  const miss = p.missing.filter(m => !p.clash.some(c => c.name === m.name));
  if (miss.length) h += '<div class="card stop miss"><div class="stophead"><h3>Not in your collection</h3></div><ul class="list">' + miss.map(m => '<li><span class="qty">' + m.qty + '×</span><span class="grow">' + esc(m.name) + '</span><span class="where">' + esc(m.deck) + '</span></li>').join('') + '</ul></div>';
  return h;
};
ROUTES.night.bar = nightBar;
document.addEventListener('change', async e => {
  const id = e.target.dataset && e.target.dataset.night; if (id === undefined) return;
  let sel = nightSel().filter(x => x !== id); if (e.target.checked) sel.push(id);
  S.meta.night = {decks:sel}; picks = {}; await put(S.meta); render();
});
ACTIONS.nightgo = async (id, a) => {
  const moves = nightMoves(); if (!moves.length) return;
  a.disabled = true; await applyMoves(moves);
  lastUndo = moves.map(m => ({name:m.name, qty:m.qty, from:m.to, to:m.from}));
  picks = {}; render(); toast('Done. ' + moves.reduce((s, m) => s + m.qty, 0) + ' cards moved, boxes updated');
};
ACTIONS.nightundo = async () => { if (lastUndo) { await applyMoves(lastUndo); lastUndo = null; render(); toast('Swap undone'); } };
