const assert = require('assert');
const A = require('../src/renderer/analysis');

// Gerade, Bremsen, Scheitel, Gas: 1000 m, ein Messwert je 2 m
function lap(shift = 0, slow = 1) {
  const c = { t: [], d: [], x: [], z: [], v: [], g: [], b: [], n: [] };
  let t = 0;
  for (let d = 0; d <= 998; d += 2) {
    const braking = d >= 400 - shift && d < 500, v = d < 400 - shift ? 250 : d < 500 ? 250 - (d - 400 + shift) * 1.2 : Math.min(250, 130 - shift * 1.2 + (d - 500));
    c.d.push(d); c.t.push(t * slow); c.x.push(shift / 10); c.z.push(d); c.v.push(v);
    c.g.push(braking ? 0 : 1); c.b.push(braking ? 0.9 : 0); c.n.push(3);
    t += 2 / (Math.max(v, 60) / 3.6);
  }
  return A.prepare({ time: (t) * slow }, c);
}
const a = lap(), b = lap(0, 1.01);

// Zeitabstand am Ziel = Differenz der Rundenzeiten, am Start 0
const dl = A.delta(b, a, 1000);
assert.strictEqual(dl[0].dt, 0);
assert.ok(Math.abs(dl.at(-1).dt - (b.time - a.time)) < 1e-9);
assert.ok(dl.every(p => p.dt >= -1e-9), 'die langsamere Runde liegt nie vorn');

const z = A.brakes(a.c);
assert.strictEqual(z.length, 1);
assert.strictEqual(z[0].from, 400);
assert.strictEqual(z[0].gas, 500);

const k = A.corners(a.c);
assert.strictEqual(k.length, 1);
assert.ok(Math.abs(k[0].d - 500) <= 2, 'Scheitel bei 500 m, war ' + k[0].d);

// 5 m daneben -> Apex verfehlt, 0,5 m -> getroffen
assert.strictEqual(A.compareLine(lap(50).c, a.c, 998).apex[0].hit, false);
const near = A.compareLine(lap(5).c, a.c, 998);
assert.strictEqual(near.apex[0].hit, true);
assert.strictEqual(near.same, 1);

// Karte nicht gespiegelt: nach +z unterwegs, Fahrzeug rechts davon liegt bei -x (LMU: +x = links)
assert.deepStrictEqual(A.point(3, 7), [-3, 7]);

// Zurückrollen und Stillstand fallen weg
assert.deepStrictEqual(A.track({ d: [0, 5, 5, 4, 9], t: [0, 1, 2, 3, 4] }), { d: [0, 5, 9], t: [0, 1, 4] });
assert.strictEqual(A.consistency([100, 100, 100]).percent, 100);
assert.strictEqual(A.consistency([100]), null);
// Offizielle Kurven: Eintrag passend zu Strecke und Länge, Apex = Tempominimum nahe der Kurve
{
  const d = Array.from({ length: 4084 }, (_, i) => i), c = { d, t: d, x: d, z: d, g: d.map(() => 1), b: d.map(() => 0), n: d.map(() => 3), v: d.map(m => 200 - Math.max(0, 60 - Math.abs(m - 410))) };
  const rows = [{ track: 'Teststrecke', length_m: 4083.5, turns: [['1', 395], ['9', 3125]] }];
  const T = A.turns(A.turnDef(rows, 'Teststrecke', 4083.5), c);
  assert.strictEqual(T.map(k => k.n).join(' '), '1 9');
  assert.strictEqual(T[0].d, 410);
  assert.strictEqual(T[1].d, 3125); // kein Minimum: Kurvenmitte
  assert.strictEqual(A.turnDef(rows, 'Andere Strecke', 4083.5), null);
  assert.strictEqual(A.turnDef(rows, 'Teststrecke', 3000), null);
  assert.strictEqual(A.turns(null, c).length, 0);
}

// Zeitverlust je Kurve: Schnitt gegen die eigene beste Durchfahrt, mit Bremspunkt und Scheiteltempo
{
  const def = { track: 'T', length_m: 1000, turns: [['1', 500], ['2', 900]] };
  const good = lap(), early = lap(20);
  const L = A.timeLoss(def, [early, good], 1000);
  assert.strictEqual(L[0].n, '1');
  assert.strictEqual(L[0].best, good);
  assert.strictEqual(L[0].slowest, early);
  assert.ok(L[0].loss > 0 && L[0].loss < early.time - good.time + 1e-9);
  assert.strictEqual(L[0].brake, -10, 'im Schnitt 10 m früher gebremst');
  assert.ok(L[0].apex < -5, 'am Scheitel langsamer');
  assert.strictEqual(A.timeLoss(def, [good], 1000).length, 0);
  assert.strictEqual(A.timeLoss(null, [good, early], 1000).length, 0);
}

// Apex = Übergang von der Bremse aufs Gas, nicht die langsamste Stelle
{
  const d = Array.from({ length: 1001 }, (_, i) => i), c = { d, t: d.map(m => m / 40), x: d, z: d, n: d.map(() => 3), v: d.map(m => 200 - Math.max(0, 90 - Math.abs(m - 510))), b: d.map(m => m >= 400 && m < 480 ? 0.8 : 0), g: d.map(m => m >= 400 && m < 492 ? 0 : 1) };
  const def = { length_m: 1000, turns: [['1', 500]] };
  assert.strictEqual(A.turns(def, c)[0].d, 492);
  const s = A.turnStats({ c }, A.turnRanges([{ n: '1', d: 492 }], 1000)[0]);
  assert.strictEqual(s.apex, 492); assert.strictEqual(s.roll, 13); assert.strictEqual(s.brake, 92);
  assert.strictEqual(A.turns(def, { ...c, b: d.map(() => 0) })[0].d, 510, 'ohne Bremsen: langsamste Stelle');
}

// Kurvenwerte: Bremspunkt, Gas und Tempo am Apex; Bereiche überschneiden sich nicht
{
  const R = A.turnRanges([{ n: '1', d: 500 }, { n: '2', d: 560 }], 1000);
  assert.deepStrictEqual(R.map(r => r.seg), [[0, 530], [530, 1000]]);
  assert.deepStrictEqual(R[0].near, [380, 530]);
  const s = A.turnStats(lap(), A.turnRanges([{ n: '1', d: 500 }], 1000)[0]);
  assert.strictEqual(s.apex, 500);
  assert.strictEqual(s.brake, 100);
  assert.strictEqual(s.lift, 100);
  assert.strictEqual(s.roll, 2, 'von der Bremse bis aufs Gas');
  assert.ok(Math.abs(s.v - 130) < 0.01);
}
// Innen/außen: Rechts- und Linkskurve, Runde a fährt den kleineren Radius
for (const side of [1, -1]) {
  const arc = r => { const c = { d: [], x: [], z: [] }; for (let i = 0; i <= 157; i++) { const w = i / 100; c.d.push(i); c.x.push(side * (100 - r * Math.cos(w))); c.z.push(r * Math.sin(w)); } return c; };
  assert.ok(Math.abs(A.inside(arc(97), arc(100), 78) - 3) < 0.05, 'innen ist positiv');
  assert.ok(A.inside(arc(102), arc(100), 78) < -1.9);
}

// Apex: engste Stelle am inneren Rand, nicht die langsamste und nicht der Gaspunkt
{
  const zlib = require('zlib'), { view } = require('../src/main/lapview');
  // Gerade, 90° rechts (Radius 100 m, Meter 300 bis 457), Gerade. Das Auto kommt bei 420 m innen am nächsten.
  const d = Array.from({ length: 401 }, (_, i) => i * 2), L = 157, w = m => Math.min(1, Math.max(0, (m - 300) / L)) * Math.PI / 2;
  const x = [0], z = [0];
  for (let i = 1; i < d.length; i++) { const h = w(d[i] - 1); x.push(x[i - 1] + 2 * Math.sin(h)); z.push(z[i - 1] + 2 * Math.cos(h)); }
  const lat = m => 5 - 10 * Math.min(1, Math.abs(m - 420) / 100), sd = [799, ...Array.from({ length: 80 }, (_, i) => 3 + i * 10)]; // erster Wert noch von der Vorrunde
  const score = { d: sd, pl: sd.map(lat), te: sd.map(m => lat(m) < 0 ? -6 : 6) };
  const b = d.map(m => m >= 250 && m <= 340 ? 1 : 0), g = b.map((v, i) => v || (d[i] > 250 && d[i] < 360) ? 0 : 1);
  const file = s => zlib.gzipSync(JSON.stringify({ time: 20, channels: { t: d.map(m => m / 40), d, x, z, v: d.map(m => 100 + Math.abs(m - 380) / 4), g, b, n: d.map(() => 3) }, score: s }));
  const def = { length_m: 800, turns: [['1', 380]] }, c = A.track(view(file(score)).channels);
  const k = A.turns(def, c)[0], s = A.turnStats({ c }, A.turnRanges([k], 800)[0]);
  assert(Math.abs(k.d - 420) <= 4, 'Apex bei ' + k.d); assert.strictEqual(s.apex, k.d);
  assert(Math.abs(s.edge - 1) < 0.5, 'Rand ' + s.edge); assert(Math.abs(s.gasAt - 360) <= 2, 'Gas ' + s.gasAt); assert.strictEqual(s.out, A.at(c, 'v', k.d + 100));
  const left = { ...score, pl: score.pl.map(v => -v), te: score.te.map(v => -v) }; // innen nie erreicht: offizieller Punkt
  const far = A.turns(def, A.track(view(file({ ...left, pl: left.pl.map(() => -4) })).channels))[0];
  assert.strictEqual(far.d, 380);
  assert.strictEqual(A.turns(def, A.track(view(file(undefined)).channels))[0].d, 360, 'ohne Randdaten: Gaspunkt');
}

// Zeitgewinn-Karte: a verliert zwischen 400 und 600 m, sonst gleich schnell
{
  const d = Array.from({ length: 501 }, (_, i) => i * 2), t = d.map(m => m / 50), a = { time: 20.2, c: { d, t: t.map((x, i) => x + 0.2 * Math.min(1, Math.max(0, (d[i] - 400) / 200))) } }, b = { time: 20, c: { d, t } };
  const g = A.gainMap(a, b, 1000), at = m => g[Math.round(m / 5)];
  assert.strictEqual(g.length, 200); assert(at(500) > 0.95 && Math.abs(at(200)) < 0.01 && Math.abs(at(800)) < 0.01);
  assert(g.every((v, i) => !i || Math.abs(v - g[i - 1]) < 0.15), 'weicher Übergang'); // keine Sprünge
  assert(A.gainMap(b, a, 1000)[100] < -0.95);
  assert(A.gainMap(b, b, 1000).every(v => v === 0));
}

console.log('analysis ok');
