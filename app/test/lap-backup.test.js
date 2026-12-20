// Fahrer-PC (Schreiber) fällt aus: eine andere App trägt die Lap nach 30 s nach – aber nur, wenn sie wirklich fehlt.
const assert = require('assert');
const { Engine } = require('../src/main/engine');

function setup() {
  const added = [];
  const laps = Array.from({ length: 10 }, (_, i) => ({ lap: i + 1, lap_time: 107, clean: true, stint_position: 1 }));
  const sync = {
    stints: [1, 2, 3].map(n => ({ id: 's' + n, position: n, laps: 34, duration_minutes: 60 })), laps, incidents: [],
    team: { id: 'T', raceStart: Date.now() - 1200e3, est_lap_time_seconds: 107, resource_type: 'VE', consumption_per_lap: 2.9 },
    isWriter: () => false, updateStint: async () => {}, setRole: async () => {}, state: () => ({}),
    addLap: async row => { added.push(row); }, upsertLive: async () => {}, findAppIncident: () => null, addIncident() {}, updateIncident() {}, sendDriver() {},
  };
  return { engine: new Engine({ sync, settings: { get: () => 5 } }), sync, added };
}
const live = o => ({ laps: 11, stops: 0, inPits: false, pitState: 'none', driving: false, lapFrac: 0.1, driver: 'Arved', ve: 60, ...o });

(async () => {
  const realSetTimeout = global.setTimeout;
  const timers = [];
  global.setTimeout = (fn, ms) => { if (ms === 30000) { timers.push(fn); return 0; } return realSetTimeout(fn, ms); };
  try {
    // Schreiber liefert Lap 11 -> keine Ersatzzeile.
    let { engine, sync, added } = setup();
    await engine.handle({ live: live(), events: [{ type: 'lap', lap: 11, time: 107.2, valid: true, clean: true }] });
    assert.strictEqual(timers.length, 1, 'Ersatz geplant');
    sync.laps.push({ lap: 11, lap_time: 107.2 });
    timers.shift()();
    assert.strictEqual(added.length, 0, 'Lap kam vom Schreiber -> nichts nachtragen');

    // Schreiber ausgefallen -> Lap 11 wird nachgetragen, mit Stint und Zeit.
    ({ engine, sync, added } = setup());
    await engine.handle({ live: live(), events: [{ type: 'lap', lap: 11, time: 107.2, valid: true, clean: true }] });
    timers.shift()();
    assert.strictEqual(added.length, 1, 'fehlende Lap nachgetragen');
    assert.strictEqual(added[0].lap, 11); assert.strictEqual(added[0].lap_time, 107.2); assert.strictEqual(added[0].stint_position, 1);

    // Rennen inzwischen gewechselt -> nichts nachtragen.
    ({ engine, sync, added } = setup());
    await engine.handle({ live: live(), events: [{ type: 'lap', lap: 11, time: 107.2, valid: true, clean: true }] });
    sync.team = { id: 'ANDERES' };
    timers.shift()();
    assert.strictEqual(added.length, 0, 'anderes Rennen -> nichts');
  } finally { global.setTimeout = realSetTimeout; }
  console.log('lap-backup ok');
})().catch(e => { console.error(e); process.exit(1); });
