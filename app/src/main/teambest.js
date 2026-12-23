'use strict';
// Neue Bestzeiten: eigene mit dem Team teilen (aus | nachfragen | immer) und Hinweis, wenn jemand aus dem Team
// schneller war. Vergleichbar ist nur gleiche Strecke, gleiches Auto und gleiches Wetter (nass oder trocken).
// Datenbank: eine kleine Abfrage alle POLL_MS, geteilt wird erst, wenn man nicht mehr fährt (nur die beste Runde).
const fs = require('fs');

const POLL_MS = 5 * 60000, RETRY_MS = 60000, MAX_HINTS = 20, MAX_TRIES = 5, WET = 0.1;
const carOf = l => l.model || l.vehicle;
const wet = l => Number(l.wetness) > WET; // unbekannt zählt als trocken
const keyOf = l => [l.track, carOf(l), wet(l) ? 'nass' : 'trocken'].join('|');

class TeamBest {
  constructor({ training, sync, settings, file, share, unshare, onChange = () => {}, log = () => {} }) {
    Object.assign(this, { training, sync, settings, file, share, unshare, onChange, log });
    this.pending = new Map(); this.asks = new Map(); this.done = null;
    this.tries = new Map(); // Runde -> Fehlversuche beim Teilen
    this.busy = false; this.retryAt = 0; this.polledAt = 0;
    this.seen = null; this.hints = [];
    try { const d = JSON.parse(fs.readFileSync(file, 'utf8')); this.seen = d.seen || null; this.hints = d.hints || []; this.pending = new Map(d.pending || []); } catch {} // offene Bestzeiten überstehen einen Neustart
  }

  save() { try { fs.writeFileSync(this.file, JSON.stringify({ seen: this.seen, hints: this.hints, pending: [...this.pending] })); } catch (e) { this.log('teambest', e.message); } }
  mine(key) { return this.training.laps.filter(l => l.valid && keyOf(l) === key).sort((a, b) => a.time - b.time)[0] || null; }

  // Runde fertig: nur vormerken, eine noch schnellere ersetzt sie.
  onLap(meta) {
    if (!meta.valid || (this.settings.get('shareBest') || 'off') === 'off') return;
    const key = keyOf(meta);
    if (this.mine(key)?.id === meta.id) { this.pending.set(key, meta.id); this.save(); }
  }

  // Regelmäßig gerufen. status 'rec' = fährt gerade.
  async tick({ status, kind }, now = Date.now()) {
    if (this.busy || !this.sync.user || kind === 'race' || kind === 'quali') return;
    this.busy = true;
    try {
      if (this.pending.size && status !== 'rec' && now >= this.retryAt) await this.flush(now);
      if (this.settings.get('teamHint') !== 'off' && now - this.polledAt >= POLL_MS) { this.polledAt = now; await this.poll(); }
    } catch (e) { this.log('teambest', e.message); }
    this.busy = false;
  }

  async flush(now) {
    for (const [key, id] of [...this.pending]) {
      const how = this.settings.get('shareBest'), lap = this.training.laps.find(l => l.id === id);
      const drop = () => { if (this.pending.get(key) === id) { this.pending.delete(key); this.save(); } };
      if (!lap || lap.shared || how === 'off') { drop(); continue; }
      const own = await this.sync.sharedLaps(lap.track, carOf(lap), true);
      if (!own) { this.retryAt = now + RETRY_MS; return; } // offline
      const old = own.filter(l => wet(l) === wet(lap)).map(l => Number(l.lap_time)).sort((a, b) => a - b)[0] || null;
      if (old && old <= lap.time) { drop(); continue; }
      if (how === 'always') {
        const r = await this.shareNow(id, !!this.settings.get('shareBestSetup'));
        // Eine Runde, die sich nicht teilen lässt (z. B. Datei weg), darf die anderen nicht aufhalten.
        if (!r.ok) {
          const n = (this.tries.get(id) || 0) + 1; this.tries.set(id, n); this.retryAt = now + RETRY_MS;
          this.log('teambest', `Teilen, Versuch ${n}: ${r.error}`);
          if (n < MAX_TRIES) continue;
        }
      } else { this.asks.set(key, { id, old }); this.onChange(); }
      drop();
    }
  }

  async shareNow(id, setup) {
    const lap = this.training.laps.find(l => l.id === id);
    if (!lap) return { ok: false, error: 'Runde fehlt' };
    const before = new Map(this.training.laps.filter(l => l.shared).map(l => [l.id, !!l.sharedSetup]));
    const r = await this.share(id, setup && !!lap.hasSetup).catch(e => ({ ok: false, error: e.message }));
    if (r.ok) {
      this.asks.delete(keyOf(lap));
      this.done = { id, time: lap.time, setup: setup && !!lap.hasSetup, replaced: (r.replaced || []).map(x => ({ id: x, setup: before.get(x) || false })) };
      this.onChange();
    }
    return r;
  }

  // Zurückziehen und die dabei ersetzte Runde wieder teilen, soweit sie noch auf diesem PC liegt.
  async undo() {
    const d = this.done;
    if (!d) return { ok: false };
    const r = await this.unshare(d.id);
    if (!r.ok) return r;
    this.done = null;
    for (const o of d.replaced) if (this.training.laps.some(l => l.id === o.id)) { const s = await this.share(o.id, o.setup); if (!s.ok) this.log('teambest', s.error); }
    this.onChange();
    return { ok: true };
  }

  decline(id) { for (const [k, a] of this.asks) if (a.id === id) this.asks.delete(k); this.onChange(); }
  closeDone() { this.done = null; this.onChange(); }
  closeHint(path) { this.hints = this.hints.filter(h => h.path !== path); this.save(); this.onChange(); }

  // Vom Fahrer zurückgezogene Runden: Hinweis weg. paths = alle geteilten Runden.
  keepHints(paths) { const n = this.hints.length; this.hints = this.hints.filter(h => paths.has(h.path)); if (this.hints.length !== n) { this.save(); this.onChange(); } }

  again() { this.polledAt -= POLL_MS - RETRY_MS; }

  async poll() {
    if (!this.seen) { const at = await this.sync.lastShared(); if (at == null) return this.again(); this.seen = at || new Date(0).toISOString(); return this.save(); }
    const rows = await this.sync.teamLapsSince(this.seen);
    if (!rows) return this.again();
    if (!rows.length) return;
    const groups = new Map(rows.filter(r => this.mine(keyOf(r))).map(r => [keyOf(r), r]));
    const found = [];
    for (const [key, r] of groups) {
      const all = await this.sync.sharedLaps(r.track, r.vehicle, false);
      if (!all) return this.again();
      const best = all.find(l => wet(l) === wet(r));
      if (best && rows.some(x => x.id === best.id) && Number(best.lap_time) < this.mine(key).time) found.push({ key, path: best.file_path, name: best.driver_name || 'Team', track: r.track, car: r.vehicle, wet: wet(r), time: Number(best.lap_time), at: Date.parse(best.driven_at) });
    }
    this.seen = rows.at(-1).created_at;
    this.hints = [...found, ...this.hints.filter(h => !found.some(f => f.key === h.key))].slice(0, MAX_HINTS);
    this.save();
    if (found.length) this.onChange();
  }

  // Noch gültige Hinweise mit der eigenen Bestzeit; wer inzwischen schneller war, sieht keinen mehr.
  open() {
    if (this.settings.get('teamHint') === 'off') return [];
    return this.hints.map(h => ({ ...h, mine: this.mine(h.key) })).filter(h => h.mine && h.mine.time > h.time).map(h => ({ ...h, mine: h.mine.time, mineId: h.mine.id }));
  }

  state() {
    const lap = id => this.training.laps.find(l => l.id === id);
    return {
      hints: this.open(), done: this.done,
      asks: this.settings.get('shareBest') === 'off' ? [] : [...this.asks.values()].filter(a => lap(a.id) && !lap(a.id).shared).map(a => { const l = lap(a.id); return { id: a.id, old: a.old, time: l.time, track: l.track, car: carOf(l), wet: wet(l), hasSetup: !!l.hasSetup }; }),
    };
  }

  // Hinweis im Spiel: einmal je Team-Bestzeit, nur zur Strecke und zum Auto, in dem man gerade sitzt.
  takeGame(track, car) {
    if (this.settings.get('teamHint') !== 'game') return null;
    const h = this.open().find(x => !x.shown && x.track === track && x.car === car);
    if (!h) return null;
    this.hints.find(x => x.path === h.path).shown = true; this.save();
    return { name: h.name, time: h.time, gap: h.mine - h.time };
  }
}

module.exports = { TeamBest, POLL_MS };
