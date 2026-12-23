// Verbindet LMU-Daten, Erkennung und Pitwall: liest ~5x/s, fragt die lokale
// LMU-Seite alle 5 s, schreibt Ereignisse nach Pitwall und baut den Zustand
// fürs Overlay. Ohne Electron, damit es mit Testdaten laufen kann.
const { SharedMemory, parse, readPlayer, fineTimer } = require('./lmu/sharedmem');
const { Training, sessionKind } = require('./training');
const { Place } = require('./visible');
const rest = require('./lmu/rest');
const { Tracker } = require('./detect');
const { Toolbox } = require('./toolbox');
const { PenaltyLog } = require('./penalties');
const { PitMeter, fromEstimate, fromStops, reserveLaps, earliestLap } = require('./pitstop');
const P = require('./plan');

// Für jede Rechnung: Flaggen und Cuts sind normale Laps, nur Ein- und Ausfahrrunde (und Unfälle) zählen nicht (Arved, 20.12.).
// Ältere Laps sind unter Gelb als „nicht sauber“ gespeichert – die zählen trotzdem.
const normalLap = l => !l.pit && (l.clean || !!l.yellow) && Number(l.lap_time) > 0;
const READ_MS = 200, REST_MS = 5000, FORECAST_MS = 30000, DRIVER_SEND_MS = 5000, DRIVER_FULL_MS = 30000, FAST_MS = 4, SURVEY_MS = 40, PIT_EST_MS = 3000;
const LAP_BACKUP_MS = 30000;   // so lange wartet eine andere App, bevor sie eine fehlende Lap nachträgt

class Engine {
  constructor({ sync, settings, memName = 'LMU_Data', trainingDir = null, onState = () => {}, log = () => {} }) {
    this.sync = sync; this.settings = settings; this.onState = onState; this.log = log;
    this.sm = new SharedMemory(memName);
    this.tracker = new Tracker({ cleanLaps: settings.get('replanCleanLaps') });
    this.rest = null; this.restAt = 0; this.restOk = false;
    this.fc = null; this.fcAt = 0; this.sessTime = null;
    this.result = { status: 'no_lmu', events: [] };
    this.feed = [];            // „Erkannt“-Liste fürs Overlay
    this.finish = null;        // Zusammenfassung nach dem Zieleinlauf
    this.toolbox = new Toolbox(); // Aufholen / Stopps offen, nur lokal
    this.pits = new PitMeter();   // Zeitverlust in der Boxengasse, gemessen an allen Autos
    this.pitEst = null; this.pitEstAt = 0;   // LMUs Angabe zum Boxenmenü, nur am Fahrer-PC
    this.penLog = new PenaltyLog(); // Strafen/Cut-Punkte des Teamautos aus dem LMU-Textstrom, nur im Speicher
    this.penTeam = null;
    this.lapsAtStintStart = null; this.stintIdx = null;
    this.hint = null; this.ignoredAt = null; this.lastDriverSend = 0; this.lastSent = {};
    this.windowed = null; this.timer = null; this.fast = null;
    this.lmuExclusive = null;  // LMU im exklusiven Vollbild (true/false), null = noch nicht gesehen
    this.sessionKind = null; this.scoringIdx = null; this.placeOf = new Place(); this.place = null;
    this.pendingEvents = []; this.pendingLive = null; this.handling = false;
    this.training = new Training({ dir: trainingDir || require('os').tmpdir() + '/pitwall-training', log });
    this.training.keepLaps = () => settings.get('keepLaps');
    this.survey = new Training({ dir: this.training.dir, log, survey: true }); this.surveyAt = 0;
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
      // Quali und Rennen: nur die Strecke vermessen, dafür reichen 25 Werte je Sekunde
      const now = Date.now();
      if ((this.sessionKind === 'quali' || this.sessionKind === 'race') && this.settings.get('trainingRecord') !== false && this.scoringIdx != null && now - this.surveyAt >= SURVEY_MS) {
        this.surveyAt = now;
        this.survey.update(readPlayer(this.sm, this.scoringIdx), now);
      }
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
      // Setup nur beim Aufzeichnen im Training; es gehört zur nächsten Runde.
      if (this.training.status) rest.setup().then(x => { if (x) { this.training.setup = x.values; this.training.svm = x.file; if (x.file && this.settings.get('lmuSetups') !== x.file.root) this.settings.set('lmuSetups', x.file.root); } }).catch(() => {});
      else this.training.setup = this.training.svm = null;
    }
    if (now - this.fcAt > FORECAST_MS && this.settings.get('useRest') !== false) {
      this.fcAt = now;
      rest.forecast().then(f => { this.fc = f; }).catch(() => { this.fc = null; });
    }
    const buf = this.sm.snapshot();
    const data = buf ? parse(buf) : null;
    if (data) this.windowed = data.windowed;
    this.sessTime = data ? { session: data.info.mSession, et: data.info.mCurrentET, end: data.info.mEndET } : null;
    this.sessionKind = data && data.vehicles.length ? sessionKind(data.info.mSession) : null;
    this.place = this.placeOf.update(data, now);
    const pi = data ? data.vehicles.findIndex(v => v.mIsPlayer) : -1;
    this.scoringIdx = pi >= 0 ? pi : null;
    this.result = this.tracker.update(data, this.rest, this.cfg(), now);
    if (data) this.toolbox.update(data, this.rest);
    try { this.pits.update(data); } catch (e) { if (!this.pitErr) { this.pitErr = true; this.log('boxengasse', e.message); } }
    this.readPitEstimate(now);
    if (data && this.result.status === 'ok' && this.result.live) {
      const tid = this.sync.team?.id || null;
      if (tid !== this.penTeam) { if (this.penTeam !== null) this.resetRace(true); this.penLog.reset(); this.penTeam = tid; }
      try { this.penLog.feed(data.stream, { id: this.result.live.slot, driver: this.result.live.driver }, this.result.live.laps + 1); }   // Lap, in der die Strafe kommt (wie im Spiel)
      catch (e) { if (!this.penErr) { this.penErr = true; this.log('strafen', e.message); } }
    }
    if (this.result.status !== this.lastStatus) { this.lastStatus = this.result.status; this.log('status', this.result.status, data ? data.info.mTrackName + ' · ' + data.vehicles.length + ' Autos' : 'kein LMU'); }
    // Nach Pitwall geschrieben wird nur im Rennen – Training und Quali ändern den Stintplan nicht.
    // Rennstart/Quali-Ende in Serverzeit: Eine falsch gehende PC-Uhr verschob sonst den Start, und zwei Apps
    // mit verschiedenen Uhren schrieben ihn abwechselnd um (Rennen 20.12.: alle 30 s, Uhr 4 min vor).
    if (this.result.status === 'ok' && this.sessionKind === 'quali') this.checkQualiEnd(data, this.serverNow());
    if (this.result.status === 'ok' && this.sessionKind === 'race') {
      this.checkRaceStart(data, this.serverNow());
      // Lesen läuft weiter alle 200 ms, Schreiben nach Pitwall strikt nacheinander:
      // Sonst überholen sich die Durchläufe, solange ein Schreiben wartet, und dasselbe Ereignis landet mehrfach in Pitwall.
      this.pendingEvents.push(...this.result.events);
      this.pendingLive = this.result.live;
      if (!this.handling) this.drain().catch(e => this.log('handle', e.message));
      this.checkFinish(this.result.live, now);
    }
    this.onState(this.state());
  }

  // Beim Stopp zählt LMU die Angabe herunter: in der Box den letzten Stand davor behalten.
  readPitEstimate(now) {
    const live = this.result.live;
    if (this.sessionKind !== 'race' || !live?.driving) { this.pitEst = null; return; }
    if (live.inPits || now - this.pitEstAt < PIT_EST_MS || this.settings.get('useRest') === false) return;
    this.pitEstAt = now;
    rest.pitEstimate().then(e => { if (!this.result.live?.inPits) this.pitEst = fromEstimate(e); }).catch(() => {});
  }

  // Boxenreiter: Boxenfenster des nächsten Stopps, Zeitverlust und Platz bei einem Stopp in dieser Lap.
  pitView(live, cars) {
    if (this.sessionKind !== 'race' || live.finish || live.inPits) return null;
    const list = this.stintsPlayable(), idx = this.stintIdx, next = idx != null ? list[idx + 1] : null, team = this.sync.team;
    const lane = this.pits.lane(live.slot), stand = this.pits.classStand(live.slot);
    const est = live.driving ? this.pitEst : (this.sync.state().driverData || {}).pitEst;
    const work = est || fromStops(list, next) || (stand ? { work: Math.round(stand), repair: 0 } : null);
    const loss = lane && work ? { lane: Math.round(lane), work: work.work, repair: work.repair, total: Math.round(lane) + work.work + work.repair } : null;
    const r = loss ? this.pits.rejoin(live.slot, loss.total) : null;
    const car = x => { const c = x && (cars || []).find(y => y.slot === x.slot); return c ? { carNumber: c.carNumber, name: c.name, gap: x.gap, reach: c.reach, stops: c.stops } : null; };
    // Boxenfenster: nur wenn bekannt ist, wie weit VE und Sprit reichen.
    let window = null;
    const per = Math.max(live.vePerLap || 0, live.fuelPerLap || 0), avg = this.stintAvg(live) || live.avgLap || this.plannedLap();
    if (next && per > 0 && live.forcedLeft != null && live.boxByLap != null && avg) {
      const byTime = Number(team?.max_stint_minutes) > 0 ? Math.max(1, Math.floor(team.max_stint_minutes * 60 / avg)) : Infinity;
      const earliest = earliestLap({ laps: live.laps, lapFrac: live.lapFrac, timeRemaining: live.timeRemaining, avg, after: list.length - 1 - idx,
        full: Math.min(Math.floor(100 / per), byTime), reserve: reserveLaps(team), loss: loss ? loss.total - loss.repair : this.pitLoss(avg) });
      if (earliest != null) window = { earliest, latest: live.boxByLap, left: live.forcedLeft };
    }
    return { window, loss, rejoin: r && { from: r.from, to: r.to, lap: r.lap, ahead: car(r.ahead), behind: car(r.behind) } };
  }
  safePit(live, cars) {
    try { return this.pitView(live, cars); } catch (e) { if (!this.pitErr) { this.pitErr = true; this.log('box', e.message); } return null; }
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
  // Nach Rennende (Phase 8) oder ohne verlässliche Zeit nichts melden: Rennen 20.12. meldete eine App
  // nach dem Ziel "jetzt" als Start (Rückfall auf greenAt bei abgelaufener Restzeit) -> Pitwall hielt das Rennen für laufend.
  checkRaceStart(data, now) {
    const phase = data.info.mGamePhase;
    if (![5, 6, 7, 8, 9].includes(phase)) { this.greenAt = null; this.sawPreGreen = true; return; }
    if (phase === 8) return;
    if (this.greenAt == null) this.greenAt = now;
    const dur = Number(this.sync.event?.duration_minutes) * 60;
    const left = data.info.mEndET - data.info.mCurrentET;
    let start = null;
    if (dur > 0 && data.info.mEndET > 0 && left > 0 && left <= dur + 60) start = now - (dur - left) * 1000;
    else if (this.sawPreGreen) start = this.greenAt;   // Wechsel auf Grün selbst gesehen
    if (start == null) return;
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
    // Letzter Stint endet ohne Stopp: Laps und Dauer im Ziel eintragen (sonst blieb er auf dem Plan, Rennen 20.12.).
    // Erst nach 10 s, wenn die Zielrunde sicher gezählt ist; einmal pro Team.
    if (now - this.finish.at >= 10000 && this.lastStintWritten !== teamId) {
      this.lastStintWritten = teamId;
      this.writeLastStint(live).catch(e => this.log('last stint', e.message));
    }
  }

  async writeLastStint(live) {
    const list = this.stintsPlayable(), idx = this.stintIdx, cur = idx != null ? list[idx] : null;
    if (!cur || cur.laps_by_app || this.lapsGuess || this.lapsAtStintStart == null || !this.sync.isWriter(cur)) return;
    const laps = live.laps - this.lapsAtStintStart;
    if (!(laps > 0)) return;
    const team = this.sync.team;
    const start = team?.raceStart ? P.stintStarts(team.raceStart, list)[idx] : null;
    const mins = start != null ? Math.round((this.serverNow() - start) / 60000) : null;
    const dur = mins != null && mins >= 1 && mins <= 24 * 60 ? { duration_minutes: mins } : {};
    await this.sync.updateStint(cur.id, { laps, laps_by_app: true, ...dur }, 'Laps');
  }

  buildFinish(live) {
    const all = (this.sync.laps || []).filter(l => l.lap <= live.laps && Number(l.lap_time) > 0);
    // Konstanz: saubere Laps (ohne Box, Gelb, Vorfall, langsame Lap) ohne die Startrunde.
    const clean = all.filter(l => normalLap(l) && l.lap > 1).map(l => Number(l.lap_time));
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
      if (normalLap(l) && l.lap > 1) d.clean.push(Number(l.lap_time));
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
    this.resumeGuess = false;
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
    } else {
      // Ausfahrrunde des Stints läuft noch: Er beginnt nach der gespeicherten Einfahrrunde des Stints davor.
      const inLap = rec.find(l => l.lap === live.laps && l.stint_position === idx && l.pit);
      if (inLap) return inLap.lap;
    }
    // Ab hier nur noch geschätzt: Anzeige mit „~“, nichts davon wird in Pitwall eingetragen.
    this.resumeGuess = true;
    // Aus VE/Sprit: seit dem Nachfüllen verbraucht ÷ Verbrauch pro Lap (unabhängig davon, wann gestoppt wurde).
    if (!live.inPits) { const s = this.energyStart(live); if (s != null) return s; }
    const team = this.sync.team, lap = live.avgLap || live.lastLap || team?.est_lap_time_seconds;
    const start = team?.raceStart ? P.stintStarts(team.raceStart, list)[idx] : null;
    if (start != null && lap > 0) return Math.max(0, live.laps - Math.max(0, Math.floor((this.serverNow() - start) / 1000 / lap)));
    return live.laps;
  }

  // Stintbeginn aus der verbrauchten Energie: (100 % − jetzt) ÷ Verbrauch pro Lap. Setzt voraus, dass beim Stopp voll gemacht wurde.
  energyStart(live) {
    const team = this.sync.team || {}, e = this.energy(live);
    const isFuel = team.resource_type === 'Fuel';
    const cons = Number(team.consumption_per_lap) > 0 ? Number(team.consumption_per_lap) : null;
    const vePer = this.perLap('ve', 2) ?? (!isFuel ? cons : null);
    const fuelPer = this.perLap('fuel', 2) ?? (isFuel && cons && Number(team.tank_liters) > 0 ? cons / Number(team.tank_liters) * 100 : null);
    const since = e.ve != null && vePer ? (100 - e.ve) / vePer : e.fuel != null && fuelPer ? (100 - e.fuel) / fuelPer : null;
    if (since == null || !(since >= 0)) return null;
    return Math.min(live.laps, Math.max(0, Math.round(live.laps + (live.lapFrac || 0) - since)));
  }

  // Die Stoppzahl allein reicht nicht: Wechselt dieser PC vom Fahrer zum Spotter (oder findet das Auto neu),
  // fängt der Zähler der App bei 0 an, und LMU meldet dann teils auch 0 Stopps. Deshalb springt der Stint
  // im selben Rennen nie zurück, und die aufgezeichneten Laps (auch von anderen Apps im Team) zählen mit.
  currentStintIdx(live) {
    const list = this.stintsPlayable();
    if (!list.length) return null;
    const rec = (this.sync.laps || []).filter(l => l.lap <= live.laps && l.stint_position > 0);
    const last = rec.length ? rec.reduce((a, l) => (l.lap > a.lap ? l : a)) : null;
    // Lückenlos aufgezeichnet (auch von anderen Apps im Team): dann zählt nur die Aufzeichnung. LMUs Stoppzahl enthält
    // teils Stopps von vor dem Start (Rennen 20.12.: LMU 3 Stopps bei Lap 75, gefahren 2).
    const laps = new Set(rec.map(l => l.lap));
    this.recComplete = !!last && live.laps > 0 && last.lap >= live.laps - 1 && laps.size >= live.laps - 1;
    let idx;
    if (this.recComplete) {
      idx = last.stint_position - 1;
      // Letzte Lap war die Einfahrrunde und das Auto ist wieder draußen: Der Stopp liegt dahinter, der neue Stint läuft.
      const prev = rec.find(l => l.lap === last.lap - 1);
      const inLap = last.pit && last.lap > 1 && prev && !prev.pit && last.lap === live.laps;
      const stopGo = (this.sync.incidents || []).some(i => i.kind === 'Stop-and-Go' && (i.lap === last.lap || i.lap === last.lap + 1));
      if (inLap && !live.inPits && !stopGo) idx += 1;
    } else {
      // Stop-and-Go-Strafen zählen nicht als Stintwechsel (LMU zählt sie evtl. als Stopp mit).
      idx = Math.max(0, (live.stops || 0) - this.penaltyCount(live));
      if (last) idx = Math.max(idx, last.stint_position - 1);
    }
    const sameRace = this.stintIdx != null && live.laps + 1 >= (this.lapsAtStintStart ?? 0);
    if (this.stintIdx != null && !sameRace) this.minIdx = 0;
    // Lückenlos aufgezeichnet: die Aufzeichnung gilt, auch wenn sie nachträglich korrigiert wurde (nur eigene erkannte Stopps zählen dazu).
    if (sameRace) idx = this.recComplete ? Math.max(idx, this.minIdx || 0) : Math.max(idx, this.stintIdx, this.minIdx || 0);
    // Stopp läuft, ist aber noch nicht als echter Boxenstopp erkannt: im alten Stint bleiben.
    if (this.pitFrom && !this.pitFrom.real) idx = Math.min(idx, this.pitFrom.idx);
    // Jeder Stint hat mindestens eine Lap: vor Lap 1 läuft immer Stint 1, nach n Laps höchstens Stint n + 1.
    return Math.max(0, Math.min(idx, list.length - 1, live.laps || 0));
  }

  // Cuts im Rennen: ungültige Laps (LMU schreibt keine Rundenzeit). Fehlen aufgezeichnete Laps, ist es eine Mindestzahl.
  // Erlaubte Anzahl kennt die App (noch) nicht.
  cutsInfo(live) {
    const rec = (this.sync.laps || []).filter(l => l.lap <= live.laps);
    const bad = rec.filter(l => l.valid === false).sort((a, b) => b.lap - a.lap);
    const byDriver = {};
    for (const l of bad) { const n = l.driver_name || '–'; byDriver[n] = (byDriver[n] || 0) + 1; }
    const pen = this.penLog.view(live.penalties);
    const fromLog = pen.served.map(p => ({ lap: p.servedLap ?? p.lap, body: [p.kind, p.seconds ? p.seconds + ' s' : null].filter(Boolean).join(' · ') }));
    const fromInc = (this.sync.incidents || []).filter(i => i.kind === 'Stop-and-Go' && (i.lap == null || i.lap <= live.laps + 1))
      .map(i => ({ lap: i.lap ?? null, body: i.body || 'Stop-and-Go' }));
    // Abgesessen: aus dem LMU-Textstrom; erkannte Stop-and-Go aus Pitwall nur, wenn der Strom nichts dazu hat.
    const served = fromLog.length ? fromLog : fromInc;
    const d = this.sync.state().driverData || {};
    // Am Fahrer-PC gemessen ist maßgeblich. Läuft eine Fahrer-App, aber ihr Wert fehlt noch: lieber „–“ als ein alter Wert aus dem Textstrom.
    const points = live.cutPoints ?? ('cutPoints' in d ? d.cutPoints : Object.keys(d).length ? null : pen.points) ?? null;
    // Fahrer-App läuft, ihr Wert ist aber noch nicht da: „–“ statt der Zahl ungültiger Laps (Rennen 20.12.: 8 statt 3,25).
    const pending = points == null && live.cutPoints == null && Object.keys(d).length > 0;
    return { count: bad.length, complete: rec.length >= live.laps - 1, allowed: live.cutsAllowed ?? null, points, pending, open: live.penalties ?? null,
      openList: pen.open.map(p => ({ kind: p.kind, seconds: p.seconds, reason: p.reason, lap: p.lap })),
      laps: bad.map(l => ({ lap: l.lap, driver: l.driver_name || null, time: l.lap_time ?? null, stint: l.stint_position ?? null })),
      byDriver: Object.entries(byDriver).map(([name, n]) => ({ name, n })).sort((a, b) => b.n - a.n), served };
  }

  // Text für einen Strafen-Vorfall: Art, Sekunden, Grund aus dem LMU-Textstrom, sonst nur die Anzahl.
  penaltyText(live) {
    const p = this.penLog.view(live.penalties).open.slice(-1)[0];
    if (!p) return `Offene Strafen: ${live.penalties}`;
    return [p.kind, p.seconds ? `${p.seconds} s` : null, p.reason].filter(Boolean).join(' · ');
  }

  // Stop-and-Go-Strafen in diesem Rennen: als Vorfall gespeichert (auch von anderen Apps) oder hier erkannt.
  penaltyCount(live) {
    const laps = new Set((this.sync.incidents || []).filter(i => i.kind === 'Stop-and-Go' && (i.lap == null || i.lap <= live.laps + 1)).map(i => i.lap));
    for (const l of this.penaltyLaps || []) if (l <= live.laps + 1) laps.add(l);
    return laps.size;
  }

  energy(live) {
    const d = this.sync.state().driverData || {};
    return { ve: live.ve ?? d.ve ?? null, fuel: (live.driving ? live.fuel : d.fuel ?? live.fuel) ?? null };
  }

  // Echter Boxenstopp: VE oder Sprit nachgefüllt, Fahrer gewechselt oder neue Reifen. Sonst Stop-and-Go.
  serviced(live, atOut) {
    const f = this.pitFrom, e = this.energy(live);
    if (f.driverIn && live.driver && String(f.driverIn).trim().toLowerCase() !== String(live.driver).trim().toLowerCase()) return true;
    if (f.tires && Object.values(f.tires).some(Boolean)) return true;
    const up = (a, b) => a != null && b != null && b - a >= 3;
    if (up(f.veIn, e.ve) || up(f.fuelIn, e.fuel)) return true;
    if (!atOut) return false;
    // Nichts messbar (keine VE/Sprit-Werte): wie bisher als echten Stopp zählen.
    if (e.ve == null && e.fuel == null) return true;
    // Stand vor dem Stopp unbekannt: voll heißt nachgefüllt.
    if (f.veIn == null && f.fuelIn == null) return (e.ve ?? 0) >= 95 || (e.fuel ?? 0) >= 95;
    return false;
  }

  // Echter Stopp: nächster Stint, gezählte Laps und Standzeit eintragen.
  async pitReal(list) {
    const f = this.pitFrom;
    f.real = true;
    this.minIdx = Math.max(this.minIdx || 0, f.idx + 1);
    const done = list[f.idx], next = list[f.idx + 1];
    // Box früher oder später als geplant (≥ 2 Laps): Plan für die folgenden Stints neu rechnen? (für alle Apps, nicht nur den Schreiber)
    const planned = this.plannedSnap && done && this.plannedSnap.id === done.id ? this.plannedSnap.laps : null;
    if (planned > 0 && f.laps > 0 && Math.abs(f.laps - planned) >= 2 && list.length > f.idx + 1)
      this.stintDev = { idx: f.idx, planned, actual: f.laps, at: Date.now() };
    let lapsPatch = null;
    if (done && f.laps > 0) {
      // Gemessener Verbrauch pro Lap (VE in %, bei Sprit-Teams Liter) für Pitwall „Gemessen übernehmen“.
      const cons = f.used != null && f.used > 0 && f.resLaps > 0 ? Math.round(f.used / f.resLaps * 100) / 100 : null;
      // Echte Dauer des Stints (Start bis Ende des Stopps), damit sich die Uhrzeiten der folgenden Stints sofort verschieben.
      const team = this.sync.team;
      const start = team?.raceStart ? P.stintStarts(team.raceStart, list)[f.idx] : null;
      const mins = start != null ? Math.round((this.serverNow() - start) / 60000) : null;
      const dur = mins != null && mins >= 1 && mins <= 24 * 60 && mins !== done.duration_minutes ? { duration_minutes: mins } : {};
      lapsPatch = { laps: f.laps, laps_by_app: true, ...dur, ...(cons != null ? { consumption_per_lap: cons } : {}) };
    }
    const boxPatch = next && f.seconds != null ? { pit_seconds: f.seconds, ...(f.tires ? { tires_actual: f.tires } : {}) } : null;
    if (!this.sync.isWriter(done)) {
      // Ersatz wie bei den Laps: Beim Fahrerwechsel gibt der Fahrer-PC das Auto ab, gilt für die anderen aber noch kurz
      // als Schreiber (Anwesenheit kommt verzögert) – dann schrieb niemand den Stopp (Ende-zu-Ende-Test 21.12.).
      const team = this.sync.team && this.sync.team.id;
      setTimeout(() => {
        if (!this.sync.team || this.sync.team.id !== team) return;
        const now = id => (this.sync.stints || []).find(s => s.id === id);
        if (lapsPatch && now(done.id) && !now(done.id).laps_by_app) { this.log('stint backup', done.position); this.sync.updateStint(done.id, lapsPatch, 'Laps'); }
        if (boxPatch && now(next.id) && now(next.id).pit_seconds == null) { this.log('box backup', next.position); this.sync.updateStint(next.id, boxPatch, 'Box'); }
      }, LAP_BACKUP_MS);
      return;
    }
    if (lapsPatch) await this.sync.updateStint(done.id, lapsPatch, 'Laps');
    if (boxPatch) await this.sync.updateStint(next.id, boxPatch, 'Box');
  }

  // Raus aus der Boxengasse: echter Stopp, Stop-and-Go oder Durchfahrt.
  async pitDone(list, live) {
    const f = this.pitFrom;
    if (!f.stopped && (live.stopsRaw ?? 0) > (f.stopsIn ?? Infinity)) f.stopped = true; // Stehen nicht erkannt, LMU hat aber gezählt
    if (f.stopped && !f.real && this.serviced(live, true)) await this.pitReal(list);
    if (!f.real) {
      this.stintEnd = null;
      if (f.stopped) {
        const lap = f.lap ?? live.laps + 1;
        (this.penaltyLaps || (this.penaltyLaps = [])).push(lap);
        this.push({ type: 'stop_go', lap, seconds: f.seconds }, live);
        if (this.sync.isWriter(list[f.idx])) this.sync.addIncident({ stint_id: list[f.idx]?.id || null, lap, driver_name: live.driver, source: 'app', occurred_at: new Date(this.serverNow()).toISOString(),
          kind: 'Stop-and-Go', body: f.seconds != null ? `Stop-and-Go · ${f.seconds.toFixed(1).replace('.', ',')} s` : 'Stop-and-Go', damage: null });
      }
    }
    this.pitFrom = null;
  }

  // Neues Rennen oder anderes Team im selben App-Lauf: alles, was zum alten Rennen gehört, vergessen.
  resetRace(team = false) {
    this.stintIdx = null; this.lapsAtStintStart = null; this.minIdx = 0; this.lapsGuess = false; this.resumeGuess = false;
    this.penaltyLaps = []; this.pitFrom = null; this.stintEnd = null;
    this.lastPenalties = null; this.lastDamagePct = null; this.resStart = null; this.resLapStart = null;
    this.hint = null; this.ignoredAt = null; this.dismissedBoxLap = null; this.dismissedIncidentAt = null;
    this.stintDev = null; this.dismissedDevAt = null; this.plannedSnap = null;
    this.raceLaps = null;
    if (team) this.seeded = false;
  }

  async handle({ live, events }) {
    // Laps springen deutlich zurück = neues Rennen (auch wenn es noch im ersten Stint war).
    if (this.raceLaps != null && live.laps + 1 < this.raceLaps) { this.log('neues Rennen erkannt', this.raceLaps, '→', live.laps); this.resetRace(); }
    this.raceLaps = Math.max(this.raceLaps ?? 0, live.laps);
    const list = this.stintsPlayable();
    // Stint beim Reinfahren merken: LMU zählt die Stopps schon während des Stopps hoch.
    // Die Einfahrrunde (die Runde, in der das Auto in die Boxengasse fährt) gehört noch zum alten Stint –
    // egal ob die Ziellinie vor oder hinter der Box liegt. Die Box-Anfrage zählt nicht: Sie kommt oft Runden vorher.
    live.stopsRaw = live.stops || 0;
    if (events.some(e => e.type === 'pit_in') && !this.pitFrom && this.stintIdx != null) {
      const endLap = live.laps + 1, e = this.energy(live);
      // Geschätzter Stintbeginn: keine Laps eintragen, lieber den Planwert stehen lassen.
      this.pitFrom = { idx: this.stintIdx, endLap, laps: this.lapsGuess ? 0 : Math.max(0, endLap - (this.lapsAtStintStart ?? live.laps)), used: this.resourceUsed(live), resLaps: live.laps - (this.resLapStart ?? live.laps),
        stopped: false, real: false, veIn: e.ve, fuelIn: e.fuel, driverIn: live.driver, stopsIn: live.stopsRaw };
      this.stintEnd = { idx: this.stintIdx, endLap };
    }
    const stopEv = events.find(e => e.type === 'pit_stop');
    if (this.pitFrom && stopEv) Object.assign(this.pitFrom, { stopped: true, seconds: stopEv.seconds, tires: stopEv.tires || null, lap: stopEv.lap + 1 });
    // Ein Stopp schaltet erst weiter, wenn er als echter Boxenstopp erkannt ist (auch wenn die Stoppzahl gerade nicht stimmt).
    if (this.pitFrom && this.pitFrom.stopped && !this.pitFrom.real && this.serviced(live, false)) await this.pitReal(list);
    if (this.pitFrom && events.some(e => e.type === 'pit_out')) await this.pitDone(list, live);
    const idx = this.currentStintIdx(live);
    if (idx !== this.stintIdx) {
      // Beim ersten Blick (App neu gestartet, z. B. nach einem Update) nicht bei 0 anfangen, sondern den laufenden Stint wiederfinden.
      const first = this.stintIdx == null;
      // App startet in der Boxengasse: Ist der Stopp schon gezählt? LMU zählt ihn erst beim Stehen.
      // Erkennbar an der zuletzt aufgezeichneten Lap: gehört sie zum Stint davor, läuft schon der neue Stint.
      const lastRec = first && live.inPits ? (this.sync.laps || []).filter(l => l.lap <= live.laps && l.stint_position > 0).sort((x, y) => y.lap - x.lap)[0] : null;
      const counted = lastRec ? lastRec.stint_position <= idx : null;
      if (first && live.inPits && idx > 0 && counted !== false) {
        // App startet mitten im Stopp (z. B. Update): der Stint davor endet jetzt, beim Rausfahren wird er nachgetragen.
        this.lapsAtStintStart = live.laps; this.lapsGuess = !counted;
        // Ohne Aufzeichnung ist unklar, ob der Stopp schon gezählt ist: dann nichts eintragen statt in den falschen Stint.
        if (counted) {
          const before = this.resumeLapsAtStart(live, idx - 1, list);
          // Ob nachgefüllt wurde, ist hier nicht messbar: als echten Stopp zählen (LMU und Aufzeichnung sagen „neuer Stint“).
          this.pitFrom = { idx: idx - 1, laps: this.resumeGuess ? 0 : Math.max(0, live.laps - before), used: null, resLaps: 0, stopped: true, real: false };
          await this.pitReal(list);
        }
      } else if (first && live.inPits && counted === false) {
        // App startet auf der Einfahrt, der Stopp kommt noch: wie „Box rein“ behandeln.
        this.lapsAtStintStart = this.resumeLapsAtStart(live, idx, list); this.lapsGuess = this.resumeGuess;
        // Ist die Einfahrrunde schon gespeichert (Linie vor der Box), endet der Stint mit ihr.
        const e = this.energy(live), endLap = lastRec.lap === live.laps && lastRec.pit ? live.laps : live.laps + 1;
        // Steht das Auto schon, läuft der Stopp: Stand vorher unbekannt (evtl. schon nachgefüllt), beim Rausfahren entscheidet „voll“.
        const standing = live.pitState === 'stopped';
        this.pitFrom = { idx, endLap, laps: this.lapsGuess ? 0 : Math.max(0, endLap - this.lapsAtStintStart), used: null, resLaps: 0, stopped: standing, real: false,
          veIn: standing ? null : e.ve, fuelIn: standing ? null : e.fuel, driverIn: standing ? null : live.driver, stopsIn: live.stopsRaw };
        this.stintEnd = { idx, endLap };
      } else if (first || idx < this.stintIdx || live.laps + 1 < (this.lapsAtStintStart ?? 0)) {
        this.lapsAtStintStart = this.resumeLapsAtStart(live, idx, list); this.lapsGuess = this.resumeGuess;
      } else {
        // Neuer Stint beginnt nach der Einfahrrunde des alten (selbst gesehen = genau).
        const seen = this.stintEnd && this.stintEnd.idx === idx - 1;
        this.lapsAtStintStart = seen ? this.stintEnd.endLap : live.laps; this.lapsGuess = !seen;
      }
      this.stintIdx = idx; this.resStart = null;
    } else if (live.laps + 1 < (this.lapsAtStintStart ?? 0)) { this.lapsAtStintStart = this.resumeLapsAtStart(live, idx, list); this.lapsGuess = this.resumeGuess; }
    // Geschätzter Stintbeginn: nach jeder Lap mit dem dann besser gemessenen Verbrauch neu schätzen.
    else if (this.lapsGuess && idx > 0 && !live.inPits && events.some(e => e.type === 'lap')) { const s = this.energyStart(live); if (s != null) this.lapsAtStintStart = s; }
    // Echte Stopps: jeder Stint nach dem ersten beginnt mit einem. LMU meldet nach einem Wechsel Fahrer → Spotter teils 0 Stopps
    // und zählt Stop-and-Go evtl. mit.
    if (idx != null) live.stops = this.recComplete ? idx : Math.max(Math.max(0, live.stopsRaw - this.penaltyCount(live)), idx);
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
      if (!writer) {
        // Ersatz: Kommt die Lap vom Schreiber (meist Fahrer-PC) nicht an – abgestürzt, Netz weg –, trägt diese App sie nach.
        // Die Datenbank nimmt je Lap nur die erste Zeile, doppelt geht also nicht.
        if (ev.type === 'lap') {
          const row = this.lapRow(ev, live, idx);
          const team = this.sync.team && this.sync.team.id;
          setTimeout(() => {
            if (this.sync.team && this.sync.team.id === team && !this.sync.laps.some(l => l.lap === row.lap)) { this.log('lap backup', row.lap); this.sync.addLap(row); }
          }, LAP_BACKUP_MS);
        }
        continue;
      }
      if (ev.type === 'lap') {
        await this.sync.addLap(this.lapRow(ev, live, idx));
      }
      if (ev.type === 'slow_lap' || ev.type === 'impact') {
        const body = ev.type === 'slow_lap' ? `Lap ${ev.lap}: ${fmtLap(ev.time)} (+${ev.lost.toFixed(1)} s)` : null;
        const recent = ev.type === 'slow_lap' ? this.sync.findAppIncident(ev.lap, undefined, 120000) : this.sync.findAppIncident(ev.lap);
        if (!recent) {
          this.sync.addIncident({
            stint_id: cur?.id || null, lap: ev.lap, driver_name: live.driver, source: 'app', occurred_at: new Date(this.serverNow()).toISOString(),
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
      const payload = { slot: live.slot, fuel: live.fuel, fuelLiters: live.fuelLiters, ve: live.ve, tyres: live.tyres, damage: live.damage, damagePct: live.damagePct, cutPoints: live.cutPoints ?? null, pitEst: this.pitEst };
      // Nur Änderungen schicken, alle 30 s aber alles: Ein Spotter, der neu startet, kennt sonst z. B. die Cut-Punkte
      // erst beim nächsten Cut (Rennen 20.12.: 2 statt 0,75).
      const full = Date.now() - (this.lastFullSend || 0) > DRIVER_FULL_MS;
      if (full) this.lastFullSend = Date.now();
      const changed = full ? payload : Object.fromEntries(Object.entries(payload).filter(([k, v]) => JSON.stringify(v) !== JSON.stringify(this.lastSent[k])));
      this.lastSent = payload;
      this.sync.sendDriver({ ...changed, slot: live.slot });
    }

    // Geplante Laps des laufenden Stints merken (vor dem Eintrag der echten Laps beim Stopp), auch nach einer Neuberechnung.
    if (cur && !cur.laps_by_app && cur.laps > 0) this.plannedSnap = { id: cur.id, laps: cur.laps };
    this.updateHint(live, cur, idx);
  }

  // Verbrauchte Menge seit Stintbeginn: VE in %, bei Sprit-Teams Liter (nur vom Fahrer-PC bekannt).
  resource(live) {
    const fuelTeam = this.sync.team?.resource_type === 'Fuel';
    if (fuelTeam) return live.fuelLiters ?? this.sync.state().driverData?.fuelLiters ?? null;
    // Spotter-PC hat keine eigene VE: Wert vom Fahrer-PC (sonst fehlte der Verbrauch nach jedem Stopp mit Fahrerwechsel).
    return live.ve ?? this.sync.state().driverData?.ve ?? null;
  }
  resourceUsed(live) { const now = this.resource(live); return this.resStart != null && now != null ? this.resStart - now : null; }

  // Verbrauch pro Lap aus den aufgezeichneten Laps des laufenden Stints (letzte 5, ohne Box-Laps und Nachtanken).
  perLap(key, min = 1) {
    const last = this.usedPerLap(key).slice(-5).map(x => x.used);
    return last.length >= min ? last.reduce((x, y) => x + y, 0) / last.length : null;
  }
  usedPerLap(key) {
    const rows = (this.sync.laps || []).filter(l => l.lap > (this.lapsAtStintStart ?? 0) && l[key] != null).sort((a, b) => a.lap - b.lap);
    const d = [];
    for (let i = 1; i < rows.length; i++) {
      const a = rows[i - 1], b = rows[i];
      if (b.lap !== a.lap + 1 || a.pit || b.pit) continue;
      const used = Number(a[key]) - Number(b[key]);
      if (used > 0 && used < 25) d.push({ lap: b.lap, used });
    }
    return d;
  }

  // Vorhersage der laufenden Sitzungsart. Zeitpunkt je Knoten = Anteil der Sitzungsdauer (nur bei Zeitrennen).
  forecastView(now) {
    const t = this.sessTime;
    if (!this.fc || !t) return null;
    const kind = sessionKind(t.session);
    const nodes = this.fc[kind === 'race' ? 'RACE' : kind === 'quali' ? 'QUALIFY' : 'PRACTICE'];
    if (!nodes) return null;
    const timed = t.end > 0 && t.end < 7 * 86400 && t.et >= 0 && t.et <= t.end + 600;
    const prog = timed ? Math.min(1, t.et / t.end) : null;
    let cur = -1;
    if (prog != null) nodes.forEach((n, i) => { if (n.at <= prog) cur = i; });
    return nodes.map((n, i) => ({ ...n, clock: timed ? now + (n.at * t.end - t.et) * 1000 : null, now: i === cur, past: i < cur }));
  }

  // Wind: LMU meldet im Shared Memory oft 0, dann gilt der laufende Vorhersage-Abschnitt (km/h + Richtung).
  weatherView(w) {
    if (!w) return null;
    const cur = (this.forecastView(this.serverNow()) || []).find(n => n.now);
    if (w.wind > 0) return { ...w, windKph: Math.round(w.wind * 36) / 10, windDir: null, sky: cur ? cur.sky : null };
    return { ...w, windKph: cur ? cur.windKph : null, windDir: cur ? cur.windDir : null, sky: cur ? cur.sky : null };
  }

  // Verbrauch für den Reiter Jetzt: Ø der letzten 5 Laps und die zuletzt gefahrene Lap (nur wenn sie selbst messbar war).
  // VE in %, Sprit in Litern (Tankanteil × Tankgröße), ohne Tankgröße in %.
  consumption(live) {
    const lastLap = Math.max(0, ...(this.sync.laps || []).map(l => l.lap));
    const one = (key, f) => {
      const d = this.usedPerLap(key), last = d.slice(-5);
      if (!last.length) return null;
      const end = d[d.length - 1];
      return { avg: f(last.reduce((x, y) => x + y.used, 0) / last.length), last: end.lap === lastLap ? f(end.used) : null, n: last.length };
    };
    const team = this.sync.team || {}, dd = this.sync.state().driverData || {};
    const liters = live.fuelLiters ?? dd.fuelLiters, pct = live.driving ? live.fuel : dd.fuel ?? live.fuel;
    const tank = liters > 0 && pct > 0 ? liters / pct * 100 : Number(team.tank_liters) > 0 ? Number(team.tank_liters) : null;
    const r2 = x => Math.round(x * 100) / 100;
    return { ve: one('ve', r2), fuel: one('fuel', x => r2(tank ? x * tank / 100 : x)), fuelUnit: tank ? 'L' : '%' };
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

  // Uhrzeit wie die Datenbank (gleicht eine falsch gehende PC-Uhr aus).
  serverNow() { return this.sync.serverNow ? this.sync.serverNow() : Date.now(); }

  async checkDamageAndPenalties(live, cur) {
    const d = this.sync.state().driverData || {};
    const pct = live.driving ? live.damagePct : d.damagePct ?? live.damagePct;
    if (pct != null) {
      // Ausgangswert nach Start/Update: Schaden der zuletzt aufgezeichneten Lap, damit nichts durchrutscht.
      if (this.lastDamagePct == null) {
        const prev = (this.sync.laps || []).filter(l => l.damage_pct != null).sort((x, y) => y.lap - x.lap)[0];
        this.lastDamagePct = prev ? Number(prev.damage_pct) : pct;
      }
      if (pct > this.lastDamagePct && this.sync.findDamageIncident && this.sync.findDamageIncident(live.laps + 1, pct)) {
        this.lastDamagePct = pct;   // schon eingetragen (andere App), nichts doppelt
      } else if (pct > this.lastDamagePct) {
        const from = this.lastDamagePct;
        // Gleich merken, bevor geschrieben wird – sonst meldet der nächste Durchlauf denselben Sprung noch einmal.
        this.lastDamagePct = pct;
        const damage = (live.driving ? live.damage : d.damage || live.damage) || null;
        const text = `Schaden ${from} % → ${pct} %`;
        // Gibt es schon einen Vorfall dazu (Kontakt, langsame Lap, von Hand oder von einer anderen App)? Dann dort ergänzen.
        const recent = this.sync.findAppIncident(live.laps + 1) || (this.sync.incidents || []).filter(i => i.source !== 'app' && this.serverNow() - new Date(i.created_at || i.occurred_at).getTime() < 120000)
          .sort((x, y) => new Date(y.occurred_at) - new Date(x.occurred_at))[0];
        if (recent) {
          const patch = { damage };
          const b = recent.body || '';
          if (/Schaden \d+ % → \d+ %/.test(b)) patch.body = b.replace(/→ \d+ %/, `→ ${pct} %`);
          else if (recent.source === 'app') patch.body = b ? b + ' · ' + text : text;
          if (recent.id) this.sync.updateIncident(recent.id, patch);
          else Object.assign(recent, patch);
        } else {
          this.sync.addIncident({ stint_id: cur?.id || null, lap: live.laps + 1, driver_name: live.driver, source: 'app', occurred_at: new Date(this.serverNow()).toISOString(),
            kind: 'Schaden', body: text, damage });
          this.push({ type: 'impact', lap: live.laps + 1 }, live);
        }
      }
      this.lastDamagePct = pct;
    }
    if (live.penalties != null) {
      if (this.lastPenalties != null && live.penalties > this.lastPenalties) {
        this.sync.addIncident({ stint_id: cur?.id || null, lap: live.laps + 1, driver_name: live.driver, source: 'app', occurred_at: new Date(this.serverNow()).toISOString(),
          kind: 'Strafe', body: this.penaltyText(live), damage: null });
      }
      this.lastPenalties = live.penalties;
    }
  }

  // Eine Lap so, wie sie in team_laps landet (Schreiber und Ersatz-Schreiber gleich).
  lapRow(ev, live, idx) {
    const d = this.sync.state().driverData || {};
    return {
      lap: ev.lap, lap_time: ev.time, valid: ev.valid, clean: ev.clean, pit: !!ev.pit, yellow: !!ev.yellow,
      // Einfahrrunde, die erst nach dem Stopp über die Linie geht, gehört noch zum alten Stint.
      stint_position: idx != null ? (idx > 0 && ev.lap <= (this.lapsAtStintStart ?? 0) ? idx : idx + 1) : null, driver_name: live.driver || null,
      // Stand genau an der Linie (aus der Erkennung); fehlt er, wie bisher.
      ve: ev.ve ?? live.ve ?? d.ve ?? null, fuel: ev.fuel ?? (live.driving ? live.fuel : d.fuel ?? live.fuel) ?? null,
      class_position: live.classPosition ?? null, damage_pct: (live.driving ? live.damagePct : d.damagePct ?? live.damagePct) ?? null,
    };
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
      pit_stop: `Stopp · ${ev.seconds?.toFixed(1).replace('.', ',')} s`, driver_change: `Fahrerwechsel ${ev.from} → ${ev.to}`,
      stop_go: `Stop-and-Go · L ${ev.lap} · bleibt im Stint`, slow_lap: `L ${ev.lap} · +${ev.lost?.toFixed(1).replace('.', ',')} s`, impact: `Kontakt · L ${ev.lap}`,
    }[ev.type];
    if (!text) return;
    // Lap wie im Spiel (die gerade gefahrene). Box-Ereignisse tragen die abgeschlossenen Laps (mTotalLaps), daher +1.
    const lap = ['pit_in', 'pit_out', 'pit_stop'].includes(ev.type) && ev.lap != null ? ev.lap + 1 : ev.lap ?? live.laps + 1;
    this.feed.unshift({ at: Date.now(), type: ev.type, text, lap });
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
    // Nach einem Stopp früher/später als geplant: für 15 min anbieten, den Rest neu zu rechnen.
    const dev = this.stintDev;
    if (dev && dev.at !== this.dismissedDevAt && Date.now() - dev.at < 15 * 60000) {
      this.hint = { kind: 'stint', ...dev };
      return;
    }
    const planned = this.plannedLap();
    const threshold = this.settings.get('replanThreshold') ?? 1.0;
    const again = this.settings.get('replanAgain') ?? 1.0;
    const lastIncident = this.feed.find(f => (f.type === 'slow_lap' || f.type === 'impact') && Date.now() - f.at < 5 * 60000);
    if (lastIncident && lastIncident.at !== this.dismissedIncidentAt) {
      this.hint = { kind: 'incident', text: lastIncident.text, lap: lastIncident.lap, at: lastIncident.at };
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
    const rows = (this.sync.laps || []).filter(l => l.lap > (this.lapsAtStintStart ?? 0) && normalLap(l)).slice(-n);
    if (rows.length >= Math.min(3, n)) return Math.round(rows.reduce((a, l) => a + Number(l.lap_time), 0) / rows.length * 1000) / 1000;
    return null;
  }

  ignoreHint() {
    if (this.hint?.kind === 'box') { this.dismissedBoxLap = this.hint.lap; this.hint = null; return; }
    if (this.hint?.kind === 'pace') this.ignoredAt = this.hint.delta;
    if (this.hint?.kind === 'incident') this.dismissedIncidentAt = this.hint.at;
    if (this.hint?.kind === 'stint') this.dismissedDevAt = this.hint.at;
    this.hint = null;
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
    const done = Math.max(0, live.laps + (live.lapFrac || 0) - (this.lapsAtStintStart ?? live.laps));
    const pitLoss = this.pitLoss(avg);
    const r = P.proposeReplan({ team, stints: list, currentIdx: this.stintIdx, timeRemainingSeconds: live.timeRemaining, avgLap: avg, lapsDoneInStint: done, spare, pitLoss });
    return { ...r, avgLap: avg, planned: this.plannedLap(), fromIdx: this.stintIdx + 1, pitLoss };
  }

  // Zeitverlust pro Stopp: Einfahrrunde + Ausfahrrunde minus zwei normale Laps (aus den aufgezeichneten Laps dieses Rennens).
  // Rennen 20.12.: 105 s und 84 s. Ohne gemessenen Stopp: die gemessene Standzeit, sonst 0.
  pitLoss(avg) {
    // Am genauesten: gemessene Boxengasse + übliche eigene Standzeit. Ganze Laps zählen einen Unfall in der Einfahrrunde mit.
    const lane = this.pits.lane(this.result.live?.slot);
    const own = this.stintsPlayable().map(s => Number(s.pit_seconds)).filter(x => x > 0);
    if (lane && own.length) return Math.round(lane + median(own));
    const laps = new Map((this.sync.laps || []).filter(l => Number(l.lap_time) > 0).map(l => [l.lap, l]));
    const loss = [];
    for (const [n, l] of laps) {
      const out = laps.get(n + 1);
      if (n > 1 && l.pit && out && out.pit && !(laps.get(n - 1)?.pit)) loss.push(Number(l.lap_time) + Number(out.lap_time) - 2 * avg);
    }
    const ok = loss.filter(x => x > 5 && x < 600);
    if (ok.length) return Math.round(ok.reduce((a, b) => a + b, 0) / ok.length);
    const stand = this.stintsPlayable().map(s => Number(s.pit_seconds)).filter(x => x > 0);
    return stand.length ? Math.round(stand.reduce((a, b) => a + b, 0) / stand.length) : 0;
  }

  async applyProposal() {
    // Erst frisch laden: Hat gerade jemand anderes im Team den Plan angepasst (zweiter Spotter),
    // nicht noch einmal darüber rechnen – sonst kommen doppelte Stints dazu.
    if (this.sync.team) await this.sync.loadTeam(this.sync.team.id);
    const other = (this.sync.planChanges || []).find(c => !c.undone_at && c.created_by !== this.sync.user?.id && this.serverNow() - new Date(c.created_at).getTime() < 3 * 60000);
    if (other) { this.hint = null; this.feed.unshift({ at: Date.now(), type: 'plan', text: 'Plan wurde gerade schon angepasst', lap: this.result.live?.laps }); return false; }
    const p = this.proposal();
    if (!p) return false;
    const dd = p.avgLap - (p.planned || p.avgLap);
    const h = this.hint;
    const reason = h?.kind === 'incident' ? `Vorfall L ${h.lap}` : h?.kind === 'stint' ? `Stint ${h.idx + 1}: ${h.actual} statt ${h.planned} L` : `Rundenzeit ${dd >= 0 ? '+' : '−'}${Math.abs(dd).toFixed(1)} s`;
    const id = await this.sync.applyPlanChange({ reason, patches: p.patches, newStints: p.newStints, lap_time: Math.round(p.avgLap * 1000) / 1000 });
    if (h?.kind === 'incident') this.dismissedIncidentAt = h.at;
    if (h?.kind === 'stint') this.dismissedDevAt = h.at;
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
    const toolbox = res.status === 'ok' && res.live ? this.safeToolbox(res.live.slot) : null;
    return {
      ...s, status: res.status, live: res.live || null, candidates: res.candidates || null,
      dbLive: s.live, feed: this.feed, hint: this.hint && this.hint.kind ? this.hint : null,
      stintIdx: this.stintIdx, currentStintId: this.stintIdx != null ? list[this.stintIdx]?.id : null,
      lapsGuess: !!this.lapsGuess, lastReplan: lastReplan(s.planChanges, this.stintIdx != null ? list[this.stintIdx] : null),
      incidentLoss: incidentLoss(s.incidents, this.sync.laps),
      cuts: res.live ? this.cutsInfo(res.live) : null,
      consumption: res.live ? this.consumption(res.live) : null,
      weather: res.live ? this.weatherView(res.live.weather) : null,
      forecast: res.live ? this.forecastView(this.serverNow()) : null,
      lapsInStint: res.live && this.lapsAtStintStart != null ? Math.max(0, Math.round((res.live.laps - this.lapsAtStintStart + (res.live.lapFrac || 0)) * 10) / 10) : null,
      starts: s.team ? P.stintStarts(s.team.raceStart, s.stints) : [],
      restOk: this.restOk, windowed: this.windowed,
      sessionKind: this.sessionKind, place: this.place, training: this.training.state(),
      finish: this.finish && this.finish.teamId === (s.team?.id || null) ? this.finish : null,
      toolbox, pit: res.status === 'ok' && res.live ? this.safePit(res.live, toolbox?.cars) : null,
    };
  }
}

// Letztes Neurechnen, das sich noch gefahrlos zurücknehmen lässt: die neueste Planänderung, und keiner
// der geänderten Stints ist schon vorbei.
function lastReplan(changes, cur) {
  const c = (changes || [])[0];
  return c && !c.undone_at && Number(c.lap_time) > 0 && cur && c.from_position != null && c.from_position >= cur.position ? c.id : null;
}

// Zeitverlust je Vorfall: Lapzeit der Vorfall-Lap minus Median der 5 normalen Laps davor (Median: eine Ausreißer-Lap verzieht nichts).
// „danach“: Median der bis zu 5 normalen Laps danach minus derselbe Bezug – bleibt ein Schaden, kostet er weiter Zeit pro Lap.
// Normale Laps: Flaggen und Cuts zählen, Ein-/Ausfahrrunde nicht. Laps mehrerer Vorfälle werden je Vorfall gezählt.
function median(a) { const s = a.slice().sort((x, y) => x - y), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; }
function incidentLoss(incidents, laps) {
  const byLap = new Map((laps || []).filter(l => Number(l.lap_time) > 0).map(l => [l.lap, l]));
  const normal = (laps || []).filter(normalLap).sort((a, b) => a.lap - b.lap);
  const out = {};
  for (const i of incidents || []) {
    const row = i.lap != null ? byLap.get(i.lap) : null;
    if (!i.id || !row || row.pit) continue;
    const before = normal.filter(l => l.lap < i.lap).slice(-5).map(l => Number(l.lap_time));
    if (before.length < 3) continue;
    const ref = median(before);
    // Nur bis zum nächsten Stopp: dort kann repariert werden.
    const nextPit = (laps || []).filter(l => l.pit && l.lap >= i.lap).reduce((m, l) => Math.min(m, l.lap), Infinity);
    const after = normal.filter(l => l.lap > i.lap && l.lap < nextPit).slice(0, 5).map(l => Number(l.lap_time));
    out[i.id] = {
      lost: Math.round((Number(row.lap_time) - ref) * 10) / 10,
      after: after.length >= 2 ? Math.round((median(after) - ref) * 10) / 10 : null,
      afterN: after.length, ref: Math.round(ref * 1000) / 1000,
    };
  }
  return out;
}

function fmtLap(t) {
  if (!(t > 0)) return '–';
  const m = Math.floor(t / 60), s = t - m * 60;
  return `${m}:${s.toFixed(3).padStart(6, '0')}`;
}

module.exports = { Engine, fmtLap, incidentLoss, lastReplan };
