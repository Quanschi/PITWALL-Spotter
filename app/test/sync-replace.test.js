// Eine schnellere geteilte Runde ersetzt die eigene langsamere (gleiche Strecke, gleiches Auto).
const assert = require('assert');
const { Sync } = require('../src/main/sync');

const rows = [
  { id: 'me/alt.json.gz', user_id: 'me', track: 'T', vehicle: 'C', lap_time: 110, wetness: 0.5 },
  { id: 'me/trocken.json.gz', user_id: 'me', track: 'T', vehicle: 'C', lap_time: 111, wetness: null }, // die neue ist nass
  { id: 'me/schneller.json.gz', user_id: 'me', track: 'T', vehicle: 'C', lap_time: 100 },
  { id: 'me/anderes-auto.json.gz', user_id: 'me', track: 'T', vehicle: 'D', lap_time: 120 },
  { id: 'du/fremd.json.gz', user_id: 'du', track: 'T', vehicle: 'C', lap_time: 130 },
];
const removed = [];
const query = () => {
  const f = [];
  const q = {
    select: () => q, eq: (k, v) => (f.push(r => r[k] === v), q), in: (k, v) => (f.push(r => v.includes(r[k])), q), gt: (k, v) => (f.push(r => r[k] > v), q),
    delete: () => ({ eq: (k, v) => { rows.splice(rows.findIndex(r => r[k] === v), 1); return Promise.resolve({}); } }),
    upsert: row => { rows.push(row); return Promise.resolve({}); },
    then: (ok, bad) => Promise.resolve({ data: rows.filter(r => f.every(x => x(r))) }).then(ok, bad),
  };
  return q;
};
const self = Object.assign(Object.create(Sync.prototype), {
  user: { id: 'me' }, profile: { username: 'A' }, log: () => {}, shareTrack: async () => {},
  db: { from: query, storage: { from: () => ({ upload: async () => ({}), remove: async p => { removed.push(...p); return {}; } }) } },
});

(async () => {
  const zlib = require('zlib'), gz = zlib.gzipSync(JSON.stringify({ setup: { VM_REAR_WING: '3' }, channels: {} })), sent = [];
  self.db.storage.from = () => ({ upload: async (p, body) => { sent.push(JSON.parse(zlib.gunzipSync(body))); return {}; }, remove: async p => { removed.push(...p); return {}; } });
  const res = await self.shareLap({ id: 'neu', track: 'T', vehicle: 'C', time: 105, wetness: 0.4, at: Date.now() }, gz);
  assert.strictEqual(sent[0].setup, undefined, 'ohne Haken geht kein Setup mit');
  await self.shareLap({ id: 'mit', track: 'T', vehicle: 'E', time: 105, at: Date.now() }, gz, true);
  assert.strictEqual(sent[1].setup.VM_REAR_WING, '3', 'mit Haken geht es mit');
  rows.splice(rows.findIndex(r => r.id === 'me/mit.json.gz'), 1);
  assert.ok(res.ok);
  assert.strictEqual(rows.find(r => r.id === 'me/neu.json.gz').wetness, 0.4, 'Nässe geht mit in die Teamliste');
  // Mit Modell geteilt: ersetzt auch die alte Runde, die noch unter dem Lackierungsnamen steht
  rows.push({ id: 'me/lack.json.gz', user_id: 'me', track: 'U', vehicle: 'BMW Team #1', lap_time: 110 });
  const m = await self.shareLap({ id: 'modell', track: 'U', vehicle: 'BMW Team #1', model: 'BMW M4 LMGT3', time: 105, at: Date.now() }, gz);
  assert.deepStrictEqual(m.replaced, ['lack']);
  assert.strictEqual(rows.find(r => r.id === 'me/modell.json.gz').vehicle, 'BMW M4 LMGT3');
  rows.splice(rows.findIndex(r => r.id === 'me/modell.json.gz'), 1); removed.length = 1;
  assert.deepStrictEqual(res.replaced, ['alt'], 'nur die eigene langsamere im selben Auto bei gleichem Wetter');
  assert.deepStrictEqual(removed, ['me/alt.json.gz']);
  assert.deepStrictEqual(rows.map(r => r.id).sort(), ['du/fremd.json.gz', 'me/anderes-auto.json.gz', 'me/neu.json.gz', 'me/schneller.json.gz', 'me/trocken.json.gz']);
  console.log('sync-replace ok');
})().catch(e => { console.error(e); process.exit(1); });
