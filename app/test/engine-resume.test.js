// App startet mitten im Rennen, Stop-and-Go, geschätzte Laps: richtiger Stint, nur sichere Einträge.
const assert = require('assert');
const { Engine } = require('../src/main/engine');

function setup(recLaps, incidents = []) {
  const calls = [];
  const stints = [1, 2, 3, 4, 5, 6].map(n => ({ id: 's' + n, position: n, laps: 34, duration_minutes: 60 }));
  const sync = {
    stints, laps: recLaps, incidents, team: { raceStart: Date.now() - 4 * 3600e3, est_lap_time_seconds: 107, resource_type: 'VE', consumption_per_lap: 2.9 },
    isWriter: () => true, updateStint: async (id, patch, label) => { calls.push({ id, patch, label }); },
    setRole: async () => {}, state: () => ({}), addLap: async row => { recLaps.push(row); }, upsertLive: async () => {},
    findAppIncident: () => null, addIncident(row) { incidents.push(row); calls.push({ incident: row.kind, lap: row.lap }); }, updateIncident() {}, sendDriver() {},
  };
  const engine = new Engine({ sync, settings: { get: () => 5 } });
  return { engine, calls, sync };
}
// Laps 1–34 Stint 1, 35–68 Stint 2, ab 69 Stint 3.
const rec = upTo => Array.from({ length: upTo }, (_, i) => ({ lap: i + 1, lap_time: 107, clean: true, stint_position: i < 34 ? 1 : i < 68 ? 2 : 3 }));
const live = o => ({ laps: 102, stops: 2, inPits: false, pitState: 'none', driving: false, lapFrac: 0, driver: 'Arved', ve: 3, ...o });
const writes = calls => calls.filter(c => c.label && c.label !== 'Nachgetragen');
const tick = (e, l, ev = []) => e.handle({ live: l, events: ev });

(async () => {
  // A) Start auf der Einfahrt am Ende von Stint 3, LMU hat den Stopp noch nicht gezählt; Nachfüllen = echter Stopp.
  {
    const { engine, calls } = setup(rec(102));
    await tick(engine, live({ inPits: true, pitState: 'entering' }));
    assert.strictEqual(engine.stintIdx, 2);
    assert.strictEqual(engine.lapsAtStintStart, 68);
    assert.strictEqual(engine.lapsGuess, false);
    await tick(engine, live({ stops: 3, inPits: true, pitState: 'stopped', ve: 100 }), [{ type: 'pit_stop', seconds: 31.2, stop: 1, lap: 102 }]);
    const w = writes(calls);
    assert.deepStrictEqual(w.map(c => c.id), ['s3', 's4'], 'Laps an Stint 3, Standzeit an Stint 4');
    assert.strictEqual(w[0].patch.laps, 35);
    assert.strictEqual(w[1].patch.pit_seconds, 31.2);
    assert.strictEqual(engine.stintIdx, 3);
  }
  // A2) Box früher als geplant (Stint 3 auf 34 L geplant, Box nach 31 L inkl. Einfahrrunde): Hinweis „Folgende Stints neu rechnen?“.
  //     1 Lap Abweichung (Fall A) gibt keinen Hinweis; Ignorieren blendet ihn aus.
  {
    const { engine } = setup(rec(98));
    await tick(engine, live({ laps: 98, ve: 20 }));
    assert.strictEqual(engine.hint, null);
    await tick(engine, live({ laps: 98, ve: 20, inPits: true, pitState: 'entering' }), [{ type: 'pit_in' }]);
    await tick(engine, live({ laps: 98, stops: 3, inPits: true, pitState: 'stopped', ve: 100 }), [{ type: 'pit_stop', seconds: 31.2, stop: 1, lap: 98 }]);
    await tick(engine, live({ laps: 99, stops: 3, ve: 99 }), [{ type: 'pit_out' }]);
    assert.strictEqual(engine.hint && engine.hint.kind, 'stint', 'Hinweis nach verfrühter Box');
    assert.deepStrictEqual([engine.hint.idx, engine.hint.actual, engine.hint.planned], [2, 31, 34]);
    engine.ignoreHint();
    await tick(engine, live({ laps: 100, stops: 3, ve: 96 }));
    assert.notStrictEqual(engine.hint && engine.hint.kind, 'stint', 'ignoriert bleibt weg');
  }
  {
    const { engine } = setup(rec(102));
    await tick(engine, live({ laps: 102, ve: 20 }));
    await tick(engine, live({ inPits: true, pitState: 'entering', ve: 20 }), [{ type: 'pit_in' }]);
    await tick(engine, live({ stops: 3, inPits: true, pitState: 'stopped', ve: 100 }), [{ type: 'pit_stop', seconds: 31.2, stop: 1, lap: 102 }]);
    assert.notStrictEqual(engine.hint && engine.hint.kind, 'stint', '1 Lap Abweichung: kein Hinweis');
  }
  // B) Start während des Stopps, LMU hat ihn schon gezählt. Die Einfahrrunde 103 ist schon gespeichert (mit Box-Merkmal).
  {
    const r = rec(103); r[102].pit = true;
    const { engine, calls } = setup(r);
    await tick(engine, live({ laps: 103, stops: 3, inPits: true, pitState: 'stopped', ve: 100 }));
    // Lückenlos aufgezeichnet: LMUs Stoppzahl zählt nicht; der Stopp wird beim Rausfahren gezählt.
    assert.strictEqual(engine.stintIdx, 2);
    await tick(engine, live({ laps: 103, stops: 3, ve: 100 }), [{ type: 'pit_out' }]);
    assert.strictEqual(engine.stintIdx, 3);
    const w = writes(calls);
    assert.deepStrictEqual(w.map(c => c.id), ['s3'], 'nur Stint 3 nachgetragen');
    assert.strictEqual(w[0].patch.laps, 35);
  }
  // C) Ohne Aufzeichnung in der Boxengasse: nichts in einen falschen Stint schreiben.
  {
    const { engine, calls } = setup([]);
    await tick(engine, live({ inPits: true, pitState: 'entering' }));
    await tick(engine, live({ stops: 3, inPits: true, pitState: 'stopped', ve: 100 }), [{ type: 'pit_stop', seconds: 30, stop: 1, lap: 102 }]);
    await tick(engine, live({ laps: 103, stops: 3, ve: 99 }), [{ type: 'pit_out' }]);
    assert.deepStrictEqual(writes(calls), [], 'keine geratenen Einträge');
  }
  // D) LMU meldet nach Wechsel Fahrer → Spotter 0 Stopps: Anzeige bleibt bei den Stopps des Stints.
  {
    const { engine } = setup(rec(102));
    const l = live({ stops: 0 });
    await tick(engine, l);
    assert.strictEqual(engine.stintIdx, 2);
    assert.strictEqual(l.stops, 2);
  }
  // E) Stop-and-Go in Stint 3: Auto steht, kein Nachfüllen, kein Fahrerwechsel → bleibt Stint 3.
  {
    const { engine, calls, sync } = setup(rec(90));
    await tick(engine, live({ laps: 90, ve: 40 }));
    await tick(engine, live({ laps: 90, ve: 40, inPits: true, pitState: 'entering' }), [{ type: 'pit_in' }]);
    await tick(engine, live({ laps: 90, ve: 40, stops: 3, inPits: true, pitState: 'stopped' }), [{ type: 'pit_stop', seconds: 10.4, stop: 1, lap: 90 }]);
    assert.strictEqual(engine.stintIdx, 2, 'während des Stopps nicht weiterschalten');
    await tick(engine, live({ laps: 90, ve: 40, stops: 3 }), [{ type: 'pit_out' }]);
    const l = live({ laps: 91, ve: 37, stops: 3 });
    await tick(engine, l, [{ type: 'lap', lap: 91, time: 125, clean: false, valid: true, pit: true }]);
    assert.strictEqual(engine.stintIdx, 2, 'bleibt Stint 3');
    assert.strictEqual(engine.lapsAtStintStart, 68, 'Laps zählen weiter');
    assert.strictEqual(l.stops, 2, 'Stop-and-Go ist kein Boxenstopp');
    assert.deepStrictEqual(writes(calls), [], 'kein Stint beendet');
    assert.ok(calls.some(c => c.incident === 'Stop-and-Go' && c.lap === 91), 'als Vorfall festgehalten');
    assert.strictEqual(sync.laps.find(x => x.lap === 91).stint_position, 3);
    // Neustart der App danach: Der Vorfall hält den Stint richtig, obwohl LMU 3 Stopps meldet.
    const again = setup(sync.laps, sync.incidents);
    await tick(again.engine, live({ laps: 91, ve: 37, stops: 3 }));
    assert.strictEqual(again.engine.stintIdx, 2);
    // Danach ein echter Stopp → Stint 4.
    await tick(engine, live({ laps: 101, ve: 5, stops: 3, inPits: true, pitState: 'entering' }), [{ type: 'pit_in' }]);
    await tick(engine, live({ laps: 101, ve: 100, stops: 4, inPits: true, pitState: 'stopped', driver: 'Tobias' }), [{ type: 'pit_stop', seconds: 32, stop: 2, lap: 101 }]);
    assert.strictEqual(engine.stintIdx, 3);
    const w = writes(calls);
    assert.deepStrictEqual(w.map(c => [c.id, c.patch.laps ?? c.patch.pit_seconds]), [['s3', 34], ['s4', 32]]);
  }
  // F) Spät gestartet, nichts aufgezeichnet: Laps im Stint aus der VE geschätzt, gekennzeichnet, nichts eingetragen.
  {
    const { engine, calls } = setup([]);
    await tick(engine, live({ laps: 90, ve: 55, stops: 2 }));
    assert.strictEqual(engine.stintIdx, 2);
    assert.strictEqual(engine.lapsGuess, true);
    assert.strictEqual(engine.lapsAtStintStart, 74, '45 % ÷ 2,9 % = 15,5 Laps seit dem Nachfüllen');
    assert.strictEqual(engine.state().lapsGuess, true);
    await tick(engine, live({ laps: 100, ve: 3, stops: 2, inPits: true, pitState: 'entering' }), [{ type: 'pit_in' }]);
    await tick(engine, live({ laps: 100, ve: 100, stops: 3, inPits: true, pitState: 'stopped' }), [{ type: 'pit_stop', seconds: 30, stop: 1, lap: 100 }]);
    const w = writes(calls);
    assert.deepStrictEqual(w.map(c => c.id), ['s4'], 'nur die Standzeit, keine geschätzten Laps');
    assert.strictEqual(engine.stintIdx, 3);
    assert.strictEqual(engine.lapsGuess, false, 'neuer Stint selbst gesehen = genau');
  }
  // G) Neues Rennen im selben App-Lauf: Stop-and-Go und Stint des alten Rennens zählen nicht mehr.
  {
    const { engine, sync } = setup(rec(90));
    await tick(engine, live({ laps: 90, ve: 40 }));
    engine.penaltyLaps = [60];
    assert.strictEqual(engine.stintIdx, 2);
    sync.laps = []; sync.incidents = [];
    await tick(engine, live({ laps: 3, stops: 0, ve: 90 }));
    assert.strictEqual(engine.stintIdx, 0, 'neues Rennen beginnt bei Stint 1');
    assert.deepStrictEqual(engine.penaltyLaps, [], 'alte Strafen vergessen');
    assert.strictEqual(engine.pitFrom, null);
    const l = live({ laps: 70, stops: 1, ve: 80 });
    await tick(engine, l);
    assert.strictEqual(engine.stintIdx, 1, 'Stopp im neuen Rennen zählt voll');
  }
  // H) Vorfall-Hinweis lässt sich wegklicken und kommt für denselben Vorfall nicht wieder.
  {
    const { engine } = setup([]);
    engine.feed = [{ at: Date.now() - 1000, type: 'impact', text: 'Kontakt', lap: 50 }];
    const l = live({ laps: 51 });
    engine.updateHint(l, null, 0);
    assert.strictEqual(engine.hint && engine.hint.kind, 'incident');
    engine.ignoreHint();
    engine.updateHint(l, null, 0);
    assert.ok(!engine.hint || engine.hint.kind !== 'incident', 'bleibt weg');
    engine.feed.unshift({ at: Date.now(), type: 'slow_lap', text: 'Langsame Lap', lap: 52 });
    engine.updateHint(l, null, 0);
    assert.strictEqual(engine.hint && engine.hint.lap, 52, 'neuer Vorfall zeigt sich wieder');
  }
  console.log('engine-resume ok');
})().catch(e => { console.error(e); process.exit(1); });
