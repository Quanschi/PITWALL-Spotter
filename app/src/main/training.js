// Training: erkennt die Sitzungsart und zeichnet im Training die Telemetrie
// des eigenen Autos lokal auf (jede neue Telemetrie-Zeile, ohne Ausdünnen).
// Pro fertiger Lap eine gepackte Datei im App-Ordner, dazu eine Übersicht.
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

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

// Zeit und Gültigkeit einer Lap. t: Zeit seit Rundenbeginn je Messwert.
// - Out-Lap: LMU zählt Runde 0 ab Sessionstart -> nur die aufgezeichnete Dauer zählt.
// - Aufzeichnung erst mitten in der Runde begonnen (Menü, Replay, App-Neustart)
//   -> "Unvollständig", sonst wird ein Teilstück zur Bestzeit.
const START_TOLERANCE_S = 2;
function judge(lap, t, scoreTime, fromScore) {
  const dur = t.length ? t[t.length - 1] - t[0] : 0;
  const complete = t.length > 0 && t[0] < START_TOLERANCE_S;
  const time = !lap.outLap && fromScore && scoreTime > 0 ? scoreTime : dur;
  const reason = lap.outLap ? 'Out-Lap' : lap.pit ? 'In-Lap' : !complete ? 'Unvollständig' : lap.invalid ? 'Track Limits' : null;
  return { time, reason };
}

class Training {
  constructor({ dir, log = () => {} }) {
    this.dir = dir; this.log = log;
    this.indexFile = path.join(dir, 'index.json');
    this.laps = this.loadIndex();
    this.repair();
    this.reset();
  }

  reset() {
    this.lap = null; this.lastET = null; this.lastETAt = 0; this.status = null;
    this.frames = []; this.chan = {}; this.live = null; this.pending = null;
  }

  loadIndex() { try { return JSON.parse(fs.readFileSync(this.indexFile, 'utf8')); } catch { return []; } }
  saveIndex() { fs.mkdirSync(this.dir, { recursive: true }); fs.writeFileSync(this.indexFile, JSON.stringify(this.laps)); }

  // Ältere Laps nachprüfen (einmalig): mitten in der Runde begonnene Aufzeichnung
  // galt früher als gültig und konnte eine falsche Bestzeit werden.
  repair() {
    let changed = false;
    for (const l of this.laps) {
      if (l.chk) continue;
      try {
        const t = JSON.parse(zlib.gunzipSync(fs.readFileSync(path.join(this.dir, l.file)))).channels.t;
        const r = judge({ outLap: l.reason === 'Out-Lap', pit: l.reason === 'In-Lap', invalid: l.reason === 'Track Limits' }, t, l.time, true);
        l.time = r.time; l.valid = !r.reason; l.reason = r.reason;
      } catch {}
      l.chk = 1; changed = true;
    }
    if (changed) try { this.saveIndex(); } catch (e) { this.log('training repair', e.message); }
  }

  // Eine gespeicherte Lap lesen (Metadaten + Kanäle).
  read(id) {
    const l = this.laps.find(x => x.id === id);
    if (!l) return null;
    return { meta: l, gz: fs.readFileSync(path.join(this.dir, l.file)) };
  }

  setShared(id, shared) {
    const l = this.laps.find(x => x.id === id);
    if (l) { l.shared = shared; this.saveIndex(); }
  }

  remove(id) {
    const l = this.laps.find(x => x.id === id);
    if (!l) return false;
    try { fs.unlinkSync(path.join(this.dir, l.file)); } catch {}
    this.laps = this.laps.filter(x => x.id !== id);
    this.saveIndex();
    return true;
  }

  // r: Ergebnis von readPlayer(); now in ms. Wird so oft wie möglich aufgerufen.
  update(r, now = Date.now()) {
    if (!r) { this.status = null; return; }
    const { info, player: t, car } = r;
    const kind = sessionKind(info.mSession);
    this.kind = kind;
    if (kind !== 'training' || !t || !car || !car.mIsPlayer || car.mControl !== 0) {
      if (this.lap) this.lap = null;
      this.status = null; this.live = null;
      return;
    }
    // Ohne neue Telemetrie (Spiel hängt, Pause, noch nicht bereit) -> wartet
    if (t.mElapsedTime !== this.lastET) { this.lastET = t.mElapsedTime; this.lastETAt = now; }
    const fresh = now - this.lastETAt < STALE_MS;
    const inPits = car.mInPits || car.mInGarageStall;
    this.status = !fresh ? 'wait' : (!info.mInRealtime || inPits) ? 'pause' : 'rec';
    this.track = info.mTrackName; this.vehicle = car.mVehicleName || t.mVehicleName;

    const prevSeen = this.lastSeenLast; this.lastSeenLast = car.mLastLapTime;
    if (this.pending && (car.mLastLapTime !== this.pending.prevLast || now - this.pending.at > 3000)) this.finish(car, now);

    const lapNo = t.mLapNumber;
    if (!this.lap || this.lap.n !== lapNo) {
      if (this.lap && lapNo > this.lap.n && this.lap.samples.t.length > 20) this.pending = { lap: this.lap, prevLast: prevSeen ?? car.mLastLapTime, at: now };
      this.lap = this.newLap(lapNo, t, car);
    }
    if (!fresh || t.mElapsedTime === this.lap.lastET) { this.track_(t, car, now, false); return; }
    this.lap.lastET = t.mElapsedTime;

    const v = t.mLocalVel, speed = Math.sqrt(v.x * v.x + v.y * v.y + v.z * v.z) * 3.6;
    const S = this.lap.samples;
    S.t.push(round(t.mElapsedTime - t.mLapStartET, 3));
    S.d.push(round(car.mLapDist, 1));
    S.x.push(round(t.mPos.x, 2)); S.z.push(round(t.mPos.z, 2));
    S.v.push(round(speed, 1));
    S.g.push(round(t.mUnfilteredThrottle, 3)); S.b.push(round(t.mUnfilteredBrake, 3)); S.s.push(round(t.mUnfilteredSteering, 3));
    S.n.push(t.mGear); S.r.push(Math.round(t.mEngineRPM));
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
  }

  newLap(n, t, car) {
    const ve = t.mVirtualEnergy > 0 ? t.mVirtualEnergy * 100 : null;
    const fuel = t.mFuelCapacity > 0 ? t.mFuel / t.mFuelCapacity * 100 : null;
    return {
      n, startedAt: Date.now(), lastET: null, top: 0, invalid: false, pit: !!(car.mInPits || car.mInGarageStall), outLap: !!(car.mInPits || car.mInGarageStall),
      tankPct: Math.round(ve ?? fuel ?? 0), tankKind: ve != null ? 've' : 'fuel',
      samples: { t: [], d: [], x: [], z: [], v: [], g: [], b: [], s: [], n: [], r: [] },
    };
  }

  // Lap fertig: Zeit und Sektoren aus der Wertung (kommen kurz nach dem Lapwechsel).
  finish(car, now) {
    const { lap, prevLast } = this.pending; this.pending = null;
    const fromScore = car.mLastLapTime > 0 && car.mLastLapTime !== prevLast;
    const { time, reason } = judge(lap, lap.samples.t, car.mLastLapTime, fromScore);
    const s1 = fromScore && !reason && car.mLastSector1 > 0 ? car.mLastSector1 : null, s2c = fromScore && !reason && car.mLastSector2 > 0 ? car.mLastSector2 : null;
    const id = `${new Date(lap.startedAt).toISOString().replace(/[:.]/g, '-')}-L${lap.n}`;
    const meta = {
      id, file: id + '.json.gz', at: lap.startedAt, track: this.track, vehicle: this.vehicle, lap: lap.n,
      time: round(time, 3), s1: s1 && round(s1, 3), s2: s1 && s2c ? round(s2c - s1, 3) : null, s3: s2c ? round(time - s2c, 3) : null,
      top: Math.round(lap.top), tankPct: lap.tankPct, tankKind: lap.tankKind, tank: tankLabel(lap.tankPct),
      valid: !reason, reason, samples: lap.samples.t.length, chk: 1,
    };
    try {
      fs.mkdirSync(this.dir, { recursive: true });
      fs.writeFileSync(path.join(this.dir, meta.file), zlib.gzipSync(JSON.stringify({ ...meta, channels: lap.samples })));
      this.laps.push(meta); this.saveIndex();
      this.log('training lap', meta.track, meta.lap, meta.time, meta.samples + ' Werte');
    } catch (e) { this.log('training save', e.message); }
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

function tankLabel(p) { return p <= 35 ? 'Quali' : p >= 70 ? 'Voll' : 'Mittel'; }
function round(x, n) { const f = 10 ** n; return Math.round(x * f) / f; }

module.exports = { judge, Training, sessionKind, tankLabel };
