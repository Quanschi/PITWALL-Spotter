'use strict';
// Verbindet Aufzeichnung und Trainings-Overlay: wählt die Vergleichsrunde, füttert den Coach
// mit jedem Messwert und meldet höchstens SEND_MS-weise, was anzuzeigen ist (neue Ansage sofort).
const { Coach, OPTIONS } = require('./coach');
const A = require('../renderer/analysis');
const lapview = require('./lapview');

const SEND_MS = 40, EVAL_MS = 12000, TEAM_MS = 10 * 60000, RETRY_MS = 60000;
const carOf = l => l.model || l.vehicle;

class CoachLive {
  constructor({ training, sync, settings, turns, send, log = () => {} }) {
    Object.assign(this, { training, sync, settings, turns, send, log });
    this.coach = new Coach();
    this.key = null; this.ref = null; this.loading = false; this.team = {}; this.sentAt = 0; this.sentKind = null; this.evalAt = 0; this.lap = null; this.failed = {};
    training.onFrame = f => this.onFrame(f);
    training.onLap = (meta, channels) => this.onLap(meta, channels);
  }

  // Welche Runde? Ohne passende Wahl (andere Strecke, gelöscht, offline) zählt die eigene beste.
  choose(track, car) {
    const own = this.training.laps.filter(l => l.valid && l.track === track && carOf(l) === car && !this.failed['L:' + l.id]);
    const best = [...own].sort((a, b) => a.time - b.time)[0], mine = (l, name) => l && { key: 'L:' + l.id, name, time: l.time };
    const ok = r => r && !(this.failed[r.key] > Date.now() - RETRY_MS) ? r : null;
    const how = this.settings.get('trainRef'), p = this.settings.get('trainRefLap');
    if (how === 'pick' && p?.track === track && ok(p)) return { key: p.key, name: p.name, time: p.time };
    if (how === 'last' && own.length) return mine(own.at(-1), 'Letzte');
    if (how === 'team') {
      const k = track + '|' + car, t = this.team[k];
      if (!t || Date.now() - t.at > TEAM_MS) {
        this.team[k] = { at: Date.now(), lap: t?.lap || null };
        Promise.resolve(this.sync.fastestLap(track, car)).then(l => { if (l) this.team[k].lap = { key: 'T:' + l.file_path, name: l.driver_name || 'Team', time: Number(l.lap_time) }; else if (l === null) this.team[k].at = Date.now() - TEAM_MS + RETRY_MS; }).catch(() => {});
      }
      if (ok(t?.lap)) return t.lap;
    }
    return mine(best, 'Beste') || null;
  }

  async load(want, track) {
    this.loading = true;
    try {
      const [kind, id] = [want.key.slice(0, 1), want.key.slice(2)];
      const gz = kind === 'L' ? this.training.read(id)?.gz : await this.sync.fetchLap(id);
      const lap = gz && lapview.view(gz), rows = await this.turns();
      if (!lap || !this.coach.setRef(lap, want.name, A.turnDef(rows, track, lap.trackLen))) throw new Error('Vergleichsrunde unbrauchbar');
      this.ref = { name: want.name, time: lap.time };
    } catch (e) { this.log('coach', e.message); this.failed[want.key] = Date.now(); this.coach.clear(); this.ref = null; this.key = null; }
    this.loading = false;
  }

  onFrame(f) {
    const now = Date.now(), s = this.settings;
    if (!this.loading && now - (this.checkedAt || 0) > 500) {
      this.checkedAt = now;
      const want = this.choose(f.track, f.car);
      if ((want?.key || null) !== this.key) { this.key = want?.key || null; this.coach.clear(); this.ref = null; if (want) this.load(want, f.track); }
    }
    const opts = { ...OPTIONS, ...s.get('coach') };
    const view = this.loading ? null : this.coach.frame(f, opts);
    if (this.lap && now - this.evalAt > EVAL_MS) this.lap = null;
    const kind = view ? view.kind + view.zone : null;
    if (kind === this.sentKind && now - this.sentAt < SEND_MS) return;
    this.sentAt = now; this.sentKind = kind;
    this.send({ ref: this.ref, view, lap: opts.lap ? this.lap : null });
  }

  onLap(meta, channels) {
    if (!meta.valid && meta.reason !== 'Track Limits') return;
    const e = this.loading ? null : this.coach.evaluate(meta.time, channels);
    if (e) { this.lap = { ...e, name: this.ref?.name, ref: this.ref?.time, invalid: !meta.valid }; this.evalAt = Date.now(); }
  }
}

module.exports = { CoachLive };
