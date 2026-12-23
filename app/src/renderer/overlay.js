// Overlay im Spiel. Zeichnet einmal pro Sekunde neu (Ereignisse sofort),
// behält dabei Eingaben, Fokus und laufendes Ziehen.
const ui = {
  tab: null, open: null, collapsed: false, incMenu: false, fix: null, strat: 'replan',
  tmode: 'one', tsel: 'fl', drag: null, over: null, moved: null, incKind: {}, carPick: null, plannedHeight: 0,
  tool: null, tbWin: '5',
};
let S = null;
const $root = document.getElementById('root');
const cmd = (name, args) => window.spotter.cmd(name, args);

// Beim Scrollen nicht neu zeichnen: Das Overlay ersetzt sonst jede Sekunde die Liste, während das Mausrad
// sie noch bewegt – die Bewegung geht verloren und die Liste springt. Danach einmal nachholen.
let scrollHold = 0, heldRender = null;
const holdForScroll = () => { scrollHold = Date.now() + 700; };
document.addEventListener('wheel', holdForScroll, { passive: true, capture: true });
document.addEventListener('touchmove', holdForScroll, { passive: true, capture: true });
function renderWhenIdle() {
  const wait = scrollHold - Date.now();
  if (wait <= 0) { heldRender = null; return render(); }
  if (!heldRender) heldRender = setTimeout(() => { heldRender = null; renderWhenIdle(); }, wait);
}

window.spotter.onState(s => {
  S = s;
  if (ui.tab == null) ui.tab = s.settings.startTab || 'jetzt';
  if (ui.drag == null) renderWhenIdle();
});
window.spotter.onAction(a => {
  if (a.type === 'tab') { ui.tab = a.tab; ui.fix = null; render(); }
  if (a.type === 'incident') { ui.tab = 'vorfaelle'; newIncident(); }
  if (a.type === 'driverChange') goDriverChange();
});

// ---------- Hilfen ----------
const f1 = x => (Math.round(x * 10) / 10).toFixed(1).replace('.', ',');
// Laps im Stint: geschätzt (App kam spät dazu) mit „~“ und ohne Nachkommastelle.
function lapsTxt(x) { return S.lapsGuess ? '~' + Math.round(x) : f1(x); }
function stintsP() { return S ? playable(S) : []; }
function curIdx() { return S.stintIdx ?? null; }
function curStint() { const i = curIdx(); return i == null ? null : stintsP()[i]; }
// Rennende: aus der LMU-Restzeit, sonst Ende des letzten geplanten Stints.
function finishAt() {
  const tr = S.live && S.live.timeRemaining;
  if (tr != null && tr >= 0) return Date.now() - (S.clockSkew || 0) + tr * 1000;   // Serverzeit wie die Stintzeiten
  const list = S.stints || [], last = list[list.length - 1];
  return last && S.starts[list.length - 1] != null ? S.starts[list.length - 1] + (last.duration_minutes || 0) * 60000 : null;
}
// Kachel ohne weiteren Stint: Ziel in Sicht.
function finishRow(label) {
  const at = finishAt();
  return `<div data-el="next" style="border-top:1px solid var(--line);padding-top:9px;display:flex;align-items:center;gap:10px">
      <div style="width:4px;height:28px;border-radius:2px;background:var(--green)"></div>
      <div style="flex:1"><div class="lbl">${label}</div><div style="font-size:14px;font-weight:600">Ziel in Sicht</div></div>
      ${at ? `<div style="text-align:right"><div class="lbl">Ziel</div><div class="mono" style="font-size:14px;font-weight:700">~${hhmm(at)}</div></div>` : ''}
    </div>`;
}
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
  const app = p => (p ? { old: verOld(p.version, S.version), ver: p.version || '' } : {});
  if (dn) out.push({ name: dn.split(' ')[0], on: driverLive, role: 'Fahrer', ...app(drv || (known && ppl.includes(known) ? known : null)) });
  ppl.filter(p => p.role === 'spotter' && !(known && p === known && !drv)).forEach(p => out.push({ name: (p.name || '').split(' ')[0], on: true, role: 'Spotter', ...app(p) }));
  if (!ppl.some(p => p.role === 'spotter') && cur && cur.spotter_id) out.push({ name: spotterName(S, cur).split(' ')[0], on: false, role: 'Spotter' });
  return out;
}

// ---------- Rahmen ----------
function render() {
  if (!S) return;
  const keep = saveInputs();
  const st = S.settings;
  // Zieleinlauf: Zusammenfassung einmal von selbst zeigen (auch aufgeklappt), danach über die Flagge.
  if (!S.finish) ui.showFinish = false;
  else if (ui.finishKey !== S.finish.teamId + ':' + S.finish.at) { ui.finishKey = S.finish.teamId + ':' + S.finish.at; ui.showFinish = true; ui.collapsed = false; }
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
      ${S.update && (S.sessionKind !== 'race' || S.finish) ? `<button type="button" class="btn upd" data-act="update" aria-label="Update ${esc(S.update)} installieren und neu starten" title="Update ${esc(S.update)} · Neu starten">${ICON.update}<span>${esc(S.update)}</span></button>` : ''}
      ${S.finish ? `<button type="button" class="btn" data-act="finish" aria-label="${ui.showFinish ? 'Zusammenfassung schließen' : 'Zusammenfassung zeigen'}" aria-pressed="${!!ui.showFinish}" style="width:32px;padding:0;${ui.showFinish ? 'border-color:var(--green)' : ''}">${ICON.flag}</button>` : ''}
      <button type="button" class="btn" data-act="collapse" aria-label="${ui.collapsed ? 'Overlay aufklappen' : 'Overlay einklappen'}" style="width:32px;padding:0">${ui.collapsed ? ICON.expand : ICON.collapse}</button>
    </div>`;
  let inner;
  const special = specialState();
  if (S.finish && ui.showFinish) inner = renderFinish();
  else if (special) inner = special;
  else {
    const offline = !S.online ? `<div class="offline">${ICON.warn}<span style="flex:1">Pitwall nicht erreichbar${S.pending ? ' · ' + S.pending + ' Änderungen warten' : ''}</span><button class="btn" data-act="reconnect" style="min-height:26px">Neu verbinden</button></div>` : '';
    const livebar = `<div class="livebar" data-el="live" style="padding-top:2px">${presenceList().map(p => `<span class="p"><span class="dot" style="background:${p.on ? 'var(--green)' : 'var(--red)'}"></span><span>${esc(p.name)}</span>${p.old ? `<span class="mono" style="color:var(--amber);font-size:10px">${esc(p.ver || 'alt')}</span>` : ''}<span class="sr">${p.role} ${p.on ? 'live' : 'aus'}${p.old ? ', alte App-Version' : ''}</span></span>`).join('') || '<span class="p" style="color:var(--muted)">–</span>'}</div>`;
    const incCount = (S.incidents || []).filter(i => curStint() && i.stint_id === curStint().id).length;
    const tabs = [['jetzt', 'Jetzt'], ['box', 'Box'], ['plan', 'Stintplan'], ['vorfaelle', 'Vorfälle' + (incCount ? ' ' + incCount : '')], ['toolbox', 'Toolbox']];
    const tabbar = `<div class="tabs" role="tablist">${tabs.map(([id, l]) => `<button type="button" role="tab" aria-selected="${ui.tab === id && !ui.fix}" class="tab ${ui.tab === id && !ui.fix ? 'on' : ''}" data-tab="${id}">${l}</button>`).join('')}</div>`;
    const showJetzt = ui.tab === 'jetzt' && !ui.fix;
    const other = ui.fix ? renderFix() : ui.tab === 'box' ? renderBox() : ui.tab === 'plan' ? renderPlan() : ui.tab === 'vorfaelle' ? renderIncidents() : ui.tab === 'toolbox' ? renderToolbox() : '';
    const body = fixedH
      ? `<div class="body"><div class="scroll">${showJetzt ? `<div class="layer">${renderJetzt()}</div>` : other}</div></div>`
      : `<div class="body"><div class="layer ${showJetzt ? '' : 'hidden'}" ${showJetzt ? '' : 'aria-hidden="true"'}>${renderJetzt()}</div>${showJetzt ? '' : `<div class="scroll">${other}</div>`}</div>`;
    inner = offline + livebar + tabbar + body;
  }
  $root.innerHTML = `<section aria-label="Pitwall Spotter Overlay" class="panel ${S.previewActive ? 'preview' : ''} ${ui.collapsed ? 'collapsed' : ''} ${fixedH ? 'fixed' : ''}" style="--alpha:${(st.opacity || 94) / 100};${fixedH ? 'height:' + h + 'px' : ''}">${head}${inner}</section>`;
  // Ausgeblendete Teile (Einstellungen, Overlay) weglassen.
  $root.querySelectorAll('[data-el]').forEach(e => { if (!ovShown(st.blocks, e.dataset.el)) e.remove(); });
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
// Nach dem Zieleinlauf: Platz und kurze Zusammenfassung. Ein Klick irgendwo darauf zeigt wieder das normale Overlay.
function renderFinish() {
  const f = S.finish;
  const ok = f.status === 1;
  const title = ok ? 'Glückwunsch' : 'Rennen beendet';
  const big = ok ? 'P' + (f.classPosition ?? '–') : f.status === 3 ? 'DQ' : 'DNF';
  const d = ok && f.startClassPosition != null && f.classPosition != null ? f.startClassPosition - f.classPosition : null;
  const sub = [f.carClass ? 'Klasse ' + esc(f.carClass) : '', f.place ? 'gesamt P' + f.place : '', f.startClassPosition != null ? 'Start P' + f.startClassPosition : ''].filter(Boolean).join(' · ');
  // Konstanz in %: 100 − Streuung der sauberen Laps im Verhältnis zur Ø-Lap (bei ~1:47 ≈ 99,5 % für ±0,5 s).
  const kons = f.sd != null && f.avg ? Math.max(0, 100 - f.sd / f.avg * 100) : null;
  const sdC = kons == null ? 'var(--text)' : kons >= 99.5 ? 'var(--green)' : kons >= 99 ? 'var(--amber)' : 'var(--red)';
  const tile = (lbl, val, small, color) => `<div class="tile"><div class="lbl">${lbl}</div><div class="big" style="${color ? 'color:' + color : ''}">${val}</div>${small ? `<div class="sub">${small}</div>` : ''}</div>`;
  const fix2 = x => x.toFixed(2).replace('.', ',');
  return `<div class="state finish" data-act="closefinish" role="button" tabindex="0" aria-label="Zusammenfassung schließen" style="cursor:pointer">
    <div style="display:flex;align-items:center;gap:12px">
      <div style="flex:1;min-width:0"><div style="font-size:16px;font-weight:700;color:${ok ? 'var(--green)' : 'var(--muted)'}">${title}</div>
        <div class="mono" style="font-size:40px;font-weight:700;line-height:1.05">${big}</div>
        <div style="font-size:12px;color:var(--muted)">${sub}</div></div>
      ${d ? `<div class="mono" style="font-size:16px;font-weight:700;color:${d > 0 ? 'var(--green)' : 'var(--red)'}">${d > 0 ? '▲' : '▼'} ${Math.abs(d)}</div>` : ''}
    </div>
    <div class="grid3" style="grid-template-columns:repeat(3,minmax(0,1fr))">
      ${tile('Laps', f.laps ?? '–')}
      ${tile('Konstanz', kons != null ? kons.toFixed(1).replace('.', ',') + ' %' : '–', f.sd != null ? '±' + fix2(f.sd) + ' s · ' + f.cleanLaps + ' L' : '', sdC)}
      ${tile('Ø', f.avg ? lapT(f.avg).slice(0, -2) : '–')}
      ${tile('Beste', f.best ? lapT(f.best) : '–', '', 'var(--violet)')}
      ${tile('Stopps', f.stops ?? '–', f.pitTotal ? 'Box ' + mmss(f.pitTotal) : '')}
      ${tile('Vorfälle', f.incidents ?? 0)}
    </div>
    ${(f.drivers || []).length ? `<div style="display:flex;flex-direction:column;gap:5px">${f.drivers.map(x => `<div style="display:flex;align-items:center;gap:8px;font-size:12px"><span class="dot" style="background:${colorFor(S, null, x.name)}"></span><span class="ell" style="flex:1;min-width:0">${esc(x.name)}</span><span class="mono" style="color:var(--muted)">${x.laps} L</span><span class="mono" style="width:56px;text-align:right">${x.avg ? lapT(x.avg).slice(0, -2) : '–'}</span></div>`).join('')}</div>` : ''}
  </div>`;
}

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
  if (ui.cuts) return renderCuts();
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
  const planIn = plannedLaps && next ? Math.max(0, plannedLaps - lapsIn) : null;
  const forced = L.forcedLeft ?? null;
  // Kein weiterer Stint: kein Stopp mehr, „Box in“ zeigt „–“.
  const boxIn = !next ? null : forced != null && (planIn == null || forced < planIn) ? forced : planIn;
  // Laps im Rennen und geschätzt bis zum Ende (Restzeit ÷ Ø-Lap, die angefangene Lap wird zu Ende gefahren).
  const lapLen = L.avgLap || L.lastLap || (S.team && S.team.est_lap_time_seconds) || null;
  const raceLaps = L.laps != null ? L.laps + (L.lapFrac || 0) : null;
  const raceEst = raceLaps != null && lapLen && L.timeRemaining != null ? Math.ceil(raceLaps + Math.max(0, L.timeRemaining) / lapLen) : null;
  const boxForced = forced != null && boxIn === forced && forced !== planIn;
  // Wie im Spiel: die laufende Lap zählt mit (123 abgeschlossen = „Lap 124“). Nach der Zielflagge die letzte Lap. Nur Anzeige.
  const lapNow = L.laps != null ? (S.finish ? L.laps : L.laps + 1) : null;
  // Cuts im Rennen; mit bekannter Grenze gelb ab 2 vor dem Limit, rot am Limit.
  const cuts = S.cuts || null;
  const cutVal = cutValue(cuts);
  let html = '';
  html += `
    <div data-el="driver" style="display:flex;gap:10px;align-items:stretch">
      <div style="width:4px;border-radius:2px;background:${cur ? colorFor(S, cur.user_id, cur.driver_name) : 'var(--muted)'}"></div>
      <div style="flex:1;min-width:0">
        <div class="lbl">${i != null ? `Stint ${i + 1} von ${list.length} · läuft` : 'Stint'}</div>
        <div style="font-size:16px;font-weight:600;margin-top:1px" class="ell">${esc(L.driver || (cur ? driverName(S, cur) : '–'))}</div>
        <div data-el="spotter" style="font-size:12px;color:var(--muted)" class="ell">Spotter ${esc(cur ? spotterName(S, cur) : '–')} · Stopps ${L.stops ?? 0}</div>
      </div>
      <div data-el="position" style="text-align:right"><div class="lbl">Klasse</div><div class="mono" style="font-size:16px;font-weight:700">P${L.classPosition ?? '–'}</div>${posDelta(L)}</div>
    </div>`;
  html += `
    <div class="elbox">
      <div data-el="progress"><div style="display:flex;justify-content:space-between;font-size:12px;color:var(--muted)"><span>L ${lapsTxt(lapsIn)} von ~${plannedLaps || '–'}</span><span class="mono">letzte ${lapT(L.lastLap)}</span></div>
      <div class="bar"><i style="width:${pct}%"></i></div></div>
      <div data-el="avgbest" style="display:flex;justify-content:space-between;font-size:12px;color:var(--muted);margin-top:6px"><span class="mono">Ø ${L.avgLap ? lapT(L.avgLap).slice(0, -2) : '–'}</span><span class="mono">beste ${lapT(L.bestLap)}</span></div>
    </div>`;
  html += `
    <div class="grid2 elbox" style="gap:6px">
      <div class="tile lcrow" data-el="laptile"><span class="lbl">Laps</span><span class="mono lcval">${lapNow ?? '–'}<small> / ${raceEst != null ? '~' + raceEst : '–'}</small></span></div>
      <button type="button" class="tile tilebtn lcrow" data-el="cuts" data-act="cuts" aria-label="Cuts anzeigen"><span class="lbl">Cuts</span><span class="mono lcval" style="color:${cutVal.ink}">${cutVal.text}${cutVal.of != null ? `<small> / ${cutVal.of}</small>` : ''}</span><span class="tilego" aria-hidden="true"><svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4.5 2.5L8 6l-3.5 3.5"/></svg></span></button>
    </div>`;
  {
    // Eine Tabelle: Stand, reicht, Verbrauch Ø 5 L und letzte Lap – für VE und Sprit.
    const C = S.consumption || {};
    const unit = C.fuelUnit || '%';
    const n2 = (x, u) => (x != null ? x.toFixed(2).replace('.', ',') + ' ' + u : '–');
    const lastInk = c => (!c || c.last == null || c.avg == null ? 'var(--text)' : c.last > c.avg * 1.01 ? 'var(--amber)' : c.last < c.avg * 0.99 ? 'var(--green)' : 'var(--text)');
    const reach = x => (x != null ? '~' + Math.floor(x) + ' L' : '–');
    const row = (id, name, val, ink, left, c, u) => `<div data-el="${id}" class="erow"><span style="font-size:12.5px;font-weight:600">${name}</span><span class="mono num" style="color:${ink}">${val}</span><span class="mono num" style="color:var(--muted);font-weight:500">${left}</span><span class="mono num">${n2(c && c.avg, u)}</span><span class="mono num" style="color:${lastInk(c)}">${n2(c && c.last, u)}</span></div>`;
    html += `<div class="tile energy elbox"><div class="etab"><span></span><span class="lbl r">Stand</span><span class="lbl r">reicht</span><span class="lbl r">Ø 5 L</span><span class="lbl r">Letzte</span>
      ${row('ve', 'VE', ve != null ? Math.round(ve) + ' %' : '–', 'var(--blue)', reach(L.veLapsLeft), C.ve, '%')}
      ${row('fuel', 'Sprit', fuel != null ? Math.round(fuel) + ' %' : '–', fuel != null && fuel < 15 ? 'var(--red)' : 'var(--text)', reach(L.fuelLapsLeft), C.fuel, unit)}</div></div>`;
  }
  {
    const C19 = 2 * Math.PI * 19;
    const tyres = `<div class="tyrecol" data-el="tyres"><div class="lbl">Reifen${d.tyres && d.tyres[0].compound ? ' · ' + esc(d.tyres[0].compound) : ''}</div>${d.tyres ? `<div class="rings">${d.tyres.map((w, k) => {
        const wc = w.wear < 50 ? '#E85C4A' : w.wear < 70 ? '#FFB020' : '#22c55e';
        return `<div style="position:relative;width:50px;height:50px" role="img" aria-label="${CORNERS[k][2]}: ${w.wear} %"><svg aria-hidden="true" width="50" height="50" viewBox="4 4 50 50" style="position:absolute;inset:0"><circle cx="29" cy="29" r="19" fill="#111317" stroke="#2E333C" stroke-width="5"/><circle cx="29" cy="29" r="19" fill="none" stroke="${wc}" stroke-width="5" stroke-linecap="round" stroke-dasharray="${(C19 * w.wear / 100).toFixed(1)} ${C19.toFixed(1)}" transform="rotate(-90 29 29)"/></svg>
          <div class="mono" style="position:absolute;inset:0;display:flex;align-items:center;justify-content:center;font-size:13px;font-weight:700;color:${wc};flex-direction:column;line-height:1">${w.wear}%<span style="font-size:8px;font-weight:600;color:var(--muted);margin-top:2px">${CORNERS[k][1]}</span></div></div>`;
      }).join('')}</div>` : '<div class="mono" style="font-size:14px;font-weight:700;margin-top:4px">–</div>'}</div>`;
    const side = `<div class="sidecol elbox">
      <div data-el="damage"><div class="lbl">Schaden</div><div class="mono" style="font-size:14px;font-weight:700;color:${dmg == null ? 'var(--text)' : dmg >= 40 ? 'var(--red)' : dmg > 0 ? 'var(--amber)' : 'var(--green)'}">${dmg != null ? dmg + ' %' : '–'}</div></div>
      <div data-el="boxin"><div class="lbl">Box in</div><div class="mono" style="font-size:14px;font-weight:700;color:${boxForced ? 'var(--red)' : 'var(--amber)'}">${boxIn != null ? (boxForced ? f1(boxIn) : '~' + (S.lapsGuess ? Math.round(boxIn) : f1(boxIn))) + ' L' : '–'}</div></div></div>`;
    html += `<div class="tile tyrebox elbox">${tyres}${side}</div>`;
  }
  if (S.hint) {
    const h = S.hint;
    const pace = h.kind === 'pace';
    if (h.kind === 'box') html += `<div class="hint incident" data-el="hint"><div style="display:flex;gap:8px;align-items:flex-start"><span style="color:var(--red);margin-top:2px">${ICON.warn}</span>
      <div style="flex:1;font-size:12px;line-height:1.45"><b>Box spätestens Lap ${h.lap}</b><br><span style="color:var(--muted)">${h.left < 1 ? 'Energie reicht nicht für eine weitere Lap' : `Energie reicht noch ${f1(h.left)} Laps`}</span></div></div>
      <div style="margin-top:8px"><button class="btn" style="width:100%" data-act="ignore">OK</button></div></div>`;
    else if (h.kind === 'stint') html += `<div class="hint pace" data-el="hint"><div style="display:flex;gap:8px;align-items:flex-start"><span style="color:var(--amber);margin-top:2px">${ICON.warn}</span>
      <div style="flex:1;font-size:12px;line-height:1.45"><b>Box ${h.actual < h.planned ? 'früher' : 'später'} als geplant</b><br><span style="color:var(--muted)">Stint ${h.idx + 1}: ${h.actual} statt ${h.planned} L. Folgende Stints neu rechnen?</span></div></div>
      <div class="grid2" style="margin-top:8px;gap:6px"><button class="btn primary" data-act="fix">Ansehen</button><button class="btn" data-act="ignore">Ignorieren</button></div></div>`;
    else html += `<div class="hint ${h.kind}" data-el="hint"><div style="display:flex;gap:8px;align-items:flex-start"><span style="color:${pace ? 'var(--amber)' : 'var(--red)'};margin-top:2px">${ICON.warn}</span>
      <div style="flex:1;font-size:12px;line-height:1.45"><b>${pace ? (h.delta < 0 ? 'Schneller als geplant' : 'Langsamer als geplant') : 'Vorfall?'}</b><br><span style="color:var(--muted)">${pace ? `Ø ${lapT(h.avgLap).slice(0, -2)} statt ${lapT(h.planned).slice(0, -2)} (${h.delta < 0 ? '−' : '+'}${String(Math.abs(h.delta)).replace('.', ',')} s). Plan anpassen?` : esc(h.text)}</span></div></div>
      <div class="grid2" style="margin-top:8px;gap:6px"><button class="btn primary" data-act="fix">Ansehen</button><button class="btn" data-act="ignore">Ignorieren</button></div></div>`;
  }
  {
    const dot = { pit_stop: '#FFB020', driver_change: '#A78BFA', pit_out: '#22c55e', pit_in: '#FFB020', pit_request: '#FFB020', slow_lap: '#E85C4A', impact: '#E85C4A' };
    html += `<div class="feed" data-el="feed"><div class="lbl" style="margin-bottom:6px;padding:0">Erkannt</div>${(S.feed || []).length ? '' : '<div style="color:var(--muted)">–</div>'}${(S.feed || []).slice(0, 2).map(f => `<div><span class="mono" style="color:var(--muted);width:40px">${hhmm(f.at)}</span><span class="dot" style="width:8px;height:8px;background:${dot[f.type] || '#8B9099'};margin-top:4px"></span><span>${esc(f.text)}</span></div>`).join('')}</div>`;
  }
  if (!next) html += finishRow(i != null ? 'Kein Stint mehr geplant' : 'Als Nächstes');
  if (next) html += `
    <div data-el="next" style="border-top:1px solid var(--line);padding-top:9px;display:flex;align-items:center;gap:10px">
      <div style="width:4px;height:28px;border-radius:2px;background:${colorFor(S, next.user_id, next.driver_name)}"></div>
      <div style="flex:1"><div class="lbl">Als Nächstes · ~${hhmm(startOf(next))}</div><div style="font-size:14px;font-weight:600">Stint ${i + 2} · ${esc(driverName(S, next))}</div></div>
    </div>`;
  const incs = (S.incidents || []).slice(-3).reverse();
  html += `<div class="elbox" style="position:relative">${ui.incMenu ? `<div class="menu" role="menu" aria-label="Vorfall">
      <button type="button" role="menuitem" class="mi" style="color:var(--red)" data-act="newinc">${ICON.warn}<span style="flex:1">Neuen Vorfall anlegen</span><span class="mono" style="color:var(--muted);font-size:10px">jetzt · L ${(L.laps ?? 0) + 1}</span></button>
      ${incs.length ? '<div class="lbl" style="padding:6px 8px 2px">Kommentar zu …</div>' : ''}
      ${incs.map(v => `<button type="button" role="menuitem" class="mi" data-act="pickinc" data-id="${v.id}"><span class="dot" style="background:${v.source === 'app' ? 'var(--red)' : 'var(--amber)'}"></span><span class="mono" style="font-weight:700">${hhmm(new Date(v.occurred_at).getTime())}</span><span class="ell" style="flex:1;min-width:0;color:#C9CDD4">L ${v.lap ?? '–'} · ${esc(v.kind || v.body || '')}</span></button>`).join('')}
    </div>` : ''}
    <div class="grid2"><button type="button" class="btn" data-el="btnswap" data-act="driverchange">${ICON.swap}Fahrerwechsel</button>
    <button type="button" class="btn danger" data-el="btninc" aria-haspopup="menu" aria-expanded="${ui.incMenu}" data-act="incmenu" style="${ui.incMenu ? 'background:rgba(232,92,74,.12)' : ''}">${ICON.warn}Vorfall${ICON.up}</button></div></div>`;
  return html;
}

// ---------- Box ----------
// Reserve beim letzten Stopp, derselbe Wert wie im Pitwall-Stintplan. Alle Stopps davor rechnen genau.
function reserveOf() { const v = S.team?.refuel_reserve_laps; return v != null && [0, 1, 2].includes(Number(v)) ? Number(v) : 1; }
function reserveSeg() {
  const cur = reserveOf();
  return `<div class="seg2 res" role="group" aria-label="Reserve beim letzten Stopp" ${S.canReserve ? '' : 'title="Ändern darf das, wer in Pitwall die Teamdaten ändern darf."'}>${[[0, 'keine'], [1, '1 L'], [2, '2 L']].map(([v, l]) => `<button type="button" class="${v === cur ? 'on' : ''}" aria-pressed="${v === cur}" data-act="reserve" data-v="${v}" ${S.canReserve ? '' : 'disabled'}>${l}</button>`).join('')}</div>`;
}
// Boxenfenster: früheste Lap ohne zusätzlichen Stopp, geplante und späteste (VE oder Sprit leer).
function boxWindow(w, lapsIn, planIn) {
  const L = S.live, now = L.laps + (L.lapFrac || 0), span = lapsIn + w.left;
  const pct = x => Math.max(0, Math.min(100, span > 0 ? x / span * 100 : 0));
  const open = L.laps + 1 >= w.earliest, never = w.earliest > w.latest;
  const early = lapsIn + w.earliest - now;
  const col = (l, lap, sub, al) => `<div style="text-align:${al};min-width:0"><div class="lbl">${l}</div><div class="mono" style="font-size:13px;font-weight:700">Lap ${lap}</div><div class="mono" style="font-size:10px;color:var(--muted)">${sub}</div></div>`;
  const inL = x => 'in ' + f1(Math.max(0, x)) + ' L';
  return `<div data-el="boxwindow" style="display:flex;flex-direction:column;gap:4px"><div style="display:flex;justify-content:space-between;align-items:baseline"><span class="lbl">Boxenfenster</span><span style="font-size:12px;font-weight:600;color:${never ? 'var(--red)' : open ? 'var(--green)' : 'var(--muted)'}">${never ? 'ein Stopp mehr nötig' : open ? 'offen' : 'noch zu früh'}</span></div>
    <div role="img" aria-label="Boxenfenster im Stint" style="position:relative;height:16px"><div style="position:absolute;inset:5px 0;border-radius:3px;background:var(--line)"></div>${never ? '' : `<div style="position:absolute;top:5px;bottom:5px;right:0;left:${pct(early)}%;border-radius:3px;background:var(--green)"></div>`}<div style="position:absolute;top:5px;bottom:5px;left:0;width:${pct(lapsIn)}%;border-radius:3px;background:var(--amber)"></div><div style="position:absolute;top:0;bottom:0;left:calc(${pct(lapsIn + planIn)}% - 1px);width:2px;background:var(--text)"></div></div>
    <div style="display:grid;grid-template-columns:1fr 1fr 1fr">${never ? col('Frühestens', '–', '', 'left') : col('Frühestens', w.earliest, open ? 'erreicht' : inL(w.earliest - now), 'left')}${col('Geplant', Math.round(now + planIn), inL(planIn), 'center')}${col('Spätestens', w.latest, inL(w.left), 'right')}</div></div>`;
}
// Stopp in dieser Lap: Platz danach, die Autos direkt davor (−) und dahinter (+), Zeitverlust.
function boxRejoin(p) {
  if (!p?.loss) return '';
  const r = p.rejoin, l = p.loss;
  const gap = g => { const n = Math.floor(Math.abs(g) / r.lap); return (g < 0 ? '−' : '+') + (n ? n + ' L' : f1(Math.abs(g)) + ' s'); };
  const row = (pos, c) => (c ? `<div class="rjrow"><span class="mono" style="color:var(--muted)">P${pos}</span><span style="min-width:0"><span class="ell" style="display:block;font-weight:600">${c.carNumber ? '#' + esc(c.carNumber) + ' ' : ''}${esc(c.name)}</span>${c.stops === 0 ? '<small class="mono">kein Stopp mehr</small>' : c.reach != null ? `<small class="mono">Box in ~${Math.max(0, Math.floor(c.reach))} L</small>` : ''}</span><span class="mono" style="font-weight:700">${gap(c.gap)}</span></div>` : '');
  const part = (n, v) => `<div style="display:flex;justify-content:space-between;font-size:12px;color:var(--muted)"><span>${n}</span><span class="mono">${v} s</span></div>`;
  return `<div class="tile" data-el="boxrejoin" style="padding:12px;display:flex;flex-direction:column;gap:8px">
    <div style="display:flex;justify-content:space-between;align-items:baseline"><span class="lbl">Stopp in dieser Lap</span>${r ? `<span class="mono" style="font-size:14px"><span style="color:var(--muted)">P${r.from} →</span> <b>P${r.to}</b></span>` : ''}</div>
    ${r ? `<div style="display:flex;flex-direction:column;gap:2px;margin:0 -8px">${row(r.to - 1, r.ahead)}<div class="rjrow us"><span class="mono" style="color:var(--muted)">P${r.to}</span><b>${S.live.carNumber ? '#' + esc(S.live.carNumber) + ' ' : ''}Ihr</b></div>${row(r.to + 1, r.behind)}</div>` : ''}
    <div data-el="boxloss" style="border-top:1px solid var(--line);padding-top:8px;display:flex;flex-direction:column;gap:2px"><div style="display:flex;justify-content:space-between;align-items:baseline;font-size:12px"><span style="color:var(--muted)">Zeitverlust</span><b class="mono" style="font-size:13px">${l.total} s</b></div>${part('Boxengasse', l.lane)}${part('Tanken, Reifen, Fahrer', l.work)}${l.repair ? part('Reparatur', l.repair) : ''}</div>
  </div>`;
}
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
  const last = !!next && i + 2 === list.length, reserve = last ? reserveOf() : 0, win = S.pit?.window;
  // VE und Sprit für den nächsten Stint: geplante Laps (letzter Stopp: + Reserve) × Verbrauch pro Lap, aufgerundet, höchstens 100 %.
  const need = (label, per) => {
    per = Number(per) || null;
    if (!next || !per || !next.laps) return '';
    const n = Math.ceil((next.laps + reserve) * per - 1e-9), short = Math.ceil(next.laps * per - 1e-9) > 100;
    return `<div data-el="${label === 'VE' ? 'nextve' : 'nextfuel'}" style="display:flex;justify-content:space-between;gap:10px;font-size:13px"><span style="color:var(--muted)">${label}</span><span style="font-weight:600;${short ? 'color:var(--red)' : ''}"><span class="mono">${Math.min(100, n)} %</span> <span style="color:var(--muted);font-weight:400">· ${short ? 'reicht ' + Math.floor(100 / per) + ' von ' + next.laps + ' L' : next.laps + (reserve ? ' + ' + reserve : '') + ' L × ' + per.toFixed(2).replace('.', ',') + ' %'}</span></span></div>`;
  };
  return `<div class="layer">
    <div data-el="boxstatus"><div class="lbl" style="margin-bottom:8px">Boxenstatus · live</div><div class="steps">${steps.map(([k, l]) => `<div class="${L.pitState === k ? 'on' : ''}">${l}</div>`).join('')}</div>
      ${L.standingFor != null ? `<div style="display:flex;align-items:baseline;gap:8px;margin-top:8px"><span class="lbl" style="flex:1">Steht</span><span class="mono" style="font-size:22px;font-weight:700;color:var(--amber)">${f1(L.standingFor)} s</span></div>` : ''}</div>
    ${next && !pitting ? `<div class="tile" data-el="boxnext" style="padding:12px;display:flex;flex-direction:column;gap:8px">
      <div style="display:flex;justify-content:space-between;align-items:baseline"><div class="lbl">${last ? 'Letzter' : 'Nächster'} Stopp · Stopp ${(L.stops ?? 0) + 1}</div><div class="mono" style="font-size:13px;font-weight:700">~${hhmm(startOf(next))}</div></div>
      <div style="display:flex;align-items:baseline;gap:8px"><span class="mono" style="font-size:22px;font-weight:700;color:${forced ? 'var(--red)' : 'var(--amber)'};line-height:1">in ${forced ? f1(boxIn) : lapsTxt(boxIn)} L</span><span style="flex:1"></span><span class="mono" style="font-size:12px;color:var(--muted)">L ${lapsTxt(lapsIn)} / ${planned}</span></div>
      ${forced && L.boxByLap != null && !win ? `<div style="font-size:12px;color:var(--red)">spätestens Lap ${L.boxByLap}</div>` : ''}
      ${win ? '<div style="height:1px;background:var(--line);margin:2px 0"></div>' + boxWindow(win, lapsIn, planIn) : `<div role="progressbar" aria-label="Stint bis zum nächsten Stopp" aria-valuemin="0" aria-valuemax="${planned}" aria-valuenow="${lapsIn}" style="height:6px;border-radius:3px;background:var(--line);overflow:hidden"><div style="width:${planned ? Math.min(100, lapsIn / planned * 100) : 0}%;height:100%;border-radius:3px;background:var(--amber)"></div></div>`}
      <div style="height:1px;background:var(--line);margin:2px 0"></div>
      <div data-el="nextdriver" style="display:flex;justify-content:space-between;gap:10px;font-size:13px"><span style="color:var(--muted)">Fahrer</span><span style="font-weight:600">${esc(driverName(S, next))}</span></div>
      <div data-el="nexttyres" style="display:flex;justify-content:space-between;gap:10px;font-size:13px"><span style="color:var(--muted)">Reifen</span><span style="font-weight:600">${(() => { const n = CORNERS.filter(([k]) => next['tire_' + k]).length; return n ? n + '× ' + (next.tire_fl || next.tire_rl || next.tire_fr || next.tire_rr) : 'kein Wechsel'; })()}</span></div>
      ${last ? `<div data-el="nextreserve" style="display:flex;justify-content:space-between;align-items:center;gap:10px;font-size:13px"><span style="color:var(--muted)">Reserve</span>${reserveSeg()}</div>` : ''}${need('VE', L.vePerLap)}${need('Sprit', L.fuelPerLap)}
    </div>` : ''}
    ${!next && !pitting ? `<div class="tile" data-el="boxnext" style="padding:12px;display:flex;align-items:center;gap:10px"><div style="flex:1"><div class="lbl">Nächster Stopp</div><div style="font-size:15px;font-weight:600;margin-top:3px">Kein Stopp mehr geplant</div></div>${finishAt() ? `<div style="text-align:right"><div class="lbl">Ziel</div><div class="mono" style="font-size:13px;font-weight:700;margin-top:3px">~${hhmm(finishAt())}</div></div>` : ''}</div>` : ''}
    ${pitting ? '' : boxRejoin(S.pit)}
    <div data-el="boxstops"><div class="lbl" style="margin-bottom:6px">Letzte Stopps</div>
      ${stops.length ? stops.map(x => `<div style="display:grid;grid-template-columns:24px 1fr auto;gap:8px;font-size:12px;padding:6px 0;border-bottom:1px solid var(--panel2)"><span class="mono" style="color:var(--muted)">${x.k}</span><span class="ell">${esc([hhmm(startOf(x.s)), tires(x.s), driverName(S, list[x.k - 1]) !== driverName(S, x.s) ? driverName(S, list[x.k - 1]) + ' → ' + driverName(S, x.s) : ''].filter(Boolean).join(' · '))}</span><span class="mono">${x.s.pit_seconds != null ? secs(x.s.pit_seconds) : '–'}</span></div>`).join('') : '<div style="font-size:12px;color:var(--muted)">–</div>'}
      ${timed.length ? `<div data-el="boxtotal" style="font-size:12px;color:var(--muted);margin-top:6px">Boxenzeit gesamt ${mmss(total)} · Ø ${secs(total / timed.length)}</div>` : ''}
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

// Trennlinie unter dem laufenden Stint: Rest von Hand neu rechnen, falls die App etwas nicht erkannt hat.
// Rückgängig nur, solange das Neurechnen die letzte Planänderung ist (sonst gingen spätere verloren).
function replanLine(canEdit, rest) {
  const undo = S.lastReplan;
  if (!canEdit || !(rest || undo)) return '';
  const line = '<span class="rl"></span>';
  return `<div class="replan" data-el="replan">${line}${rest ? `<button type="button" data-act="replan" title="Startzeiten und Laps der folgenden Stints neu rechnen. Vor dem Übernehmen siehst du die Änderungen."><svg aria-hidden="true" width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M13.5 8a5.5 5.5 0 1 1-1.6-3.9M13.5 2.5v3h-3"/></svg>Folgende neu rechnen</button>` : ''}${rest && undo ? '<span aria-hidden="true" style="color:#3A404B">·</span>' : ''}${undo ? `<button type="button" class="u" data-act="undoreplan" ${ui.undoing ? 'disabled' : ''} title="Holt den Plan von vor dem letzten Neurechnen zurück. Gefahrene Laps, Standzeiten und Reifen bleiben.">Rückgängig</button>` : ''}${line}</div>`;
}

// Was beim letzten Stopp rein muss: Laps des letzten Stints + Reserve, wie Pitwall (lastStopRefuel).
function lastStopStrip(s) {
  const L = S.live || {}, t = S.team || {}, fuel = t.resource_type === 'Fuel', cons = Number(t.consumption_per_lap) || null;
  const pct = fuel ? L.fuelPerLap : L.vePerLap || cons, per = pct || cons, cap = pct ? 100 : Number(t.tank_liters) || Infinity;
  if (!per || !s.laps) return '';
  const n = Math.ceil(Math.min(cap, (s.laps + reserveOf()) * per) - 1e-9);
  return `<div class="laststop" data-el="planlast" role="group" aria-label="Letzter Stopp"><div><div class="lbl">Letzter Stopp</div><b class="mono" style="font-size:14px;color:var(--amber)">${n} ${pct ? (fuel ? '% Sprit' : '% VE') : 'L'}</b></div><div style="display:flex;align-items:center;gap:8px;font-size:12px"><span style="color:var(--muted)">Reserve</span>${reserveSeg()}</div></div>`;
}

function renderPlan() {
  const list = S.stints || [];
  const lastId = stintsP().length > 1 ? stintsP().slice(-1)[0].id : null;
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
    const laps = st === 'live' ? `${S.lapsGuess ? '~' : ''}${Math.floor(S.lapsInStint ?? 0)}/${s.laps ?? '–'}` : (s.laps ?? '–');
    return `${s.id === lastId && k > curPos ? lastStopStrip(s) : ''}<div draggable="${canDrag}" data-stint="${s.id}" style="border-radius:6px;${dropStyle}">
      <button type="button" class="row ${st} ${open ? 'open' : ''}" data-act="openstint" data-id="${s.id}" aria-expanded="${open}">
        <span class="mono" style="color:var(--muted)">${k + 1}</span>
        <span style="height:26px;border-radius:2px;background:${colorFor(S, s.user_id, s.driver_name)}"></span>
        <span style="min-width:0"><span class="ell">${esc(driverName(S, s))} <span style="color:${st === 'live' ? '#86efac' : 'var(--muted)'};font-size:12px">${st === 'live' ? '· läuft' : st === 'done' ? '· ist' : ''}</span>${locked[s.id] ? `<span class="lockname">${esc(locked[s.id])}</span>` : ''}</span><span class="ell" data-el="planspotter" style="font-size:11px;color:var(--muted)">Spotter ${esc(spotterName(S, s))}</span></span>
        <span class="mono" style="font-size:12px">${hhmm(S.starts[k])}</span>
        <span class="mono" style="font-size:12px;color:var(--muted);text-align:right;white-space:nowrap">${laps}</span>
        <span><span class="tdots" data-el="plantyres" role="img" aria-label="${esc(CORNERS.map(([c, , nm]) => nm + ': ' + (s['tire_' + c] || 'kein Wechsel')).join(', '))}">${dots}</span></span>
        <span class="grip" aria-hidden="true" style="opacity:${canDrag ? 1 : 0}">${'<i></i>'.repeat(6)}</span>
      </button>${open ? renderStintEdit(s, canEdit && !locked[s.id], canEdit && k > curPos && !locked[s.id]) : ''}</div>${k === curPos ? replanLine(canEdit, k < list.length - 1) : ''}`;
  }).join('');
  return `<div style="padding:8px 4px 10px"><div class="lbl" style="display:grid;grid-template-columns:20px 4px 1fr 46px 62px 22px 12px;gap:7px;padding:0 12px 6px"><span>#</span><span></span><span>Fahrer</span><span>Start</span><span style="text-align:right">L</span><span></span><span></span></div>${rows}
    ${ui.moved ? `<div class="undo" role="status"><span style="flex:1">${esc(ui.moved.text)}</span>${ui.moved.changeId ? '<button class="btn" data-act="undomove" style="min-height:28px">Rückgängig</button>' : ''}</div>` : ''}</div>`;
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
// Zeitverlust eines Vorfalls gegen die 5 normalen Laps davor; „danach“ = was ein bleibender Schaden pro Lap kostet.
function lossRow(L, lap) {
  if (!L) return '';
  const sec = x => (x > 0 ? '+' : x < 0 ? '−' : '±') + Math.abs(x).toFixed(1).replace('.', ',') + ' s';
  const ink = x => (x >= 1 ? 'var(--red)' : x >= 0.3 ? 'var(--amber)' : 'var(--green, #22C55E)');
  return `<div class="lossrow" data-el="incloss"><span class="lbl">Zeitverlust</span><span class="mono" style="color:${ink(L.lost)}">${sec(L.lost)}</span>${L.after != null ? `<span class="lsub" style="margin-left:auto">danach</span><span class="mono" style="color:${ink(L.after)}">${sec(L.after)}</span><span class="lsub">/ Lap</span>` : ''}</div>`;
}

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
      ${lossRow((S.incidentLoss || {})[v.id], v.lap)}
      ${dmg ? `<div data-el="incdamage" style="display:flex;gap:5px;flex-wrap:wrap">${parts.length ? parts.map(([k, x]) => `<span class="pill" style="${x === 'leicht' ? 'background:rgba(255,176,32,.15);color:#FFB020' : 'background:rgba(232,92,74,.15);color:#fca5a5'}">${esc(DN[k] || k)} ${typeof x === 'number' ? x + ' %' : esc(x)}</span>`).join('') : '<span class="pill" style="background:rgba(34,197,94,.12);color:#86efac">kein Schaden</span>'}</div>` : ''}
      ${canEdit ? `<div data-el="inckinds" style="display:flex;gap:4px;flex-wrap:wrap">${kinds.map(k => `<button type="button" class="chip ${v.kind === k ? 'on' : ''}" style="padding:4px 8px;font-size:11px" data-act="inckind" data-id="${v.id}" data-k="${k}">${k}</button>`).join('')}</div>` : ''}
      ${cmts.map(c => `<div data-el="inccomments" style="font-size:12px;line-height:1.4"><span style="color:${colorFor(S, c.user_id)};font-weight:600">${esc(nameOf(S, c.user_id, ''))}:</span> ${esc(c.body)}</div>`).join('')}
      ${canEdit ? `<input type="text" data-el="inccomments" data-key="inc-${v.id}" data-act="inccomment" data-id="${v.id}" data-stint="${v.stint_id || (cur && cur.id) || ''}" aria-label="Kommentar zum Vorfall" placeholder="Kommentar zum Vorfall…">` : ''}
    </div>`;
  };
  return `<div class="layer">
    <div style="display:flex;align-items:center;gap:8px"><div class="lbl" style="flex:1">${cur ? 'Stint ' + ((curIdx() ?? 0) + 1) + ' · ' : ''}${mine.length} Vorfälle</div>${canEdit ? `<button type="button" class="btn danger" data-el="increport" data-act="newinc">+ Vorfall melden</button>` : ''}</div>
    ${mine.map((v, k) => card(v, k === 0 && Date.now() - new Date(v.occurred_at).getTime() < 10 * 60000)).join('')}
    <div data-el="stintcomments" class="elgroup"><div class="lbl" style="margin-top:2px">Kommentare</div>
    ${comments.map(c => `<div class="card" style="gap:3px;padding:8px 10px"><div style="display:flex;align-items:center;gap:8px;font-size:11px"><span class="dot" style="background:${colorFor(S, c.user_id)}"></span><span style="font-weight:600">${esc(nameOf(S, c.user_id, ''))}</span><span class="mono" style="color:var(--muted);margin-left:auto">${hhmm(new Date(c.created_at).getTime())}</span></div><div style="font-size:12px;line-height:1.4">${esc(c.body)}</div></div>`).join('')}
    ${canEdit && cur ? `<input type="text" data-key="note" data-act="stintcomment" data-stint="${cur.id}" aria-label="Kommentar zum Stint" placeholder="Kommentar zu Stint ${(curIdx() ?? 0) + 1}…">` : ''}</div>
    <div data-el="incold" class="elgroup">${groups.map(g => `<div class="lbl" style="margin-top:4px">Stint ${g.k + 1} · ${esc(driverName(S, g.s))} · ${g.items.length}</div>${g.items.map(v => card(v, false)).join('')}`).join('')}
    ${loose.length ? `<div class="lbl" style="margin-top:4px">Ohne Stint · ${loose.length}</div>${loose.map(v => card(v, false)).join('')}` : ''}</div>
  </div>`;
}

// ---------- Plan anpassen ----------
// ---------- Toolbox ----------
// Tools für das ganze Feld der eigenen Klasse. Die Werte rechnet die App nur aus LMU (toolbox.js).
const TB_ICON = {
  gap: '<svg aria-hidden="true" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="#FFB020" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 17l6-6 4 4 8-8"/><path d="M15 7h6v6"/></svg>',
  stops: '<svg aria-hidden="true" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="#FFB020" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="13" r="8"/><path d="M12 13V9M9 2h6"/></svg>',
  back: '<svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M10 3L5 8l5 5"/></svg>',
  wx: '<svg aria-hidden="true" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="#FFB020" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M7 18a4 4 0 0 1-.6-7.96A6 6 0 0 1 18 9a4.5 4.5 0 0 1-.5 9z"/></svg>',
};
// Wetter in Worten: Himmel aus Regen/Wolken, Strecke aus der Nässe auf der Ideallinie (alles 0–100).
function skyOf(w) { return w.rain >= 50 ? 'Starker Regen' : w.rain >= 5 ? 'Regen' : w.cloud >= 60 ? 'Bewölkt' : w.cloud >= 25 ? 'Leicht bewölkt' : 'Klar'; }
// LMU-Vorhersage: Himmel kommt als englischer Text, Wind-Richtung als Stufe 0–7 (0 = Nord, 6 = West).
const SKY_DE = { 'Clear': 'Klar', 'Light Clouds': 'Leicht bewölkt', 'Partially Cloudy': 'Teils bewölkt', 'Mostly Cloudy': 'Überwiegend bewölkt', 'Overcast': 'Bedeckt' };
function skyDe(s) {
  if (!s) return '';
  if (SKY_DE[s]) return SKY_DE[s];
  if (/storm|thunder/i.test(s)) return 'Gewitter';
  if (/heavy rain/i.test(s)) return 'Starker Regen';
  if (/light rain/i.test(s)) return 'Leichter Regen';
  if (/drizzle/i.test(s)) return 'Niesel';
  if (/rain/i.test(s)) return 'Regen';
  return s;
}
const WIND_DIR = ['N', 'NO', 'O', 'SO', 'S', 'SW', 'W', 'NW'];
const WX_PATH = {
  sun: '<circle cx="12" cy="12" r="4.5" stroke="#FFB020"/><path stroke="#FFB020" d="M12 2v2.5M12 19.5V22M2 12h2.5M19.5 12H22M4.9 4.9l1.8 1.8M17.3 17.3l1.8 1.8M4.9 19.1l1.8-1.8M17.3 6.7l1.8-1.8"/>',
  part: '<path stroke="#FFB020" d="M8 3v1.5M3 8h1.5M4.5 4.5l1 1M11.5 4.5l-1 1"/><circle cx="8" cy="8" r="2.6" stroke="#FFB020"/><path stroke="#C9C7C1" d="M8 20a3.5 3.5 0 0 1-.5-6.96A5.5 5.5 0 0 1 18 12a4 4 0 0 1-.5 8z"/>',
  cloud: '<path stroke="#C9C7C1" d="M7 18a4 4 0 0 1-.6-7.96A6 6 0 0 1 18 9a4.5 4.5 0 0 1-.5 9z"/>',
  rain: '<path stroke="#C9C7C1" d="M7 15a4 4 0 0 1-.6-7.96A6 6 0 0 1 18 6a4.5 4.5 0 0 1-.5 9z"/><path stroke="#6E9FDB" d="M8 18l-1 3M12 18l-1 3M16 18l-1 3"/>',
};
function wxIcon(sky, size) {
  const k = /rain|drizzle|storm|thunder/i.test(sky || '') ? 'rain' : /clear/i.test(sky || '') ? 'sun' : /light|partial/i.test(sky || '') ? 'part' : 'cloud';
  return `<svg aria-hidden="true" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${WX_PATH[k]}</svg>`;
}
function trackOf(w) { return w.wetAvg == null ? '–' : w.wetAvg >= 50 ? 'Strecke nass' : w.wetAvg >= 10 ? 'Strecke feucht' : 'Strecke trocken'; }
const deg = v => (v == null ? '–' : Math.round(v) + '°');
const dec = (v, d) => Math.abs(v).toFixed(d).replace('.', ',');
// Δ s/Lap = unsere Ø minus ihre Ø: negativ = wir sind schneller.
const fmtDelta = d => d == null ? '–' : Math.abs(d) < 0.005 ? '±0,00' : (d < 0 ? '−' : '+') + dec(d, 2);
const deltaInk = d => d == null || Math.abs(d) < 0.05 ? 'var(--muted)' : d < 0 ? 'var(--green)' : 'var(--red)';
const fmtGap = c => c.us ? '' : c.lapsDiff ? (c.lapsDiff < 0 ? '−' : '+') + Math.abs(c.lapsDiff) + ' L' : c.gap == null ? '–' : (c.gap < 0 ? '−' : '+') + dec(c.gap, 1);
const carLabel = c => `${c.carNumber ? `<span class="mono" style="font-size:11px;color:var(--muted)">#${esc(c.carNumber)}</span> ` : ''}<span style="font-size:12.5px;font-weight:${c.us ? 700 : 500}">${esc(c.name || 'Auto ' + c.slot)}</span>`;
function renderToolbox() {
  const T = S.toolbox;
  if (ui.tool === 'gap') return renderTbGap(T);
  if (ui.tool === 'stops') return renderTbStops(T);
  if (ui.tool === 'wx') return renderTbWx();
  const us = T && T.cars.find(c => c.us);
  let gapVal = '–', gapInk = 'var(--muted)', stopVal = '–', stopInk = 'var(--muted)';
  if (us) {
    const other = T.cars.find(c => c.classPos === us.classPos - 1) || T.cars.find(c => c.classPos === us.classPos + 1);
    const d = other && T.pace['5'].cars.find(x => x.slot === other.slot);
    if (d && d.delta != null) { gapVal = `P${other.classPos} · ${fmtDelta(d.delta)} s/L`; gapInk = deltaInk(d.delta); }
    if (us.stops != null) {
      const n = T.cars.filter(c => !c.us && c.stops != null && c.stops > us.stops).length;
      stopVal = n ? `${n} ${n === 1 ? 'Auto' : 'Autos'} +1` : 'keins mit +1'; stopInk = n ? 'var(--amber)' : 'var(--muted)';
    }
  }
  const tile = (id, icon, name, val, ink) => `<button type="button" class="tbtool" data-el="tb${id}" data-act="tool" data-tool="${id}">${icon}<span style="font-size:13px;font-weight:600">${name}</span><span class="mono" style="font-size:11px;color:${ink}">${esc(val)}</span></button>`;
  return `<div class="tbgrid">${tile('gap', TB_ICON.gap, 'Aufholen', gapVal, gapInk)}${tile('stops', TB_ICON.stops, 'Stopps offen', stopVal, stopInk)}${tile('wx', TB_ICON.wx, 'Wetter', S.weather ? `${deg(S.weather.air)} · ${deg(S.weather.track)} · ${S.weather.rain >= 5 ? 'Regen' : (S.weather.wetAvg ?? 0) >= 10 ? 'feucht' : 'trocken'}` : '–', S.weather ? 'var(--text)' : 'var(--muted)')}<div class="tbslot"></div></div>`;
}
// Cuts-Wert für Kachel und Seite: Cut-Punkte von erlaubt (LMU), sonst Anzahl ungültiger Laps.
function cutValue(C) {
  if (!C || C.pending) return { text: '–', of: C?.allowed != null ? (Math.round(C.allowed * 100) / 100).toString().replace('.', ',') : null, ink: 'var(--text)', points: !!C };
  const nf = x => (Math.round(x * 100) / 100).toString().replace('.', ',');
  if (C.points != null) {
    const ink = C.allowed != null ? (C.points >= C.allowed ? 'var(--red)' : C.points >= C.allowed - 1 ? 'var(--amber)' : 'var(--text)') : 'var(--text)';
    return { text: nf(C.points), of: C.allowed != null ? nf(C.allowed) : null, ink, points: true };
  }
  return { text: (C.complete ? '' : '≥') + C.count, of: null, ink: 'var(--text)', points: false };
}
function renderCuts() {
  const C = S.cuts;
  const head = `<div style="display:flex;align-items:center;gap:10px"><button type="button" class="btn" data-act="cuts" aria-label="Zurück zu Jetzt" style="width:40px;min-height:40px;padding:0">${TB_ICON.back}</button><div style="flex:1;font-family:'Rajdhani',sans-serif;font-size:19px;font-weight:700">Cuts</div></div>`;
  if (!C) return `<div class="tbwrap">${head}${tbEmpty()}</div>`;
  const v = cutValue(C);
  const pts = v.points ? `<div class="tile"><div class="lbl">Cut-Punkte</div><div class="mono" style="font-size:22px;font-weight:700;color:${v.ink}">${v.text}${v.of != null ? `<small style="font-size:13px;color:var(--muted)"> / ${v.of}</small>` : ''}</div>${C.allowed ? `<div class="ptsbar">${Array.from({ length: Math.ceil(C.allowed) }, (_, k) => `<i style="background:${k < Math.floor(C.points) ? v.ink : 'var(--line)'}"></i>`).join('')}</div>` : ''}</div>` : '';
  const bad = `<div class="tile"><div class="lbl">Laps ungültig</div><div class="mono" style="font-size:22px;font-weight:700">${C.complete ? '' : '≥'}${C.count}</div></div>`;
  const top = v.points ? `<div class="grid2" style="gap:6px">${pts}${bad}</div>` : bad;
  const openList = C.openList || [];
  const pen = openList.length ? openList.map(p => `<div class="penopen"><span style="flex:1">${esc(p.kind)} offen</span><span class="mono">${p.seconds ? p.seconds + ' s' : ''}</span></div>`).join('')
    : C.open ? `<div class="penopen"><span style="flex:1">${C.open === 1 ? 'Strafe offen' : C.open + ' Strafen offen'}</span></div>` : '';
  const drivers = C.byDriver.length ? `<div class="tile"><div class="lbl" style="margin-bottom:6px">Je Fahrer</div>${C.byDriver.map(d => `<div style="display:flex;justify-content:space-between;font-size:13px;padding:2px 0"><span>${esc(d.name)}</span><span class="mono">${d.n}</span></div>`).join('')}</div>` : '';
  const served = C.served.length ? `<div class="tile"><div class="lbl" style="margin-bottom:6px">Abgesessen</div>${C.served.map(p => `<div style="display:flex;justify-content:space-between;font-size:13px;padding:2px 0"><span>${esc(p.body)}</span><span class="mono" style="color:var(--muted)">${p.lap != null ? 'L ' + p.lap : ''}</span></div>`).join('')}</div>` : '';
  const laps = `<div class="tile"><div class="lbl" style="margin-bottom:6px">Ungültige Laps</div>${C.laps.length ? C.laps.map(l => `<div style="display:grid;grid-template-columns:48px 1fr auto 40px;gap:8px;font-size:13px;padding:3px 0"><span class="mono" style="color:var(--muted)">L ${l.lap}</span><span>${esc(l.driver || '–')}</span><span class="mono" style="text-decoration:line-through;color:var(--muted)">${lapT(l.time)}</span><span class="mono" style="color:var(--muted);text-align:right">S${l.stint ?? '–'}</span></div>`).join('') : '<div style="font-size:13px;color:var(--muted)">Keine</div>'}</div>`;
  return `<div class="tbwrap">${head}${top}${pen}${drivers}${served}${laps}</div>`;
}
function renderTbWx() {
  const w = S.weather;
  if (!w) return `<div class="tbwrap">${tbHead('Wetter')}${tbEmpty()}</div>`;
  const tile = (lbl, val, sub, ink) => `<div class="tile"><div class="lbl">${lbl}</div><div class="mono" style="font-size:22px;font-weight:700;color:${ink || 'var(--text)'}">${val}</div>${sub ? `<div class="sub">${sub}</div>` : ''}</div>`;
  // Himmel: bei Regen laut LMU-Messung, sonst der laufende Vorhersage-Abschnitt.
  const skyTxt = w.rain >= 5 || !w.sky ? skyOf(w) : skyDe(w.sky);
  const icon = w.rain >= 5 ? wxIcon('rain', 40) : w.sky ? wxIcon(w.sky, 40) : TB_ICON.wx;
  const F = S.forecast;
  const fcLbl = ['Start', '25 %', '50 %', '75 %', 'Ende'];
  const fc = F && F.length ? `<div class="lbl" style="display:flex;justify-content:space-between"><span>Vorhersage</span><span>Regen</span></div>
    <div class="fcrow">${F.map((n, i) => `<div class="fccol ${n.past ? 'past' : ''} ${n.now ? 'now' : ''}">
      <span class="mono fct">${n.now ? 'jetzt' : n.clock != null ? hhmm(n.clock) : fcLbl[i]}</span>${wxIcon(n.sky, 24)}
      <span class="mono" style="font-size:13px;font-weight:700">${deg(n.temp)}</span>
      <span class="mono" style="font-size:11.5px;font-weight:700;color:${n.rain >= 40 ? 'var(--blue)' : 'var(--muted)'}">${n.rain != null ? n.rain + ' %' : '–'}</span></div>`).join('')}</div>` : '';
  const windTxt = w.windKph != null ? `${String(Math.round(w.windKph)).replace('.', ',')} km/h${w.windDir != null && WIND_DIR[w.windDir] ? ' · ' + WIND_DIR[w.windDir] : ''}` : '–';
  return `<div class="tbwrap">${tbHead('Wetter')}
    <div class="tile" style="display:flex;align-items:center;gap:12px;padding:10px 12px">${icon}<div style="flex:1"><div style="font-size:15px;font-weight:700">${esc(skyTxt)}</div><div style="font-size:12px;color:var(--muted)">${trackOf(w)}</div></div></div>
    <div class="grid2" style="gap:6px">${tile('Luft', deg(w.air))}${tile('Strecke', deg(w.track), null, 'var(--amber)')}</div>
    <div class="grid2" style="gap:6px">${tile('Regen', w.rain != null ? w.rain + ' %' : '–', null, w.rain >= 5 ? 'var(--blue)' : 'var(--text)')}${tile('Nässe', w.wetAvg != null ? w.wetAvg + ' %' : '–', w.wetMax != null && w.wetMax !== w.wetAvg ? `max ${w.wetMax} %` : '', (w.wetAvg ?? 0) >= 10 ? 'var(--blue)' : 'var(--text)')}</div>
    ${tile('Wind', windTxt)}
    ${fc}
  </div>`;
}
function tbHead(name) {
  return `<div style="display:flex;align-items:center;gap:10px"><button type="button" class="btn" data-act="tool" data-tool="" aria-label="Zurück zur Toolbox" style="width:40px;min-height:40px;padding:0">${TB_ICON.back}</button><div style="flex:1;font-family:'Rajdhani',sans-serif;font-size:19px;font-weight:700">${name}</div></div>`;
}
const tbEmpty = () => `<div class="state" style="color:var(--muted);font-size:13px;padding:24px 0">Keine LMU-Daten</div>`;
function renderTbGap(T) {
  const wins = [['3', '3 L'], ['5', '5 L'], ['10', '10 L'], ['stint', 'Stint']];
  const seg = `<div class="tbseg">${wins.map(([k, l]) => `<button type="button" data-act="tbwin" data-win="${k}" aria-pressed="${ui.tbWin === k}">${l}</button>`).join('')}</div>`;
  if (!T) return `<div class="tbwrap">${tbHead('Aufholen')}${seg}${tbEmpty()}</div>`;
  const P = T.pace[ui.tbWin] || T.pace['5'];
  const us = T.cars.find(c => c.us);
  const range = P.from != null ? `Lap ${P.from}–${P.to}` : `${P.n || 0} saubere Laps nötig`;
  const rows = T.cars.map(c => {
    const d = P.cars.find(x => x.slot === c.slot) || {};
    return `<div class="tbrow gap ${c.us ? 'us' : ''}"><span class="mono" style="font-size:12px;font-weight:700;color:var(--muted)">P${c.classPos}</span>
      <span class="ell">${carLabel(c)}${d.eta != null ? `<div class="mono" style="font-size:10.5px;color:var(--green)">holt ein in ~${Math.ceil(d.eta)} L</div>` : ''}</span>
      <span class="mono" style="font-size:12px;text-align:right;color:var(--muted)">${fmtGap(c)}</span>
      <span class="mono" style="font-size:13px;font-weight:700;text-align:right;color:${deltaInk(d.delta)}">${c.us ? '' : fmtDelta(d.delta)}</span></div>`;
  }).join('');
  return `<div class="tbwrap">${tbHead('Aufholen')}${seg}
    <div class="lbl" style="display:flex;justify-content:space-between;gap:8px"><span>${esc(T.carClass)} · ${range}${T.fcy ? ' · <span style="color:var(--amber)">FCY</span>' : ''}</span><span>Abstand · s/Lap</span></div>
    <div style="display:flex;flex-direction:column;gap:4px">${rows}</div>
    <div class="tile" style="display:grid;grid-template-columns:1fr 1fr;gap:8px;padding:8px 10px">
      <div><div class="lbl">Unser Ø</div><div class="mono" style="font-size:15px;font-weight:700">${P.ourAvg ? lapT(P.ourAvg) : '–'}</div></div>
      <div><div class="lbl">Noch im Rennen</div><div class="mono" style="font-size:15px;font-weight:700">${us && us.togo != null ? '~' + Math.ceil(us.togo) + ' L' : '–'}</div></div></div></div>`;
}
function renderTbStops(T) {
  if (!T) return `<div class="tbwrap">${tbHead('Stopps offen')}${tbEmpty()}</div>`;
  const us = T.cars.find(c => c.us);
  const rows = T.cars.map(c => {
    const e = c.energy;
    const reach = c.reach != null ? Math.floor(c.reach) : null;
    const ink = reach == null ? 'var(--muted)' : reach <= 5 ? 'var(--red)' : reach <= 10 ? 'var(--amber)' : 'var(--green)';
    const pct = e && e.pct != null ? Math.max(0, Math.min(100, e.pct)) : null;
    let badge = '<span></span>';
    if (!c.us && c.stops != null && us && us.stops != null) {
      const d = c.stops - us.stops;
      badge = d > 0 ? `<span class="tbbadge" style="color:var(--red);background:rgba(232,92,74,.15)">+${d}</span>` : d < 0 ? `<span class="tbbadge" style="color:var(--green);background:rgba(34,197,94,.12)">−${-d}</span>` : '<span class="tbbadge" style="color:var(--muted)">=</span>';
    }
    const sub = c.inPits ? 'in der Box' : reach != null ? `Box in ~${reach} L` : '–';
    return `<div class="tbrow stops ${c.us ? 'us' : ''}"><span class="mono" style="font-size:12px;font-weight:700;color:var(--muted)">P${c.classPos}</span>
      <span class="ell">${carLabel(c)}<div class="mono" style="font-size:10.5px;color:${c.inPits ? 'var(--amber)' : ink}">${sub}</div></span>
      <span style="display:flex;flex-direction:column;gap:3px"><span class="mono" style="font-size:12px;font-weight:700;text-align:right">${pct != null ? Math.round(pct) + ' %' : '–'}</span><span style="height:4px;border-radius:2px;background:#22262E">${pct != null ? `<span style="display:block;height:4px;border-radius:2px;width:${pct}%;background:${ink}"></span>` : ''}</span></span>
      <span class="mono" style="font-size:17px;font-weight:700;text-align:center">${c.stops ?? '–'}</span>${badge}</div>`;
  }).join('');
  return `<div class="tbwrap">${tbHead('Stopps offen')}
    <div class="lbl tbrow stops" style="min-height:0"><span></span><span>${esc(T.carClass)}</span><span style="text-align:right">${us && us.energy && us.energy.kind === 'fuel' ? 'Sprit' : 'VE'}</span><span style="text-align:center">Stopps</span><span style="text-align:right">zu uns</span></div>
    <div style="display:flex;flex-direction:column;gap:4px">${rows}</div>
    <div class="tile" style="display:grid;grid-template-columns:1fr 1fr;gap:8px;padding:8px 10px">
      <div><div class="lbl">Wir noch</div><div class="mono" style="font-size:15px;font-weight:700">${us && us.stops != null ? us.stops + (us.stops === 1 ? ' Stopp' : ' Stopps') : '–'}</div></div>
      <div><div class="lbl">Restzeit</div><div class="mono" style="font-size:15px;font-weight:700">${T.timeLeft != null ? clock(T.timeLeft) : '–'}</div></div></div></div>`;
}

function renderFix() {
  const f = ui.fix;
  if (!f || !f.proposal) return `<div class="layer"><button class="btn" data-act="back" style="width:32px;padding:0" aria-label="Zurück">${ICON.back}</button><div style="color:var(--muted)">${f?.manual ? 'Noch nicht möglich: Es fehlt eine gemessene Lapzeit oder der laufende Stint.' : '–'}</div></div>`;
  const p = f.proposal, same = !p.patches.length && !p.newStints.length;
  const list = stintsP();
  let t = S.starts[(S.stints || []).findIndex(s => s.id === (list[p.fromIdx] || {}).id)] || Date.now() - (S.clockSkew || 0);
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
  const dev = S.hint && S.hint.kind === 'stint' ? S.hint : null;
  const reason = f.manual && !S.hint ? `Gerechnet mit Ø ${lapT(p.avgLap).slice(0, -2)} und der aktuellen Restzeit.${same ? ' Der Plan passt schon, es ändert sich nichts.' : ''}` : dev ? `Box nach ${dev.actual} statt ${dev.planned} Laps in Stint ${dev.idx + 1}` : incident ? S.hint.text : `Ø der letzten ${S.settings.replanCleanLaps || 5} sauberen Laps ${lapT(p.avgLap).slice(0, -2)} statt ${lapT(p.planned).slice(0, -2)} (${p.avgLap < (p.planned || p.avgLap) ? '−' : '+'}${Math.abs(p.avgLap - (p.planned || p.avgLap)).toFixed(1).replace('.', ',')} s)`;
  const opts = [['replan', 'Neu rechnen', 'empfohlen', 'Startzeiten und Laps ab dem nächsten Stint mit der gemessenen Lapzeit'], ['wait', incident ? 'Weiterfahren' : 'Abwarten', '', incident ? 'Plan bleibt' : 'weiter messen']];
  const others = (S.presence || []).filter(x => x.openStint === 'plan' && x.user_id !== (S.user && S.user.id));
  return `<div class="layer">
    <div style="display:flex;align-items:center;gap:8px"><button type="button" class="btn" data-act="back" aria-label="Zurück" style="width:32px;padding:0">${ICON.back}</button><div style="flex:1"><div class="lbl">${dev ? 'Stopp' : incident ? 'Vorfall' : f.manual ? 'Stintplan' : 'Rundenzeit'}</div><div style="font-size:15px;font-weight:600">Plan anpassen</div></div></div>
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
    <div class="grid2"><button type="button" class="btn primary" data-act="applyfix" ${S.isMember && !(same && ui.strat === 'replan') && !ui.applying ? '' : 'disabled'}>Übernehmen</button><button type="button" class="btn" data-act="back">Später</button></div>
  </div>`;
}

// ---------- Aktionen ----------
async function openFix(manual = false) {
  const p = await cmd('proposal');
  ui.fix = { proposal: p && p.patches ? p : null, manual };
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
  if (t.dataset.tab) { ui.showFinish = false; ui.cuts = false; ui.tab = t.dataset.tab; ui.fix = null; ui.incMenu = false; cmd('openStint', { id: ui.tab === 'plan' ? ui.open : null }); return render(); }
  const a = t.dataset.act, id = t.dataset.id;
  const st = id ? (S.stints || []).find(s => s.id === id) : null;
  switch (a) {
    case 'collapse': ui.collapsed = !ui.collapsed; break;
    case 'tool': ui.tool = t.dataset.tool || null; break;
    case 'cuts': ui.cuts = !ui.cuts; break;
    case 'tbwin': ui.tbWin = t.dataset.win; break;
    case 'finish': ui.showFinish = !ui.showFinish; break;
    case 'closefinish': ui.showFinish = false; break;
    case 'update': t.disabled = true; cmd('installUpdate'); return;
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
    case 'replan': ui.moved = null; await openFix(true); return;
    case 'undoreplan': {
      ui.undoing = true; render();
      const r = await cmd('undo', { changeId: S.lastReplan });
      ui.undoing = false; ui.moved = { text: r && r.ok ? 'Alter Plan ist zurück' : 'Rückgängig hat nicht geklappt' }; break;
    }
    case 'back': ui.tab = ui.fix?.manual ? 'plan' : 'jetzt'; ui.fix = null; cmd('openStint', { id: null }); break;
    case 'strat': ui.strat = t.dataset.s; break;
    case 'applyfix':
      if (ui.applying) return;
      ui.applying = true; render();
      ui.moved = null;
      if (ui.strat === 'replan') { const r = await cmd('applyProposal'); if (!r || !r.ok) ui.moved = { text: 'Nicht geändert: Der Plan wurde gerade schon angepasst oder ist nicht erreichbar.' }; } else await cmd('ignoreHint');
      ui.applying = false;
      ui.fix = null; ui.tab = 'plan'; cmd('openStint', { id: null }); break;
    case 'openstint': ui.open = ui.open === id ? null : id; cmd('openStint', { id: ui.open }); break;
    case 'setdriver': { const m = S.members.find(x => x.user_id === t.dataset.user); cmd('updateStint', { id, patch: { user_id: m.user_id, driver_name: m.name } }); break; }
    case 'setspotter': { const m = S.members.find(x => x.user_id === t.dataset.user); cmd('updateStint', { id, patch: { spotter_id: m ? m.user_id : null, spotter_name: m ? m.name : null } }); break; }
    case 'reserve': cmd('setReserve', { laps: Number(t.dataset.v) }); break;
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
