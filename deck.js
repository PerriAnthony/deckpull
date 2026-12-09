/* ---------- deck building: list editing, legality, stats, test hands, export ---------- */
const FORMATS = {
  commander:{label:'Commander', size:100, single:true, ci:true},
  brawl:{label:'Brawl', size:60, single:true, ci:true},
  oathbreaker:{label:'Oathbreaker', size:60, single:true, ci:true},
  standard:{label:'Standard', size:60, min:true, four:true},
  pioneer:{label:'Pioneer', size:60, min:true, four:true},
  modern:{label:'Modern', size:60, min:true, four:true},
  legacy:{label:'Legacy', size:60, min:true, four:true},
  vintage:{label:'Vintage', size:60, min:true, four:true},
  pauper:{label:'Pauper', size:60, min:true, four:true}
};
const SECTIONS = {cards:'Main', side:'Sideboard', maybe:'Maybeboard', stickers:'Sticker sheets'};
const deckTab = {};
let testHand = null;
const isBasic = n => /^(Snow-Covered )?(Plains|Island|Swamp|Mountain|Forest|Wastes)$/.test(n);
const anyNumber = n => /A deck can have any number of cards named|any number of cards named/i.test((cardOf(n) || {}).oracle || '');

function deckText(d, arena){
  const line = (n, q) => { const x = !arena && (d.prints || {})[n]; return q + ' ' + n + (x && x.s ? ' (' + x.s.toUpperCase() + ')' + (x.n ? ' ' + x.n : '') : '') + (x && x.f ? ' *F*' : ''); };
  const out = [];
  if (d.commander) out.push('Commander', line(d.commander, 1), '');
  out.push('Deck', ...Object.entries(d.cards).filter(([n]) => n !== d.commander).sort((a, b) => a[0].localeCompare(b[0])).map(([n, q]) => line(n, n === d.commander ? q - 1 : q)).filter(l => !l.startsWith('0 ')));
  if (Object.keys(d.side || {}).length) out.push('', 'Sideboard', ...Object.entries(d.side).map(([n, q]) => line(n, q)));
  if (!arena && Object.keys(d.stickers || {}).length) out.push('', 'Stickers', ...Object.entries(d.stickers).map(([n, q]) => line(n, q)));
  if (!arena && Object.keys(d.maybe || {}).length) out.push('', 'Maybeboard', ...Object.entries(d.maybe).map(([n, q]) => line(n, q)));
  return out.join('\n');
}

function deckIssues(d){
  const f = FORMATS[d.format || 'commander'] || FORMATS.commander, out = [];
  const total = sum(d.cards);
  if (f.min ? total < f.size : total !== f.size) out.push((f.min ? 'Needs at least ' : 'Needs exactly ') + f.size + ' cards, has ' + total + '.');
  const cmd = d.commander && cardOf(d.commander), ci = cmd ? cmd.ci : null;
  if (f.ci && !d.commander) out.push('No commander set. Tap a card in the list and choose Make commander.');
  for (const [n, q] of Object.entries(d.cards)) {
    if (isBasic(n) || anyNumber(n)) continue;
    if (f.single && q > 1) out.push(n + ': ' + q + ' copies in a singleton format.');
    if (f.four && q > 4) out.push(n + ': ' + q + ' copies, the limit is 4.');
    const c = cardOf(n); if (!c || !c.legal) continue;
    const st = c.legal[d.format || 'commander'];
    if (st === 'banned') out.push(n + ' is banned in ' + f.label + '.');
    else if (st === 'not_legal') out.push(n + ' is not legal in ' + f.label + '.');
    else if (st === 'restricted' && q > 1) out.push(n + ' is restricted to one copy.');
    if (f.ci && ci && n !== d.commander && (c.ci || []).some(x => !ci.includes(x))) out.push(n + ' is outside the commander\'s colors.');
  }
  return out;
}

function deckTabs(d, t){
  return '<div class="seg">' + [['build', 'Build'], ['list', 'List'], ...(d.commander ? [['ideas', 'Ideas']] : []), ['stats', 'Stats'], ['test', 'Test']].map(([k, l]) => '<button class="' + (t === k ? 'on' : '') + '" data-act="dtab" data-id="' + esc(d.id) + '" data-tab="' + k + '">' + l + '</button>').join('') + '</div>';
}
ROUTES.deck = id => {
  const d = S.decks[id]; if (!d) return notFound();
  const t = deckTab[id] || 'build';
  if (t === 'build') {
    const h = vDeck(id); const p = plan(d);
    const extra = (p.missing.length ? '<div class="btnrow"><button class="btn" data-act="wantmissing" data-id="' + esc(id) + '">Add missing cards to wishlist</button></div>' : '');
    const mox = '<div class="card" style="margin-top:14px"><b>Moxfield</b>' + (d.moxfield ? '<div class="btnrow"><a class="btn" target="_blank" rel="noopener" href="' + esc(d.moxfield) + '">Open on Moxfield</a><button class="btn" data-act="moxpush" data-id="' + esc(id) + '">Copy list for Moxfield</button></div>' : '<p class="small mut" style="margin:4px 0 0">Paste your Moxfield deck link to keep the two together.</p>') +
      '<input type="text" id="moxurl" data-id="' + esc(id) + '" value="' + esc(d.moxfield || '') + '" placeholder="https://moxfield.com/decks/…" autocomplete="off" style="margin-top:8px"></div>';
    const last = (d.log || []).slice(-1)[0], swaps = p.pulls.reduce((a, x) => a + x.qty, 0) + p.back.reduce((a, x) => a + x.qty, 0);
    const changed = d.edited && (!last || last.at < d.edited) && swaps ? '<div class="note swapnote"><b>You changed this list.</b> ' + swaps + ' card' + (swaps === 1 ? '' : 's') + ' to swap so the deckbox matches it. <a class="btn pri" href="#pull-' + esc(id) + '">Swap them now</a></div>' : '';
    return deckTabs(d, t) + changed + h.replace(/<details class="card" style="margin-top:14px"><summary>Full list[\s\S]*?<\/details>/, '') + extra + mox;
  }
  header(d.name, 'decks');
  return deckTabs(d, t) + (t === 'list' ? deckList(d) : t === 'ideas' ? deckIdeas(d) : t === 'stats' ? deckStats(d) : deckTest(d));
};

function sectionList(d, key){
  const cards = d[key] || {}; const names = Object.keys(cards); if (!names.length) return '';
  const val = ns => key === 'cards' || key === 'stickers' ? ns.reduce((a, n) => a + deckCardPrice(d, n, cards[n]), 0) : 0, tot = ns => { const v = val(ns); return v ? ' · ' + usd(v) : ''; };
  if (key !== 'cards') return '<div class="sec">' + SECTIONS[key] + ' (' + sum(cards) + ')' + tot(names) + '</div><div class="card"><ul class="list">' + names.sort().map(n => row(n, cards[n], key)).join('') + '</ul></div>';
  const g = {};
  for (const n of names) { const t = n === d.commander ? 'Commander' : typeOf(n); (g[t] = g[t] || []).push(n); }
  return ['Commander', ...TYPES, 'Other'].filter(t => g[t]).map(t => '<div class="sec">' + t + ' (' + g[t].reduce((a, n) => a + cards[n], 0) + ')' + tot(g[t]) + '</div><div class="card"><ul class="list">' +
    g[t].sort((a, b) => ((cardOf(a) || {}).cmc || 0) - ((cardOf(b) || {}).cmc || 0) || a.localeCompare(b)).map(n => row(n, cards[n], key)).join('') + '</ul></div>').join('');
  function row(n, q, k){
    const c = deckCardOf(d, n), owned = Object.values(S.locs).reduce((a, l) => a + (l.cards[n] || 0), 0);
    return '<li>' + thumb(c, 30) + '<span class="qty">' + q + '</span><button class="grow tapname" data-act="deckcard" data-id="' + esc(d.id) + '" data-name="' + esc(n) + '" data-sec="' + k + '">' + esc(n) + (!c && unresolved.has(n) ? '<span class="small" style="display:block;color:var(--miss)">name not recognised · tap to fix</span>' : owned ? '' : '<span class="small" style="display:block;color:var(--miss)">not owned</span>') + '</button><span class="mana">' + mana(c && c.mana) + '</span>' + ((k === 'cards' || k === 'stickers') && deckCardPrice(d, n, q) ? '<span class="rowprice">' + usd(deckCardPrice(d, n, q)) + '</span>' : '') + '</li>';
  }
}
function deckList(d){
  const issues = deckIssues(d), f = d.format || 'commander';
  let h = '<div class="row" style="gap:8px;margin-bottom:10px"><select id="dfmt" data-id="' + esc(d.id) + '" aria-label="Format" style="flex:1">' + Object.entries(FORMATS).map(([k, v]) => '<option value="' + k + '"' + (k === f ? ' selected' : '') + '>' + v.label + '</option>').join('') + '</select>' +
    '<button class="btn" data-act="dexport" data-id="' + esc(d.id) + '">Export</button></div>';
  h += issues.length ? '<details class="note" style="border-left:4px solid var(--miss)"><summary>' + issues.length + ' deck check' + (issues.length === 1 ? '' : 's') + ' to look at</summary><ul style="margin:6px 0 0;padding-left:18px">' + issues.slice(0, 40).map(x => '<li class="small">' + esc(x) + '</li>').join('') + '</ul></details>' : '<div class="note" style="border-left:4px solid var(--ok)">Legal for ' + FORMATS[f].label + '.</div>';
  h += '<form id="dadd" class="card" style="padding:10px 12px"><div class="row" style="gap:8px"><input type="search" id="daddq" data-id="' + esc(d.id) + '" autocomplete="off" placeholder="Add a card" style="flex:1"><select id="daddsec" style="width:auto">' + Object.entries(SECTIONS).map(([k, v]) => '<option value="' + k + '">' + v + '</option>').join('') + '</select></div><div id="daddres" class="ac"></div></form>';
  h += sectionList(d, 'cards') + sectionList(d, 'side') + sectionList(d, 'stickers') + sectionList(d, 'maybe');
  if (d.commander) h += '<div class="btnrow"><button class="btn" data-act="dtab" data-id="' + esc(d.id) + '" data-tab="ideas">EDHREC suggestions for ' + esc(d.commander.split(',')[0]) + '</button></div>';
  return h;
}
function edhrecUrl(n){ const c = cardOf(n); if (c && c.edhrec) return c.edhrec; return 'https://edhrec.com/commanders/' + n.toLowerCase().split(' // ')[0].normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9 -]/g, '').trim().replace(/\s+/g, '-'); }

function deckStats(d){
  const curve = Array(8).fill(0), pips = {W:0, U:0, B:0, R:0, G:0, C:0}, src = {W:0, U:0, B:0, R:0, G:0, C:0}, types = {};
  let lands = 0, spells = 0, mvSum = 0, val = 0; const pricey = [];
  for (const [n, q] of Object.entries(d.cards)) {
    const c = cardOf(n); const t = typeOf(n); types[t] = (types[t] || 0) + q;
    const tp = deckCardPrice(d, n, q); val += tp; pricey.push([n, q ? tp / q : 0]);
    if (t === 'Land') { lands += q; (c && c.prod || []).forEach(x => { if (src[x] != null) src[x] += q; }); continue; }
    if (!c) continue;
    spells += q; mvSum += c.cmc * q; curve[Math.min(7, Math.floor(c.cmc))] += q;
    for (const m of (c.mana || '').matchAll(/\{([^}]+)\}/g)) for (const ch of m[1].split('/')) if (pips[ch] != null) pips[ch] += q;
    if (n !== d.commander && (c.type || '').includes('Artifact') && (c.prod || []).length) (c.prod || []).forEach(x => { if (src[x] != null) src[x] += q; });
  }
  const mx = Math.max(1, ...curve);
  const COL = {W:'#e9dfb0', U:'#6aa8d8', B:'#8f8390', R:'#e07a5f', G:'#62a874', C:'#b9b1a8'};
  for (const [n, q] of Object.entries(d.stickers || {})) val += deckCardPrice(d, n, q);
  let h = '<div class="stats2"><div><b>' + (spells ? (mvSum / spells).toFixed(2) : '–') + '</b><span>average mana value</span></div><div><b>' + lands + '</b><span>lands</span></div><div><b>' + usd(val) + '</b><span>deck value</span></div></div>';
  h += '<div class="sec">Mana curve</div><div class="card"><div class="curve">' + curve.map((v, i) => '<div><span class="small">' + (v || '') + '</span><i style="height:' + (v / mx * 100) + '%"></i><b class="small">' + (i === 7 ? '7+' : i) + '</b></div>').join('') + '</div></div>';
  const pipT = Object.values(pips).reduce((a, b) => a + b, 0) || 1, srcT = Object.values(src).reduce((a, b) => a + b, 0) || 1;
  h += '<div class="sec">Colors: costs vs. sources</div><div class="card">' + Object.keys(pips).filter(k => pips[k] || src[k]).map(k => '<div class="row small" style="gap:8px;margin:6px 0"><i class="pip pip-' + k.toLowerCase() + '">' + k + '</i><div class="grow"><div class="bar"><i style="width:' + (pips[k] / pipT * 100) + '%;background:' + COL[k] + '"></i></div><div class="bar thin"><i style="width:' + (src[k] / srcT * 100) + '%;background:' + COL[k] + '"></i></div></div><span style="width:7em;text-align:right">' + pips[k] + ' pips · ' + src[k] + ' src</span></div>').join('') + '<div class="small mut">Top bar: share of colored mana symbols in costs. Thin bar: share of lands and rocks that make that color.</div></div>';
  h += '<div class="sec">Card types</div><div class="card"><ul class="list">' + Object.entries(types).sort((a, b) => b[1] - a[1]).map(([t, q]) => '<li><span class="grow">' + t + '</span><span class="qty">' + q + '</span></li>').join('') + '</ul></div>';
  h += '<div class="sec">Most valuable</div><div class="card"><ul class="list">' + pricey.sort((a, b) => b[1] - a[1]).slice(0, 8).map(([n, p]) => '<li>' + thumb(cardOf(n), 30) + '<span class="grow">' + esc(n) + '</span><span class="qty">' + usd(p) + '</span></li>').join('') + '</ul></div>';
  return h;
}

function newHand(d){
  const lib = [];
  for (const [n, q] of Object.entries(d.cards)) for (let i = 0; i < q - (n === d.commander ? 1 : 0); i++) lib.push(n);
  for (let i = lib.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [lib[i], lib[j]] = [lib[j], lib[i]]; }
  testHand = {deck:d.id, lib, hand:lib.splice(0, 7), mull:(testHand && testHand.deck === d.id ? testHand.mull : 0), turn:0};
}
function deckTest(d){
  if (!testHand || testHand.deck !== d.id) { testHand = null; newHand(d); testHand.mull = 0; }
  const T = testHand, lands = T.hand.filter(n => typeOf(n) === 'Land').length;
  let h = '<p class="mut small" style="margin:0 0 10px">' + T.hand.length + ' cards in hand · ' + lands + ' land' + (lands === 1 ? '' : 's') + ' · ' + T.lib.length + ' left in library' + (T.mull ? ' · mulligan ' + T.mull : '') + (T.turn ? ' · turn ' + T.turn : '') + '</p>';
  h += '<div class="hand">' + T.hand.map(n => { const c = cardOf(n); return c && c.normal ? '<img alt="' + esc(n) + '" src="' + esc(c.normal) + '" loading="lazy">' : '<div class="ph handph">' + esc(n) + '</div>'; }).join('') + '</div>';
  h += '<div class="btnrow"><button class="btn pri" data-act="hnew" data-id="' + esc(d.id) + '">New 7</button><button class="btn" data-act="hmull" data-id="' + esc(d.id) + '">Mulligan</button><button class="btn" data-act="hdraw" data-id="' + esc(d.id) + '">Draw</button></div>';
  return h;
}

/* deck card sheet: quantities per section, commander, remove */
function sDeckCard(id, name, sec){
  const d = S.decks[id], c = deckCardOf(d, name);
  const q = k => (d[k] || {})[name] || 0;
  let h = '<div class="cardview">' + (c && c.normal ? '<img alt="' + esc(name) + '" src="' + esc(c.normal) + '">' : '<div class="ph big"></div>') + '</div><h2 style="margin-top:12px">' + esc(name) + ' <span class="mana">' + mana(c && c.mana) + '</span></h2><div class="small mut">' + esc(c ? c.type : '') + (c && marketOf(c) ? ' · ' + usd(marketOf(c)) : '') + '</div>';
  if (c && c.oracle) h += '<p class="small" style="white-space:pre-line">' + esc(c.oracle) + '</p>';
  if (!c) h += '<div class="note" style="margin-top:8px">Scryfall doesn\'t know this name. Pick the real card and it\'s renamed everywhere.</div><input type="search" id="fixq" data-name="' + esc(name) + '" autocomplete="off" placeholder="Search for the real card name" value="' + esc(name.replace(/ \/\/ .*/, '')) + '"><div id="fixres" class="ac"></div>';
  h += '<div class="card" style="margin-top:10px">' + Object.entries(SECTIONS).map(([k, v]) => '<div class="row" style="padding:6px 0"><span class="grow">' + v + '</span><div class="step"><button type="button" data-act="dq" data-id="' + esc(id) + '" data-name="' + esc(name) + '" data-sec="' + k + '" data-d="-1" aria-label="Fewer">−</button><span>' + q(k) + '</span><button type="button" data-act="dq" data-id="' + esc(id) + '" data-name="' + esc(name) + '" data-sec="' + k + '" data-d="1" aria-label="More">+</button></div></div>').join('') + '</div>';
  const where = whereIs(name);
  h += '<div class="small mut">' + (where.length ? 'You own: ' + esc(where.map(o => o.qty + '× ' + o.loc.name).join(', ')) : 'You don\'t own this card.') + '</div>';
  h += '<div class="btnrow">' + (q('cards') && d.commander !== name ? '<button class="btn" data-act="dcmd" data-id="' + esc(id) + '" data-name="' + esc(name) + '">Make commander</button>' : '') + (q('cards') && deckArt(d) !== name && c && c.normal ? '<button class="btn" data-act="dart" data-id="' + esc(id) + '" data-name="' + esc(name) + '">Use as deck art</button>' : '') + (c && c.uri ? '<a class="btn" target="_blank" rel="noopener" href="' + esc(c.uri) + '">Scryfall</a>' : '') + (S.locs[d.home] && S.locs[d.home].cards[name] ? '<button class="btn" data-act="cremove" data-id="' + esc(d.home) + '" data-name="' + esc(name) + '">Remove…</button>' : '') + '<button class="btn" data-act="close">Done</button></div>';
  sheet(h);
}
async function deckQty(id, name, sec, delta){
  const d = S.decks[id]; d[sec] = d[sec] || {};
  const n = Math.max(0, (d[sec][name] || 0) + delta);
  if (n) d[sec][name] = n; else delete d[sec][name];
  if (sec === 'cards' && !n && d.commander === name) d.commander = null;
  if (sec === 'cards') d.edited = Date.now();
  await put(d); render();
}
ACTIONS.dtab = (id, a) => { deckTab[id] = a.dataset.tab; render(); };
ACTIONS.deckcard = (id, a) => sDeckCard(id, a.dataset.name, a.dataset.sec);
ACTIONS.dq = async (id, a) => { await deckQty(id, a.dataset.name, a.dataset.sec, +a.dataset.d); sDeckCard(id, a.dataset.name); };
ACTIONS.dart = async (id, a) => { const d = S.decks[id]; d.art = a.dataset.name; await put(d); close(); render(); toast('Deck art updated'); };
ACTIONS.dcmd = async (id, a) => { const d = S.decks[id]; d.commander = a.dataset.name; await put(d); close(); render(); toast(a.dataset.name + ' is the commander'); };
ACTIONS.hnew = id => { testHand.mull = 0; newHand(S.decks[id]); testHand.mull = 0; render(); };
ACTIONS.hmull = id => { const m = testHand.mull + 1; newHand(S.decks[id]); testHand.mull = m; render(); };
ACTIONS.hdraw = () => { if (testHand.lib.length) { testHand.hand.push(testHand.lib.shift()); testHand.turn++; } render(); };
ACTIONS.dexport = id => {
  const d = S.decks[id], link = APP_URL + '#share=' + b64(JSON.stringify({n:d.name, f:d.format, t:deckText(d)}));
  sheet('<h2>Export ' + esc(d.name) + '</h2><p class="small mut" style="margin:0">Moxfield, Archidekt and most sites import this text.</p><textarea id="exptext" readonly>' + esc(deckText(d)) + '</textarea>' +
    '<div class="btnrow"><button class="btn pri" data-act="copy" data-src="exptext">Copy text</button><button class="btn" data-act="copyval" data-val="' + esc(deckText(d, true)) + '">Copy for MTG Arena</button></div>' +
    '<div class="btnrow"><button class="btn" data-act="copyval" data-val="' + esc(link) + '">Copy share link</button><button class="btn" data-act="dltxt" data-id="' + esc(id) + '">Save .txt</button></div>' +
    '<div class="btnrow"><button class="btn" data-act="moxpush" data-id="' + esc(id) + '">Copy and open Moxfield</button><button class="btn" data-act="close">Done</button></div><p class="small mut">To publish on Moxfield: copy the text, then in Moxfield choose Create deck → Import and paste it.</p>');
};
ACTIONS.dltxt = id => download(S.decks[id].name.replace(/[^\w -]/g, '') + '.txt', deckText(S.decks[id]), 'text/plain');
async function copyText(t){ try { await navigator.clipboard.writeText(t); toast('Copied'); } catch(e) { toast('Copy blocked. Select the text and copy it yourself.'); } }
ACTIONS.copy = (id, a) => copyText($('#' + a.dataset.src).value);
ACTIONS.copyval = (id, a) => copyText(a.dataset.val);
ACTIONS.wantmissing = async id => { const p = plan(S.decks[id]); for (const m of p.missing) S.want.cards[m.name] = Math.max(S.want.cards[m.name] || 0, m.qty); await put(S.want); toast(p.missing.length + ' cards on your wishlist'); };

function b64(s){ return btoa(unescape(encodeURIComponent(s))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); }
function unb64(s){ return decodeURIComponent(escape(atob(s.replace(/-/g, '+').replace(/_/g, '/')))); }
function vShare(data){
  header('Shared deck', 'decks');
  let j; try { j = JSON.parse(unb64(data)); } catch(e) { return '<div class="note">This share link is damaged.</div>'; }
  const p = parseList(j.t);
  return '<div class="hero"><div class="mut small">Someone shared a deck</div><div class="deckname" style="font-size:26px;margin-top:4px">' + esc(j.n) + '</div><div class="mut small">' + sum(p.cards) + ' cards' + (p.commander ? ' · ' + esc(p.commander) : '') + '</div></div>' +
    '<div class="btnrow"><button class="btn pri" data-act="shareimp" data-val="' + esc(data) + '">Add to my decks</button></div><div class="card"><pre class="small" style="white-space:pre-wrap;margin:0">' + esc(j.t) + '</pre></div>';
}
ACTIONS.shareimp = async (id, a) => {
  const j = JSON.parse(unb64(a.dataset.val)), p = parseList(j.t);
  const l = {kind:'loc', id:uid('l'), type:'deckbox', name:'Deckbox · ' + j.n, cards:{}}; await put(l);
  const d = {kind:'deck', id:uid('d'), name:j.n, cards:p.cards, side:p.side, maybe:p.maybe, commander:p.commander, format:j.f || 'commander', home:l.id, made:Date.now()};
  await put(d); location.hash = 'deck-' + d.id; enrich();
};

/* add-card autocomplete inside the deck list */
let dacT = null, dacSeq = 0;
document.addEventListener('input', e => {
  if (e.target.id !== 'daddq') return;
  clearTimeout(dacT); const q = e.target.value.trim(), box = $('#daddres');
  if (q.length < 2) { box.innerHTML = ''; return; }
  dacT = setTimeout(async () => { const my = ++dacSeq; try { const r = await sf('/cards/autocomplete?q=' + encodeURIComponent(q)); if (my !== dacSeq) return; box.innerHTML = (r.data || []).slice(0, 8).map(n => '<button type="button" data-act="dadd" data-id="' + esc(e.target.dataset.id) + '" data-name="' + esc(n) + '">' + esc(n) + '</button>').join(''); } catch(x) { box.innerHTML = '<button type="button" data-act="dadd" data-id="' + esc(e.target.dataset.id) + '" data-name="' + esc(q) + '">Add "' + esc(q) + '"</button>'; } }, 180);
});
ACTIONS.dadd = async (id, a) => { const sec = $('#daddsec').value; await deckQty(id, a.dataset.name, sec, 1); toast(a.dataset.name + ' added to ' + SECTIONS[sec]); enrich(); const f = $('#daddq'); if (f) { f.value = ''; f.focus(); } };
document.addEventListener('submit', e => { if (e.target.id === 'dadd') e.preventDefault(); });
document.addEventListener('change', async e => { if (e.target.id === 'dfmt') { const d = S.decks[e.target.dataset.id]; d.format = e.target.value; await put(d); render(); } });
ACTIONS.newdeck = () => {
  sheet('<h2>New deck</h2><form id="fnew"><label class="f" for="ndname">Deck name</label><input type="text" id="ndname" required placeholder="e.g. Meren Graveyard"><label class="f" for="ndfmt">Format</label><select id="ndfmt">' + Object.entries(FORMATS).map(([k, v]) => '<option value="' + k + '">' + v.label + '</option>').join('') + '</select><div class="btnrow"><button type="button" class="btn" data-act="close">Cancel</button><button class="btn pri">Create</button></div></form>');
  $('#fnew').addEventListener('submit', async e => {
    e.preventDefault(); const name = $('#ndname').value.trim();
    const l = {kind:'loc', id:uid('l'), type:'deckbox', name:'Deckbox · ' + name, cards:{}}; await put(l);
    const d = {kind:'deck', id:uid('d'), name, cards:{}, side:{}, maybe:{}, commander:null, format:$('#ndfmt').value, home:l.id, made:Date.now()};
    await put(d); deckTab[d.id] = 'list'; close(); location.hash = 'deck-' + d.id;
  });
};

/* fix a card name Scryfall doesn't recognise */
let fixT = 0;
document.addEventListener('input', e => {
  if (e.target.id !== 'fixq') return;
  clearTimeout(fixT); const q = e.target.value.trim(), box = $('#fixres'), from = e.target.dataset.name; if (q.length < 2) { box.innerHTML = ''; return; }
  fixT = setTimeout(async () => { try { const r = await sf('/cards/autocomplete?q=' + encodeURIComponent(q)); box.innerHTML = (r.data || []).slice(0, 8).map(n => '<button type="button" data-act="fixname" data-from="' + esc(from) + '" data-name="' + esc(n) + '">' + esc(n) + '</button>').join('') || '<div class="small mut">No match</div>'; } catch(x) { box.innerHTML = '<div class="small mut">Can\'t reach Scryfall</div>'; } }, 200);
});
ACTIONS.fixname = async (id, a) => { await renameCard(a.dataset.from, a.dataset.name); close(); toast('Renamed to ' + a.dataset.name); enrich(); render(); };

/* ---------- Moxfield: no public API for writing decks, so copy the list in its import format and open the deck there ---------- */
ACTIONS.moxpush = async id => {
  const d = S.decks[id]; await copyText(deckText(d));
  window.open(d.moxfield ? d.moxfield.replace(/\/?$/, '') : 'https://moxfield.com/decks/personal', '_blank', 'noopener');
  toast(d.moxfield ? 'List copied. In Moxfield choose Edit → Bulk edit and paste.' : 'List copied. In Moxfield choose Create deck → Import and paste.');
};
document.addEventListener('change', async e => {
  if (e.target.id !== 'moxurl') return;
  const d = S.decks[e.target.dataset.id], v = e.target.value.trim();
  if (v && !/^https:\/\/(www\.)?moxfield\.com\/decks\/[\w-]+/.test(v)) { toast('That isn\'t a Moxfield deck link'); return; }
  d.moxfield = v || undefined; await put(d); render(); toast(v ? 'Moxfield link saved' : 'Moxfield link removed');
});

/* ---------- EDHREC ideas: cards commonly played with this commander, owned ones first ---------- */
const EDH = {};
function edhSlug(n){ return n.toLowerCase().split(' // ')[0].normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9 -]/g, '').trim().replace(/\s+/g, '-'); }
async function loadEdh(d){
  const slug = edhSlug(d.commander); if (EDH[slug] && EDH[slug].state !== 'error') return;
  EDH[slug] = {state:'loading'};
  try {
    const r = await fetch('https://json.edhrec.com/pages/commanders/' + slug + '.json'); if (!r.ok) throw new Error(r.status === 404 ? 'EDHREC has no page for this commander' : 'EDHREC ' + r.status);
    const j = await r.json(), lists = ((j.container || {}).json_dict || {}).cardlists || [];
    EDH[slug] = {state:'ok', decks:j.num_decks_avg || j.potential_decks || 0, lists:lists.map(l => ({h:l.header, cards:(l.cardviews || []).map(c => ({n:c.name, syn:c.synergy, inc:c.inclusion != null ? c.inclusion : c.num_decks, pot:c.potential_decks}))}))};
    // Suggested cards you don't own aren't cached yet: fetch their pictures and prices in batches.
    const need = [...new Set(EDH[slug].lists.flatMap(l => l.cards.map(c => c.n)))].filter(n => !cardOf(n));
    (async () => { for (let i = 0; i < need.length; i += 75) { try { const r = await sf('/cards/collection', {identifiers:need.slice(i, i + 75).map(name => ({name: name.split(' // ')[0]}))}); await cacheCards(r.data || [], true); } catch(x) {} if (route === 'deck-' + d.id && deckTab[d.id] === 'ideas') render(); } })();
  } catch(e) { EDH[slug] = {state:'error', err:e instanceof TypeError ? 'Couldn\'t reach EDHREC from this browser' : e.message}; }
  if (route === 'deck-' + d.id) render();
}
let ideasOwned = false;
function deckIdeas(d){
  const slug = edhSlug(d.commander), e = EDH[slug];
  if (!e) { setTimeout(() => loadEdh(d), 0); return '<p class="mut">Loading EDHREC suggestions for ' + esc(d.commander) + '…</p>'; }
  if (e.state === 'loading') return '<p class="mut">Loading EDHREC suggestions for ' + esc(d.commander) + '…</p>';
  if (e.state === 'error') return '<div class="note">' + esc(e.err) + '.</div><div class="btnrow"><button class="btn" data-act="edhretry" data-id="' + esc(d.id) + '">Try again</button></div>';
  const inDeck = n => d.cards[n] || (d.side || {})[n] || (d.maybe || {})[n];
  const ownedAt = n => Object.values(S.locs).filter(l => l.cards[n] && l.id !== d.home).map(l => l.name);
  let h = '<p class="small mut" style="margin:0 0 10px">From EDHREC. Cards you own are listed first; cards already in this deck are hidden.</p><div class="checks"><label><input type="checkbox" id="ideasown"' + (ideasOwned ? ' checked' : '') + '> Only cards I own</label></div>';
  let shown = 0;
  for (const l of e.lists) {
    const rows = l.cards.filter(c => !inDeck(c.n)).map(c => ({...c, at:ownedAt(c.n)})).filter(c => !ideasOwned || c.at.length).sort((a, b) => !!b.at.length - !!a.at.length);
    if (!rows.length) continue; shown += rows.length;
    h += '<div class="sec">' + esc(l.h) + ' (' + rows.length + ')</div><div class="card"><ul class="list">' + rows.slice(0, 40).map(c => {
      const k = cardOf(c.n), pct = c.pot ? Math.round(c.inc / c.pot * 100) : 0;
      return '<li>' + thumb(k, 30) + '<span class="grow"><button class="tapname" data-act="card" data-name="' + esc(c.n) + '">' + esc(c.n) + '</button><span class="small mut" style="display:block">' + esc([pct ? pct + '% of decks' : '', c.syn ? (c.syn > 0 ? '+' : '') + Math.round(c.syn * 100) + '% synergy' : '', c.at.length ? 'you have it: ' + c.at.join(', ') : ''].filter(Boolean).join(' · ')) + '</span></span><button class="btn" style="min-height:34px;padding:0 10px" data-act="ideaadd" data-id="' + esc(d.id) + '" data-name="' + esc(c.n) + '" data-sec="maybe">Maybe</button><button class="btn pri" style="min-height:34px;padding:0 10px" data-act="ideaadd" data-id="' + esc(d.id) + '" data-name="' + esc(c.n) + '" data-sec="cards">Add</button></li>';
    }).join('') + '</ul></div>';
  }
  if (!shown) h += '<div class="note">' + (ideasOwned ? 'None of EDHREC\'s suggestions are in your boxes. Untick "Only cards I own" to see them all.' : 'Nothing new to suggest.') + '</div>';
  return h;
}
document.addEventListener('change', e => { if (e.target.id === 'ideasown') { ideasOwned = e.target.checked; render(); } });
ACTIONS.ideaadd = async (id, a) => { await deckQty(id, a.dataset.name, a.dataset.sec, 1); toast(a.dataset.name + ' added to ' + SECTIONS[a.dataset.sec]); enrich(); render(); };
ACTIONS.edhretry = id => { const d = S.decks[id]; delete EDH[edhSlug(d.commander)]; render(); };
