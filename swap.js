/* ---------- Pull-list progress, swap confirmation after a deck changes, 3D printable QR labels ---------- */

// Sticky "7 of 22 pulled" bar on any page with pull checkboxes (single deck and game night); finished stops dim.
function pullProgress(){
  const view = $('#view'); if (!view) return;
  const boxes = [...view.querySelectorAll('input[data-pick]')];
  let bar = view.querySelector('.pullprog');
  if (!boxes.length) { if (bar) bar.remove(); return; }
  const done = boxes.filter(b => b.checked).length;
  if (!bar) { bar = document.createElement('div'); bar.className = 'pullprog'; const first = view.querySelector('.stop'); first ? first.before(bar) : view.prepend(bar); }
  bar.innerHTML = '<span>' + (done === boxes.length ? 'All ' + boxes.length + ' ticked' : done + ' of ' + boxes.length + ' ticked') + '</span><span class="bar"><i style="width:' + Math.round(100 * done / boxes.length) + '%"></i></span>';
  view.querySelectorAll('.stop').forEach(st => { const b = [...st.querySelectorAll('input[data-pick]')]; st.classList.toggle('stopdone', b.length > 0 && b.every(x => x.checked)); });
}

// After "Update list" changes a deck: what came in and out, and the swaps that make the deckbox match.
function swapSheet(d, before){
  const after = d.cards, ins = [], outs = [];
  for (const [n, q] of Object.entries(after)) if (q > (before[n] || 0)) ins.push([n, q - (before[n] || 0)]);
  for (const [n, q] of Object.entries(before)) if (q > (after[n] || 0)) outs.push([n, q - (after[n] || 0)]);
  if (!ins.length && !outs.length) return;
  const p = plan(d), pu = p.pulls.reduce((a, x) => a + x.qty, 0), bk = p.back.reduce((a, x) => a + x.qty, 0), mi = p.missing.reduce((a, x) => a + x.qty, 0);
  const li = (arr, sign) => arr.map(([n, q]) => '<li><span class="qty">' + sign + q + '</span><span class="grow">' + esc(n) + '</span></li>').join('');
  sheet('<h2>' + esc(d.name) + ' changed</h2>' +
    (ins.length ? '<div class="sec" style="margin:10px 0 4px">In (' + ins.reduce((a, x) => a + x[1], 0) + ')</div><ul class="list">' + li(ins, '+') + '</ul>' : '') +
    (outs.length ? '<div class="sec" style="margin:14px 0 4px">Out (' + outs.reduce((a, x) => a + x[1], 0) + ')</div><ul class="list">' + li(outs, '−') + '</ul>' : '') +
    '<p style="margin-top:14px">To match the new list: <b>pull ' + pu + '</b>, <b>put back ' + bk + '</b>' + (mi ? ', and ' + mi + ' you don\'t own' : '') + '. DeckPull updates every box once you confirm the swaps.</p>' +
    '<div class="btnrow"><button class="btn" data-act="close">Later</button>' + (pu || bk ? '<button class="btn pri" data-act="swapgo" data-id="' + esc(d.id) + '">Swap them now</button>' : '') + '</div>');
}
ACTIONS.swapgo = id => { close(); location.hash = 'pull-' + id; };

// A deckbox's page (what its QR label opens): the deck's status, what is missing and a way straight to the pull list.
function deckboxPanel(dk){
  const p = plan(dk), pu = p.pulls.reduce((a, x) => a + x.qty, 0), mi = p.missing.reduce((a, x) => a + x.qty, 0);
  if (!pu && !mi && !p.back.length) return '';
  let h = '<div class="card">';
  if (pu || p.back.length) h += '<div class="row"><div class="grow"><b>' + (pu ? pu + ' card' + (pu === 1 ? '' : 's') + ' out of this deckbox' : 'Cards to put back') + '</b></div><a class="btn pri" style="min-height:38px" href="#pull-' + esc(dk.id) + '">Pull list</a></div>';
  if (mi) h += '<div class="sec" style="margin:12px 0 4px">Missing from the deck (' + mi + ')</div><ul class="list">' + p.missing.map(m => '<li>' + thumb(cardOf(m.name), 30) + '<span class="qty">' + m.qty + '×</span><span class="grow">' + esc(m.name) + '</span></li>').join('') + '</ul>';
  return h + '</div>';
}

/* ----- 3D printable QR label: a flat tile with the dark modules raised, as a binary STL ----- */
// Print the base in a light filament and swap to a dark one at the first raised layer (Bambu Studio: right-click the
// layer slider at the base height, "Add color change" / "Add pause"), or paint the top face with the AMS.
function qrSTL(text, sizeMm, baseMm, raiseMm){
  const q = qrcode(0, 'M'); q.addData(text); q.make();
  const n = q.getModuleCount(), quiet = 2, cell = sizeMm / (n + quiet * 2), tris = [];
  const box = (x0, y0, z0, x1, y1, z1) => {
    const v = [[x0,y0,z0],[x1,y0,z0],[x1,y1,z0],[x0,y1,z0],[x0,y0,z1],[x1,y0,z1],[x1,y1,z1],[x0,y1,z1]];
    [[0,2,1],[0,3,2],[4,5,6],[4,6,7],[0,1,5],[0,5,4],[1,2,6],[1,6,5],[2,3,7],[2,7,6],[3,0,4],[3,4,7]].forEach(f => tris.push(f.map(i => v[i])));
  };
  box(0, 0, 0, sizeMm, sizeMm, baseMm);
  for (let r = 0; r < n; r++) {          // one long box per horizontal run of dark modules
    let c = 0;
    while (c < n) {
      if (!q.isDark(r, c)) { c++; continue; }
      let e = c; while (e < n && q.isDark(r, e)) e++;
      const y1 = sizeMm - (quiet + r) * cell, y0 = y1 - cell;   // row 0 at the top, so the code isn't mirrored
      box((quiet + c) * cell, y0, baseMm, (quiet + e) * cell, y1, baseMm + raiseMm);
      c = e;
    }
  }
  const buf = new ArrayBuffer(84 + tris.length * 50), dv = new DataView(buf);
  dv.setUint32(80, tris.length, true);
  tris.forEach((t, i) => {
    const o = 84 + i * 50;
    const [a, b, c] = t, u = [b[0]-a[0], b[1]-a[1], b[2]-a[2]], w = [c[0]-a[0], c[1]-a[1], c[2]-a[2]];
    const nx = u[1]*w[2]-u[2]*w[1], ny = u[2]*w[0]-u[0]*w[2], nz = u[0]*w[1]-u[1]*w[0], L = Math.hypot(nx, ny, nz) || 1;
    [nx/L, ny/L, nz/L, ...a, ...b, ...c].forEach((x, k) => dv.setFloat32(o + k * 4, x, true));
  });
  return buf;
}
function sLabel3D(id){
  const l = S.locs[id];
  sheet('<h2>3D printed label</h2><p class="small mut">A square tile with the QR code raised on top, for ' + esc(l.name) + '. Glue it on, or set it into a pocket in a printed box.</p>' +
    '<label class="f" for="l3size">Size</label><select id="l3size">' + [25, 30, 35, 40, 50, 60].map(s => '<option value="' + s + '"' + (s === (S.meta.label3d || 35) ? ' selected' : '') + '>' + s + ' × ' + s + ' mm</option>').join('') + '</select>' +
    '<p class="small mut">Base 1.2 mm, code raised 0.6 mm. In Bambu Studio, add a colour change at the first layer above 1.2 mm: light base, dark code. Phones read codes down to about 25 mm, and bigger is easier.</p>' +
    '<div class="btnrow"><button class="btn" data-act="close">Cancel</button><button class="btn pri" data-act="l3go" data-id="' + esc(id) + '">Download STL</button></div>');
}
ACTIONS.label3d = id => sLabel3D(id);
ACTIONS.l3go = async id => {
  const l = S.locs[id], size = +$('#l3size').value; S.meta.label3d = size; put(S.meta, true);
  const blob = new Blob([qrSTL(linkFor(id), size, 1.2, 0.6)], {type:'model/stl'}), a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = 'label-' + l.name.replace(/[^\w -]/g, '').replace(/\s+/g, '-') + '-' + size + 'mm.stl';
  document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  close(); toast('Label saved');
};

// "Keep sideboard and maybeboard cards in this deckbox" on the deck page
document.addEventListener('change', async e => {
  const id = e.target.dataset && e.target.dataset.extras; if (id === undefined || !S.decks[id]) return;
  const d = S.decks[id]; if (e.target.checked) delete d.extrasOut; else d.extrasOut = true;
  await put(d); render(); toast(e.target.checked ? 'Sideboard and maybeboard stay in the deckbox' : 'Sideboard and maybeboard cards will be put back');
});
