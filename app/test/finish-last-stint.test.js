// Rennen 20.12.: Der letzte Stint endet ohne Stopp -> seine Laps kamen nie in Pitwall an. Jetzt im Ziel eintragen.
const assert = require('assert');
const { Engine } = require('../src/main/engine');

function setup({ writer = true, lapsByApp = false } = {}) {
  const calls = [];
  const stints = [1, 2, 3].map(n => ({ id: 's' + n, position: n, laps: 34, duration_minutes: 60, laps_by_app: n < 3 || lapsByApp }));
  const sync = {
    stints, laps: [], incidents: [], team: { id: 'T', raceStart: Date.now() - 180 * 60000 }, serverNow: () => Date.now(),
    isWriter: () => writer, updateStint: async (id, patch, label) => { calls.push({ id, patch, label }); },
  };
  const e = new Engine({ sync, settings: { get: () => 5 } });
  e.stintIdx = 2; e.lapsAtStintStart = 68; e.lapsGuess = false;
  return { e, calls };
}
const live = { finish: 'Ziel', laps: 101, classPosition: 3, stops: 2 };

(async () => {
  // Ziel erkannt: erst nach 10 s schreiben, dann genau einmal.
  let { e, calls } = setup();
  const t0 = Date.now();
  e.checkFinish(live, t0);
  e.checkFinish(live, t0 + 5000);
  await new Promise(r => setImmediate(r));
  assert.strictEqual(calls.length, 0, 'nicht sofort');
  e.checkFinish(live, t0 + 10500);
  e.checkFinish(live, t0 + 13000);
  await new Promise(r => setImmediate(r));
  assert.strictEqual(calls.length, 1, 'einmal geschrieben');
  assert.strictEqual(calls[0].id, 's3');
  assert.strictEqual(calls[0].patch.laps, 33, '101 - 68 Laps');
  assert.strictEqual(calls[0].patch.laps_by_app, true);
  assert.ok(Math.abs(calls[0].patch.duration_minutes - 60) <= 1, 'Dauer seit Stintbeginn');

  // Nicht-Schreiber, schon eingetragener Stint, geschätzte Laps: nichts.
  for (const opt of [{ writer: false }, { lapsByApp: true }]) {
    ({ e, calls } = setup(opt));
    e.checkFinish(live, t0); e.checkFinish(live, t0 + 11000);
    await new Promise(r => setImmediate(r));
    assert.strictEqual(calls.length, 0, JSON.stringify(opt));
  }
  ({ e, calls } = setup()); e.lapsGuess = true;
  e.checkFinish(live, t0); e.checkFinish(live, t0 + 11000);
  await new Promise(r => setImmediate(r));
  assert.strictEqual(calls.length, 0, 'geschätzte Laps werden nicht eingetragen');
  console.log('finish-last-stint ok');
})().catch(err => { console.error(err); process.exit(1); });
