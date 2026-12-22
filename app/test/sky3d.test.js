// Wetter und Tageszeit der 3D-Ansicht: Stimmung aus Uhrzeit, Regen, Nässe und Wolken.
const assert = require('assert');
const { mood, at, lights, drizzle } = require('../src/renderer/sky3d');
const lum = m => m.low.reduce((a, b) => a + b), h = tod => mood({ tod: tod * 3600, rain: 0, wet: 0, cloud: 0 });

assert.deepStrictEqual(mood({ tod: null, rain: null, wet: null, cloud: null }), mood({ tod: 13.5 * 3600, rain: 0, wet: 0, cloud: 0 }), 'ohne Uhrzeit ist es Tag');
assert.ok(h(12.5).beam <= 0.05, 'am Tag hellt das Licht die Straße kaum auf');
assert.strictEqual(h(1).beam, 1);
assert.ok(lum(h(1)) < lum(h(6)) && lum(h(6)) < lum(h(12)), 'es wird hell');
assert.ok(h(20.6).low[0] > h(20.6).low[2] && h(12).low[2] > h(12).low[0], 'abends warm, tags blau');
for (let t = 0; t < 24; t += 0.1) { const a = h(t), b = h((t + 0.1) % 24); assert.ok(Math.abs(lum(a) - lum(b)) < 0.25, 'kein Sprung um ' + t); assert.ok([...a.top, ...a.low, ...a.gain, ...a.car, a.far, a.beam].every(Number.isFinite)); }
const wet = mood({ tod: 43200, rain: 0, wet: 0.4, cloud: 0 }), rain = mood({ tod: 43200, rain: 0.5, wet: 0, cloud: 0 });
assert.ok(wet.wet === 0.4 && wet.rain === 0, '40 % Nässe bleiben 40 %, auch ohne Regen');
assert.ok(rain.wet === 0 && rain.rain === 0.5 && rain.beam > 0.25 && lum(rain) < lum(h(12)), 'Regen ist dunkler, macht aber nichts nass, was LMU trocken meldet');
// Nieselregen bleibt Nieselregen: Tropfen im Verhältnis zur Stärke, kürzer, langsamer und blasser
const a = drizzle(0.1), b = drizzle(1);
assert.ok(drizzle(0).n === 0 && Math.abs(a.n / b.n - 0.1) < 0.01 && a.len < b.len && a.speed < b.speed && a.alpha < b.alpha);
// Verlauf der Runde: zwischen den Messwerten gerade, davor und danach der Randwert, über Mitternacht kein Rücklauf
const run = { env: { rain: 0.9 }, weather: { t: [0, 2, 4], rain: [0, 0.2, 0.4], wet: [0.4, 0.4, 0.6], cloud: [1, 1, 1], tod: [86398, 86400, 2] } };
assert.ok(Math.abs(at(run, 1).rain - 0.1) < 1e-9 && Math.abs(at(run, 3).wet - 0.5) < 1e-9 && at(run, 99).rain === 0.4 && at(run, 3).tod === 86400);
assert.deepStrictEqual(at({ env: { rain: 0.1, wetness: 0.4, cloud: 0.7, tod: 60 } }, 50), { tod: 60, rain: 0.1, wet: 0.4, cloud: 0.7 }, 'ältere Runden: ein Wert');
assert.strictEqual(mood(null).top, null, 'neutral');
// Scheinwerfer wie aufgezeichnet, auch wenn sie mitten in der Runde angehen
const dark = { slow: { t: [0, 10, 20], lights: [0, 1, 0] } };
assert.deepStrictEqual([0, 9.9, 10, 19, 25].map(t => lights(dark, t)), [0, 0, 1, 1, 0]);
assert.strictEqual(lights({ slow: { t: [0] } }, 1), null, 'nicht aufgezeichnet');
console.log('sky3d ok');
