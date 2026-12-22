// Lap für die Analyse: Kanäle ausgedünnt und gleich lang, Setup nur als Text, kaputte Dateien abgelehnt.
const assert = require('assert');
const zlib = require('zlib');
const { view } = require('../src/main/lapview');
const n = 10000, arr = f => Array.from({ length: n }, (_, i) => f(i));
const gz = o => zlib.gzipSync(JSON.stringify(o));
const v = view(gz({ time: 100, trackLen: 4000, cls: 'GT3', setup: { A: '1', B: 2 }, slow: { t: [0], bias: [0.5], geheim: [1] },
  channels: { t: arr(i => i / 100), d: arr(i => i), ax: arr(() => 9.81), az: arr(() => -19.62), te: arr(() => -6), pl: arr(() => 4), unbekannt: arr(() => 1) } }));
assert.strictEqual(v.channels.t.length, 5000);
assert.ok(Object.values(v.channels).every(a => a.length === 5000));
assert.ok(Math.abs(v.channels.gl[0] - 2) < 1e-9, 'Beschleunigen ist positiv');
assert.strictEqual(v.channels.edge[0], 2);
assert.strictEqual(v.channels.unbekannt, undefined);
assert.deepStrictEqual(v.setup, { A: '1' });
assert.deepStrictEqual(v.slow, { t: [0], bias: [0.5] });
assert.strictEqual(view(gz({ channels: {} })), null);
assert.throws(() => view(Buffer.from('kein gzip')));
console.log('lapview ok');
