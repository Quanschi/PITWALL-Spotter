// Trainings-Overlay: Bremsansage genau am Bremspunkt der Vergleichsrunde, Rückmeldung, Auswertung.
const assert = require('assert');
const { Coach, OPTIONS } = require('../src/main/coach');

// 2000-m-Runde mit zwei Kurven: bremst bei 500 und 1500, löst nach 60 m, Gas nach 100 m
const LEN = 2000;
function lap(shift = 0, v0 = 50) {
  const c = { t: [], d: [], x: [], z: [], v: [], g: [], b: [], n: [] };
  for (let d = 0; d <= LEN; d++) {
    const k = [500, 1500].map(p => d - p - shift).find(x => x >= 0 && x < 100);
    c.t.push(d / v0); c.d.push(d); c.x.push(1000 * Math.sin(d / LEN * 2 * Math.PI)); c.z.push(1000 * Math.cos(d / LEN * 2 * Math.PI));
    c.b.push(k == null ? 0 : k < 60 ? 1 : k < 90 ? 0.3 : 0); c.g.push(k == null ? 1 : 0); c.v.push(200 - ([500, 1500].map(p => d - p - shift).find(x => x >= 0 && x <= 100) ?? 0)); c.n.push(k == null ? 5 : 3);
  }
  return { time: LEN / v0, trackLen: LEN, channels: c };
}
const def = { length_m: LEN, turns: [['1', 600], ['6', 1600]] };
const drive = (coach, own, opts = OPTIONS, from = 0, to = LEN, t0 = 0) => { const c = own.channels, out = []; for (let i = from; i < to; i++) out.push([c.d[i], coach.frame({ d: c.d[i], t: t0 + c.t[i], v: c.v[i], g: c.g[i], b: c.b[i] }, opts)]); return out; };

{
  const co = new Coach();
  assert.strictEqual(co.frame({ d: 10, t: 0, v: 1, g: 0, b: 0 }), null, 'ohne Vergleichsrunde nichts');
  assert(co.setRef(lap(), 'Jonas', def));
  const at = Object.fromEntries(drive(co, lap(12)));
  assert.strictEqual(at[299].kind, 'next'); assert.strictEqual(at[299].label, 'T1');
  assert.strictEqual(at[300].big, '200 m'); assert.strictEqual(at[450].big, '50 m');
  assert.strictEqual(at[499].kind, 'count'); assert.strictEqual(at[500].kind, 'brake', 'genau am Bremspunkt, ohne Versatz');
  assert.strictEqual(at[570].kind, 'release'); assert.strictEqual(at[605].kind, 'gas');
  const fb = Object.values(at).find(v => v.kind === 'feedback');
  assert.strictEqual(fb.big, '12 m später'); assert(/Min. 100 · Jonas 100/.test(fb.foot[1]), fb.foot[1]);
  assert.strictEqual(at[1500].label, 'T6'); assert.strictEqual(at[1500].kind, 'brake');
  // über Start/Ziel: die nächste Runde zählt wieder auf T1
  const two = Object.fromEntries(drive(co, lap(), OPTIONS, 0, 600, 40));
  assert.strictEqual(two[500].kind, 'brake');
  // Zurück in die Box: springt sauber an die neue Stelle
  assert.strictEqual(co.frame({ d: 1450, t: 60, v: 200, g: 1, b: 0 }).big, '50 m');
}
{ // Abschaltbare Teile
  const co = new Coach(); co.setRef(lap(), 'Jonas', null);
  const at = Object.fromEntries(drive(co, lap(), { ...OPTIONS, meters: false, gas: false, feedback: false }));
  assert.strictEqual(at[350].big, 'als Nächstes'); assert.strictEqual(at[420].big, 'gleich bremsen'); assert.strictEqual(at[420].label, 'Kurve');
  assert.strictEqual(at[500].kind, 'brake');
  const kinds = new Set(Object.values(at).map(v => v.kind));
  assert(!kinds.has('release') && !kinds.has('gas') && !kinds.has('feedback'), [...kinds].join());
}
{ // Bremspunkt kurz nach Start/Ziel wird schon vor der Linie angesagt
  const l = lap(); for (let i = 0; i <= LEN; i++) l.channels.b[i] = i >= 100 && i < 160 ? 1 : 0;
  for (let i = 0; i <= LEN; i++) l.channels.g[i] = i >= 100 && i < 200 ? 0 : 1;
  const co = new Coach(); co.setRef(l, 'Jonas', null);
  assert.strictEqual(co.frame({ d: 1950, t: 0, v: 200, g: 1, b: 0 }).big, '150 m');
}
{ // Auswertung
  const co = new Coach(); co.setRef(lap(), 'Jonas', def);
  const own = lap(); own.channels.x = own.channels.x.map((x, i) => i > 1200 ? x * 1.02 : x); own.channels.z = own.channels.z.map((z, i) => i > 1200 ? z * 1.02 : z);
  const e = co.evaluate(40.5, own.channels);
  assert.strictEqual(Math.round(e.diff * 10), 5); assert.strictEqual(e.same, 60);
  assert.deepStrictEqual(e.apex, [{ n: '1', hit: true }, { n: '6', hit: false }]);
  const free = new Coach(); free.setRef(lap(), 'Jonas', null);
  assert.deepStrictEqual(free.evaluate(40.5, own.channels).apex, [], 'ohne offizielle Kurven keine Apex-Zählung');
}
{
  // LMU meldet die Meter verzögert: der Ort auf der Linie zählt, auch 3 m daneben
  const co = new Coach(), c = lap().channels; co.setRef(lap(), 'Jonas', def);
  for (const i of [450, 499, 501, 1500]) {
    const q = 1003 / 1000, f = { x: c.x[i] * q, z: c.z[i] * q };
    assert(Math.abs(co.locate({ ...f, d: i - 14 }) - i) < 0.05, 'Meter ' + i);
  }
  assert.strictEqual(co.locate({ d: 700, x: 5000, z: 5000 }), 700, 'weit weg: LMUs Meter');
  assert.strictEqual(co.locate({ d: 700 }), 700, 'ohne Ort: LMUs Meter');
}
console.log('coach ok');
