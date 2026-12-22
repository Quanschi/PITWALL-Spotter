const { app, BrowserWindow, Tray, Menu, ipcMain, globalShortcut, screen, safeStorage, nativeImage, shell } = require('electron');
const path = require('path');
const fs = require('fs');
const { Sync } = require('./sync');
const { Engine } = require('./engine');
const fg = require('./foreground');

if (!app.requestSingleInstanceLock()) { app.quit(); process.exit(0); }

const DATA = app.getPath('userData');
const SETTINGS_FILE = path.join(DATA, 'settings.json');
const SESSION_FILE = path.join(DATA, 'session.bin');
const ASSETS = path.join(__dirname, '..', '..', 'assets');

const DEFAULTS = {
  mode: 'auto',               // auto | spotter | driver
  raceTeamId: null, carNumber: '', confirmedSlot: null,
  whenDriving: 'hide',        // hide | box | show
  preview: true,
  overlayPos: null, rememberPos: true, lockPos: false,
  overlayHeight: 'jetzt',     // jetzt | 500 | 620 | 800 | full
  scale: 100, opacity: 94, startTab: 'jetzt', clickThrough: false, display: 0,
  blocks: { live: true, driver: true, laps: true, tank: true, tyres: true, next: true, feed: true, hint: true },
  replanThreshold: 1.0, replanCleanLaps: 5, replanAgain: 1.0,
  shortcuts: { toggle: 'Ctrl+Shift+P', mouse: 'Ctrl+Shift+M', tab1: 'Ctrl+Shift+1', tab2: 'Ctrl+Shift+2', tab3: 'Ctrl+Shift+3', tab4: 'Ctrl+Shift+4', tab5: '', incident: 'Ctrl+Shift+V', driverChange: 'Ctrl+Shift+F' },
  autostart: false, tray: true, autoUpdate: true, useRest: true,
  trainingRecord: true,
};

const settings = {
  data: { ...DEFAULTS },
  load() { try { this.data = { ...DEFAULTS, ...JSON.parse(fs.readFileSync(SETTINGS_FILE, 'utf8')) }; } catch {} },
  save() { fs.mkdirSync(DATA, { recursive: true }); fs.writeFileSync(SETTINGS_FILE, JSON.stringify(this.data, null, 1)); },
  get(k) { return this.data[k]; },
  set(k, v) { this.data[k] = v; this.save(); },
};

// Anmeldung verschlüsselt mit Windows-Datenschutz (safeStorage) ablegen.
const secureStorage = {
  cache: null,
  read() {
    if (this.cache) return this.cache;
    try {
      const raw = fs.readFileSync(SESSION_FILE);
      this.cache = JSON.parse(safeStorage.isEncryptionAvailable() ? safeStorage.decryptString(raw) : raw.toString('utf8'));
    } catch { this.cache = {}; }
    return this.cache;
  },
  write() {
    const json = JSON.stringify(this.cache || {});
    fs.mkdirSync(DATA, { recursive: true });
    fs.writeFileSync(SESSION_FILE, safeStorage.isEncryptionAvailable() ? safeStorage.encryptString(json) : Buffer.from(json));
  },
  getItem(k) { return this.read()[k] ?? null; },
  setItem(k, v) { this.read()[k] = v; this.write(); },
  removeItem(k) { delete this.read()[k]; this.write(); },
};

let pillWin = null, pillStatus = null;
let settingsWin = null, overlayWin = null, tray = null, sync = null, engine = null;
let overlayOn = true, overlayInteractive = true, settingsSection = 'start', lastState = null, lmuFront = false;
let updater = null, updateReady = null; // heruntergeladenes Update (Version), wartet auf Neustart
const log = (...a) => { try { fs.appendFileSync(path.join(DATA, 'spotter.log'), new Date().toISOString() + ' ' + a.join(' ') + '\n'); } catch {} };

function createSettings() {
  if (settingsWin && !settingsWin.isDestroyed()) { settingsWin.show(); settingsWin.focus(); return; }
  settingsWin = new BrowserWindow({
    width: 1280, height: 900, minWidth: 1100, minHeight: 760, backgroundColor: '#111317', show: false,
    title: 'Pitwall Spotter', icon: path.join(ASSETS, 'icon.png'), autoHideMenuBar: true,
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, sandbox: true },
  });
  settingsWin.loadFile(path.join(__dirname, '..', 'renderer', 'settings.html'));
  settingsWin.once('ready-to-show', () => {
    if (settings.get('winFull')) settingsWin.setFullScreen(true);
    else if (settings.get('winMax')) settingsWin.maximize();
    settingsWin.show();
  });
  // Vollbild und maximiert merken
  for (const [ev, key, on] of [['maximize', 'winMax', true], ['unmaximize', 'winMax', false], ['enter-full-screen', 'winFull', true], ['leave-full-screen', 'winFull', false]]) settingsWin.on(ev, () => settings.set(key, on));
  settingsWin.on('close', e => { if (settings.get('tray') && !app.isQuitting) { e.preventDefault(); settingsWin.hide(); } });
  settingsWin.on('closed', () => { settingsWin = null; });
  settingsWin.on('show', updateOverlayVisibility);
  settingsWin.on('hide', updateOverlayVisibility);
}

function displayBounds() {
  const ds = screen.getAllDisplays();
  return (ds[settings.get('display')] || screen.getPrimaryDisplay()).workArea;
}

function createOverlay() {
  const wa = displayBounds();
  const pos = settings.get('rememberPos') && settings.get('overlayPos');
  const scale = settings.get('scale') / 100;
  overlayWin = new BrowserWindow({
    width: Math.round(360 * scale), height: Math.round(700 * scale),
    x: pos ? pos.x : wa.x + wa.width - Math.round(364 * scale) - 20, y: pos ? pos.y : wa.y + 24,
    frame: false, transparent: true, resizable: false, alwaysOnTop: true, skipTaskbar: true, hasShadow: false,
    focusable: true, show: false, fullscreenable: false,
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, sandbox: true },
  });
  overlayWin.setAlwaysOnTop(true, 'screen-saver');
  overlayWin.setVisibleOnAllWorkspaces(true);
  overlayWin.loadFile(path.join(__dirname, '..', 'renderer', 'overlay.html'));
  overlayWin.on('moved', () => {
    if (!settings.get('rememberPos')) return;
    const [x, y] = overlayWin.getPosition();
    settings.set('overlayPos', { x, y });
  });
  overlayWin.on('closed', () => { overlayWin = null; });
  applyClickThrough();
}

// Kleiner Hinweis im Training: „PITWALL“ mit Punkt (grün = zeichnet auf, grau = pausiert, gelb = wartet).
function createPill() {
  const wa = displayBounds();
  pillWin = new BrowserWindow({
    width: 200, height: 44, x: Math.round(wa.x + wa.width / 2 - 100), y: wa.y + 10,
    frame: false, transparent: true, resizable: false, alwaysOnTop: true, skipTaskbar: true, hasShadow: false,
    focusable: false, show: false, fullscreenable: false,
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, sandbox: true },
  });
  pillWin.setAlwaysOnTop(true, 'screen-saver');
  pillWin.setIgnoreMouseEvents(true);
  pillWin.loadFile(path.join(__dirname, '..', 'renderer', 'pill.html'));
  pillWin.webContents.on('did-finish-load', () => pillWin.webContents.send('state', { status: pillStatus }));
  pillWin.on('closed', () => { pillWin = null; });
}

function updatePill(st) {
  const status = settings.get('trainingRecord') !== false ? st?.training?.status || null : null;
  if (!pillWin) { if (!status) return; createPill(); }
  if (status !== pillStatus) { pillStatus = status; pillWin.webContents.send('state', { status }); }
  if (status && lmuFront && !pillWin.isVisible()) pillWin.showInactive();
  if ((!status || !lmuFront) && pillWin.isVisible()) pillWin.hide();
}

function applyClickThrough() {
  if (!overlayWin) return;
  const through = settings.get('clickThrough') && !overlayInteractive;
  overlayWin.setIgnoreMouseEvents(!!through, { forward: true });
}

// Sichtbar, wenn eingeschaltet und (Spotter, oder fahrend gemäß Einstellung) – oder Vorschau aus den Einstellungen.
function shouldShowOverlay() {
  if (!overlayWin) return false;
  const st = lastState;
  const preview = settings.get('preview') && settingsWin && settingsWin.isVisible() && settingsSection === 'overlay';
  if (preview) return true;
  if (!overlayOn) return false;
  // Nur solange LMU vorne ist (oder man gerade ins Overlay klickt) – raus getabbt = weg.
  if (!lmuFront && !overlayWin.isFocused()) return false;
  // Im Training kein Renn-Overlay, dort gibt es nur den kleinen Aufnahme-Hinweis.
  if (engine?.sessionKind === 'training') return false;
  const driving = st?.live?.driving || settings.get('mode') === 'driver';
  // Nach dem Zieleinlauf (Teamauto im Ziel) auch für den Fahrer zeigen: Ergebnis und Zusammenfassung.
  const finished = !!(st?.finish && st?.live?.finish);
  if (driving && !finished && settings.get('mode') !== 'spotter') {
    const w = settings.get('whenDriving');
    if (w === 'hide') return false;
    if (w === 'box') return !!st?.live?.inPits;
  }
  return true;
}

function updateOverlayVisibility() {
  if (!overlayWin) return;
  const show = shouldShowOverlay();
  if (show && !overlayWin.isVisible()) overlayWin.showInactive();
  if (!show && overlayWin.isVisible()) overlayWin.hide();
}

function resetOverlayPos() {
  settings.set('overlayPos', null);
  if (!overlayWin) return;
  const wa = displayBounds();
  const [w] = overlayWin.getSize();
  overlayWin.setPosition(wa.x + wa.width - w - 20, wa.y + 24);
}

function setOverlaySize(h) {
  if (!overlayWin) return;
  const scale = settings.get('scale') / 100;
  const wa = displayBounds();
  const height = Math.min(wa.height - 20, Math.round(h * scale) + 8);
  overlayWin.setSize(Math.round(348 * scale), height);
}

function send(state) {
  lastState = state;
  const payload = { ...state, settings: settings.data, overlayOn, interactive: overlayInteractive, displays: screen.getAllDisplays().map((d, i) => ({ label: (i === 0 ? 'Hauptbildschirm' : 'Bildschirm ' + (i + 1)) + ' · ' + d.size.width + '×' + d.size.height })), previewActive: shouldShowOverlay() && settingsSection === 'overlay' && settings.get('preview') && settingsWin?.isVisible(), version: app.getVersion(), update: updateReady };
  for (const w of [settingsWin, overlayWin]) if (w && !w.isDestroyed()) w.webContents.send('state', payload);
  updateOverlayVisibility();
  updatePill(state);
}

let lastSendAt = 0, pendingSend = null;
function sendThrottled(state) {
  const now = Date.now();
  // Zahlen 1x pro Sekunde, Ereignisse sofort
  const urgent = !lastState || state.feed[0]?.at !== lastState.feed?.[0]?.at || state.status !== lastState.status || state.training?.status !== lastState.training?.status || state.sessionKind !== lastState.sessionKind;
  if (urgent || now - lastSendAt >= 1000) { lastSendAt = now; send(state); return; }
  pendingSend = state;
  // Stintplan geändert (z. B. Laps in Pitwall angepasst): nicht bis zur nächsten vollen Sekunde warten.
  // Kurz sammeln, weil Pitwall mehrere Stints direkt hintereinander ändert.
  if (state.planRev !== lastState.planRev && !planSendTimer)
    planSendTimer = setTimeout(() => { planSendTimer = null; if (pendingSend) { send(pendingSend); pendingSend = null; lastSendAt = Date.now(); } }, 150);
}
let planSendTimer = null;
setInterval(() => { if (pendingSend) { send(pendingSend); pendingSend = null; lastSendAt = Date.now(); } }, 1000);

function registerShortcuts() {
  globalShortcut.unregisterAll();
  const sc = settings.get('shortcuts');
  const reg = (acc, fn) => { try { if (acc) globalShortcut.register(acc, fn); } catch (e) { log('shortcut', acc, e.message); } };
  reg(sc.toggle, () => { overlayOn = !overlayOn; send(engine.state()); });
  reg(sc.mouse, () => { overlayInteractive = !overlayInteractive; applyClickThrough(); send(engine.state()); });
  ['tab1', 'tab2', 'tab3', 'tab4', 'tab5'].forEach((k, i) => reg(sc[k], () => overlayWin?.webContents.send('action', { type: 'tab', tab: ['jetzt', 'box', 'plan', 'vorfaelle', 'toolbox'][i] })));
  reg(sc.incident, () => overlayWin?.webContents.send('action', { type: 'incident' }));
  reg(sc.driverChange, () => overlayWin?.webContents.send('action', { type: 'driverChange' }));
}

function createTray() {
  if (tray) return;
  tray = new Tray(nativeImage.createFromPath(path.join(ASSETS, 'icon.png')).resize({ width: 16, height: 16 }));
  tray.setToolTip('Pitwall Spotter');
  const menu = () => Menu.buildFromTemplate([
    { label: 'Einstellungen', click: createSettings },
    { label: overlayOn ? 'Overlay ausblenden' : 'Overlay einblenden', click: () => { overlayOn = !overlayOn; send(engine.state()); tray.setContextMenu(menu()); } },
    { type: 'separator' },
    { label: 'Beenden', click: () => { app.isQuitting = true; app.quit(); } },
  ]);
  tray.setContextMenu(menu());
  tray.on('click', createSettings);
}

// ---- Befehle aus den Fenstern ----
const commands = {
  signIn: async ({ email, password }) => { const r = await sync.signIn(email, password); if (r.ok) await chooseRace(); return r; },
  signOut: async () => { await sync.signOut(); return { ok: true }; },
  reloadRaces: async () => { await sync.loadRaces(); await chooseRace(); return { ok: true }; },
  selectRace: async ({ teamId }) => { settings.set('raceTeamId', teamId); await sync.selectRace(teamId); return { ok: true }; },
  setSetting: async ({ key, value }) => {
    settings.set(key, value);
    if (key === 'shortcuts') registerShortcuts();
    if (key === 'clickThrough') applyClickThrough();
    if (key === 'autostart') app.setLoginItemSettings({ openAtLogin: !!value });
    if (key === 'scale' || key === 'display') { const h = overlayWin?.getSize()[1] || 700; setOverlaySize(h / (settings.get('scale') / 100)); }
    if (key === 'carNumber') await sync.saveCarNumber(value);
    if (key === 'display' && pillWin) { const wa = displayBounds(); pillWin.setPosition(Math.round(wa.x + wa.width / 2 - 100), wa.y + 10); }
    send(engine.state());
    return { ok: true };
  },
  // Beim Belegen eines Tastenkürzels die globalen Kürzel kurz abschalten, sonst löst die gedrückte Kombination die alte Aktion aus.
  pauseShortcuts: async ({ on }) => { if (on) globalShortcut.unregisterAll(); else registerShortcuts(); return { ok: true }; },
  setOverlayOn: async ({ on }) => { overlayOn = !!on; send(engine.state()); return { ok: true }; },
  setSection: async ({ section }) => { settingsSection = section; send(engine.state()); return { ok: true }; },
  checks: async () => engine.checks(),
  shareLap: async ({ id, setup }) => {
    const r = engine.training.read(id);
    if (!r) return { ok: false, error: 'Lap fehlt' };
    const res = await sync.shareLap(r.meta, r.gz, setup === true);
    if (res.ok) {
      engine.training.setShared(id, true);
      for (const old of res.replaced || []) engine.training.setShared(old, false);
      send(engine.state());
    }
    return res;
  },
  unshareLap: async ({ id }) => {
    const res = await sync.unshareLap(id);
    if (res.ok) { engine.training.setShared(id, false); send(engine.state()); }
    return res;
  },
  teamLaps: async ({ track }) => ({ ok: true, laps: await sync.teamLaps(track) }),
  // Kanäle für Karte und Kurven, auf ~50 Werte/s ausgedünnt.
  lapData: async ({ local, path: filePath }) => {
    let gz;
    if (local) { const r = engine.training.read(local); if (!r) return { ok: false }; gz = r.gz; }
    else gz = await sync.fetchLap(String(filePath));
    if (!gz) return { ok: false };
    // Fremde Runden: Größenlimit, damit eine manipulierte Datei die App nicht lahmlegt.
    let j;
    try { j = JSON.parse(require('zlib').gunzipSync(gz, { maxOutputLength: 64 * 1024 * 1024 })); }
    catch (e) { console.error('lapData:', e.message); return { ok: false }; }
    if (!j || !j.channels || !Array.isArray(j.channels.t)) return { ok: false };
    const c = j.channels, step = Math.max(1, Math.round(c.t.length / ((j.time || 100) * 50)));
    const out = {};
    for (const k of ['t', 'd', 'x', 'z', 'v', 'g', 'b', 's', 'n']) out[k] = (c[k] || []).filter((_, i) => i % step === 0);
    const slow = {}, sc = j.slow || {};
    for (const k of ['t', 'bias', 'absSet', 'tcSet', 'tcSlip', 'tcCut', ...['press', 'wear', 'tempM', 'brakeTemp'].flatMap(n => ['FL', 'FR', 'RL', 'RR'].map(w => n + w))]) if (Array.isArray(sc[k])) slow[k] = sc[k];
    const env = {};
    for (const k of ['ambient', 'trackTemp', 'rain', 'wetness', 'cloud', 'wind', 'compoundF', 'compoundR']) env[k] = j[k] ?? null;
    const setup = j.setup && typeof j.setup === 'object' ? Object.fromEntries(Object.entries(j.setup).filter(([, v]) => typeof v === 'string').slice(0, 250)) : null;
    return { ok: true, time: j.time, trackLen: j.trackLen || null, channels: out, slow, env, setup };
  },
  // Kurvennummern aus der Datenbank; letzte Antwort bleibt für offline gespeichert.
  turns: async () => {
    const file = path.join(DATA, 'turns.json');
    let rows = await sync.trackTurns().catch(() => null);
    if (rows) { try { fs.writeFileSync(file, JSON.stringify(rows)); } catch {} }
    else { try { rows = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { rows = []; } }
    return { ok: true, rows };
  },
  keepLap: async ({ id, keep }) => { const ok = engine.training.setKeep(id, keep); send(engine.state()); return { ok }; },
  keepSession: async ({ session, keep }) => { const ok = engine.training.keepSession(session, keep); send(engine.state()); return { ok }; },
  deleteLap: async ({ id }) => { const ok = engine.training.remove(id); send(engine.state()); return { ok }; },
  resetPos: async () => { resetOverlayPos(); return { ok: true }; },
  overlaySize: async ({ height }) => { setOverlaySize(height); return { ok: true }; },
  confirmCar: async ({ slot }) => { settings.set('confirmedSlot', { teamId: sync.team?.id, slot }); return { ok: true }; },
  rejectCar: async () => { settings.set('confirmedSlot', null); return { ok: true }; },
  addIncident: async (row) => ({ ok: await sync.addIncident({ ...row, occurred_at: new Date(sync.serverNow()).toISOString(), source: 'manual' }) }),   // Zeit in Serverzeit, nicht PC-Uhr
  updateIncident: async ({ id, patch }) => ({ ok: await sync.updateIncident(id, patch) }),
  addComment: async ({ stintId, body, incidentId }) => ({ ok: await sync.addComment(stintId, body, incidentId) }),
  updateStint: async ({ id, patch }) => ({ ok: await sync.updateStint(id, patch) }),
  reorder: async ({ fromId, toId }) => ({ ok: true, changeId: await engine.reorder(fromId, toId) }),
  deleteStint: async ({ id }) => ({ ok: true, changeId: await engine.deleteStint(id) }),
  undo: async ({ changeId }) => ({ ok: await sync.undoPlanChange(changeId) }),
  proposal: async () => engine.proposal(),
  applyProposal: async () => ({ ok: !!(await engine.applyProposal()) }),
  ignoreHint: async () => { engine.ignoreHint(); return { ok: true }; },
  openStint: async ({ id }) => { await sync.setOpenStint(id); return { ok: true }; },
  reconnect: async () => { await sync.loadRaces(); if (sync.team) await sync.loadTeam(sync.team.id); await sync.flush(); return { ok: true }; },
  setInteractive: async ({ on }) => { overlayInteractive = on; applyClickThrough(); return { ok: true }; },
  openSettings: async ({ section }) => { createSettings(); if (section) settingsWin.webContents.send('action', { type: 'section', section }); return { ok: true }; },
  installUpdate: async () => { if (!updater || !updateReady) return { ok: false }; app.isQuitting = true; updater.quitAndInstall(true, true); return { ok: true }; },
  openPitwall: async () => { shell.openExternal('https://quanschi.github.io/PITWALL/'); return { ok: true }; },
  quit: async () => { app.isQuitting = true; app.quit(); return { ok: true }; },
};

ipcMain.handle('cmd', async (_e, name, args = {}) => {
  if (!Object.hasOwn(commands, name)) return { ok: false, error: 'unbekannt' };
  try { return await commands[name](args); } catch (e) { log('cmd', name, e.stack || e.message); return { ok: false, error: e.message }; }
});

async function chooseRace() {
  const id = sync.pickRace(settings.get('raceTeamId'));
  if (id && id !== sync.team?.id) await sync.selectRace(id);
}

app.whenReady().then(async () => {
  app.setAppUserModelId('de.pitwall.spotter');
  settings.load();
  sync = new Sync({ storage: secureStorage, onChange: () => engine && sendThrottled(engine.state()), log, version: app.getVersion() });
  engine = new Engine({ sync, settings, memName: process.env.PITWALL_SPOTTER_MEM || 'LMU_Data', trainingDir: path.join(DATA, 'training'), onState: sendThrottled, log });
  createOverlay();
  createSettings();
  if (settings.get('tray')) createTray();
  registerShortcuts();
  engine.start();
  // Vordergrund 4× pro Sekunde prüfen: Overlay und Aufnahme-Hinweis nur, wenn LMU vorne ist.
  setInterval(() => {
    let front = false;
    try { front = fg.isLmu(fg.foreground()); } catch (e) { front = true; }
    // Fenstermodus von LMU merken (lässt sich nur prüfen, solange LMU vorne ist).
    if (front && engine) { try { const ex = fg.exclusiveFullscreen(); if (ex != null) engine.lmuExclusive = ex; } catch {} }
    // Jedes Mal prüfen: Auch ein Klick ins Overlay und danach weg-tabben soll es ausblenden.
    if (front !== lmuFront) { lmuFront = front; if (lastState) updatePill(lastState); }
    updateOverlayVisibility();
  }, 250);
  if (await sync.init()) await chooseRace();
  setInterval(() => { if (sync.user) sync.loadRaces().then(chooseRace).catch(() => {}); }, 10 * 60000);
  if (app.isPackaged && settings.get('autoUpdate')) startUpdater();
});

// Updates: beim Start und alle 4 Stunden prüfen, im Hintergrund laden. Installiert wird beim Beenden
// oder sofort über „Neu starten“ in der App (nie von selbst mitten im Rennen).
const UPDATE_EVERY_MS = 4 * 3600e3;
function startUpdater() {
  try {
    updater = require('electron-updater').autoUpdater;
    updater.autoDownload = true; updater.autoInstallOnAppQuit = true;
    updater.on('update-downloaded', info => { updateReady = info.version; log('update bereit', info.version); if (engine) send(engine.state()); });
    updater.on('error', e => log('update', e && e.message ? e.message : e));
    const check = () => updater.checkForUpdates().catch(e => log('update', e.message));
    check();
    setInterval(() => { if (!updateReady) check(); }, UPDATE_EVERY_MS);
  } catch (e) { log('update', e.message); }
}

// Fenster laden nur eigene Dateien: keine Navigation, keine neuen Fenster.
app.on('web-contents-created', (_e, wc) => {
  wc.setWindowOpenHandler(() => ({ action: 'deny' }));
  wc.on('will-navigate', e => e.preventDefault());
  wc.on('will-attach-webview', e => e.preventDefault());
});

app.on('second-instance', createSettings);
app.on('window-all-closed', () => {});
app.on('will-quit', () => { globalShortcut.unregisterAll(); engine?.stop(); });
