// Erkennt aus den LMU-Daten das Teamauto und Ereignisse wie Box rein/raus,
// Standzeit, Fahrerwechsel, fertige Laps und langsame Laps.
// Reine Logik ohne Electron, damit sie mit Testdaten geprüft werden kann.

const PIT = { 0: 'none', 1: 'request', 2: 'entering', 3: 'stopped', 4: 'exiting', 5: 'exiting' };
const FROZEN_MS = 5000;

function norm(s) { return String(s || '').trim().toLowerCase().replace(/\s+/g, ' '); }
// Spielname und Pitwall-Name weichen oft ab („Max“ / „Max_82“, „M. Muster“ / „Max Muster“):
// Groß/klein, Zahlen-Anhänge und Sonderzeichen zählen nicht, ein gleicher Vor- oder Nachname reicht.
function nameKey(s) { return String(s || '').toLowerCase().replace(/[_\-.\s]*\d+$/, '').replace(/[^a-z0-9äöüß ]+/g, ' ').replace(/\s+/g, ' ').trim(); }
function sameName(a, b) {
  const x = nameKey(a), y = nameKey(b);
  if (!x || !y) return false;
  if (x === y) return true;
  const tx = x.split(' ').filter(t => t.length >= 3), ty = y.split(' ').filter(t => t.length >= 3);
  if (tx.length === 1 || ty.length === 1) return tx.some(t => ty.includes(t));
  return tx[0] === ty[0] && tx[tx.length - 1] === ty[ty.length - 1];
}

// Wetter jetzt aus der Sitzung (Shared Memory, für alle PCs gleich). Temperaturen in °C, Anteile 0–1, Wind in m/s.
function weatherOf(si) {
  if (si.mAmbientTemp == null || !isFinite(si.mAmbientTemp)) return null;
  const r1 = x => (isFinite(x) ? Math.round(x * 10) / 10 : null);
  const pct = x => (isFinite(x) ? Math.round(Math.max(0, Math.min(1, x)) * 100) : null);
  const w = si.mWind || {};
  const wind = isFinite(w.x) ? Math.hypot(w.x || 0, w.y || 0, w.z || 0) : null;
  return { air: r1(si.mAmbientTemp), track: r1(si.mTrackTemp), rain: pct(si.mRaining), cloud: pct(si.mDarkCloud),
    wetAvg: pct(si.mAvgPathWetness), wetMin: pct(si.mMinPathWetness), wetMax: pct(si.mMaxPathWetness), wind: r1(wind) };
}

// Teamauto finden. Reihenfolge: bestätigter Slot -> Fahrer-App-Slot -> Startnummer -> Namen.
// LMU-Mischungsnamen auf Pitwall-Namen (Soft/Medium/Hard/Wet) bringen.
function compound(name) {
  const n = String(name || '').toLowerCase();
  if (/wet|rain/.test(n)) return 'Wet';
  if (/soft/.test(n)) return 'Soft';
  if (/med/.test(n)) return 'Medium';
  if (/hard/.test(n)) return 'Hard';
  return name || '';
}

// mDentSeverity: 8 Stellen rund ums Auto (0 = keiner, 1 = leicht, 2 = stark), im Uhrzeigersinn ab vorn:
// vorn, vorn-rechts, rechts, hinten-rechts, hinten, hinten-links, links, vorn-links.
// Geprüft am 19.12. im Rennen: [1,1,0,1,0,0,0,0] = Schaden vorne und hinten.
function damageOf(d) {
  if (!d) return null;
  const lvl = (...i) => Math.max(...i.map(k => d[k] || 0));
  const out = {};
  for (const [k, v] of [['front', lvl(7, 0, 1)], ['right', lvl(2)], ['rear', lvl(3, 4, 5)], ['left', lvl(6)]]) if (v) out[k] = v === 1 ? 'leicht' : 'stark';
  return out;
}

// Schaden in Prozent: 8 Stellen × Stufe 0–2.
function damagePct(d) {
  if (!d) return null;
  let sum = 0;
  for (let i = 0; i < 8; i++) sum += Math.min(2, d[i] || 0);
  return Math.round(sum / 16 * 100);
}

// Startplatz in der Klasse aus der LMU-Startaufstellung (Qualifying-Platz gesamt -> Klasse).
function classQualiPos(standings, st) {
  if (!st || st.qualification == null) return null;
  return 1 + standings.filter(s => s.carClass === st.carClass && s.qualification != null && s.qualification < st.qualification).length;
}

function findTeamCar(vehicles, standings, cfg) {
  const bySlot = id => vehicles.find(v => v.mID === id);
  // Dieser PC fährt selbst: Das eigene Auto ist das Teamauto – ohne Namen oder Startnummer.
  const own = vehicles.find(v => v.mIsPlayer && v.mControl === 0);
  if (own) return { slot: own.mID, via: 'own' };
  if (cfg.confirmedSlot != null && bySlot(cfg.confirmedSlot)) return { slot: cfg.confirmedSlot, via: 'confirmed' };
  if (cfg.driverSlot != null && bySlot(cfg.driverSlot)) return { slot: cfg.driverSlot, via: 'driver' };
  if (cfg.carNumber) {
    const hit = standings.filter(s => String(s.carNumber).replace('#', '') === String(cfg.carNumber).replace('#', ''));
    if (hit.length === 1 && bySlot(hit[0].slotId)) return { slot: hit[0].slotId, via: 'number' };
  }
  const names = (cfg.driverNames || []).map(norm).filter(Boolean);
  if (names.length) {
    const hit = vehicles.filter(v => names.some(n => sameName(n, v.mDriverName)));
    if (hit.length === 1) return { slot: hit[0].mID, via: 'name', needsConfirm: true };
  }
  return null;
}

// Kandidaten für „Ist das euer Auto?“ (höchstens 3).
function candidates(vehicles, standings, cfg) {
  const names = (cfg.driverNames || []).map(norm);
  const num = String(cfg.carNumber || '').replace('#', '');
  const score = v => {
    const st = standings.find(s => s.slotId === v.mID) || {};
    return (names.some(n => sameName(n, v.mDriverName)) ? 2 : 0) + (num && String(st.carNumber) === num ? 2 : 0) + (st.hasFocus ? 1 : 0) + (v.mIsPlayer ? 1 : 0);
  };
  return vehicles.map(v => ({ v, s: score(v) })).sort((a, b) => b.s - a.s).slice(0, 3).map(({ v }) => {
    const st = standings.find(s => s.slotId === v.mID) || {};
    return { slot: v.mID, carNumber: st.carNumber || '', driver: v.mDriverName, carClass: v.mVehicleClass, vehicle: v.mVehicleName };
  });
}

function classPosition(vehicles, car) {
  return 1 + vehicles.filter(v => v !== car && v.mVehicleClass === car.mVehicleClass && v.mPlace > 0 && v.mPlace < car.mPlace).length;
}

// VE und Sprit in % mit zwei Nachkommastellen. Fährt dieser PC selbst: aus der eigenen Telemetrie (bei jedem Lesen aktuell);
// sonst VE aus LMUs Wertung (kommt nur alle 5 s). Rennen 20.12.: mit der Wertung schwankte der Verbrauch pro Lap 2,7–3,0 %.
const r2 = x => Math.round(x * 10000) / 100;
function energyNow(tel, st) {
  const ve = tel && tel.mVirtualEnergy > 0 ? r2(tel.mVirtualEnergy) : st.veFraction != null ? r2(st.veFraction) : tel ? r2(tel.mVirtualEnergy || 0) : null;
  const fuel = tel && tel.mFuelCapacity > 0 ? r2(tel.mFuel / tel.mFuelCapacity) : null;
  return { ve, fuel };
}

class Tracker {
  constructor(opts = {}) {
    this.cleanLaps = opts.cleanLaps || 5;
    this.slowLapSeconds = opts.slowLapSeconds || 5;
    this.reset();
  }

  reset() {
    this.slot = null; this.prev = null; this.lastET = null; this.lastETChange = 0;
    this.stopStart = null; this.moveET = null; this.lapFlags = { pit: false, yellow: false, incident: false };
    this.laps = []; this.pitTotal = 0; this.stops = 0; this.lastStopSeconds = null;
    this.wearBeforeStop = null; this.compoundsBeforeStop = null; this.startClassPos = null;
    this.session = null; this.racing = false; this.lmuStopsBase = 0;
  }

  // data: Ergebnis von sharedmem.parse(); rest: Ergebnis von rest.poll() (darf alt sein)
  update(data, rest, cfg, now = Date.now()) {
    const events = [];
    const standings = (rest && rest.standings) || [];
    if (!data) return { status: 'no_lmu', events };

    const et = data.info.mCurrentET;
    if (et !== this.lastET) { this.lastET = et; this.lastETChange = now; }
    if (now - this.lastETChange > FROZEN_MS) return { status: 'frozen', events };
    if (!data.vehicles.length) return { status: 'no_session', events };

    const found = findTeamCar(data.vehicles, standings, cfg);
    if (!found) return { status: 'no_car', candidates: candidates(data.vehicles, standings, cfg), events };
    if (found.slot !== this.slot) { this.reset(); this.slot = found.slot; }
    // Neue Sitzung (Training → Quali → Rennen) oder Sitzung neu gestartet: Stopps, Laps und Standzeit gehören nicht ins neue Rennen.
    // Rennen 20.12.: Stopps aus der Zeit vor dem Start wurden mitgezählt, die App begann bei Stint 3.
    if (this.session != null && (data.info.mSession !== this.session || et + 5 < this.prevET)) { const slot = this.slot; this.reset(); this.slot = slot; }
    this.session = data.info.mSession; this.prevET = et;
    // Stopps zählen erst ab der grünen Flagge (auch FCY, Rot, Ende, Pause). Vor dem Start steht das Auto in der Box oder Garage.
    const racing = [5, 6, 7, 8, 9].includes(data.info.mGamePhase);
    const car = data.vehicles.find(v => v.mID === this.slot);
    if (racing && !this.racing) {
      // Was LMU vor dem Start schon als Stopp gezählt hat, abziehen.
      if (car.mTotalLaps === 0) { this.lmuStopsBase = car.mNumPitstops || 0; this.stops = 0; this.pitTotal = 0; this.lastStopSeconds = null; }
      this.stopStart = null;
    }
    this.racing = racing;
    const st = standings.find(s => s.slotId === this.slot) || {};

    // Fährt dieser PC selbst das Teamauto?
    const driving = !!(car.mIsPlayer && car.mControl === 0 && data.playerHasVehicle);
    const tel = driving ? data.player : null;

    // Steht das Auto in der Box? LMU meldet den Zustand „steht“ nicht zuverlässig (Rennen 19.12.: kein einziger Stopp erkannt),
    // deshalb zusätzlich: in der Boxengasse und schneller als 0,5 m/s nicht mehr.
    const v = car.mLocalVel;
    const speed = v ? Math.hypot(v.x, v.y, v.z) : null;
    // Beim Arbeiten am Auto wackelt es kurz (Testfahrt 23.12.: ein Stopp wurde als zwei gezählt). Losgefahren ist es erst ab 3 m/s;
    // die Standzeit endet trotzdem beim ersten Rollen (moveET).
    const still = car.mPitState === 3 || (car.mInPits && speed != null && speed < 0.5);
    const rolling = !still && !!this.prev?.standing && car.mInPits && speed != null && speed < 3;
    if (still) this.moveET = null; else if (this.moveET == null) this.moveET = et;
    const standing = !car.mInGarageStall && (still || rolling);
    const pitState = car.mInGarageStall ? 'garage' : standing ? 'stopped' : (PIT[car.mPitState] || 'none');
    const p = this.prev;

    if (car.mUnderYellow) this.lapFlags.yellow = true;
    if (car.mInPits) this.lapFlags.pit = true;

    if (p) {
      if (racing) {
      if (p.pitState !== 'request' && pitState === 'request') events.push({ type: 'pit_request' });
      if (!p.inPits && car.mInPits) {
        events.push({ type: 'pit_in', lap: car.mTotalLaps });
        if (tel) { this.wearBeforeStop = tel.wheels.map(w => w.mWear); this.compoundsBeforeStop = [tel.mFrontTireCompoundName, tel.mRearTireCompoundName]; }
      }
      if (!p.standing && standing) this.stopStart = et;
      // Kurzes Anhalten in der Gasse (Stau) ist kein Stopp: erst ab 2 s.
      if (p.standing && !standing && this.stopStart != null && (this.moveET ?? et) - this.stopStart < 2) this.stopStart = null;
      if (p.standing && !standing && this.stopStart != null) {
        const seconds = Math.round(((this.moveET ?? et) - this.stopStart) * 10) / 10;
        this.stopStart = null;
        if (seconds > 0.5) {
          this.stops += 1; this.pitTotal += seconds; this.lastStopSeconds = seconds;
          const ev = { type: 'pit_stop', seconds, stop: this.stops, lap: car.mTotalLaps };
          if (tel && this.wearBeforeStop) {
            const names = [tel.mFrontTireCompoundName, tel.mFrontTireCompoundName, tel.mRearTireCompoundName, tel.mRearTireCompoundName].map(compound);
            ev.tires = ['fl', 'fr', 'rl', 'rr'].reduce((o, k, i) => {
              o[k] = tel.wheels[i].mWear > this.wearBeforeStop[i] + 0.02 ? names[i] : '';
              return o;
            }, {});
          }
          events.push(ev);
        }
      }
      if (p.inPits && !car.mInPits) events.push({ type: 'pit_out', lap: car.mTotalLaps });
      }
      if (p.driver && car.mDriverName && norm(p.driver) !== norm(car.mDriverName)) events.push({ type: 'driver_change', from: p.driver, to: car.mDriverName });
      // Jede gefahrene Lap zählt, auch mit Cut/Track Limits: Sie kostet Sprit und Reifen.
      // Bei ungültigen Laps schreibt LMU keine neue Rundenzeit, dann gilt die Zeit zwischen den Lap-Starts.
      const fresh = car.mLastLapTime > 0 && car.mLastLapTime !== p.lastLap;
      const byET = car.mTotalLaps === p.laps + 1 && p.lapStartET != null && car.mLapStartET > p.lapStartET ? car.mLapStartET - p.lapStartET : null;
      const lapTime = fresh ? car.mLastLapTime : byET;
      if (car.mTotalLaps > p.laps && lapTime > 0) {
        // Flaggen und Cuts sind normale Laps (Arved, 20.12.); nur Ein- und Ausfahrrunde (und Unfälle) zählen nicht.
        const clean = !this.lapFlags.pit && !this.lapFlags.incident;
        const lap = { lap: car.mTotalLaps, time: Math.round(lapTime * 1000) / 1000, clean, valid: !!fresh, pit: !!this.lapFlags.pit, yellow: !!this.lapFlags.yellow };
        this.laps.push(lap);
        const ref = this.avgClean(this.cleanLaps, true);
        // Deutlich langsamer ohne Box -> möglicher Vorfall; die Lap zählt nicht für den Schnitt.
        // Unter Gelb langsamer zu sein ist kein Vorfall.
        if (!this.lapFlags.pit && !this.lapFlags.yellow && ref && lap.time - ref > this.slowLapSeconds) {
          lap.clean = false;
          events.push({ type: 'slow_lap', lap: car.mTotalLaps, time: lap.time, lost: Math.round((lap.time - ref) * 10) / 10 });
        }
        // Stand genau an der Linie: Gespeichert wird dieser Wert, nicht der beim (evtl. späteren) Schreiben.
        const e = energyNow(tel, st);
        events.push({ type: 'lap', ...lap, ve: e.ve, fuel: e.fuel });
        this.lapFlags = { pit: !!car.mInPits, yellow: !!car.mUnderYellow, incident: false };
      }
    }
    if (tel && p && p.impactET != null && tel.mLastImpactET > p.impactET && tel.mLastImpactMagnitude > 0) {
      this.lapFlags.incident = true;
      events.push({ type: 'impact', lap: car.mTotalLaps + 1, magnitude: Math.round(tel.mLastImpactMagnitude), damage: damageOf(tel.mDentSeverity) });
    }

    this.prev = { pitState, standing, inPits: car.mInPits, laps: car.mTotalLaps, driver: car.mDriverName, impactET: tel ? tel.mLastImpactET : null, lastLap: car.mLastLapTime, lapStartET: car.mLapStartET };
    // Startplatz in der Klasse: beim Start (grüne Flagge, noch keine Lap gefahren).
    if (this.startClassPos == null && data.info.mGamePhase === 5 && car.mTotalLaps === 0) this.startClassPos = classPosition(data.vehicles, car);

    const live = {
      slot: this.slot, via: found.via, needsConfirm: !!found.needsConfirm,
      carNumber: st.carNumber || cfg.carNumber || '', driver: car.mDriverName, vehicle: car.mVehicleName, carClass: car.mVehicleClass,
      driving, pitState, inPits: car.mInPits, laps: car.mTotalLaps, lapStartET: car.mLapStartET,
      lastLap: car.mLastLapTime > 0 ? car.mLastLapTime : null, bestLap: car.mBestLapTime > 0 ? car.mBestLapTime : null,
      avgLap: this.avgClean(this.cleanLaps), classPosition: classPosition(data.vehicles, car), startClassPosition: this.startClassPos ?? classQualiPos(standings, st),
      stops: racing ? Math.max(this.stops, (car.mNumPitstops || 0) - this.lmuStopsBase) : 0, pitTotal: Math.round(this.pitTotal * 10) / 10, lastStop: this.lastStopSeconds,
      standingFor: standing && this.stopStart != null ? Math.round((et - this.stopStart) * 10) / 10 : null,
      ve: energyNow(tel, st).ve,
      timeRemaining: data.info.mSessionTimeRemaining > 0 ? data.info.mSessionTimeRemaining : Math.max(0, data.info.mEndET - et),
      track: data.info.mTrackName, session: data.info.mSession, phase: data.info.mGamePhase,
      focus: standings.find(s => s.hasFocus)?.slotId ?? null, penalties: st.penalties ?? (car.mNumPenalties >= 0 ? car.mNumPenalties : null),
      // Zielstatus des Teamautos: 0 fährt noch, 1 im Ziel, 2 DNF, 3 DQ. place = Platz gesamt.
      finish: car.mFinishStatus || 0, place: car.mPlace || null,
      // Erlaubte Cut-Punkte (Sitzungsregel): Schritte bis zur Strafe / Schritte pro Punkt.
      cutsAllowed: data.info.mTrackLimitsStepsPerPoint > 0 && data.info.mTrackLimitsStepsPerPenalty > 0
        ? Math.round(data.info.mTrackLimitsStepsPerPenalty / data.info.mTrackLimitsStepsPerPoint * 100) / 100 : null,
      weather: weatherOf(data.info),
    };
    // Anteil der laufenden Lap (aus Zeit seit Lap-Start / Ø-Lap), für Lap-Angaben mit Nachkommastelle.
    const ref = live.avgLap || live.lastLap;
    live.lapFrac = ref && car.mLapStartET > 0 && et >= car.mLapStartET && !car.mInPits ? Math.min(0.99, (et - car.mLapStartET) / ref) : 0;
    // Sprit/Reifen/Schaden nur vom eigenen Auto – bei fremden Autos sind das Ersatzwerte von LMU.
    if (tel) {
      live.fuel = energyNow(tel, st).fuel;
      live.fuelLiters = Math.round(tel.mFuel * 10) / 10;
      live.tyres = tel.wheels.map((w, i) => ({
        // Lauffläche: Schnitt aus links/Mitte/rechts (nur die Mitte schwankt stark und lag im Rennen 19.12. deutlich zu tief).
        // Karkasse und Wohlfühltemperatur der Mischung (Kelvin) gehen mit, für die Farbe im Overlay.
        pos: ['fl', 'fr', 'rl', 'rr'][i], wear: Math.round(w.mWear * 100), temp: Math.round((w.mTemperature[0] + w.mTemperature[1] + w.mTemperature[2]) / 3 - 273.15),
        carcass: w.mTireCarcassTemperature > 200 ? Math.round(w.mTireCarcassTemperature - 273.15) : null,
        optimal: w.mOptimalTemp > 250 && w.mOptimalTemp < 450 ? Math.round(w.mOptimalTemp - 273.15) : null,
        pressure: Math.round(w.mPressure), flat: w.mFlat, compound: compound(i < 2 ? tel.mFrontTireCompoundName : tel.mRearTireCompoundName),
      }));
      live.damage = damageOf(tel.mDentSeverity);
      live.damagePct = damagePct(tel.mDentSeverity);
      // Cut-Punkte nur am Fahrer-PC (Telemetrie): Schritte / Schritte pro Punkt.
      if (data.info.mTrackLimitsStepsPerPoint > 0 && tel.mTrackLimitsSteps != null) live.cutPoints = Math.round(tel.mTrackLimitsSteps / data.info.mTrackLimitsStepsPerPoint * 100) / 100;
    } else {
      // Zuschauer/Spotter: Tankstand in % (Scoring, 0–255) und Schaden liefert LMU auch für fremde Autos echt.
      if (car.mFuelFraction > 0) live.fuel = Math.round(car.mFuelFraction / 255 * 1000) / 10;
      const dents = data.remoteDents ? data.remoteDents(car.mID) : null;
      if (dents) { live.damage = damageOf(dents); live.damagePct = damagePct(dents); }
    }
    return { status: 'ok', live, events };
  }

  // Nach einem Neustart die schon aufgezeichneten Laps des laufenden Stints übernehmen (für Ø und Vergleich).
  seedLaps(rows) {
    if (this.laps.length || !rows.length) return;
    // Ältere Laps sind unter Gelb als nicht sauber gespeichert: Gelb zählt jetzt normal mit.
    this.laps = rows.filter(r => r.lap_time > 0).map(r => ({ lap: r.lap, time: Number(r.lap_time), clean: !!r.clean || (!!r.yellow && !r.pit), valid: r.valid !== false, pit: !!r.pit, yellow: !!r.yellow }));
  }

  // Ø der letzten n sauberen Laps (ohne die gerade hinzugefügte, wenn excludeLast)
  avgClean(n, excludeLast = false) {
    const list = (excludeLast ? this.laps.slice(0, -1) : this.laps).filter(l => l.clean).slice(-n);
    if (list.length < Math.min(3, n)) return null;
    return Math.round(list.reduce((a, l) => a + l.time, 0) / list.length * 1000) / 1000;
  }
}

module.exports = { sameName, Tracker, findTeamCar, candidates, PIT };
