/* ---------- sync between devices: Supabase sign-in, one row per doc, last change wins ---------- */
const Sync = (() => {
  const LS = 'dp-sync';
  let st = {}; try { st = JSON.parse(localStorage.getItem(LS) || '{}'); } catch(e) {}
  st.dirty = st.dirty || {}; st.gone = st.gone || {};
  let seq = Date.now(), busy = null, again = false, timer = 0, refreshing = null, note = '';
  const save = () => { try { localStorage.setItem(LS, JSON.stringify(st)); } catch(e) {} };
  const ready = () => !!(typeof SYNC_URL === 'string' && SYNC_URL && SYNC_KEY);
  const on = () => ready() && !!st.session;

  async function api(path, opt = {}, auth = true){
    const h = {apikey:SYNC_KEY, 'Content-Type':'application/json', ...(opt.headers || {})};
    if (auth) { await fresh(); h.Authorization = 'Bearer ' + st.session.access_token; }
    const r = await fetch(SYNC_URL.replace(/\/$/, '') + path, {...opt, headers:h});
    if (!r.ok) { let m = 'Error ' + r.status; try { const j = await r.json(); m = j.msg || j.message || j.error_description || j.error || m; } catch(e) {} const err = new Error(m); err.status = r.status; throw err; }
    const t = await r.text(); return t ? JSON.parse(t) : null;
  }
  function keep(j){ st.session = {access_token:j.access_token, refresh_token:j.refresh_token, expires_at:j.expires_at || Math.floor(Date.now() / 1000) + (j.expires_in || 3600), user:{id:j.user.id, email:j.user.email}}; save(); }
  function fresh(){
    const s = st.session; if (!s) return Promise.reject(new Error('Signed out'));
    if (s.expires_at * 1000 > Date.now() + 60e3) return Promise.resolve();
    return refreshing || (refreshing = api('/auth/v1/token?grant_type=refresh_token', {method:'POST', body:JSON.stringify({refresh_token:s.refresh_token})}, false)
      .then(keep, e => { if (e.status >= 400 && e.status < 500) { st.session = null; save(); e.message = 'Signed out, please sign in again'; } throw e; })
      .finally(() => { refreshing = null; }));
  }

  // ---- local bookkeeping, called from put() and drop() ----
  function touch(doc){ if (!on()) return; st.dirty[doc.id] = ++seq; delete st.gone[doc.id]; save(); soon(); }
  function gone(doc){ if (!on()) return; delete st.dirty[doc.id]; st.gone[doc.id] = {kind:doc.kind, t:Date.now()}; save(); soon(); }
  function soon(){ clearTimeout(timer); timer = setTimeout(run, 1500); }
  const find = id => id === 'meta' ? S.meta : id === 'want' ? S.want : S.decks[id] || S.locs[id];

  // ---- apply one row from the server; true if anything on this device changed ----
  function apply(r){
    const cur = find(r.id), lt = (cur && cur._t) || 0;
    if (r.deleted) {
      if (!cur || r.kind === 'meta' || r.kind === 'want' || (st.dirty[r.id] && lt > r.t)) return false;
      delete (cur.kind === 'deck' ? S.decks : S.locs)[r.id]; delete st.dirty[r.id]; IDB.del('docs', r.id).catch(() => {}); return true;
    }
    if (st.gone[r.id]) { if (r.t > st.gone[r.id].t) delete st.gone[r.id]; else return false; }
    const d = r.data; if (!d || !d.kind) return false; d._t = r.t;
    if (r.kind === 'want' && st.first && cur && Object.keys(cur.cards || {}).length) {   // first sign-in on this device: keep both wishlists
      for (const [n, q] of Object.entries(cur.cards)) d.cards[n] = Math.max(d.cards[n] || 0, q);
      d._t = Date.now(); st.dirty.want = ++seq;
    } else if (cur && r.t <= lt) return false;
    else delete st.dirty[r.id];
    if (r.kind === 'meta') { d.fx = S.meta.fx; d.pricesAt = S.meta.pricesAt; S.meta = d; }
    else if (r.kind === 'want') S.want = d;
    else (r.kind === 'deck' ? S.decks : S.locs)[r.id] = d;
    IDB.putMany('docs', [d]).catch(() => {});
    return true;
  }
  async function pull(){
    const since = st.cursor ? new Date(Date.parse(st.cursor) - 15e3).toISOString() : '1970-01-01T00:00:00Z';
    let off = 0, rows, max = st.cursor, changed = false;
    do {
      rows = await api('/rest/v1/docs?select=id,kind,data,t,deleted,updated_at&updated_at=gt.' + encodeURIComponent(since) + '&order=updated_at.asc,id.asc&limit=200&offset=' + off);
      for (const r of rows) { if (!max || Date.parse(r.updated_at) > Date.parse(max)) max = r.updated_at; if (apply(r)) changed = true; }
      off += rows.length;
    } while (rows.length === 200);
    st.cursor = max; return changed;
  }
  async function push(){
    const snap = {...st.dirty}, rows = [];
    for (const id of Object.keys(snap)) { const d = find(id); if (d) { if (!d._t) d._t = Date.now(); rows.push({id, kind:d.kind, data:d, t:d._t, deleted:false}); } else delete st.dirty[id]; }
    const g = {...st.gone}; for (const [id, x] of Object.entries(g)) rows.push({id, kind:x.kind, data:null, t:x.t, deleted:true});
    for (let i = 0; i < rows.length; i += 25) {
      const part = rows.slice(i, i + 25);
      await api('/rest/v1/docs?on_conflict=user_id,id', {method:'POST', headers:{Prefer:'resolution=merge-duplicates,return=minimal'}, body:JSON.stringify(part)});
      for (const r of part) { if (r.deleted) { if (st.gone[r.id] && st.gone[r.id].t === r.t) delete st.gone[r.id]; } else if (st.dirty[r.id] === snap[r.id]) delete st.dirty[r.id]; }
      save();
    }
  }
  function run(){
    if (!on()) return Promise.resolve();
    if (busy) { again = true; return busy; }
    note = 'Syncing…'; paint();
    busy = (async () => {
      let changed = false;
      try { changed = await pull(); await push(); st.first = false; st.lastOk = Date.now(); st.err = ''; }
      catch(e) { st.err = navigator.onLine === false || e instanceof TypeError ? 'Offline. Changes will sync when you\'re back online.' : e.message; }
      save(); note = ''; busy = null;
      if (changed) render(); else paint();
      if (again) { again = false; return run(); }
    })();
    return busy;
  }
  function paint(){
    const el = document.getElementById('syncstat'); if (el) el.textContent = status();
    syncLabel();
  }
  function status(){
    if (note) return note;
    if (st.err) return st.err;
    const n = Object.keys(st.dirty).length + Object.keys(st.gone).length;
    if (n) return n + ' change' + (n > 1 ? 's' : '') + ' waiting to sync';
    return st.lastOk ? 'Synced ' + new Date(st.lastOk).toLocaleString([], {dateStyle:'medium', timeStyle:'short'}) : 'Not synced yet';
  }
  function badge(){ return !on() ? '' : note ? 'Syncing…' : st.err ? 'Sync paused' : (Object.keys(st.dirty).length + Object.keys(st.gone).length) ? 'Sync waiting' : 'Synced'; }

  // ---- account ----
  async function begin(j){
    keep(j); st.cursor = null; st.first = true; st.err = ''; st.dirty = {}; st.gone = {};
    for (const d of [...Object.values(S.locs), ...Object.values(S.decks)]) st.dirty[d.id] = ++seq;   // send what this device already has
    if (Object.keys(S.want.cards || {}).length) st.dirty.want = ++seq;
    st.dirty.meta = ++seq;
    save(); render(); start(); await run(); render();
  }
  async function signIn(email, password){ await begin(await api('/auth/v1/token?grant_type=password', {method:'POST', body:JSON.stringify({email, password})}, false)); }
  async function signUp(email, password){
    const j = await api('/auth/v1/signup?redirect_to=' + encodeURIComponent(location.origin + location.pathname), {method:'POST', body:JSON.stringify({email, password})}, false);
    if (j && j.access_token) { await begin(j); return 'in'; }
    return 'confirm';
  }
  async function fromLink(){   // confirm / reset links land here with tokens in the address
    const h = location.hash; if (!h.includes('access_token=')) return '';
    const q = new URLSearchParams(h.slice(1)); history.replaceState(null, '', location.pathname + '#boxes');
    try {
      const user = await (await fetch(SYNC_URL.replace(/\/$/, '') + '/auth/v1/user', {headers:{apikey:SYNC_KEY, Authorization:'Bearer ' + q.get('access_token')}})).json();
      if (!user || !user.id) throw 0;
      await begin({access_token:q.get('access_token'), refresh_token:q.get('refresh_token'), expires_in:+q.get('expires_in') || 3600, user});
      return q.get('type') || 'signup';
    } catch(e) { return ''; }
  }
  function recover(email){ return api('/auth/v1/recover?redirect_to=' + encodeURIComponent(location.origin + location.pathname), {method:'POST', body:JSON.stringify({email})}, false); }
  function setPassword(password){ return api('/auth/v1/user', {method:'PUT', body:JSON.stringify({password})}); }
  async function signOut(){
    await run().catch(() => {});
    if (st.session) api('/auth/v1/logout', {method:'POST'}).catch(() => {});
    st = {dirty:{}, gone:{}}; save();
    await IDB.clear('docs').catch(() => {}); absorb([]); location.hash = 'boxes'; render();
  }
  function pending(){ return Object.keys(st.dirty).length + Object.keys(st.gone).length; }
  let started = false;
  function start(){
    if (!on()) return Promise.resolve();
    if (started) return run(); started = true;
    setInterval(() => { if (!document.hidden) run(); }, 60e3);
    document.addEventListener('visibilitychange', () => { if (!document.hidden) run(); });
    window.addEventListener('online', () => run());
    return Promise.race([run(), sleep(5000)]);
  }
  return {ready, on, pending, fromLink, recover, setPassword, touch, gone, run, start, signIn, signUp, signOut, status, badge, email:() => st.session && st.session.user.email};
})();

/* ---------- Settings card ---------- */
function syncCard(){
  if (!Sync.ready()) return '<div class="card"><b>Sync between devices</b><p class="small mut">Sync isn\'t switched on for this app yet. Until it is, your collection is saved on this device only.</p></div>';
  if (!Sync.on()) return '<div class="card"><b>Sync between devices</b><p class="small mut">Sign in to keep your boxes, decks and wishlist the same on your phone and computer. What\'s on this device now is added to your account.</p>' +
    '<label class="f" for="syemail">Email</label><input id="syemail" type="email" autocomplete="username" inputmode="email" autocapitalize="off">' +
    '<label class="f" for="sypass">Password</label><input id="sypass" type="password" autocomplete="current-password">' +
    '<p id="symsg" class="small" style="min-height:1em"></p><div class="btnrow"><button class="btn pri" data-act="syin">Sign in</button><button class="btn" data-act="syup">Create account</button></div></div>';
  return '<div class="card"><b>Sync between devices</b><p class="small">Signed in as ' + esc(Sync.email()) + '</p><p class="small mut" id="syncstat">' + esc(Sync.status()) + '</p>' +
    '<p class="small mut">Open this app on any phone or computer and sign in with the same account to see the same collection.</p><div class="btnrow"><button class="btn" data-act="synow">Sync now</button><button class="btn" data-act="syout">Sign out</button></div></div>';
}
async function syncAuth(fn){
  const email = ($('#syemail') || {}).value || '', pw = ($('#sypass') || {}).value || '', m = $('#symsg');
  const say = t => { if (m) m.textContent = t; };
  if (!email.includes('@') || pw.length < 6) return say('Enter your email and a password of at least 6 characters.');
  say(fn === 'up' ? 'Creating your account…' : 'Signing in…');
  try {
    if (fn === 'up') { if (await Sync.signUp(email.trim(), pw) === 'confirm') say('Check your email and tap the confirm link, then come back and sign in.'); else toast('Signed in and synced'); }
    else { await Sync.signIn(email.trim(), pw); toast('Signed in and synced'); }
  } catch(e) { say(e instanceof TypeError ? 'Can\'t reach the sync server. Check your connection.' : e.message); }
}
ACTIONS.syin = () => syncAuth('in');
ACTIONS.syup = () => syncAuth('up');
ACTIONS.synow = () => Sync.run();
ACTIONS.syout = async () => { await Sync.run(); sConfirm('Sign out?', (Sync.pending() ? 'Some changes haven\'t synced yet and will be lost. ' : '') + 'Your collection is removed from this device and stays safe in your account. Sign in again to get it back.', 'Sign out', async () => Sync.signOut()); };

/* ---------- sign-in screen: the app needs an account before it opens ---------- */
let authMode = 'in';
function vAuth(){
  const up = authMode === 'up', fg = authMode === 'forgot';
  return '<div class="auth"><div class="authlogo">DeckPull</div><p class="mut">Your MTG collection, boxes and decks, on every device.</p><div class="card">' +
    '<h2 style="margin-top:0">' + (up ? 'Create your account' : fg ? 'Reset your password' : 'Sign in') + '</h2>' +
    '<label class="f" for="syemail">Email</label><input id="syemail" type="email" autocomplete="username" inputmode="email" autocapitalize="off">' +
    (fg ? '' : '<label class="f" for="sypass">Password</label><input id="sypass" type="password" autocomplete="' + (up ? 'new-password' : 'current-password') + '">') +
    '<p id="symsg" class="small" style="min-height:1em"></p>' +
    '<button class="btn pri wide" data-act="' + (up ? 'syup' : fg ? 'syforgot' : 'syin') + '">' + (up ? 'Create account' : fg ? 'Email me a reset link' : 'Sign in') + '</button>' +
    '<div class="btnrow" style="margin-top:10px">' + (up || fg ? '<button class="btn" data-act="symode" data-m="in">I have an account</button>' : '<button class="btn" data-act="symode" data-m="up">Sign up</button><button class="btn" data-act="symode" data-m="forgot">Forgot password</button>') + '</div>' +
    '</div><p class="small mut">Your account keeps your collection in sync between your phone and computer.</p></div>';
}
ACTIONS.symode = (id, a) => { authMode = a.dataset.m; render(); };
ACTIONS.syforgot = async () => {
  const email = ($('#syemail') || {}).value || '', m = $('#symsg');
  if (!email.includes('@')) { m.textContent = 'Enter the email you signed up with.'; return; }
  try { await Sync.recover(email.trim()); m.textContent = 'Check your email for a reset link.'; } catch(e) { m.textContent = e.message; }
};
function sNewPassword(){
  sheet('<h2>Choose a new password</h2><label class="f" for="newpw">New password</label><input id="newpw" type="password" autocomplete="new-password"><p id="pwmsg" class="small"></p><div class="btnrow"><button class="btn" data-act="close">Later</button><button class="btn pri" data-act="sypw">Save password</button></div>');
}
ACTIONS.sypw = async () => {
  const pw = $('#newpw').value; if (pw.length < 6) { $('#pwmsg').textContent = 'Use at least 6 characters.'; return; }
  try { await Sync.setPassword(pw); close(); toast('Password saved'); } catch(e) { $('#pwmsg').textContent = e.message; }
};
