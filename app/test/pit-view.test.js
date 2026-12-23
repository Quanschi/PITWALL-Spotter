'use strict';
// Boxenreiter im Engine-Zustand: Boxenfenster, Zeitverlust-Quellen, Reserve speichern mit Recht.
const assert = require('assert');
const { Engine } = require('../src/main/engine');
const { Sync } = require('../src/main/sync');

function make(over = {}) {
  const stints = [1, 2, 3, 4, 5, 6, 7].map(n => ({ id: 's' + n, position: n, laps: 28, duration_minutes: 50, tire_fl: 'Medium' }));
  const st = { driverData: null };
  const sync = { stints, laps: [], incidents: [], team: { id: 't', resource_type: 'VE', refuel_reserve_laps: 1, est_lap_time_seconds: 100 }, state: () => st };
  const e = new Engine({ sync, settings: { get: () => 5 } });
  e.sessionKind = 'race'; e.stintIdx = 2;
  const live = { slot: 1, laps: 94, lapFrac: 0.4, timeRemaining: 12350, avgLap: 100, vePerLap: 3.4, fuelPerLap: 2, forcedLeft: 17.6, boxByLap: 111, inPits: false, driving: false, ...over };
  e.result = { status: 'ok', live };
  return { e, live, st, sync };
}

(async () => {
  // Ohne Messung kein Zeitverlust, das Fenster steht trotzdem. 4 Stints nach dem Stopp à 29 Laps, 1 Lap Reserve.
  { const { e, live } = make(); const p = e.pitView(live, []); assert.strictEqual(p.loss, null); assert.strictEqual(p.rejoin, null); assert.deepStrictEqual(p.window, { earliest: 103, latest: 111, left: 17.6 }); }
  // LMU-Angabe vom Fahrer-PC geht vor, sonst letzter eigener Stopp, sonst Klasse.
  {
    const { e, live, st, sync } = make(); e.pits.lane = () => 32.2; e.pits.classStand = () => 44;
    assert.strictEqual(e.pitView(live, []).loss.work, 44);
    sync.stints[0].pit_seconds = 50; sync.stints[0].tires_actual = { fl: 'Medium', fr: '', rl: '', rr: '' };
    assert.strictEqual(e.pitView(live, []).loss.work, 50);
    st.driverData = { pitEst: { work: 8, repair: 138 } };
    assert.deepStrictEqual(e.pitView(live, []).loss, { lane: 32, work: 8, repair: 138, total: 178 });
  }
  // Letzter Stint: kein Fenster. Training, Box und Ziel: gar nichts.
  { const { e, live } = make(); e.stintIdx = 6; assert.strictEqual(e.pitView(live, []).window, null); }
  { const { e, live } = make(); e.sessionKind = 'training'; assert.strictEqual(e.pitView(live, []), null); }
  { const { e, live } = make({ inPits: true }); assert.strictEqual(e.pitView(live, []), null); }

  // Reserve: nur mit Recht, sofort sichtbar, bei Ablehnung der Datenbank wieder zurück.
  const sync = new Sync({ storage: { getItem() { return null; }, setItem() {}, removeItem() {} } });
  sync.user = { id: 'u1' }; sync.members = [{ user_id: 'u1' }]; sync.team = { id: 'A', refuel_reserve_laps: 1 }; sync.online = true;
  let error = null; const sent = [];
  sync.db = { from: () => ({ update: patch => ({ eq: async () => { sent.push(patch); return { error }; } }) }) };
  assert.strictEqual(await sync.saveReserve(2), false); assert.strictEqual(sent.length, 0, 'ohne Recht nichts senden');
  sync.teamsEdit = true;
  assert.strictEqual(await sync.saveReserve(2), true); assert.deepStrictEqual(sent, [{ refuel_reserve_laps: 2 }]);
  assert.strictEqual(await sync.saveReserve(3), false);
  error = { message: 'no_right_teams_edit', code: 'P0001' };
  assert.strictEqual(await sync.saveReserve(0), false); assert.strictEqual(sync.team.refuel_reserve_laps, 2, 'zurück');
  console.log('pit-view ok');
})().catch(e => { console.error(e); process.exit(1); });
