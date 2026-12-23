'use strict';
// Boxenstopp-Rechnung: was ein Stopp wirklich kostet, wo ihr danach landet und wann ihr frühestens stoppen könnt.
// Reine Logik ohne Electron und Netz. Testfahrt 23.12. (Indianapolis): Abstände nach dem Stopp auf 0,3 bis 1,8 s genau.
const BIN = 50;               // m, Raster der Durchfahrtszeiten
const BEFORE = 600, AFTER = 900;   // m vor der Einfahrt und nach der Ausfahrt: Bremsen und Beschleunigen gehören zum Verlust
const FCY_PHASE = 6;
const EST_EXTRA = 1.6;        // s: So viel länger als LMUs Angabe stand das Auto im Mittel (1,3–2,0 s bei drei Stopps)

const median = a => { const s = a.slice().sort((x, y) => x - y), m = s.length >> 1; return s.length ? (s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2) : null; };

// Misst für jedes Auto den Zeitverlust der Boxengasse (ohne Standzeit) gegen seine letzte normale Lap auf demselben Stück.
class PitMeter {
  constructor() { this.track = null; this.stops = []; this.clear(); }
  clear() { this.cars = new Map(); this.session = null; this.et = null; }

  update(data) {
    if (!data || !data.vehicles.length) return;
    const i = data.info, len = i.mLapDist;
    if (!(len > 500)) return;
    // Die Gasse ist auf derselben Strecke immer gleich lang: gemessene Stopps gelten auch in der nächsten Sitzung.
    if (i.mTrackName !== this.track) { this.clear(); this.stops = []; this.track = i.mTrackName; }
    if (this.session !== i.mSession || (this.et != null && i.mCurrentET + 5 < this.et)) { this.clear(); this.session = i.mSession; }
    if (i.mCurrentET === this.et) return;
    this.et = i.mCurrentET; this.len = len; this.info = i;
    for (const v of data.vehicles) this.car(v, i.mCurrentET, i.mGamePhase === FCY_PHASE);
  }

  car(v, et, fcy) {
    const L = this.len;
    const old = this.cars.get(v.mID); let c = old, x = v.mTotalLaps * L + Math.max(0, Math.min(L, v.mLapDist));
    if (c) {
      // An der Linie springen Lap-Zähler und Position nicht im selben Moment um.
      if (x - c.x > L * 0.6 && x - c.x < L * 1.4) x -= L;
      else if (c.x - x > L * 0.6 && c.x - x < L * 1.4) x += L;
      if (x < c.x - 200 || x > c.x + L * 0.6 || et - c.et > 30) c = null;   // zurück in die Garage, neu gestartet, Lücke
    }
    if (!c) { this.cars.set(v.mID, { v, x, et, at: new Map(), ref: old?.ref || null, slow: 0, from: x, bad: false, pit: null }); return; }
    const x1 = Math.max(x, c.x);
    for (let b = Math.floor(c.x / BIN) + 1; b * BIN <= x1; b++) c.at.set(b, c.et + (et - c.et) * (b * BIN - c.x) / (x1 - c.x));
    if (c.at.size > 3 * L / BIN) for (const b of c.at.keys()) { if (b * BIN < x1 - 2.2 * L) c.at.delete(b); else break; }
    const vel = v.mLocalVel ? Math.hypot(v.mLocalVel.x, v.mLocalVel.y, v.mLocalVel.z) : null;
    if (v.mInPits && !c.v.mInPits && !v.mInGarageStall) c.pit = { in: x1, out: null, stand: 0, fcy };
    if (c.pit) {
      if (fcy) c.pit.fcy = true;
      if (v.mInGarageStall) c.pit = null;
      else if (v.mInPits) { if (vel != null && vel < 0.5) c.pit.stand += et - c.et; }
      else if (c.pit.out == null) c.pit.out = x1;
    }
    if (v.mInPits || fcy) c.bad = true;
    // Ganze Lap ohne Box und Gelb: neue Vergleichsrunde (Zeit ab der Linie je Streckenmeter).
    if (Math.floor(x1 / L) > Math.floor(c.x / L)) {
      const n = Math.floor(x1 / L) - 1;
      if (!c.bad && !c.pit && c.from <= n * L) {
        const t0 = this.time(c, n * L), t1 = this.time(c, (n + 1) * L);
        // Deutlich langsamere Laps (Dreher, Verkehr) taugen nicht als Vergleich.
        // Zwei solche hintereinander: Es ist wirklich langsamer geworden (Regen, Schaden).
        c.slow = t0 != null && t1 != null && c.ref && t1 - t0 >= c.ref.t * 1.05 ? c.slow + 1 : 0;
        if (t0 != null && t1 != null && (!c.slow || c.slow >= 2)) {
          const cum = []; for (let d = 0; d < L; d += BIN) cum.push(this.time(c, n * L + d) - t0);
          if (cum.every(Number.isFinite)) c.ref = { t: t1 - t0, cum };
        }
      }
      c.bad = !!v.mInPits || fcy;
    }
    c.x = x1; c.et = et; c.v = v;
    if (c.pit?.out != null && x1 >= c.pit.out + AFTER + BIN) this.done(c);
  }

  // Zeitpunkt, zu dem das Auto an der Stelle x (m seit Rennstart) war.
  time(c, x) {
    const b = Math.floor(x / BIN), a = c.at.get(b), z = c.at.get(b + 1);
    return a == null ? null : x === b * BIN ? a : z == null ? null : a + (z - a) * (x / BIN - b);
  }
  // Normale Fahrzeit seit Rennstart bis x.
  norm(ref, x) {
    const L = this.len, n = Math.floor(x / L), d = (x - n * L) / BIN, k = Math.floor(d);
    const a = ref.cum[k] ?? ref.t, z = ref.cum[k + 1], w = z != null ? BIN : L - k * BIN;
    return n * ref.t + a + ((z ?? ref.t) - a) * Math.min(1, (d - k) * BIN / w);
  }

  done(c) {
    const p = c.pit; c.pit = null;
    // Unter Gelb kostet ein Stopp weniger, eine Durchfahrt ohne Stehen ist keiner.
    if (p.fcy || !c.ref || p.stand < 1) return;
    const x0 = p.in - BEFORE, x1 = p.out + AFTER, t0 = this.time(c, x0), t1 = this.time(c, x1);
    if (t0 == null || t1 == null) return;
    const lane = t1 - t0 - (this.norm(c.ref, x1) - this.norm(c.ref, x0)) - p.stand;
    if (!(lane > 5 && lane < 180)) return;
    this.stops.push({ slot: c.v.mID, cls: c.v.mVehicleClass, session: this.session, lane, stand: p.stand });
    if (this.stops.length > 300) this.stops.shift();
  }

  // Boxengasse ohne Stehen: eigene Stopps, sonst die der Klasse.
  lane(slot) {
    const v = this.cars.get(slot)?.v, cls = this.stops.filter(s => v && s.cls === v.mVehicleClass);
    const own = cls.filter(s => s.slot === slot && s.session === this.session).slice(-3);
    return median((own.length ? own : cls).map(s => s.lane));
  }
  // Übliche Standzeit der Klasse in dieser Sitzung (der eigene erste Stopp steht noch aus).
  classStand(slot) {
    const v = this.cars.get(slot)?.v;
    return median(this.stops.filter(s => v && s.cls === v.mVehicleClass && s.session === this.session).map(s => s.stand));
  }

  // Platz in der Klasse und die Autos direkt davor und dahinter, wenn der Stopp `loss` Sekunden kostet.
  // gap < 0: vor uns. Gerechnet aus der Position auf der Strecke, in Zeit unserer letzten normalen Lap.
  rejoin(slot, loss) {
    const us = this.cars.get(slot);
    if (!us || !us.ref || !(loss > 0)) return null;
    const now = this.norm(us.ref, us.x);
    const all = [...this.cars.values()].filter(c => c !== us && c.v.mVehicleClass === us.v.mVehicleClass && !(c.v.mFinishStatus >= 2) && c.et >= this.et - 5)
      .map(c => ({ slot: c.v.mID, now: now - this.norm(us.ref, c.x) })).map(c => ({ slot: c.slot, before: c.now, gap: c.now - loss }));
    const ahead = all.filter(c => c.gap < 0).sort((a, b) => b.gap - a.gap), behind = all.filter(c => c.gap >= 0).sort((a, b) => a.gap - b.gap);
    return { from: 1 + all.filter(c => c.before < 0).length, to: 1 + ahead.length, ahead: ahead[0] || null, behind: behind[0] || null, lap: us.ref.t };
  }
}

// LMUs Angabe zum eingestellten Boxenmenü (/rest/strategy/pitstop-estimate) → Arbeit und Reparatur in ganzen Sekunden.
function fromEstimate(e) {
  if (!e || !(e.total > 0) || !(e.damage >= 0)) return null;
  return { work: Math.round(e.total - e.damage + EST_EXTRA), repair: Math.round(e.damage) };
}

// Standzeit ohne LMU-Angabe: Mittlerer eigener Stopp mit gleicher Arbeit (Reifen ja/nein). next: der Stint nach dem Stopp.
function fromStops(stints, next) {
  const tires = s => (s.tires_actual ? ['fl', 'fr', 'rl', 'rr'].some(k => s.tires_actual[k]) : null);
  const want = !!next && ['fl', 'fr', 'rl', 'rr'].some(k => next['tire_' + k]);
  const same = stints.filter(s => Number(s.pit_seconds) > 0 && tires(s) === want).slice(-3).map(s => Number(s.pit_seconds));
  return same.length ? { work: Math.round(median(same)), repair: 0 } : null;
}

// Reserve beim letzten Stopp wie in Pitwall (refuelReserveLaps): 0, 1 oder 2 Laps, ohne Angabe 1.
function reserveLaps(team) {
  const v = team?.refuel_reserve_laps;
  return v != null && [0, 1, 2].includes(Number(v)) ? Number(v) : 1;
}

// Früheste Lap, an deren Ende der nächste Stopp ohne zusätzlichen Stopp bis ins Ziel reicht.
// after: Stints nach dem Stopp, full: Laps mit voller Ladung, loss: Sekunden je Stopp.
function earliestLap({ laps, lapFrac = 0, timeRemaining, avg, after, full, reserve, loss = 0 }) {
  if (!(avg > 0) || !(timeRemaining > 0) || !(after > 0) || !(full > 0)) return null;
  const total = laps + Math.ceil((timeRemaining - after * loss) / avg + lapFrac - 0.02);
  return Math.max(1, total - (after * full - reserve));
}

module.exports = { PitMeter, fromEstimate, fromStops, reserveLaps, earliestLap, EST_EXTRA };
