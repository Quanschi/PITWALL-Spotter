// Neuberechnung mit Zeitverlust pro Stopp (Rennen 20.12.: Ø-Lap 108,7 s, ein Stopp kostet ~95 s, VE 2,9 %/Lap → max. 34 Laps).
const assert = require('assert');
const P = require('../src/main/plan');
const team = { id: 't', resource_type: 'VE', consumption_per_lap: 2.9 };
const stints = [0, 1, 2, 3, 4].map(i => ({ id: 's' + i, position: i, laps: 34, duration_minutes: 61 }));
const base = { team, stints, idx: 0, remainingMinutes: 240, lapTime: 108.7 };

const old = P.replanAfter(base);
const laps = r => stints.slice(1).map(s => (r.patches.find(p => p.id === s.id) || s).laps);
assert.deepEqual(laps(old), [34, 34, 34, 31], 'ohne Stoppzeit: 133 Laps');

const r = P.replanAfter({ ...base, pitLoss: 95 });
assert.deepEqual(laps(r), [34, 34, 34, 27], 'mit 4 Stopps à 95 s: 129 Laps');
const mins = stints.slice(1).map(s => (r.patches.find(p => p.id === s.id) || s).duration_minutes);
assert.equal(mins.reduce((a, b) => a + b, 0), 240, 'letzter Stint endet mit dem Rennen');
assert.equal(r.newStints.length, 0); assert.equal(r.dropped.length, 0);

// Weniger Zeit: Stopp fällt weg, dadurch wieder mehr Fahrzeit – Rechnung muss stabil bleiben.
const r2 = P.replanAfter({ ...base, remainingMinutes: 125, pitLoss: 95 });
const l2 = stints.slice(1).map(s => (r2.patches.find(p => p.id === s.id) || s).laps);
assert.deepEqual(l2, [34, 34, 0, 0], '2 Stopps: (125 − 3,2 min) / 108,7 s = 68 Laps');

console.log('plan-pitloss ok');
