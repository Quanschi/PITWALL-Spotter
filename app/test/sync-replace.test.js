// Eine schnellere geteilte Runde ersetzt die eigene langsamere (gleiche Strecke, gleiches Auto).
const assert = require('assert');
const { Sync } = require('../src/main/sync');

const rows = [
  { id: 'me/alt.json.gz', user_id: 'me', track: 'T', vehicle: 'C', lap_time: 110 },
  { id: 'me/schneller.json.gz', user_id: 'me', track: 'T', vehicle: 'C', lap_time: 100 },
  { id: 'me/anderes-auto.json.gz', user_id: 'me', track: 'T', vehicle: 'D', lap_time: 120 },
  { id: 'du/fremd.json.gz', user_id: 'du', track: 'T', vehicle: 'C', lap_time: 130 },
];
const removed = [];
const query = () => {
  const f = [];
  const q = {
    select: () => q, eq: (k, v) => (f.push(r => r[k] === v), q), gt: (k, v) => (f.push(r => r[k] > v), q),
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
  const res = await self.shareLap({ id: 'neu', track: 'T', vehicle: 'C', time: 105, at: Date.now() }, Buffer.from(''));
  assert.ok(res.ok);
  assert.deepStrictEqual(res.replaced, ['alt'], 'nur die eigene langsamere im selben Auto');
  assert.deepStrictEqual(removed, ['me/alt.json.gz']);
  assert.deepStrictEqual(rows.map(r => r.id).sort(), ['du/fremd.json.gz', 'me/anderes-auto.json.gz', 'me/neu.json.gz', 'me/schneller.json.gz']);
  console.log('sync-replace ok');
})().catch(e => { console.error(e); process.exit(1); });
