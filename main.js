/* ---------- start: runs after every other script has loaded ---------- */
window.addEventListener('hashchange', render);
if ('serviceWorker' in navigator && location.protocol === 'https:') {
  const hadSW = !!navigator.serviceWorker.controller;
  navigator.serviceWorker.register('sw.js').then(reg => { document.addEventListener('visibilitychange', () => { if (!document.hidden) reg.update().catch(() => {}); }); }).catch(() => {});
  navigator.serviceWorker.addEventListener('controllerchange', () => { if (hadSW && !$('#sheet').innerHTML && !location.hash.startsWith('#pull-') && !(location.hash.startsWith('#scan') && typeof hit !== 'undefined' && hit) && !(location.hash.startsWith('#sorter') && typeof SO !== 'undefined' && SO.run)) location.reload(); });
}
boot().then(async () => { if (Sync.ready()) { const t = await Sync.fromLink(); if (t === 'recovery') sNewPassword(); else if (t) toast('Email confirmed, you\'re signed in'); } }).then(() => Sync.start()).then(loadFx).then(() => loadCK());
