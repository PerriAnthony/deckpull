/* ---------- After the game: scan cards back (#return) ----------
   Anthony's rule (2026-12-09): staples go back to the staples tray, every other card stays in its deck.
   A staple is a card the tray holds or has held (tray.known, recorded whenever cards leave or enter the tray), or one
   in STAPLE_MIN+ decks. Scanning a card says TRAY or STAYS IN <deck> in big letters and moves a tray card at once;
   each move can be undone. Without a camera, the same list can be sent back with one button per deck. */

let retLog = [];   // [{name, deck, from, to}] moves made this session, newest last
const retDecks = () => { const sel = nightSel(); return (sel.length ? sel : Object.keys(S.decks)).map(id => S.decks[id]).filter(Boolean); };
function trayKnows(n){ const t = trayLoc(); return !!(t && (((t.cards || {})[n]) || (t.known || {})[n])); }
const isTrayCard = n => !!trayLoc() && (trayKnows(n) || (stapleDecks().get(n) || []).length >= STAPLE_MIN);

// cards in the played decks' deckboxes that belong in the tray
function retPending(){
  const out = [];
  for (const d of retDecks()) { const home = S.locs[d.home]; if (!home) continue; for (const [n, q] of Object.entries(home.cards || {})) if (q > 0 && isTrayCard(n)) out.push({name:n, qty:q, deck:d}); }
  return out;
}
function retVerdict(name){
  const decks = retDecks().filter(d => S.locs[d.home] && (S.locs[d.home].cards[name] || 0) > 0);
  if (!decks.length) return {kind:'none', name};
  const d = decks[0];
  return isTrayCard(name) ? {kind:'tray', name, deck:d} : {kind:'stay', name, deck:d};
}
async function retMove(name, d, qty){
  const t = trayLoc(); if (!t) return;
  const n = Math.min(qty || 1, (S.locs[d.home].cards[name] || 0)); if (!n) return;
  await applyMoves([{name, qty:n, from:d.home, to:t.id}]);
  retLog.push({name, qty:n, deck:d.name, from:d.home, to:t.id});
}

ROUTES.return = () => {
  header('After the game', 'decks');
  const t = trayLoc(), decks = retDecks();
  if (!t) return '<div class="note"><b>Mark a staples tray first.</b> Open the box you use for shared staples, tap Settings, and tick "This is my staples tray". Then cards scanned here know where to go.</div>';
  setTimeout(() => { if (window.startCardScan) startCardScan(); }, 0);
  const pend = retPending(), last = retLog[retLog.length - 1];
  const v = retHitV;
  let verdict = '';
  if (v) verdict = v.kind === 'tray' ? '<div class="retv tray"><b>TRAY</b><span>' + esc(v.name) + ' went back to ' + esc(t.name) + '</span></div>'
    : v.kind === 'stay' ? '<div class="retv stay"><b>STAYS</b><span>' + esc(v.name) + ' stays in ' + esc(v.deck.name) + '</span></div>'
    : '<div class="retv none"><b>NOT HERE</b><span>' + esc(v.name) + ' isn\'t in ' + (decks.length === 1 ? esc(decks[0].name) : 'these decks') + '</span></div>';
  return '<div class="scanwrap"><div class="small mut">' + (nightSel().length ? 'Decks from game night: ' + esc(decks.map(d => d.name).join(', ')) : 'Checking all decks') + ' · <a href="#night">change</a></div>' +
    '<div class="scanarea"><div class="scanbox card-scan"><video id="cam" playsinline muted autoplay></video><div class="cardguide"><i class="tband"></i><i class="bband"></i></div><p id="scanmsg">' + (cardScan ? 'Scan each card. Staples go back to the tray.' : 'Starting camera…') + '</p></div></div>' +
    '<div id="scanhit">' + verdict + '</div>' +
    '<div class="row" style="gap:8px"><button class="btn grow" data-act="retlist">' + (n => n ? n + ' staple' + (n === 1 ? '' : 's') + ' still out' : 'All staples are back') (pend.reduce((a, x) => a + x.qty, 0)) + '</button>' + (last ? '<button class="btn" data-act="retundo">Undo ' + esc(last.name) + '</button>' : '') + '</div></div>';
};
let retHitV = null;
// the card scanner calls this instead of its own "Add to box" when this page is open
window.scanHook = async c => {
  if (!location.hash.startsWith('#return')) return false;
  const v = retVerdict(c.name); retHitV = v;
  if (v.kind === 'tray') await retMove(c.name, v.deck, 1);
  if (navigator.vibrate) navigator.vibrate(v.kind === 'tray' ? [40, 40, 40] : 30);
  render(); return true;
};
ACTIONS.retundo = async () => { const m = retLog.pop(); if (!m) return; await applyMoves([{name:m.name, qty:m.qty, from:m.to, to:m.from}]); retHitV = null; render(); toast(m.name + ' is back in ' + m.deck); };
ACTIONS.retlist = () => {
  const pend = retPending(), t = trayLoc();
  if (!pend.length) { sheet('<h2>All staples are back</h2><p class="mut">Nothing in these decks belongs in ' + esc(t.name) + '.</p><div class="btnrow"><button class="btn pri" data-act="close">OK</button></div>'); return; }
  const by = {}; pend.forEach(x => (by[x.deck.id] = by[x.deck.id] || []).push(x));
  sheet('<h2>Staples still in decks</h2><p class="small mut">These go back to ' + esc(t.name) + '. Scan them, or send a whole deck\'s back at once.</p>' +
    Object.values(by).map(xs => '<div class="sec" style="margin:14px 0 4px">' + esc(xs[0].deck.name) + '</div><ul class="list">' + xs.map(x => '<li>' + thumb(cardOf(x.name), 30) + '<span class="qty">' + x.qty + '×</span><span class="grow">' + esc(x.name) + '</span></li>').join('') + '</ul><button class="btn wide" style="margin-top:6px" data-act="retall" data-id="' + esc(xs[0].deck.id) + '">Send these ' + xs.reduce((a, x) => a + x.qty, 0) + ' to the tray</button>').join('') +
    '<div class="btnrow"><button class="btn" data-act="close">Close</button></div>');
};
ACTIONS.retall = async id => {
  const d = S.decks[id]; const xs = retPending().filter(x => x.deck.id === id);
  for (const x of xs) await retMove(x.name, d, x.qty);
  close(); render(); toast(xs.reduce((a, x) => a + x.qty, 0) + ' cards back in the tray');
};
