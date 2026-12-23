// Speicherregel und abgebrochene Runden (21.12.: 14,77 s galt als Bestzeit).
const assert = require('assert');
const fs = require('fs'), os = require('os'), path = require('path'), zlib = require('zlib');
const { Training, tankLabel, tankRange } = require('../src/main/training');

// Quali/Voll richtet sich nach dem Sprit, nicht nach der VE
const tl = new Training({ dir: fs.mkdtempSync(path.join(os.tmpdir(), 'pw-tank-')) })
  .newLap(1, { mVirtualEnergy: 1, mFuel: 10, mFuelCapacity: 100 }, {}, { mSession: 1 });
assert.strictEqual(tl.tankPct + ' ' + tl.tankKind + ' ' + tankLabel(tl.tankPct), '10 fuel Quali', '100 % VE mit 10 % Sprit ist Quali');

assert.strictEqual(tankRange({ ve: [1, 0.98], fuel: [70, 68.6] }), 100, 'GT3: 70 von 90 L reichen für 100 % VE: 100 %');
assert.strictEqual(tankRange({ ve: [1, 0.98], fuel: [35, 33.6] }), 50, 'halb so viel Sprit: 50 %');
assert.strictEqual(tankRange({ ve: [1, 0.98], fuel: [10, 8.6] }), 14, '100 % VE, fast kein Sprit: Quali');
assert.strictEqual(tankRange({ ve: [0.15, 0.13], fuel: [90, 88.6] }), 100, 'viel Sprit zählt als voll, auch bei wenig VE');
assert.strictEqual(tankRange({ ve: [0, 0], fuel: [60, 58] }), null, 'ohne VE zählt der Sprit');

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'pw-keep-'));
const files = dir => fs.readdirSync(dir).filter(f => f.endsWith('.gz')).length;

// Speicherregel an einem vorbereiteten Bestand
const dir = tmp(), tr = new Training({ dir });
const add = (id, more) => {
  fs.writeFileSync(path.join(dir, id + '.json.gz'), '');
  tr.laps.push({ id, file: id + '.json.gz', track: 'T', model: 'M', vehicle: 'V', valid: true, time: 100, wetness: 0, session: 'alt', ...more });
};
add('best', { time: 90 }); add('nass', { time: 120, wetness: 0.5 }); add('merken', { time: 130, keep: true });
for (let i = 0; i < 30; i++) add('a' + i, {});
add('anderes', { model: 'N', time: 200 });
tr.prune();
const has = id => tr.laps.some(l => l.id === id);
assert.ok(has('best') && has('nass') && has('merken') && has('anderes'), 'beste (trocken, nass), behaltene und anderes Auto bleiben');
assert.strictEqual(tr.laps.filter(l => /^a\d/.test(l.id)).length, 30, 'letzte Sitzung bleibt komplett');
add('neu-ungueltig', { session: 'neu', valid: false, reason: 'Out-Lap' }); tr.prune();
assert.strictEqual(tr.laps.filter(l => /^a\d/.test(l.id)).length, 30, 'neue Sitzung ohne volle Runde verdrängt nichts');
add('neu-gueltig', { session: 'neu' }); tr.prune();
assert.strictEqual(tr.laps.filter(l => !['best', 'nass', 'merken', 'anderes'].includes(l.id)).length, 19, 'danach die letzten 19');
assert.ok(!has('a0') && has('a29') && has('neu-gueltig'));
assert.strictEqual(files(dir), tr.laps.length, 'Dateien mitgelöscht');
// Einstellung: mehr behalten löscht nichts, weniger zeigt erst an und löscht mit der nächsten Lap; Unsinn zählt als Standard
let max = 50; tr.keepLaps = () => max;
for (let i = 0; i < 20; i++) add('b' + i, { session: 'mitte' });
add('zuletzt', { session: 'zuletzt' });
const all = tr.laps.length;
assert.strictEqual(tr.store().drop, 0); tr.prune(); assert.strictEqual(tr.laps.length, all);
max = 20; const drop = tr.store().drop;
assert.ok(drop === 21 && tr.laps.length === all, 'nur angekündigt: ' + drop);
for (const v of [null, 0, 'x']) { max = v; assert.strictEqual(tr.store().drop, drop, 'Standard bei ' + v); }
max = 20; tr.prune(); assert.strictEqual(tr.laps.length, all - drop);
assert.ok(has('best') && has('nass') && has('merken') && has('zuletzt') && files(dir) === tr.laps.length);

// Ganze Fahrt: abgebrochene Runde, Sitzungen, „Behalten“
const dir2 = tmp(), t2 = new Training({ dir: dir2 });
let now = 0;
const drive = (lap, from, to, et0, meters = 50) => {
  for (let x = from; x <= to; x += 0.1) t2.update({
    info: { mSession: 1, mInRealtime: true, mTrackName: 'T', mLapDist: 5000, mCurrentET: et0 + x },
    player: { mElapsedTime: et0 + x, mLapStartET: et0, mLapNumber: lap, mLocalVel: { x: 50, y: 0, z: 0 }, mPos: { x: x * meters, z: 0 }, wheels: [], mVehicleName: 'V' },
    car: { mIsPlayer: true, mControl: 0, mLapDist: x * meters, mLastLapTime: lap === 2 ? 100 : 0, mVehicleName: 'V' },
  }, (now += 100));
};
const close = (lap, et0) => { drive(lap, 0, 0.3, et0); now += 4000; drive(lap, 0.4, 0.5, et0); };
drive(1, 0, 100, 1000); close(2, 1101);
drive(2, 0.6, 15, 1101); close(3, 1117);   // nach 15 s abgebrochen (750 von 5000 m)
const [l1, l2] = t2.laps;
assert.ok(l1.valid, 'volle Runde gültig: ' + l1.reason);
assert.ok(!l2.valid && l2.reason === 'Abgebrochen', 'abgebrochene Runde zählt nicht: ' + l2.reason);
assert.strictEqual(t2.bestFor('T', 'V'), l1.time);
assert.strictEqual(l2.session, l1.session, 'gleiche Sitzung');
assert.ok(t2.keepSession(l1.session, true) && t2.laps.every(l => l.keep));
drive(1, 0, 100, 10); close(2, 111);       // Uhr zurück = neue Sitzung
const l3 = t2.laps[t2.laps.length - 1];
assert.ok(l3.session !== l1.session && !l3.keep, 'neue Sitzung');
assert.ok(t2.setKeep(l3.id, true) && t2.laps[t2.laps.length - 1].keep);

// Altbestand: abgebrochene Runde wird nachträglich ungültig
const dir3 = tmp();
const put = (id, m, time) => {
  const x = Array.from({ length: 101 }, (_, i) => i * m / 100);
  fs.writeFileSync(path.join(dir3, id + '.json.gz'), zlib.gzipSync(JSON.stringify({ channels: { t: x.map((_, i) => i * time / 100), x, z: x.map(() => 0) } })));
  return { id, file: id + '.json.gz', track: 'I', vehicle: 'C', time, s1: 30, valid: true, reason: null, chk: 1 };
};
fs.writeFileSync(path.join(dir3, 'index.json'), JSON.stringify([put('voll', 3860, 92.9), put('kurz', 715, 14.77)]));
const [v, k] = new Training({ dir: dir3 }).laps;
assert.ok(v.valid && !k.valid && k.reason === 'Abgebrochen' && k.chk === 3);
for (const d of [dir, dir2, dir3]) fs.rmSync(d, { recursive: true });
console.log('training-keep ok');
