const { app, BrowserWindow, Tray, Menu, ipcMain, globalShortcut, screen, safeStorage, nativeImage, shell, dialog } = require('electron');
const path = require('path');
const fs = require('fs');
const { Sync } = require('./sync');
const { Engine } = require('./engine');
const visible = require('./visible');
const { CoachLive } = require('./coachlive');
const { TeamBest } = require('./teambest');
const trackdata = require('./trackdata');
const trackshare = require('./trackshare');
const lapview = require('./lapview');
const trackmap = require('./trackmap');
const svm = require('./svm');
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
  trainingRecord: true, keepLaps: 20, // gespeicherte Laps je Strecke und Auto
  shareBest: 'ask', shareBestSetup: false, // neue Bestzeit teilen: off | ask | always, Setup nur auf Wunsch
  teamHint: 'game', // Hinweis bei neuer Team-Bestzeit: off | app | game (App und Spiel)
  trainRef: 'best', trainRefLap: null, // Vergleichsrunde im Trainings-Overlay: best | team | last | pick
  overlayOn: true, raceOverlay: true, trainOverlay: true, // alle Overlays | Renn-Overlay | Trainings-Overlay
  pillPos: null, coachOpen: true,     // Trainings-Overlay: { cx, y } (Mitte oben), aufgeklappt
  coach: { brakes: true, curve: true, meters: true, gas: true, tempo: true, feedback: true, lap: true },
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

let pillWin = null, pillStatus = null, pillSize = { w: 130, h: 40 }, pillPos = null, pillData = null, coachLive = null;
let teamBest = null, pillTip = null; // pillTip: Hinweis unter dem Trainings-Overlay, TIP_MS lang
const TIP_MS = 8000;
let settingsWin = null, overlayWin = null, tray = null, sync = null, engine = null;
let overlayOn = true, overlayInteractive = true, settingsSection = 'start', lastState = null, lmuFront = false;
let updater = null, updateReady = null; // heruntergeladenes Update (Version), wartet auf Neustart
let turnData = null, outlineData = null;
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
  settingsWin.on('show', () => { updateOverlayVisibility(); updatePill(lastState); });
  settingsWin.on('hide', () => { updateOverlayVisibility(); updatePill(lastState); });
}

function displayBounds() {
  const ds = screen.getAllDisplays();
  return (ds[settings.get('display')] || screen.getPrimaryDisplay()).workArea;
}

// Gemerkter Platz auf einem abgesteckten Bildschirm wäre unsichtbar.
const onScreen = ({ x, y }) => screen.getAllDisplays().some(({ bounds: b }) => x > b.x - 200 && x < b.x + b.width - 40 && y >= b.y - 10 && y < b.y + b.height - 30);

function createOverlay() {
  const wa = displayBounds();
  const pos = settings.get('rememberPos') && settings.get('overlayPos');
  const scale = settings.get('scale') / 100;
  overlayWin = new BrowserWindow({
    width: Math.round(360 * scale), height: Math.round(700 * scale),
    x: pos && onScreen(pos) ? pos.x : wa.x + wa.width - Math.round(364 * scale) - 20, y: pos && onScreen(pos) ? pos.y : wa.y + 24,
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

// Trainings-Overlay: klein „PITWALL“ mit Punkt (grün = zeichnet auf, grau = pausiert, gelb = wartet),
// aufgeklappt mit Bremsansage gegen die Vergleichsrunde. Die Seite meldet ihre Größe (pillSize).
function pillBounds() {
  const wa = displayBounds(), { w, h } = pillSize, p = pillPos && onScreen({ x: pillPos.cx - w / 2, y: pillPos.y }) ? pillPos : { cx: wa.x + wa.width / 2, y: wa.y + 10 };
  const d = screen.getDisplayNearestPoint({ x: Math.round(p.cx), y: Math.round(p.y) }).bounds;
  return { x: Math.round(Math.max(d.x, Math.min(d.x + d.width - w, p.cx - w / 2))), y: Math.round(Math.max(d.y, Math.min(d.y + d.height - h, p.y))), width: w, height: h };
}
function movePill(p, save) {
  pillPos = p;
  if (save && settings.get('rememberPos')) settings.set('pillPos', p);
  if (pillWin) pillWin.setBounds(pillBounds());
}
function createPill() {
  pillWin = new BrowserWindow({
    ...pillBounds(),
    frame: false, transparent: true, resizable: false, alwaysOnTop: true, skipTaskbar: true, hasShadow: false,
    focusable: false, show: false, fullscreenable: false,
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, sandbox: true },
  });
  pillWin.setAlwaysOnTop(true, 'screen-saver');
  pillWin.loadFile(path.join(__dirname, '..', 'renderer', 'pill.html'));
  pillWin.webContents.on('did-finish-load', sendPill);
  pillWin.on('closed', () => { pillWin = null; });
  applyClickThrough();
}

const overlayPreview = () => !!(settings.get('preview') && settingsWin && settingsWin.isVisible() && settingsSection === 'overlay');
function sendPill() {
  if (!pillWin || pillWin.isDestroyed()) return;
  const demo = overlayPreview() && (pillStatus !== 'rec' || !pillData?.view);
  pillWin.webContents.send('state', { status: demo ? 'rec' : pillStatus, demo, data: demo || pillStatus !== 'rec' ? null : pillData, tip: pillStatus === 'pause' ? pillTip : null, open: settings.get('coachOpen') !== false, locked: !!settings.get('lockPos'), opts: settings.get('coach') });
}

function updatePill(st) {
  pillStatus = settings.get('trainingRecord') !== false ? st?.training?.status || null : null;
  if (pillStatus !== 'rec') pillData = null;
  const preview = overlayPreview(), show = settings.get('trainOverlay') !== false && overlayOn && (preview || (lmuFront && visible.training({ place: st?.place, kind: st?.sessionKind, status: pillStatus })));
  if (!pillWin) { if (!show) return; createPill(); }
  sendPill();
  if (show && !pillWin.isVisible()) pillWin.showInactive();
  if (!show && pillWin.isVisible()) pillWin.hide();
  // Neue Team-Bestzeit: nur in der Box und erst, wenn das Overlay wirklich zu sehen ist.
  if (show && !preview && pillStatus === 'pause' && !pillTip && teamBest) {
    pillTip = teamBest.takeGame(engine.training.track, engine.training.car);
    if (pillTip) { sendPill(); setTimeout(() => { pillTip = null; sendPill(); }, TIP_MS); }
  }
}

function applyClickThrough() {
  const through = !!settings.get('clickThrough') && !overlayInteractive;
  for (const w of [overlayWin, pillWin]) w?.setIgnoreMouseEvents(through, { forward: true });
}

// Sichtbar, wenn eingeschaltet und (Spotter, oder fahrend gemäß Einstellung) – oder Vorschau aus den Einstellungen.
function shouldShowOverlay() {
  if (!overlayWin) return false;
  const st = lastState;
  if (!overlayOn || settings.get('raceOverlay') === false) return false;
  if (overlayPreview()) return true;
  // Nur solange LMU vorne ist (oder man gerade ins Overlay klickt) – raus getabbt = weg.
  if (!lmuFront && !overlayWin.isFocused()) return false;
  // Nach dem Zieleinlauf (Teamauto im Ziel) auch für den Fahrer zeigen: Ergebnis und Zusammenfassung.
  return visible.race({ place: st?.place, kind: st?.sessionKind, mode: settings.get('mode'), driving: !!st?.live?.driving, finished: !!(st?.finish && st?.live?.finish), whenDriving: settings.get('whenDriving'), inPits: st?.live?.inPits });
}

function updateOverlayVisibility() {
  if (!overlayWin) return;
  const show = shouldShowOverlay();
  if (show && !overlayWin.isVisible()) overlayWin.showInactive();
  if (!show && overlayWin.isVisible()) overlayWin.hide();
}

function resetOverlayPos() {
  settings.set('overlayPos', null);
  movePill(null, true);
  if (!overlayWin) return;
  const wa = displayBounds();
  const [w] = overlayWin.getSize();
  overlayWin.setPosition(wa.x + wa.width - w - 20, wa.y + 24);
}

// Für die Platz-Vorschau in den Einstellungen: Lage der Fenster als Anteil des gewählten Bildschirms.
function overlayRects() {
  const wa = displayBounds(), rel = b => ({ x: (b.x - wa.x) / wa.width, y: (b.y - wa.y) / wa.height, w: b.width / wa.width, h: b.height / wa.height });
  return { ratio: wa.width / wa.height, race: overlayWin ? rel(overlayWin.getBounds()) : null, pill: rel(pillBounds()) };
}
function moveOverlay(win, x, y) {
  const wa = displayBounds(), px = Math.round(wa.x + x * wa.width), py = Math.round(wa.y + y * wa.height);
  if (win === 'pill') return movePill({ cx: px + pillSize.w / 2, y: py }, true);
  if (!overlayWin) return;
  overlayWin.setPosition(px, py);
  if (settings.get('rememberPos')) settings.set('overlayPos', { x: px, y: py });
}

function setOverlayOn(on) { overlayOn = !!on; settings.set('overlayOn', overlayOn); send(engine.state()); }

function setOverlaySize(h) {
  if (!overlayWin) return;
  const scale = settings.get('scale') / 100;
  const wa = displayBounds();
  const height = Math.min(wa.height - 20, Math.round(h * scale) + 8);
  overlayWin.setSize(Math.round(348 * scale), height);
}

function send(state) {
  lastState = state;
  const payload = { ...state, best: teamBest?.state(), settings: settings.data, overlayOn, interactive: overlayInteractive, rects: overlayRects(), displays: screen.getAllDisplays().map((d, i) => ({ label: (i === 0 ? 'Hauptbildschirm' : 'Bildschirm ' + (i + 1)) + ' · ' + d.size.width + '×' + d.size.height })), previewActive: shouldShowOverlay() && settingsSection === 'overlay' && settings.get('preview') && settingsWin?.isVisible(), version: app.getVersion(), update: updateReady };
  for (const w of [settingsWin, overlayWin]) if (w && !w.isDestroyed()) w.webContents.send('state', payload);
  updateOverlayVisibility();
  updatePill(state);
}

let lastSendAt = 0, pendingSend = null;
function sendThrottled(state) {
  const now = Date.now();
  // Zahlen 1x pro Sekunde, Ereignisse sofort
  const urgent = !lastState || state.feed[0]?.at !== lastState.feed?.[0]?.at || state.status !== lastState.status || state.training?.status !== lastState.training?.status || state.sessionKind !== lastState.sessionKind || state.place !== lastState.place;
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
  reg(sc.toggle, () => setOverlayOn(!overlayOn));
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
    { label: overlayOn ? 'Overlay ausblenden' : 'Overlay einblenden', click: () => { setOverlayOn(!overlayOn); tray.setContextMenu(menu()); } },
    { type: 'separator' },
    { label: 'Beenden', click: () => { app.isQuitting = true; app.quit(); } },
  ]);
  tray.setContextMenu(menu());
  tray.on('click', createSettings);
}

// Runde von diesem PC oder vom Team, aufbereitet. null = nicht lesbar.
async function readLap({ local, path: filePath }) {
  const gz = local ? engine.training.read(local)?.gz : await sync.fetchLap(String(filePath));
  try { return gz ? lapview.view(gz) : null; } catch (e) { log('lapData', e.message); return null; }
}

const turnRows = () => (turnData ??= trackdata.create(path.join(DATA, 'turns.json'), sync))();

// ---- Befehle aus den Fenstern ----
const commands = {
  signIn: async ({ email, password }) => { const r = await sync.signIn(email, password); if (r.ok) await chooseRace(); return r; },
  signOut: async () => { await sync.signOut(); return { ok: true }; },
  reloadRaces: async () => { await sync.loadRaces(); await chooseRace(); return { ok: true }; },
  selectRace: async ({ teamId }) => { settings.set('raceTeamId', teamId); await sync.selectRace(teamId); return { ok: true }; },
  setSetting: async ({ key, value }) => {
    const before = key === 'display' ? overlayRects() : null;
    settings.set(key, value);
    if (key === 'shortcuts') registerShortcuts();
    if (key === 'clickThrough') applyClickThrough();
    if (key === 'autostart') app.setLoginItemSettings({ openAtLogin: !!value });
    if (key === 'scale' || key === 'display') { const h = overlayWin?.getSize()[1] || 700; setOverlaySize(h / (settings.get('scale') / 100)); }
    if (key === 'carNumber') await sync.saveCarNumber(value);
    // Anderer Bildschirm: beide Overlays ziehen an dieselbe Stelle dort um.
    if (before) for (const w of ['race', 'pill']) if (before[w]) moveOverlay(w, Math.max(0, Math.min(0.95, before[w].x)), Math.max(0, Math.min(0.95, before[w].y)));
    send(engine.state());
    return { ok: true };
  },
  // Beim Belegen eines Tastenkürzels die globalen Kürzel kurz abschalten, sonst löst die gedrückte Kombination die alte Aktion aus.
  pauseShortcuts: async ({ on }) => { if (on) globalShortcut.unregisterAll(); else registerShortcuts(); return { ok: true }; },
  setOverlayOn: async ({ on }) => { setOverlayOn(on); return { ok: true }; },
  moveOverlay: async ({ win, x, y }) => { if (![x, y].every(Number.isFinite)) return { ok: false }; moveOverlay(win, x, y); send(engine.state()); return { ok: true }; },
  // Trainings-Overlay: Größe der Seite, Ziehen mit der Maus, Auf- und Zuklappen
  pillSize: async ({ w, h }) => { if (!(w > 0 && w < 800 && h > 0 && h < 800)) return { ok: false }; pillSize = { w: Math.ceil(w), h: Math.ceil(h) }; if (pillWin) pillWin.setBounds(pillBounds()); return { ok: true }; },
  pillGrab: async () => { const b = pillBounds(); return { ok: !settings.get('lockPos'), cx: b.x + b.width / 2, y: b.y }; },
  pillMove: async ({ cx, y, done }) => { if (settings.get('lockPos') || ![cx, y].every(Number.isFinite)) return { ok: false }; movePill({ cx, y }, !!done); if (done) send(engine.state()); return { ok: true }; },
  pillOpen: async ({ open }) => { settings.set('coachOpen', !!open); send(engine.state()); return { ok: true }; },
  setSection: async ({ section }) => { settingsSection = section; send(engine.state()); return { ok: true }; },
  checks: async () => engine.checks(),
  lapStore: async () => ({ ok: true, ...engine.training.store() }),
  shareLap: async ({ id, setup }) => {
    const r = engine.training.read(id);
    if (!r) return { ok: false, error: 'Lap fehlt' };
    const res = await sync.shareLap(r.meta, r.gz, setup === true);
    if (res.ok) {
      engine.training.setShared(id, true, setup === true);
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
  // Neue Bestzeit (teambest.js)
  bestShare: async ({ id, setup }) => teamBest.shareNow(id, setup === true),
  bestSkip: async ({ id }) => { teamBest.decline(id); return { ok: true }; },
  bestUndo: async () => teamBest.undo(),
  bestDone: async () => { teamBest.closeDone(); return { ok: true }; },
  hintClose: async ({ path: p }) => { teamBest.closeHint(p); return { ok: true }; },
  teamLaps: async ({ track }) => { const laps = await sync.teamLaps(track); if (laps && !track && laps.length < 300) teamBest?.keepHints(new Set(laps.map(l => l.file_path))); return { ok: !!laps, laps: laps || [] }; },
  lapData: async a => { const v = await readLap(a); return v ? { ok: true, ...v, svm: !!v.svm } : { ok: false }; },
  // Setup-Datei einer Runde speichern. Vorschlag: der Ordner dieser Strecke in LMU, sonst „Downloads“.
  saveSetup: async ({ local, path: filePath, name }) => {
    const v = await readLap({ local, path: filePath });
    if (!v?.svm) return { ok: false };
    const root = settings.get('lmuSetups'), dir = root && path.join(root, path.basename(v.svm.folder || '.'));
    const r = await dialog.showSaveDialog(settingsWin, { title: 'Setup speichern', defaultPath: path.join(dir && fs.existsSync(dir) ? dir : app.getPath('downloads'), svm.fileName(v.svm.name || name)), filters: [{ name: 'LMU-Setup', extensions: ['svm'] }] });
    if (r.canceled || !r.filePath) return { ok: true, canceled: true };
    try { fs.writeFileSync(r.filePath, v.svm.text, 'latin1'); return { ok: true }; } catch (e) { log('saveSetup', e.message); return { ok: false }; }
  },
  // Kurvennummern: lokal gespeichert, aus der Datenbank nur Neues (trackdata.js).
  turns: async () => ({ ok: true, rows: await turnRows() }),
  // Streckenform mit Rändern für die Karte.
  outline: async ({ track }) => ({ ok: true, points: await (outlineData ??= trackdata.createOutline(path.join(DATA, 'strecken.json'), sync, t => trackmap.outline(engine.training.trackModel(t))))(String(track)) }),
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
  setReserve: async ({ laps }) => ({ ok: await sync.saveReserve(laps) }),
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
  // Jede Lap zählt für die gemeinsame Strecke; hochgeladen wird gebündelt, nie im Rennen.
  const share = trackshare.create({ dir: engine.training.dir, sync, log, model: t => engine.training.trackModel(t), tracks: () => engine.training.laps.map(l => l.track) });
  engine.training.onMeasure = engine.survey.onMeasure = share.add;
  const sendTracks = () => { if (engine.sessionKind !== 'race') share.flush().catch(e => log('strecke', e.message)); };
  setTimeout(sendTracks, 2 * 60000); setInterval(sendTracks, 30 * 60000);
  coachLive = new CoachLive({ training: engine.training, sync, settings, turns: turnRows, log, send: d => { pillData = d; if (pillWin?.isVisible()) sendPill(); } });
  teamBest = new TeamBest({ training: engine.training, sync, settings, file: path.join(DATA, 'teambest.json'), log, share: (id, setup) => commands.shareLap({ id, setup }), unshare: id => commands.unshareLap({ id }), onChange: () => send(engine.state()) });
  const coachLap = engine.training.onLap;
  engine.training.onLap = (meta, channels) => { coachLap(meta, channels); teamBest.onLap(meta); };
  setInterval(() => teamBest.tick({ status: engine.training.status, kind: engine.sessionKind }), 5000);
  overlayOn = settings.get('overlayOn') !== false; pillPos = settings.get('rememberPos') ? settings.get('pillPos') : null;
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
