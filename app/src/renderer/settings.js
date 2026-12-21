// Einstellungsfenster: Status, Training, Einstellungen (Overlay, Tastenkürzel, Fahrer-Modus, Allgemein).
const cmd = (name, args) => window.spotter.cmd(name, args);
let S = null;
const ui = { section: 'status', sTab: 'overlay', check: null, conflict: null, keyErr: null, checkKey: 0, loginErr: '', busy: false, rec: null, delArm: null, tTab: 'mine', team: null, teamTrack: null, selA: null, selB: null, cache: {}, loading: {}, shareBusy: null, tErr: '' };
const $nav = document.getElementById('nav');
const $main = document.getElementById('main');

window.spotter.onState(s => { S = s; if (!busyTyping()) render(); });
window.spotter.onAction(a => { if (a.type === 'section') go(a.section === 'start' ? 'status' : a.section); });

function busyTyping() { const a = document.activeElement; return a && (a.tagName === 'SELECT' || (a.tagName === 'INPUT' && a.type !== 'checkbox' && a.type !== 'radio' && a.type !== 'range')); }
function set(key, value) { cmd('setSetting', { key, value }); }
// Einstellungen hat Reiter; die alten Bereichsnamen (overlay, keys, driver, general) öffnen den passenden Reiter.
const STABS = [['overlay', 'Overlay'], ['keys', 'Tastenkürzel'], ['driver', 'Fahrer-Modus'], ['general', 'Allgemein']];
function go(section) {
  if (STABS.some(([id]) => id === section)) { ui.sTab = section; section = 'settings'; }
  if (ui.rec) stopRec();
  ui.section = section; ui.check = null; ui.conflict = null; ui.keyErr = null;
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
    ${SECTIONS.map(([id, l]) => `<button type="button" class="nav ${ui.section === id ? 'on' : ''}" data-go="${id}" ${ui.section === id ? 'aria-current="page"' : ''}><svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${NAV_ICON[id]}</svg><span style="flex:1">${l}</span><span class="dot" style="width:8px;height:8px;background:${dot[id] || 'transparent'}"></span></button>`).join('')}
    ${S.user ? `<div class="me"><div class="avatar">${esc((S.user.name || S.user.email || '?')[0].toUpperCase())}</div><div style="min-width:0"><div style="font-size:13px;font-weight:600" class="ell">${esc(S.user.name || S.user.email)}</div><div style="font-size:12px;color:var(--muted)">${S.team ? esc(S.team.name || '') : 'angemeldet'}</div></div></div>` : ''}`;
  if (!S.user) { $main.innerHTML = renderLogin(); return; }
  // Die Prüfliste bleibt beim Neuzeichnen bestehen, damit ihre Animation nicht neu startet.
  const panel = $main.querySelector('.checkpanel');
  $main.innerHTML = `<div class="stack">${{ status: renderStatus, training: renderTraining, settings: renderSettings }[ui.section]()}</div>`;
  const slot = $main.querySelector('.checkpanel');
  if (panel && slot && panel.dataset.k === slot.dataset.k) slot.replaceWith(panel);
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
function renderOverlay() {
  const s = S.settings;
  const radio = (key, opts) => `<div class="grid3" role="radiogroup">${opts.map(([v, t, sub]) => `<label class="opt ${s[key] === v ? 'on' : ''}"><input type="radio" name="${key}" value="${v}" data-key="${key}" ${s[key] === v ? 'checked' : ''} style="margin-top:3px"><span><span class="t">${t}</span>${sub ? `<span class="s">${sub}</span>` : ''}</span></label>`).join('')}</div>`;
  const sel = (key, opts, num) => `<select data-key="${key}" ${num ? 'data-num="1"' : ''}>${opts.map(([v, l]) => `<option value="${v}" ${String(s[key]) === String(v) ? 'selected' : ''}>${l}</option>`).join('')}</select>`;
  const chk = (key, label, val) => `<label class="switch"><input type="checkbox" data-key="${key}" ${val ? 'checked' : ''}>${label}</label>`;
  const blocks = [['live', 'Live-Leiste Fahrer und Spotter'], ['driver', 'Fahrer, Stint, Platz in der Klasse'], ['laps', 'Laps im Stint und im Rennen'], ['tank', 'VE, Tank, Schaden, Box in'], ['tyres', 'Reifen'], ['hint', 'Hinweis Plan anpassen'], ['feed', 'Erkannt'], ['next', 'Als Nächstes']];
  return `
    <div class="card"><div class="lbl" style="margin-bottom:10px">Wenn du selbst fährst</div>
      ${radio('whenDriving', [['hide', 'Overlay ausblenden', 'Die App sendet still im Hintergrund.'], ['box', 'Nur in der Box zeigen', 'Verschwindet beim Rausfahren.'], ['show', 'Overlay zeigen', 'Wie als Spotter.']])}</div>
    <div class="cols"><div>
    <div class="card"><div class="lbl" style="margin-bottom:4px">Platz und Aussehen</div>
      <div class="set"><div class="t">Position</div><div style="display:flex;align-items:center;gap:16px;flex-wrap:wrap;justify-content:flex-end">${chk('rememberPos', 'merken', s.rememberPos)}${chk('lockPos', 'sperren', s.lockPos)}<button type="button" class="btn" data-act="resetpos" style="white-space:nowrap">Zurücksetzen</button></div></div>
      <div class="set"><div class="t">Höhe</div>${sel('overlayHeight', [['jetzt', 'Automatisch'], ['500', 'Kompakt'], ['620', 'Mittel'], ['800', 'Groß'], ['full', 'Volle Bildschirmhöhe']])}</div>
      <div class="set"><div class="t">Skalierung</div><div style="display:flex;align-items:center;gap:10px"><input type="range" min="70" max="150" step="5" value="${s.scale}" data-key="scale" data-num="1" aria-label="Skalierung" style="width:200px"><span class="mono" style="width:44px">${s.scale} %</span></div></div>
      <div class="set"><div class="t">Deckkraft</div><div style="display:flex;align-items:center;gap:10px"><input type="range" min="60" max="100" step="2" value="${s.opacity}" data-key="opacity" data-num="1" aria-label="Deckkraft" style="width:200px"><span class="mono" style="width:44px">${s.opacity} %</span></div></div>
      <div class="set"><div class="t">Bildschirm</div>${sel('display', (S.displays || [{ id: 0, label: 'Hauptbildschirm' }]).map((d, i) => [i, d.label || 'Bildschirm ' + (i + 1)]), true)}</div>
      <div class="set"><div class="t">Startreiter</div>${sel('startTab', [['jetzt', 'Jetzt'], ['box', 'Box'], ['plan', 'Stintplan'], ['vorfaelle', 'Vorfälle'], ['toolbox', 'Toolbox']])}</div>
      <div class="set"><div class="t">Klicks gehen ins Spiel</div>${chk('clickThrough', '', s.clickThrough)}</div>
    </div>
    </div><div class="stack" style="gap:18px">
    <div class="card"><div class="lbl" style="margin-bottom:8px">Reiter „Jetzt“</div>
      <div style="display:grid;grid-template-columns:1fr;gap:12px">${blocks.map(([k, l]) => `<label class="switch"><input type="checkbox" data-block="${k}" ${(s.blocks || {})[k] !== false ? 'checked' : ''}>${l}</label>`).join('')}</div></div>
    <div class="card"><div class="lbl" style="margin-bottom:4px">Plan anpassen fragen</div>
      <div class="set"><div class="t">Langsamer als Plan ab</div>${sel('replanThreshold', [[0.5, '0,5 s pro Lap'], [1, '1,0 s pro Lap'], [1.5, '1,5 s pro Lap'], [2, '2,0 s pro Lap']], true)}</div>
      <div class="set"><div class="t">Gemessen über</div>${sel('replanCleanLaps', [[3, '3 Laps'], [5, '5 Laps'], [8, '8 Laps']], true)}</div>
      <div class="set"><div class="t">Nach Ignorieren wieder ab</div>${sel('replanAgain', [[0.5, '+0,5 s mehr'], [1, '+1,0 s mehr'], [2, '+2,0 s mehr']], true)}</div>
    </div></div></div>`;
}

// ---------- Fahrer-Modus ----------
function renderDriver() {
  const modes = [['auto', 'Automatisch', 'Fährst du selbst, sendet die App still. Schaust du zu, zeigt sie das Overlay.'], ['spotter', 'Immer Spotter', 'Overlay an, sendet keine Fahrer-Daten.'], ['driver', 'Immer Fahrer', 'Kein Overlay, sendet die Daten deines Autos.']];
  return `
    <div class="card" style="display:flex;flex-direction:column;gap:12px"><div class="lbl">Was macht die App auf diesem PC?</div>
      <div class="grid3" role="radiogroup">${modes.map(([id, t, x]) => `<label class="opt ${S.settings.mode === id ? 'on' : ''}"><input type="radio" name="mode" value="${id}" data-key="mode" ${S.settings.mode === id ? 'checked' : ''} style="margin-top:3px"><span><span class="t">${t}</span><span class="s">${x}</span></span></label>`).join('')}</div>
    </div>
    <div class="card"><div class="set"><div><div class="t">LMU-Seite (127.0.0.1:6397) mitlesen</div><div class="s">Startnummer, Kamera-Auto, VE</div></div><label class="switch"><input type="checkbox" data-key="useRest" ${S.settings.useRest !== false ? 'checked' : ''}></label></div></div>`;
}

// ---------- Training ----------
function lapTime(t) { if (!(t > 0)) return '–'; const m = Math.floor(t / 60), r = t - m * 60; return m + ':' + r.toFixed(3).padStart(6, '0').replace('.', ','); }
function secT(t) { return t > 0 ? t.toFixed(3).replace('.', ',') : '–'; }
function renderTraining() {
  const T = S.training || { laps: [], check: [] };
  const st = T.status;
  const chips = {
    rec: ['var(--green)', 'rgba(34,197,94,.12)', 'zeichnet auf', true],
    pause: ['var(--muted)', 'var(--panel2)', 'pausiert', false],
    wait: ['var(--amber)', 'rgba(255,176,32,.12)', 'wartet auf LMU', false],
  };
  const kindName = { training: 'Training', quali: 'Quali', race: 'Rennen' };
  const c = chips[st] || ['var(--muted)', 'var(--panel2)', T.kind === 'training' ? 'nicht im Auto' : T.kind ? kindName[T.kind] + ' · keine Aufnahme' : 'kein Training', false];
  const chip = `<span class="livechip" style="color:${c[0]};background:${c[1]}"><span class="dot ${c[3] ? 'pulse' : ''}" style="width:8px;height:8px;background:${c[0]}"></span>${c[2]}</span>`;
  const L = T.live;
  const bar = (label, pct, color, val) => `<div style="display:grid;grid-template-columns:70px minmax(0,1fr) 52px;gap:12px;align-items:center"><span class="lbl">${label}</span><div style="height:8px;border-radius:4px;background:var(--panel2)"><div style="height:8px;border-radius:4px;background:${color};width:${Math.max(0, Math.min(100, pct))}%"></div></div><span class="mono" style="text-align:right">${val}</span></div>`;
  const steerBar = s => `<div style="display:grid;grid-template-columns:70px minmax(0,1fr) 52px;gap:12px;align-items:center"><span class="lbl">Lenkung</span><div style="position:relative;height:8px;border-radius:4px;background:var(--panel2)"><div style="position:absolute;top:0;height:8px;border-radius:4px;background:var(--blue);left:${50 + Math.min(0, s) * 50}%;width:${Math.abs(s) * 50}%"></div></div><span class="mono" style="text-align:right">${Math.round(s * 100)}%</span></div>`;
  const where = T.track ? T.laps.filter(l => l.track === T.track && (!T.vehicle || l.vehicle === T.vehicle)) : T.laps;
  const laps = [...where].sort((a, b) => (b.valid - a.valid) || (a.time - b.time));
  const best = laps.find(l => l.valid);
  const tankChip = l => `<span class="mono" style="font-size:11px;font-weight:700;border-radius:6px;padding:3px 8px;${l.tank === 'Quali' ? 'color:#93B4E8;background:rgba(110,159,219,.16)' : l.tank === 'Voll' ? 'color:#F2B866;background:rgba(255,176,32,.14)' : 'color:var(--text);background:var(--panel2)'}">${l.tank} · ${l.tankPct} %</span>`;
  const cols = '40px 88px 60px 60px 60px 44px 108px minmax(0,1fr) 176px';
  const head = `<div style="display:flex;align-items:center;gap:14px"><h1>Training</h1>${chip}<div style="flex:1"></div>
      <div class="seg" role="tablist" style="display:flex;gap:12px">${[['mine', 'Meine Runden'], ['team', 'Team-Runden']].map(([k, l]) => `<button type="button" role="tab" class="btn ${ui.tTab === k ? 'primary' : ''}" aria-selected="${ui.tTab === k}" data-act="ttab" data-id="${k}">${l}</button>`).join('')}</div></div>`;
  if (ui.tTab === 'team') return head + renderTeamLaps(T);
  return head + `
    <div class="card" style="display:flex;align-items:center;gap:32px">
      <div><div class="lbl">Strecke</div><div style="font-size:15px;font-weight:600;margin-top:6px">${esc(T.track || '–')}</div></div>
      <div><div class="lbl">Fahrzeug</div><div style="font-size:15px;font-weight:600;margin-top:6px">${esc(T.vehicle || '–')}</div></div>
      <div><div class="lbl">Sitzung</div><div style="font-size:15px;font-weight:600;margin-top:6px">${esc(kindName[T.kind] || '–')}</div></div>
      <div style="flex:1"></div>
      <label class="switch"><input type="checkbox" data-key="trainingRecord" ${S.settings.trainingRecord !== false ? 'checked' : ''}>Im Training automatisch aufzeichnen</label>
    </div>
      <div class="card" style="display:flex;flex-direction:column;gap:14px">
        <div style="display:flex;align-items:baseline;gap:14px"><span class="lbl" style="flex:1">${L ? 'Lap ' + L.lap : 'Live'}</span><span class="mono" style="font-size:12px;color:${T.check.length && T.check.every(x => x.ok) ? 'var(--green)' : 'var(--muted)'}" title="${esc(T.check.filter(x => !x.ok).map(x => x.label).join(', '))}">${T.check.filter(x => x.ok).length} von ${T.check.length} Werten erfasst</span><span class="mono" style="color:var(--muted)">${T.rate ? T.rate + ' Werte/s' : ''}</span></div>
        <div style="display:flex;align-items:baseline;flex-wrap:wrap;gap:6px 14px">
          <span class="mono" style="font-size:28px;font-weight:700">${L ? lapTime(L.lapTime) : '–:––,–––'}</span>
          ${L && L.best ? `<span class="mono" style="color:var(--violet)">${lapTime(L.best)}</span>` : ''}
          <div style="flex:1"></div>
          <span style="display:flex;align-items:baseline;gap:6px;white-space:nowrap"><span class="mono" style="font-size:20px;font-weight:700">${L ? L.speed : '–'}</span><span class="lbl">km/h</span>
          <span class="mono" style="font-size:20px;font-weight:700;margin-left:8px">${L ? (L.gear < 0 ? 'R' : L.gear === 0 ? 'N' : L.gear) : '–'}</span><span class="lbl">Gang</span></span>
        </div>
        ${bar('Gas', L ? L.gas : 0, 'var(--green)', L ? L.gas + '%' : '–')}
        ${bar('Bremse', L ? L.brake : 0, 'var(--red)', L ? L.brake + '%' : '–')}
        ${steerBar(L ? L.steer : 0)}
      </div>
    <div class="card" style="padding:0;overflow:hidden">
      <div role="row" style="display:grid;grid-template-columns:${cols};gap:10px;align-items:center;min-height:38px;padding:0 16px;background:var(--panel2)">${['Lap', 'Zeit', 'S1', 'S2', 'S3', 'Top', 'Tank', 'Gültig'].map(h => `<span role="columnheader" class="lbl">${h}</span>`).join('')}<span></span></div>
      ${laps.length ? laps.map(l => `<div role="row" style="display:grid;grid-template-columns:${cols};gap:10px;align-items:center;min-height:48px;padding:0 16px;border-top:1px solid var(--line);font-size:13px">
        <span class="mono">${l.lap}</span><span class="mono" style="font-weight:700;color:${l === best ? 'var(--violet)' : l.valid ? 'var(--text)' : 'var(--muted)'}">${lapTime(l.time)}</span>
        <span class="mono">${secT(l.s1)}</span><span class="mono">${secT(l.s2)}</span><span class="mono">${secT(l.s3)}</span><span class="mono">${l.top}</span>
        <span>${tankChip(l)}</span><span style="color:${l.valid ? 'var(--green)' : 'var(--amber)'}">${l.valid ? 'ja' : esc(l.reason || 'nein')}</span>
        <span style="display:flex;justify-content:flex-end;gap:8px">${l.valid ? `<button type="button" class="btn ${l.shared ? '' : 'primary'}" data-act="${l.shared ? 'unshare' : 'share'}" data-id="${esc(l.id)}" ${ui.shareBusy === l.id ? 'disabled' : ''} style="min-height:36px;padding:0 14px;${l.shared ? 'color:var(--green)' : ''}">${ui.shareBusy === l.id ? '…' : l.shared ? 'Geteilt' : 'Teilen'}</button>` : ''}<button type="button" class="btn ${ui.delArm === l.id ? 'danger' : ''}" data-act="dellap" data-id="${esc(l.id)}" aria-label="Lap ${l.lap} löschen" style="min-height:36px;padding:0 12px">${ui.delArm === l.id ? 'Löschen?' : '<svg aria-hidden="true" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 6h18M8 6V4h8v2M6 6l1 14h10l1-14"/></svg>'}</button></span>
      </div>`).join('') : `<div style="min-height:56px;display:flex;align-items:center;padding:0 16px;color:var(--muted);border-top:1px solid var(--line)">–</div>`}
    </div>`;
}

// ---------- Training: Team-Runden ----------
function teamList(T) {
  const track = ui.teamTrack;
  const mine = (T.laps || []).filter(l => l.valid && l.track === track).sort((a, b) => a.time - b.time)[0];
  const list = (ui.team || []).map(l => ({ key: 'T:' + l.file_path, path: l.file_path, name: l.driver_name || '–', time: Number(l.lap_time), tank: l.tank, tankPct: l.tank_pct, vehicle: l.vehicle, s1: l.s1, s2: l.s2, s3: l.s3, own: S.user && l.user_id === S.user.id }));
  if (mine && !list.some(x => x.own && x.path.endsWith('/' + mine.id + '.json.gz'))) list.push({ key: 'L:' + mine.id, local: mine.id, name: (S.user && S.user.name) || 'Ich', time: mine.time, tank: mine.tank, tankPct: mine.tankPct, vehicle: mine.vehicle, s1: mine.s1, s2: mine.s2, s3: mine.s3, own: true, unshared: true });
  return list.sort((a, b) => a.time - b.time);
}
function ensureTeam(T) {
  const tracks = [...new Set([T.track, ...(T.laps || []).map(l => l.track)].filter(Boolean))];
  if (!ui.teamTrack) ui.teamTrack = tracks[0] || null;
  if (ui.team === null && !ui.loading.team) {
    ui.loading.team = true;
    cmd('teamLaps', { track: ui.teamTrack }).then(r => { ui.team = (r && r.laps) || []; ui.loading.team = false; render(); });
  }
  return tracks;
}
function ensureLap(x) {
  if (!x || ui.cache[x.key] || ui.loading[x.key]) return;
  ui.loading[x.key] = true;
  cmd('lapData', x.local ? { local: x.local } : { path: x.path }).then(r => { ui.loading[x.key] = false; if (r && r.ok) { ui.cache[x.key] = r.channels; render(); } else { ui.tErr = 'Lap konnte nicht geladen werden'; render(); } });
}
const spdColor = (v, lo, hi) => { const f = Math.max(0, Math.min(1, (v - lo) / Math.max(1, hi - lo))); const h = f * 120; return `hsl(${h},75%,52%)`; };
function interpAt(c, key, d) {
  const D = c.d; let lo = 0, hi = D.length - 1;
  if (d <= D[0]) return c[key][0]; if (d >= D[hi]) return c[key][hi];
  while (hi - lo > 1) { const m = (lo + hi) >> 1; if (D[m] < d) lo = m; else hi = m; }
  const f = (d - D[lo]) / ((D[hi] - D[lo]) || 1); return c[key][lo] + (c[key][hi] - c[key][lo]) * f;
}
function renderTeamLaps(T) {
  const tracks = ensureTeam(T);
  const list = teamList(T);
  if (!ui.selA || !list.some(x => x.key === ui.selA)) ui.selA = (list.find(x => x.own) || list[0] || {}).key || null;
  if (ui.selB && !list.some(x => x.key === ui.selB)) ui.selB = null;
  const A = list.find(x => x.key === ui.selA), B = list.find(x => x.key === ui.selB);
  ensureLap(A); ensureLap(B);
  const best = list[0];
  const rows = list.length ? list.map(x => {
    const role = x.key === ui.selA ? 'A' : x.key === ui.selB ? 'B' : '';
    return `<button type="button" class="tl-item" data-act="pickb" data-id="${esc(x.key)}" aria-pressed="${!!role}" style="display:grid;grid-template-columns:24px minmax(0,1fr) auto;gap:10px;align-items:center;width:100%;min-height:52px;padding:6px 12px;border-radius:10px;border:1px solid ${role === 'A' ? 'var(--green)' : role === 'B' ? 'var(--violet)' : 'var(--line)'};background:var(--panel2);text-align:left;color:var(--text)">
      <span class="mono" style="font-weight:700;color:${role === 'A' ? 'var(--green)' : 'var(--violet)'}">${role}</span>
      <span style="min-width:0"><span class="ell" style="display:block;font-weight:600">${esc(x.name)}${x.unshared ? ' <span style="color:var(--muted);font-weight:400">· lokal</span>' : ''}</span><span class="ell" style="display:block;font-size:11px;color:var(--muted)">${esc(x.vehicle || '')} · ${esc(x.tank || '')} ${x.tankPct != null ? x.tankPct + ' %' : ''}</span></span>
      <span class="mono" style="font-weight:700;color:${x === best ? 'var(--violet)' : 'var(--text)'}">${lapTime(x.time)}</span></button>`;
  }).join('') : `<div style="color:var(--muted);padding:12px">–</div>`;
  const ca = A && ui.cache[A.key], cb = B && ui.cache[B.key];
  const W = 640, H = 300, TW = 640, TH = 88;
  let map = '', traces = '', info = '';
  if (ca) {
    const pts = [ca, cb].filter(Boolean);
    const xs = pts.flatMap(c => c.x), zs = pts.flatMap(c => c.z);
    const x0 = Math.min(...xs), x1 = Math.max(...xs), z0 = Math.min(...zs), z1 = Math.max(...zs);
    const sc = Math.min((W - 30) / ((x1 - x0) || 1), (H - 30) / ((z1 - z0) || 1));
    const ox = (W - (x1 - x0) * sc) / 2, oz = (H - (z1 - z0) * sc) / 2;
    const P = (c, i) => [(c.x[i] - x0) * sc + ox, (c.z[i] - z0) * sc + oz];
    const vlo = Math.min(...ca.v), vhi = Math.max(...ca.v);
    const segs = []; const n = ca.x.length, step = Math.max(1, Math.floor(n / 220));
    for (let i = 0; i + step < n; i += step) { const [a1, a2] = P(ca, i), [b1, b2] = P(ca, i + step); segs.push(`<line x1="${a1.toFixed(1)}" y1="${a2.toFixed(1)}" x2="${b1.toFixed(1)}" y2="${b2.toFixed(1)}" stroke="${spdColor(ca.v[i], vlo, vhi)}"/>`); }
    const line = c => c.x.map((_, i) => P(c, i).map(v => v.toFixed(1)).join(',')).join(' ');
    map = `<svg id="tmap" viewBox="0 0 ${W} ${H}" width="100%" height="${H}" role="img" aria-label="Streckenkarte mit Racelinie">
      <polyline points="${line(ca)}" fill="none" stroke="#3a3f48" stroke-width="14" stroke-linejoin="round" stroke-linecap="round"/>
      <g stroke-width="3.5" stroke-linecap="round">${segs.join('')}</g>
      ${cb ? `<polyline points="${line(cb)}" fill="none" stroke="var(--violet)" stroke-width="2" stroke-dasharray="5 4"/>` : ''}
      <circle id="mA" r="7" fill="var(--green)" stroke="#111" stroke-width="2" cx="${P(ca, 0)[0]}" cy="${P(ca, 0)[1]}"/>
      ${cb ? `<circle id="mB" r="6" fill="var(--violet)" stroke="#111" stroke-width="2" cx="${P(cb, 0)[0]}" cy="${P(cb, 0)[1]}"/>` : ''}</svg>`;
    ui.geo = { P, ca, cb };
    const dMax = ca.d[ca.d.length - 1] || 1;
    const X = d => (d / dMax * TW).toFixed(1);
    const path = (c, key, lo, hi, h) => c.d.map((d, i) => `${i ? 'L' : 'M'}${X(d)},${(h - (c[key][i] - lo) / ((hi - lo) || 1) * (h - 6) - 3).toFixed(1)}`).join('');
    const vmax = Math.max(vhi, cb ? Math.max(...cb.v) : 0);
    const tr = (label, inner, h = TH) => `<div style="display:grid;grid-template-columns:64px minmax(0,1fr);gap:12px;align-items:center"><span class="lbl">${label}</span><svg viewBox="0 0 ${TW} ${h}" preserveAspectRatio="none" width="100%" height="${h}" data-trace="1" style="background:var(--panel2);border-radius:8px;cursor:crosshair">${inner}<line class="cur" x1="0" x2="0" y1="0" y2="${h}" stroke="#fff" stroke-opacity=".5"/></svg></div>`;
    let delta = '';
    if (cb) {
      const ds = ca.d.map((d, i) => interpAt(cb, 't', d) - ca.t[i]);
      const m = Math.max(0.2, ...ds.map(Math.abs));
      delta = tr('Δ Zeit', `<line x1="0" x2="${TW}" y1="36" y2="36" stroke="#555"/><path d="${ca.d.map((d, i) => `${i ? 'L' : 'M'}${X(d)},${(36 - ds[i] / m * 32).toFixed(1)}`).join('')}" fill="none" stroke="var(--amber)" stroke-width="1.6"/>`, 72);
      ui.geo.ds = ds;
    }
    traces = tr('Speed', `<path d="${path(ca, 'v', 0, vmax, TH)}" fill="none" stroke="var(--green)" stroke-width="1.6"/>${cb ? `<path d="${path(cb, 'v', 0, vmax, TH)}" fill="none" stroke="var(--violet)" stroke-width="1.4" stroke-dasharray="4 3"/>` : ''}`)
      + tr('Gas', `<path d="${path(ca, 'g', 0, 1, 64)}" fill="none" stroke="var(--green)" stroke-width="1.5"/>${cb ? `<path d="${path(cb, 'g', 0, 1, 64)}" fill="none" stroke="var(--green)" stroke-opacity=".6" stroke-width="1.2" stroke-dasharray="4 3"/>` : ''}`, 64)
      + tr('Bremse', `<path d="${path(ca, 'b', 0, 1, 64)}" fill="none" stroke="var(--red)" stroke-width="1.5"/>${cb ? `<path d="${path(cb, 'b', 0, 1, 64)}" fill="none" stroke="var(--red)" stroke-opacity=".6" stroke-width="1.2" stroke-dasharray="4 3"/>` : ''}`, 64)
      + delta;
    info = `<div id="tinfo" class="mono" style="display:flex;gap:18px;font-size:12px;color:var(--muted);min-height:18px"></div>`;
  }
  return `<div style="display:grid;grid-template-columns:300px minmax(0,1fr);gap:18px;min-height:0">
    <div class="card" style="display:flex;flex-direction:column;gap:12px;min-height:0">
      <select data-act-change="ttrack" aria-label="Strecke" style="min-height:40px">${tracks.length ? tracks.map(t => `<option ${t === ui.teamTrack ? 'selected' : ''}>${esc(t)}</option>`).join('') : '<option>–</option>'}</select>
      <div style="display:flex;gap:12px"><button type="button" class="btn" data-act="tswap" style="flex:1" ${A && B ? '' : 'disabled'}>A ⇅ B</button><button type="button" class="btn" data-act="treload" style="flex:1">Neu laden</button></div>
      <div class="hidescroll" style="display:flex;flex-direction:column;gap:8px;overflow:auto;max-height:600px">${rows}</div>
    </div>
    <div style="display:flex;flex-direction:column;gap:18px;min-width:0">
      <div class="card" style="display:flex;flex-direction:column;gap:10px">
        <div style="display:flex;gap:18px;align-items:baseline"><span class="lbl" style="flex:1">Racelinie</span>${A ? `<span class="mono" style="color:var(--green)">A ${esc(A.name)} ${lapTime(A.time)}</span>` : ''}${B ? `<span class="mono" style="color:var(--violet)">B ${esc(B.name)} ${lapTime(B.time)} (${B.time - A.time >= 0 ? '+' : ''}${(B.time - A.time).toFixed(3).replace('.', ',')})</span>` : ''}</div>
        ${ca ? map : `<div style="height:${H}px;display:flex;align-items:center;justify-content:center;color:var(--muted)">${ui.tErr ? esc(ui.tErr) : A ? '…' : '–'}</div>`}
      </div>
      <div class="card" style="display:flex;flex-direction:column;gap:10px">${info}${traces}</div>
    </div></div>`;
}
document.addEventListener('mousemove', e => {
  const svg = e.target.closest && e.target.closest('svg[data-trace]');
  const g = ui.geo; if (!svg || !g || !g.ca) return;
  const r = svg.getBoundingClientRect(), f = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width));
  const ca = g.ca, d = f * ca.d[ca.d.length - 1];
  let i = 0; while (i < ca.d.length - 1 && ca.d[i] < d) i++;
  const [ax, ay] = g.P(ca, i); const mA = document.getElementById('mA'); if (mA) { mA.setAttribute('cx', ax); mA.setAttribute('cy', ay); }
  let txt = `${Math.round(d)} m · A ${Math.round(ca.v[i])} km/h G${ca.n[i]}`;
  if (g.cb) {
    let j = 0; while (j < g.cb.d.length - 1 && g.cb.d[j] < d) j++;
    const [bx, by] = g.P(g.cb, j); const mB = document.getElementById('mB'); if (mB) { mB.setAttribute('cx', bx); mB.setAttribute('cy', by); }
    txt += ` · B ${Math.round(g.cb.v[j])} km/h G${g.cb.n[j]} · Δ ${(g.ds[i] >= 0 ? '+' : '') + g.ds[i].toFixed(2).replace('.', ',')} s`;
  }
  document.querySelectorAll('svg[data-trace] .cur').forEach(l => { const w = Number(l.ownerSVGElement.viewBox.baseVal.width); l.setAttribute('x1', f * w); l.setAttribute('x2', f * w); });
  const ti = document.getElementById('tinfo'); if (ti) ti.textContent = txt;
});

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
  const right = t === 'overlay' ? `<label class="switch"><input type="checkbox" data-key="preview" ${S.settings.preview ? 'checked' : ''}>Vorschau auf dem Bildschirm</label>`
    : t === 'keys' ? '<button type="button" class="btn" data-act="keyresetall">Alle zurücksetzen</button>' : '';
  const tabs = `<div class="stabs" role="tablist" aria-label="Einstellungen">${STABS.map(([id, l]) => `<button type="button" role="tab" class="stab ${t === id ? 'on' : ''}" aria-selected="${t === id}" data-go="${id}">${l}</button>`).join('')}</div>`;
  return `<div style="display:flex;align-items:center;gap:14px"><h1>Einstellungen</h1><div style="flex:1"></div>${right}</div>${tabs}
    ${{ overlay: renderOverlay, keys: renderKeys, driver: renderDriver, general: renderGeneral }[t]()}`;
}

// ---------- Ereignisse ----------
document.addEventListener('click', async e => {
  const g = e.target.closest('[data-go]');
  if (g) return go(g.dataset.go);
  const r = e.target.closest('[data-rec]');
  if (r) { if (ui.rec === r.dataset.rec) { stopRec(); render(); } else startRec(r.dataset.rec); return; }
  const t = e.target.closest('[data-act]');
  if (!t) return;
  switch (t.dataset.act) {
    case 'check': ui.check = await cmd('checks'); ui.checkKey++; render(); break;
    case 'closecheck': ui.check = null; render(); break;
    case 'resetpos': cmd('resetPos'); break;
    case 'ttab': ui.tTab = t.dataset.id; if (ui.tTab === 'team') ui.team = null; render(); break;
    case 'pickb': if (t.dataset.id !== ui.selA) { ui.selB = ui.selB === t.dataset.id ? null : t.dataset.id; render(); } break;
    case 'tswap': [ui.selA, ui.selB] = [ui.selB, ui.selA]; render(); break;
    case 'treload': ui.team = null; ui.tErr = ''; render(); break;
    case 'share': case 'unshare': {
      ui.shareBusy = t.dataset.id; render();
      const r = await cmd(t.dataset.act === 'share' ? 'shareLap' : 'unshareLap', { id: t.dataset.id });
      ui.shareBusy = null; ui.team = ui.tTab === 'team' ? null : ui.team;
      if (r && !r.ok) alert(r.error || 'Fehler'); render(); break;
    }
    case 'dellap':
      if (ui.delArm === t.dataset.id) { ui.delArm = null; await cmd('deleteLap', { id: t.dataset.id }); }
      else { ui.delArm = t.dataset.id; setTimeout(() => { if (ui.delArm === t.dataset.id) { ui.delArm = null; render(); } }, 4000); }
      render(); break;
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
  if (t.dataset.actChange === 'ttrack') { ui.teamTrack = t.value; ui.team = null; ui.selA = ui.selB = null; t.blur(); render(); return; }
  if (t.dataset.block) { set('blocks', { ...S.settings.blocks, [t.dataset.block]: t.checked }); return; }
  const k = t.dataset.key;
  if (!k) return;
  if (k === 'carNumber') { set('carNumber', t.value.replace(/[^0-9]/g, '')); return; }
  const v = t.type === 'checkbox' ? t.checked : t.dataset.num ? Number(t.value) : t.value;
  set(k, v);
});
document.addEventListener('input', e => { const t = e.target; if (t.type === 'range') { t.nextElementSibling.textContent = t.value + ' %'; set(t.dataset.key, Number(t.value)); } });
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
