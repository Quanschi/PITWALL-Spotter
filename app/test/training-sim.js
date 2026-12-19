// Prüft Sitzungserkennung und Trainings-Aufnahme gegen den Trainings-Simulator.
// Start: python ../machbarkeitstest/sim_training.py 60  und dann  node test/training-sim.js 58
const fs = require('fs'), os = require('os'), path = require('path'), zlib = require('zlib');
const { Engine } = require('../src/main/engine');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pw-train-'));
const sync = { team: null, stints: [], members: [], incidents: [], presence: {}, user: null,
  state() { return { user: null, team: null, stints: [], members: [], presence: [], driverData: null, online: true, pending: 0, incidents: [] }; },
  isWriter: () => false, setRole: async () => {} };
const settings = { get: k => ({ replanCleanLaps: 5, useRest: false, trainingRecord: true })[k] };
let last = null;
const eng = new Engine({ sync, settings, memName: 'LMU_Data_Pitwall_Test', trainingDir: dir, onState: s => { last = s; }, log: (...a) => console.log('log', ...a) });
eng.start();
const seen = new Set();
const iv = setInterval(() => {
  if (!last) return;
  const line = `kind=${last.sessionKind} status=${last.training.status} overlayStatus=${last.status}`;
  if (!seen.has(line)) { seen.add(line); console.log(line); }
}, 200);
setTimeout(() => {
  clearInterval(iv); eng.stop();
  const T = eng.training.state();
  for (const l of T.laps) {
    const f = JSON.parse(zlib.gunzipSync(fs.readFileSync(path.join(dir, l.file))));
    const ts = f.channels.t, dt = (ts[ts.length - 1] - ts[0]) / (ts.length - 1);
    console.log(`Lap ${l.lap} ${l.time}s S1 ${l.s1} S2 ${l.s2} S3 ${l.s3} top ${l.top} tank ${l.tank} ${l.tankPct}% gültig=${l.valid} ${l.reason || ''} · ${l.samples} Werte · alle ${(dt * 1000).toFixed(1)} ms`);
  }
  console.log('CHECK', T.check.map(c => c.label + ':' + c.text).join(', '));
  fs.rmSync(dir, { recursive: true, force: true });
  process.exit(0);
}, Number(process.argv[2] || 58) * 1000);
