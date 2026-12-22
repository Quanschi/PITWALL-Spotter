// Trainings-Overlay: Wahl der Vergleichsrunde und Rückfall auf die eigene beste.
const assert = require('assert'), zlib = require('zlib');
const { CoachLive } = require('../src/main/coachlive');
const channels = { t: [], d: [], x: [], z: [], v: [], g: [], b: [], s: [], n: [], r: [] };
for (let d = 0; d <= 1000; d += 2) { const k = d >= 500 && d < 560; for (const [q, v] of Object.entries({ t: d / 50, d, x: d, z: 0, v: k ? 100 : 200, g: +!k, b: +k, s: 0, n: 4, r: 6000 })) channels[q].push(v); }
const gz = zlib.gzipSync(JSON.stringify({ time: 20, trackLen: 1000, channels }));
const wait = () => new Promise(r => setTimeout(r, 20));
const F = (d, t) => ({ d, t, v: 200, g: 1, b: 0, track: 'A', car: 'BMW' });
(async () => {
  const L = (id, time, x = {}) => ({ id, time, valid: true, track: 'A', model: 'BMW', vehicle: '#1', ...x });
  const training = { laps: [L('a', 21), L('b', 20), L('c', 22), L('d', 10, { model: 'Porsche' }), L('e', 9, { valid: false })], read: id => id === 'weg' ? null : { gz } };
  const set = { trainRef: 'best', trainRefLap: null, coach: {} }, sent = [];
  const sync = { fastestLap: async () => ({ driver_name: 'Jonas', lap_time: '19.5', file_path: 'u/x' }), fetchLap: async () => gz };
  const c = new CoachLive({ training, sync, settings: { get: k => set[k] }, turns: async () => [], send: x => sent.push(x) });
  assert.strictEqual(c.choose('A', 'BMW').key, 'L:b');
  set.trainRef = 'last'; assert.strictEqual(c.choose('A', 'BMW').key, 'L:c');
  set.trainRef = 'team'; assert.strictEqual(c.choose('A', 'BMW').key, 'L:b', 'bis die Team-Runde da ist');
  await wait(); assert.strictEqual(c.choose('A', 'BMW').name, 'Jonas');
  set.trainRef = 'pick'; set.trainRefLap = { key: 'T:u/x', name: 'Tim', time: 19, track: 'B' };
  assert.strictEqual(c.choose('A', 'BMW').key, 'L:b', 'andere Strecke zählt nicht');
  assert.strictEqual(c.choose('B', 'BMW').name, 'Tim');
  assert.strictEqual(c.choose('C', 'BMW'), null);
  // gelöschte Runde -> beste
  set.trainRefLap = { key: 'L:weg', name: 'Ich', time: 19, track: 'A' };
  training.onFrame(F(100, 1)); await wait(); c.checkedAt = 0; training.onFrame(F(102, 1.1)); await wait();
  c.sentAt = 0; training.onFrame(F(400, 2));
  assert.strictEqual(sent.at(-1).ref.name, 'Beste'); assert.strictEqual(sent.at(-1).view.big, '100 m');
  training.onLap({ time: 21, valid: true }, channels); c.sentAt = 0; training.onFrame(F(402, 2.1));
  assert.strictEqual(sent.at(-1).lap.same, 100);
  training.onLap({ time: 60, valid: false, reason: 'Out-Lap' }, channels); assert.strictEqual(c.lap.time, 21);
  console.log('coachlive ok');
})().catch(e => { console.error(e); process.exit(1); });
