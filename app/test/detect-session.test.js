// Rennen 20.12.: Die App begann bei Stint 3, obwohl Stint 1 noch nicht gefahren war.
// Stopps aus Quali und aus der Zeit vor dem Start (Auto steht in der Box) dürfen im Rennen nicht zählen.
const assert = require('assert');
const { Tracker } = require('../src/main/detect');

const veh = o => Object.assign({ mID: 7, mDriverName: 'Alex', mVehicleName: 'BMW', mVehicleClass: 'GT3', mTotalLaps: 0,
  mLastLapTime: 0, mBestLapTime: 0, mNumPitstops: 0, mIsPlayer: false, mControl: 2, mInPits: false, mPlace: 3,
  mPitState: 0, mInGarageStall: false, mUnderYellow: false, mLapStartET: 0, mFinishStatus: 0, mLocalVel: { x: 0, y: 0, z: 0 } }, o);
const rest = { standings: [{ slotId: 7, carNumber: '23' }] };
const cfg = { carNumber: '23', driverNames: ['Alex'] };
const moving = { mLocalVel: { x: 20, y: 0, z: 0 } };

const t = new Tracker();
let et = 0, now = 0, last, ev = [];
const step = (session, phase, car, dt = 1) => {
  et += dt; now += dt * 1000;
  last = t.update({ info: { mCurrentET: et, mEndET: 3600, mSessionTimeRemaining: 3600 - et, mTrackName: 'Spa', mSession: session, mGamePhase: phase },
    vehicles: [car], playerHasVehicle: false, player: null }, rest, cfg, now);
  ev.push(...last.events);
};

// Quali (Sitzung 5): zwei echte Stopps.
for (let i = 0; i < 2; i++) {
  step(5, 5, veh({ ...moving, mTotalLaps: i }));
  step(5, 5, veh({ mInPits: true, mTotalLaps: i }));
  step(5, 5, veh({ mInPits: true, mTotalLaps: i }), 30);
  step(5, 5, veh({ ...moving, mInPits: true, mTotalLaps: i }));
  step(5, 5, veh({ ...moving, mTotalLaps: i + 1, mNumPitstops: i + 1 }));
}
assert.equal(last.live.stops, 2, 'Quali zählt selbst');
assert.equal(t.startClassPos, 1, 'in der Quali gemerkt (grün, 0 Laps)');

// Rennen (Sitzung 10), neue Sitzungszeit. Vor dem Start: Auto steht minutenlang in der Box, fährt raus zur Startaufstellung.
et = 0; ev = [];
step(10, 2, veh({ mInPits: true }));
step(10, 2, veh({ mInPits: true }), 300);
assert.equal(last.live.stops, 0, 'Quali-Stopps sind weg');
assert.equal(t.startClassPos, null, 'Startplatz aus der Quali ist weg');
// Vorbereitung (1,5–2 min, Phase 0/1): mehrmals in die Box teleportiert (Reifen, Setup). LMU zählt das evtl. als Stopps.
for (let i = 1; i <= 3; i++) {
  step(10, 1, veh({ ...moving }), 20);
  step(10, 1, veh({ mInPits: true, mInGarageStall: true, mNumPitstops: i }), 1);
  step(10, 1, veh({ mInPits: true, mNumPitstops: i }), 15);
  step(10, 1, veh({ ...moving, mInPits: true, mNumPitstops: i }), 1);
}
assert.equal(last.live.stops, 0, 'Teleports in der Vorbereitung zählen nicht');
step(10, 3, veh({ ...moving, mInPits: true }));
step(10, 3, veh({ ...moving, mNumPitstops: 4 }));      // LMU zählt das Rausfahren evtl. als Stopp
step(10, 4, veh({}), 30);
assert.equal(last.live.stops, 0, 'vor dem Start kein Stopp');
assert.ok(!ev.some(e => e.type === 'pit_stop' || e.type === 'pit_in' || e.type === 'pit_out'), 'keine Box-Ereignisse vor dem Start');

// Grüne Flagge: LMU meldet noch 4, das ist der Stand vor dem Start.
step(10, 5, veh({ ...moving, mNumPitstops: 4 }));
assert.equal(last.live.stops, 0, 'Stand von LMU vor dem Start abgezogen');
step(10, 5, veh({ ...moving, mTotalLaps: 1, mLastLapTime: 100, mNumPitstops: 4 }), 100);
assert.equal(last.live.stops, 0);

// Erster echter Stopp im Rennen zählt.
step(10, 5, veh({ mInPits: true, mTotalLaps: 1, mNumPitstops: 4 }));
step(10, 5, veh({ mInPits: true, mTotalLaps: 1, mNumPitstops: 5 }), 40);
step(10, 5, veh({ ...moving, mInPits: true, mTotalLaps: 1, mNumPitstops: 5 }));
step(10, 5, veh({ ...moving, mTotalLaps: 2, mLastLapTime: 140, mNumPitstops: 5 }));
assert.equal(last.live.stops, 1, 'echter Stopp');
assert.equal(ev.filter(e => e.type === 'pit_stop').length, 1);

// Testfahrt 23.12.: Das Auto wackelt beim Arbeiten kurz (0,2 s). Das ist ein Stopp, nicht zwei.
{
  const n = ev.filter(e => e.type === 'pit_stop').length, box = { mInPits: true, mTotalLaps: 5, mPitState: 4 }, roll = x => ({ mLocalVel: { x, y: 0, z: 0 } });
  step(10, 5, veh({ ...moving, mTotalLaps: 5 }));
  step(10, 5, veh({ ...box, ...moving, mPitState: 2 }));
  step(10, 5, veh(box));
  step(10, 5, veh({ ...box, ...roll(0.8) }), 3);
  step(10, 5, veh(box), 0.2);
  step(10, 5, veh({ ...box, ...roll(2) }), 100);
  step(10, 5, veh({ ...box, ...moving, mPitState: 5 }), 0.5);
  const stops = ev.filter(e => e.type === 'pit_stop').slice(n);
  assert.deepEqual(stops.map(e => e.seconds), [103.2], 'ein Stopp, Standzeit bis zum ersten Rollen');
  step(10, 5, veh({ ...moving, mTotalLaps: 6 }));
}

// Rennen wird neu gestartet (Sitzungszeit springt zurück): wieder bei 0.
et = 0;
step(10, 5, veh({ ...moving, mNumPitstops: 0 }));
assert.equal(last.live.stops, 0, 'Neustart der Sitzung');

// Flaggen sind normale Laps: eine langsame Lap unter Gelb zählt mit und ist kein Vorfall.
{
  const t3 = new Tracker(); let e3 = 0, out = [];
  const go = car => { e3 += 1; out.push(...t3.update({ info: { mCurrentET: e3, mEndET: 3600, mSessionTimeRemaining: 3600, mTrackName: 'Spa', mSession: 10, mGamePhase: 5 },
    vehicles: [car], playerHasVehicle: false, player: null }, rest, cfg, e3 * 1000).events); };
  go(veh({ ...moving }));
  for (let l = 1; l <= 5; l++) go(veh({ ...moving, mTotalLaps: l, mLastLapTime: 100 }));
  go(veh({ ...moving, mTotalLaps: 5, mLastLapTime: 100, mUnderYellow: true }));
  go(veh({ ...moving, mTotalLaps: 6, mLastLapTime: 125, mUnderYellow: true }));
  const y = out.filter(e => e.type === 'lap').pop();
  assert.strictEqual(y.lap, 6); assert.strictEqual(y.clean, true, 'Gelb-Lap zählt');
  assert.ok(!out.some(e => e.type === 'slow_lap'), 'kein Vorfall unter Gelb');
}
console.log('detect-session ok');
