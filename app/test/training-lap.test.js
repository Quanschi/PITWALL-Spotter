// 19./20.12.: Mitten in der Runde begonnene Aufzeichnung wurde als gültige Lap gespeichert
// (91,18 s statt ~107 s als Bestzeit), Out-Lap aus der Garage zeigte 6350 s.
const assert = require('assert');
const fs = require('fs'), os = require('os'), path = require('path'), zlib = require('zlib');
const { Training, judge } = require('../src/main/training');

// Einzelregeln
assert.deepStrictEqual(judge({}, [0.01, 50, 107.5], 107.52, true), { time: 107.52, reason: null }, 'volle Runde gültig');
assert.strictEqual(judge({}, [16.5, 50, 107.7], 0, false).reason, 'Unvollständig', 'spät begonnen = unvollständig');
assert.strictEqual(judge({}, [103.3, 109], 108.99, true).reason, 'Unvollständig');
const out = judge({ outLap: true }, [6200.6, 6350.9], 6350.87, true);
assert.strictEqual(out.reason, 'Out-Lap');
assert.ok(Math.abs(out.time - 150.3) < 0.01, 'Out-Lap: aufgezeichnete Dauer statt Zeit ab Sessionstart');

// Ganze Runden durch update(): Aufzeichnung setzt bei 16 s in Runde 8 ein, Runde 9 voll.
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pw-train-'));
const tr = new Training({ dir });
const frame = (lap, lapET, lastLap) => ({
  info: { mSession: 1, mInRealtime: true, mTrackName: 'Test', mRaining: 0.08, mAvgPathWetness: lapET / 200, mDarkCloud: 0.5, mTimeOfDay: 45000 + lapET },
  player: { mElapsedTime: 1000 + lap * 108 + lapET, mLapStartET: 1000 + lap * 108, mLapNumber: lap, mLocalVel: { x: 50, y: 0, z: 0 }, mPos: { x: 0, z: 0 },
    mUnfilteredThrottle: 1, mUnfilteredBrake: 0, mUnfilteredSteering: 0, mGear: 5, mEngineRPM: 8000, mVehicleName: 'Car',
    mVehicleModel: 'BMW M4 LMGT3', mABSActive: true, mRearBrakeBias: 0.49, wheels: [0, 1, 2, 3].map(i => ({ mSurfaceType: i, mBrakeTemp: 400 + i })) },
  car: { mIsPlayer: true, mControl: 0, mLapDist: lapET * 50, mLastLapTime: lastLap, mVehicleName: 'Car', mVehicleClass: 'GT3', mPathLateral: 1.5, mTrackEdge: 6 },
});
let now = 0;
const drive = (lap, from, to, lastLap) => { for (let x = from; x <= to; x += 0.1) tr.update(frame(lap, x, lastLap), (now += 100)); };
drive(8, 16.5, 107.9, 107.8);
drive(9, 0.01, 107.9, 107.8);   // Lapwechsel 8 -> 9: Lap 8 wird abgeschlossen
drive(10, 0.01, 3, 107.95);     // Lapwechsel 9 -> 10, Wertung meldet 107.95
for (let i = 0; i < 40; i++) tr.update(frame(10, 3 + i * 0.1, 107.95), (now += 100));
const l8 = tr.laps.find(l => l.lap === 8), l9 = tr.laps.find(l => l.lap === 9);
assert.ok(l8 && !l8.valid && l8.reason === 'Unvollständig', 'Lap 8 unvollständig');
assert.ok(l9 && l9.valid && Math.abs(l9.time - 107.95) < 0.001, 'Lap 9 gültig mit Zeit aus der Wertung');
assert.strictEqual(tr.bestFor('Test', 'Car'), 107.95, 'Bestzeit nur aus vollständigen Laps');

// Cut kurz vor Start/Ziel: LMU streicht diese und die nächste Runde. mLapInvalidated bleibt aus, die Zeit ist -1.
{
  const d3 = fs.mkdtempSync(path.join(os.tmpdir(), 'pw-train-')), t3 = new Training({ dir: d3 });
  const go = (lap, last, to = 107.9) => { for (let x = 0.01; x <= to; x += 0.1) t3.update(frame(lap, x, last), (now += 100)); };
  go(1, 108.5); go(2, 107.4); go(3, -1); go(4, -1); go(5, 107.2, 5);
  assert.deepStrictEqual(t3.laps.map(l => [l.lap, l.valid, l.reason]), [[1, true, null], [2, false, 'Track Limits'], [3, false, 'Track Limits'], [4, true, null]]);
  assert.strictEqual(t3.bestFor('Test', 'Car'), 107.2, 'gestrichene Runden sind keine Bestzeit');
  fs.rmSync(d3, { recursive: true });
}

// Zurück in die Garage mitten in der Runde: die angefangene Runde bleibt als "Abgebrochen" erhalten.
{
  const before = tr.laps.length, away = frame(10, 70, 107.95);
  drive(10, 7, 70, 107.95);
  away.car.mControl = 2;
  tr.update(away, (now += 100));
  const last = tr.laps[tr.laps.length - 1];
  assert.strictEqual(tr.laps.length, before + 1, 'Teilrunde gespeichert');
  assert.ok(!last.valid && last.lap === 10 && last.reason === 'Abgebrochen', 'als abgebrochen: ' + last.reason);
  tr.update(away, (now += 100));
  assert.strictEqual(tr.laps.length, before + 1, 'nur einmal');
}

// Zusatzwerte: jeder Kanal so lang wie die Zeitachse, träge Werte nur alle 0,1 s.
const file = JSON.parse(zlib.gunzipSync(fs.readFileSync(path.join(dir, l9.file))));
for (const [name, block] of [['channels', file.channels], ['slow', file.slow]])
  for (const [k, v] of Object.entries(block)) assert.strictEqual(v.length, block.t.length, name + '.' + k);
assert.ok(file.channels.pl[0] === 1.5 && file.channels.te[0] === 6 && file.channels.abs[0] === 1 && file.channels.surfRR[0] === 3);
assert.ok(file.slow.bias[0] === 0.49 && file.slow.brakeTempFR[0] === 401 && file.slow.turbo[0] === null, 'fehlende Werte bleiben leer');
assert.ok(file.slow.t.length <= file.channels.t.length);
const wt = file.weather;
assert.ok(wt.t.length > 50 && wt.t.length < 56 && ['rain', 'wet', 'cloud', 'tod'].every(k => wt[k].length === wt.t.length), 'Wetter alle 2 s');
assert.ok(wt.rain[0] === 0.08 && wt.wet[0] === 0 && wt.wet.at(-1) > 0.5 && wt.tod.at(-1) > 45100, 'Wetter im Verlauf der Runde');
assert.ok(l9.model === 'BMW M4 LMGT3' && l9.cls === 'GT3', 'Modell und Klasse in der Übersicht');

// Altbestand ohne Prüfmarke wird beim Start nachgeprüft.
const dir2 = fs.mkdtempSync(path.join(os.tmpdir(), 'pw-train-'));
const put = (id, t, meta) => { fs.writeFileSync(path.join(dir2, id + '.json.gz'), zlib.gzipSync(JSON.stringify({ channels: { t } }))); return { id, file: id + '.json.gz', track: 'T', vehicle: 'C', ...meta }; };
fs.writeFileSync(path.join(dir2, 'index.json'), JSON.stringify([
  put('a', [16.5, 107.7], { lap: 8, time: 91.18, valid: true, reason: null }),
  put('b', [0.01, 107.9], { lap: 9, time: 107.93, s1: 37.2, valid: true, reason: null }),
  put('d', [0.01, 107.5], { lap: 10, time: 107.53, s1: null, valid: true, reason: null, chk: 2 }),
  put('c', [6200.6, 6350.9], { lap: 0, time: 6350.87, valid: false, reason: 'Out-Lap' }),
]));
const tr2 = new Training({ dir: dir2 });
const [a, b, d, c] = tr2.laps;
assert.ok(!d.valid && d.reason === 'Track Limits', 'alte Lap ohne Wertung von LMU wird ungültig');
assert.ok(!a.valid && a.reason === 'Unvollständig', 'alte Teil-Lap wird ungültig');
assert.ok(b.valid && b.time === 107.93, 'volle alte Lap bleibt');
assert.ok(c.reason === 'Out-Lap' && Math.abs(c.time - 150.3) < 0.01, 'alte Out-Lap bekommt echte Dauer');
assert.ok(JSON.parse(fs.readFileSync(path.join(dir2, 'index.json'))).every(l => l.chk), 'Prüfung gespeichert');
fs.rmSync(dir, { recursive: true }); fs.rmSync(dir2, { recursive: true });

// Runden-Meter: Wertung nur alle 0,2 s, gespeichert wird je Messwert ein genauer Wert.
const { fineDist } = require('../src/main/training');
const S = { t: [], x: [], z: [], d: [] }, score = { t: [], x: [], z: [], d: [] };
for (let i = 0; i <= 1000; i++) {
  const tt = i / 100;
  S.t.push(tt); S.x.push(tt * 80); S.z.push(0); S.d.push(Math.floor(tt * 5) * 16);
  if (i % 20 === 0) { score.t.push(tt); score.x.push(tt * 80); score.z.push(0); score.d.push(i ? tt * 80 : 4999); } // erste Meldung: noch alte Runde
}
const fine = fineDist(S, score);
assert.ok(fine.every((m, i) => Math.abs(m - i * 0.8) < 0.05), 'Meter folgen dem gefahrenen Weg ohne Stufen');
assert.strictEqual(fineDist(S, { t: [], x: [], z: [], d: [] }), S.d, 'ohne Wertung bleiben die Rohwerte');
console.log('training-lap ok');
