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
// Rennen 19.12.: laufender letzter Stint ist kürzer geplant (20 von max. 28). Es fehlen 6 Laps –
// statt eines neuen Stints wird der laufende verlängert.
const r3 = P.proposeReplan({ team, stints, currentIdx: 4, timeRemainingSeconds: 26 * 107.5 - 5, avgLap: 107.5, lapsDoneInStint: 0 });
assert.equal(r3.newStints.length, 0, 'kein neuer Stint');
assert.equal(r3.curExtended, 6);
assert.deepEqual(r3.patches.map(p => [p.id, p.laps]), [['s4', 26]]);
// Reicht die Reichweite nicht, kommt ein Stint dazu – ein auf 0 gesetzter wird wiederverwendet.
const spare = [{ id: 's9', position: 9, laps: 0, duration_minutes: 0 }];
const r4 = P.proposeReplan({ team, stints, currentIdx: 4, timeRemainingSeconds: 40 * 107.5, avgLap: 107.5, lapsDoneInStint: 0, spare });
assert.equal(r4.newStints.length, 0);
assert.deepEqual(r4.added.map(a => [a.id, a.laps]), [['s9', 20]]);
// Weniger Zeit als geplant: kein Stint dazu, nachfolgende werden kürzer.
const r5 = P.proposeReplan({ team, stints, currentIdx: 2, timeRemainingSeconds: (28 + 20 + 10) * 107.5, avgLap: 107.5, lapsDoneInStint: 0 });
assert.equal(r5.newStints.length, 0);
assert.equal(r5.curExtended, 0);
// Verschieben: Stint 4 (A) auf Platz 2, Stint 3 gesperrt
const pr = P.reorderPeople(stints, [2, 4], 4, 2);
assert.deepEqual(pr.map(p => [p.id, p.driver_name]), [['s2', 'B'], ['s4', 'C']]);
assert.ok(pr.every(p => !('laps' in p)));
assert.equal(P.countedTires({ tire_fl: 'Medium', tire_fr: 'Wet', tire_rl: '', tire_rr: 'Soft' }), 2);
console.log('plan ok');
