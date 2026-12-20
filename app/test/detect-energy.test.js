// VE/Sprit pro Lap genau (Rennen 20.12.: mit der Wertung alle 5 s schwankte der Verbrauch 2,7–3,0 %/Lap).
// Fahrer-PC: Telemetrie, Stand genau an der Linie, zwei Nachkommastellen.
const assert = require('assert');
const { Tracker } = require('../src/main/detect');
const { Engine } = require('../src/main/engine');

const veh = o => Object.assign({ mID: 7, mDriverName: 'Arved', mVehicleName: 'BMW', mVehicleClass: 'GT3', mTotalLaps: 0, mLastLapTime: 0, mBestLapTime: 0,
  mNumPitstops: 0, mIsPlayer: true, mControl: 0, mInPits: false, mPlace: 3, mPitState: 0, mInGarageStall: false, mUnderYellow: false, mLapStartET: 0,
  mFinishStatus: 0, mLocalVel: { x: 50, y: 0, z: 0 } }, o);
const wheel = { mWear: 0.9, mTemperature: [350, 350, 350], mTireCarcassTemperature: 360, mOptimalTemp: 360, mPressure: 170, mFlat: false };
const tel = (ve, fuel) => ({ mVirtualEnergy: ve, mFuel: fuel, mFuelCapacity: 100, wheels: [wheel, wheel, wheel, wheel], mFrontTireCompoundName: 'Medium', mRearTireCompoundName: 'Medium',
  mDentSeverity: [0, 0, 0, 0, 0, 0, 0, 0], mLastImpactET: 0, mLastImpactMagnitude: 0, mTrackLimitsSteps: 0 });
// Wertung (REST) hängt hinterher: zeigt noch 97,3 %.
const rest = { standings: [{ slotId: 7, carNumber: '23', veFraction: 0.973 }] };
const cfg = { carNumber: '23', driverNames: ['Arved'] };
const t = new Tracker();
let et = 0;
const step = (car, ve, fuel) => { et += 1; return t.update({ info: { mCurrentET: et, mEndET: 3600, mSessionTimeRemaining: 3600, mTrackName: 'Spa', mSession: 10, mGamePhase: 5 },
  vehicles: [car], playerHasVehicle: true, player: tel(ve, fuel) }, rest, cfg, et * 1000); };

step(veh({}), 0.97, 79.3);
const r = step(veh({ mTotalLaps: 1, mLastLapTime: 108.7 }), 0.94366, 77.04);
const lap = r.events.find(e => e.type === 'lap');
assert.strictEqual(lap.ve, 94.37, 'VE an der Linie aus der Telemetrie, 2 Stellen');
assert.strictEqual(lap.fuel, 77.04, 'Sprit an der Linie, 2 Stellen');
assert.strictEqual(r.live.ve, 94.37, 'Fahrer-PC zeigt Telemetrie statt veralteter Wertung');

// Spotter (kein eigenes Auto): weiter die Wertung.
const t2 = new Tracker();
const r2 = t2.update({ info: { mCurrentET: 1, mEndET: 3600, mSessionTimeRemaining: 3600, mTrackName: 'Spa', mSession: 10, mGamePhase: 5 },
  vehicles: [veh({ mIsPlayer: false, mControl: 2 })], playerHasVehicle: false, player: null }, rest, cfg, 1000);
assert.strictEqual(r2.live.ve, 97.3);

// Gespeichert wird der Stand an der Linie, auch wenn die App erst später schreibt.
(async () => {
  const rows = [];
  const stints = [0, 1].map(n => ({ id: 's' + n, position: n, laps: 34, duration_minutes: 61 }));
  const sync = { stints, laps: [], incidents: [], team: { raceStart: Date.now() }, isWriter: () => true, updateStint: async () => {}, setRole: async () => {},
    state: () => ({}), addLap: async row => rows.push(row), upsertLive: async () => {}, findAppIncident: () => null, addIncident() {}, updateIncident() {}, sendDriver() {} };
  const e = new Engine({ sync, settings: { get: () => 5 } });
  await e.handle({ live: { laps: 1, stops: 0, inPits: false, pitState: 'none', driving: true, lapFrac: 0.05, driver: 'Arved', ve: 94.2, fuel: 76.9 },
    events: [{ type: 'lap', lap: 1, time: 108.7, valid: true, clean: true, pit: false, yellow: false, ve: 94.37, fuel: 77.04 }] });
  assert.strictEqual(rows[0].ve, 94.37); assert.strictEqual(rows[0].fuel, 77.04);
  console.log('detect-energy ok');
})().catch(err => { console.error(err); process.exit(1); });
