'use strict';
// Rundenliste: Die eigene schnellste gültige Runde je Strecke und Auto wird hervorgehoben, nie eine vom Team.
const assert = require('assert'), fs = require('fs'), vm = require('vm'), path = require('path');
const ctx = { window: {}, localStorage: { getItem: () => null, setItem() {} }, document: {} };
ctx.Analysis = require('../src/renderer/analysis');
vm.createContext(ctx);
vm.runInContext(fs.readFileSync(path.join(__dirname, '../src/renderer/training-home.js'), 'utf8'), ctx);
const { ownBest } = ctx.window.TrainingHome;
const l = (key, time, o = {}) => ({ key, time, own: true, valid: true, track: 'Monza', car: 'M4', ...o });
const r = [...ownBest([l('a', 110), l('b', 108), l('c', 107, { valid: false }), l('d', 105, { own: false }), l('e', 112, { car: '296' }), l('f', 90, { track: 'Imola' }), l('g', 91, { track: 'Imola' }), l('h', 0)])].sort();
assert.deepStrictEqual(r, ['b', 'e', 'f']);
assert.strictEqual(ownBest([]).size, 0);
console.log('ownbest ok');
