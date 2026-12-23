'use strict';
// Boxenstopp: gemessener Zeitverlust, Platz danach, LMU-Angabe, Reserve wie Pitwall, frühester Stopp.
const assert = require('assert');
const { PitMeter, fromEstimate, fromStops, reserveLaps, earliestLap } = require('../src/main/pitstop');
const near = (a, b, tol, msg) => assert(a != null && Math.abs(a - b) <= tol, `${msg}: ${a} statt ${b}`);

// Rennen simulieren: 5000 m, 100 s je Lap (50 m/s). Boxengasse 4700 m bis 300 m mit 20 m/s, Stand an der Linie.
const L = 5000;
function sim({ cars, until, fcy = null, each = () => {}, session = 10 }) {
  const m = new PitMeter();
  const st = cars.map(c => ({ ...c, x: c.start, hold: 0, lapsPit: [...(c.stops || [])] }));
  for (let t = 0; t <= until; t += 0.2) {
    for (const c of st) {
      const lap = Math.floor(c.x / L), d = c.x - lap * L, stop = c.lapsPit[0];
      const lane = stop && ((lap === stop.lap && d >= 4700) || (lap === stop.lap + 1 && d < 300));
      let v = lane ? 20 : 5000 / c.lap;
      if (lane && lap === stop.lap && d >= 4990 && c.hold < stop.stand) { v = 0; c.hold += 0.2; }
      if (stop && lap === stop.lap + 1 && d >= 300) { c.lapsPit.shift(); c.hold = 0; }
      c.x += v * 0.2; c.v = v; c.pit = !!lane;
    }
    m.update({ info: { mLapDist: L, mTrackName: 'Test', mSession: session, mCurrentET: t, mGamePhase: fcy && t >= fcy[0] && t < fcy[1] ? 6 : 5 },
      vehicles: st.map(c => ({ mID: c.id, mVehicleClass: c.cls || 'GT3', mTotalLaps: Math.floor(c.x / L), mLapDist: c.x % L, mInPits: c.pit, mInGarageStall: false, mFinishStatus: 0, mLocalVel: { x: c.v, y: 0, z: 0 } })) });
    each(m, st, t);
  }
  return { m, st };
}

// Gasse: 600 m mit 20 statt 50 m/s = 30 − 12 = 18 s, die Standzeit kommt getrennt.
{
  const { m } = sim({ until: 700, cars: [{ id: 1, lap: 100, start: 0, stops: [{ lap: 3, stand: 40 }] }, { id: 2, lap: 100, start: 500 }, { id: 9, lap: 90, start: 900, cls: 'Hypercar', stops: [{ lap: 2, stand: 10 }] }] });
  near(m.lane(1), 18, 0.6, 'eigene Boxengasse'); near(m.classStand(1), 40, 0.6, 'Standzeit');
  assert.strictEqual(m.lane(2), m.lane(1), 'ohne eigenen Stopp zählt die Klasse');
  assert.strictEqual(m.stops.filter(s => s.cls === 'GT3').length, 1);
  assert.strictEqual(m.lane(77), null, 'unbekanntes Auto');
}
// Platz nach dem Stopp: Vorhersage in der Lap davor gegen die gefahrenen Abstände danach.
{
  let guess = null, real = null;
  const cars = [{ id: 1, lap: 100, start: 1000, stops: [{ lap: 5, stand: 40 }] }, { id: 2, lap: 100, start: 1500 }, { id: 3, lap: 100, start: 0 }, { id: 4, lap: 100, start: -2500 + L }, { id: 5, lap: 100, start: 2000 - 3500 + L }].map(c => (c.id >= 4 ? { ...c, start: c.start - L } : c));
  // Autos 4 und 5 starten hinter der Linie: Position verschieben, damit nichts negativ ist.
  cars.forEach(c => { c.start += L; if (c.stops) c.stops[0].lap += 1; });
  sim({ until: 760, cars, each(m, st, t) {
    if (!guess && st[0].x >= 6 * L + 4000) guess = m.rejoin(1, 58);
    if (!real && st[0].x >= 7 * L + 1500) real = m.rejoin(1, 1e-6);
  } });
  assert.deepStrictEqual([guess.from, guess.to], [2, 4], 'P2 → P4');
  assert.strictEqual(guess.ahead.slot, 5); assert.strictEqual(guess.behind.slot, 4);
  near(guess.ahead.gap, -8, 0.7, 'vor uns'); near(guess.behind.gap, 12, 0.7, 'hinter uns');
  assert.strictEqual(real.to, guess.to); near(real.ahead.gap, guess.ahead.gap, 0.7, 'gefahren'); near(real.behind.gap, guess.behind.gap, 0.7, 'gefahren');
}
// Unter Gelb gemessene Stopps zählen nicht, vor dem ersten Stopp gibt es nichts.
{
  const { m } = sim({ until: 700, fcy: [350, 500], cars: [{ id: 1, lap: 100, start: 0, stops: [{ lap: 3, stand: 40 }] }] });
  assert.strictEqual(m.lane(1), null);
}
// LMU-Angaben der Testfahrt 23.12. gegen die gemessene Standzeit (7,4 / 156,0 / 13,6 s).
for (const [e, stand] of [[{ total: 6.1, damage: 0 }, 7.4], [{ total: 154, damage: 138.2 }, 156], [{ total: 12, damage: 0 }, 13.6]]) { const r = fromEstimate(e); near(r.work + r.repair, stand, 1, 'LMU'); }
assert.strictEqual(fromEstimate({ total: 0, damage: 0 }), null); assert.strictEqual(fromEstimate(null), null); assert.strictEqual(fromEstimate({ total: 'x' }), null);
// Letzter Stopp mit gleicher Arbeit.
const neu = { fl: 'Medium', fr: 'Medium', rl: 'Medium', rr: 'Medium' }, alt = { fl: '', fr: '', rl: '', rr: '' };
const stints = [{ pit_seconds: null }, { pit_seconds: 52, tires_actual: neu }, { pit_seconds: 30, tires_actual: alt }, { pit_seconds: 50, tires_actual: neu }];
assert.strictEqual(fromStops(stints, { tire_fl: 'Medium' }).work, 51); assert.strictEqual(fromStops(stints, {}).work, 30); assert.strictEqual(fromStops([], {}), null);
// Reserve wie Pitwall (ohne Angabe 1) und frühester Stopp: 218 Laps, danach 4 Stints à 29, 1 Lap Reserve → Lap 103.
assert.deepStrictEqual([undefined, null, 0, 1, 2, 5].map(v => reserveLaps({ refuel_reserve_laps: v })), [1, 1, 0, 1, 2, 1]);
assert.strictEqual(earliestLap({ laps: 94, lapFrac: 0.4, timeRemaining: 123.5 * 100, avg: 100, after: 4, full: 29, reserve: 1 }), 103);
assert.strictEqual(earliestLap({ laps: 94, lapFrac: 0.4, timeRemaining: 127.5 * 100, avg: 100, after: 4, full: 29, reserve: 1, loss: 100 }), 103, 'Stopps kosten Fahrzeit');
assert.strictEqual(earliestLap({ laps: 5, timeRemaining: 0, avg: 100, after: 1, full: 29, reserve: 1 }), null);
console.log('pitstop ok');
