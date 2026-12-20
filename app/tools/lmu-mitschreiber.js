// LMU-Mitschreiber: liest während eines Rennens nur mit und schreibt eine Datei zum Auswerten.
// Nur lesend: Shared Memory (offiziell) und GET auf Adressen aus LMUs eigener Swagger-Übersicht.
// Gespeichert wird nur das eigene Auto. Von anderen Autos bleibt nur der Aufbau der Daten (ohne Namen/Werte).
// Start: LMU-Mitschreiber.bat im Ordner PITWALL-spotter, Ende: Fenster schließen oder Strg+C.
const fs = require('fs');
const path = require('path');
const { SharedMemory, parse } = require('../src/main/lmu/sharedmem');

const BASE = 'http://127.0.0.1:6397';
const REST = ['/rest/watch/standings', '/rest/strategy/usage', '/rest/strategy/overall', '/rest/watch/standings/history', '/rest/sessions/GetGameState'];
const SM_MS = 2000, REST_MS = 30000, WEATHER_MS = 300000, BEAT_MS = 60000;

const dir = path.join(__dirname, '..', '..', 'lmu-mitschnitt');
fs.mkdirSync(dir, { recursive: true });
const stamp = new Date().toISOString().slice(0, 16).replace('T', '_').replace(':', '-');
const file = path.join(dir, `mitschnitt-${stamp}.jsonl`);
const out = fs.createWriteStream(file, { flags: 'a' });
const write = (type, data) => out.write(JSON.stringify({ t: new Date().toISOString(), type, ...data }) + '\n');

const sm = new SharedMemory();
const seenLines = new Set();
let own = { slot: null, names: new Set() };
let lastSm = '', lastBeat = 0, lastRest = 0, lastWeather = 0, others = new Set();
const lastRestBody = {};
let counts = { samples: 0, lines: 0, rest: 0 };

async function get(p) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), 3000);
  try {
    const r = await fetch(BASE + p, { method: 'GET', signal: ctrl.signal });
    const text = await r.text();
    let body = null; try { body = JSON.parse(text); } catch { body = text.slice(0, 200); }
    return { status: r.status, body };
  } catch (e) { return { status: 0, body: null }; } finally { clearTimeout(t); }
}

// Aufbau eines Werts ohne Inhalt: Zahlen/Texte werden zu ihrem Typ.
function shape(x, depth = 0) {
  if (x == null || typeof x !== 'object') return x == null ? null : typeof x;
  if (depth > 4) return '…';
  if (Array.isArray(x)) return x.length ? [shape(x[0], depth + 1), `×${x.length}`] : [];
  const o = {}; for (const k of Object.keys(x).slice(0, 40)) o[k] = shape(x[k], depth + 1); return o;
}
const isOwnKey = k => own.names.has(k) || (own.slot != null && String(k) === String(own.slot));
const mentionsOwn = v => { const s = JSON.stringify(v); return [...own.names].some(n => n && s.includes(JSON.stringify(n))) || (own.slot != null && /"slot(ID|Id)":\s*(\d+)/i.test(s) && new RegExp(`"slot(ID|Id)":\\s*${own.slot}\\b`, 'i').test(s)); };
// Nur das eigene Auto behalten; von den anderen nur Anzahl und Aufbau eines Beispiels.
function ownOnly(body) {
  if (Array.isArray(body)) {
    const mine = body.filter(mentionsOwn), rest = body.filter(x => !mentionsOwn(x));
    return { own: mine, otherCount: rest.length, otherShape: rest.length ? shape(rest[0]) : null };
  }
  if (body && typeof body === 'object') {
    const mine = {}, rest = [];
    for (const [k, v] of Object.entries(body)) { if (isOwnKey(k) || mentionsOwn(v)) mine[k] = v; else rest.push(v); }
    return { own: mine, otherCount: rest.length, otherShape: rest.length ? shape(rest[0]) : null };
  }
  return { own: body };
}
// Namen anderer Fahrer in Textzeilen ersetzen.
function anonymize(line) {
  let s = line;
  for (const n of others) if (n && n.length > 2 && !own.names.has(n)) s = s.split(n).join('X');
  return s;
}

function tickSm() {
  const buf = sm.snapshot();
  if (!buf) return;
  const d = parse(buf);
  if (!d.vehicles.length) return;
  const si = d.info;
  const me = d.vehicles.find(v => v.mIsPlayer) || d.vehicles.find(v => own.slot != null && v.mID === own.slot);
  if (me) { if (own.slot == null) own.slot = me.mID; if (me.mID === own.slot && me.mDriverName) own.names.add(me.mDriverName); }
  others = new Set(d.vehicles.filter(v => v.mID !== own.slot).map(v => v.mDriverName).filter(Boolean));
  const tel = d.player;
  const snap = {
    session: si.mSession, phase: si.mGamePhase, endET: Math.round(si.mEndET),
    rules: { stepsPerPoint: si.mTrackLimitsStepsPerPoint, stepsPerPenalty: si.mTrackLimitsStepsPerPenalty },
    weather: { air: si.mAmbientTemp, track: Math.round(si.mTrackTemp * 10) / 10, rain: si.mRaining, dark: si.mDarkCloud, wet: si.mAvgPathWetness, wind: si.mWind },
    car: me ? { slot: me.mID, driver: me.mDriverName, laps: me.mTotalLaps, place: me.mPlace, penalties: me.mNumPenalties, pitState: me.mPitState, inPits: me.mInPits, finish: me.mFinishStatus, numPitstops: me.mNumPitstops } : null,
    tel: tel ? { trackLimitsSteps: tel.mTrackLimitsSteps, lapInvalid: tel.mLapInvalidated, lap: tel.mLapNumber, fuel: Math.round(tel.mFuel * 100) / 100, ve: Math.round(tel.mVirtualEnergy * 1000) / 1000, dents: tel.mDentSeverity } : null,
  };
  const key = JSON.stringify(snap);
  const now = Date.now();
  if (key !== lastSm || now - lastBeat > BEAT_MS) { write('sm', { et: Math.round(si.mCurrentET), ...snap }); lastSm = key; lastBeat = now; counts.samples++; }
  // Textstrom: jede Zeile einmal; fremde Autos ohne Namen.
  for (const line of (d.stream || '').split(/\r?\n/)) {
    const l = line.trim();
    if (!l || seenLines.has(l)) continue;
    seenLines.add(l);
    const mine = own.slot != null && (new RegExp(`\\bID="${own.slot}"`).test(l) || [...own.names].some(n => l.includes(n)));
    write('stream', { own: mine, line: mine ? l : anonymize(l) }); counts.lines++;
  }
}

async function tickRest() {
  const now = Date.now();
  if (now - lastRest < REST_MS) return;
  lastRest = now;
  const paths = now - lastWeather > WEATHER_MS ? [...REST, '/rest/sessions/weather'] : REST;
  if (paths.length > REST.length) lastWeather = now;
  for (const p of paths) {
    const r = await get(p);
    const data = p === '/rest/sessions/weather' || p === '/rest/sessions/GetGameState' ? r.body : ownOnly(r.body);
    const key = r.status + JSON.stringify(data);
    if (lastRestBody[p] === key) continue;
    lastRestBody[p] = key;
    write('rest', { path: p, status: r.status, data }); counts.rest++;
  }
}

console.log('LMU-Mitschreiber läuft (nur lesend). Datei:', file);
console.log('Beenden: Fenster schließen oder Strg+C.');
write('start', { note: 'nur lesend, nur eigenes Auto, andere ohne Namen' });
let busy = false;
setInterval(async () => {
  if (busy) return; busy = true;
  try { tickSm(); await tickRest(); }
  catch (e) { write('fehler', { msg: String(e && e.message || e) }); }
  finally { busy = false; }
  process.stdout.write(`\rAuto ${own.slot ?? '–'} · ${[...own.names].join(', ') || '–'} · Stände ${counts.samples} · Zeilen ${counts.lines} · Abfragen ${counts.rest}   `);
}, SM_MS);
process.on('SIGINT', () => { write('ende', {}); out.end(() => process.exit(0)); });
