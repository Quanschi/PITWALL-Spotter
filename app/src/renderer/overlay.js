// Overlay im Spiel. Zeichnet einmal pro Sekunde neu (Ereignisse sofort),
// behält dabei Eingaben, Fokus und laufendes Ziehen.
const ui = {
  tab: null, open: null, collapsed: false, incMenu: false, fix: null, strat: 'replan',
  tmode: 'one', tsel: 'fl', drag: null, over: null, moved: null, incKind: {}, carPick: null, plannedHeight: 0,
};
let S = null;
const $root = document.getElementById('root');
const cmd = (name, args) => window.spotter.cmd(name, args);

window.spotter.onState(s => {
  S = s;
  if (ui.tab == null) ui.tab = s.settings.startTab || 'jetzt';
  if (ui.drag == null) render();
});
window.spotter.onAction(a => {
  if (a.type === 'tab') { ui.tab = a.tab; ui.fix = null; render(); }
  if (a.type === 'incident') { ui.tab = 'vorfaelle'; newIncident(); }
  if (a.type === 'driverChange') goDriverChange();
});

// ---------- Hilfen ----------
const f1 = x => (Math.round(x * 10) / 10).toFixed(1).replace('.', ',');
function stintsP() { return S ? playable(S) : []; }
function curIdx() { return S.stintIdx ?? null; }
function curStint() { const i = curIdx(); return i == null ? null : stintsP()[i]; }
function startOf(stint) { const i = (S.stints || []).findIndex(x => x.id === stint.id); return S.starts[i]; }
function driverData() { return S.driverData || (S.live && S.live.driving ? S.live : null); }

// Plätze seit dem Start: ▲ gewonnen (grün), ▼ verloren (rot).
function posDelta(L) {
  if (L.startClassPosition == null || L.classPosition == null) return '';
  const d = L.startClassPosition - L.classPosition;
  if (!d) return '';
  return `<div class="mono" style="font-size:11px;font-weight:600;color:${d > 0 ? 'var(--green)' : 'var(--red)'}">${d > 0 ? '▲' : '▼'} ${Math.abs(d)}</div>`;
}

function presenceList() {
  const ppl = (S.presence || []).slice();
  const out = [];
  const drv = ppl.find(p => p.role === 'driver');
  const cur = curStint();
  const gameDriver = S.live && S.live.driver;
  // Spielname des Fahrers einem Pitwall-Namen zuordnen (z. B. „Max“ → „Max_82“).
  const known = gameDriver ? (ppl.find(p => sameName(p.name, gameDriver)) || (S.members || []).find(m => sameName(m.name, gameDriver))) : null;
  const driverLive = !!drv || !!(S.live && S.live.driving) || !!(known && ppl.includes(known));
  // Vor dem echten Rennstart gibt es keinen Fahrer aus dem Plan, der „fehlen“ könnte.
  const dn = drv ? drv.name : gameDriver ? (known ? known.name : gameDriver) : (S.sessionKind === 'race' && cur ? driverName(S, cur) : '');
  if (dn) out.push({ name: dn.split(' ')[0], on: driverLive, role: 'Fahrer' });
  ppl.filter(p => p.role === 'spotter' && !(known && p === known && !drv)).forEach(p => out.push({ name: (p.name || '').split(' ')[0], on: true, role: 'Spotter' }));
  if (!ppl.some(p => p.role === 'spotter') && cur && cur.spotter_id) out.push({ name: spotterName(S, cur).split(' ')[0], on: false, role: 'Spotter' });
  return out;
}

// ---------- Rahmen ----------
function render() {
  if (!S) return;
  const keep = saveInputs();
  const st = S.settings;
  $root.style.transform = `scale(${(st.scale || 100) / 100})`;
  // Eingeklappt: nur der Kopf, auch der Hintergrund schrumpft mit (keine feste Höhe).
  const fixedH = st.overlayHeight && st.overlayHeight !== 'jetzt' && !ui.collapsed;
  const h = fixedH ? (st.overlayHeight === 'full' ? window.screen.availHeight / ((st.scale || 100) / 100) - 24 : Number(st.overlayHeight)) : null;
  const ev = S.event || {};
  const sub = [ev.name || ev.track, S.team && S.team.name, S.live && S.live.carNumber ? '#' + S.live.carNumber : (S.team && S.team.car_number ? '#' + S.team.car_number : ''), S.live && S.live.carClass].filter(Boolean).join(' · ');
  const live = S.status === 'ok';
  const remain = S.live ? clock(S.live.timeRemaining) : '–';
  const head = `
    <div class="head ${st.lockPos ? 'locked' : ''}">
      <div style="flex:1;min-width:0">
        <div style="display:flex;align-items:center;gap:6px"><span class="brand">PIT<b>WALL</b> <small>SPOTTER</small></span>${S.previewActive ? '<span class="chipv">VORSCHAU</span>' : ''}${st.lockPos ? ICON.lock : ''}</div>
        <div class="sub">${esc(sub || 'Pitwall Spotter')}</div>
      </div>
      <div style="text-align:right">
        <div style="display:flex;align-items:center;gap:6px;justify-content:flex-end"><span class="dot" style="width:8px;height:8px;background:${live ? 'var(--green)' : S.online ? 'var(--muted)' : 'var(--amber)'}"></span><span class="mono" style="font-size:11px;font-weight:700;color:${live ? 'var(--green)' : S.online ? 'var(--muted)' : 'var(--amber)'}">${live ? 'LIVE' : S.online ? 'BEREIT' : 'OFFLINE'}</span></div>
        <div class="mono" style="font-size:14px;font-weight:700;margin-top:1px">${remain}</div>
      </div>
      <button type="button" class="btn" data-act="collapse" aria-label="${ui.collapsed ? 'Overlay aufklappen' : 'Overlay einklappen'}" style="width:32px;padding:0">${ui.collapsed ? ICON.expand : ICON.collapse}</button>
    </div>`;
  let inner;
  const special = specialState();
  if (special) inner = special;
  else {
    const offline = !S.online ? `<div class="offline">${ICON.warn}<span style="flex:1">Pitwall nicht erreichbar${S.pending ? ' · ' + S.pending + ' Änderungen warten' : ''}</span><button class="btn" data-act="reconnect" style="min-height:26px">Neu verbinden</button></div>` : '';
    const livebar = `<div class="livebar" style="padding-top:2px">${presenceList().map(p => `<span class="p"><span class="dot" style="background:${p.on ? 'var(--green)' : 'var(--red)'}"></span><span>${esc(p.name)}</span><span class="sr">${p.role} ${p.on ? 'live' : 'aus'}</span></span>`).join('') || '<span class="p" style="color:var(--muted)">–</span>'}</div>`;
    const incCount = (S.incidents || []).filter(i => curStint() && i.stint_id === curStint().id).length;
    const tabs = [['jetzt', 'Jetzt'], ['box', 'Box'], ['plan', 'Stintplan'], ['vorfaelle', 'Vorfälle' + (incCount ? ' ' + incCount : '')]];
    const tabbar = `<div class="tabs" role="tablist">${tabs.map(([id, l]) => `<button type="button" role="tab" aria-selected="${ui.tab === id && !ui.fix}" class="tab ${ui.tab === id && !ui.fix ? 'on' : ''}" data-tab="${id}">${l}</button>`).join('')}</div>`;
    const showJetzt = ui.tab === 'jetzt' && !ui.fix;
    const other = ui.fix ? renderFix() : ui.tab === 'box' ? renderBox() : ui.tab === 'plan' ? renderPlan() : ui.tab === 'vorfaelle' ? renderIncidents() : '';
    const body = fixedH
      ? `<div class="body"><div class="scroll">${showJetzt ? `<div class="layer">${renderJetzt()}</div>` : other}</div></div>`
      : `<div class="body"><div class="layer ${showJetzt ? '' : 'hidden'}" ${showJetzt ? '' : 'aria-hidden="true"'}>${renderJetzt()}</div>${showJetzt ? '' : `<div class="scroll">${other}</div>`}</div>`;
    inner = offline + livebar + tabbar + body;
  }
  $root.innerHTML = `<section aria-label="Pitwall Spotter Overlay" class="panel ${S.previewActive ? 'preview' : ''} ${ui.collapsed ? 'collapsed' : ''} ${fixedH ? 'fixed' : ''}" style="--alpha:${(st.opacity || 94) / 100};${fixedH ? 'height:' + h + 'px' : ''}">${head}${inner}</section>`;
  restoreInputs(keep);
  reportSize();
}

function reportSize() {
  const el = $root.firstElementChild;
  if (!el) return;
  const h = Math.ceil(el.getBoundingClientRect().height / ((S.settings.scale || 100) / 100)) + 8;
  if (Math.abs(h - ui.plannedHeight) > 2) { ui.plannedHeight = h; cmd('overlaySize', { height: h }); }
}

function saveInputs() {
  const a = document.activeElement;
  const vals = {};
  $root.querySelectorAll('input[data-key]').forEach(i => { vals[i.dataset.key] = i.value; });
  // Scrollposition merken: Das Overlay zeichnet sich laufend neu, sonst springt die Liste an den Anfang.
  const sc = $root.querySelector('.scroll, .jetzt-scroll');
  const view = ui.fix ? 'fix' : ui.tab;
  return { vals, focus: a && a.dataset ? a.dataset.key : null, sel: a && a.selectionStart != null ? [a.selectionStart, a.selectionEnd] : null, scroll: sc ? { view: ui.scrollView, top: sc.scrollTop } : null, view };
}
function restoreInputs(k) {
  $root.querySelectorAll('input[data-key]').forEach(i => { if (k.vals[i.dataset.key] != null) i.value = k.vals[i.dataset.key]; });
  if (k.focus) { const i = $root.querySelector(`input[data-key="${k.focus}"]`); if (i) { i.focus({ preventScroll: true }); if (k.sel) i.setSelectionRange(k.sel[0], k.sel[1]); } }
  const sc = $root.querySelector('.scroll, .jetzt-scroll');
  if (sc && k.scroll && k.scroll.view === k.view) sc.scrollTop = k.scroll.top;
  ui.scrollView = k.view;
}

// ---------- Sonderzustände ----------
function specialState() {
  if (!S.user) return `<div class="state"><div style="font-size:15px;font-weight:600">Nicht angemeldet</div><button class="btn primary" data-act="settings" data-section="start">Anmelden</button></div>`;
  if (!S.team) {
    const next = (S.races || [])[0];
    return `<div class="state"><div class="lbl">Kein Rennen</div>${next ? `<div class="tile" style="padding:10px"><div class="lbl">Nächstes</div><div style="font-size:14px;font-weight:600">${esc(next.eventName || '')}</div><div class="mono" style="font-size:12px;color:var(--muted)">${new Date(next.start).toLocaleString('de-DE', { weekday: 'short', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}</div></div>` : ''}<button class="btn" data-act="settings" data-section="start">Rennen wählen</button></div>`;
  }
  if (S.status === 'no_lmu' || S.status === 'frozen' || S.status === 'no_session') {
    const rows = [['LMU', S.status !== 'no_lmu'], ['Plugins', S.status !== 'no_lmu'], ['Session', S.status === 'ok'], ['Teamauto', false]];
    return `<div class="state"><div class="lbl">LMU nicht bereit</div>${rows.map(([l, ok], i) => `<div class="check"><i style="background:${ok ? 'rgba(34,197,94,.18);color:#86efac' : i === rows.findIndex(r => !r[1]) ? 'rgba(232,92,74,.18);color:#E85C4A' : 'var(--panel2);color:var(--muted)'}">${ok ? '✓' : i === rows.findIndex(r => !r[1]) ? '✕' : '–'}</i>${l}</div>`).join('')}${S.status === 'no_lmu' ? '<div style="font-size:12px;color:var(--red)">Settings › Gameplay › Enable Plugins, dann LMU neu starten</div>' : ''}<button class="btn" data-act="settings" data-section="start">Status prüfen</button></div>`;
  }
  if (S.status === 'no_car') {
    const c = S.candidates || [];
    if (ui.carPick == null && c[0]) ui.carPick = c[0].slot;
    return `<div class="state"><div style="font-size:15px;font-weight:600">Ist das euer Auto?</div>${c.map(x => `<div class="cand ${ui.carPick === x.slot ? 'on' : ''}" role="radio" tabindex="0" aria-checked="${ui.carPick === x.slot}" data-act="pickcar" data-slot="${x.slot}"><span class="mono" style="font-weight:700">${esc(x.carNumber ? '#' + x.carNumber : 'Slot ' + x.slot)}</span><span style="flex:1;min-width:0" class="ell">${esc(x.driver)} · <span style="color:var(--muted)">${esc(x.carClass)}</span></span></div>`).join('')}<button class="btn primary" data-act="confirmcar" ${ui.carPick == null ? 'disabled' : ''}>Das ist unser Auto</button></div>`;
  }
  return null;
}

// ---------- Jetzt ----------
function renderJetzt() {
  const L = S.live || {};
  const list = stintsP();
  const i = curIdx();
  const cur = curStint();
  const next = i != null ? list[i + 1] : null;
  const lapsIn = S.lapsInStint ?? 0;
  const plannedLaps = cur ? cur.laps || 0 : 0;
  const pct = plannedLaps ? Math.min(100, Math.round(lapsIn / plannedLaps * 100)) : 0;
  const d = driverData() || {};
  const ve = L.ve ?? d.ve;
  const fuel = d.fuel ?? L.fuel;
  const dmg = L.driving ? L.damagePct : d.damagePct ?? L.damagePct;
  const planIn = plannedLaps ? Math.max(0, plannedLaps - lapsIn) : null;
  const forced = L.forcedLeft ?? null;
  const boxIn = forced != null && (planIn == null || forced < planIn) ? forced : planIn;
  const boxForced = forced != null && boxIn === forced && forced !== planIn;
  const outAt = (S.feed || []).find(f => f.type === 'pit_out');
  const b = S.settings.blocks || {};
  let html = '';
  if (b.driver !== false) html += `
    <div style="display:flex;gap:10px;align-items:stretch">
      <div style="width:4px;border-radius:2px;background:${cur ? colorFor(S, cur.user_id, cur.driver_name) : 'var(--muted)'}"></div>
      <div style="flex:1;min-width:0">
        <div class="lbl">${i != null ? `Stint ${i + 1} von ${list.length} · läuft` : 'Stint'}</div>
        <div style="font-size:16px;font-weight:600;margin-top:1px" class="ell">${esc(L.driver || (cur ? driverName(S, cur) : '–'))}</div>
        <div style="font-size:12px;color:var(--muted)" class="ell">Spotter ${esc(cur ? spotterName(S, cur) : '–')} · Stopps ${L.stops ?? 0}</div>
      </div>
      <div style="text-align:right"><div class="lbl">Klasse</div><div class="mono" style="font-size:16px;font-weight:700">P${L.classPosition ?? '–'}</div>${posDelta(L)}</div>
    </div>`;
  if (b.laps !== false) html += `
    <div>
      <div style="display:flex;justify-content:space-between;font-size:12px;color:var(--muted)"><span>L ${f1(lapsIn)} von ~${plannedLaps || '–'}</span><span class="mono">letzte ${lapT(L.lastLap)}</span></div>
      <div class="bar"><i style="width:${pct}%"></i></div>
      <div style="display:flex;justify-content:space-between;font-size:12px;color:var(--muted);margin-top:6px"><span>${outAt ? 'raus seit ' + hhmm(outAt.at) : cur ? 'Start ' + hhmm(startOf(cur)) : ''}</span><span class="mono">Ø ${L.avgLap ? lapT(L.avgLap).slice(0, -2) : '–'} · beste ${lapT(L.bestLap)}</span></div>
    </div>`;
  if (b.tank !== false) html += `
    <div class="grid3" style="grid-template-columns:repeat(4,minmax(0,1fr))">
      <div class="tile"><div class="lbl">VE</div><div class="big" style="color:var(--blue)">${ve != null ? Math.round(ve) + ' %' : '–'}</div>${L.veLapsLeft != null ? `<div class="sub">~${L.veLapsLeft.toFixed(1).replace('.', ',')} L</div>` : ''}</div>
      <div class="tile"><div class="lbl">Tank</div><div class="big" style="color:${fuel != null && fuel < 15 ? 'var(--red)' : 'var(--text)'}">${fuel != null ? Math.round(fuel) + ' %' : '–'}</div>${L.fuelLapsLeft != null ? `<div class="sub">~${L.fuelLapsLeft.toFixed(1).replace('.', ',')} L</div>` : ''}</div>
      <div class="tile"><div class="lbl">Schaden</div><div class="big" style="color:${dmg == null ? 'var(--text)' : dmg >= 40 ? 'var(--red)' : dmg > 0 ? 'var(--amber)' : 'var(--green)'}">${dmg != null ? dmg + ' %' : '–'}</div></div>
      <div class="tile"><div class="lbl">Box in</div><div class="big" style="color:${boxForced ? 'var(--red)' : 'var(--amber)'}">${boxIn != null ? (boxForced ? '' : '~') + f1(boxIn) + '<small>L</small>' : '–'}</div></div>
    </div>`;
  if (b.tyres !== false && d.tyres) {
    const C19 = 2 * Math.PI * 19;
    html += `<div class="tile" style="padding:10px"><div class="lbl">Reifen · ${esc(d.tyres[0].compound || '')}</div>
      <div style="display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:4px;margin-top:6px">${d.tyres.map((w, k) => {
        const wc = w.wear < 50 ? '#E85C4A' : w.wear < 70 ? '#FFB020' : '#22c55e';
        // Kalt/heiß gemessen an der Wohlfühltemperatur der Mischung (±10 °C), sonst 75–95 °C.
        const lo = w.optimal != null ? w.optimal - 10 : 75, hi = w.optimal != null ? w.optimal + 10 : 95;
        const tc = w.temp < lo ? '#6E9FDB' : w.temp > hi ? '#E85C4A' : '#22c55e';
        return `<div style="display:flex;flex-direction:column;align-items:center;gap:1px"><span class="mono" style="font-size:10px;color:var(--muted)">${CORNERS[k][1]}</span>
          <div style="position:relative;width:58px;height:58px" role="img" aria-label="${CORNERS[k][2]}: ${w.wear} %, ${w.temp} °C"><svg aria-hidden="true" width="58" height="58" viewBox="0 0 58 58" style="position:absolute;inset:0"><circle cx="29" cy="29" r="26" fill="none" stroke="${tc}" stroke-width="3"/><circle cx="29" cy="29" r="19" fill="#111317" stroke="#2E333C" stroke-width="5"/><circle cx="29" cy="29" r="19" fill="none" stroke="${wc}" stroke-width="5" stroke-linecap="round" stroke-dasharray="${(C19 * w.wear / 100).toFixed(1)} ${C19.toFixed(1)}" transform="rotate(-90 29 29)"/></svg>
          <div class="mono" style="position:absolute;inset:0;display:flex;align-items:center;justify-content:center;font-size:13px;font-weight:700;color:${wc}">${w.wear}%</div></div>
          <span class="mono" style="font-size:11px;font-weight:600;color:${tc}">${w.temp}°</span></div>`;
      }).join('')}</div></div>`;
  }
  if (b.hint !== false && S.hint) {
    const h = S.hint;
    const pace = h.kind === 'pace';
    if (h.kind === 'box') html += `<div class="hint incident"><div style="display:flex;gap:8px;align-items:flex-start"><span style="color:var(--red);margin-top:2px">${ICON.warn}</span>
      <div style="flex:1;font-size:12px;line-height:1.45"><b>Box spätestens Lap ${h.lap}</b><br><span style="color:var(--muted)">${h.left < 1 ? 'Energie reicht nicht für eine weitere Lap' : `Energie reicht noch ${f1(h.left)} Laps`}</span></div></div>
      <div style="margin-top:8px"><button class="btn" style="width:100%" data-act="ignore">OK</button></div></div>`;
    else html += `<div class="hint ${h.kind}"><div style="display:flex;gap:8px;align-items:flex-start"><span style="color:${pace ? 'var(--amber)' : 'var(--red)'};margin-top:2px">${ICON.warn}</span>
      <div style="flex:1;font-size:12px;line-height:1.45"><b>${pace ? (h.delta < 0 ? 'Schneller als geplant' : 'Langsamer als geplant') : 'Vorfall?'}</b><br><span style="color:var(--muted)">${pace ? `Ø ${lapT(h.avgLap).slice(0, -2)} statt ${lapT(h.planned).slice(0, -2)} (${h.delta < 0 ? '−' : '+'}${String(Math.abs(h.delta)).replace('.', ',')} s). Plan anpassen?` : esc(h.text)}</span></div></div>
      <div class="grid2" style="margin-top:8px;gap:6px"><button class="btn primary" data-act="fix">Ansehen</button><button class="btn" data-act="ignore">Ignorieren</button></div></div>`;
  }
  if (b.feed !== false && (S.feed || []).length) {
    const dot = { pit_stop: '#FFB020', driver_change: '#A78BFA', pit_out: '#22c55e', pit_in: '#FFB020', pit_request: '#FFB020', slow_lap: '#E85C4A', impact: '#E85C4A' };
    html += `<div class="feed"><div class="lbl" style="margin-bottom:6px;padding:0">Erkannt</div>${S.feed.slice(0, 4).map(f => `<div><span class="mono" style="color:var(--muted);width:40px">${hhmm(f.at)}</span><span class="dot" style="width:8px;height:8px;background:${dot[f.type] || '#8B9099'};margin-top:4px"></span><span>${esc(f.text)}</span></div>`).join('')}</div>`;
  }
  if (b.next !== false && next) html += `
    <div style="border-top:1px solid var(--line);padding-top:9px;display:flex;align-items:center;gap:10px">
      <div style="width:4px;height:28px;border-radius:2px;background:${colorFor(S, next.user_id, next.driver_name)}"></div>
      <div style="flex:1"><div class="lbl">Als Nächstes · ~${hhmm(startOf(next))}</div><div style="font-size:14px;font-weight:600">Stint ${i + 2} · ${esc(driverName(S, next))}</div></div>
    </div>`;
  const incs = (S.incidents || []).slice(-3).reverse();
  html += `<div style="position:relative">${ui.incMenu ? `<div class="menu" role="menu" aria-label="Vorfall">
      <button type="button" role="menuitem" class="mi" style="color:var(--red)" data-act="newinc">${ICON.warn}<span style="flex:1">Neuen Vorfall anlegen</span><span class="mono" style="color:var(--muted);font-size:10px">jetzt · L ${(L.laps ?? 0) + 1}</span></button>
      ${incs.length ? '<div class="lbl" style="padding:6px 8px 2px">Kommentar zu …</div>' : ''}
      ${incs.map(v => `<button type="button" role="menuitem" class="mi" data-act="pickinc" data-id="${v.id}"><span class="dot" style="background:${v.source === 'app' ? 'var(--red)' : 'var(--amber)'}"></span><span class="mono" style="font-weight:700">${hhmm(new Date(v.occurred_at).getTime())}</span><span class="ell" style="flex:1;min-width:0;color:#C9CDD4">L ${v.lap ?? '–'} · ${esc(v.kind || v.body || '')}</span></button>`).join('')}
    </div>` : ''}
    <div class="grid2"><button type="button" class="btn" data-act="driverchange">${ICON.swap}Fahrerwechsel</button>
    <button type="button" class="btn danger" aria-haspopup="menu" aria-expanded="${ui.incMenu}" data-act="incmenu" style="${ui.incMenu ? 'background:rgba(232,92,74,.12)' : ''}">${ICON.warn}Vorfall${ICON.up}</button></div></div>`;
  return html;
}

// ---------- Box ----------
function renderBox() {
  const L = S.live || {};
  const steps = [['request', 'Anfrage'], ['entering', 'Rein'], ['stopped', 'Steht'], ['exiting', 'Raus']];
  const list = stintsP();
  const i = curIdx();
  const cur = curStint();
  const lapsIn = S.lapsInStint ?? 0;
  const planned = cur ? cur.laps || 0 : 0;
  const next = i != null ? list[i + 1] : null;
  // Alle Stopps bis jetzt (Stint k beginnt mit Stopp k), auch ohne gemessene Standzeit.
  const stops = list.map((s, k) => ({ s, k })).filter(x => x.k > 0 && i != null && x.k <= i).reverse();
  const timed = stops.filter(x => x.s.pit_seconds != null);
  const total = timed.reduce((a, x) => a + Number(x.s.pit_seconds), 0);
  const tires = s => { const t = s.tires_actual; if (!t) return ''; const n = CORNERS.filter(([k]) => t[k]).length; return n ? (n === 4 ? '4× ' : n + '× ') + (t.fl || t.rl || t.fr || t.rr) + ' neu' : 'Reifen bleiben'; };
  // Box spätestens: VE/Sprit reichen nicht bis zum geplanten Stopp.
  const planIn = Math.max(0, planned - lapsIn);
  const forced = L.forcedLeft != null && L.forcedLeft < planIn;
  const boxIn = forced ? L.forcedLeft : planIn;
  const pitting = L.inPits && L.pitState !== 'garage';
  // VE und Sprit für den nächsten Stint: geplante Laps × Verbrauch pro Lap, aufgerundet, höchstens 100 %.
  const need = (label, per) => {
    per = Number(per) || null;
    if (!next || !per || !next.laps) return '';
    const n = Math.ceil(next.laps * per), short = n > 100;
    return `<div style="display:flex;justify-content:space-between;gap:10px;font-size:13px"><span style="color:var(--muted)">${label}</span><span style="font-weight:600;${short ? 'color:var(--red)' : ''}"><span class="mono">${short ? 100 : n} %</span> <span style="color:var(--muted);font-weight:400">· ${short ? 'reicht ' + Math.floor(100 / per) + ' von ' + next.laps + ' L' : next.laps + ' L × ' + per.toFixed(2).replace('.', ',') + ' %'}</span></span></div>`;
  };
  return `<div class="layer">
    <div><div class="lbl" style="margin-bottom:8px">Boxenstatus · live</div><div class="steps">${steps.map(([k, l]) => `<div class="${L.pitState === k ? 'on' : ''}">${l}</div>`).join('')}</div>
      ${L.standingFor != null ? `<div style="display:flex;align-items:baseline;gap:8px;margin-top:8px"><span class="lbl" style="flex:1">Steht</span><span class="mono" style="font-size:22px;font-weight:700;color:var(--amber)">${f1(L.standingFor)} s</span></div>` : ''}</div>
    ${next && !pitting ? `<div class="tile" style="padding:12px;display:flex;flex-direction:column;gap:8px">
      <div style="display:flex;justify-content:space-between;align-items:baseline"><div class="lbl">Nächster Stopp · Stopp ${(L.stops ?? 0) + 1}</div><div class="mono" style="font-size:13px;font-weight:700">~${hhmm(startOf(next))}</div></div>
      <div style="display:flex;align-items:baseline;gap:8px"><span class="mono" style="font-size:22px;font-weight:700;color:${forced ? 'var(--red)' : 'var(--amber)'};line-height:1">in ${f1(boxIn)} L</span><span style="flex:1"></span><span class="mono" style="font-size:12px;color:var(--muted)">L ${f1(lapsIn)} / ${planned}</span></div>
      ${forced && L.boxByLap != null ? `<div style="font-size:12px;color:var(--red)">spätestens Lap ${L.boxByLap}</div>` : ''}
      <div role="progressbar" aria-label="Stint bis zum nächsten Stopp" aria-valuemin="0" aria-valuemax="${planned}" aria-valuenow="${lapsIn}" style="height:6px;border-radius:3px;background:var(--line);overflow:hidden"><div style="width:${planned ? Math.min(100, lapsIn / planned * 100) : 0}%;height:100%;border-radius:3px;background:var(--amber)"></div></div>
      <div style="height:1px;background:var(--line);margin:2px 0"></div>
      <div style="display:flex;justify-content:space-between;gap:10px;font-size:13px"><span style="color:var(--muted)">Fahrer</span><span style="font-weight:600">${esc(driverName(S, next))}</span></div>
      <div style="display:flex;justify-content:space-between;gap:10px;font-size:13px"><span style="color:var(--muted)">Reifen</span><span style="font-weight:600">${(() => { const n = CORNERS.filter(([k]) => next['tire_' + k]).length; return n ? n + '× ' + (next.tire_fl || next.tire_rl || next.tire_fr || next.tire_rr) : 'kein Wechsel'; })()}</span></div>
      ${need('VE', L.vePerLap)}${need('Sprit', L.fuelPerLap)}
    </div>` : ''}
    <div><div class="lbl" style="margin-bottom:6px">Letzte Stopps</div>
      ${stops.length ? stops.map(x => `<div style="display:grid;grid-template-columns:24px 1fr auto;gap:8px;font-size:12px;padding:6px 0;border-bottom:1px solid var(--panel2)"><span class="mono" style="color:var(--muted)">${x.k}</span><span class="ell">${esc([hhmm(startOf(x.s)), tires(x.s), driverName(S, list[x.k - 1]) !== driverName(S, x.s) ? driverName(S, list[x.k - 1]) + ' → ' + driverName(S, x.s) : ''].filter(Boolean).join(' · '))}</span><span class="mono">${x.s.pit_seconds != null ? secs(x.s.pit_seconds) : '–'}</span></div>`).join('') : '<div style="font-size:12px;color:var(--muted)">–</div>'}
      ${timed.length ? `<div style="font-size:12px;color:var(--muted);margin-top:6px">Boxenzeit gesamt ${mmss(total)} · Ø ${secs(total / timed.length)}${S.team && S.team.pit_delta_seconds ? ' · Plan ' + Math.round(S.team.pit_delta_seconds) + ' s' : ''}</div>` : ''}
    </div></div>`;
}

// ---------- Stintplan ----------
function movableIds() {
  const list = S.stints || [];
  const cur = curStint();
  const curPos = cur ? list.findIndex(s => s.id === cur.id) : -1;
  const lockedBy = lockedStints();
  return new Set(list.filter((s, k) => k > curPos && !lockedBy[s.id]).map(s => s.id));
}
function lockedStints() {
  const out = {};
  (S.presence || []).forEach(p => { if (p.openStint && p.user_id !== (S.user && S.user.id)) out[p.openStint] = (p.name || '').split(' ')[0]; });
  return out;
}

function renderPlan() {
  const list = S.stints || [];
  const cur = curStint();
  const curPos = cur ? list.findIndex(s => s.id === cur.id) : -1;
  const mov = movableIds();
  const locked = lockedStints();
  const canEdit = S.isMember;
  const rows = list.map((s, k) => {
    const st = k < curPos ? 'done' : k === curPos ? 'live' : '';
    const open = ui.open === s.id;
    const dots = CORNERS.map(([c]) => { const v = s['tire_' + c]; return `<i style="${TC[v] ? 'background:' + TC[v] : 'box-shadow:inset 0 0 0 1px #8B9099'}"></i>`; }).join('');
    const canDrag = canEdit && mov.has(s.id);
    const dropStyle = ui.drag === s.id ? 'opacity:.4' : (ui.over === s.id && ui.drag && ui.drag !== s.id) ? `box-shadow:0 ${list.findIndex(x => x.id === ui.drag) < k ? '2px' : '-2px'} 0 #FFB020` : '';
    const laps = st === 'live' ? `${Math.floor(S.lapsInStint ?? 0)}/${s.laps ?? '–'}` : (s.laps ?? '–');
    return `<div draggable="${canDrag}" data-stint="${s.id}" style="border-radius:6px;${dropStyle}">
      <button type="button" class="row ${st} ${open ? 'open' : ''}" data-act="openstint" data-id="${s.id}" aria-expanded="${open}">
        <span class="mono" style="color:var(--muted)">${k + 1}</span>
        <span style="height:26px;border-radius:2px;background:${colorFor(S, s.user_id, s.driver_name)}"></span>
        <span style="min-width:0"><span class="ell">${esc(driverName(S, s))} <span style="color:${st === 'live' ? '#86efac' : 'var(--muted)'};font-size:12px">${st === 'live' ? '· läuft' : st === 'done' ? '· ist' : ''}</span>${locked[s.id] ? `<span class="lockname">${esc(locked[s.id])}</span>` : ''}</span><span class="ell" style="font-size:11px;color:var(--muted)">Spotter ${esc(spotterName(S, s))}</span></span>
        <span class="mono" style="font-size:12px">${hhmm(S.starts[k])}</span>
        <span class="mono" style="font-size:12px;color:var(--muted);text-align:right;white-space:nowrap">${laps}</span>
        <span class="tdots" role="img" aria-label="${CORNERS.map(([c, , nm]) => nm + ': ' + (s['tire_' + c] || 'kein Wechsel')).join(', ')}">${dots}</span>
        <span class="grip" aria-hidden="true" style="opacity:${canDrag ? 1 : 0}">${'<i></i>'.repeat(6)}</span>
      </button>${open ? renderStintEdit(s, canEdit && !locked[s.id], canEdit && k > curPos && !locked[s.id]) : ''}</div>`;
  }).join('');
  return `<div style="padding:8px 4px 10px"><div class="lbl" style="display:grid;grid-template-columns:20px 4px 1fr 46px 62px 22px 12px;gap:7px;padding:0 12px 6px"><span>#</span><span></span><span>Fahrer</span><span>Start</span><span style="text-align:right">L</span><span></span><span></span></div>${rows}
    ${ui.moved ? `<div class="undo" role="status"><span style="flex:1">${esc(ui.moved.text)}</span><button class="btn" data-act="undomove" style="min-height:28px">Rückgängig</button></div>` : ''}</div>`;
}

function tireBudget() {
  const total = S.event && Number(S.event.tyre_sets) > 0 ? Math.round(Number(S.event.tyre_sets)) : null;
  if (total == null) return null;
  // wie Pitwall tireBudget: einzelne Reifen, Wets zählen nicht, Quali-Satz getrennt
  const quali = S.team && Number(S.team.quali_tyre_sets) > 0 ? Math.min(4, total) : 0;
  const tireOf = (s, c) => s.tires_actual ? s.tires_actual[c] : s['tire_' + c];
  const used = (S.stints || []).filter(s => !s.tires_from_quali).reduce((a, s) => a + CORNERS.filter(([c]) => tireOf(s, c) && tireOf(s, c) !== 'Wet').length, 0);
  return total - quali - used;
}

function renderStintEdit(s, canEdit, canDelete) {
  const people = (S.members || []).map(m => m);
  const dis = canEdit ? '' : 'disabled';
  const set = { fl: s.tire_fl || '', fr: s.tire_fr || '', rl: s.tire_rl || '', rr: s.tire_rr || '' };
  const cur = ui.tmode === 'all' ? (new Set(Object.values(set)).size === 1 ? set.fl : null) : set[ui.tsel];
  const left = tireBudget();
  return `<div class="edit">
    <div class="lbl">Fahrer</div><div style="display:flex;flex-wrap:wrap;gap:6px">${people.map(p => `<button type="button" class="chip ${p.user_id === s.user_id ? 'on' : ''}" data-act="setdriver" data-id="${s.id}" data-user="${p.user_id}" ${dis}>${esc(p.name)}</button>`).join('')}</div>
    <div class="lbl">Spotter</div><div style="display:flex;flex-wrap:wrap;gap:6px">${people.map(p => `<button type="button" class="chip ${p.user_id === s.spotter_id ? 'on' : ''}" data-act="setspotter" data-id="${s.id}" data-user="${p.user_id}" ${dis}>${esc(p.name)}</button>`).join('')}<button type="button" class="chip ${!s.spotter_id ? 'on' : ''}" data-act="setspotter" data-id="${s.id}" data-user="" ${dis}>offen</button></div>
    <div class="lbl">Laps</div><div style="display:flex;gap:8px"><button type="button" class="btn" style="flex:1" data-act="laps" data-id="${s.id}" data-d="-1" ${dis}>− 1</button><div class="mono" style="flex:1;display:flex;align-items:center;justify-content:center;font-size:15px;font-weight:700">${s.laps ?? '–'} L</div><button type="button" class="btn" style="flex:1" data-act="laps" data-id="${s.id}" data-d="1" ${dis}>+ 1</button></div>
    <div style="display:flex;align-items:center;gap:6px"><div class="lbl" style="flex:1">Reifenwechsel</div>${left != null ? `<span class="mono" style="font-size:10px;color:${left <= 0 ? 'var(--red)' : 'var(--muted)'}">${left} neu</span>` : ''}<div class="seg2"><button type="button" class="${ui.tmode === 'all' ? 'on' : ''}" data-act="tmode" data-m="all">Alle 4</button><button type="button" class="${ui.tmode === 'one' ? 'on' : ''}" data-act="tmode" data-m="one">Einzeln</button></div></div>
    <div style="display:grid;grid-template-columns:auto 1px minmax(0,1fr);gap:10px;align-items:stretch">
      <div style="display:flex;flex-direction:column;align-items:center;gap:4px"><div style="display:grid;grid-template-columns:repeat(2,22px);gap:8px 10px">${CORNERS.map(([k, , nm]) => `<button type="button" class="corner" aria-label="${nm}: ${set[k] || 'kein Wechsel'}" data-act="tsel" data-k="${k}" style="${TC[set[k]] ? 'background:' + TC[set[k]] + ';color:#111317' : 'border:1.5px dashed rgba(233,231,225,.5);color:#8B9099'}${ui.tmode === 'all' || k === ui.tsel ? ';box-shadow:0 0 0 2px #1B1E24,0 0 0 3.5px #A78BFA' : ''}">${SHORT[set[k]] || '–'}</button>`).join('')}</div>
        <span style="font-size:10px;color:var(--muted);white-space:nowrap">${ui.tmode === 'all' ? 'Alle 4 Reifen' : CORNERS.find(c => c[0] === ui.tsel)[2]}</span></div>
      <span style="background:var(--line)"></span>
      <div style="display:flex;flex-direction:column;gap:4px;min-width:0"><div style="display:flex;gap:6px;flex-wrap:wrap">${['Soft', 'Medium', 'Hard', 'Wet', ''].map(nm => `<button type="button" class="comp" title="${nm || 'Kein Wechsel'}" aria-label="${nm || 'Kein Wechsel'}${nm === 'Wet' ? ', unbegrenzt' : ''}" data-act="tset" data-id="${s.id}" data-v="${nm}" ${dis}><span class="c" style="background:${TC[nm] || 'transparent'};color:${nm ? '#111317' : '#8B9099'};box-shadow:${TC[nm] ? 'none' : 'inset 0 0 0 1.5px #8B9099'}${cur === nm ? ',0 0 0 2px #1B1E24,0 0 0 4px #A78BFA' : ''}">${SHORT[nm] || '–'}</span><span class="mono" style="font-size:10px;color:${nm === 'Wet' ? '#3B82C4' : '#8B9099'}">${nm === 'Wet' ? '∞' : '·'}</span></button>`).join('')}</div>
        <label style="display:flex;align-items:center;gap:4px;font-size:10px;color:var(--muted);margin-top:auto"><input type="checkbox" data-act="quali" data-id="${s.id}" ${s.tires_from_quali ? 'checked' : ''} ${dis} style="width:12px;height:12px;accent-color:#FFB020;margin:0">aus dem Quali-Satz</label></div>
    </div>
    ${canDelete ? `<button type="button" class="btn danger" data-act="delstint" data-id="${s.id}">Stint löschen</button>` : ''}</div>`;
}

// ---------- Vorfälle ----------
function renderIncidents() {
  const cur = curStint();
  const list = S.incidents || [];
  const mine = list.filter(i => !cur || i.stint_id === cur.id).slice().reverse();
  // Ganze Historie: alle früheren Vorfälle, nach Stint gruppiert, neueste zuerst.
  const all = stintsP();
  const groups = all.map((s, k) => ({ s, k, items: list.filter(i => i.stint_id === s.id && (!cur || s.id !== cur.id)).slice().reverse() }))
    .filter(g => g.items.length).reverse();
  const loose = cur ? list.filter(i => !i.stint_id || !all.some(s => s.id === i.stint_id)).slice().reverse() : [];
  const comments = (S.comments || []).filter(c => cur && c.stint_id === cur.id && !c.incident_id).slice().reverse();
  const canEdit = S.isMember;
  const kinds = ['Kontakt', 'Dreher', 'Abflug', 'Strafe', 'Technik', 'Sonstiges'];
  const card = (v, isNew) => {
    const at = new Date(v.occurred_at).getTime();
    const cmts = (S.comments || []).filter(c => c.incident_id === v.id);
    const dmg = v.damage && typeof v.damage === 'object' ? v.damage : null;
    const DN = { front: 'Vorne', rear: 'Hinten', left: 'Links', right: 'Rechts', aero: 'Aero', suspension: 'Aufhängung', engine: 'Motor', gearbox: 'Getriebe', brakes: 'Bremsen' };
    const parts = dmg ? Object.entries(dmg).filter(([, x]) => x && x !== 'ok' && x !== 'kein') : [];
    return `<div class="card ${isNew ? 'new' : ''}">
      <div style="display:flex;align-items:center;gap:6px;font-size:11px;color:var(--muted)"><span class="dot" style="background:${v.source === 'app' ? 'var(--red)' : 'var(--amber)'}"></span><span class="mono" style="color:var(--text);font-weight:700">${hhmm(at)}</span><span>· L ${v.lap ?? '–'} · ${esc(v.driver_name || '')}</span><span style="margin-left:auto;color:${isNew ? 'var(--red)' : 'var(--muted)'}">${esc(v.kind || '')}</span></div>
      ${v.body ? `<div style="font-size:13px;font-weight:600">${esc(v.body)}</div>` : ''}
      ${dmg ? `<div style="display:flex;gap:5px;flex-wrap:wrap">${parts.length ? parts.map(([k, x]) => `<span class="pill" style="${x === 'leicht' ? 'background:rgba(255,176,32,.15);color:#FFB020' : 'background:rgba(232,92,74,.15);color:#fca5a5'}">${esc(DN[k] || k)} ${typeof x === 'number' ? x + ' %' : esc(x)}</span>`).join('') : '<span class="pill" style="background:rgba(34,197,94,.12);color:#86efac">kein Schaden</span>'}</div>` : ''}
      ${canEdit ? `<div style="display:flex;gap:4px;flex-wrap:wrap">${kinds.map(k => `<button type="button" class="chip ${v.kind === k ? 'on' : ''}" style="padding:4px 8px;font-size:11px" data-act="inckind" data-id="${v.id}" data-k="${k}">${k}</button>`).join('')}</div>` : ''}
      ${cmts.map(c => `<div style="font-size:12px;line-height:1.4"><span style="color:${colorFor(S, c.user_id)};font-weight:600">${esc(nameOf(S, c.user_id, ''))}:</span> ${esc(c.body)}</div>`).join('')}
      ${canEdit ? `<input type="text" data-key="inc-${v.id}" data-act="inccomment" data-id="${v.id}" data-stint="${v.stint_id || (cur && cur.id) || ''}" aria-label="Kommentar zum Vorfall" placeholder="Kommentar zum Vorfall…">` : ''}
    </div>`;
  };
  return `<div class="layer">
    <div style="display:flex;align-items:center;gap:8px"><div class="lbl" style="flex:1">${cur ? 'Stint ' + ((curIdx() ?? 0) + 1) + ' · ' : ''}${mine.length} Vorfälle</div>${canEdit ? `<button type="button" class="btn danger" data-act="newinc">+ Vorfall melden</button>` : ''}</div>
    ${mine.map((v, k) => card(v, k === 0 && Date.now() - new Date(v.occurred_at).getTime() < 10 * 60000)).join('')}
    <div class="lbl" style="margin-top:2px">Kommentare</div>
    ${comments.map(c => `<div class="card" style="gap:3px;padding:8px 10px"><div style="display:flex;align-items:center;gap:8px;font-size:11px"><span class="dot" style="background:${colorFor(S, c.user_id)}"></span><span style="font-weight:600">${esc(nameOf(S, c.user_id, ''))}</span><span class="mono" style="color:var(--muted);margin-left:auto">${hhmm(new Date(c.created_at).getTime())}</span></div><div style="font-size:12px;line-height:1.4">${esc(c.body)}</div></div>`).join('')}
    ${canEdit && cur ? `<input type="text" data-key="note" data-act="stintcomment" data-stint="${cur.id}" aria-label="Kommentar zum Stint" placeholder="Kommentar zu Stint ${(curIdx() ?? 0) + 1}…">` : ''}
    ${groups.map(g => `<div class="lbl" style="margin-top:4px">Stint ${g.k + 1} · ${esc(driverName(S, g.s))} · ${g.items.length}</div>${g.items.map(v => card(v, false)).join('')}`).join('')}
    ${loose.length ? `<div class="lbl" style="margin-top:4px">Ohne Stint · ${loose.length}</div>${loose.map(v => card(v, false)).join('')}` : ''}
  </div>`;
}

// ---------- Plan anpassen ----------
function renderFix() {
  const f = ui.fix;
  if (!f || !f.proposal) return `<div class="layer"><button class="btn" data-act="back" style="width:32px;padding:0" aria-label="Zurück">${ICON.back}</button><div style="color:var(--muted)">–</div></div>`;
  const p = f.proposal;
  const list = stintsP();
  const byId = Object.fromEntries((S.stints || []).map(s => [s.id, s]));
  let t = S.starts[(S.stints || []).findIndex(s => s.id === (list[p.fromIdx] || {}).id)] || Date.now();
  const rows = [];
  const changed = Object.fromEntries(p.patches.map(x => [x.id, x]));
  // Wird der laufende Stint verlängert, steht er mit in der Liste.
  const from = p.curExtended ? p.fromIdx - 1 : p.fromIdx;
  if (p.curExtended) t = S.starts[(S.stints || []).findIndex(s => s.id === (list[from] || {}).id)] || t;
  list.slice(from).forEach((s, k) => {
    const n = changed[s.id];
    const newLaps = n ? n.laps : s.laps, newMin = n ? n.duration_minutes : s.duration_minutes;
    const oldStart = S.starts[(S.stints || []).findIndex(x => x.id === s.id)];
    rows.push({ n: from + k + 1, s, who: driverName(S, s) + ' · ' + spotterName(S, s), oldT: oldStart, newT: t, oldL: s.laps, newL: newLaps, drop: newLaps === 0 });
    t += (newMin || 0) * 60000;
  });
  const added = p.added || p.newStints;
  added.forEach((s, k) => { rows.push({ n: list.length + k + 1, s, who: s.driver_name ? driverName(S, s) : 'offen', oldT: null, newT: t, oldL: null, newL: s.laps, isNew: true }); t += s.duration_minutes * 60000; });
  const incident = S.hint && S.hint.kind === 'incident';
  const reason = incident ? S.hint.text : `Ø der letzten ${S.settings.replanCleanLaps || 5} sauberen Laps ${lapT(p.avgLap).slice(0, -2)} statt ${lapT(p.planned).slice(0, -2)} (${p.avgLap < (p.planned || p.avgLap) ? '−' : '+'}${Math.abs(p.avgLap - (p.planned || p.avgLap)).toFixed(1).replace('.', ',')} s)`;
  const opts = [['replan', 'Neu rechnen', 'empfohlen', 'Startzeiten und Laps ab dem nächsten Stint mit der gemessenen Lapzeit'], ['wait', incident ? 'Weiterfahren' : 'Abwarten', '', incident ? 'Plan bleibt' : 'weiter messen']];
  const others = (S.presence || []).filter(x => x.openStint === 'plan' && x.user_id !== (S.user && S.user.id));
  return `<div class="layer">
    <div style="display:flex;align-items:center;gap:8px"><button type="button" class="btn" data-act="back" aria-label="Zurück zu Jetzt" style="width:32px;padding:0">${ICON.back}</button><div style="flex:1"><div class="lbl">${incident ? 'Vorfall' : 'Rundenzeit'}</div><div style="font-size:15px;font-weight:600">Plan anpassen</div></div></div>
    <div class="tile" style="font-size:12px;line-height:1.45">${esc(reason)}</div>
    <div class="lbl">Strategie</div>
    ${opts.map(([id, title, tag, sub]) => `<button type="button" class="opt ${ui.strat === id ? 'on' : ''}" data-act="strat" data-s="${id}" aria-pressed="${ui.strat === id}"><span style="display:flex;justify-content:space-between;gap:8px"><span style="font-size:13px;font-weight:600">${title}</span><span class="mono" style="font-size:10px;color:var(--amber)">${tag}</span></span><span style="display:block;font-size:11px;color:var(--muted);margin-top:2px;line-height:1.4">${sub}</span></button>`).join('')}
    ${ui.strat === 'replan' ? `<div class="lbl" style="display:flex;align-items:center;gap:6px">${ICON.padlock}Fahrer und Spotter bleiben</div>
    <div><div class="lbl fixrow" style="border:0;min-height:0;padding-bottom:4px"><span>#</span><span></span><span>Fahrer</span><span style="text-align:right">Start</span><span style="text-align:right">L</span></div>
      ${rows.map(r => `<div class="fixrow" style="${r.isNew ? 'background:rgba(255,176,32,.08)' : r.drop ? 'opacity:.5' : ''}"><span class="mono" style="color:var(--muted)">${r.n}</span><span style="height:20px;border-radius:2px;background:${r.isNew ? 'var(--amber)' : colorFor(S, r.s.user_id, r.s.driver_name)}"></span><span class="ell">${esc(r.who)}</span>
        <span class="mono" style="text-align:right">${r.oldT && Math.abs(r.oldT - r.newT) > 30000 ? `<span style="color:var(--muted);text-decoration:line-through">${hhmm(r.oldT)}</span> ` : ''}<span style="color:${r.oldT && Math.abs(r.oldT - r.newT) > 30000 || r.isNew ? 'var(--amber)' : 'var(--text)'}">${hhmm(r.newT)}</span></span>
        <span class="mono" style="text-align:right">${r.oldL != null && r.oldL !== r.newL ? `<span style="color:var(--muted);text-decoration:line-through">${r.oldL}</span> ` : ''}<span style="color:${r.oldL !== r.newL ? 'var(--amber)' : 'var(--text)'}">${r.newL}</span></span></div>`).join('')}</div>
    ${added.length ? `<div class="hint pace" style="display:flex;gap:8px;font-size:12px;line-height:1.45"><span style="color:var(--amber)">${ICON.plus}</span><span><b>Neuer Stint ${list.length + 1} nötig</b> · ${added[0].laps} L</span></div>` : ''}` : ''}
    ${others.length ? `<div style="display:flex;align-items:center;gap:6px;font-size:11px;color:var(--muted)"><span class="dot" style="width:6px;height:6px;background:var(--violet)"></span><span style="color:var(--text)">${esc(others[0].name)}</span> sieht sich das auch gerade an</div>` : ''}
    <div class="grid2"><button type="button" class="btn primary" data-act="applyfix" ${S.isMember ? '' : 'disabled'}>Übernehmen</button><button type="button" class="btn" data-act="back">Später</button></div>
  </div>`;
}

// ---------- Aktionen ----------
async function openFix() {
  ui.fix = { proposal: await cmd('proposal') };
  ui.strat = 'replan';
  cmd('openStint', { id: 'plan' });
  render();
}
function goDriverChange() {
  const i = curIdx();
  const next = i != null ? stintsP()[i + 1] : null;
  ui.tab = 'plan'; ui.fix = null; ui.open = next ? next.id : null;
  cmd('openStint', { id: ui.open });
  render();
}
async function newIncident() {
  const L = S.live || {};
  const cur = curStint();
  ui.tab = 'vorfaelle'; ui.incMenu = false; ui.fix = null;
  await cmd('addIncident', { stint_id: cur ? cur.id : null, lap: (L.laps ?? 0) + 1, driver_name: L.driver || (cur ? driverName(S, cur) : null), occurred_at: new Date().toISOString(), kind: null });
  render();
}

$root.addEventListener('click', async e => {
  const t = e.target.closest('[data-act],[data-tab]');
  if (!t || t.disabled) return;
  if (t.dataset.tab) { ui.tab = t.dataset.tab; ui.fix = null; ui.incMenu = false; cmd('openStint', { id: ui.tab === 'plan' ? ui.open : null }); return render(); }
  const a = t.dataset.act, id = t.dataset.id;
  const st = id ? (S.stints || []).find(s => s.id === id) : null;
  switch (a) {
    case 'collapse': ui.collapsed = !ui.collapsed; break;
    case 'settings': cmd('openSettings', { section: t.dataset.section }); break;
    case 'reconnect': cmd('reconnect'); break;
    case 'pickcar': ui.carPick = Number(t.dataset.slot); break;
    case 'confirmcar': if (ui.carPick != null) cmd('confirmCar', { slot: ui.carPick }); break;
    case 'incmenu': ui.incMenu = !ui.incMenu; break;
    case 'newinc': await newIncident(); return;
    case 'pickinc': ui.incMenu = false; ui.tab = 'vorfaelle'; render(); { const i = $root.querySelector(`input[data-key="inc-${id}"]`); if (i) i.focus(); } return;
    case 'driverchange': goDriverChange(); return;
    case 'fix': await openFix(); return;
    case 'ignore': cmd('ignoreHint'); break;
    case 'back': ui.fix = null; ui.tab = 'jetzt'; cmd('openStint', { id: null }); break;
    case 'strat': ui.strat = t.dataset.s; break;
    case 'applyfix':
      if (ui.strat === 'replan') await cmd('applyProposal'); else await cmd('ignoreHint');
      ui.fix = null; ui.tab = 'plan'; cmd('openStint', { id: null }); break;
    case 'openstint': ui.open = ui.open === id ? null : id; cmd('openStint', { id: ui.open }); break;
    case 'setdriver': { const m = S.members.find(x => x.user_id === t.dataset.user); cmd('updateStint', { id, patch: { user_id: m.user_id, driver_name: m.name } }); break; }
    case 'setspotter': { const m = S.members.find(x => x.user_id === t.dataset.user); cmd('updateStint', { id, patch: { spotter_id: m ? m.user_id : null, spotter_name: m ? m.name : null } }); break; }
    case 'laps': cmd('updateStint', { id, patch: { laps: Math.max(0, (st.laps || 0) + Number(t.dataset.d)), edited: true } }); break;
    case 'tmode': ui.tmode = t.dataset.m; break;
    case 'tsel': ui.tsel = t.dataset.k; ui.tmode = 'one'; break;
    case 'tset': {
      const v = t.dataset.v || null;
      const patch = ui.tmode === 'all' ? { tire_fl: v, tire_fr: v, tire_rl: v, tire_rr: v } : { ['tire_' + ui.tsel]: v };
      cmd('updateStint', { id, patch }); break;
    }
    case 'inckind': cmd('updateIncident', { id, patch: { kind: t.dataset.k } }); break;
    case 'delstint': {
      const k = S.stints.findIndex(x => x.id === id);
      const r = await cmd('deleteStint', { id });
      if (r && r.changeId) { ui.open = null; cmd('openStint', { id: null }); ui.moved = { changeId: r.changeId, text: `Stint ${k + 1} gelöscht · ${driverName(S, st)}` }; }
      break;
    }
    case 'undomove': if (ui.moved && ui.moved.changeId) await cmd('undo', { changeId: ui.moved.changeId }); ui.moved = null; break;
  }
  render();
});
$root.addEventListener('change', e => {
  const t = e.target;
  if (t.dataset.act === 'quali') cmd('updateStint', { id: t.dataset.id, patch: { tires_from_quali: t.checked } });
});
$root.addEventListener('keydown', async e => {
  const t = e.target;
  if (e.key === 'Enter' && t.tagName === 'INPUT' && t.value.trim()) {
    const body = t.value.trim();
    if (t.dataset.act === 'inccomment' && t.dataset.stint) { t.value = ''; await cmd('addComment', { stintId: t.dataset.stint, body, incidentId: t.dataset.id }); }
    if (t.dataset.act === 'stintcomment') { t.value = ''; await cmd('addComment', { stintId: t.dataset.stint, body }); }
  }
  if ((e.key === 'Enter' || e.key === ' ') && t.classList.contains('cand')) { e.preventDefault(); ui.carPick = Number(t.dataset.slot); render(); }
});

// Drag and Drop im Stintplan
$root.addEventListener('dragstart', e => {
  const el = e.target.closest('[data-stint]');
  if (!el || el.getAttribute('draggable') !== 'true') { e.preventDefault(); return; }
  ui.drag = el.dataset.stint; e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', ui.drag);
});
$root.addEventListener('dragover', e => {
  const el = e.target.closest('[data-stint]');
  if (!el || !ui.drag || !movableIds().has(el.dataset.stint)) return;
  e.preventDefault();
  if (ui.over !== el.dataset.stint) { ui.over = el.dataset.stint; const d = ui.drag; ui.drag = null; render(); ui.drag = d; }
});
$root.addEventListener('drop', async e => {
  e.preventDefault();
  const el = e.target.closest('[data-stint]');
  const from = ui.drag, to = el && el.dataset.stint;
  ui.drag = null; ui.over = null;
  if (from && to && from !== to) {
    const list = S.stints;
    const fi = list.findIndex(s => s.id === from), ti = list.findIndex(s => s.id === to);
    const r = await cmd('reorder', { fromId: from, toId: to });
    if (r && r.changeId) ui.moved = { changeId: r.changeId, text: `Stint ${fi + 1} → ${ti + 1} · ${driverName(S, list[fi])}` };
  }
  render();
});
$root.addEventListener('dragend', () => { ui.drag = null; ui.over = null; render(); });

// Klicks gehen ins Spiel, solange die Maus nicht über dem Panel ist (mit „Klicks gehen ins Spiel“).
document.addEventListener('mouseenter', () => S && S.settings.clickThrough && cmd('setInteractive', { on: true }));
document.addEventListener('mouseleave', () => S && S.settings.clickThrough && cmd('setInteractive', { on: false }));
