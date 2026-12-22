// Daten für die 3D-Ansicht: Raster der Strecke, Runden im Takt von 0,1 s, gemessene Bewegung oder Schätzung.
const assert = require('assert');
const A = require('../src/renderer/analysis');
const T = require('../src/renderer/track3d');

const R = 200, len = 2 * Math.PI * R, v = 40; // Kreis, 40 m/s
const points = Array.from({ length: Math.floor(len / 5) }, (_, k) => { const a = k * 5 / R; return { d: k * 5, x: R * Math.cos(a), z: R * Math.sin(a), l: 6, r: 6, ...(k >= 20 && k <= 26 && { c: [6.2, 7.1, null, null] }) }; });
const channels = (measured) => {
  const c = { t: [], d: [], x: [], z: [], v: [], g: [], b: [], s: [], n: [], r: [], y: [] };
  for (let t = 0; t * v < len; t += 0.02) {
    const d = t * v, a = d / R;
    c.t.push(t); c.d.push(d); c.x.push(R * Math.cos(a)); c.z.push(R * Math.sin(a)); c.v.push(v * 3.6); c.g.push(0.2); c.b.push(0); c.s.push(0.1); c.n.push(t > 5 && t < 5.1 ? 0 : 4); c.r.push(7000); c.y.push(10 + Math.sin(a));
  }
  if (measured) for (const w of ['FL', 'FR', 'RL', 'RR']) c['rot' + w] = c.t.map(t => (t > 10 && t < 11 && w === 'FL' ? 0 : -v / 0.35));
  return c;
};
const slow = { t: Array.from({ length: 330 }, (_, i) => i / 10) };
for (const w of ['FL', 'FR', 'RL', 'RR']) slow['rh' + w] = slow.t.map(t => (t > 20 && t < 22 && w[0] === 'F' ? 0.04 : 0.06)); // bremst: Nase taucht ein
const time = len / v - 0.05;
const run = (m, cls) => A.prepare({ time, cls, slow: m ? slow : {} }, channels(m));
const D = T.data({ points, runs: [run(true, 'IC'), run(false, 'GT3')], zones: [[{ from: 100, end: 150, gas: 160 }], []], len });

assert.ok(Math.abs(D.step - 2.5) < 0.01 && D.x.length === Math.round(len / 2.5));
assert.ok(D.x.every((x, i) => Math.abs(Math.hypot(x, D.z[i]) - R) < 0.6), 'Mitte liegt auf dem Kreis, auch über Start/Ziel');
assert.ok(D.y.every(y => y > 8.9 && y < 11.1), 'Höhe aus den Runden');
assert.strictEqual(D.curbs.length, 1);
assert.ok(D.curbs[0].p.every(([i, a, b]) => i * D.step >= 97 && i * D.step <= 133 && b > a));
const [a, b] = D.runs;
assert.deepStrictEqual(D.cls, ['IC', 'GT3']);
assert.deepStrictEqual(a.zones, [[100, 160]], 'Bremsen bis Gas wie auf der Karte');
for (const L of D.runs) for (const k of ['x', 'z', 'd', 'v', 'g', 'b', 's', 'n', 'k']) assert.ok(L[k].length === a.x.length && L[k].every(Number.isFinite), k);
assert.ok(a.n.every(n => n === 4), 'kein Leerlauf beim Schalten');
assert.ok(Math.abs(a.d[100] - 10 * v) < 0.5, 'Stelle nach 10 s');
assert.ok(a.m && !b.m, 'gemessen nur, wo es Messwerte gibt');
assert.ok(a.m.spin[0][105] < 0.1 && a.m.spin[1][105] > 0.95, 'blockiertes Rad');
assert.ok(Math.abs(a.m.pitch[210]) > 0.005 && Math.abs(a.m.pitch[50]) < 1e-6 && Math.sign(a.m.pitch[210]) === -1, 'Nase taucht ein');
const free = T.data({ points: [], runs: [run(false, 'LMP2')], zones: [[]], len });
assert.ok(free.l.every(x => x === 6.5) && !free.curbs.length && free.x.every(Number.isFinite), 'ohne Vermessung ein Band um die Linie');
assert.strictEqual(T.brakeGap([[100, 300]], [[104, 200], [240, 300]], 104), 4);
assert.strictEqual(T.brakeGap([[100, 300]], [[104, 200], [240, 300]], 240), null, 'zweites Antippen zählt nicht als später');
assert.strictEqual(T.brakeGap([], [[104, 200]], 104), null);
// Umgebung: Boden bleibt unter der Straße (auch unter einer Brücke), kein Baum auf der Strecke
const road = Array.from({ length: 400 }, (_, i) => { const a = i / 200 * Math.PI; return [300 * Math.sin(a), i > 150 && i < 250 ? 12 : 4, 200 * Math.sin(2 * a)]; });
const S = T.scenery(road), gap = (x, z) => Math.min(...road.map(p => Math.hypot(p[0] - x, p[2] - z)));
assert.ok(S.land.every(Number.isFinite) && S.trees.length > 0 && S.trees.length / 7 / 48 < 6000);
for (let i = 0; i < S.land.length; i += 7) for (const p of road) if (Math.hypot(p[0] - S.land[i], p[2] - S.land[i + 2]) < 16) assert.ok(S.land[i + 1] < p[1], 'Boden unter der Straße');
for (let i = 0; i < S.trees.length; i += 7 * 48) assert.ok(gap(S.trees[i], S.trees[i + 2]) > 30, 'Baum neben der Strecke');
console.log('track3d ok');
