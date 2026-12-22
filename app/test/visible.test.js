// Overlays nur in Training, Quali und Rennen, nie im Menü
const assert = require('assert');
const { Place, training, race } = require('../src/main/visible');
const d = (et, rt, n = 3) => ({ info: { mCurrentET: et, mInRealtime: rt }, vehicles: Array(n).fill({}) });
{
  const p = new Place();
  assert.strictEqual(p.update(null, 0), null, 'LMU aus');
  assert.strictEqual(p.update(d(50, true), 10000), null, 'alter Stand im Hauptmenü beim App-Start');
  assert.strictEqual(p.update(d(50, true), 10200), null);
  assert.strictEqual(p.update(d(50.2, false), 10400), 'monitor');
  assert.strictEqual(p.update(d(50.4, true), 10600), 'car');
  assert.strictEqual(p.update(d(50.4, true), 12000), 'car', 'kurzer Hänger blendet nichts aus');
  assert.strictEqual(p.update(d(50.4, true), 12700), null, 'zurück im Hauptmenü');
  assert.strictEqual(p.update(d(0.2, true), 20000), 'car', 'neue Session');
  assert.strictEqual(p.update(d(0.4, true, 0), 20200), null, 'keine Autos');
}
const t = { place: 'car', kind: 'training', status: 'rec' };
assert(training(t) && training({ ...t, status: 'pause' }));
for (const x of [{ place: null }, { place: 'monitor' }, { kind: 'race' }, { status: null }]) assert(!training({ ...t, ...x }), JSON.stringify(x));
const r = { place: 'car', kind: 'race', mode: 'auto', driving: false, finished: false, whenDriving: 'hide', inPits: false };
assert(race(r) && race({ ...r, kind: 'quali' }) && race({ ...r, place: 'monitor' }), 'Spotter');
for (const x of [{ place: null }, { kind: 'training' }, { kind: null }, { driving: true }, { driving: true, whenDriving: 'show', place: 'monitor' }, { mode: 'driver' }, { driving: true, whenDriving: 'box' }, { place: null, finished: true }, { place: null, mode: 'spotter' }]) assert(!race({ ...r, ...x }), JSON.stringify(x));
assert(race({ ...r, driving: true, whenDriving: 'show' }) && race({ ...r, driving: true, whenDriving: 'box', inPits: true }));
assert(race({ ...r, driving: true, finished: true, place: 'monitor' }), 'Ergebnis nach dem Ziel');
assert(race({ ...r, driving: true, mode: 'spotter', place: 'monitor' }));
console.log('visible ok');
