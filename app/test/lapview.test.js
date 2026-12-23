// Lap für die Analyse: Kanäle ausgedünnt und gleich lang, Setup nur als Text, kaputte Dateien abgelehnt.
const assert = require('assert');
const zlib = require('zlib');
const { view } = require('../src/main/lapview');
const n = 10000, arr = f => Array.from({ length: n }, (_, i) => f(i));
const gz = o => zlib.gzipSync(JSON.stringify(o));
const v = view(gz({ time: 100, trackLen: 4000, cls: 'GT3', setup: { A: '1', B: 2 }, slow: { t: [0], bias: [0.5], lights: [1], geheim: [1] },
  channels: { t: arr(i => i / 100), d: arr(i => i), ax: arr(() => 9.81), az: arr(() => -19.62), te: arr(() => -6), pl: arr(() => 4), unbekannt: arr(() => 1) } }));
assert.strictEqual(v.channels.t.length, 5000);
assert.ok(Object.values(v.channels).every(a => a.length === 5000));
assert.ok(Math.abs(v.channels.gl[0] - 2) < 1e-9, 'Beschleunigen ist positiv');
assert.strictEqual(v.channels.edge[0], 2);
assert.strictEqual(v.channels.unbekannt, undefined);
assert.deepStrictEqual(v.setup, { A: '1' });
assert.deepStrictEqual(v.slow, { t: [0], bias: [0.5], lights: [1] });
const day = { t: [0, 2], rain: [0, 0.1], wet: [0, null], cloud: [1, 1], tod: [5, 7] }, ch = { t: arr(i => i / 100) };
assert.deepStrictEqual(view(gz({ time: 100, channels: ch, weather: { ...day, x: 1 } })).weather, day);
assert.strictEqual(view(gz({ time: 100, channels: ch, weather: { ...day, wet: ['a', 1] } })).weather, null, 'kaputtes Wetter wird verworfen');
assert.strictEqual(v.weather, null, 'ältere Runden ohne Verlauf');
assert.strictEqual(view(gz({ channels: {} })), null);
assert.throws(() => view(Buffer.from('kein gzip')));
console.log('lapview ok');

// Fremde Runde mit Text statt Zahlen: nichts davon kommt in der Oberfläche an.
{
  const evil = '<img src=x onerror=alert(1)>', n = 50, t = Array.from({ length: n }, (_, i) => i / 10);
  const v = require('../src/main/lapview').view(require('zlib').gzipSync(JSON.stringify({ time: evil, trackLen: evil, model: evil, compoundF: evil, channels: { t, v: t.map(() => evil), n: t.map(() => ({ toString: evil })) }, slow: { t: [0], tcSet: [evil], absSet: [evil] } })));
  require('assert').ok(!JSON.stringify(v).includes('<') && v.time === 0 && v.slow.tcSet[0] === null, 'Text in fremden Runden wird verworfen');
}
