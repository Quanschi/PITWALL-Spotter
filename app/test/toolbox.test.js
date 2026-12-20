// Toolbox mit einem erfundenen Rennen prüfen: Ø-Lap, Verbrauch, nötige Stopps (gegen die echten Stopps
// bis zum Ziel), Aufholen in s/Lap, Box-Laps raus, Gelb- und Cut-Laps drin (normale Laps), Neustart der Session.
const assert = require('assert');
const { Toolbox } = require('../src/main/toolbox');

function race({ endET = 3600, fcy = [1500, 1700], until = endET + 300, probeAt = null, cutLap = null }) {
  // slot, Klasse, Lapzeit, Verbrauch je Lap (VE), Vorsprung in s
  const cars = [
    { id: 1, cls: 'GT3', lap: 100.0, use: 0.030, head: 0 },     // wir
    { id: 2, cls: 'GT3', lap: 100.4, use: 0.034, head: 10 },    // vor uns, langsamer
    { id: 3, cls: 'GT3', lap: 99.7, use: 0.026, head: -8 },     // hinter uns, schneller
    { id: 4, cls: 'Hypercar', lap: 90, use: 0.04, head: 30 },   // andere Klasse
  ].map(c => ({ ...c, dist: c.head / c.lap, ve: 1, total: 0, pitUntil: -1, stops: 0, stopsAfterProbe: 0, lastLap: 0, lapStart: -c.head, inPits: false }));
  const tb = new Toolbox();
  let probe = null;
  for (let t = 0; t <= until; t += 0.5) {
    const phase = t >= fcy[0] && t < fcy[1] ? 6 : 5;
    for (const c of cars) {
      if (c.done) continue;
      const pace = phase === 6 ? c.lap + 25 : c.lap;
      const inPitLane = t < c.pitUntil;
      c.dist += 0.5 / (inPitLane ? pace + 30 : pace);
      c.inPits = inPitLane;
      if (Math.floor(c.dist) > c.total) {
        c.total = Math.floor(c.dist);
        c.lastLap = t - c.lapStart + (cutLap && c.id === 1 && c.total === cutLap ? -1.5 : 0);
        c.lapStart = t;
        c.ve -= c.use * (c.lastLap / pace);
        if (t >= endET) c.done = true;
        // Box, wenn die nächste Lap nicht mehr reicht (Box an der Linie: halbe Lap davor und danach in der Gasse).
        else if (c.ve < c.use * 1.05) { c.ve = 1; c.stops++; if (probe) c.stopsAfterProbe++; c.pitUntil = t + 25; c.inPits = true; }
      }
    }
    const lead = Math.max(...cars.filter(c => c.cls === 'GT3').map(c => c.dist));
    const data = {
      info: { mSession: 10, mCurrentET: t, mEndET: endET, mGamePhase: phase },
      vehicles: cars.map((c, i) => ({ mID: c.id, mVehicleClass: c.cls, mPlace: 0, mTotalLaps: c.total, mLastLapTime: c.lastLap, mInPits: c.inPits, mPitState: c.inPits ? 3 : 0, mNumPitstops: c.stops, mFuelFraction: 255, mTimeIntoLap: t - c.lapStart, mDriverName: 'D' + c.id, _d: c.dist, _i: i })),
    };
    data.vehicles.sort((a, b) => b._d - a._d).forEach((v, i) => { v.mPlace = i + 1; });
    const rest = { standings: cars.map(c => ({ slotId: c.id, carNumber: String(c.id), teamName: 'Team ' + c.id, veFraction: c.ve, timeBehindClassLeader: (lead - c.dist) * 100, lapsBehindClassLeader: Math.floor(lead - c.dist) })) };
    tb.update(data, rest);
    if (probeAt != null && !probe && t >= probeAt) probe = tb.view(1);
  }
  return { tb, cars, probe };
}

// Nötige Stopps ab Lap-Mitte des Rennens gegen die wirklich gefahrenen Stopps bis zum Ziel (ohne Gelbphase, damit Ø = Pace).
{
  const { cars, probe } = race({ probeAt: 2000, fcy: [0, 0] });
  assert(probe, 'Ansicht da');
  assert.deepStrictEqual(probe.cars.map(c => c.slot), [2, 1, 3], 'nur GT3, nach Platz');
  for (const c of probe.cars) {
    const sim = cars.find(x => x.id === c.slot);
    assert(Math.abs(c.avg - sim.lap) < 0.05, `Ø ohne Box: ${c.slot} ${c.avg} statt ${sim.lap}`);
    assert(Math.abs(c.energy.per - sim.use * 100) < 0.05, `Verbrauch ${c.slot}: ${c.energy.per}`);
    assert.strictEqual(c.energy.kind, 've');
    assert.strictEqual(c.stops, sim.stopsAfterProbe, `Stopps ${c.slot}: geschätzt ${c.stops}, gefahren ${sim.stopsAfterProbe}`);
  }
  // Aufholen (5 L): wir minus die anderen. Vor uns langsamer -> negativ + Einholen; hinter uns schneller -> positiv.
  const p5 = probe.pace['5'];
  const d = s => p5.cars.find(x => x.slot === s);
  assert(Math.abs(d(2).delta - -0.4) < 0.02, 'gegen #2: ' + d(2).delta);
  assert(Math.abs(d(3).delta - 0.3) < 0.02, 'gegen #3: ' + d(3).delta);
  assert(d(2).eta > 0 && d(3).eta == null && d(1).delta == null, 'Einholen nur vor uns');
  const gap2 = probe.cars.find(c => c.slot === 2).gap;
  assert(gap2 < 0 && Math.abs(d(2).eta - -gap2 / 0.4) < 2, 'Einholen = Abstand / Δ');
  assert(p5.to - p5.from >= 4 && p5.n === 5, '5 saubere Laps, Box-Laps übersprungen');
  assert(probe.pace['stint'].n >= 2, 'Stint-Fenster');
}

// Gelb-Laps zählen mit (Arved, 20.12.: Flaggen sind normale Laps): direkt nach der Gelbphase sind sie im Ø und im Fenster.
{
  const { probe } = race({ probeAt: 1760 });
  const us = probe.cars.find(c => c.us);
  assert(us.avg > 100.5, 'Gelb-Laps im Ø: ' + us.avg);
  assert(probe.pace['3'].ourAvg > 101, 'Gelb-Laps im Fenster');
}

// Laps mit Cut zählen mit (ihre Zeit geht in den Ø ein).
{
  const { probe } = race({ probeAt: 900, cutLap: 6 });
  const us = probe.cars.find(c => c.us);
  assert(us.avg < 100 - 0.05, 'Cut-Lap im Ø: ' + us.avg);
}

// Am Anfang zu wenige Laps: kein Ø, keine Stopps, kein Δ – nichts erfunden.
{
  const { probe } = race({ probeAt: 250 });
  const us = probe.cars.find(c => c.us);
  assert.strictEqual(us.avg, null);
  assert.strictEqual(us.stops, null);
  assert(probe.pace['5'].cars.every(x => x.delta == null));
}

// Neue Session: alles von vorn.
{
  const { tb } = race({ until: 800 });
  tb.update({ info: { mSession: 11, mCurrentET: 1, mEndET: 3600, mGamePhase: 5 }, vehicles: [{ mID: 1, mVehicleClass: 'GT3', mPlace: 1, mTotalLaps: 0 }] }, null);
  assert.strictEqual(tb.cars.get(1).laps.length, 0, 'neue Session leer');
  assert(tb.view(1) && tb.view(1).cars[0].avg == null);
}

// Ohne LMU-Seite (kein REST): Sprit-Verbrauch aus dem Shared Memory, kein Abstand.
{
  const tb = new Toolbox();
  let fuel = 1;
  for (let lap = 0; lap <= 12; lap++) {
    if (lap) fuel -= 0.05;
    tb.update({ info: { mSession: 10, mCurrentET: lap * 100 + 1, mEndET: 3600, mGamePhase: 5 }, vehicles: [{ mID: 7, mVehicleClass: 'LMP2', mPlace: 1, mTotalLaps: lap, mLastLapTime: 100, mFuelFraction: Math.round(fuel * 255), mTimeIntoLap: 1 }] }, null);
  }
  const v = tb.view(7);
  assert.strictEqual(v.cars[0].energy.kind, 'fuel');
  assert(Math.abs(v.cars[0].energy.per - 5) < 0.4, 'Sprit 5 %/L: ' + v.cars[0].energy.per);
  assert.strictEqual(v.cars[0].gap, null);
  assert(v.cars[0].stops >= 1);
}

console.log('toolbox ok');
