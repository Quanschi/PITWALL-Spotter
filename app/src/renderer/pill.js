// Trainings-Overlay. Klein: Punkt grün = zeichnet auf, grau = pausiert, gelb = wartet.
// Aufgeklappt mit Vergleichsrunde: Bremsansage, Kurve und Auswertung nach der Runde.
const COLORS = { rec: 'var(--green)', pause: 'var(--muted)', wait: 'var(--amber)' };
const TEXT = { rec: 'Pitwall zeichnet auf', pause: 'Pitwall pausiert', wait: 'Pitwall wartet auf LMU' };
const DEMO = { ref: { name: 'Beste', time: 107.959 }, lap: null, view: { kind: 'count', label: 'T6 · Bremsen in', big: '120 m', x: 60, foot: ['Min. 142 km/h', 'Gang 3'],
  curve: { gas: '0,4 100,4 108,36 174,36 205,24 251,4 266,4', brake: '0,36 102,36 108,4 143,8 184,22 220,36 266,36' } } };
const el = id => document.getElementById(id);
const cmd = window.spotter.cmd;
const lapTime = s => { const ms = Math.round(s * 1000); return Math.floor(ms / 60000) + ':' + String(Math.floor(ms / 1000) % 60).padStart(2, '0') + ',' + String(ms % 1000).padStart(3, '0'); };
const gap = d => (d < 0 ? '−' : '+') + Math.abs(d).toFixed(3).replace('.', ',');
const text = (id, v) => { const e = el(id); if (e.textContent !== v) e.textContent = v; };
let S = null, size = '', curve = null, lapShown = null, tipShown = '', drag = null;

window.spotter.onState(s => { S = s; draw(); });

function draw() {
  const { status, opts = {}, open, locked, demo } = S, data = demo ? DEMO : S.data || {}, v = data.view;
  const coach = !!(open && opts.brakes !== false && status === 'rec' && data.ref && v);
  el('pill').hidden = coach; el('coach').hidden = !coach;
  el('box').classList.toggle('locked', !!locked);
  for (const d of document.querySelectorAll('.dot')) { d.style.background = COLORS[status] || 'transparent'; d.classList.toggle('rec', status === 'rec'); }
  text('sr', TEXT[status] || '');
  el('pill').title = !coach && open === false && data.ref ? 'Bremspunkte anzeigen' : '';
  if (coach) {
    el('coach').className = 'coach ' + v.kind;
    text('ref', `gegen ${data.ref.name} · ${lapTime(data.ref.time)}`);
    text('lbl', v.label); text('big', v.big);
    el('big').style.fontSize = v.kind === 'count' ? '30px' : v.kind === 'next' || v.kind === 'feedback' ? '20px' : '25px';
    el('big').style.color = v.close || v.off || v.kind === 'release' ? 'var(--amber)' : v.kind === 'next' ? 'var(--muted)' : v.kind === 'feedback' ? 'var(--green)' : '';
    el('curve').style.display = opts.curve === false ? 'none' : '';
    if (curve !== v.curve.gas) { curve = v.curve.gas; el('cg').setAttribute('points', v.curve.gas); el('cb').setAttribute('points', v.curve.brake); }
    el('cx').setAttribute('x1', v.x); el('cx').setAttribute('x2', v.x);
    el('foot').hidden = opts.tempo === false && v.kind !== 'feedback';
    v.foot.forEach((t, i) => { const e = el('foot').children[i]; if (e.textContent !== t) e.textContent = t; });
  }
  drawLap(coach ? data.lap : null);
  const t = S.tip, tip = t ? `<span><small>Neue Team-Bestzeit</small>${esc(t.name)}</span><span class="mono">${lapTime(t.time)}</span><span class="mono gap">${gap(t.gap)}</span>` : '';
  if (tip !== tipShown) { tipShown = tip; el('tip').innerHTML = tip; el('tip').hidden = !t; }
  const b = el('box').getBoundingClientRect(), k = Math.ceil(b.width) + 'x' + Math.ceil(b.height);
  if (k !== size) { size = k; cmd('pillSize', { w: b.width, h: b.height }); }
}

function drawLap(l) {
  const key = l ? l.time + '|' + l.ref : null;
  if (key === lapShown) return;
  lapShown = key; el('lap').hidden = !l;
  if (!l) return;
  const hit = l.apex.filter(a => a.hit).length;
  el('lap').innerHTML = `<div class="row sp"><span class="lap">Deine Runde${l.invalid ? ' · Track Limits' : ''}</span></div>
    <div class="row sp" style="align-items:baseline"><span class="mono" style="font-size:22px;font-weight:700">${lapTime(l.time)}</span><span class="mono" style="font-size:15px;font-weight:700;color:${l.diff > 0 ? '#EC6B5A' : '#86efac'}">${gap(l.diff)}</span></div>
    <div class="row sp lap"><span>Gleiche Linie</span><span class="mono">${l.same} %</span></div><div class="track"><i style="width:${l.same}%"></i></div>
    ${l.apex.length ? `<div class="row sp lap"><span>Apex getroffen</span><span class="mono">${hit} von ${l.apex.length}</span></div><div class="apex">${l.apex.map(a => `<span class="mono ${a.hit ? '' : 'no'}">T${esc(a.n)}</span>`).join('')}</div>` : ''}`;
}

// Ziehen mit der Maus; ein Klick ohne Ziehen klappt auf.
document.addEventListener('pointerdown', async e => {
  if (e.button || e.target.closest('button')) return;
  const start = { x: e.screenX, y: e.screenY, last: null, moved: false }; drag = start;
  el('box').setPointerCapture(e.pointerId);
  const g = await cmd('pillGrab');
  if (drag === start && g.ok) { start.cx = g.cx; start.y0 = g.y; }
});
document.addEventListener('pointermove', e => {
  if (!drag) return;
  const dx = e.screenX - drag.x, dy = e.screenY - drag.y;
  if (!drag.moved && Math.hypot(dx, dy) < 4) return;
  drag.moved = true;
  if (drag.cx != null) { drag.last = { cx: drag.cx + dx, y: drag.y0 + dy }; cmd('pillMove', drag.last); }
});
document.addEventListener('pointerup', () => {
  const d = drag; drag = null;
  if (!d) return;
  if (d.last) cmd('pillMove', { ...d.last, done: true });
  else if (!d.moved && S && !el('pill').hidden && S.open === false) cmd('pillOpen', { open: true });
});
el('close').addEventListener('click', () => cmd('pillOpen', { open: false }));
