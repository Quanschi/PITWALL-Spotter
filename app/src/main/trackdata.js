'use strict';
// Allgemeingültige Streckendaten (Kurvennummern) lokal halten: die Datenbank wird höchstens
// einmal je Stunde nach den Änderungsständen gefragt und liefert nur Neues oder Geändertes.
const fs = require('fs');
const { curbJoin } = require('../renderer/analysis');

const CHECK_MS = 3600e3;
const WAIT_MS = 1500; // länger wartet die Ansicht nicht, der Rest kommt beim nächsten Öffnen
const key = r => `${r.track}|${Number(r.length_m)}`;

function create(file, sync, now = Date.now) {
  let rows = null, checked = 0, running = null;
  const load = () => { try { const x = JSON.parse(fs.readFileSync(file, 'utf8')); return Array.isArray(x) ? x : []; } catch { return []; } };

  async function refresh() {
    const stamps = await sync.trackTurnStamps();
    if (!stamps) return;
    const have = new Map(rows.map(r => [key(r), r]));
    const stale = stamps.filter(s => have.get(key(s))?.updated_at !== s.updated_at);
    if (stale.length) {
      const fresh = await sync.trackTurns(stale.map(s => s.track));
      if (!fresh) return;
      for (const r of fresh) have.set(key(r), r);
    }
    const next = stamps.map(s => have.get(key(s))).filter(Boolean); // gelöschte Strecken fallen weg
    if (stale.length || next.length !== rows.length) { try { fs.writeFileSync(file, JSON.stringify(next)); } catch {} }
    rows = next;
    checked = now();
  }

  return async function turns() {
    rows ??= load();
    if (now() - checked >= CHECK_MS) {
      running ??= refresh().catch(() => {}).finally(() => { running = null; });
      let timer;
      await Promise.race([running, new Promise(res => { timer = setTimeout(res, WAIT_MS); })]);
      clearTimeout(timer);
    }
    return rows;
  };
}

// Vermessene Strecke für die Karte: gemeinsames Modell (lokal gespeichert, höchstens stündlich gefragt),
// sonst die eigene Vermessung. Ergebnis wie trackmap.outline: [{ d, x, z, l, r }].
const num = v => v == null || Number.isFinite(v);
const curb = c => Array.isArray(c) && c.length === 4 && c.every(num) ? { c } : null;
function createOutline(file, sync, own, now = Date.now) {
  let all = null;
  const checked = {};
  return async function outline(track) {
    if (!all) { try { all = JSON.parse(fs.readFileSync(file, 'utf8')) || {}; } catch { all = {}; } }
    if (!(now() - checked[track] < CHECK_MS)) {
      const job = Promise.resolve(sync.trackBins(track, all[track]?.laps || 0)).then(r => {
        if (r === null) return; // offline oder nichts Neues
        const points = Object.entries(r.bins || {}).map(([d, b]) => ({ d: +d, x: b[0], z: b[1], l: b[2], r: b[3], ...curb(b[7]) })).filter(p => Number.isFinite(p.d) && Number.isFinite(p.x) && Number.isFinite(p.z) && num(p.l) && num(p.r)).sort((a, b) => a.d - b.d);
        all[track] = { laps: r.laps, points };
        try { fs.writeFileSync(file, JSON.stringify(all)); } catch {}
      }).catch(() => {});
      checked[track] = now();
      let timer;
      await Promise.race([job, new Promise(res => { timer = setTimeout(res, WAIT_MS); })]);
      clearTimeout(timer);
    }
    const mine = own(track), shared = all[track]?.points || [];
    if (shared.length < mine.length) return mine;
    // Curbs, die nur in den eigenen Laps vorkamen, ergänzen die gemeinsamen
    const curbs = new Map(mine.filter(p => p.c).map(p => [p.d, p.c]));
    return curbs.size ? shared.map(p => curbs.has(p.d) ? { ...p, c: curbJoin(p.c, curbs.get(p.d)) } : p) : shared;
  };
}

module.exports = { create, createOutline };
