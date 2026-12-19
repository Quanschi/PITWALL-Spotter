const assert = require('assert');
const P = require('../src/main/plan');
const team = { id: 't', resource_type: 'VE', consumption_per_lap: 3.5, max_stint_minutes: null };
// 28 Laps pro Stint bei 3,5 %/Lap
assert.equal(P.computeMaxLapsPerStint(team, 107.5), 28);
const mk = (i, laps, who) => ({ id: 's' + i, position: i, laps, duration_minutes: Math.round(laps * 107.5 / 60), user_id: who, driver_name: who, spotter_id: null, spotter_name: 'J' + i });
const stints = [mk(0, 28, 'A'), mk(1, 28, 'B'), mk(2, 28, 'C'), mk(3, 28, 'A'), mk(4, 20, 'B')];
// Langsamer: 108,9 statt 107,5 – Rest des Rennens nach Stint 2
const r = P.proposeReplan({ team, stints, currentIdx: 1, timeRemainingSeconds: 3 * 28 * 107.5 + 20 * 107.5 + 16 * 107.5, avgLap: 108.9, lapsDoneInStint: 12 });
assert.ok(r.patches.every(p => !('user_id' in p) && !('driver_name' in p)), 'Fahrer bleiben');
const total = r.patches.reduce((a, p) => a + p.laps, 0) + r.newStints.reduce((a, s) => a + s.laps, 0);
assert.ok(total > 0);
// Neuer Stint, wenn deutlich mehr Zeit übrig ist
const r2 = P.replanAfter({ team, stints, idx: 1, remainingMinutes: 3 * 28 * 107.5 / 60 + 30, lapTime: 107.5 });
assert.equal(r2.newStints.length, 1);
// Verschieben: Stint 4 (A) auf Platz 2, Stint 3 gesperrt
const pr = P.reorderPeople(stints, [2, 4], 4, 2);
assert.deepEqual(pr.map(p => [p.id, p.driver_name]), [['s2', 'B'], ['s4', 'C']]);
assert.ok(pr.every(p => !('laps' in p)));
assert.equal(P.countedTires({ tire_fl: 'Medium', tire_fr: 'Wet', tire_rl: '', tire_rr: 'Soft' }), 2);
console.log('plan ok');
