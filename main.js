/* ---------- start: runs after every other script has loaded ---------- */
window.addEventListener('hashchange', render);
if ('serviceWorker' in navigator && location.protocol === 'https:') {
  const hadSW = !!navigator.serviceWorker.controller;
  navigator.serviceWorker.register('sw.js').then(reg => { document.addEventListener('visibilitychange', () => { if (!document.hidden) reg.update().catch(() => {}); }); }).catch(() => {});
  navigator.serviceWorker.addEventListener('controllerchange', () => { if (hadSW && !$('#sheet').innerHTML && !location.hash.startsWith('#pull-') && !location.hash.startsWith('#scan')) location.reload(); });
}
boot().then(() => Sync.start()).then(loadFx);
