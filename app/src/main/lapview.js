'use strict';
// Gespeicherte Lap für die Analyse aufbereiten: nur die nötigen Kanäle, auf ~50 Werte/s ausgedünnt.
const zlib = require('zlib');
const { valid } = require('./svm');

const G = 9.81;
const WHEELS = ['FL', 'FR', 'RL', 'RR'];
const FAST = ['t', 'd', 'x', 'z', 'v', 'g', 'b', 's', 'n', 'r', 'abs', 'tc', 'y', 'yaw', ...['surf', 'rot'].flatMap(n => WHEELS.map(w => n + w))];
const SLOW = ['t', 'bias', 'absSet', 'tcSet', 'tcSlip', 'tcCut', 'lights', ...['press', 'wear', 'tempM', 'brakeTemp', 'rh', 'toe'].flatMap(n => WHEELS.map(w => n + w))];
const ENV = ['ambient', 'trackTemp', 'rain', 'wetness', 'cloud', 'tod', 'wind', 'grip', 'compoundF', 'compoundR', 'maxRpm', 'absMax', 'tcMax', 'cls', 'model'];

// Lage quer zur Strecke an Runden-Meter m. LMU liefert sie nur ca. 5-mal je Sekunde, dazwischen eine glatte Kurve
// durch die Nachbarwerte. Ergebnis: m => [Abstand von der Streckenmitte, Rand auf dieser Seite], null ohne Daten.
function lateral(score) {
  if (!score || !['d', 'pl', 'te'].every(k => Array.isArray(score[k]))) return null;
  const p = [];
  const first = score.d[0] > score.d[1] ? 1 : 0; // der erste Wert kann noch von der Vorrunde sein
  score.d.forEach((d, i) => { if (i < first) return; const l = score.pl[i], e = score.te[i]; if (Number.isFinite(d) && Number.isFinite(l) && Number.isFinite(e) && d > (p.at(-1)?.[0] ?? -1)) p.push([d, l, Math.abs(e)]); });
  if (p.length < 20) return null;
  return m => {
    if (!(m >= p[0][0]) || m > p.at(-1)[0]) return null;
    let lo = 0, hi = p.length - 1;
    while (hi - lo > 1) { const k = (lo + hi) >> 1; if (p[k][0] <= m) lo = k; else hi = k; }
    const a = p[lo], b = p[hi], w = b[0] - a[0], f = (m - a[0]) / w;
    if (w > 60) return null; // Lücke in den Daten
    const z = p[lo - 1] || a, y = p[hi + 1] || b, s0 = (b[1] - z[1]) / (b[0] - z[0]) * w, s1 = (y[1] - a[1]) / (y[0] - a[0]) * w;
    const l = (2 * f ** 3 - 3 * f ** 2 + 1) * a[1] + (f ** 3 - 2 * f ** 2 + f) * s0 + (3 * f ** 2 - 2 * f ** 3) * b[1] + (f ** 3 - f ** 2) * s1;
    return [l, a[2] + (b[2] - a[2]) * f];
  };
}

// Fremde Runden: nur Zahlen durchlassen. Text darin landete sonst ungeprüft in der Oberfläche.
const nums = a => a.map(v => typeof v === 'number' || v === null ? v : typeof v === 'boolean' ? +v : null);
const plain = v => typeof v === 'number' || typeof v === 'boolean' ? v : typeof v === 'string' ? v.slice(0, 80).replace(/[<>&"']/g, '') : null;

function view(gz) {
  // Fremde Runden: Größenlimit, damit eine manipulierte Datei die App nicht lahmlegt.
  const j = JSON.parse(zlib.gunzipSync(gz, { maxOutputLength: 64 * 1024 * 1024 }));
  if (!j || !j.channels || !Array.isArray(j.channels.t)) return null;
  const c = j.channels, n = c.t.length, step = Math.max(1, Math.round(n / ((j.time || 100) * 50)));
  const full = k => Array.isArray(c[k]) && c[k].length === n;
  const channels = {}, thin = f => { const o = []; for (let i = 0; i < n; i += step) o.push(f(i)); return o; };
  for (const k of FAST) if (full(k)) channels[k] = nums(thin(i => c[k][i]));
  if (full('ax') && full('az')) { channels.gq = thin(i => c.ax[i] / G); channels.gl = thin(i => -c.az[i] / G); } // vorwärts positiv
  // Lage quer zur Strecke (pl: links minus, rechts plus) und Abstand der Automitte zum Rand
  const across = full('d') && lateral(j.score);
  if (across) { const o = thin(i => across(c.d[i])); channels.pl = o.map(p => p && p[0]); channels.edge = o.map(p => p && p[1] - Math.abs(p[0])); }
  else if (full('te') && full('pl')) channels.edge = thin(i => c.te[i] == null || c.pl[i] == null ? null : Math.abs(c.te[i]) - Math.abs(c.pl[i]));
  const slow = {}, sc = j.slow || {};
  for (const k of SLOW) if (Array.isArray(sc[k])) slow[k] = nums(sc[k]);
  const wt = j.weather, weather = wt && ['t', 'rain', 'wet', 'cloud', 'tod'].every(k => Array.isArray(wt[k]) && wt[k].length === wt.t?.length && wt[k].every(v => v === null || Number.isFinite(v))) && wt.t.length ? { t: wt.t, rain: wt.rain, wet: wt.wet, cloud: wt.cloud, tod: wt.tod } : null;
  const env = Object.fromEntries(ENV.map(k => [k, plain(j[k])]));
  const setup = j.setup && typeof j.setup === 'object' ? Object.fromEntries(Object.entries(j.setup).filter(([, v]) => typeof v === 'string').slice(0, 250)) : null;
  const svm = valid(j.svm?.text) ? { text: j.svm.text, name: typeof j.svm.name === 'string' ? j.svm.name : '', folder: typeof j.svm.folder === 'string' ? j.svm.folder : '' } : null;
  return { time: Number(j.time) || 0, trackLen: Number(j.trackLen) || null, channels, slow, env, weather, setup, svm };
}

module.exports = { view };
