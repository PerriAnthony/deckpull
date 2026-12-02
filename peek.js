/* ---------- card peek: hover a card picture on a computer, or press and hold it on a phone ---------- */
(() => {
  const el = document.createElement('div'); el.id = 'peek'; el.hidden = true; document.body.appendChild(el);
  let cur = null, holdT = 0, held = false;
  const fill = c => {
    const pi = priceInfo(c), pfi = priceInfo(c, true), price = pi.v, pf = pfi.note ? 0 : pfi.v;
    el.innerHTML = '<img src="' + esc(c.normal || c.small) + '" alt="">' +
      '<div class="pk"><div class="row" style="gap:8px;align-items:flex-start"><b class="grow">' + esc(c.name) + '</b><span class="mana">' + mana(c.mana) + '</span></div>' +
      '<div class="small mut">' + esc([c.type, c.pt, c.loy ? 'Loyalty ' + c.loy : ''].filter(Boolean).join(' · ')) + '</div>' +
      (c.oracle ? '<p class="small">' + esc(c.oracle) + '</p>' : '') +
      '<div class="small mut">' + esc([c.set_name && c.set_name + (c.cn ? ' #' + c.cn : ''), c.rarity].filter(Boolean).join(' · ')) + '</div>' +
      (price ? '<div class="small"><b>' + usd(price) + '</b>' + (pf && pf !== price ? ' · foil ' + usd(pf) : '') + '<div class="mut">' + esc(pi.from) + '</div></div>' : '') + '</div>';
  };
  const show = (img, x, y, center) => {
    const c = CARD.get('id:' + img.dataset.cid); if (!c) return;
    if (cur !== img) { fill(c); cur = img; }
    el.hidden = false; el.classList.toggle('center', !!center);
    if (center) { el.style.left = el.style.top = ''; return; }
    const w = el.offsetWidth, h = el.offsetHeight, pad = 16;
    let L = x + 24, T = y - h / 3;
    if (L + w > innerWidth - pad) L = x - w - 24;
    T = Math.max(pad, Math.min(T, innerHeight - h - pad));
    el.style.left = Math.max(pad, L) + 'px'; el.style.top = T + 'px';
  };
  const hide = () => { el.hidden = true; cur = null; };
  const hover = matchMedia('(hover:hover) and (pointer:fine)');
  document.addEventListener('mouseover', e => { if (!hover.matches) return; const img = e.target.closest && e.target.closest('img.thumb[data-cid]'); if (img) show(img, e.clientX, e.clientY); else if (cur) hide(); });
  document.addEventListener('mousemove', e => { if (cur && hover.matches) show(cur, e.clientX, e.clientY); });
  document.addEventListener('touchstart', e => { const img = e.target.closest && e.target.closest('img.thumb[data-cid]'); if (!img) { if (!el.hidden) hide(); return; } held = false; clearTimeout(holdT); holdT = setTimeout(() => { held = true; show(img, 0, 0, true); if (navigator.vibrate) navigator.vibrate(10); }, 380); }, {passive:true});
  document.addEventListener('touchmove', () => clearTimeout(holdT), {passive:true});
  document.addEventListener('touchend', e => { clearTimeout(holdT); if (held) { e.preventDefault(); held = false; setTimeout(hide, 0); } });
  document.addEventListener('contextmenu', e => { if (e.target.closest && e.target.closest('img.thumb[data-cid]')) e.preventDefault(); });
  window.addEventListener('hashchange', hide); window.addEventListener('scroll', () => { if (cur && !hover.matches) hide(); }, {passive:true});
})();
