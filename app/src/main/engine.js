// Verbindet LMU-Daten, Erkennung und Pitwall: liest ~5x/s, fragt die lokale
// LMU-Seite alle 5 s, schreibt Ereignisse nach Pitwall und baut den Zustand
// fürs Overlay. Ohne Electron, damit es mit Testdaten laufen kann.
const { SharedMemory, parse, readPlayer, fineTimer } = require('./lmu/sharedmem');
const { Training, sessionKind } = require('./training');
const rest = require('./lmu/rest');
const { Tracker } = require('./detect');
const { Toolbox } = require('./toolbox');
const P = require('./plan');

const READ_MS = 200, REST_MS = 5000, DRIVER_SEND_MS = 5000, FAST_MS = 4;

class Engine {
  constructor({ sync, settings, memName = 'LMU_Data', trainingDir = null, onState = () => {}, log = () => {} }) {
    this.sync = sync; this.settings = settings; this.onState = onState; this.log = log;
    this.sm = new SharedMemory(memName);
    this.tracker = new Tracker({ cleanLaps: settings.get('replanCleanLaps') });
    this.rest = null; this.restAt = 0; this.restOk = false;
    this.result = { status: 'no_lmu', events: [] };
    this.feed = [];            // „Erkannt“-Liste fürs Overlay
    this.finish = null;        // Zusammenfassung nach dem Zieleinlauf
    this.toolbox = new Toolbox(); // Aufholen / Stopps offen, nur lokal
    this.lapsAtStintStart = null; this.stintIdx = null;
    this.hint = null; this.ignoredAt = null; this.lastDriverSend = 0; this.lastSent = {};
    this.windowed = null; this.timer = null; this.fast = null;
    this.lmuExclusive = null;  // LMU im exklusiven Vollbild (true/false), null = noch nicht gesehen
    this.sessionKind = null; this.scoringIdx = null;
    this.pendingEvents = []; this.pendingLive = null; this.handling = false;
    this.training = new Training({ dir: trainingDir || require('os').tmpdir() + '/pitwall-training', log });
  }

  start() {
    if (this.timer) return;
    this.timer = setInterval(() => this.tick().catch(e => this.log('tick', e.message)), READ_MS);
    this.fast = setInterval(() => { try { this.fastTick(); } catch (e) { this.log('fast', e.message); } }, FAST_MS);
  }
  stop() { clearInterval(this.timer); clearInterval(this.fast); this.timer = this.fast = null; fineTimer(false); this.sm.close(); }

  // Training: eigenes Auto so oft wie möglich lesen und aufzeichnen.
  fastTick() {
    if (this.sessionKind !== 'training' || this.settings.get('trainingRecord') === false || this.scoringIdx == null) {
      if (this.training.status) this.training.update(null);
      fineTimer(false);
      return;
    }
    fineTimer(true);
    const prev = this.training.status;
    this.training.update(readPlayer(this.sm, this.scoringIdx));
    if (this.training.status !== prev) this.onState(this.state());
  }

  cfg() {
    const team = this.sync.team;
    const names = this.sync.members.map(m => m.name).concat(this.sync.stints.map(s => s.driver_name)).filter(Boolean);
    const d = this.sync.state().driverData;
    return {
      carNumber: this.settings.get('carNumber') || team?.car_number || '',
      driverNames: [...new Set(names)],
      confirmedSlot: (() => { const c = this.settings.get('confirmedSlot'); return c && team && c.teamId === team.id ? c.slot : null; })(),
      driverSlot: d ? d.slot : null,
    };
  }

  async tick() {
    const now = Date.now();
    if (now - this.restAt > REST_MS && this.settings.get('useRest') !== false) {
      this.restAt = now;
      rest.poll().then(r => { this.rest = r; this.restOk = r.ok; }).catch(() => { this.restOk = false; });
    }
    const buf = this.sm.snapshot();
    const data = buf ? parse(buf) : null;
    if (data) this.windowed = data.windowed;
    this.sessionKind = data && data.vehicles.length ? sessionKind(data.info.mSession) : null;
    const pi = data ? data.vehicles.findIndex(v => v.mIsPlayer) : -1;
    this.scoringIdx = pi >= 0 ? pi : null;
    this.result = this.tracker.update(data, this.rest, this.cfg(), now);
    if (data) this.toolbox.update(data, this.rest);
    if (this.result.status !== this.lastStatus) { this.lastStatus = this.result.status; this.log('status', this.result.status, data ? data.info.mTrackName + ' · ' + data.vehicles.length + ' Autos' : 'kein LMU'); }
    // Nach Pitwall geschrieben wird nur im Rennen – Training und Quali ändern den Stintplan nicht.
    if (this.result.status === 'ok' && this.sessionKind === 'quali') this.checkQualiEnd(data, now);
    if (this.result.status === 'ok' && this.sessionKind === 'race') {
      this.checkRaceStart(data, now);
      // Lesen läuft weiter alle 200 ms, Schreiben nach Pitwall strikt nacheinander:
      // Sonst überholen sich die Durchläufe, solange ein Schreiben wartet, und dasselbe Ereignis landet mehrfach in Pitwall.
      this.pendingEvents.push(...this.result.events);
      this.pendingLive = this.result.live;
      if (!this.handling) this.drain().catch(e => this.log('handle', e.message));
      this.checkFinish(this.result.live, now);
    }
    this.onState(this.state());
  }

  async drain() {
    this.handling = true;
    try {
      while (this.pendingLive) {
        const live = this.pendingLive, events = this.pendingEvents;
        this.pendingLive = null; this.pendingEvents = [];
        await this.handle({ live, events });
      }
    } finally { this.handling = false; }
  }

  // Rennen läuft wirklich (grüne Flagge, Gelbphase, rote Flagge, Pause oder vorbei).
  // Start = jetzt minus gefahrene Zeit; die gefahrene Zeit aus Renndauer und LMU-Restzeit.
  checkRaceStart(data, now) {
    const phase = data.info.mGamePhase;
    if (![5, 6, 7, 8, 9].includes(phase)) { this.greenAt = null; return; }
    if (this.greenAt == null) this.greenAt = now;
    const dur = Number(this.sync.event?.duration_minutes) * 60;
    const left = data.info.mEndET - data.info.mCurrentET;
    let start = this.greenAt;
    if (dur > 0 && data.info.mEndET > 0 && left >= 0 && left <= dur + 60) start = now - (dur - left) * 1000;
    if (now - (this.raceStartSent || 0) > 30000) { this.raceStartSent = now; this.sync.reportRaceStart(Math.round(start / 1000) * 1000); }
  }

  // Noch Quali auf dem Rennserver: Das Rennen beginnt frühestens nach ihrem Ende.
  // Nur nahe am geplanten Start (±3 h), damit ein privates Training nichts verschiebt.
  checkQualiEnd(data, now) {
    const planned = this.sync.team ? new Date(this.sync.team.slot_time).getTime() + ((Number(this.sync.event?.practice_minutes) || 0) + (Number(this.sync.event?.qualifying_minutes) || 0)) * 60000 : NaN;
    const left = data.info.mEndET - data.info.mCurrentET;
    if (!Number.isFinite(planned) || Math.abs(now - planned) > 3 * 3600e3 || !(data.info.mEndET > 0) || !(left > 0) || left > 3 * 3600) return;
    const est = now + left * 1000;
    if (est > planned + 60000 && now - (this.raceStartSent || 0) > 60000) { this.raceStartSent = now; this.sync.reportRaceStart(Math.round(est / 60000) * 60000); }
  }

  // Zieleinlauf: Sobald LMU das Teamauto im Ziel (oder DNF/DQ) meldet, Zusammenfassung bauen.
  // Sie bleibt stehen, auch wenn LMU danach zu ist; ein neues Rennen oder ein anderes Team löscht sie.
  checkFinish(live, now) {
    const teamId = this.sync.team?.id || null;
    if (this.finish && (this.finish.teamId !== teamId || (!live.finish && live.laps < this.finish.laps))) this.finish = null;
    if (!live.finish) return;
    // Ein paar Sekunden nachrechnen, damit die letzte Lap und der Platz sicher drin sind; dann fest.
    if (this.finish && (now - this.finish.at > 120000 || now - (this.finish.builtAt || 0) < 2000)) return;
    const prev = this.finish;
    this.finish = { ...this.buildFinish(live), teamId, at: prev ? prev.at : now, builtAt: now };
    if (!prev) this.log('finish', live.finish, 'P' + live.classPosition, live.laps + ' L');
  }

  buildFinish(live) {
    const all = (this.sync.laps || []).filter(l => l.lap <= live.laps && Number(l.lap_time) > 0);
    // Konstanz: saubere Laps (ohne Box, Gelb, Vorfall, langsame Lap) ohne die Startrunde.
    const clean = all.filter(l => l.clean && !l.pit && l.valid !== false && l.lap > 1).map(l => Number(l.lap_time));
    const mean = a => a.reduce((x, y) => x + y, 0) / a.length;
    const avg = clean.length ? mean(clean) : null;
    const sd = clean.length >= 2 ? Math.sqrt(clean.reduce((x, t) => x + (t - avg) ** 2, 0) / (clean.length - 1)) : null;
    const valid = all.filter(l => l.valid !== false && !l.pit).map(l => Number(l.lap_time));
    const best = valid.length ? Math.min(...valid) : (live.bestLap || null);
    // Fahrer: Laps und Ø ihrer sauberen Laps.
    const by = {};
    for (const l of all) {
      const k = l.driver_name || '–';
      const d = by[k] || (by[k] = { name: k, laps: 0, clean: [] });
      d.laps += 1;
      if (l.clean && !l.pit && l.valid !== false && l.lap > 1) d.clean.push(Number(l.lap_time));
    }
    const drivers = Object.values(by).sort((a, b) => b.laps - a.laps).map(d => ({ name: d.name, laps: d.laps, avg: d.clean.length ? mean(d.clean) : null }));
    const list = this.stintsPlayable();
    const pits = list.map(s => s.pit_seconds).filter(x => x != null).map(Number);
    return {
      status: live.finish, classPosition: live.classPosition ?? null, startClassPosition: live.startClassPosition ?? null,
      place: live.place, carClass: live.carClass || null, laps: live.laps, recordedLaps: all.length,
      cleanLaps: clean.length, avg, sd, best, stops: Math.max(live.stops || 0, this.stintIdx || 0),
      pitTotal: pits.length ? pits.reduce((x, y) => x + y, 0) : null, incidents: (this.sync.incidents || []).length, drivers,
    };
  }

  stintsPlayable() { return this.sync.stints.filter(s => (s.laps ?? 1) !== 0 || (s.duration_minutes ?? 1) !== 0); }

  // Laufender Stint: Zahl der Stopps im Rennen (jeder Stopp beendet einen Stint).
  // Laps beim Start des laufenden Stints, wenn die App mitten im Rennen startet:
  // Stint 1 beginnt bei 0; sonst Summe der von der App erfassten Laps davor, sonst aus der Zeit geschätzt.
  resumeLapsAtStart(live, idx, list) {
    if (idx == null || !live.laps) return live.laps || 0;
    if (idx === 0) return 0;
    // Am genauesten: die erfassten Laps aller Stints davor.
    const before = list.slice(0, idx);
    if (before.every(s => s.laps_by_app && s.laps > 0)) {
      const sum = before.reduce((a, s) => a + s.laps, 0);
      if (sum <= live.laps) return sum;
    }
    // Sonst die aufgezeichneten Laps – aber nur, wenn die Aufzeichnung den Stintbeginn enthält
    // (die Lap davor gehört zum vorigen Stint). Startete die Aufzeichnung mitten im Stint, wäre das falsch.
    const rec = this.sync.laps || [];
    const mine = rec.filter(l => l.stint_position === idx + 1).map(l => l.lap);
    if (mine.length) {
      const first = Math.min(...mine);
      if (rec.some(l => l.lap === first - 1 && l.stint_position === idx)) return first - 1;
    }
    const team = this.sync.team, lap = live.avgLap || live.lastLap || team?.est_lap_time_seconds;
    const start = team?.raceStart ? P.stintStarts(team.raceStart, list)[idx] : null;
    if (start != null && lap > 0) return Math.max(0, live.laps - Math.max(0, Math.floor((Date.now() - start) / 1000 / lap)));
    return live.laps;
  }

  // Die Stoppzahl allein reicht nicht: Wechselt dieser PC vom Fahrer zum Spotter (oder findet das Auto neu),
  // fängt der Zähler der App bei 0 an, und LMU meldet dann teils auch 0 Stopps. Deshalb springt der Stint
  // im selben Rennen nie zurück, und die aufgezeichneten Laps (auch von anderen Apps im Team) zählen mit.
  currentStintIdx(live) {
    const list = this.stintsPlayable();
    if (!list.length) return null;
    let idx = live.stops || 0;
    const rec = (this.sync.laps || []).filter(l => l.lap <= live.laps && l.stint_position > 0);
    if (rec.length) idx = Math.max(idx, rec.reduce((a, l) => (l.lap > a.lap ? l : a)).stint_position - 1);
    const sameRace = this.stintIdx != null && live.laps + 1 >= (this.lapsAtStintStart ?? 0);
    if (this.stintIdx != null && !sameRace) this.minIdx = 0;
    if (sameRace) idx = Math.max(idx, this.stintIdx, this.minIdx || 0);
    return Math.min(idx, list.length - 1);
  }

  async handle({ live, events }) {
    const list = this.stintsPlayable();
    // Stint beim Reinfahren merken: LMU zählt die Stopps schon während des Stopps hoch.
    // Die Einfahrrunde (die Runde, in der das Auto in die Boxengasse fährt) gehört noch zum alten Stint –
    // egal ob die Ziellinie vor oder hinter der Box liegt. Die Box-Anfrage zählt nicht: Sie kommt oft Runden vorher.
    if (events.some(e => e.type === 'pit_in') && !this.pitFrom && this.stintIdx != null) {
      const endLap = live.laps + 1;
      this.pitFrom = { idx: this.stintIdx, endLap, laps: Math.max(0, endLap - (this.lapsAtStintStart ?? live.laps)), used: this.resourceUsed(live), resLaps: live.laps - (this.resLapStart ?? live.laps), stopped: false };
      this.stintEnd = { idx: this.stintIdx, endLap };
    }
    // Ein erkannter Stopp schaltet weiter, auch wenn die Stoppzahl gerade nicht stimmt.
    if (this.pitFrom && events.some(e => e.type === 'pit_stop')) { this.pitFrom.stopped = true; this.minIdx = Math.max(this.minIdx || 0, this.pitFrom.idx + 1); }
    const idx = this.currentStintIdx(live);
    if (idx !== this.stintIdx) {
      // Beim ersten Blick (App neu gestartet, z. B. nach einem Update) nicht bei 0 anfangen, sondern den laufenden Stint wiederfinden.
      const first = this.stintIdx == null;
      if (first && live.inPits && idx > 0) {
        // App startet mitten im Stopp (z. B. Update): der Stint davor endet jetzt, beim Rausfahren wird er nachgetragen.
        this.lapsAtStintStart = live.laps;
        this.pitFrom = { idx: idx - 1, laps: Math.max(0, live.laps - this.resumeLapsAtStart(live, idx - 1, list)), used: null, resLaps: 0 };
      } else if (first || live.laps + 1 < (this.lapsAtStintStart ?? 0)) {
        this.lapsAtStintStart = this.resumeLapsAtStart(live, idx, list);
      } else {
        // Neuer Stint beginnt nach der Einfahrrunde des alten.
        this.lapsAtStintStart = this.stintEnd && this.stintEnd.idx === idx - 1 ? this.stintEnd.endLap : live.laps;
      }
      this.stintIdx = idx; this.resStart = null;
    } else if (live.laps + 1 < (this.lapsAtStintStart ?? 0)) this.lapsAtStintStart = this.resumeLapsAtStart(live, idx, list);
    if (this.resStart == null && !live.inPits) { this.resStart = this.resource(live); this.resLapStart = live.laps; }
    const cur = idx != null ? list[idx] : null;
    const writer = this.sync.isWriter(cur);
    if (!this.seeded && idx != null && this.sync.laps) {
      this.seeded = true;
      this.tracker.seedLaps(this.sync.laps.filter(l => l.lap > (this.lapsAtStintStart ?? 0)));
      if (writer) await this.backfill(list, idx).catch(e => this.log('backfill', e.message));
    }
    this.forced = this.boxForced(live);
    Object.assign(live, this.forced);

    await this.sync.setRole(live.driving ? 'driver' : 'spotter');

    for (const ev of events) {
      this.push(ev, live);
      // Stopp ohne erkannte Standzeit (App lief erst ab Mitte des Stopps): beim Rausfahren trotzdem eintragen.
      const missed = ev.type === 'pit_out' && this.pitFrom && idx > this.pitFrom.idx;
      // Durchfahrt (Strafe) ohne Stopp: kein Stintende.
      if (ev.type === 'pit_out' && this.pitFrom && idx === this.pitFrom.idx && !this.pitFrom.stopped) { this.pitFrom = null; this.stintEnd = null; }
      if (ev.type === 'pit_stop' || missed) {
        const from = this.pitFrom || { idx: Math.max(0, (idx ?? 1) - 1), laps: 0 };
        this.pitFrom = null;
        if (!writer) continue;
        const done = list[from.idx], next = list[from.idx + 1];
        if (done && from.laps > 0) {
          // Gemessener Verbrauch pro Lap (VE in %, bei Sprit-Teams Liter) für Pitwall „Gemessen übernehmen“.
          const cons = from.used != null && from.used > 0 && from.resLaps > 0 ? Math.round(from.used / from.resLaps * 100) / 100 : null;
          // Echte Dauer des Stints (Start bis Ende des Stopps), damit sich die Uhrzeiten der folgenden Stints sofort verschieben.
          const team = this.sync.team;
          const start = team?.raceStart ? P.stintStarts(team.raceStart, list)[from.idx] : null;
          const mins = start != null ? Math.round((Date.now() - start) / 60000) : null;
          const dur = mins != null && mins >= 1 && mins <= 24 * 60 && mins !== done.duration_minutes ? { duration_minutes: mins } : {};
          await this.sync.updateStint(done.id, { laps: from.laps, laps_by_app: true, ...dur, ...(cons != null ? { consumption_per_lap: cons } : {}) }, 'Laps');
        }
        if (next && ev.type === 'pit_stop') await this.sync.updateStint(next.id, { pit_seconds: ev.seconds, ...(ev.tires ? { tires_actual: ev.tires } : {}) }, 'Box');
        if (ev.type === 'pit_stop') continue;
      }
      if (!writer) continue;
      if (ev.type === 'lap') {
        const d = this.sync.state().driverData || {};
        await this.sync.addLap({
          lap: ev.lap, lap_time: ev.time, valid: ev.valid, clean: ev.clean, pit: !!ev.pit, yellow: !!ev.yellow,
          // Einfahrrunde, die erst nach dem Stopp über die Linie geht, gehört noch zum alten Stint.
          stint_position: idx != null ? (idx > 0 && ev.lap <= (this.lapsAtStintStart ?? 0) ? idx : idx + 1) : null, driver_name: live.driver || null,
          ve: live.ve ?? d.ve ?? null, fuel: (live.driving ? live.fuel : d.fuel ?? live.fuel) ?? null,
          class_position: live.classPosition ?? null, damage_pct: (live.driving ? live.damagePct : d.damagePct ?? live.damagePct) ?? null,
        });
      }
      if (ev.type === 'slow_lap' || ev.type === 'impact') {
        const body = ev.type === 'slow_lap' ? `Lap ${ev.lap}: ${fmtLap(ev.time)} (+${ev.lost.toFixed(1)} s)` : null;
        const recent = this.sync.findAppIncident(ev.lap);
        if (!recent) {
          this.sync.addIncident({
            stint_id: cur?.id || null, lap: ev.lap, driver_name: live.driver, source: 'app', occurred_at: new Date().toISOString(),
            kind: ev.type === 'impact' ? 'Kontakt' : 'Langsame Lap', body, damage: ev.damage || null,
          });
        } else if (body && !(recent.body || '').includes(body)) {
          // Kontakt und danach langsame Lap = ein Vorfall.
          this.sync.updateIncident(recent.id, { body: recent.body ? recent.body + ' · ' + body : body });
        }
      }
      if (ev.type === 'lap' || ev.type === 'pit_stop' || ev.type === 'pit_out' || ev.type === 'driver_change') {
        await this.sync.upsertLive(this.liveRow(live));
      }
    }

    // Neue Schäden und Strafen als Vorfall festhalten (einmal pro Änderung).
    if (writer && idx != null) await this.checkDamageAndPenalties(live, cur);

    // Fahrer-PC: alle 5 s Sprit, VE, Reifen, Schaden an die Spotter.
    if (live.driving && Date.now() - this.lastDriverSend > DRIVER_SEND_MS) {
      this.lastDriverSend = Date.now();
      const payload = { slot: live.slot, fuel: live.fuel, fuelLiters: live.fuelLiters, ve: live.ve, tyres: live.tyres, damage: live.damage, damagePct: live.damagePct };
      const changed = Object.fromEntries(Object.entries(payload).filter(([k, v]) => JSON.stringify(v) !== JSON.stringify(this.lastSent[k])));
      this.lastSent = payload;
      this.sync.sendDriver({ ...changed, slot: live.slot });
    }

    this.updateHint(live, cur, idx);
  }

  // Verbrauchte Menge seit Stintbeginn: VE in %, bei Sprit-Teams Liter (nur vom Fahrer-PC bekannt).
  resource(live) {
    const fuelTeam = this.sync.team?.resource_type === 'Fuel';
    if (fuelTeam) return live.fuelLiters ?? this.sync.state().driverData?.fuelLiters ?? null;
    return live.ve ?? null;
  }
  resourceUsed(live) { const now = this.resource(live); return this.resStart != null && now != null ? this.resStart - now : null; }

  // Verbrauch pro Lap aus den aufgezeichneten Laps des laufenden Stints (letzte 5, ohne Box-Laps und Nachtanken).
  perLap(key, min = 1) {
    const rows = (this.sync.laps || []).filter(l => l.lap > (this.lapsAtStintStart ?? 0) && l[key] != null).sort((a, b) => a.lap - b.lap);
    const d = [];
    for (let i = 1; i < rows.length; i++) {
      const a = rows[i - 1], b = rows[i];
      if (b.lap !== a.lap + 1 || a.pit || b.pit) continue;
      const used = Number(a[key]) - Number(b[key]);
      if (used > 0 && used < 25) d.push(used);
    }
    const last = d.slice(-5);
    return last.length >= min ? last.reduce((x, y) => x + y, 0) / last.length : null;
  }

  // Beim Start nachtragen, was aus den aufgezeichneten Laps (von irgendeiner App im Team) hervorgeht,
  // aber noch fehlt: Laps/Dauer abgeschlossener Stints und Schadensprünge als Vorfall.
  async backfill(list, idx) {
    const laps = (this.sync.laps || []).slice().sort((a, b) => a.lap - b.lap);
    if (!laps.length) return;
    const team = this.sync.team;
    const starts = team?.raceStart ? P.stintStarts(team.raceStart, list) : null;
    // Abgeschlossene Stints: alle Laps lückenlos aufgezeichnet (erste Lap direkt nach dem Stint davor).
    let prevEnd = 0, prevEndAt = team?.raceStart || null;
    for (let k = 0; k < idx; k++) {
      const s = list[k];
      const own = laps.filter(l => l.stint_position === k + 1);
      const last = own[own.length - 1];
      const complete = own.length && own[0].lap === prevEnd + 1 && own.every((l, i) => l.lap === own[0].lap + i);
      if (complete && !s.laps_by_app) {
        const patch = { laps: own.length, laps_by_app: true };
        const endAt = new Date(last.recorded_at).getTime();
        const begin = k === 0 ? starts?.[0] : prevEndAt;
        const min = begin ? Math.round((endAt - begin) / 60000) : null;
        if (min > 0 && min <= 1440) patch.duration_minutes = min;
        await this.sync.updateStint(s.id, patch, 'Nachgetragen');
        Object.assign(s, patch);
      }
      prevEnd = last ? last.lap : (s.laps_by_app ? prevEnd + (s.laps || 0) : prevEnd);
      prevEndAt = last ? new Date(last.recorded_at).getTime() : null;
    }
    // Schadensprünge zwischen zwei aufgezeichneten Laps, zu denen es noch keinen Vorfall gibt.
    const incs = this.sync.incidents || [];
    for (let i = 1; i < laps.length; i++) {
      const a = laps[i - 1], b = laps[i];
      if (b.lap !== a.lap + 1 || a.damage_pct == null || b.damage_pct == null || Number(b.damage_pct) <= Number(a.damage_pct)) continue;
      if (incs.some(x => x.lap != null && Math.abs(x.lap - b.lap) <= 1)) continue;
      const row = { stint_id: list[(b.stint_position || 1) - 1]?.id || null, lap: b.lap, driver_name: b.driver_name || null, source: 'app',
        occurred_at: b.recorded_at, kind: 'Schaden', body: `Schaden ${Math.round(a.damage_pct)} % → ${Math.round(b.damage_pct)} % (nachgetragen)`, damage: null };
      this.sync.addIncident(row);
    }
  }

  // Box zwingend: wie viele Laps reichen VE und Sprit noch, und in welcher Lap muss das Auto spätestens rein.
  boxForced(live) {
    const team = this.sync.team || {};
    const d = this.sync.state().driverData || {};
    const ve = live.ve ?? d.ve, fuel = live.driving ? live.fuel : d.fuel ?? live.fuel;
    // Ersatz aus Pitwall (resource_type 'VE' oder 'Fuel'): VE in % pro Lap, Sprit in Litern pro Lap → % vom Tank.
    const cons = Number(team.consumption_per_lap) > 0 ? Number(team.consumption_per_lap) : null;
    const isFuel = team.resource_type === 'Fuel';
    const vePer = this.perLap('ve') ?? (!isFuel ? cons : null);
    const fuelPer = this.perLap('fuel') ?? (isFuel && cons && Number(team.tank_liters) > 0 ? cons / Number(team.tank_liters) * 100 : null);
    const left = [];
    if (ve != null && vePer) left.push(Math.floor(ve / vePer * 10) / 10);
    if (fuel != null && fuelPer) left.push(Math.floor(fuel / fuelPer * 10) / 10);
    // Anzeige „reicht ~N L“ nur aus mindestens 2 gemessenen Verbräuchen dieses Stints.
    const veSure = this.perLap('ve', 2), fuelSure = this.perLap('fuel', 2);
    const sure = { veLapsLeft: ve != null && veSure ? Math.floor(ve / veSure * 10) / 10 : null, fuelLapsLeft: fuel != null && fuelSure ? Math.floor(fuel / fuelSure * 10) / 10 : null };
    if (!left.length || live.inPits) return { forcedLeft: null, boxByLap: null, vePerLap: vePer, fuelPerLap: fuelPer, ...sure };
    const n = Math.max(0, Math.min(...left));
    return { forcedLeft: n, boxByLap: live.laps + Math.floor(n + (live.lapFrac || 0)), vePerLap: vePer, fuelPerLap: fuelPer, ...sure };
  }

  async checkDamageAndPenalties(live, cur) {
    const d = this.sync.state().driverData || {};
    const pct = live.driving ? live.damagePct : d.damagePct ?? live.damagePct;
    if (pct != null) {
      // Ausgangswert nach Start/Update: Schaden der zuletzt aufgezeichneten Lap, damit nichts durchrutscht.
      if (this.lastDamagePct == null) {
        const prev = (this.sync.laps || []).filter(l => l.damage_pct != null).sort((x, y) => y.lap - x.lap)[0];
        this.lastDamagePct = prev ? Number(prev.damage_pct) : pct;
      }
      if (pct > this.lastDamagePct) {
        const from = this.lastDamagePct;
        // Gleich merken, bevor geschrieben wird – sonst meldet der nächste Durchlauf denselben Sprung noch einmal.
        this.lastDamagePct = pct;
        const damage = (live.driving ? live.damage : d.damage || live.damage) || null;
        const text = `Schaden ${from} % → ${pct} %`;
        // Gibt es schon einen Vorfall dazu (Kontakt, langsame Lap, von Hand oder von einer anderen App)? Dann dort ergänzen.
        const recent = this.sync.findAppIncident(live.laps + 1) || (this.sync.incidents || []).filter(i => i.source !== 'app' && Date.now() - new Date(i.occurred_at).getTime() < 120000)
          .sort((x, y) => new Date(y.occurred_at) - new Date(x.occurred_at))[0];
        if (recent) {
          const patch = { damage };
          const b = recent.body || '';
          if (/Schaden \d+ % → \d+ %/.test(b)) patch.body = b.replace(/→ \d+ %/, `→ ${pct} %`);
          else if (recent.source === 'app') patch.body = b ? b + ' · ' + text : text;
          if (recent.id) this.sync.updateIncident(recent.id, patch);
          else Object.assign(recent, patch);
        } else {
          this.sync.addIncident({ stint_id: cur?.id || null, lap: live.laps + 1, driver_name: live.driver, source: 'app', occurred_at: new Date().toISOString(),
            kind: 'Schaden', body: text, damage });
          this.push({ type: 'impact', lap: live.laps + 1 }, live);
        }
      }
      this.lastDamagePct = pct;
    }
    if (live.penalties != null) {
      if (this.lastPenalties != null && live.penalties > this.lastPenalties) {
        this.sync.addIncident({ stint_id: cur?.id || null, lap: live.laps + 1, driver_name: live.driver, source: 'app', occurred_at: new Date().toISOString(),
          kind: 'Strafe', body: `Offene Strafen: ${live.penalties}`, damage: null });
      }
      this.lastPenalties = live.penalties;
    }
  }

  liveRow(live) {
    const d = this.sync.state().driverData || {};
    return {
      slot_id: live.slot, car_number: live.carNumber || null, driver_name: live.driver, pit_state: live.pitState, laps: live.laps,
      last_lap_seconds: live.lastLap, avg_lap_seconds: live.avgLap, best_lap_seconds: live.bestLap, class_position: live.classPosition,
      ve_percent: live.ve ?? d.ve ?? null, fuel_percent: (live.driving ? live.fuel : d.fuel ?? live.fuel) ?? null, tyres: live.tyres || d.tyres || null,
      damage: (live.driving ? live.damage : d.damage || live.damage) || null, pit_seconds_total: live.pitTotal, stops: live.stops,
      box_by_lap: live.boxByLap ?? null, ve_per_lap: live.vePerLap != null ? Math.round(live.vePerLap * 100) / 100 : null,
      fuel_per_lap: live.fuelPerLap != null ? Math.round(live.fuelPerLap * 100) / 100 : null, penalties: live.penalties ?? null,
    };
  }

  push(ev, live) {
    const text = {
      pit_request: 'Box angefragt', pit_in: 'Box rein', pit_out: 'Box raus',
      pit_stop: `Stopp ${ev.stop} · ${ev.seconds?.toFixed(1).replace('.', ',')} s`, driver_change: `Fahrerwechsel ${ev.from} → ${ev.to}`,
      slow_lap: `L ${ev.lap} · +${ev.lost?.toFixed(1).replace('.', ',')} s`, impact: `Kontakt · L ${ev.lap}`,
    }[ev.type];
    if (!text) return;
    this.feed.unshift({ at: Date.now(), type: ev.type, text, lap: ev.lap ?? live.laps });
    this.feed = this.feed.slice(0, 12);
  }

  // „Plan anpassen?“: Ø der letzten sauberen Laps gegen die geplante Lapzeit.
  updateHint(live, cur, idx) {
    // Vorrang: VE oder Sprit reichen nur noch höchstens 2 Laps.
    if (live.forcedLeft != null && live.forcedLeft <= 2 && this.dismissedBoxLap !== live.boxByLap) {
      this.hint = { kind: 'box', left: live.forcedLeft, lap: live.boxByLap };
      return;
    }
    if (this.hint?.kind === 'box') this.hint = null;
    const team = this.sync.team;
    const planned = this.plannedLap();
    const threshold = this.settings.get('replanThreshold') ?? 1.0;
    const again = this.settings.get('replanAgain') ?? 1.0;
    const lastIncident = this.feed.find(f => (f.type === 'slow_lap' || f.type === 'impact') && Date.now() - f.at < 5 * 60000);
    if (lastIncident && !this.hint?.dismissedIncident) {
      this.hint = { kind: 'incident', text: lastIncident.text, lap: lastIncident.lap };
      return;
    }
    const avg = this.stintAvg(live);
    if (!planned || !avg || idx == null) { if (this.hint?.kind === 'pace') this.hint = null; return; }
    const delta = avg - planned;
    // Langsamer oder schneller als geplant – beides ändert, wie viele Laps in die restliche Zeit passen.
    const limit = this.ignoredAt != null ? Math.abs(this.ignoredAt) + again : threshold;
    this.hint = Math.abs(delta) >= limit ? { kind: 'pace', avgLap: avg, planned, delta: Math.round(delta * 10) / 10 } : null;
  }

  // Lapzeit, mit der der Plan zuletzt gerechnet wurde: letzte (nicht rückgängig gemachte) Anpassung, sonst die geplante.
  plannedLap() {
    const ch = (this.sync.planChanges || []).find(c => !c.undone_at && Number(c.lap_time) > 0);
    return ch ? Number(ch.lap_time) : this.sync.team?.est_lap_time_seconds;
  }

  // Ø der letzten sauberen Laps nur im laufenden Stint (anderer Fahrer = anderes Tempo).
  stintAvg(live) {
    const n = this.settings.get('replanCleanLaps') || 5;
    const rows = (this.sync.laps || []).filter(l => l.lap > (this.lapsAtStintStart ?? 0) && l.clean && Number(l.lap_time) > 0).slice(-n);
    if (rows.length >= Math.min(3, n)) return Math.round(rows.reduce((a, l) => a + Number(l.lap_time), 0) / rows.length * 1000) / 1000;
    return null;
  }

  ignoreHint() {
    if (this.hint?.kind === 'box') { this.dismissedBoxLap = this.hint.lap; this.hint = null; return; }
    if (this.hint?.kind === 'pace') this.ignoredAt = this.hint.delta;
    if (this.hint?.kind === 'incident') this.hint = { dismissedIncident: true };
    else this.hint = null;
  }

  // Vorschlag für „Plan anpassen“ (nicht gespeichert).
  proposal() {
    const live = this.result.live, team = this.sync.team;
    if (!live || !team || this.stintIdx == null) return null;
    const list = this.stintsPlayable();
    const avg = this.stintAvg(live) || live.avgLap || this.plannedLap();
    if (!avg) return null;
    const cur = list[this.stintIdx];
    const spare = cur ? this.sync.stints.filter(s => s.position > cur.position && s.laps === 0 && s.duration_minutes === 0) : [];
    const r = P.proposeReplan({ team, stints: list, currentIdx: this.stintIdx, timeRemainingSeconds: live.timeRemaining, avgLap: avg, lapsDoneInStint: Math.max(0, live.laps - (this.lapsAtStintStart ?? live.laps)), spare });
    return { ...r, avgLap: avg, planned: this.plannedLap(), fromIdx: this.stintIdx + 1 };
  }

  async applyProposal() {
    // Erst frisch laden: Hat gerade jemand anderes im Team den Plan angepasst (zweiter Spotter),
    // nicht noch einmal darüber rechnen – sonst kommen doppelte Stints dazu.
    if (this.sync.team) await this.sync.loadTeam(this.sync.team.id);
    const other = (this.sync.planChanges || []).find(c => !c.undone_at && c.created_by !== this.sync.user?.id && Date.now() - new Date(c.created_at).getTime() < 3 * 60000);
    if (other) { this.hint = null; this.feed.unshift({ at: Date.now(), type: 'plan', text: 'Plan wurde gerade schon angepasst', lap: this.result.live?.laps }); return false; }
    const p = this.proposal();
    if (!p) return false;
    const dd = p.avgLap - (p.planned || p.avgLap);
    const reason = this.hint?.kind === 'incident' ? `Vorfall L ${this.hint.lap}` : `Rundenzeit ${dd >= 0 ? '+' : '−'}${Math.abs(dd).toFixed(1)} s`;
    const id = await this.sync.applyPlanChange({ reason, patches: p.patches, newStints: p.newStints, lap_time: Math.round(p.avgLap * 1000) / 1000 });
    this.hint = null; this.ignoredAt = null;
    return id;
  }

  async reorder(fromId, toId) {
    const list = this.sync.stints;
    const locked = new Set(Object.values(this.sync.presence).filter(p => p.user_id !== this.sync.user?.id && p.openStint).map(p => p.openStint));
    const cur = this.stintIdx ?? -1;
    const playable = this.stintsPlayable();
    const curId = playable[cur]?.id;
    const curPos = curId ? list.findIndex(s => s.id === curId) : -1;
    const movable = list.map((s, i) => i).filter(i => i > curPos && !locked.has(list[i].id));
    const from = list.findIndex(s => s.id === fromId), to = list.findIndex(s => s.id === toId);
    const patches = P.reorderPeople(list, movable, from, to);
    if (!patches.length) return null;
    return this.sync.applyPlanChange({ reason: 'Stint verschoben', patches, from_position: from + 1, to_position: to + 1 });
  }

  // Stint löschen: nur geplante Stints nach dem laufenden, die gerade niemand anders bearbeitet.
  async deleteStint(id) {
    const list = this.sync.stints;
    const locked = new Set(Object.values(this.sync.presence).filter(p => p.user_id !== this.sync.user?.id && p.openStint).map(p => p.openStint));
    const curId = this.stintsPlayable()[this.stintIdx ?? -1]?.id;
    const curPos = curId ? list.findIndex(s => s.id === curId) : -1;
    const k = list.findIndex(s => s.id === id);
    if (k < 0 || k <= curPos || locked.has(id)) return null;
    return this.sync.applyPlanChange({ reason: 'Stint gelöscht', patches: [], deletes: [id], from_position: list[k].position });
  }

  // Status-Prüfung für die App (Liste mit ok/warn/fail).
  checks() {
    const st = this.sync.state();
    const res = this.result;
    const lmuSeen = res.status !== 'no_lmu';
    const people = st.presence;
    const driver = people.find(p => p.role === 'driver');
    const spotters = people.filter(p => p.role === 'spotter');
    const race = st.team ? `${st.event?.name || ''}${st.team.name ? ' · ' + st.team.name : ''}` : '';
    const list = [
      ['Pitwall angemeldet', !!st.user, st.user ? st.user.name || st.user.email : 'nicht angemeldet'],
      ['Rennen gefunden', !!st.team, race || 'kein Rennen heute'],
      ['LMU läuft', lmuSeen, lmuSeen ? 'läuft' : 'nicht gefunden'],
      ['Plugins an', lmuSeen, lmuSeen ? 'Shared Memory da' : 'Settings › Gameplay › Enable Plugins, dann LMU neu starten'],
      ['Shared Memory lesbar', res.status !== 'no_lmu' && res.status !== 'frozen', res.status === 'frozen' ? 'keine Session' : lmuSeen ? '5× pro s' : '–'],
      ['LMU-Seite :6397 erreichbar', this.restOk, this.restOk ? 'erreichbar' : 'nicht erreichbar'],
      ['Teamauto gefunden', res.status === 'ok', res.status === 'ok' ? `#${res.live.carNumber || '?'} · Slot ${res.live.slot}` : res.status === 'no_car' ? 'nicht eindeutig' : '–'],
      ['Fahrer-App sendet', !!st.driverData || !!res.live?.driving, res.live?.driving ? 'dieser PC fährt' : st.driverData ? 'vor ' + Math.round((Date.now() - (st.driverData.at || Date.now())) / 1000) + ' s' : 'kein Fahrer-PC'],
      ['Spotter live', spotters.length > 0, spotters.map(s => s.name).join(', ') || 'keiner'],
      // LMU meldet bei „Randlos“ dasselbe wie im Vollbild – deshalb fragt die App Windows, solange LMU vorne ist.
      ['Overlay', this.lmuExclusive !== true, this.lmuExclusive === true ? 'LMU im Vollbild · auf „Randlos“ oder „Fenster“ stellen' : this.lmuExclusive === false ? 'sichtbar · Randlos oder Fenster' : 'sichtbar, sobald LMU vorne ist'],
      ['Supabase verbunden', st.online, st.online ? (st.pending ? st.pending + ' Änderungen warten' : 'verbunden') : 'offline'],
    ];
    return list.map(([label, ok, detail]) => ({ label, state: ok ? 'ok' : (label === 'Fahrer-App sendet' || label === 'Spotter live' || label === 'LMU-Seite :6397 erreichbar' || label === 'Overlay') ? 'warn' : 'fail', detail }));
  }

  // Die Toolbox darf das Overlay nie stören: Fehler dort nur loggen.
  safeToolbox(slot) {
    try { return this.toolbox.view(slot); } catch (e) { if (!this.tbErr) { this.tbErr = true; this.log('toolbox', e.message); } return null; }
  }

  state() {
    const s = this.sync.state();
    const res = this.result;
    const list = this.stintsPlayable();
    return {
      ...s, status: res.status, live: res.live || null, candidates: res.candidates || null,
      dbLive: s.live, feed: this.feed, hint: this.hint && this.hint.kind ? this.hint : null,
      stintIdx: this.stintIdx, currentStintId: this.stintIdx != null ? list[this.stintIdx]?.id : null,
      lapsInStint: res.live && this.lapsAtStintStart != null ? Math.max(0, Math.round((res.live.laps - this.lapsAtStintStart + (res.live.lapFrac || 0)) * 10) / 10) : null,
      starts: s.team ? P.stintStarts(s.team.raceStart, s.stints) : [],
      restOk: this.restOk, windowed: this.windowed,
      sessionKind: this.sessionKind, training: this.training.state(),
      finish: this.finish && this.finish.teamId === (s.team?.id || null) ? this.finish : null,
      toolbox: res.status === 'ok' && res.live ? this.safeToolbox(res.live.slot) : null,
    };
  }
}

function fmtLap(t) {
  if (!(t > 0)) return '–';
  const m = Math.floor(t / 60), s = t - m * 60;
  return `${m}:${s.toFixed(3).padStart(6, '0')}`;
}

module.exports = { Engine, fmtLap };
