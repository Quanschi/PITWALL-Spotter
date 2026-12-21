// Ende-zu-Ende-Test 21.12.: Beim Fahrerwechsel gilt der Fahrer-PC noch kurz als Schreiber, schreibt aber nicht mehr.
// Dann fehlte der Stopp (Laps des Stints, Standzeit). Jetzt trägt eine andere App ihn nach 30 s nach – nur wenn er fehlt.
const assert = require('assert');
const { Engine } = require('../src/main/engine');

function setup() {
  const calls = [];
  const stints = [1, 2, 3].map(n => ({ id: 's' + n, position: n, laps: 35, duration_minutes: 60, laps_by_app: false, pit_seconds: null }));
  const sync = {
    stints, laps: [], incidents: [], team: { id: 'T', raceStart: Date.now() - 21 * 60000 }, serverNow: () => Date.now(),
    isWriter: () => false, state: () => ({}), updateStint: async (id, patch, label) => { calls.push({ id, patch, label }); },
  };
  const e = new Engine({ sync, settings: { get: () => 5 } });
  e.pitFrom = { idx: 0, laps: 26, seconds: 2.4, tires: null, used: 52, resLaps: 16, stopped: true, real: false };
  return { e, sync, calls, stints };
}

(async () => {
  // Timer nur während des (bis zum Planen synchronen) Aufrufs abfangen – andere Tests laufen im selben Prozess.
  const timers = [];
  const pit = (e, stints) => {
    const real = global.setTimeout;
    global.setTimeout = (fn, ms) => { if (ms === 30000) { timers.push(fn); return 0; } return real(fn, ms); };
    try { return e.pitReal(stints); } finally { global.setTimeout = real; }
  };
  {
    // Schreiber hat nichts geliefert -> Stopp wird nachgetragen.
    let { e, calls, stints } = setup();
    await pit(e, stints);
    assert.strictEqual(calls.length, 0, 'nicht sofort');
    timers.shift()();
    assert.strictEqual(calls.length, 2, 'Laps und Box nachgetragen');
    assert.deepStrictEqual([calls[0].id, calls[0].patch.laps, calls[0].patch.laps_by_app, calls[0].patch.consumption_per_lap], ['s1', 26, true, 3.25]);
    assert.deepStrictEqual([calls[1].id, calls[1].patch.pit_seconds], ['s2', 2.4]);

    // Schreiber hat geliefert -> nichts doppelt.
    ({ e, calls, stints } = setup());
    await pit(e, stints);
    stints[0].laps_by_app = true; stints[1].pit_seconds = 2.4;
    timers.shift()();
    assert.strictEqual(calls.length, 0, 'schon da -> nichts');

    // Anderes Rennen inzwischen -> nichts.
    let sync;
    ({ e, calls, stints, sync } = setup());
    await pit(e, stints);
    sync.team = { id: 'X' };
    timers.shift()();
    assert.strictEqual(calls.length, 0, 'anderes Team -> nichts');
  }
  console.log('pit-backup ok');
})().catch(err => { console.error(err); process.exit(1); });
