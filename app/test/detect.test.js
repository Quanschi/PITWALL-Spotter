const assert = require('assert');
const { Tracker } = require('../src/main/detect');

function veh(o) {
  return Object.assign({ mID: 7, mDriverName: 'Alex', mVehicleName: 'BMW M4 GT3', mVehicleClass: 'GT3', mTotalLaps: 0,
    mLastLapTime: 0, mBestLapTime: 0, mNumPitstops: 0, mIsPlayer: false, mControl: 2, mInPits: false, mPlace: 3,
    mPitState: 0, mInGarageStall: false, mUnderYellow: false, mLapStartET: 0, mFinishStatus: 0 }, o);
}
function data(et, car) {
  return { info: { mCurrentET: et, mEndET: 3600, mSessionTimeRemaining: 3600 - et, mTrackName: 'Spa', mSession: 10, mGamePhase: 5 },
    vehicles: [car, veh({ mID: 3, mDriverName: 'Fremd', mPlace: 1 }), veh({ mID: 4, mDriverName: 'Anderer', mVehicleClass: 'LMP2', mPlace: 2 })],
    playerHasVehicle: false, player: null };
}
const rest = { standings: [{ slotId: 7, carNumber: '23', veFraction: 0.64, hasFocus: true }, { slotId: 3, carNumber: '7' }] };
const cfg = { carNumber: '23', driverNames: ['Alex', 'Ben'] };

const t = new Tracker();
let all = [], last, now = 0, et = 0;
const step = (car, dt = 1) => { et += dt; now += dt * 1000; const r = t.update(data(et, car), rest, cfg, now); all.push(...r.events); last = r; return r; };

step(veh({}));
assert.equal(last.status, 'ok'); assert.equal(last.live.via, 'number'); assert.equal(last.live.classPosition, 2); assert.equal(last.live.ve, 64);
for (let lap = 1; lap <= 6; lap++) step(veh({ mTotalLaps: lap, mLastLapTime: 100 + lap * 0.1 }));
assert.equal(all.filter(e => e.type === 'lap').length, 6);
assert.ok(Math.abs(last.live.avgLap - 100.4) < 0.01, 'avg ' + last.live.avgLap);
step(veh({ mTotalLaps: 7, mLastLapTime: 110.5 }));
assert.ok(all.some(e => e.type === 'slow_lap' && e.lap === 7));
assert.ok(Math.abs(last.live.avgLap - 100.4) < 0.01, 'slow lap excluded');
step(veh({ mTotalLaps: 7, mPitState: 1 }));
step(veh({ mTotalLaps: 7, mPitState: 2, mInPits: true }));
step(veh({ mTotalLaps: 7, mPitState: 3, mInPits: true }));
step(veh({ mTotalLaps: 7, mPitState: 3, mInPits: true }), 40);
step(veh({ mTotalLaps: 7, mPitState: 4, mInPits: true, mDriverName: 'Ben' }), 11);
step(veh({ mTotalLaps: 8, mPitState: 0, mInPits: false, mDriverName: 'Ben', mLastLapTime: 130 }));
const types = all.map(e => e.type);
['pit_request', 'pit_in', 'pit_stop', 'driver_change', 'pit_out'].forEach(k => assert.ok(types.includes(k), k));
const stop = all.find(e => e.type === 'pit_stop');
assert.equal(stop.seconds, 51); assert.equal(last.live.stops, 1); assert.equal(last.live.pitTotal, 51);
assert.ok(!all.some(e => e.type === 'slow_lap' && e.lap === 8), 'in-lap is no incident');
assert.equal(all.find(e => e.type === 'driver_change').to, 'Ben');
// eingefroren
const r = t.update(data(et, veh({})), rest, cfg, now + 6000);
assert.equal(r.status, 'frozen');
// kein Auto
const t2 = new Tracker();
const r2 = t2.update(data(1, veh({ mID: 9, mDriverName: 'X' })), { standings: [] }, { carNumber: '99', driverNames: ['Nobody'] }, 1);
assert.equal(r2.status, 'no_car'); assert.equal(r2.candidates.length, 3);
console.log('detect ok');
