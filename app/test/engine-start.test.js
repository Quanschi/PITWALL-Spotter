// Rennen 20.12.: Beim Start muss Stint 1 laufen, egal was LMU an Stopps meldet. Stoppzeit aus den Laps.
const assert = require('assert');
const { Engine } = require('../src/main/engine');

function setup(recLaps) {
  const stints = [0, 1, 2, 3, 4, 5].map(n => ({ id: 's' + n, position: n, laps: 34, duration_minutes: 61 }));
  const sync = {
    stints, laps: recLaps, incidents: [], team: { raceStart: Date.now(), est_lap_time_seconds: 108, resource_type: 'VE', consumption_per_lap: 2.9 },
    isWriter: () => true, updateStint: async () => {}, setRole: async () => {}, state: () => ({}), addLap: async () => {}, upsertLive: async () => {},
    findAppIncident: () => null, addIncident() {}, updateIncident() {}, sendDriver() {},
  };
  return new Engine({ sync, settings: { get: () => 5 } });
}
const live = o => ({ laps: 0, stops: 0, inPits: false, pitState: 'none', driving: true, lapFrac: 0, driver: 'Arved', ve: 100, ...o });

(async () => {
  // Startaufstellung: LMU meldet 2 Stopps (z. B. aus der Zeit vor dem Start) → trotzdem Stint 1.
  const e = setup([]);
  await e.handle({ live: live({ stops: 2 }), events: [] });
  assert.strictEqual(e.stintIdx, 0, 'vor Lap 1 immer Stint 1');
  await e.handle({ live: live({ laps: 1, stops: 2 }), events: [] });
  assert.ok(e.stintIdx <= 1, 'nach 1 Lap höchstens Stint 2');

  // Stoppzeit aus den Laps vom 20.12.: Einfahrt 199,9 + Ausfahrt 122,5 und 178,1 + 123,5, Ø 108,7.
  const laps = [[1, 123.4, true], [2, 111.3], [21, 108.4], [22, 199.908, true], [23, 122.547, true], [24, 108.9], [56, 109.6], [57, 178.14, true], [58, 123.546, true], [59, 108.9]]
    .map(([lap, t, pit]) => ({ lap, lap_time: t, pit: !!pit, clean: !pit }));
  const e2 = setup(laps);
  assert.strictEqual(e2.pitLoss(108.7), 95, '(105 + 84) / 2');
  // Spotter nach Neustart: Fahrer-App läuft, Cut-Punkte noch nicht da → „–“ statt alter Wert aus dem Textstrom.
  const e3 = setup([]);
  e3.penLog.points = 2;
  const cuts = dd => { e3.sync.state = () => ({ driverData: dd }); return e3.cutsInfo(live({ laps: 30, driving: false })).points; };
  assert.strictEqual(cuts({ ve: 50 }), null, 'Fahrer-App da, Wert fehlt noch');
  assert.strictEqual(e3.cutsInfo(live({ laps: 30, driving: false })).pending, true, 'Anzeige „–“ statt ungültiger Laps');
  assert.strictEqual(cuts({ ve: 50, cutPoints: 0.75 }), 0.75, 'Wert der Fahrer-App');
  assert.strictEqual(cuts(null), 2, 'ohne Fahrer-App: Textstrom');
  // Fahrer-App schickt alle 30 s alles, auch unveränderte Cut-Punkte.
  const sent = [];
  const e4 = setup([]);
  e4.sync.sendDriver = p => sent.push(p);
  await e4.handle({ live: live({ laps: 5, cutPoints: 0.75 }), events: [] });
  e4.lastDriverSend = 0; e4.lastFullSend = 0;
  await e4.handle({ live: live({ laps: 5, cutPoints: 0.75 }), events: [] });
  assert.ok(sent.length === 2 && sent[1].cutPoints === 0.75, 'volle Nachricht enthält Cut-Punkte');
  // Rennen 20.12.: Laps korrekt aufgezeichnet (Stint 1 bis L 22, Stint 2 bis L 57), LMU meldet 3 Stopps statt 2.
  const day = n => Array.from({ length: n }, (_, i) => { const lap = i + 1; return { lap, lap_time: 108, pit: [1, 22, 23, 57, 58].includes(lap), stint_position: lap <= 22 ? 1 : lap <= 57 ? 2 : 3 }; });
  const e5 = setup(day(75));
  await e5.handle({ live: live({ laps: 75, stops: 3, driving: false }), events: [] });
  assert.strictEqual(e5.stintIdx, 2, 'App startet mitten im Rennen: Stint 3 trotz LMU 3 Stopps');
  assert.strictEqual(e5.lapsAtStintStart, 57);
  // Gerade aus der Box raus, Einfahrrunde 92 schon gespeichert, Ausfahrrunde läuft: neuer Stint.
  const r6 = day(92); r6[91].pit = true;
  const e6 = setup(r6);
  await e6.handle({ live: live({ laps: 92, stops: 4, driving: false }), events: [] });
  assert.strictEqual(e6.stintIdx, 3, 'Ausfahrrunde gehört zum neuen Stint');
  assert.strictEqual(e6.lapsAtStintStart, 92); assert.strictEqual(e6.lapsGuess, false, 'nicht geschätzt');
  // Lap 81 kommt falsch als Stint 5 herein (alte App), wird dann in der Datenbank auf 3 korrigiert: zurück auf Stint 3.
  const r7 = day(80); const e7 = setup(r7);
  await e7.handle({ live: live({ laps: 80, stops: 3, driving: false }), events: [] });
  assert.strictEqual(e7.stintIdx, 2);
  r7.push({ lap: 81, lap_time: 108, pit: false, stint_position: 5 });
  await e7.handle({ live: live({ laps: 81, stops: 3, driving: false }), events: [] });
  assert.strictEqual(e7.stintIdx, 4, 'falsche Lap wirkt erst');
  r7[80].stint_position = 3;
  await e7.handle({ live: live({ laps: 81, stops: 3, driving: false }), events: [] });
  assert.strictEqual(e7.stintIdx, 2, 'nach der Korrektur wieder Stint 3');
  assert.strictEqual(e7.lapsAtStintStart, 57, 'Stintbeginn wieder richtig');
  console.log('engine-start ok');
})().catch(err => { console.error(err); process.exit(1); });
