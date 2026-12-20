// Toolbox im Overlay: Aufholen und Stopps offen für alle Autos der eigenen Klasse.
// Rechnet nur aus den LMU-Daten auf diesem PC; nichts davon geht nach Pitwall.
// Reine Logik ohne Electron, damit sie mit Testdaten geprüft werden kann.

const WINDOWS = [3, 5, 10];
const FCY_PHASE = 6;          // mGamePhase: Full Course Yellow / Safety Car
const MIN_CLEAN = 3;          // so viele saubere Laps braucht ein Ø
const MIN_USE = 3;            // so viele gemessene Laps braucht ein Verbrauch
const MAX_LAPS = 1000;

const mean = a => a.reduce((x, y) => x + y, 0) / a.length;
// LMU speichert den Tankstand jedes Autos als Byte (0–255 = 0–100 %).
const fuelOf = v => (typeof v.mFuelFraction === 'number' && v.mFuelFraction > 0 ? Math.min(1, v.mFuelFraction / 255) : null);

class Toolbox {
  constructor() { this.reset(); }

  reset() { this.cars = new Map(); this.session = null; this.lastET = null; this.fcy = false; this.info = null; this.restBySlot = new Map(); }

  // data: sharedmem.parse(); rest: rest.poll() (darf alt sein oder fehlen)
  update(data, rest) {
    if (!data || !data.vehicles.length) return;
    const info = data.info;
    // Neue Session (anderer Modus oder Uhr springt zurück): alles von vorn.
    if (this.session !== info.mSession || (this.lastET != null && info.mCurrentET + 5 < this.lastET)) { this.reset(); this.session = info.mSession; }
    this.lastET = info.mCurrentET;
    this.info = info;
    this.fcy = info.mGamePhase === FCY_PHASE;
    this.restBySlot = new Map(((rest && rest.standings) || []).map(s => [s.slotId, s]));
    for (const v of data.vehicles) this.updateCar(v);
  }

  updateCar(v) {
    let c = this.cars.get(v.mID);
    if (!c || v.mTotalLaps < c.total) {
      c = { total: v.mTotalLaps, laps: [], cur: { pit: !!v.mInPits, fcy: this.fcy } };
      this.cars.set(v.mID, c);
    }
    c.v = v;
    // Box: in der Boxengasse oder Ein-/Ausfahrt. Liegt die Box vor der Linie, trifft das Einfahrt und Ausfahrrunde.
    if (v.mInPits || v.mPitState >= 2) c.cur.pit = true;
    if (this.fcy) c.cur.fcy = true;
    if (v.mTotalLaps > c.total) {
      const st = this.restBySlot.get(v.mID);
      const ve = st && typeof st.veFraction === 'number' ? st.veFraction : null;
      const fuel = fuelOf(v);
      const n = v.mTotalLaps, t = v.mLastLapTime;
      // Laps mit Cut und unter Flaggen zählen mit (normale Laps). Raus: Ein- und Ausfahrrunde, erste Lap, ohne Zeit.
      const clean = !c.cur.pit && n > 1 && t > 0 && v.mTotalLaps === c.total + 1;
      c.laps.push({ n, t: t > 0 ? t : null, clean, pit: c.cur.pit, ve, fuel });
      if (c.laps.length > MAX_LAPS) c.laps.shift();
      c.total = v.mTotalLaps;
      c.cur = { pit: !!v.mInPits || v.mPitState >= 2, fcy: this.fcy };
    }
  }

  // Ø-Verbrauch pro Lap übers Rennen: Abfall zwischen zwei Lap-Enden ohne Box dazwischen.
  static use(laps, key) {
    const d = [];
    for (let i = 1; i < laps.length; i++) {
      const a = laps[i - 1], b = laps[i];
      if (b.pit || a[key] == null || b[key] == null || b.n !== a.n + 1) continue;
      const x = a[key] - b[key];
      if (x > 0.001 && x < 0.25) d.push(x);
    }
    return d.length >= MIN_USE ? mean(d) : null;
  }

  // Wie viele Laps noch zu fahren sind (inkl. Rest der laufenden Lap), aus Restzeit und Ø-Lap.
  lapsToGo(c, avg) {
    const left = this.info.mEndET - this.info.mCurrentET;
    if (!(this.info.mEndET > 0) || !(left >= 0) || !avg) return null;
    const into = Math.max(0, Math.min(avg, c.v.mTimeIntoLap || 0));
    const crossings = Math.max(1, Math.ceil((left + into) / avg - 0.02));
    return Math.max(0, crossings - into / avg);
  }

  // Nötige Stopps bis zum Ziel: mit der Energie jetzt so weit wie möglich, danach volle Ladungen.
  static stopsFor(togo, e, per) {
    if (togo == null || e == null || !per) return null;
    const reach = e / per;
    return { reach, stops: Math.max(0, Math.ceil((togo - reach) / (1 / per) - 0.02)) };
  }

  carView(slot) {
    const c = this.cars.get(slot);
    const v = c.v, st = this.restBySlot.get(slot) || {};
    const clean = c.laps.filter(l => l.clean);
    const avg = clean.length >= MIN_CLEAN ? mean(clean.map(l => l.t)) : null;
    const togo = this.lapsToGo(c, avg);
    const veNow = typeof st.veFraction === 'number' ? st.veFraction : null;
    const fuelNow = fuelOf(v);
    const kinds = [['ve', veNow, Toolbox.use(c.laps, 've')], ['fuel', fuelNow, Toolbox.use(c.laps, 'fuel')]]
      .map(([k, e, per]) => ({ k, e, per, r: Toolbox.stopsFor(togo, e, per) })).filter(x => x.r);
    // Was zuerst leer ist, bestimmt den nächsten Stopp; was öfter nachgeladen werden muss, die Stopps.
    const first = kinds.length ? kinds.reduce((a, b) => (b.r.reach < a.r.reach ? b : a)) : null;
    const stops = kinds.length ? Math.max(...kinds.map(x => x.r.stops)) : null;
    const shown = kinds.find(x => x.k === 've') || first;
    // Saubere Laps im laufenden Stint (seit dem letzten Box-Lap).
    let lastPit = -1;
    c.laps.forEach((l, i) => { if (l.pit) lastPit = i; });
    const stintClean = c.laps.slice(lastPit + 1).filter(l => l.clean);
    return {
      slot, carNumber: st.carNumber || '', name: st.teamName || st.driverName || v.mDriverName || '', carClass: v.mVehicleClass,
      place: v.mPlace, laps: v.mTotalLaps, stopsDone: v.mNumPitstops, inPits: !!v.mInPits,
      gapLeader: typeof st.timeBehindClassLeader === 'number' ? st.timeBehindClassLeader : null,
      lapsLeader: typeof st.lapsBehindClassLeader === 'number' ? st.lapsBehindClassLeader : null,
      avg, cleanCount: clean.length, clean: clean.slice(-40).map(l => ({ n: l.n, t: l.t })), stintCount: stintClean.length,
      energy: shown ? { kind: shown.k, pct: shown.e * 100, per: shown.per * 100 } : null,
      reach: first ? first.r.reach : null, stops, togo,
    };
  }

  // Ansicht fürs Overlay: alle Autos der Klasse des Teamautos, nach Platz in der Klasse.
  view(ourSlot) {
    if (!this.info || ourSlot == null || !this.cars.has(ourSlot)) return null;
    const our = this.cars.get(ourSlot).v;
    const list = [...this.cars.values()].filter(c => c.v && c.v.mVehicleClass === our.mVehicleClass && c.v.mPlace > 0)
      .sort((a, b) => a.v.mPlace - b.v.mPlace).map(c => this.carView(c.v.mID));
    list.forEach((c, i) => { c.classPos = i + 1; c.us = c.slot === ourSlot; });
    const us = list.find(c => c.us);
    // Aufholen: Ø der letzten N sauberen Laps beider Autos; Stint = so viele, wie wir im Stint sauber gefahren sind.
    const wins = [...WINDOWS.map(n => ({ key: String(n), n })), { key: 'stint', n: us.stintCount }];
    const pace = {};
    for (const w of wins) {
      const ours = us.clean.slice(-w.n);
      const ok = w.n >= (w.key === 'stint' ? 2 : w.n) && ours.length >= w.n;
      pace[w.key] = {
        n: w.n, from: ok ? ours[0].n : null, to: ok ? ours[ours.length - 1].n : null, ourAvg: ok ? mean(ours.map(l => l.t)) : null,
        cars: list.map(c => {
          const theirs = c.clean.slice(-w.n);
          if (!ok || c.us || theirs.length < w.n) return { slot: c.slot, delta: null };
          const delta = mean(ours.map(l => l.t)) - mean(theirs.map(l => l.t));
          const gap = c.gapLeader != null && us.gapLeader != null ? c.gapLeader - us.gapLeader : null;
          const sameLap = c.lapsLeader != null && us.lapsLeader != null && c.lapsLeader === us.lapsLeader;
          // Einholen nur für Autos vor uns, wenn wir schneller sind und es vor dem Ziel reicht.
          const eta = sameLap && gap != null && gap < 0 && delta < -0.01 ? -gap / -delta : null;
          return { slot: c.slot, delta, eta: eta != null && (us.togo == null || eta <= us.togo) ? eta : null };
        }),
      };
    }
    const out = list.map(c => ({ ...c, clean: undefined, gap: c.gapLeader != null && us.gapLeader != null ? c.gapLeader - us.gapLeader : null, lapsDiff: c.lapsLeader != null && us.lapsLeader != null ? c.lapsLeader - us.lapsLeader : null }));
    return { carClass: our.mVehicleClass, timeLeft: this.info.mEndET > 0 ? Math.max(0, this.info.mEndET - this.info.mCurrentET) : null, fcy: this.fcy, cars: out, pace };
  }
}

module.exports = { Toolbox, WINDOWS };
