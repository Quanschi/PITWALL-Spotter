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
  info: { mSession: 1, mInRealtime: true, mTrackName: 'Test', },
  player: { mElapsedTime: 1000 + lap * 108 + lapET, mLapStartET: 1000 + lap * 108, mLapNumber: lap, mLocalVel: { x: 50, y: 0, z: 0 }, mPos: { x: 0, z: 0 },
    mUnfilteredThrottle: 1, mUnfilteredBrake: 0, mUnfilteredSteering: 0, mGear: 5, mEngineRPM: 8000, mVehicleName: 'Car' },
  car: { mIsPlayer: true, mControl: 0, mLapDist: lapET * 50, mLastLapTime: lastLap, mVehicleName: 'Car' },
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

// Altbestand ohne Prüfmarke wird beim Start nachgeprüft.
const dir2 = fs.mkdtempSync(path.join(os.tmpdir(), 'pw-train-'));
const put = (id, t, meta) => { fs.writeFileSync(path.join(dir2, id + '.json.gz'), zlib.gzipSync(JSON.stringify({ channels: { t } }))); return { id, file: id + '.json.gz', track: 'T', vehicle: 'C', ...meta }; };
fs.writeFileSync(path.join(dir2, 'index.json'), JSON.stringify([
  put('a', [16.5, 107.7], { lap: 8, time: 91.18, valid: true, reason: null }),
  put('b', [0.01, 107.9], { lap: 9, time: 107.93, valid: true, reason: null }),
  put('c', [6200.6, 6350.9], { lap: 0, time: 6350.87, valid: false, reason: 'Out-Lap' }),
]));
const tr2 = new Training({ dir: dir2 });
const [a, b, c] = tr2.laps;
assert.ok(!a.valid && a.reason === 'Unvollständig', 'alte Teil-Lap wird ungültig');
assert.ok(b.valid && b.time === 107.93, 'volle alte Lap bleibt');
assert.ok(c.reason === 'Out-Lap' && Math.abs(c.time - 150.3) < 0.01, 'alte Out-Lap bekommt echte Dauer');
assert.ok(JSON.parse(fs.readFileSync(path.join(dir2, 'index.json'))).every(l => l.chk), 'Prüfung gespeichert');
fs.rmSync(dir, { recursive: true }); fs.rmSync(dir2, { recursive: true });
console.log('training-lap ok');
