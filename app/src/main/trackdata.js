'use strict';
// Allgemeingültige Streckendaten (Kurvennummern) lokal halten: die Datenbank wird höchstens
// einmal je Stunde nach den Änderungsständen gefragt und liefert nur Neues oder Geändertes.
const fs = require('fs');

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

module.exports = { create };
