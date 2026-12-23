// Lokale LMU-Seite auf diesem PC. Nur lesend, nur die Adressen in ALLOWED (alle aus LMUs Swagger),
// Wertung/Sitzung alle 5 s, Wettervorhersage alle 30 s.
// Keine Verbindung zu LMU-Servern, kein Login, kein Token.
const fs = require('fs');
const path = require('path');
const svm = require('../svm');
const BASE = 'http://127.0.0.1:6397';
const ALLOWED = new Set(['/rest/watch/sessionInfo', '/rest/watch/standings', '/rest/sessions/weather', '/rest/garage/getPlayerGarageData', '/rest/garage/summary', '/rest/strategy/pitstop-estimate']);

// Setup-Datei zu den Garage-Werten: { text, name, folder, root }. null = Werkssetup, Datei weg oder nicht lesbar.
// Nur bei geänderten Werten neu, sonst der letzte Stand.
let last = { sig: null, file: null };
async function setupFile(data) {
  const sig = JSON.stringify(Object.entries(data).map(([k, v]) => [k, v?.value]));
  if (sig === last.sig) return last.file;
  const s = await get('/rest/garage/summary');
  if (!s) return null;
  let file = null;
  try {
    const root = path.join(String(s.car?.vehFile || '').split(/[\\/]Installed[\\/]/i)[0], 'UserData', 'player', 'Settings');
    const full = path.resolve(root, String(s.activeSetup || '') + '.svm');
    if (path.isAbsolute(root) && full.startsWith(root + path.sep) && fs.statSync(full).size <= svm.MAX) {
      const text = svm.apply(fs.readFileSync(full, 'latin1'), data);
      if (svm.valid(text)) file = { text, name: path.basename(full, '.svm'), folder: String(s.currentTrackFolder || ''), root };
    }
  } catch {}
  last = { sig, file };
  return file;
}

// Aktuelles Setup aus der Garage: { values: { Schlüssel: Text wie in LMU }, file }. null = nicht abrufbar.
async function setup() {
  const data = await get('/rest/garage/getPlayerGarageData');
  if (!data) return null;
  const out = {};
  for (const [k, v] of Object.entries(data)) if (v?.available && typeof v.stringValue === 'string' && !/^(N\/A|Non-adjustable|Fixed|Available)$/.test(v.stringValue)) out[k] = v.stringValue.trim();
  return Object.keys(out).length ? { values: out, file: await setupFile(data) } : null;
}

async function get(path) {
  if (!ALLOWED.has(path)) throw new Error('nicht erlaubt: ' + path);
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), 1500);
  try {
    const r = await fetch(BASE + path, { method: 'GET', signal: ctrl.signal });
    if (!r.ok) return null;
    return await r.json();
  } catch { return null; } finally { clearTimeout(t); }
}

// Liefert { ok, sessionInfo, standings } – standings auf das Nötigste gekürzt.
async function poll() {
  const [sessionInfo, standings] = await Promise.all([get('/rest/watch/sessionInfo'), get('/rest/watch/standings')]);
  if (!Array.isArray(standings)) return { ok: !!sessionInfo, sessionInfo, standings: [] };
  return {
    ok: true,
    sessionInfo,
    standings: standings.map(e => ({
      slotId: e.slotID, carNumber: e.carNumber != null ? String(e.carNumber) : '', driverName: e.driverName || '',
      carClass: e.carClass || '', vehicleName: e.vehicleName || '', teamName: e.fullTeamName || '',
      veFraction: typeof e.veFraction === 'number' ? e.veFraction : null, hasFocus: !!e.hasFocus, player: !!e.player,
      penalties: typeof e.penalties === 'number' ? e.penalties : null,
      qualification: typeof e.qualification === 'number' && e.qualification > 0 ? e.qualification : null,
      timeBehindClassLeader: typeof e.timeBehindClassLeader === 'number' ? e.timeBehindClassLeader : null,
      lapsBehindClassLeader: typeof e.lapsBehindClassLeader === 'number' ? e.lapsBehindClassLeader : null,
    })),
  };
}

// Wettervorhersage aus LMUs Boxenmenü: je Sitzungsart 5 Knoten (Start, 25/50/75 % der Sitzung, Ende).
// Wind kommt als Stufe; die Zahl steht im Text („7.2 kph“), sonst Stufe × 3,6 km/h.
const NODES = [['START', 0], ['NODE_25', 0.25], ['NODE_50', 0.5], ['NODE_75', 0.75], ['FINISH', 1]];
function node(n, at) {
  const num = k => (n[k] && typeof n[k].currentValue === 'number' ? n[k].currentValue : null);
  const str = k => (n[k] && typeof n[k].stringValue === 'string' ? n[k].stringValue : '');
  const kph = parseFloat(str('WNV_WINDSPEED'));
  const step = num('WNV_WINDSPEED');
  return { at, sky: str('WNV_SKY'), temp: num('WNV_TEMPERATURE'), rain: num('WNV_RAIN_CHANCE'), humidity: num('WNV_HUMIDITY'),
    windKph: isFinite(kph) ? kph : step != null ? Math.round(step * 36) / 10 : null, windDir: num('WNV_WINDDIRECTION') };
}
async function forecast() {
  const j = await get('/rest/sessions/weather');
  if (!j || typeof j !== 'object') return null;
  const out = {};
  for (const kind of ['PRACTICE', 'QUALIFY', 'RACE']) {
    const s = j[kind];
    if (s && typeof s === 'object' && NODES.every(([k]) => s[k] && typeof s[k] === 'object')) out[kind] = NODES.map(([k, at]) => node(s[k], at));
  }
  return Object.keys(out).length ? out : null;
}

// Wie lange der nächste Stopp nach dem eingestellten Boxenmenü dauert (nur eigenes Auto, also nur am Fahrer-PC).
const pitEstimate = () => get('/rest/strategy/pitstop-estimate');

module.exports = { setup, poll, forecast, pitEstimate };
