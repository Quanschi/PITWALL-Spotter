// Training: erkennt die Sitzungsart und zeichnet im Training die Telemetrie
// des eigenen Autos lokal auf (jede neue Telemetrie-Zeile, ohne Ausdünnen).
// Pro fertiger Lap eine gepackte Datei im App-Ordner, dazu eine Übersicht.
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const trackmap = require('./trackmap');

// mSession: 0 Testtag, 1–4 Training, 5–8 Quali, 9 Warm-up, 10–13 Rennen
function sessionKind(n) {
  if (n == null || n < 0) return null;
  if (n >= 10) return 'race';
  if (n >= 5 && n <= 8) return 'quali';
  return 'training';
}

const CHANNELS = [
  ['gas', 'Gas'], ['brake', 'Bremse'], ['steer', 'Lenkung'], ['gear', 'Gang'], ['speed', 'Speed'],
  ['pos', 'Position'], ['ve', 'VE'], ['fuel', 'Sprit'], ['tyres', 'Reifen'], ['damage', 'Schaden'],
];
const STALE_MS = 3000;
// Speicherregel: je Strecke und Auto beste gültige Lap (trocken und nass) plus die letzten (Einstellung keepLaps, Standard 20 mit der besten),
// dazu die letzte Sitzung komplett und alles mit „Behalten“.
const KEEP_LAPS = 20, WET = 0.1;
// Gefahrener Weg unter diesem Anteil der Streckenlänge = abgebrochen (Box/Menü mitten in der Runde).
const FULL_LAP = 0.9;

// Alles, was LMU über das eigene Auto liefert. [Kürzel, Wert, Nachkommastellen]
// FAST: bei jedem Messwert (samples). SLOW: ändert sich träge, alle 0,1 s (slow).
// Werte bleiben in den Einheiten von LMU (Temperaturen der Räder in Kelvin).
const FAST = [
  ['y', t => t.mPos?.y, 2], ['yaw', t => t.mOri && Math.atan2(t.mOri[2].x, t.mOri[2].z), 3],
  ['pl', (t, c) => c.mPathLateral, 2], ['te', (t, c) => c.mTrackEdge, 2], // Abstand zur Ideallinie / zum Rand (aus der Wertung, ca. 5/s)
  ['gf', t => t.mFilteredThrottle, 3], ['bf', t => t.mFilteredBrake, 3], ['sf', t => t.mFilteredSteering, 3], ['cl', t => t.mUnfilteredClutch, 3],
  ['ax', t => t.mLocalAccel?.x, 2], ['ay', t => t.mLocalAccel?.y, 2], ['az', t => t.mLocalAccel?.z, 2], ['wy', t => t.mLocalRot?.y, 3],
  ['abs', t => +t.mABSActive, 0], ['tc', t => +t.mTCActive, 0], ['lim', t => +t.mSpeedLimiterActive, 0], ['sec', t => t.mCurrentSector & 0x7fffffff, 0], // oberstes Bit = Boxengasse
];
const SLOW = [
  ['fuel', t => t.mFuel, 2], ['ve', t => t.mVirtualEnergy, 4], ['soc', t => t.mSoC, 4], ['regen', t => t.mRegen, 2],
  ['water', t => t.mEngineWaterTemp, 1], ['oil', t => t.mEngineOilTemp, 1], ['turbo', t => t.mTurboBoostPressure, 0],
  ['torque', t => t.mEngineTorque, 1], ['clutchRpm', t => t.mClutchRPM, 0], ['shaft', t => t.mSteeringShaftTorque, 2],
  ['bias', t => t.mRearBrakeBias, 4], ['absSet', t => t.mABS, 0], ['tcSet', t => t.mTC, 0], ['tcSlip', t => t.mTCSlip, 0], ['tcCut', t => t.mTCCut, 0],
  ['map', t => t.mMotorMap, 0], ['mig', t => t.mMigration, 0], ['arbF', t => t.mFrontAntiSway, 0], ['arbR', t => t.mRearAntiSway, 0],
  ['rhF', t => t.mFrontRideHeight, 4], ['rhR', t => t.mRearRideHeight, 4], ['wing', t => t.mFrontWingHeight, 4],
  ['def3F', t => t.mFront3rdDeflection, 4], ['def3R', t => t.mRear3rdDeflection, 4],
  ['drag', t => t.mDrag, 0], ['dfF', t => t.mFrontDownforce, 0], ['dfR', t => t.mRearDownforce, 0],
  ['eTorque', t => t.mElectricBoostMotorTorque, 1], ['eRpm', t => t.mElectricBoostMotorRPM, 0], ['eState', t => t.mElectricBoostMotorState, 0],
  ['eTemp', t => t.mElectricBoostMotorTemperature, 1], ['eWater', t => t.mElectricBoostWaterTemperature, 1],
  ['lico', t => t.mLiftAndCoastProgress, 0], ['lights', t => +t.mHeadlights, 0], ['wiper', t => t.mWiperState, 0],
  ['flapF', t => t.mFrontFlapActivated, 0], ['flapR', t => t.mRearFlapActivated, 0], ['delta', t => t.mDeltaBest, 3],
];
// Je Rad (vl, vr, hl, hr). WHEEL_FAST bei jedem Messwert, WHEEL_SLOW alle 0,1 s.
const WHEEL_FAST = [['surf', w => w.mSurfaceType, 0], ['rot', w => w.mRotation, 1]];
const WHEEL_SLOW = [
  ['brakeTemp', w => w.mBrakeTemp, 0], ['brakeP', w => w.mBrakePressure, 3], ['press', w => w.mPressure, 1], ['wear', w => w.mWear, 4],
  ['tempL', w => w.mTemperature?.[0], 1], ['tempM', w => w.mTemperature?.[1], 1], ['tempR', w => w.mTemperature?.[2], 1],
  ['carcass', w => w.mTireCarcassTemperature, 1], ['innerL', w => w.mTireInnerLayerTemperature?.[0], 1],
  ['innerM', w => w.mTireInnerLayerTemperature?.[1], 1], ['innerR', w => w.mTireInnerLayerTemperature?.[2], 1],
  ['load', w => w.mTireLoad, 0], ['latF', w => w.mLateralForce, 0], ['lonF', w => w.mLongitudinalForce, 0], ['grip', w => w.mGripFract, 3],
  ['slipLat', w => w.mLateralPatchVel, 2], ['slipLon', w => w.mLongitudinalPatchVel, 2],
  ['rh', w => w.mRideHeight, 4], ['defl', w => w.mSuspensionDeflection, 4], ['vdefl', w => w.mVerticalTireDeflection, 4],
  ['susp', w => w.mSuspForce, 0], ['camber', w => w.mCamber, 4], ['toe', w => w.mToe, 4],
  ['flat', w => +w.mFlat, 0], ['off', w => +w.mDetached, 0],
];
const WHEELS = ['FL', 'FR', 'RL', 'RR'];
const SLOW_S = 0.1;
// Wetter im Verlauf der Runde, alle 2 s: 0–1 wie von LMU geliefert, tod = Uhrzeit im Spiel in Sekunden.
const WEATHER_S = 2, WEATHER = [['rain', 'mRaining', 3], ['wet', 'mAvgPathWetness', 3], ['cloud', 'mDarkCloud', 3], ['tod', 'mTimeOfDay', 0]];

const num = (v, n) => Number.isFinite(v) ? round(v, n) : null;
const keys = (list, wheelList) => [...list.map(x => x[0]), ...wheelList.flatMap(([k]) => WHEELS.map(w => k + w))];
const empty = names => Object.fromEntries(names.map(k => [k, []]));

function record(out, t, car, list, wheelList) {
  for (const [k, get, n] of list) out[k].push(num(get(t, car), n));
  for (const [k, get, n] of wheelList) WHEELS.forEach((w, i) => out[k + w].push(num(t.wheels?.[i] && get(t.wheels[i]), n)));
}

// Angaben, die sich während einer Lap nicht ändern.
function lapInfo(info, t, car) {
  const w = info.mWind;
  return {
    model: t.mVehicleModel || null, cls: car.mVehicleClass || null,
    compoundF: t.mFrontTireCompoundName || null, compoundR: t.mRearTireCompoundName || null,
    maxRpm: num(t.mEngineMaxRPM, 0), maxGears: t.mMaxGears ?? null, fuelCapacity: num(t.mFuelCapacity, 1),
    steerRange: num(t.mPhysicalSteeringWheelRange, 0), steerRangeVisual: num(t.mVisualSteeringWheelRange, 0),
    absMax: t.mABSMax ?? null, tcMax: t.mTCMax ?? null,
    ambient: num(info.mAmbientTemp, 1), trackTemp: num(info.mTrackTemp, 1), rain: num(info.mRaining, 2),
    wetness: num(info.mAvgPathWetness, 2), cloud: num(info.mDarkCloud, 2), tod: num(info.mTimeOfDay, 0), wind: w ? num(Math.hypot(w.x, w.y, w.z), 1) : null,
    grip: info.mTrackGripLevel ?? null, trackLen: num(info.mLapDist, 1),
  };
}

// Volle Runde ohne Zeit von LMU (mLastLapTime -1) = gestrichen. Das gilt auch für die Folgerunde nach einem Cut kurz
// vor Start/Ziel: dort bleibt mLapInvalidated aus, nur die Zeit fehlt.
// Zeit und Gültigkeit einer Lap. t: Zeit seit Rundenbeginn je Messwert.
// - Out-Lap: LMU zählt Runde 0 ab Sessionstart -> nur die aufgezeichnete Dauer zählt.
// - Aufzeichnung erst mitten in der Runde begonnen (Menü, Replay, App-Neustart)
//   -> "Unvollständig", sonst wird ein Teilstück zur Bestzeit.
const START_TOLERANCE_S = 2;
function judge(lap, t, scoreTime, fromScore) {
  const dur = t.length ? t[t.length - 1] - t[0] : 0;
  const complete = t.length > 0 && t[0] < START_TOLERANCE_S;
  const time = !lap.outLap && fromScore && scoreTime > 0 ? scoreTime : dur;
  const reason = lap.outLap ? 'Out-Lap' : lap.pit ? 'In-Lap' : !complete ? 'Unvollständig' : lap.short ? 'Abgebrochen' : lap.invalid || !fromScore ? 'Track Limits' : null;
  return { time, reason };
}

// Gefahrener Weg in Metern; Sprünge (zurück in die Box) zählen nicht.
function driven(x, z) {
  let m = 0;
  for (let i = 1; i < (x?.length || 0); i++) { const h = Math.hypot(x[i] - x[i - 1], z[i] - z[i - 1]); if (h < 50) m += h; }
  return m;
}

class Training {
  // survey: Quali und Rennen – nur die Strecke vermessen, keine Laps speichern
  constructor({ dir, log = () => {}, survey = false }) {
    this.dir = dir; this.log = log; this.survey = survey;
    this.keepLaps = () => KEEP_LAPS;
    this.indexFile = path.join(dir, 'index.json');
    this.laps = survey ? [] : this.loadIndex();
    if (!survey) this.repair();
    this.reset();
  }

  reset() {
    this.lap = null; this.lastET = null; this.lastETAt = 0; this.status = null;
    this.frames = []; this.chan = {}; this.live = null; this.pending = null;
  }

  loadIndex() { try { return JSON.parse(fs.readFileSync(this.indexFile, 'utf8')); } catch { return []; } }
  saveIndex() { fs.mkdirSync(this.dir, { recursive: true }); fs.writeFileSync(this.indexFile, JSON.stringify(this.laps)); }

  // Ältere Laps nachprüfen (einmalig): mitten in der Runde begonnene oder abgebrochene
  // Aufzeichnungen galten früher als gültig und konnten eine falsche Bestzeit werden.
  repair() {
    let changed = false;
    const old = this.laps.filter(l => l.chk !== 3), ref = {}, data = new Map();
    for (const l of old.length ? this.laps : []) {
      try {
        const c = JSON.parse(zlib.gunzipSync(fs.readFileSync(path.join(this.dir, l.file)))).channels;
        const m = driven(c.x, c.z);
        data.set(l, { t: c.t, m });
        if (!l.reason || l.reason === 'Track Limits') ref[l.track] = Math.max(ref[l.track] || 0, m);
      } catch {}
    }
    for (const l of old) {
      const d = data.get(l);
      if (d) {
        const short = d.m > 0 && d.m < FULL_LAP * (l.trackLen || ref[l.track] || 0);
        const r = judge({ outLap: l.reason === 'Out-Lap', pit: l.reason === 'In-Lap', invalid: l.reason === 'Track Limits' || !l.s1, short }, d.t, l.time, true); // ohne Sektorzeit = LMU hat die Runde nicht gewertet
        l.time = r.time; l.valid = !r.reason; l.reason = r.reason;
      }
      l.chk = 3; changed = true;
    }
    if (changed) try { this.saveIndex(); } catch (e) { this.log('training repair', e.message); }
  }

  // Eine gespeicherte Lap lesen (Metadaten + Kanäle).
  read(id) {
    const l = this.laps.find(x => x.id === id);
    if (!l) return null;
    return { meta: l, gz: fs.readFileSync(path.join(this.dir, l.file)) };
  }

  setShared(id, shared, setup = false) {
    const l = this.laps.find(x => x.id === id);
    if (l) { l.shared = shared; l.sharedSetup = shared && setup; this.saveIndex(); }
  }

  remove(id) {
    const l = this.laps.find(x => x.id === id);
    if (!l) return false;
    try { fs.unlinkSync(path.join(this.dir, l.file)); } catch {}
    this.laps = this.laps.filter(x => x.id !== id);
    this.saveIndex();
    return true;
  }

  setKeep(id, keep) {
    const l = this.laps.find(x => x.id === id);
    if (!l) return false;
    l.keep = !!keep; this.saveIndex();
    return true;
  }

  // Ganze Sitzung behalten; später in ihr gefahrene Laps erben das.
  keepSession(session, keep) {
    const list = this.laps.filter(x => session && x.session === session);
    for (const l of list) { l.keep = !!keep; l.sessionKeep = !!keep; }
    if (list.length) this.saveIndex();
    return list.length > 0;
  }

  // Löscht, was die Speicherregel nicht mehr hält. Die letzte Sitzung ist die der
  // neuesten gültigen Lap: eine neue verdrängt die alte also erst mit ihrer ersten vollen Runde.
  excess() {
    const max = Number(this.keepLaps()), keep = (max >= 1 ? max : KEEP_LAPS) - 1;
    const latest = [...this.laps].reverse().find(l => l.valid)?.session;
    const groups = new Map();
    for (const l of this.laps) {
      const k = l.track + '|' + (l.model || l.vehicle);
      if (!groups.has(k)) groups.set(k, []);
      groups.get(k).push(l);
    }
    const drop = new Set();
    for (const list of groups.values()) {
      const best = new Set([false, true].map(wet => list.filter(l => l.valid && (l.wetness > WET) === wet).sort((a, b) => a.time - b.time)[0]));
      list.filter(l => !best.has(l)).reverse().slice(keep)
        .filter(l => !l.keep && !(latest && l.session === latest)).forEach(l => drop.add(l));
    }
    return drop;
  }

  prune() {
    const drop = this.excess();
    if (!drop.size) return;
    for (const l of drop) try { fs.unlinkSync(path.join(this.dir, l.file)); } catch {}
    this.laps = this.laps.filter(l => !drop.has(l));
    this.saveIndex();
    this.log('training prune', drop.size + ' Laps');
  }

  // Für die Einstellungen: was gespeichert ist und was nach der nächsten Lap gelöscht würde.
  store() {
    let bytes = 0;
    for (const l of this.laps) try { bytes += fs.statSync(path.join(this.dir, l.file)).size; } catch {}
    return { laps: this.laps.length, bytes, drop: this.excess().size };
  }

  // r: Ergebnis von readPlayer(); now in ms. Wird so oft wie möglich aufgerufen.
  update(r, now = Date.now()) {
    if (!r) { this.status = null; return; }
    const { info, player: t, car } = r;
    const kind = sessionKind(info.mSession);
    this.kind = kind;
    // Uhr zurückgesprungen, andere Strecke oder Sitzungsart -> neue Sitzung
    const mark = { et: info.mCurrentET, key: info.mTrackName + '|' + info.mSession };
    if (this.mark && (mark.key !== this.mark.key || mark.et < this.mark.et - 5)) { this.abort(now); this.newSession = true; this.lap = null; this.pending = null; }
    this.mark = mark;
    if ((kind === 'training') === this.survey || !t || !car || !car.mIsPlayer || car.mControl !== 0) {
      this.abort(now, car);
      this.status = null; this.live = null;
      return;
    }
    // Ohne neue Telemetrie (Spiel hängt, Pause, noch nicht bereit) -> wartet
    if (t.mElapsedTime !== this.lastET) { this.lastET = t.mElapsedTime; this.lastETAt = now; }
    const fresh = now - this.lastETAt < STALE_MS;
    const inPits = car.mInPits || car.mInGarageStall;
    this.status = !fresh ? 'wait' : (!info.mInRealtime || inPits) ? 'pause' : 'rec';
    this.track = info.mTrackName; this.vehicle = car.mVehicleName || t.mVehicleName; this.car = t.mVehicleModel || this.vehicle;

    const prevSeen = this.lastSeenLast; this.lastSeenLast = car.mLastLapTime;
    if (this.pending && (car.mLastLapTime !== this.pending.prevLast || now - this.pending.at > 3000)) this.finish(car, now);

    const lapNo = t.mLapNumber;
    if (!this.lap || this.lap.n !== lapNo) {
      if (this.lap && lapNo > this.lap.n && this.lap.samples.t.length > 20) this.pending = { lap: this.lap, prevLast: prevSeen ?? car.mLastLapTime, at: now };
      this.lap = this.newLap(lapNo, t, car, info);
    }
    if (!fresh || t.mElapsedTime === this.lap.lastET) { this.track_(t, car, now, false); return; }
    this.lap.lastET = t.mElapsedTime;

    // Wertung (ca. 5/s): Ort, Runden-Meter und Abstände aus demselben Stand, nur so passen sie exakt zusammen.
    const q = car.mPos, sc = this.lap.score, lapT = num(info.mCurrentET - t.mLapStartET, 3);
    if (q && lapT != null && (car.mLapDist !== this.lap.lastD || q.x !== this.lap.lastX)) {
      this.lap.lastD = car.mLapDist; this.lap.lastX = q.x;
      sc.t.push(lapT); sc.d.push(num(car.mLapDist, 2)); sc.x.push(num(q.x, 3)); sc.z.push(num(q.z, 3));
      sc.pl.push(num(car.mPathLateral, 3)); sc.te.push(num(car.mTrackEdge, 3)); sc.pit.push(+!!(car.mInPits || car.mInGarageStall));
    }

    const v = t.mLocalVel, speed = Math.sqrt(v.x * v.x + v.y * v.y + v.z * v.z) * 3.6;
    const S = this.lap.samples;
    S.t.push(round(t.mElapsedTime - t.mLapStartET, 3));
    S.d.push(round(car.mLapDist, 1));
    S.x.push(round(t.mPos.x, 2)); S.z.push(round(t.mPos.z, 2));
    S.v.push(round(speed, 1));
    S.g.push(round(t.mUnfilteredThrottle, 3)); S.b.push(round(t.mUnfilteredBrake, 3)); S.s.push(round(t.mUnfilteredSteering, 3));
    S.n.push(t.mGear); S.r.push(Math.round(t.mEngineRPM));
    record(S, t, car, FAST, WHEEL_FAST);
    const tl = S.t[S.t.length - 1], L = this.lap.slow;
    if (!L.t.length || tl - L.t[L.t.length - 1] >= SLOW_S) {
      L.t.push(tl); record(L, t, car, SLOW, WHEEL_SLOW);
      L.dent.push((t.mDentSeverity || []).join(''));
    }
    const W = this.lap.weather;
    if (!W.t.length || tl - W.t[W.t.length - 1] >= WEATHER_S) { W.t.push(tl); for (const [k, f, n] of WEATHER) W[k].push(num(info[f], n)); }
    if (t.mLapInvalidated) this.lap.invalid = true;
    if (inPits) this.lap.pit = true;
    this.lap.top = Math.max(this.lap.top, speed);
    this.frames.push(now);
    this.track_(t, car, now, true);
    this.live = {
      lapTime: S.t[S.t.length - 1], speed: Math.round(speed), gear: t.mGear,
      gas: Math.round(t.mUnfilteredThrottle * 100), brake: Math.round(t.mUnfilteredBrake * 100), steer: Math.round(t.mUnfilteredSteering * 100) / 100,
      lap: lapNo, best: this.bestFor(this.track, this.vehicle),
    };
    // Für das Trainings-Overlay: Runden-Meter aus der letzten Wertung (ca. 5/s) bis jetzt weitergerechnet.
    this.onFrame?.({ d: car.mLapDist + speed / 3.6 * Math.max(0, Math.min(0.5, t.mElapsedTime - info.mCurrentET)), x: t.mPos?.x, z: t.mPos?.z, t: t.mElapsedTime, v: speed, g: t.mUnfilteredThrottle, b: t.mUnfilteredBrake, track: this.track, car: t.mVehicleModel || this.vehicle });
  }

  // Auto verlassen (Garage, Menü) mitten in der Runde: trotzdem speichern, sonst fehlt genau der Abflug.
  // Unter 5 s Daten oder ohne echtes Tempo (nur in der Box gestanden) wird nichts angelegt.
  abort(now, car) {
    const lap = this.lap; this.lap = null;
    if (this.pending) this.finish(car?.mIsPlayer ? car : { mLastLapTime: this.pending.prevLast }, now); // Ziellinie gerade erst überquert
    if (!lap || lap.samples.t.length < 500 || lap.top < 50) return;
    lap.aborted = true;
    this.pending = { lap, prevLast: this.lastSeenLast, at: now };
    this.finish({ mLastLapTime: this.lastSeenLast }, now);
  }

  takeNewSession() { const n = !!this.newSession; this.newSession = false; return n; }

  newLap(n, t, car, info) {
    const ve = t.mVirtualEnergy > 0 ? t.mVirtualEnergy * 100 : null;
    const fuel = t.mFuelCapacity > 0 ? t.mFuel / t.mFuelCapacity * 100 : null;
    return {
      n, startedAt: Date.now(), sessionNo: info.mSession, et: info.mCurrentET ?? 0, newSession: this.takeNewSession(), setup: this.setup || null, svm: this.svm || null, lastET: null, top: 0, invalid: false, pit: !!(car.mInPits || car.mInGarageStall), outLap: !!(car.mInPits || car.mInGarageStall),
      tankPct: Math.round(fuel ?? ve ?? 0), tankKind: fuel != null ? 'fuel' : 've', // Sprit ist das Gewicht, VE nicht
      samples: { t: [], d: [], x: [], z: [], v: [], g: [], b: [], s: [], n: [], r: [], ...empty(keys(FAST, WHEEL_FAST)) },
      slow: { t: [], dent: [], ...empty(keys(SLOW, WHEEL_SLOW)) },
      score: empty(['t', 'd', 'x', 'z', 'pl', 'te', 'pit']),
      weather: empty(['t', ...WEATHER.map(x => x[0])]),
      info: lapInfo(info, t, car),
    };
  }

  // Lap fertig: Zeit und Sektoren aus der Wertung (kommen kurz nach dem Lapwechsel).
  finish(car, now) {
    const { lap, prevLast } = this.pending; this.pending = null;
    if (this.survey) return this.measureLap(lap);
    const fromScore = car.mLastLapTime > 0 && car.mLastLapTime !== prevLast;
    const short = lap.aborted || lap.info.trackLen > 0 && driven(lap.samples.x, lap.samples.z) < FULL_LAP * lap.info.trackLen;
    const { time, reason } = judge({ ...lap, short }, lap.samples.t, car.mLastLapTime, fromScore);
    const s1 = fromScore && !reason && car.mLastSector1 > 0 ? car.mLastSector1 : null, s2c = fromScore && !reason && car.mLastSector2 > 0 ? car.mLastSector2 : null;
    const id = `${new Date(lap.startedAt).toISOString().replace(/[:.]/g, '-')}-L${lap.n}`;
    // Dieselbe Sitzung auch nach einem App-Neustart: gleiche Strecke und Art, Uhr weitergelaufen.
    const last = this.laps[this.laps.length - 1];
    const same = !lap.newSession && !!last?.session && last.track === this.track && last.sessionNo === lap.sessionNo && lap.et > last.et && lap.startedAt - last.at < 2 * 3600e3;
    const kept = same && !!last.sessionKeep;
    const range = tankRange(lap.slow), tankPct = range ?? lap.tankPct;
    const meta = {
      session: same ? last.session : id, sessionNo: lap.sessionNo, et: lap.et, keep: kept, sessionKeep: kept,
      id, file: id + '.json.gz', at: lap.startedAt, track: this.track, vehicle: this.vehicle, lap: lap.n,
      time: round(time, 3), s1: s1 && round(s1, 3), s2: s1 && s2c ? round(s2c - s1, 3) : null, s3: s2c ? round(time - s2c, 3) : null,
      top: Math.round(lap.top), tankPct, tankKind: range != null ? 'range' : lap.tankKind, tank: tankLabel(tankPct),
      valid: !reason, reason, samples: lap.samples.t.length, chk: 3, hasSetup: !!lap.setup, ...lap.info,
    };
    try {
      fs.mkdirSync(this.dir, { recursive: true });
      const channels = { ...lap.samples, d: fineDist(lap.samples, lap.score) };
      fs.writeFileSync(path.join(this.dir, meta.file), zlib.gzipSync(JSON.stringify({ ...meta, channels, slow: lap.slow, score: lap.score, weather: lap.weather, setup: lap.setup, svm: lap.svm && { text: lap.svm.text, name: lap.svm.name, folder: lap.svm.folder } })));
      this.laps.push(meta); this.saveIndex();
      this.log('training lap', meta.track, meta.lap, meta.time, meta.samples + ' Werte');
      this.onLap?.(meta, channels);
      this.prune();
    } catch (e) { this.log('training save', e.message); }
    this.measureLap(lap);
  }

  trackFile(track) { return path.join(this.dir, 'strecke-' + String(track).replace(/[^\p{L}\p{N}]+/gu, '-') + '.json'); }
  trackModel(track) { try { return JSON.parse(fs.readFileSync(this.trackFile(track), 'utf8')); } catch { return {}; } }
  measureLap(lap) {
    try {
      const channels = { ...lap.samples, d: fineDist(lap.samples, lap.score) };
      this.measure(this.track, lap.score, channels);
      this.onMeasure?.(this.track, lap.score, channels);
    } catch (e) { this.log('trackmap', e.message); }
  }
  measure(track, score, channels) {
    fs.mkdirSync(this.dir, { recursive: true });
    fs.writeFileSync(this.trackFile(track), JSON.stringify(trackmap.addCurbs(trackmap.addLap(this.trackModel(track), score), channels)));
  }

  bestFor(track, vehicle) {
    const l = this.laps.filter(x => x.valid && x.track === track && x.vehicle === vehicle).sort((a, b) => a.time - b.time)[0];
    return l ? l.time : null;
  }

  // Merkt sich je Kanal, ob ein Wert ankommt und wann er sich zuletzt geändert hat.
  track_(t, car, now, frame) {
    const w = t.wheels || [];
    const vals = {
      gas: t.mUnfilteredThrottle, brake: t.mUnfilteredBrake, steer: t.mUnfilteredSteering, gear: t.mGear,
      speed: round(Math.hypot(t.mLocalVel.x, t.mLocalVel.y, t.mLocalVel.z), 2), pos: round(t.mPos.x, 1) + ',' + round(t.mPos.z, 1),
      ve: t.mVirtualEnergy, fuel: t.mFuel, tyres: w.map(x => round(x.mWear, 3) + '/' + round(x.mTemperature?.[1] ?? 0, 0)).join(' '),
      damage: (t.mDentSeverity || []).join(''),
    };
    for (const [k] of CHANNELS) {
      const c = this.chan[k] || (this.chan[k] = { last: undefined, changedAt: 0, seen: false });
      const v = vals[k];
      const ok = v != null && !(typeof v === 'number' && !isFinite(v));
      if (ok) c.seen = true;
      if (ok && v !== c.last) { if (c.last !== undefined) c.changedAt = now; c.last = v; }
    }
    if (frame) { const cut = now - 2000; while (this.frames.length && this.frames[0] < cut) this.frames.shift(); }
  }

  check(now = Date.now()) {
    const rate = Math.round(this.frames.length / 2);
    return CHANNELS.map(([k, label]) => {
      const c = this.chan[k];
      if (!c || !c.seen) return { key: k, label, ok: false, text: 'fehlt' };
      const event = k === 'damage' || k === 'tyres';
      if (event) return { key: k, label, ok: true, text: 'bei Änderung' };
      const moving = now - c.changedAt < 10000;
      return { key: k, label, ok: true, text: moving && rate ? rate + '/s' : 'unverändert' };
    });
  }

  state() {
    return {
      kind: this.kind || null, status: this.status, track: this.track || null, vehicle: this.vehicle || null,
      live: this.live, check: this.check(), laps: this.laps, rate: Math.round(this.frames.length / 2),
    };
  }
}

// LMU liefert die Runden-Meter nur ca. 5-mal je Sekunde (bei Tempo bis 16 m Sprung).
// Je Messwert neu bestimmen: gefahrener Weg aus x/z, an den Wertungs-Orten auf deren Meter gesetzt.
function fineDist({ t, x, z, d }, score) {
  if (!t.length) return d;
  const s = [0];
  for (let i = 1; i < t.length; i++) s.push(s[i - 1] + Math.hypot(x[i] - x[i - 1], z[i] - z[i - 1]));
  const hits = [];
  let from = 0;
  for (let k = 0; k < score.t.length; k++) {
    // nur Messwerte im Umkreis von 1 s, sonst trifft am Start/Ziel das falsche Rundenende
    while (from < t.length && t[from] < score.t[k] - 1) from++;
    let best = -1, dist = 5;
    for (let i = from; i < t.length && t[i] <= score.t[k] + 1; i++) {
      const h = Math.hypot(x[i] - score.x[k], z[i] - score.z[k]);
      if (h < dist) { dist = h; best = i; }
    }
    if (best >= 0) hits.push([s[best], score.d[k]]);
  }
  if (!hits.length) return d;
  // Meldungen mit dem Stand der alten Runde (am Start/Ziel) passen nicht zum Rest
  const off = hits.map(([a, b]) => b - a).sort((a, b) => a - b)[hits.length >> 1];
  const pts = hits.filter(([a, b]) => Math.abs(b - a - off) < 200).sort((a, b) => a[0] - b[0])
    .filter((p, i, all) => !i || p[0] > all[i - 1][0]);
  if (pts.length < 2) return d;
  let k = 0;
  return s.map(v => {
    while (k < pts.length - 2 && v > pts[k + 1][0]) k++;
    const [a, da] = pts[k], [b, db] = pts[k + 1];
    const m = v < a ? da + v - a : v > b ? db + v - b : da + (db - da) * (v - a) / (b - a);
    return round(m, 2);
  });
}

// Autos mit VE: 100 % ist der Sprit, den 100 % VE brauchen (mehr mitzunehmen lohnt nicht). Sprit je VE
// (Fuel Ratio) kommt aus dem Verbrauch der Runde. Es zählt nur der Sprit (Gewicht). null = kein VE oder nicht messbar.
function tankRange({ ve, fuel } = {}) {
  if (!(ve?.[0] > 0)) return null;
  const dv = ve[0] - ve.at(-1), df = fuel[0] - fuel.at(-1);
  return dv > 0.003 && df > 0 ? Math.round(Math.min(1, fuel[0] * dv / df) * 100) : null;
}
function tankLabel(p) { return p <= 35 ? 'Quali' : p >= 70 ? 'Voll' : 'Mittel'; }
function round(x, n) { const f = 10 ** n; return Math.round(x * f) / f; }

module.exports = { fineDist, judge, Training, sessionKind, tankLabel, tankRange };
