// Zeitverlust je Vorfall: gegen den Median der 5 normalen Laps davor, „danach“ gegen denselben Bezug.
const assert = require('assert');
const { incidentLoss } = require('../src/main/engine');
const laps = [];
for (let n = 80; n <= 95; n++) laps.push({ lap: n, lap_time: 108.5, clean: true, pit: false });
laps.find(l => l.lap === 84).lap_time = 113.0;            // Kontakt L 84 (Lap nicht „sauber“)
laps.find(l => l.lap === 84).clean = false;
laps.find(l => l.lap === 86).lap_time = 120.0; laps.find(l => l.lap === 86).yellow = true; laps.find(l => l.lap === 86).clean = false; // Gelb zählt normal
laps.find(l => l.lap === 90).lap_time = 112.7; laps.find(l => l.lap === 90).clean = false; // Kontakt L 90
for (const n of [91, 92, 93]) laps.find(l => l.lap === n).lap_time = 109.1;               // Schaden kostet danach 0,6 s
laps.find(l => l.lap === 94).pit = true; laps.find(l => l.lap === 94).lap_time = 177.8;  // Box: zählt nicht
const r = incidentLoss([{ id: 'a', lap: 84 }, { id: 'b', lap: 90 }, { id: 'c', lap: 94 }, { id: 'd', lap: 81 }], laps);
assert.strictEqual(r.a.lost, 4.5, 'L 84: 113,0 − 108,5');
assert.strictEqual(r.b.ref, 108.5, 'Median trotz Gelb-Lap 120 s');
assert.strictEqual(r.b.lost, 4.2, 'L 90: 112,7 − 108,5');
assert.strictEqual(r.b.after, 0.6, 'danach 109,1 − 108,5 (nur bis zur Box in L 94)');
assert.strictEqual(r.b.afterN, 3);
assert.strictEqual(r.c, undefined, 'Box-Lap: kein Wert');
assert.strictEqual(r.d, undefined, 'zu wenig Laps davor');
console.log('incident-loss ok');
