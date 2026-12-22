// Rückgängig im Stintplan: nur das neueste Neurechnen und nur, solange kein geänderter Stint vorbei ist.
const assert = require('assert');
const { lastReplan } = require('../src/main/engine');
const c = { id: 'c1', undone_at: null, lap_time: '107.9', from_position: 5 }, cur = { position: 4 };
assert.strictEqual(lastReplan([c], cur), 'c1');
assert.strictEqual(lastReplan([{ ...c, from_position: 4 }], cur), 'c1', 'laufender Stint verlängert');
assert.strictEqual(lastReplan([{ ...c, from_position: 3 }], cur), null, 'geänderter Stint ist vorbei');
assert.strictEqual(lastReplan([{ ...c, undone_at: 'x' }], cur), null);
assert.strictEqual(lastReplan([{ id: 'c2', lap_time: null, from_position: 6 }, c], cur), null, 'danach wurde ein Stint verschoben');
assert.strictEqual(lastReplan([], cur), null); assert.strictEqual(lastReplan([c], null), null);
console.log('last-replan ok');
