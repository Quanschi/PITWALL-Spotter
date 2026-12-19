// Einstellungsfenster: Status, Overlay, Fahrer-Modus, Tastenkürzel, Allgemein.
const cmd = (name, args) => window.spotter.cmd(name, args);
let S = null;
const ui = { section: 'status', check: null, checkKey: 0, loginErr: '', busy: false, rec: null, delArm: null };
const $nav = document.getElementById('nav');
const $main = document.getElementById('main');

window.spotter.onState(s => { S = s; if (!busyTyping()) render(); });
window.spotter.onAction(a => { if (a.type === 'section') go(a.section === 'start' ? 'status' : a.section); });

function busyTyping() { const a = document.activeElement; return a && (a.tagName === 'SELECT' || (a.tagName === 'INPUT' && a.type !== 'checkbox' && a.type !== 'radio' && a.type !== 'range')); }
function set(key, value) { cmd('setSetting', { key, value }); }
function go(section) { ui.section = section; ui.check = null; cmd('setSection', { section }); render(); }

const SECTIONS = [['status', 'Status'], ['overlay', 'Overlay'], ['driver', 'Fahrer-Modus'], ['training', 'Training'], ['keys', 'Tastenkürzel'], ['general', 'Allgemein']];

function render() {
  if (!S) return;
  const st = S.status;
  const tst = S.training && S.training.status;
  const dot = { status: st === 'ok' ? 'var(--green)' : S.team ? 'var(--amber)' : 'var(--muted)', training: tst ? { rec: 'var(--green)', pause: 'var(--muted)', wait: 'var(--amber)' }[tst] : null };
  $nav.innerHTML = `<div class="brand">PIT<b>WALL</b> <small>SPOTTER</small></div>
    ${SECTIONS.map(([id, l]) => `<button type="button" class="nav ${ui.section === id ? 'on' : ''}" data-go="${id}" ${ui.section === id ? 'aria-current="page"' : ''}><span class="dot" style="width:8px;height:8px;background:${dot[id] || (ui.section === id ? 'var(--amber)' : 'transparent')}"></span>${l}</button>`).join('')}
    ${S.user ? `<div class="me"><div class="avatar">${esc((S.user.name || S.user.email || '?')[0].toUpperCase())}</div><div style="min-width:0"><div style="font-size:13px;font-weight:600" class="ell">${esc(S.user.name || S.user.email)}</div><div style="font-size:12px;color:var(--muted)">${S.team ? esc(S.team.name || '') : 'angemeldet'}</div></div></div>` : ''}`;
  if (!S.user) { $main.innerHTML = renderLogin(); return; }
  // Die Prüfliste bleibt beim Neuzeichnen bestehen, damit ihre Animation nicht neu startet.
  const panel = $main.querySelector('.checkpanel');
  $main.innerHTML = `<div class="stack">${{ status: renderStatus, overlay: renderOverlay, driver: renderDriver, training: renderTraining, keys: renderKeys, general: renderGeneral }[ui.section]()}</div>`;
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
  const chip = live ? `<span class="livechip" style="color:var(--green);background:rgba(34,197,94,.12)"><span class="dot pulse" style="width:8px;height:8px;background:var(--green)"></span>LIVE · ${role} · Overlay ${S.overlayOn ? 'an' : 'aus'}</span>`
    : `<span class="livechip" style="color:var(--muted);background:var(--panel2)"><span class="dot" style="width:8px;height:8px;background:var(--muted)"></span>${S.team ? 'wartet auf LMU' : 'kein Rennen'}</span>`;
  const races = S.races || [];
  const sel = S.team ? S.team.id : '';
  const fmt = r => `${esc(r.eventName)} · ${new Date(r.start).toLocaleString('de-DE', { weekday: 'short', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })} · ${esc(r.teamName)}${r.car ? ' · ' + esc(r.car) : ''}`;
  const carNo = S.settings.carNumber || (S.team && S.team.car_number) || '';
  const crew = crewList();
  const modes = [['auto', 'Automatisch', 'Fährst du selbst, sendet die App still. Schaust du zu, zeigt sie das Overlay.'], ['spotter', 'Immer Spotter', 'Overlay an, sendet keine Fahrer-Daten.'], ['driver', 'Immer Fahrer', 'Kein Overlay, sendet die Daten deines Autos.']];
  return `
    <div style="display:flex;align-items:center;gap:14px"><h1>Status</h1>${chip}<div style="flex:1"></div>
      <button type="button" class="btn primary" data-act="check"><svg aria-hidden="true" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M3 12a9 9 0 1 0 3-6.7L3 8M3 3v5h5"/></svg>Status prüfen</button></div>
    ${ui.check ? renderCheck() : ''}
    <div class="card" style="display:flex;align-items:flex-end;gap:16px;flex-wrap:wrap">
      <div style="flex:1;min-width:300px"><label class="lbl" for="race">Rennen aus Pitwall</label>
        <select id="race" data-act="race" style="margin-top:8px;width:100%;font-size:15px;min-height:44px">${races.map(r => `<option value="${r.teamId}" ${r.teamId === sel ? 'selected' : ''}>${esc(fmt(r))}</option>`).join('')}<option value="" ${!sel ? 'selected' : ''}>Kein Rennen</option></select></div>
      <div style="display:flex;flex-direction:column;gap:8px"><label for="num" class="lbl">Startnummer</label><input id="num" data-key="carNumber" class="mono" type="text" value="${esc(carNo ? '#' + String(carNo).replace('#', '') : '')}" placeholder="#" style="width:110px;min-height:44px;font-size:15px"></div>
      <div style="display:flex;align-items:center;gap:8px;min-height:44px;font-size:13px">${live ? `<span class="dot" style="width:8px;height:8px;background:var(--green)"></span>${esc([L.vehicle, 'Slot ' + L.slot].filter(Boolean).join(' · '))}${S.settings.confirmedSlot ? ` <button class="btn" data-act="rejectcar" style="min-height:30px">Anderes Auto</button>` : ''}` : S.status === 'no_car' ? '<span class="dot" style="width:8px;height:8px;background:var(--amber)"></span>Auto nicht eindeutig' : ''}</div>
    </div>
    <div class="card"><div class="lbl" style="margin-bottom:6px">Fahrer und Spotter</div>
      ${crew.length ? crew.map(p => `<div class="set"><div style="display:flex;align-items:center;gap:12px"><div style="width:4px;height:28px;border-radius:2px;background:${p.color}"></div><div><div class="t">${esc(p.name)}</div><div class="s">${p.role}</div></div></div><div class="mono" style="display:flex;align-items:center;gap:8px;font-size:12px;color:${p.c}"><span class="dot" style="width:8px;height:8px;background:${p.c}"></span>${p.state}</div></div>`).join('') : '<div style="color:var(--muted);font-size:13px">–</div>'}
    </div>
    <div class="card" style="display:flex;flex-direction:column;gap:12px"><div class="lbl">Was macht die App auf diesem PC?</div>
      <div class="grid3" role="radiogroup">${modes.map(([id, t, s]) => `<label class="opt ${S.settings.mode === id ? 'on' : ''}"><input type="radio" name="mode" value="${id}" data-key="mode" ${S.settings.mode === id ? 'checked' : ''} style="margin-top:3px"><span><span class="t">${t}</span><span class="s">${s}</span></span></label>`).join('')}</div>
    </div>`;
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
    if (p && p.role === 'driver') { state = S.driverData ? 'sendet · vor ' + Math.max(0, Math.round((Date.now() - (S.driverData.at || Date.now())) / 1000)) + ' s' : 'live'; c = 'var(--green)'; }
    else if (p) { state = 'live · Overlay an'; c = 'var(--green)'; }
    out.push({ name, role, state, c, color: colorFor(S, uid, name) });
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
  const blocks = [['live', 'Live-Leiste Fahrer und Spotter'], ['driver', 'Fahrer, Stint, Platz in der Klasse'], ['laps', 'Laps im Stint'], ['tank', 'VE, Tank, Box in'], ['tyres', 'Reifen'], ['hint', 'Hinweis Plan anpassen'], ['feed', 'Erkannt'], ['next', 'Als Nächstes']];
  return `
    <div style="display:flex;align-items:center;gap:14px"><h1>Overlay</h1><div style="flex:1"></div>${chk('preview', 'Vorschau auf dem Bildschirm', s.preview)}</div>
    <div class="card"><div class="lbl" style="margin-bottom:10px">Wenn du selbst fährst</div>
      ${radio('whenDriving', [['hide', 'Overlay ausblenden', 'Die App sendet still im Hintergrund.'], ['box', 'Nur in der Box zeigen', 'Verschwindet beim Rausfahren.'], ['show', 'Overlay zeigen', 'Wie als Spotter.']])}</div>
    <div class="cols"><div>
    <div class="card"><div class="lbl" style="margin-bottom:4px">Platz und Aussehen</div>
      <div class="set"><div class="t">Position</div><div style="display:flex;align-items:center;gap:24px">${chk('rememberPos', 'merken', s.rememberPos)}${chk('lockPos', 'sperren', s.lockPos)}<button class="btn" data-act="resetpos">Zurücksetzen</button></div></div>
      <div class="set"><div class="t">Höhe</div>${sel('overlayHeight', [['jetzt', 'Wie Reiter „Jetzt“'], ['500', '500 px'], ['620', '620 px'], ['800', '800 px'], ['full', 'Ganze Bildschirmhöhe']])}</div>
      <div class="set"><div class="t">Skalierung</div><div style="display:flex;align-items:center;gap:10px"><input type="range" min="70" max="150" step="5" value="${s.scale}" data-key="scale" data-num="1" aria-label="Skalierung" style="width:200px"><span class="mono" style="width:44px">${s.scale} %</span></div></div>
      <div class="set"><div class="t">Deckkraft</div><div style="display:flex;align-items:center;gap:10px"><input type="range" min="60" max="100" step="2" value="${s.opacity}" data-key="opacity" data-num="1" aria-label="Deckkraft" style="width:200px"><span class="mono" style="width:44px">${s.opacity} %</span></div></div>
      <div class="set"><div class="t">Bildschirm</div>${sel('display', (S.displays || [{ id: 0, label: 'Hauptbildschirm' }]).map((d, i) => [i, d.label || 'Bildschirm ' + (i + 1)]), true)}</div>
      <div class="set"><div class="t">Startreiter</div>${sel('startTab', [['jetzt', 'Jetzt'], ['box', 'Box'], ['plan', 'Stintplan'], ['vorfaelle', 'Vorfälle']])}</div>
      <div class="set"><div class="t">Klicks gehen ins Spiel</div>${chk('clickThrough', '', s.clickThrough)}</div>
    </div>
    </div><div class="stack" style="gap:18px">
    <div class="card"><div class="lbl" style="margin-bottom:8px">Reiter „Jetzt“</div>
      <div style="display:grid;grid-template-columns:1fr;gap:12px">${blocks.map(([k, l]) => `<label class="switch"><input type="checkbox" data-block="${k}" ${(s.blocks || {})[k] !== false ? 'checked' : ''}>${l}</label>`).join('')}</div></div>
    <div class="card"><div class="lbl" style="margin-bottom:4px">Plan anpassen fragen</div>
      <div class="set"><div class="t">Langsamer als Plan ab</div>${sel('replanThreshold', [[0.5, '0,5 s pro Lap'], [1, '1,0 s pro Lap'], [1.5, '1,5 s pro Lap'], [2, '2,0 s pro Lap']], true)}</div>
      <div class="set"><div class="t">Gemessen über</div>${sel('replanCleanLaps', [[3, '3 saubere Laps'], [5, '5 saubere Laps'], [8, '8 saubere Laps']], true)}</div>
      <div class="set"><div class="t">Nach Ignorieren wieder ab</div>${sel('replanAgain', [[0.5, '+0,5 s mehr'], [1, '+1,0 s mehr'], [2, '+2,0 s mehr']], true)}</div>
    </div></div></div>`;
}

// ---------- Fahrer-Modus ----------
function renderDriver() {
  const L = S.live || {};
  const driving = !!L.driving;
  const d = driving ? L : S.driverData;
  const rows = [['Sprit', d && d.fuel != null ? Math.round(d.fuel) + ' %' : '–'], ['VE', d && d.ve != null ? Math.round(d.ve) + ' %' : '–'], ['Reifen', d && d.tyres ? d.tyres.map(t => t.wear + '%').join(' · ') : '–'], ['Schaden', d && d.damage ? (Object.keys(d.damage).length ? Object.entries(d.damage).map(([k, v]) => ({ front: 'vorn', rear: 'hinten', left: 'links', right: 'rechts' }[k] || k) + ' ' + v).join(' · ') : 'keiner') : '–']];
  return `
    <div style="display:flex;align-items:center;gap:14px"><h1>Fahrer-Modus</h1>${driving ? `<span class="livechip" style="color:var(--green);background:rgba(34,197,94,.12)"><span class="dot pulse" style="width:8px;height:8px;background:var(--green)"></span>sendet alle 5 s</span>` : `<span class="livechip" style="color:var(--muted);background:var(--panel2)">${S.driverData ? 'empfängt vom Fahrer-PC' : 'fährt nicht'}</span>`}</div>
    <div class="card"><div class="lbl" style="margin-bottom:4px">${driving ? 'Was dieser PC an die Spotter sendet' : 'Daten vom Fahrer-PC'}</div>
      ${rows.map(([k, v]) => `<div class="set"><div class="t">${k}</div><div class="mono">${esc(v)}</div></div>`).join('')}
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
  const cols = '44px 96px 72px 72px 72px 52px 124px minmax(0,1fr) 96px';
  return `
    <div style="display:flex;align-items:center;gap:14px"><h1>Training</h1>${chip}</div>
    <div class="card" style="display:flex;align-items:center;gap:32px">
      <div><div class="lbl">Strecke</div><div style="font-size:15px;font-weight:600;margin-top:6px">${esc(T.track || '–')}</div></div>
      <div><div class="lbl">Fahrzeug</div><div style="font-size:15px;font-weight:600;margin-top:6px">${esc(T.vehicle || '–')}</div></div>
      <div><div class="lbl">Sitzung</div><div style="font-size:15px;font-weight:600;margin-top:6px">${esc(kindName[T.kind] || '–')}</div></div>
      <div style="flex:1"></div>
      <label class="switch"><input type="checkbox" data-key="trainingRecord" ${S.settings.trainingRecord !== false ? 'checked' : ''}>Im Training automatisch aufzeichnen</label>
    </div>
    <div style="display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:18px">
      <div class="card" style="display:flex;flex-direction:column;gap:14px">
        <div style="display:flex;align-items:baseline;gap:14px"><span class="lbl" style="flex:1">${L ? 'Lap ' + L.lap : 'Live'}</span><span class="mono" style="color:var(--muted)">${T.rate ? T.rate + ' Werte/s' : ''}</span></div>
        <div style="display:flex;align-items:baseline;gap:14px">
          <span class="mono" style="font-size:28px;font-weight:700">${L ? lapTime(L.lapTime) : '–:––,–––'}</span>
          ${L && L.best ? `<span class="mono" style="color:var(--violet)">${lapTime(L.best)}</span>` : ''}
          <div style="flex:1"></div>
          <span class="mono" style="font-size:20px;font-weight:700">${L ? L.speed : '–'}</span><span class="lbl">km/h</span>
          <span class="mono" style="font-size:20px;font-weight:700;margin-left:6px">${L ? (L.gear < 0 ? 'R' : L.gear === 0 ? 'N' : L.gear) : '–'}</span><span class="lbl">Gang</span>
        </div>
        ${bar('Gas', L ? L.gas : 0, 'var(--green)', L ? L.gas + '%' : '–')}
        ${bar('Bremse', L ? L.brake : 0, 'var(--red)', L ? L.brake + '%' : '–')}
        ${steerBar(L ? L.steer : 0)}
      </div>
      <div class="card">
        <div style="display:flex;align-items:center;gap:12px;margin-bottom:6px"><span class="lbl" style="flex:1">Daten vom Auto</span><span class="mono" style="font-size:12px;color:${T.check.every(x => x.ok) ? 'var(--green)' : 'var(--muted)'}">${T.check.filter(x => x.ok).length} von ${T.check.length}</span></div>
        <div style="display:grid;grid-template-columns:repeat(2,minmax(0,1fr));column-gap:28px">${T.check.map(x => `<div style="display:flex;align-items:center;gap:10px;min-height:34px;border-bottom:1px solid var(--line)"><span class="dot" style="width:8px;height:8px;background:${x.ok ? 'var(--green)' : 'var(--red)'}"></span><span style="flex:1;font-size:13px">${x.label}</span><span class="mono" style="font-size:12px;color:var(--muted)">${x.text}</span></div>`).join('')}</div>
      </div>
    </div>
    <div class="card" style="padding:0;overflow:hidden">
      <div role="row" style="display:grid;grid-template-columns:${cols};gap:12px;align-items:center;min-height:38px;padding:0 16px;background:var(--panel2)">${['Lap', 'Zeit', 'S1', 'S2', 'S3', 'Top', 'Tank', 'Gültig'].map(h => `<span role="columnheader" class="lbl">${h}</span>`).join('')}<span></span></div>
      ${laps.length ? laps.map(l => `<div role="row" style="display:grid;grid-template-columns:${cols};gap:12px;align-items:center;min-height:48px;padding:0 16px;border-top:1px solid var(--line);font-size:13px">
        <span class="mono">${l.lap}</span><span class="mono" style="font-weight:700;color:${l === best ? 'var(--violet)' : l.valid ? 'var(--text)' : 'var(--muted)'}">${lapTime(l.time)}</span>
        <span class="mono">${secT(l.s1)}</span><span class="mono">${secT(l.s2)}</span><span class="mono">${secT(l.s3)}</span><span class="mono">${l.top}</span>
        <span>${tankChip(l)}</span><span style="color:${l.valid ? 'var(--green)' : 'var(--amber)'}">${l.valid ? 'ja' : esc(l.reason || 'nein')}</span>
        <span style="display:flex;justify-content:flex-end"><button type="button" class="btn ${ui.delArm === l.id ? 'danger' : ''}" data-act="dellap" data-id="${esc(l.id)}" aria-label="Lap ${l.lap} löschen" style="min-height:36px;padding:0 12px">${ui.delArm === l.id ? 'Löschen?' : '<svg aria-hidden="true" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 6h18M8 6V4h8v2M6 6l1 14h10l1-14"/></svg>'}</button></span>
      </div>`).join('') : `<div style="min-height:56px;display:flex;align-items:center;padding:0 16px;color:var(--muted);border-top:1px solid var(--line)">–</div>`}
    </div>`;
}

// ---------- Tastenkürzel ----------
function renderKeys() {
  const sc = S.settings.shortcuts || {};
  const rows = [['toggle', 'Overlay ein / aus'], ['mouse', 'Maus ans Overlay'], ['tab1', 'Reiter Jetzt'], ['tab2', 'Reiter Box'], ['tab3', 'Reiter Stintplan'], ['tab4', 'Reiter Vorfälle'], ['incident', 'Neuer Vorfall'], ['driverChange', 'Fahrerwechsel']];
  return `<h1>Tastenkürzel</h1><div class="card">${rows.map(([k, l]) => `<div class="set"><div class="t">${l}</div><kbd tabindex="0" role="button" data-rec="${k}" class="${ui.rec === k ? 'rec' : ''}" aria-label="${l}: ${esc(sc[k] || '')}">${ui.rec === k ? '…' : esc((sc[k] || '–').replace(/\+/g, ' + '))}</kbd></div>`).join('')}</div>`;
}

// ---------- Allgemein ----------
function renderGeneral() {
  const s = S.settings;
  const chk = (key, val) => `<label class="switch"><input type="checkbox" data-key="${key}" ${val ? 'checked' : ''}></label>`;
  return `<h1>Allgemein</h1>
    <div class="card">
      <div class="set"><div class="t">Mit Windows starten</div>${chk('autostart', s.autostart)}</div>
      <div class="set"><div class="t">Beim Schließen im Infobereich bleiben</div>${chk('tray', s.tray)}</div>
      <div class="set"><div class="t">Updates automatisch laden</div>${chk('autoUpdate', s.autoUpdate)}</div>
      <div class="set"><div class="t">Version</div><div class="mono">${esc(S.version || '')}</div></div>
    </div>
    <div class="card" style="display:flex;gap:16px"><button class="btn" data-act="pitwall">Pitwall öffnen</button><button class="btn" data-act="signout">Abmelden</button><div style="flex:1"></div><button class="btn danger" data-act="quit">Beenden</button></div>`;
}

// ---------- Ereignisse ----------
document.addEventListener('click', async e => {
  const g = e.target.closest('[data-go]');
  if (g) return go(g.dataset.go);
  const r = e.target.closest('[data-rec]');
  if (r) { ui.rec = r.dataset.rec; render(); return; }
  const t = e.target.closest('[data-act]');
  if (!t) return;
  switch (t.dataset.act) {
    case 'check': ui.check = await cmd('checks'); ui.checkKey++; render(); break;
    case 'closecheck': ui.check = null; render(); break;
    case 'resetpos': cmd('resetPos'); break;
    case 'dellap':
      if (ui.delArm === t.dataset.id) { ui.delArm = null; await cmd('deleteLap', { id: t.dataset.id }); }
      else { ui.delArm = t.dataset.id; setTimeout(() => { if (ui.delArm === t.dataset.id) { ui.delArm = null; render(); } }, 4000); }
      render(); break;
    case 'rejectcar': cmd('rejectCar'); break;
    case 'pitwall': cmd('openPitwall'); break;
    case 'signout': cmd('signOut'); break;
    case 'quit': cmd('quit'); break;
  }
});
document.addEventListener('change', e => {
  const t = e.target;
  if (t.dataset.act === 'race') { cmd('selectRace', { teamId: t.value || null }); return; }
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
    if (e.key === 'Escape') { ui.rec = null; return render(); }
    if (['Control', 'Shift', 'Alt', 'Meta'].includes(e.key)) return;
    const mods = [e.ctrlKey && 'Ctrl', e.shiftKey && 'Shift', e.altKey && 'Alt'].filter(Boolean);
    if (!mods.length) return;
    const key = e.key.length === 1 ? e.key.toUpperCase() : e.key;
    set('shortcuts', { ...S.settings.shortcuts, [ui.rec]: [...mods, key].join('+') });
    ui.rec = null;
  } else if ((e.key === 'Enter' || e.key === ' ') && e.target.dataset && e.target.dataset.rec) { e.preventDefault(); ui.rec = e.target.dataset.rec; render(); }
});
document.addEventListener('focusout', e => { if (e.target.dataset && e.target.dataset.key === 'carNumber') setTimeout(render, 0); });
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
