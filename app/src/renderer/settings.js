// Einstellungsfenster: Status, Training, Einstellungen (Overlay, Training, Tastenkürzel, Fahrer-Modus, Allgemein).
const cmd = (name, args) => window.spotter.cmd(name, args);
let S = null;
const ui = { section: 'status', sTab: 'overlay', check: null, conflict: null, keyErr: null, checkKey: 0, loginErr: '', busy: false, rec: null, fold: {}, hold: false };
const $nav = document.getElementById('nav');
const $main = document.getElementById('main');

window.spotter.onState(s => { S = s; ovSync(); if (!busyTyping() && !ui.hold) render(); });
window.spotter.onAction(a => { if (a.type === 'section') go(a.section === 'start' ? 'status' : a.section); });

function busyTyping() { const a = document.activeElement; return a && (a.tagName === 'SELECT' || (a.tagName === 'INPUT' && a.type !== 'checkbox' && a.type !== 'radio' && a.type !== 'range')); }
function set(key, value) { cmd('setSetting', { key, value }); }
// Einstellungen hat Reiter; die alten Bereichsnamen (overlay, laps, keys, driver, general) öffnen den passenden Reiter.
const STABS = [['overlay', 'Overlay'], ['laps', 'Training'], ['keys', 'Tastenkürzel'], ['driver', 'Fahrer-Modus'], ['general', 'Allgemein']];
function go(section) {
  if (STABS.some(([id]) => id === section)) { ui.sTab = section; section = 'settings'; }
  if (ui.rec) stopRec();
  ui.section = section; ui.check = null; ui.conflict = null; ui.keyErr = null; ui.store = null;
  // Die App zeigt die Overlay-Vorschau nur, solange der Reiter Overlay offen ist.
  cmd('setSection', { section: section === 'settings' ? ui.sTab : section }); render();
}

const SECTIONS = [['status', 'Status'], ['training', 'Training'], ['settings', 'Einstellungen']];
const NAV_ICON = {
  status: '<path d="M3 12h4l3-8 4 16 3-8h4"/>',
  training: '<circle cx="12" cy="14" r="8"/><path d="M12 10v4l2.5 2.5M10 2h4M19 6l1.5-1.5"/>',
  settings: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>',
};

function render() {
  if (!S) return;
  const st = S.status;
  const tst = S.training && S.training.status;
  const dot = { status: st === 'ok' ? 'var(--green)' : S.team ? 'var(--amber)' : 'var(--muted)', training: tst ? { rec: 'var(--green)', pause: 'var(--muted)', wait: 'var(--amber)' }[tst] : null };
  $nav.innerHTML = `<div class="brand">PIT<b>WALL</b> <small>SPOTTER</small></div>
    ${SECTIONS.map(([id, l]) => `<button type="button" class="nav ${ui.section === id ? 'on' : ''}" data-go="${id}" ${ui.section === id ? 'aria-current="page"' : ''}><svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${NAV_ICON[id]}</svg><span style="flex:1">${l}</span>${id === 'training' && S.best?.hints.length ? `<span class="navnum" aria-label="${S.best.hints.length} ${S.best.hints.length === 1 ? 'neue Team-Bestzeit' : 'neue Team-Bestzeiten'}">${S.best.hints.length}</span>` : `<span class="dot" style="width:8px;height:8px;background:${dot[id] || 'transparent'}"></span>`}</button>`).join('')}
    ${S.user ? `<div class="me"><div class="avatar">${esc((S.user.name || S.user.email || '?')[0].toUpperCase())}</div><div style="min-width:0"><div style="font-size:13px;font-weight:600" class="ell">${esc(S.user.name || S.user.email)}</div><div style="font-size:12px;color:var(--muted)">${S.team ? esc(S.team.name || '') : 'angemeldet'}</div></div></div>` : ''}`;
  if (!S.user) { ovFrame.remove(); $main.innerHTML = renderLogin(); return; }
  // Die Prüfliste bleibt beim Neuzeichnen bestehen, damit ihre Animation nicht neu startet.
  if (ui.section === 'training' && ovFrame.isConnected) document.body.moveBefore(ovFrame, null);
  if (ui.section === 'training') return TrainingView.update($main, S);
  const panel = $main.querySelector('.checkpanel');
  // Der Vorschau-Rahmen zieht um, statt neu zu laden (moveBefore behält seinen Zustand).
  if (ovFrame.isConnected) document.body.moveBefore(ovFrame, null);
  $main.innerHTML = `<div class="stack">${{ status: renderStatus, settings: renderSettings }[ui.section]()}</div>`;
  const slot = $main.querySelector('.checkpanel');
  if (panel && slot && panel.dataset.k === slot.dataset.k) slot.replaceWith(panel);
  const pre = document.getElementById('ovdemo');
  if (pre) { if (ovFrame.isConnected) pre.moveBefore(ovFrame, null); else pre.append(ovFrame); }
}

// ---------- Anmelden ----------
function renderLogin() {
  return `<form class="login" id="login"><h1>Anmelden</h1>
    <label class="lbl" for="em">E-Mail</label><input id="em" type="email" autocomplete="username" required>
    <label class="lbl" for="pw">Passwort</label><input id="pw" type="password" autocomplete="current-password" required>
    ${ui.loginErr ? `<div class="err" role="alert">${esc(ui.loginErr)}</div>` : ''}
    <button class="btn primary" type="submit" ${ui.busy ? 'disabled' : ''}>Anmelden</button></form>`;
}

// ---------- Status ----------
function renderStatus() {
  const L = S.live || {};
  const live = S.status === 'ok';
  const role = L.driving ? 'Fahrer' : 'Spotter';
  const chip = live ? `<span class="livechip" style="color:var(--green);background:rgba(34,197,94,.12)"><span class="dot pulse" style="width:8px;height:8px;background:var(--green)"></span>LIVE · ${role}</span>`
    : `<span class="livechip" style="color:var(--muted);background:var(--panel2)"><span class="dot" style="width:8px;height:8px;background:var(--muted)"></span>${S.team ? 'wartet auf LMU' : 'kein Rennen'}</span>`;
  const races = S.races || [];
  const sel = S.team ? S.team.id : '';
  const fmt = r => `${esc(r.eventName)} · ${new Date(r.start).toLocaleString('de-DE', { weekday: 'short', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })} · ${esc(r.teamName)}${r.car ? ' · ' + esc(r.car) : ''}`;
  const carNo = S.settings.carNumber || (S.team && S.team.car_number) || '';
  const crew = crewList();
  return `
    <div style="display:flex;align-items:center;gap:14px"><h1>Status</h1>${chip}<div style="flex:1"></div>
      ${S.update ? `<button type="button" class="btn upd" data-act="update">${ICON.update}Update ${esc(S.update)} · Neu starten</button>` : ''}
      <button type="button" class="btn primary" data-act="check"><svg aria-hidden="true" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M3 12a9 9 0 1 0 3-6.7L3 8M3 3v5h5"/></svg>Status prüfen</button></div>
    ${ui.check ? renderCheck() : ''}
    <div class="card" style="display:flex;align-items:flex-end;gap:16px;flex-wrap:wrap">
      <div style="flex:1;min-width:300px"><label class="lbl" for="race">Rennen aus Pitwall</label>
        <select id="race" data-act="race" style="margin-top:8px;width:100%;font-size:15px;min-height:44px">${races.map(r => `<option value="${r.teamId}" ${r.teamId === sel ? 'selected' : ''}>${esc(fmt(r))}</option>`).join('')}<option value="" ${!sel ? 'selected' : ''}>Kein Rennen</option></select></div>
      <div style="display:flex;flex-direction:column;gap:8px"><label for="num" class="lbl">Startnummer</label><input id="num" data-key="carNumber" class="mono" type="text" value="${esc(carNo ? '#' + String(carNo).replace('#', '') : '')}" placeholder="#" style="width:110px;min-height:44px;font-size:15px"></div>
      <div style="display:flex;align-items:center;gap:8px;min-height:44px;font-size:13px">${live ? `<span class="dot" style="width:8px;height:8px;background:var(--green)"></span>${esc([L.vehicle, 'Slot ' + L.slot].filter(Boolean).join(' · '))}${S.settings.confirmedSlot ? ` <button class="btn" data-act="rejectcar" style="min-height:30px">Anderes Auto</button>` : ''}` : S.status === 'no_car' ? '<span class="dot" style="width:8px;height:8px;background:var(--amber)"></span>Auto nicht eindeutig' : ''}</div>
    </div>
    <div class="card ovcard"><svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="var(--muted)" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3 2 8l10 5 10-5-10-5z"/><path d="m2 16 10 5 10-5"/><path d="m2 12 10 5 10-5"/></svg>
      <label class="switch" style="font-size:14px;font-weight:600"><input type="checkbox" data-act="overlayon" ${S.overlayOn ? 'checked' : ''}>Overlay</label>
      <div style="flex:1"></div><button type="button" class="btn" data-go="overlay">Overlay einstellen</button></div>
    <div class="card"><div class="lbl" style="margin-bottom:6px">Fahrer und Spotter</div>
      ${crew.length ? crew.map(p => `<div class="set"><div style="display:flex;align-items:center;gap:12px"><div style="width:4px;height:28px;border-radius:2px;background:${p.color}"></div><div><div class="t">${esc(p.name)}</div><div class="s">${p.role}${p.ver ? ` · <span class="mono" style="color:${p.ver.old ? 'var(--amber)' : 'inherit'}">${esc(p.ver.text)}</span>` : ''}</div></div></div><div class="mono" style="display:flex;align-items:center;gap:8px;font-size:12px;color:${p.c}"><span class="dot" style="width:8px;height:8px;background:${p.c}"></span>${p.state}</div></div>`).join('') : '<div style="color:var(--muted);font-size:13px">–</div>'}
    </div>
`;
}

function crewList() {
  const cur = S.stints && S.stintIdx != null ? playable(S)[S.stintIdx] : null;
  const pres = S.presence || [];
  const ids = new Set();
  const out = [];
  const add = (uid, name, role) => {
    if (!name || ids.has(uid || name)) return;
    ids.add(uid || name);
    const p = pres.find(x => x.user_id === uid);
    let state = 'offline', c = 'var(--red)';
    if (p && p.role === 'driver') { state = S.driverData ? 'sendet' : 'live'; c = 'var(--green)'; }
    else if (p) { state = 'live'; c = 'var(--green)'; }
    // Version der App: veraltete gelb, ohne Angabe = vor 0.7.14.
    const ver = p ? { text: p.version || 'alte Version', old: verOld(p.version, S.version) } : null;
    out.push({ name, role, state, c, ver, color: colorFor(S, uid, name) });
  };
  if (cur) { add(cur.user_id, driverName(S, cur), 'Fahrer · Stint ' + (S.stintIdx + 1)); add(cur.spotter_id, cur.spotter_id || cur.spotter_name ? spotterName(S, cur) : '', 'Spotter · Stint ' + (S.stintIdx + 1)); }
  pres.forEach(p => add(p.user_id, p.name, p.role === 'driver' ? 'Fahrer' : 'Spotter'));
  (S.members || []).forEach(m => add(m.user_id, m.name, 'Team'));
  return out;
}

function renderCheck() {
  const rows = ui.check;
  const bad = rows.filter(r => r.state !== 'ok').length;
  const step = 0.28;
  return `<div class="checkpanel" role="status" aria-live="polite" data-k="${ui.checkKey}">
    <div style="display:flex;align-items:center;gap:10px;margin-bottom:6px"><div class="lbl" style="flex:1">Statusprüfung</div>
      <span class="mono ck-txt" style="font-size:12px;color:${bad ? 'var(--amber)' : 'var(--green)'};animation-delay:${(rows.length * step + 0.6).toFixed(2)}s">${rows.length - bad} von ${rows.length} ok${bad ? ' · ' + bad + (bad === 1 ? ' Problem' : ' Probleme') : ''}</span>
      <button type="button" data-act="closecheck" aria-label="Prüfung schließen" style="all:unset;cursor:pointer;width:28px;height:28px;display:flex;align-items:center;justify-content:center;color:var(--muted)">✕</button></div>
    ${rows.map((r, i) => {
      const d1 = (i * step).toFixed(2) + 's', d2 = (i * step + 0.5).toFixed(2) + 's';
      const [bg, ink, icon] = r.state === 'ok' ? ['rgba(34,197,94,.18)', '#86efac', '✓'] : r.state === 'warn' ? ['rgba(255,176,32,.18)', 'var(--amber)', '!'] : ['rgba(232,92,74,.18)', 'var(--red)', '✕'];
      return `<div class="ck-row" style="animation-delay:${d1}"><span class="ck-ico"><span class="ck-spin" style="animation-delay:${d1},${d2}"></span><span class="ck-res" style="animation-delay:${d2};background:${bg};color:${ink}">${icon}</span></span>
        <span style="font-size:14px;font-weight:600;min-width:220px">${esc(r.label)}</span><span class="ck-txt" style="font-size:13px;color:${r.state === 'ok' ? 'var(--muted)' : ink};animation-delay:${d2}">${esc(r.detail)}</span></div>`;
    }).join('')}</div>`;
}

// ---------- Overlay ----------
// Links Vorschau zum An- und Abwählen, rechts Platz zum Ziehen, Aussehen und Seltenes zum Aufklappen.
// Echtes Overlay mit Beispieldaten in einem eigenen Rahmen, damit sich overlay.js und dieses Fenster nicht stören.
const ovFrame = Object.assign(document.createElement('iframe'), { id: 'ovframe', src: 'overlay-demo.html', title: 'Vorschau des Overlays' });
function ovSync() {
  if (!S?.settings || !ovFrame.contentWindow) return;
  const { blocks, opacity, startTab, lockPos } = S.settings, h = S.settings.overlayHeight, msg = { blocks, opacity, startTab, lockPos, overlayHeight: h === 'full' ? '800' : h }, key = JSON.stringify(msg);
  if (key !== ovFrame.sent) { ovFrame.sent = key; ovFrame.contentWindow.postMessage({ settings: msg }, '*'); }
}
window.addEventListener('message', e => {
  if (e.source !== ovFrame.contentWindow || !e.data?.ovdemo) return;
  if (e.data.ready) { ovFrame.sent = null; ovSync(); }
  if (e.data.height) ovFrame.style.height = Math.min(1200, Number(e.data.height) || 0) + 'px';
  if (Object.hasOwn(OV_EL, e.data.hide)) setEl(e.data.hide, false);
});
function setEl(id, on) { set('blocks', { ...S.settings.blocks, [id]: on }); }
const OV_TABS = [['jetzt', 'Jetzt'], ['box', 'Box'], ['plan', 'Stintplan'], ['vorfaelle', 'Vorfälle'], ['toolbox', 'Toolbox']];
const COACH = [['curve', 'Telemetriekurve'], ['meters', 'Meter bis zum Bremspunkt'], ['gas', 'Lösen und Gas'], ['tempo', 'Kurventempo und Gang'], ['feedback', 'Rückmeldung nach der Kurve'], ['lap', 'Auswertung nach der Runde']];
const PLACE_W = 390;
function renderOverlay() {
  const s = S.settings, on = S.overlayOn, coach = s.coach || {};
  const seg = (key, opts, label, num) => `<div class="trseg ovseg" role="group" aria-label="${label}">${opts.map(([v, t]) => `<button type="button" class="${String(s[key]) === String(v) ? 'on' : ''}" aria-pressed="${String(s[key]) === String(v)}" data-pick="${key}" data-v="${v}" ${num ? 'data-num="1"' : ''}>${t}</button>`).join('')}</div>`;
  const chk = (attrs, label, val) => `<label class="ovchk"><span>${label}</span><input type="checkbox" ${attrs} ${val ? 'checked' : ''}></label>`;
  const slider = (key, label, lo, hi, step) => `<div class="ovrow"><span class="t">${label}</span><input type="range" min="${lo}" max="${hi}" step="${step}" value="${s[key]}" data-key="${key}" data-num="1" aria-label="${label}"><span class="mono">${s[key]} %</span></div>`;
  const row = (label, body) => `<div class="ovline"><span>${label}</span>${body}</div>`;
  const fold = (id, title, body) => `<section class="card ovfold"><button type="button" data-fold="${id}" aria-expanded="${!!ui.fold[id]}">${title}<span aria-hidden="true">${ui.fold[id] ? '▴' : '▾'}</span></button>${ui.fold[id] ? `<div>${body()}</div>` : ''}</section>`;
  const R = S.rects || { ratio: 16 / 9 }, H = Math.round(PLACE_W / R.ratio), off = Object.keys(OV_EL).filter(k => !ovShown(s.blocks, k)), lines = Object.keys(OV_EL).filter(k => OV_EL[k][1] === 'jetzt' && !off.includes(k)).slice(0, 8);
  const tabName = t => (OV_TABS.find(([k]) => k === t) || [0, 'Alle Reiter'])[1];
  const place = (win, r, cls, inner, min) => { if (!r) return ''; const w = Math.max(min[0], r.w * PLACE_W), h = Math.max(min[1], r.h * H); return `<div class="ovwin ${cls}" data-win="${win}" title="${s.lockPos ? 'Position gesperrt' : 'Ziehen'}" style="left:${Math.max(0, Math.min(PLACE_W - w, r.x * PLACE_W + (r.w * PLACE_W - w) / 2))}px;top:${Math.max(0, Math.min(H - h, r.y * H))}px;width:${w}px;height:${h}px;cursor:${s.lockPos ? 'not-allowed' : 'move'}">${inner}</div>`; };
  return `<div class="ovgrid"><section class="card ovpre" aria-label="Vorschau und Inhalt">
      <div class="ovhead"><span class="lbl">So sieht es aus</span><span class="s">Teil anklicken zum Ausblenden</span></div>
      <div id="ovdemo" style="opacity:${on && s.raceOverlay !== false ? 1 : 0.3}"></div></section>
    <div class="ovcol">
      ${off.length ? `<section class="card" aria-label="Ausgeblendet"><div class="ovhead"><span class="lbl">Ausgeblendet</span><button type="button" class="ovall" data-act="showall">Alle zeigen</button></div><div class="ovchips">${off.map(k => `<button type="button" data-showel="${k}" title="${tabName(OV_EL[k][1])}" aria-label="${OV_EL[k][0]} wieder zeigen"><span aria-hidden="true">+</span>${OV_EL[k][0]}</button>`).join('')}</div></section>` : ''}
      <section class="card" aria-label="Platz"><div class="ovhead"><span class="lbl">Platz</span><span class="s">${s.lockPos ? 'Position gesperrt' : 'Hier ziehen oder direkt auf dem Bildschirm'}</span></div>
        <div class="ovplace" id="ovplace" style="width:${PLACE_W}px;height:${H}px">${on && s.raceOverlay !== false ? place('race', R.race, 'race', lines.map((b, i) => `<i style="width:${[90, 70, 80, 95, 85, 60, 75, 65][i]}%"></i>`).join(''), [40, 40]) : ''}${on && s.trainOverlay !== false ? place('pill', R.pill, 'pillw', '<u></u>PIT<b>WALL</b>', [74, 18]) : ''}</div>
        <div class="ovhead" style="margin-top:10px">${(S.displays || []).length > 1 ? seg('display', S.displays.map((d, i) => [i, 'Bildschirm ' + (i + 1)]), 'Bildschirm', true) : '<span></span>'}<span class="ovright">${chk('data-key="lockPos"', 'Sperren', s.lockPos)}<button type="button" class="btn" data-act="resetpos">Zurücksetzen</button></span></div>
        <div class="ovtwo">${chk('data-key="raceOverlay"', 'Renn-Overlay', s.raceOverlay !== false)}${chk('data-key="trainOverlay"', 'Trainings-Overlay', s.trainOverlay !== false)}</div></section>
      <section class="card" aria-label="Aussehen"><div class="lbl">Aussehen</div>${slider('scale', 'Größe', 70, 150, 5)}${slider('opacity', 'Deckkraft', 60, 100, 2)}<div class="ovrow"><span class="t">Höhe</span>${seg('overlayHeight', [['jetzt', 'Auto'], ['500', 'Kompakt'], ['620', 'Mittel'], ['800', 'Groß'], ['full', 'Voll']], 'Höhe')}</div></section>
      <section class="card" aria-label="Beim Fahren"><div class="lbl" style="margin-bottom:8px">Wenn du selbst fährst</div>${seg('whenDriving', [['hide', 'Ausblenden'], ['box', 'Nur in der Box'], ['show', 'Anzeigen']], 'Wenn du selbst fährst')}<div class="s" style="margin-top:6px">${{ hide: 'Die App sendet still im Hintergrund.', box: 'Verschwindet beim Rausfahren.', show: 'Wie als Spotter.' }[s.whenDriving] || ''}</div></section>
      ${fold('train', 'Trainings-Overlay', () => `${chk('data-coach="brakes"', 'Bremspunkte anzeigen', coach.brakes !== false)}<div class="ovtwo" style="${coach.brakes === false ? 'opacity:.4' : ''}">${COACH.map(([k, t]) => chk(`data-coach="${k}" ${coach.brakes === false ? 'disabled' : ''}`, t, coach[k] !== false)).join('')}</div><div class="s">Die Vergleichsrunde wählst du unter Training. Ohne Vergleichsrunde siehst du nur den kleinen Aufnahme-Hinweis.</div>`)}
      ${fold('more', 'Mehr', () => `${row('Startreiter', seg('startTab', OV_TABS, 'Startreiter'))}${chk('data-key="clickThrough"', 'Klicks gehen ins Spiel', s.clickThrough)}${chk('data-key="rememberPos"', 'Position merken', s.rememberPos)}
        <div class="lbl" style="margin-top:14px">Plan anpassen fragen</div>${row('Langsamer als Plan ab', seg('replanThreshold', [[0.5, '0,5 s'], [1, '1,0 s'], [1.5, '1,5 s'], [2, '2,0 s']], 'Langsamer als Plan ab', true))}${row('Gemessen über', seg('replanCleanLaps', [[3, '3 Laps'], [5, '5 Laps'], [8, '8 Laps']], 'Gemessen über', true))}${row('Nach Ignorieren wieder ab', seg('replanAgain', [[0.5, '+0,5 s'], [1, '+1,0 s'], [2, '+2,0 s']], 'Nach Ignorieren wieder ab', true))}`)}
    </div></div>`;
}

// ---------- Fahrer-Modus ----------
function renderDriver() {
  const modes = [['auto', 'Automatisch', 'Fährst du selbst, sendet die App still. Schaust du zu, zeigt sie das Overlay.'], ['spotter', 'Immer Spotter', 'Overlay an, sendet keine Fahrer-Daten.'], ['driver', 'Immer Fahrer', 'Kein Overlay, sendet die Daten deines Autos.']];
  return `
    <div class="card" style="display:flex;flex-direction:column;gap:12px"><div class="lbl">Was macht die App auf diesem PC?</div>
      <div class="grid3" role="radiogroup">${modes.map(([id, t, x]) => `<label class="opt ${S.settings.mode === id ? 'on' : ''}"><input type="radio" name="mode" value="${id}" data-key="mode" ${S.settings.mode === id ? 'checked' : ''} style="margin-top:3px"><span><span class="t">${t}</span><span class="s">${x}</span></span></label>`).join('')}</div>
    </div>
    <div class="card"><div class="set"><div><div class="t">Fahrerdaten aufzeichnen</div></div><label class="switch"><input type="checkbox" data-key="useRest" ${S.settings.useRest !== false ? 'checked' : ''}></label></div></div>`;
}

// ---------- Tastenkürzel ----------
const KEY_LABEL = { toggle: 'Overlay ein / aus', mouse: 'Maus ans Overlay', tab1: 'Reiter Jetzt', tab2: 'Reiter Box', tab3: 'Reiter Stintplan', tab4: 'Reiter Vorfälle', tab5: 'Reiter Toolbox', incident: 'Neuer Vorfall', driverChange: 'Fahrerwechsel' };
const KEY_GROUPS = [['Overlay', ['toggle', 'mouse']], ['Reiter', ['tab1', 'tab2', 'tab3', 'tab4', 'tab5']], ['Aktionen', ['incident', 'driverChange']]];
const KEY_DEFAULT = { toggle: 'Ctrl+Shift+P', mouse: 'Ctrl+Shift+M', tab1: 'Ctrl+Shift+1', tab2: 'Ctrl+Shift+2', tab3: 'Ctrl+Shift+3', tab4: 'Ctrl+Shift+4', tab5: '', incident: 'Ctrl+Shift+V', driverChange: 'Ctrl+Shift+F' };
// Gespeichert wird im Electron-Format (Ctrl+Shift+P), angezeigt auf Deutsch.
const keyText = acc => acc ? acc.split('+').map(k => ({ Ctrl: 'Strg', Shift: 'Umschalt', Alt: 'Alt', Space: 'Leertaste' }[k] || k)).join(' + ') : 'nicht belegt';
function startRec(id) { ui.rec = id; ui.conflict = null; ui.keyErr = null; cmd('pauseShortcuts', { on: true }); render(); document.querySelector(`[data-rec="${id}"]`)?.focus(); }
function stopRec() { ui.rec = null; cmd('pauseShortcuts', { on: false }); }
function setKey(id, acc) { set('shortcuts', { ...KEY_DEFAULT, ...S.settings.shortcuts, [id]: acc }); }
function renderKeys() {
  const sc = { ...KEY_DEFAULT, ...(S.settings.shortcuts || {}) };
  const row = id => {
    const rec = ui.rec === id, val = sc[id], changed = val !== KEY_DEFAULT[id];
    const cf = ui.conflict && ui.conflict.id === id ? ui.conflict : null;
    return `<div class="krow"><div class="kline">
      <span class="t" style="flex:1">${KEY_LABEL[id]}</span>
      ${changed && KEY_DEFAULT[id] ? `<span class="mono" style="font-size:11px;color:var(--muted)">Standard: ${keyText(KEY_DEFAULT[id])}</span>` : ''}
      <button type="button" class="kchip ${rec ? 'rec' : ''} ${val ? '' : 'empty'} ${cf ? 'bad' : ''}" data-rec="${id}" aria-label="${KEY_LABEL[id]}: ${esc(keyText(val))}. Klicken und neue Tasten drücken.">${rec ? '<span class="dot pulse" style="width:8px;height:8px;background:var(--amber)"></span>Tasten drücken …' : esc(keyText(val))}</button>
      <button type="button" class="ibtn" data-act="keyreset" data-id="${id}" aria-label="${KEY_LABEL[id]} auf Standard zurücksetzen" title="Auf Standard zurücksetzen" style="${changed ? '' : 'visibility:hidden'}"><svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 12a9 9 0 1 0 3-6.7L3 8M3 3v5h5"/></svg></button>
      <button type="button" class="ibtn" data-act="keyclear" data-id="${id}" aria-label="${KEY_LABEL[id]} entfernen" title="Kürzel entfernen" style="${val ? '' : 'visibility:hidden'}"><svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M6 6l12 12M18 6 6 18"/></svg></button>
    </div>
    ${cf ? `<div class="kmsg bad" role="alert"><span style="flex:1"><span class="mono">${esc(keyText(cf.acc))}</span> ist schon bei „${KEY_LABEL[cf.other]}“ belegt.</span><button type="button" class="btn" data-act="keyswap">Tauschen</button><button type="button" class="btn" data-act="keycancel">Abbrechen</button></div>` : ''}
    ${ui.keyErr === id ? `<div class="kmsg warn" role="alert">Mit Strg, Alt oder Umschalt kombinieren, sonst stört das Kürzel im Spiel.</div>` : ''}
    </div>`;
  };
  return KEY_GROUPS.map(([title, ids]) => `<div class="card kcard"><div class="lbl" style="padding:10px 0 2px">${title}</div>${ids.map(row).join('')}</div>`).join('');
}

// ---------- Training ----------
function renderLaps() {
  const s = S.settings, share = s.shareBest || 'ask', keep = s.keepLaps || 20;
  if (!ui.store) { ui.store = {}; cmd('lapStore').then(r => { if (r?.ok) { ui.store = r; render(); } }); }
  const st = ui.store, mb = n => (n / 1048576).toFixed(n < 10485760 ? 1 : 0).replace('.', ',') + ' MB';
  const seg = (key, cur, opts, label, num) => `<div class="trseg ovseg" role="group" aria-label="${label}" style="flex:none">${opts.map(([v, t]) => `<button type="button" class="${cur === v ? 'on' : ''}" aria-pressed="${cur === v}" data-pick="${key}" data-v="${v}" ${num ? 'data-num="1"' : ''}>${t}</button>`).join('')}</div>`;
  const text = { off: 'Du teilst Runden nur von Hand.', ask: 'Nach einer neuen Bestzeit fragt die App, wenn du in der Box stehst.', always: 'Jede neue gültige Bestzeit ersetzt deine alte geteilte Runde.' }[share];
  const setup = share === 'off' ? 'Nur zusammen mit dem automatischen Teilen.' : s.shareBestSetup ? 'Das Team kann dein Setup zu dieser Runde herunterladen.' : 'Dein Setup bleibt bei dir.';
  return `
    <div class="card"><div class="lbl" style="margin-bottom:4px">Mit dem Team</div>
      <div class="set"><div><div class="t">Neue Bestzeit mit dem Team teilen</div><div class="s">${text}</div></div>${seg('shareBest', share, [['off', 'Aus'], ['ask', 'Nachfragen'], ['always', 'Immer']], 'Neue Bestzeit mit dem Team teilen')}</div>
      <div class="set" style="padding-left:18px;${share === 'off' ? 'opacity:.45' : ''}"><div><div class="t">Setup mitteilen</div><div class="s">${setup}</div></div><label class="switch"><input type="checkbox" data-key="shareBestSetup" aria-label="Setup mitteilen" ${s.shareBestSetup ? 'checked' : ''} ${share === 'off' ? 'disabled' : ''}></label></div>
      <div class="set"><div><div class="t">Hinweis bei neuer Team-Bestzeit</div><div class="s">Nur für Strecken und Autos, die du selbst gefahren bist.</div></div>${seg('teamHint', s.teamHint || 'game', [['off', 'Aus'], ['app', 'Nur App'], ['game', 'App und Spiel']], 'Hinweis bei neuer Team-Bestzeit')}</div>
    </div>
    <div class="card"><div class="lbl" style="margin-bottom:4px">Speicher</div>
      <div class="set"><div><div class="t">Gespeicherte Runden je Strecke und Auto</div><div class="s">Bestzeiten, die letzte Session und Runden mit ★ bleiben immer.</div></div>${seg('keepLaps', keep, [20, 50, 100, 200].map(n => [n, n]), 'Gespeicherte Runden je Strecke und Auto', true)}</div>
      <div style="padding-top:10px;min-height:18px;font-size:12px;color:var(--muted)" role="status">${st.ok ? `Belegt: ${st.laps} ${st.laps === 1 ? 'Runde' : 'Runden'}, ${mb(st.bytes)}.${st.drop ? ` <span style="color:var(--amber)">Nach der nächsten Runde ${st.drop === 1 ? 'wird 1 alte Runde' : `werden ${st.drop} alte Runden`} gelöscht.</span>` : ''}` : ''}</div>
    </div>`;
}

// ---------- Allgemein ----------
function renderGeneral() {
  const s = S.settings;
  const chk = (key, val) => `<label class="switch"><input type="checkbox" data-key="${key}" ${val ? 'checked' : ''}></label>`;
  const name = S.user ? (S.user.name || S.user.email || '') : '';
  return `
    <div class="card"><div class="lbl" style="margin-bottom:4px">App</div>
      <div class="set"><div class="t">Mit Windows starten</div>${chk('autostart', s.autostart)}</div>
      <div class="set"><div class="t">Beim Schließen im Infobereich bleiben</div>${chk('tray', s.tray)}</div>
      <div class="set"><div class="t">Updates automatisch laden</div>${chk('autoUpdate', s.autoUpdate)}</div>
      <div class="set"><div class="t">Version <span class="mono" style="color:var(--muted);font-weight:400;margin-left:6px">${esc(S.version || '')}</span></div>${S.update ? `<button type="button" class="btn upd" data-act="update">${ICON.update}Update ${esc(S.update)} · Neu starten</button>` : ''}</div>
    </div>
    <div class="card"><div class="lbl" style="margin-bottom:4px">Konto</div>
      <div class="set"><div style="display:flex;align-items:center;gap:12px;min-width:0"><div class="avatar">${esc((name || '?')[0].toUpperCase())}</div><div style="min-width:0"><div class="t ell">${esc(name)}</div><div class="s">${S.team ? esc(S.team.name || '') : 'angemeldet'}</div></div></div>
        <div style="display:flex;gap:12px"><button type="button" class="btn" data-act="pitwall">Pitwall öffnen</button><button type="button" class="btn" data-act="signout">Abmelden</button></div></div>
    </div>
    <div style="display:flex"><div style="flex:1"></div><button type="button" class="btn danger" data-act="quit">App beenden</button></div>`;
}

// ---------- Einstellungen (Reiter) ----------
function renderSettings() {
  const t = ui.sTab;
  const right = t === 'overlay' ? `<label class="switch"><input type="checkbox" data-key="preview" ${S.settings.preview ? 'checked' : ''}>Vorschau auf dem Bildschirm</label><label class="switch"><input type="checkbox" data-act="overlayon" ${S.overlayOn ? 'checked' : ''}>Alle Overlays</label>`
    : t === 'keys' ? '<button type="button" class="btn" data-act="keyresetall">Alle zurücksetzen</button>' : '';
  const tabs = `<div class="stabs" role="tablist" aria-label="Einstellungen">${STABS.map(([id, l]) => `<button type="button" role="tab" class="stab ${t === id ? 'on' : ''}" aria-selected="${t === id}" data-go="${id}">${l}</button>`).join('')}</div>`;
  return `<div style="display:flex;align-items:center;gap:14px"><h1>Einstellungen</h1><div style="flex:1"></div>${right}</div>${tabs}
    ${{ overlay: renderOverlay, laps: renderLaps, keys: renderKeys, driver: renderDriver, general: renderGeneral }[t]()}`;
}

// ---------- Ereignisse ----------
document.addEventListener('click', async e => {
  const g = e.target.closest('[data-go]');
  if (g) return go(g.dataset.go);
  const r = e.target.closest('[data-rec]');
  if (r) { if (ui.rec === r.dataset.rec) { stopRec(); render(); } else startRec(r.dataset.rec); return; }
  const p = e.target.closest('[data-pick]');
  if (p?.dataset.pick === 'keepLaps') ui.store = null;
  if (p) return set(p.dataset.pick, p.dataset.num ? Number(p.dataset.v) : p.dataset.v);
  const f = e.target.closest('[data-fold]');
  if (f) { ui.fold[f.dataset.fold] = !ui.fold[f.dataset.fold]; return render(); }
  const b = e.target.closest('[data-showel]');
  if (b) return setEl(b.dataset.showel, true);
  const t = e.target.closest('[data-act]');
  if (!t) return;
  switch (t.dataset.act) {
    case 'check': ui.check = await cmd('checks'); ui.checkKey++; render(); break;
    case 'closecheck': ui.check = null; render(); break;
    case 'showall': set('blocks', {}); break;
    case 'resetpos': cmd('resetPos'); break;
    case 'rejectcar': cmd('rejectCar'); break;
    case 'keyreset': ui.conflict = null; ui.keyErr = null; setKey(t.dataset.id, KEY_DEFAULT[t.dataset.id]); break;
    case 'keyclear': ui.conflict = null; ui.keyErr = null; setKey(t.dataset.id, ''); break;
    case 'keyresetall': ui.conflict = null; ui.keyErr = null; set('shortcuts', { ...KEY_DEFAULT }); break;
    case 'keycancel': ui.conflict = null; render(); break;
    case 'keyswap': {
      const c = ui.conflict; ui.conflict = null;
      const sc = { ...KEY_DEFAULT, ...S.settings.shortcuts };
      set('shortcuts', { ...sc, [c.id]: c.acc, [c.other]: sc[c.id] }); break;
    }
    case 'update': t.disabled = true; cmd('installUpdate'); break;
    case 'pitwall': cmd('openPitwall'); break;
    case 'signout': cmd('signOut'); break;
    case 'quit': cmd('quit'); break;
  }
});
document.addEventListener('change', e => {
  const t = e.target;
  if (t.dataset.act === 'race') { cmd('selectRace', { teamId: t.value || null }); return; }
  if (t.dataset.act === 'overlayon') { cmd('setOverlayOn', { on: t.checked }); return; }
  if (t.dataset.coach) { set('coach', { ...S.settings.coach, [t.dataset.coach]: t.checked }); return; }
  const k = t.dataset.key;
  if (!k) return;
  if (k === 'carNumber') { set('carNumber', t.value.replace(/[^0-9]/g, '')); return; }
  const v = t.type === 'checkbox' ? t.checked : t.dataset.num ? Number(t.value) : t.value;
  set(k, v);
});
document.addEventListener('input', e => { const t = e.target; if (t.type === 'range') { t.nextElementSibling.textContent = t.value + ' %'; set(t.dataset.key, Number(t.value)); } });
// Während man einen Regler oder ein Fenster in der Platz-Vorschau zieht, nicht neu zeichnen.
document.addEventListener('pointerdown', e => {
  if (e.target.type === 'range') ui.hold = true;
  const win = e.target.closest('[data-win]');
  if (!win || e.button || S.settings.lockPos) return;
  e.preventDefault(); ui.hold = true;
  const box = win.parentElement, x0 = e.clientX, y0 = e.clientY, l = win.offsetLeft, t = win.offsetTop;
  const move = ev => { win.style.left = Math.max(0, Math.min(box.clientWidth - win.offsetWidth, l + ev.clientX - x0)) + 'px'; win.style.top = Math.max(0, Math.min(box.clientHeight - win.offsetHeight, t + ev.clientY - y0)) + 'px'; };
  const up = () => {
    window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up);
    if (win.offsetLeft === l && win.offsetTop === t) return;
    // Kleine Fenster sind hier größer gezeichnet als in echt: über die Mitte umrechnen.
    const r = S.rects[win.dataset.win];
    cmd('moveOverlay', { win: win.dataset.win, x: Math.max(0, Math.min(1 - r.w, (win.offsetLeft + win.offsetWidth / 2) / box.clientWidth - r.w / 2)), y: Math.max(0, Math.min(1 - r.h, win.offsetTop / box.clientHeight)) });
  };
  window.addEventListener('pointermove', move); window.addEventListener('pointerup', up);
});
window.addEventListener('pointerup', () => { if (ui.hold) { ui.hold = false; setTimeout(render, 0); } });
document.addEventListener('keydown', e => {
  if (e.key === 'Enter' && e.target.dataset && e.target.dataset.key === 'carNumber') e.target.blur();
  if (ui.rec) {
    e.preventDefault();
    const id = ui.rec;
    if (e.key === 'Escape') { stopRec(); return render(); }
    if (['Control', 'Shift', 'Alt', 'Meta', 'AltGraph'].includes(e.key)) return;
    const mods = [e.ctrlKey && 'Ctrl', e.altKey && 'Alt', e.shiftKey && 'Shift'].filter(Boolean);
    // Taste über e.code, damit Umschalt+1 nicht als „!“ gespeichert wird.
    const c = e.code || '';
    const key = c.startsWith('Key') ? c.slice(3) : c.startsWith('Digit') ? c.slice(5) : c.startsWith('Numpad') && /\d$/.test(c) ? 'num' + c.slice(6) : /^F\d+$/.test(c) ? c : e.key === ' ' ? 'Space' : e.key.length === 1 ? e.key.toUpperCase() : e.key;
    stopRec();
    if (!mods.length) { ui.keyErr = id; return render(); }
    const acc = [...mods, key].join('+');
    const sc = { ...KEY_DEFAULT, ...S.settings.shortcuts };
    const other = Object.keys(sc).find(k => k !== id && sc[k] && sc[k].toLowerCase() === acc.toLowerCase());
    if (other) { ui.conflict = { id, other, acc }; return render(); }
    ui.keyErr = null; setKey(id, acc);
  } else if ((e.key === 'Enter' || e.key === ' ') && e.target.dataset && e.target.dataset.rec) { e.preventDefault(); startRec(e.target.dataset.rec); }
});
document.addEventListener('focusout', e => {
  if (e.target.dataset && e.target.dataset.key === 'carNumber') setTimeout(render, 0);
  // Aufnahme abbrechen, wenn man woandershin klickt oder tabbt.
  if (ui.rec && e.target.dataset && e.target.dataset.rec && e.relatedTarget && !e.relatedTarget.dataset.rec) { stopRec(); setTimeout(render, 0); }
});
document.addEventListener('submit', async e => {
  e.preventDefault();
  const email = document.getElementById('em')?.value || '', password = document.getElementById('pw')?.value || '';
  ui.busy = true; ui.loginErr = ''; document.activeElement?.blur();
  const r = await cmd('signIn', { email, password });
  ui.busy = false;
  if (!r.ok) ui.loginErr = r.error === 'Invalid login credentials' ? 'E-Mail oder Passwort falsch' : r.error;
  render();
});
cmd('setSection', { section: ui.section });
