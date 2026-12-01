/* ---------- search: your whole collection with filters and saved searches, plus all of Scryfall ---------- */
let SQ = {text:'', colors:'', type:'', rarity:'', loc:'', sort:'name', foil:false, free:false};
let sfResults = null, sfQuery = '';
const COLORS = ['W', 'U', 'B', 'R', 'G', 'C'];

/* text tokens: t:creature o:"draw a card" c:wu id:wu r:rare mv>=3 mv=2 usd>5 is:foil is:proxy tag:trade in:binder set:mh2 */
function parseQ(text){
  const toks = [], re = /(-?)(\w+)(:|>=|<=|>|<|=)("[^"]*"|\S+)|"([^"]*)"|(\S+)/g; let m;
  while ((m = re.exec(text))) {
    if (m[2]) toks.push({neg:!!m[1], k:m[2].toLowerCase(), op:m[3], v:m[4].replace(/^"|"$/g, '').toLowerCase()});
    else toks.push({k:'name', v:(m[5] || m[6]).toLowerCase()});
  }
  return toks;
}
function cmp(a, op, b){ return op === '>' ? a > b : op === '<' ? a < b : op === '>=' ? a >= b : op === '<=' ? a <= b : a === b; }
function matchTok(t, e){
  const c = e.card || {}, v = t.v;
  let ok;
  switch (t.k) {
    case 'name': ok = e.name.toLowerCase().includes(v); break;
    case 't': case 'type': ok = (c.type || '').toLowerCase().includes(v); break;
    case 'o': case 'oracle': ok = v.split(/\s+/).every(w => (c.oracle || '').toLowerCase().includes(w)); break;
    case 'c': case 'color': { const cs = (c.colors || []); ok = v === 'c' ? !cs.length : [...v.toUpperCase()].every(x => cs.includes(x)); break; }
    case 'id': case 'ci': ok = (c.ci || []).every(x => v.toUpperCase().includes(x)); break;
    case 'r': case 'rarity': ok = (c.rarity || '').startsWith(v); break;
    case 'mv': case 'cmc': ok = cmp(c.cmc || 0, t.op === ':' ? '=' : t.op, +v); break;
    case 'usd': case 'price': ok = cmp(e.price, t.op === ':' ? '>=' : t.op, +v); break;
    case 'is': ok = v === 'foil' ? e.foil : v === 'proxy' ? e.proxy : v === 'signed' ? e.signed : v === 'free' ? !e.decks.length : v === 'commander' ? (c.type || '').includes('Legendary') && (c.type || '').includes('Creature') : false; break;
    case 'tag': ok = tagsOf(e.name).some(x => x.includes(v)); break;
    case 'in': ok = e.locs.some(x => x.loc.name.toLowerCase().includes(v)); break;
    case 'set': case 's': ok = e.sets.includes(v) || (c.set || '') === v; break;
    case 'f': case 'format': ok = ((c.legal || {})[v] || '') === 'legal'; break;
    default: ok = true;
  }
  return t.neg ? !ok : ok;
}
function collectionIndex(){
  const by = {};
  for (const l of Object.values(S.locs)) for (const [n, q] of Object.entries(l.cards)) {
    const e = by[n] = by[n] || {name:n, qty:0, locs:[], foil:false, proxy:false, signed:false, sets:[], value:0};
    e.qty += q; e.locs.push({loc:l, qty:q});
    for (const x of (l.prints || {})[n] || []) { if (x.f) e.foil = true; if (x.px) e.proxy = true; if (x.sg) e.signed = true; if (x.s) e.sets.push(x.s); }
  }
  const inDecks = {}; for (const d of Object.values(S.decks)) for (const n of Object.keys(d.cards)) (inDecks[n] = inDecks[n] || []).push(d.name);
  for (const e of Object.values(by)) { e.card = cardOf(e.name); e.price = marketOf(e.card); e.value = e.price * e.qty; e.decks = inDecks[e.name] || []; }
  return Object.values(by);
}
function runSearch(){
  let toks = parseQ(SQ.text);
  if (SQ.colors) toks.push({k:'id', v:SQ.colors.toLowerCase()});
  if (SQ.type) toks.push({k:'t', v:SQ.type.toLowerCase()});
  if (SQ.rarity) toks.push({k:'r', v:SQ.rarity});
  if (SQ.foil) toks.push({k:'is', v:'foil'});
  if (SQ.free) toks.push({k:'is', v:'free'});
  let list = collectionIndex();
  if (SQ.loc) list = list.filter(e => e.locs.some(x => x.loc.id === SQ.loc));
  list = list.filter(e => toks.every(t => matchTok(t, e)));
  const s = SQ.sort;
  list.sort(s === 'price' ? (a, b) => b.price - a.price : s === 'value' ? (a, b) => b.value - a.value : s === 'mv' ? (a, b) => ((a.card || {}).cmc || 0) - ((b.card || {}).cmc || 0) || a.name.localeCompare(b.name) : s === 'qty' ? (a, b) => b.qty - a.qty : (a, b) => a.name.localeCompare(b.name));
  return list;
}
const hasFilter = () => SQ.text.trim() || SQ.colors || SQ.type || SQ.rarity || SQ.loc || SQ.foil || SQ.free;

ROUTES.find = () => {
  header('Search');
  const saved = S.meta.saved || [];
  let h = '<input type="search" id="sq" autocomplete="off" autocorrect="off" autocapitalize="off" placeholder="Name, or t:creature o:draw usd>5 tag:trade" value="' + esc(SQ.text) + '">';
  h += '<div class="chips" style="margin-top:8px">' + COLORS.map(c => '<button class="chip' + (SQ.colors.includes(c) ? ' on' : '') + '" data-act="sqcol" data-c="' + c + '"><i class="pip pip-' + c.toLowerCase() + '">' + c + '</i></button>').join('') + '</div>';
  h += '<div class="filters"><select id="sqtype" aria-label="Type"><option value="">Any type</option>' + [...TYPES, 'Legendary'].map(t => '<option' + (SQ.type === t ? ' selected' : '') + '>' + t + '</option>').join('') + '</select>' +
    '<select id="sqrar" aria-label="Rarity"><option value="">Any rarity</option>' + ['common', 'uncommon', 'rare', 'mythic'].map(r => '<option' + (SQ.rarity === r ? ' selected' : '') + '>' + r + '</option>').join('') + '</select>' +
    '<select id="sqloc" aria-label="Location"><option value="">All boxes</option>' + locOptions(SQ.loc) + '</select>' +
    '<select id="sqsort" aria-label="Sort"><option value="name">Sort: name</option><option value="price"' + (SQ.sort === 'price' ? ' selected' : '') + '>Sort: price</option><option value="value"' + (SQ.sort === 'value' ? ' selected' : '') + '>Sort: total value</option><option value="mv"' + (SQ.sort === 'mv' ? ' selected' : '') + '>Sort: mana value</option><option value="qty"' + (SQ.sort === 'qty' ? ' selected' : '') + '>Sort: copies</option></select></div>';
  h += '<div class="checks"><label><input type="checkbox" id="sqfoil"' + (SQ.foil ? ' checked' : '') + '> Foil only</label><label><input type="checkbox" id="sqfree"' + (SQ.free ? ' checked' : '') + '> Not in any deck</label></div>';
  if (saved.length) h += '<div class="chips">' + saved.map((x, i) => '<button class="chip" data-act="sqload" data-i="' + i + '">' + esc(x.name) + '</button>').join('') + '</div>';
  h += '<div id="sqres">' + resultsHtml() + '</div>';
  return h;
};
function resultsHtml(){
  if (!hasFilter()) return '<p class="small mut">Search every box, binder and deckbox at once. Filters and words combine. Try <b>t:dragon</b>, <b>o:"draw a card"</b>, <b>usd&gt;10</b>, <b>tag:trade</b>, <b>is:free</b> (not in a deck) or <b>f:commander</b>.</p>' + (SQ.text.trim() ? '' : '');
  const list = runSearch(), tot = list.reduce((a, e) => a + e.value, 0), copies = list.reduce((a, e) => a + e.qty, 0);
  let h = '<div class="row small" style="margin:12px 0 8px"><span class="grow mut">' + list.length.toLocaleString() + ' cards · ' + copies.toLocaleString() + ' copies · ' + usd(tot) + '</span><button class="btn" style="min-height:34px;padding:0 10px" data-act="sqsave">Save search</button></div>';
  h += list.slice(0, 150).map(e => '<button class="tap" data-act="card" data-id="' + esc(e.locs[0].loc.id) + '" data-name="' + esc(e.name) + '" style="padding:10px 12px"><div class="row">' + thumb(e.card, 40) + '<div class="grow"><b>' + esc(e.name) + '</b> <span class="mana">' + mana(e.card && e.card.mana) + '</span><div class="small mut">' + esc(e.locs.map(x => x.qty + '× ' + x.loc.name).join(', ')) + (e.decks.length ? ' · in ' + esc(e.decks.join(', ')) : '') + '</div></div><span class="qty">' + (e.price ? usd(e.price) : '') + '</span></div></button>').join('');
  if (list.length > 150) h += '<p class="small mut">Showing the first 150. Narrow the search to see more.</p>';
  h += '<div class="btnrow"><button class="btn" data-act="sfsearch">Search all cards on Scryfall</button></div><div id="sfres">' + (sfResults && sfQuery === SQ.text ? sfHtml() : '') + '</div>';
  return h;
}
function sfHtml(){
  if (!sfResults.length) return '<div class="note">No cards on Scryfall match that.</div>';
  const own = {}; for (const l of Object.values(S.locs)) for (const [n, q] of Object.entries(l.cards)) own[n] = (own[n] || 0) + q;
  return '<div class="sec">On Scryfall</div>' + sfResults.slice(0, 60).map(c => '<button class="tap" data-act="cardinfo" data-name="' + esc(c.name) + '" style="padding:10px 12px"><div class="row">' + thumb(c, 40) + '<div class="grow"><b>' + esc(c.name) + '</b><div class="small mut">' + esc(c.type) + (own[c.name] ? ' · you own ' + own[c.name] : '') + '</div></div><span class="qty">' + (marketOf(c) ? usd(marketOf(c)) : '') + '</span></div></button>').join('');
}
let sqT = null;
document.addEventListener('input', e => {
  if (e.target.id !== 'sq') return;
  SQ.text = e.target.value; clearTimeout(sqT); sqT = setTimeout(() => { const r = $('#sqres'); if (r) r.innerHTML = resultsHtml(); }, 150);
});
document.addEventListener('change', e => {
  const t = e.target; const map = {sqtype:'type', sqrar:'rarity', sqloc:'loc', sqsort:'sort'};
  if (map[t.id]) { SQ[map[t.id]] = t.value; render(); }
  if (t.id === 'sqfoil') { SQ.foil = t.checked; render(); }
  if (t.id === 'sqfree') { SQ.free = t.checked; render(); }
});
ACTIONS.sqcol = (id, a) => { const c = a.dataset.c; SQ.colors = SQ.colors.includes(c) ? SQ.colors.replace(c, '') : SQ.colors + c; render(); };
ACTIONS.sqsave = () => {
  sheet('<h2>Save this search</h2><form id="fsave"><label class="f" for="svname">Name</label><input type="text" id="svname" required placeholder="e.g. Trade bait over $5"><div class="btnrow"><button type="button" class="btn" data-act="close">Cancel</button><button class="btn pri">Save</button></div></form>');
  $('#fsave').addEventListener('submit', async e => { e.preventDefault(); S.meta.saved = [...(S.meta.saved || []), {name:$('#svname').value.trim(), q:{...SQ}}]; await put(S.meta); close(); render(); });
};
ACTIONS.sqload = (id, a) => { const x = (S.meta.saved || [])[+a.dataset.i]; if (x) { SQ = {...SQ, ...x.q}; render(); } };
ACTIONS.sfsearch = async () => {
  const q = SQ.text.trim() || [SQ.type && 't:' + SQ.type, SQ.colors && 'id<=' + SQ.colors, SQ.rarity && 'r:' + SQ.rarity].filter(Boolean).join(' ');
  if (!q) { toast('Type something to search for'); return; }
  const box = $('#sfres'); if (box) box.innerHTML = '<p class="small mut">Searching Scryfall…</p>';
  try { const r = await sf('/cards/search?q=' + encodeURIComponent(q) + '&order=edhrec'); sfResults = (r.data || []).map(slim); cacheCards(r.data || []); }
  catch(e) { sfResults = []; }
  sfQuery = SQ.text; if (box) box.innerHTML = sfHtml();
};
