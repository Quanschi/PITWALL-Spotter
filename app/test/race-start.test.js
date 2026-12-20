// Rennen 20.12.: Nach dem Ziel meldete eine App "jetzt" als Rennstart -> Pitwall hielt das Rennen bis 02:48 für laufend.
const assert = require('assert');
const { Engine } = require('../src/main/engine');

function setup() {
  const sent = [];
  const sync = { event: { duration_minutes: 360 }, reportRaceStart: ms => sent.push(ms) };
  const e = new Engine({ sync, settings: { get: () => 5 } });
  return { e, sent };
}
const data = (phase, cur, end) => ({ info: { mGamePhase: phase, mCurrentET: cur, mEndET: end } });
const T = Date.UTC(2026, 11, 20, 19, 48, 58);

// App startet nach dem Ziel: Phase 8 -> nichts melden.
let { e, sent } = setup();
e.checkRaceStart(data(8, 22000, 21600), T);
assert.strictEqual(sent.length, 0, 'Phase 8 meldet keinen Start');

// Mitten im Rennen gestartet, Restzeit abgelaufen (Zielrunde, Phase 5): ohne gesehenen Grün-Wechsel nichts melden.
({ e, sent } = setup());
e.checkRaceStart(data(5, 21650, 21600), T);
assert.strictEqual(sent.length, 0, 'abgelaufene Restzeit ohne Grün-Wechsel meldet nichts');

// Mitten im Rennen gestartet, Restzeit läuft: Start aus der Restzeit.
({ e, sent } = setup());
e.checkRaceStart(data(5, 3600, 21600), T);
assert.strictEqual(sent[0], T - 3600 * 1000, 'Start = jetzt - gefahrene Zeit');

// Grün-Wechsel selbst gesehen, LMU-Restzeit unbrauchbar: Zeitpunkt des Wechsels.
({ e, sent } = setup());
e.checkRaceStart(data(4, 0, 0), T - 1000);
e.checkRaceStart(data(5, 0, 0), T);
assert.strictEqual(sent[0], T, 'Start = Grün-Wechsel');

console.log('race-start ok');
