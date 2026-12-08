/* ---------- collection: card sheet with printing editor and tags, wishlist, settings ---------- */
const CONDS = ['near mint', 'lightly played', 'moderately played', 'heavily played', 'damaged'];
const LANGS = {en:'English', es:'Spanish', fr:'French', de:'German', it:'Italian', pt:'Portuguese', ja:'Japanese', ko:'Korean', ru:'Russian', zhs:'Chinese (S)', zht:'Chinese (T)', ph:'Phyrexian'};
const tagsOf = n => (S.meta.tags || {})[n] || [];

function sCard(id, name){
  const l = id ? S.locs[id] : null, pr = l ? (l.prints || {})[name] || [] : [];
  const c = cardOf(name, pr[0] && pr[0].id);
  const other = whereIs(name, id), decks = Object.values(S.decks).filter(d => d.cards[name] || (d.side || {})[name]);
  let h = '<div class="cardview">' + (c && c.normal ? '<img alt="' + esc(name) + '" src="' + esc(c.normal) + '">' : '<div class="ph big"></div>') + '</div>';
  h += '<h2 style="margin-top:12px">' + esc(name) + ' <span class="mana">' + mana(c && c.mana) + '</span></h2><div class="small mut">' + esc(c ? c.type + (c.pt ? ' · ' + c.pt : '') + (c.loy ? ' · loyalty ' + c.loy : '') : 'Card details load when you\'re online') + '</div>';
  if (c && c.oracle) h += '<p class="small" style="white-space:pre-line;margin:8px 0">' + esc(c.oracle) + '</p>';
  if (l) {
    const counted = pr.reduce((a, x) => a + x.q, 0), plain = (l.cards[name] || 0) - counted;
    h += '<div class="sec" style="margin-top:12px">' + l.cards[name] + '× in ' + esc(l.name) + '</div><div class="card"><ul class="list">';
    h += pr.map((x, i) => { const k = cardOf(name, x.id), pi = priceInfo(k, x.f), m = x.px ? 0 : pi.v;
      return '<li style="display:block"><div class="row"><span class="qty">' + x.q + '×</span><b class="grow">' + esc(x.sn || (k && k.set_name) || (x.s ? x.s.toUpperCase() : 'Printing not set')) + '</b>' + (m ? '<span class="qty">' + usd(m) + '</span>' : '') + '<button class="btn" style="min-height:34px;padding:0 10px" data-act="pedit" data-id="' + esc(id) + '" data-name="' + esc(name) + '" data-i="' + i + '">Edit</button></div>' +
        '<div class="small mut" style="margin-left:2.6em">' + esc([x.s && x.s.toUpperCase() + (x.n ? ' #' + x.n : ''), x.f ? 'Foil' : 'Non-foil', x.c, LANGS[x.l] || x.l, x.px ? 'Proxy' : '', x.sg ? 'Signed' : '', x.alt ? 'Altered' : ''].filter(Boolean).join(' · ')) + (x.p ? ' · paid ' + esc(money(x.p, x.cu)) : '') + '</div>' +
        (m ? '<div class="small mut" style="margin-left:2.6em">' + esc((x.f ? 'Foil price' : 'Price') + ' from ' + pi.from + (k && k.set_name ? ' for ' + k.set_name + ' #' + k.cn : '') + (pi.note ? ', ' + pi.note : '') + (pi.at ? ' · updated ' + new Date(pi.at).toLocaleDateString([], {month:'short', day:'numeric'}) : '')) + '</div>' : x.px ? '' : '<div class="small mut" style="margin-left:2.6em">No price yet' + (x.id ? '' : '. Tap Edit and pick the exact printing for an accurate price.') + '</div>') + '</li>'; }).join('');
    if (plain > 0) h += '<li><span class="qty">' + plain + '×</span><span class="grow mut small">No details yet</span><button class="btn" style="min-height:34px;padding:0 10px" data-act="pedit" data-id="' + esc(id) + '" data-name="' + esc(name) + '" data-i="-1">Add details</button></li>';
    h += '</ul></div>';
  } else if (c) { const pi = priceInfo(c), pf = priceInfo(c, true); h += '<div class="small" style="margin-top:6px"><b>' + usd(pi.v) + '</b>' + (pf.v && !pf.note && pf.v !== pi.v ? ' · foil ' + usd(pf.v) : '') + '<span class="mut"> · ' + esc(pi.from + ' for ' + c.set_name + ' #' + c.cn + (pi.at ? ', updated ' + new Date(pi.at).toLocaleDateString([], {month:'short', day:'numeric'}) : '')) + '</span></div>'; }
  h += '<label class="f" for="ctags">Tags</label><input type="text" id="ctags" data-name="' + esc(name) + '" value="' + esc(tagsOf(name).join(', ')) + '" placeholder="e.g. trade, ramp, upgrade" autocomplete="off">';
  if (other.length) h += '<div class="small mut" style="margin-top:8px">' + (l ? 'Also in ' : 'In ') + esc(other.map(o => o.qty + '× ' + o.loc.name).join(', ')) + '</div>';
  if (decks.length) h += '<div class="small mut">Used in ' + esc(decks.map(d => d.name).join(', ')) + '</div>';
  h += '<div class="btnrow">' + (c && c.uri ? '<a class="btn" target="_blank" rel="noopener" href="' + esc(c.uri) + '">Scryfall</a>' : '') + '<button class="btn" data-act="towant" data-name="' + esc(name) + '">Want more</button>' + (l ? '<button class="btn" data-act="cremove" data-id="' + esc(id) + '" data-name="' + esc(name) + '">Remove</button><button class="btn pri" data-act="move" data-id="' + esc(id) + '" data-name="' + esc(name) + '">Move</button>' : '') + '<button class="btn" data-act="close">Done</button></div>';
  sheet(h);
}
document.addEventListener('change', async e => {
  if (e.target.id !== 'ctags') return;
  const n = e.target.dataset.name, tags = e.target.value.split(',').map(x => x.trim().toLowerCase()).filter(Boolean);
  S.meta.tags = S.meta.tags || {}; if (tags.length) S.meta.tags[n] = [...new Set(tags)]; else delete S.meta.tags[n];
  await put(S.meta); toast('Tags saved');
});
/* remove copies: from the deck only (card goes to another box), from the deck and the collection, or from the collection only */
function sRemove(id, name){
  const l = S.locs[id]; if (!l || !l.cards[name]) return;
  const dk = l.type === 'deckbox' ? deckOfBox(id) : null, inDeck = !!(dk && (dk.cards[name] || (dk.side || {})[name]));
  const have = l.cards[name], dests = Object.values(S.locs).filter(x => x.id !== id).sort((a, b) => !!b.cards[name] - !!a.cards[name] || (a.type === 'deckbox') - (b.type === 'deckbox') || (a.type === 'binder') - (b.type === 'binder') || a.name.localeCompare(b.name));
  const opt = (v, title, sub, on) => '<label class="check"><input type="radio" name="rmode" value="' + v + '"' + (on ? ' checked' : '') + '> <span><b>' + title + '</b><span class="small mut" style="display:block">' + sub + '</span></span></label>';
  let h = '<h2>Remove ' + esc(name) + '</h2><form id="frm">';
  if (have > 1) h += '<label class="f" for="rmq">How many</label><select id="rmq">' + Array.from({length:have}, (_, i) => '<option' + (i === 0 ? ' selected' : '') + '>' + (i + 1) + '</option>').join('') + '</select>';
  if (inDeck) {
    h += opt('deck', 'Remove from the deck only', 'It comes off the ' + esc(dk.name) + ' list and the card goes to another box.', true);
    h += '<div id="rmdestw" style="margin:0 0 6px 32px"><select id="rmdest" aria-label="Put it in">' + (dests.length ? dests.map(x => '<option value="' + esc(x.id) + '">' + esc(x.name) + '</option>').join('') : '') + '<option value="__new">New storage box</option></select></div>';
    h += opt('both', 'Remove from the deck and my collection', 'Sold, traded or lost. It comes off the list and the copy is deleted.', false);
    h += opt('coll', 'Remove from my collection only', 'The copy is deleted, but the deck still lists it, so it shows as missing.', false);
  } else h += '<p class="small mut">The ' + (have > 1 ? 'copies are' : 'copy is') + ' deleted from ' + esc(l.name) + ' and your collection. To put it somewhere else, use Move instead.</p><input type="hidden" name="rmode" value="coll">';
  h += '<div class="btnrow"><button type="button" class="btn" data-act="close">Cancel</button><button class="btn pri">Remove</button></div></form>';
  sheet(h);
  const sync = () => { const w = $('#rmdestw'), m = document.querySelector('input[name=rmode]:checked'); if (w) w.hidden = !m || m.value !== 'deck'; };
  document.querySelectorAll('input[name=rmode]').forEach(r => r.addEventListener('change', sync)); sync();
  $('#frm').addEventListener('submit', async e => {
    e.preventDefault();
    const q = $('#rmq') ? +$('#rmq').value : 1, m = (document.querySelector('input[name=rmode]:checked') || document.querySelector('input[name=rmode]')).value;
    const taken = takePrints(l, name, q); l.cards[name] -= q; if (l.cards[name] <= 0) delete l.cards[name];
    let where = '';
    if (m === 'deck') {
      let dest = S.locs[$('#rmdest').value];
      if (!dest) { dest = {kind:'loc', id:uid('l'), type:'box', name:'Storage box', cards:{}}; }
      dest.cards[name] = (dest.cards[name] || 0) + q; addPrints(dest, name, taken); await put(dest); where = ' and put in ' + dest.name;
    }
    if (m === 'deck' || m === 'both') {
      let left = q; for (const sec of ['cards', 'side']) { const t = dk[sec] || {}; const k = Math.min(left, t[name] || 0); if (k) { t[name] -= k; left -= k; if (!t[name]) delete t[name]; } }
      if (!dk.cards[name] && !(dk.side || {})[name]) { if (dk.commander === name) dk.commander = null; if (dk.prints) delete dk.prints[name]; }
      await put(dk);
    }
    await put(l); close(); render();
    toast(q + '× ' + name + (m === 'deck' ? ' taken out of ' + dk.name + where : m === 'both' ? ' removed from ' + dk.name + ' and your collection' : ' removed from your collection'));
  });
}
ACTIONS.cremove = (id, a) => sRemove(a.dataset.id, a.dataset.name);
ACTIONS.towant = async (id, a) => { const n = a.dataset.name; S.want.cards[n] = (S.want.cards[n] || 0) + 1; await put(S.want); toast(n + ' on your wishlist'); };

/* edit one printing group (or give plain copies details); can split off part of a group */
async function sPrint(id, name, i){
  const l = S.locs[id]; l.prints = l.prints || {}; const arr = l.prints[name] = l.prints[name] || [];
  const counted = arr.reduce((a, x) => a + x.q, 0), plain = (l.cards[name] || 0) - counted;
  const x = i >= 0 ? arr[i] : {s:'', sn:'', n:'', f:false, r:'', c:'near mint', l:'en', p:0, cu:'USD', id:'', q:plain};
  let prints = [];
  try { const r = await sf('/cards/search?q=' + encodeURIComponent('!"' + name + '"') + '&unique=prints&order=released'); prints = (r.data || []).map(slim); cacheCards(r.data || []); } catch(e) {}
  sheet('<h2>' + esc(name) + '</h2><p class="small mut" style="margin:0">' + x.q + ' cop' + (x.q === 1 ? 'y' : 'ies') + ' in ' + esc(l.name) + '</p><form id="fprint">' +
    '<label class="f" for="pset">Printing</label><select id="pset"><option value="">Not set</option>' + prints.map(p => '<option value="' + esc(p.id) + '"' + (p.id === x.id ? ' selected' : '') + '>' + esc(p.set_name + ' (' + p.set.toUpperCase() + ' #' + p.cn + ')') + '</option>').join('') + (x.id && !prints.some(p => p.id === x.id) ? '<option value="' + esc(x.id) + '" selected>' + esc((x.sn || x.s) + ' #' + x.n) + '</option>' : '') + '</select>' +
    '<div class="row" style="gap:10px"><div class="grow"><label class="f" for="pcond">Condition</label><select id="pcond">' + CONDS.map(c => '<option' + (c === (x.c || '').toLowerCase() ? ' selected' : '') + '>' + c + '</option>').join('') + '</select></div><div class="grow"><label class="f" for="plang">Language</label><select id="plang">' + Object.entries(LANGS).map(([k, v]) => '<option value="' + k + '"' + (k === (x.l || 'en') ? ' selected' : '') + '>' + v + '</option>').join('') + '</select></div></div>' +
    '<div class="checks"><label><input type="checkbox" id="pfoil"' + (x.f ? ' checked' : '') + '> Foil</label><label><input type="checkbox" id="pproxy"' + (x.px ? ' checked' : '') + '> Proxy</label><label><input type="checkbox" id="psigned"' + (x.sg ? ' checked' : '') + '> Signed</label><label><input type="checkbox" id="palt"' + (x.alt ? ' checked' : '') + '> Altered</label></div>' +
    '<div class="row" style="gap:10px"><div class="grow"><label class="f" for="pqty">Apply to how many</label><input type="number" id="pqty" min="1" max="' + x.q + '" value="' + x.q + '" inputmode="numeric"></div><div class="grow"><label class="f" for="ppaid">Price paid each</label><input type="number" id="ppaid" step="0.01" min="0" value="' + (x.p || '') + '" inputmode="decimal"></div></div>' +
    '<div class="btnrow"><button type="button" class="btn" data-act="close">Cancel</button><button class="btn pri">Save</button></div></form>');
  $('#fprint').addEventListener('submit', async e => {
    e.preventDefault();
    const n = Math.max(1, Math.min(x.q, parseInt($('#pqty').value, 10) || x.q)), pid = $('#pset').value, p = prints.find(y => y.id === pid);
    const nx = {...x, q:n, c:$('#pcond').value, l:$('#plang').value, f:$('#pfoil').checked, px:$('#pproxy').checked, sg:$('#psigned').checked, alt:$('#palt').checked, p:parseFloat($('#ppaid').value) || 0, id:pid};
    if (p) Object.assign(nx, {s:p.set, sn:p.set_name, n:p.cn, r:p.rarity}); else if (!pid) Object.assign(nx, {s:'', sn:'', n:''});
    if (i >= 0) { x.q -= n; if (!x.q) arr.splice(i, 1); }
    addPrints(l, name, [nx]); await put(l); close(); render(); sCard(id, name); enrich();
  });
}
ACTIONS.pedit = (id, a) => sPrint(id, a.dataset.name, +a.dataset.i);

/* wishlist */
ROUTES.want = () => {
  header('Wishlist', 'decks');
  const names = Object.keys(S.want.cards).sort(); let tot = 0;
  const rows = names.map(n => { const c = cardOf(n), p = marketOf(c), q = S.want.cards[n]; tot += p * q;
    return '<li>' + thumb(c) + '<span class="qty">' + q + '×</span><button class="grow tapname" data-act="cardinfo" data-name="' + esc(n) + '">' + esc(n) + (p ? '<span class="small mut" style="display:block">' + usd(p) + ' each</span>' : '') + '</button><button class="btn" style="min-height:36px;padding:0 10px" data-act="wantgot" data-name="' + esc(n) + '">Got it</button><button class="btn" style="min-height:36px;padding:0 10px" data-act="wantdel" data-name="' + esc(n) + '" aria-label="Remove">✕</button></li>'; }).join('');
  let h = '<div class="hero"><div class="mut small">Cards you want</div><div class="row" style="align-items:flex-end;margin-top:6px"><div class="big">' + sum(S.want.cards) + '</div><div class="grow mut small" style="padding-bottom:6px">about ' + usd(tot) + ' to buy</div></div></div>';
  h += '<form id="wadd" class="card" style="padding:10px 12px"><input type="search" id="waddq" autocomplete="off" placeholder="Add a card to the wishlist"><div id="waddres" class="ac"></div></form>';
  h += names.length ? '<div class="card"><ul class="list">' + rows + '</ul></div>' : '<div class="note">Nothing yet. Add cards here, or use "Add missing cards to wishlist" on a deck.</div>';
  if (names.length) h += '<div class="btnrow"><button class="btn" data-act="copyval" data-val="' + esc(names.map(n => S.want.cards[n] + ' ' + n).join('\n')) + '">Copy as a list</button></div>';
  return h;
};
let wT = null;
document.addEventListener('input', e => {
  if (e.target.id !== 'waddq') return;
  clearTimeout(wT); const q = e.target.value.trim(), box = $('#waddres'); if (q.length < 2) { box.innerHTML = ''; return; }
  wT = setTimeout(async () => { try { const r = await sf('/cards/autocomplete?q=' + encodeURIComponent(q)); box.innerHTML = (r.data || []).slice(0, 8).map(n => '<button type="button" data-act="wantadd" data-name="' + esc(n) + '">' + esc(n) + '</button>').join(''); } catch(x) { box.innerHTML = '<button type="button" data-act="wantadd" data-name="' + esc(q) + '">Add "' + esc(q) + '"</button>'; } }, 180);
});
document.addEventListener('submit', e => { if (e.target.id === 'wadd') e.preventDefault(); });
ACTIONS.wantadd = async (id, a) => { const n = a.dataset.name; S.want.cards[n] = (S.want.cards[n] || 0) + 1; await put(S.want); render(); enrich(); };
ACTIONS.wantdel = async (id, a) => { delete S.want.cards[a.dataset.name]; await put(S.want); render(); };
ACTIONS.wantgot = (id, a) => {
  const n = a.dataset.name, q = S.want.cards[n];
  sheet('<h2>Got ' + esc(n) + '</h2><form id="fgot"><label class="f" for="gto">Put it in</label><select id="gto">' + locOptions('', l => l.type !== 'deckbox' || true) + '</select><div class="btnrow"><button type="button" class="btn" data-act="close">Cancel</button><button class="btn pri">Add ' + q + ' to collection</button></div></form>');
  $('#fgot').addEventListener('submit', async e => { e.preventDefault(); const l = S.locs[$('#gto').value]; if (!l) return; l.cards[n] = (l.cards[n] || 0) + q; delete S.want.cards[n]; await put(l); await put(S.want); close(); render(); toast(q + '× ' + n + ' added to ' + l.name); });
};

/* settings: price source, currency, backup */
ROUTES.settings = () => {
  header('Settings', DESKTOP.matches ? null : 'boxes');
  const src = srcKey(), cur = S.meta.currency || (SOURCES[src].cur);
  return '<div class="card"><label class="f" for="setsrc" style="margin-top:0">Price source</label><select id="setsrc">' + Object.entries(SOURCES).map(([k, v]) => '<option value="' + k + '"' + (k === src ? ' selected' : '') + '>' + v.label + '</option>').join('') + '</select>' +
    '<label class="f" for="setcur">Show prices in</label><select id="setcur"' + (src === 'cardhoarder' ? ' disabled' : '') + '>' + ['USD', 'CAD', 'EUR', 'GBP', 'AUD'].map(c => '<option' + (c === cur ? ' selected' : '') + '>' + c + '</option>').join('') + '</select>' +
    '<p class="small mut">Prices come from Scryfall, which carries TCGplayer (USD), Cardmarket (EUR) and Cardhoarder (MTGO) once a day. Other currencies use the European Central Bank rate. Card Kingdom prices update once a day (' + (CK && CK.date ? 'last ' + CK.date : 'loads when you pick it') + '); cards it doesn\'t list fall back to TCGplayer. Star City Games prices aren\'t available from a free source.</p>' +
    (S.meta.pricesAt ? '<p class="small">Last updated ' + new Date(S.meta.pricesAt).toLocaleString() + '</p>' : '') + '<button class="btn" data-act="prices">Refresh prices now</button></div>' +
    orgCard() + syncCard() + '<div class="card"><b>Backup</b><p class="small mut">' + (Sync.on() ? 'Your collection syncs to your account. A backup file is still a good idea now and then.' : 'Your collection is saved on this device only. Save a backup now and then.') + '</p><div class="btnrow"><button class="btn" data-act="backup">Save backup</button><label class="btn">Restore backup<input type="file" id="restore" accept=".json,application/json" hidden></label></div></div>' +
    '<div class="card"><b>Labels</b><p class="small mut">QR labels for every box and deckbox.</p><a class="btn" href="#labels">QR labels</a></div>' +
    '<p class="small mut" style="text-align:center">DeckPull version ' + APP_VERSION + '</p>';
};
document.addEventListener('change', async e => {
  if (e.target.id === 'setsrc') { S.meta.source = e.target.value; S.meta.srcPicked = true; if (e.target.value !== 'cardhoarder' && !S.meta.currency) S.meta.currency = SOURCES[e.target.value].cur; await put(S.meta); await loadFx(); render(); loadCK(); }
  if (e.target.id === 'setcur') { S.meta.currency = e.target.value; await put(S.meta); await loadFx(); render(); }
});
