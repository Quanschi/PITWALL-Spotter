'use strict';
// Gespeicherte Lap für die Analyse aufbereiten: nur die nötigen Kanäle, auf ~50 Werte/s ausgedünnt.
const zlib = require('zlib');
const { valid } = require('./svm');

const G = 9.81;
const WHEELS = ['FL', 'FR', 'RL', 'RR'];
const FAST = ['t', 'd', 'x', 'z', 'v', 'g', 'b', 's', 'n', 'r', 'abs', 'tc'];
const SLOW = ['t', 'bias', 'absSet', 'tcSet', 'tcSlip', 'tcCut', ...['press', 'wear', 'tempM', 'brakeTemp'].flatMap(n => WHEELS.map(w => n + w))];
const ENV = ['ambient', 'trackTemp', 'rain', 'wetness', 'cloud', 'wind', 'grip', 'compoundF', 'compoundR', 'maxRpm', 'absMax', 'tcMax', 'cls', 'model'];

function view(gz) {
  // Fremde Runden: Größenlimit, damit eine manipulierte Datei die App nicht lahmlegt.
  const j = JSON.parse(zlib.gunzipSync(gz, { maxOutputLength: 64 * 1024 * 1024 }));
  if (!j || !j.channels || !Array.isArray(j.channels.t)) return null;
  const c = j.channels, n = c.t.length, step = Math.max(1, Math.round(n / ((j.time || 100) * 50)));
  const full = k => Array.isArray(c[k]) && c[k].length === n;
  const channels = {}, thin = f => { const o = []; for (let i = 0; i < n; i += step) o.push(f(i)); return o; };
  for (const k of FAST) if (full(k)) channels[k] = thin(i => c[k][i]);
  if (full('ax') && full('az')) { channels.gq = thin(i => c.ax[i] / G); channels.gl = thin(i => -c.az[i] / G); } // vorwärts positiv
  if (full('te') && full('pl')) channels.edge = thin(i => c.te[i] == null || c.pl[i] == null ? null : Math.abs(c.te[i]) - Math.abs(c.pl[i])); // Mitte des Autos bis zum Rand
  const slow = {}, sc = j.slow || {};
  for (const k of SLOW) if (Array.isArray(sc[k])) slow[k] = sc[k];
  const env = Object.fromEntries(ENV.map(k => [k, j[k] ?? null]));
  const setup = j.setup && typeof j.setup === 'object' ? Object.fromEntries(Object.entries(j.setup).filter(([, v]) => typeof v === 'string').slice(0, 250)) : null;
  const svm = valid(j.svm?.text) ? { text: j.svm.text, folder: typeof j.svm.folder === 'string' ? j.svm.folder : '' } : null;
  return { time: j.time, trackLen: j.trackLen || null, channels, slow, env, setup, svm };
}

module.exports = { view };
