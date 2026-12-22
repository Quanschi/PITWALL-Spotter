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
