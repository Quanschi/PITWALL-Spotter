// Streckenvermessung: Mittellinie und Ränder aus Fahrten mit verschiedenen Linien.
const assert = require('assert');
const { addLap, outline } = require('../src/main/trackmap');

// Kreis mit Radius 100 m, Breite 12 m. off = Versatz nach innen (Fahrtrichtung links = -pl).
const lap = off => {
  const s = { d: [], x: [], z: [], pl: [], te: [], pit: [] };
  for (let m = 0; m < 600; m += 8) {
    const a = m / 100, r = 100 - off;
    s.d.push(m); s.x.push(r * Math.cos(a)); s.z.push(r * Math.sin(a));
    s.pl.push(-off); s.te.push(off >= 0 ? -6 : 6); s.pit.push(0);
  }
  return s;
};
let model = addLap({}, lap(3));
let line = outline(model);
assert.ok(line.every(p => Math.abs(Math.hypot(p.x, p.z) - 100) < 0.2), 'Mittellinie trotz versetzter Linie');
assert.ok(line.every(p => p.r === 6 && p.l === null), 'nur eine Seite befahren');
model = addLap(model, lap(-3));
line = outline(model);
assert.ok(line.filter(p => p.l === 6 && p.r === 6).length > line.length * 0.9, 'zweite Fahrt ergänzt die andere Seite');
const pit = lap(30); pit.pit.fill(1);
assert.deepStrictEqual(outline(addLap(JSON.parse(JSON.stringify(model)), pit)), line, 'Boxengasse zählt nicht');
for (let i = 0; i < 100; i++) addLap(model, lap(3));
assert.ok(Object.values(model).every(b => b.x.length <= 60), 'Datei wächst nicht endlos');
// Gemeinsames Modell: mehrere Laps -> laufendes Mittel, beide Ränder, klein.
const { merge } = require('../src/main/trackmap');
let shared = merge(undefined, lap(3));
shared = merge(shared, lap(-3));
const bins = Object.values(shared);
assert.ok(bins.every(([x, z, , , n]) => n >= 1 && Math.abs(Math.hypot(x, z) - 100) < 0.2));
assert.ok(bins.filter(b => b[2] === 6 && b[3] === 6).length > bins.length * 0.9);

// Curbs: Rad auf Untergrund 5 -> Abstand zur Mitte auf der richtigen Seite, daraus ein ganzer Curb am Rand.
const { addCurbs } = require('../src/main/trackmap');
const A = require('../src/renderer/analysis');
const drive = (off, from, to) => { // rechte Räder stehen zwischen from und to auf dem Curb
  const c = { d: [], x: [], z: [], surfFL: [], surfFR: [], surfRL: [], surfRR: [] };
  for (let m = 0; m < 600; m += 1) {
    const a = m / 100, r = 100 - off, on = m >= from && m <= to ? 5 : 0;
    c.d.push(m); c.x.push(r * Math.cos(a)); c.z.push(r * Math.sin(a)); c.surfFL.push(0); c.surfRL.push(0); c.surfFR.push(on); c.surfRR.push(on);
  }
  return c;
};
const count = m => outline(m).filter(p => p.c).length;
const inner = addCurbs(JSON.parse(JSON.stringify(model)), drive(5.7, 200, 230)), outer = addCurbs(JSON.parse(JSON.stringify(model)), drive(-5.7, 200, 230));
assert.ok(count(inner) >= 3 && count(outer) >= 3);
const sideOf = m => outline(m).filter(p => p.c).map(p => p.c[1] != null ? 'l' : 'r').filter((x, i, a) => a.indexOf(x) === i).join();
assert.strictEqual(sideOf(inner).length + sideOf(outer).length, 2);
assert.notStrictEqual(sideOf(inner), sideOf(outer), 'innen und außen sind verschiedene Seiten');
for (const [m, off] of [[inner, 5.7], [outer, -5.7]]) {
  // rechts neben dem Auto: Mitte - Versatz - 0,82 m, je nach Fahrtrichtung zur einen oder anderen Seite
  const want = [Math.abs(off + 0.82), Math.abs(off - 0.82)], got = outline(m).filter(p => p.c).map(p => p.c[1] ?? p.c[3]);
  assert.ok(got.every(v => want.some(w => Math.abs(w - v) < 0.3)), 'Abstand zur Mitte ' + got);
}
const gap2 = addCurbs(addCurbs(JSON.parse(JSON.stringify(model)), drive(5.7, 200, 210)), drive(5.7, 220, 230));
const shapes = A.curbShapes(outline(gap2));
assert.strictEqual(shapes.length, 1, 'kleine Lücke wird geschlossen');
assert.ok(shapes[0].p.slice(1, -1).every(([, a, b]) => Math.abs(a - 6) < 0.01 && b - a > 0.79 && b - a < 3.01), 'beginnt am Streckenrand');
assert.strictEqual(count(addCurbs(JSON.parse(JSON.stringify(model)), { d: [1], x: [1], z: [1] })), 0, 'alte Lap ohne Untergrund');
assert.ok(Object.values(merge(shared, lap(3), drive(5.7, 200, 230))).some(b => b[7]), 'Curbs auch im gemeinsamen Modell');
assert.ok(Object.values(merge(merge(shared, lap(3), drive(5.7, 200, 230)), lap(3))).some(b => b[7]), 'und bleiben dort');

// Teilen schreibt das Modell fort; hat jemand dazwischen gespeichert, wird neu gelesen.
const zlib = require('zlib');
const { Sync } = require('../src/main/sync');
(async () => {
  let row = null, clash = 1;
  const sync = new Sync({ storage: { getItem: () => null, setItem() {}, removeItem() {} }, onChange() {} });
  sync.db = { from: () => ({
    select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: row && JSON.parse(JSON.stringify(row)) }) }) }),
    insert: v => ({ select: async () => { row = { ...v, laps: 1 }; return { data: [v] }; } }),
    update: v => ({ eq: () => ({ eq: (_, laps) => ({ select: async () => {
      if (clash-- > 0) { row.laps++; return { data: [] }; }
      assert.strictEqual(laps, row.laps); row = { ...row, ...v }; return { data: [v] };
    } }) }) }),
  }) };
  const gz = zlib.gzipSync(JSON.stringify({ score: lap(3) }));
  await sync.shareTrack('T', gz);
  await sync.shareTrack('T', gz);
  assert.strictEqual(row.laps, 3, 'zweite Lap nach Konflikt gespeichert');
  await sync.shareTrack('T', zlib.gzipSync('{}'));
  assert.strictEqual(row.laps, 3, 'alte Lap ohne Streckendaten ändert nichts');
  console.log('trackmap ok');
})().catch(e => { console.error(e); process.exit(1); });
