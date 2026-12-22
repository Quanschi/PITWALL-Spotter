'use strict';
// Jede gefahrene Lap verbessert die gemeinsame Strecke, ohne die Datenbank zu belasten: Laps werden lokal je
// Strecke zusammengerechnet (beitrag-<Strecke>.json). flush() lädt nur hoch, was die gemeinsame Strecke wirklich
// verbessert; verglichen wird zuerst mit dem zuletzt gesehenen Stand, ohne die Datenbank zu fragen.
const fs = require('fs'), path = require('path');
const { merge, combine, better, fromModel } = require('./trackmap');

function create({ dir, sync, model, tracks = () => [], log = () => {} }) {
  const file = track => path.join(dir, 'beitrag-' + String(track).replace(/[^\p{L}\p{N}]+/gu, '-') + '.json');
  const save = o => { fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(file(o.track), JSON.stringify(o)); };
  // Beim ersten Mal zählt alles mit, was hier schon vermessen ist.
  const first = track => { const bins = fromModel(model(track)); return { track, laps: Object.keys(bins).length ? 1 : 0, bins, seen: null }; };
  const load = track => { try { const o = JSON.parse(fs.readFileSync(file(track), 'utf8')); return o.track === track && o.bins ? o : null; } catch { return null; } };

  // Nach jeder Lap, sobald sie im eigenen Modell steckt.
  function add(track, score, channels) {
    if (!score?.d?.length || score.pit?.some(Boolean)) return;
    const o = load(track);
    save(o ? { ...o, laps: o.laps + 1, bins: merge(o.bins, score, channels) } : first(track));
  }

  let running = null;
  async function flushAll() {
    for (const track of new Set(tracks())) if (!load(track)) save(first(track));
    let files = []; try { files = fs.readdirSync(dir).filter(f => /^beitrag-.*\.json$/.test(f)); } catch {}
    for (const f of files) {
      let o; try { o = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')); } catch { continue; }
      if (!o.laps || o.seen && !better(o.seen, o.bins)) continue;
      try {
        let sent = false;
        const seen = await sync.improveTrack(o.track, bins => (sent = better(bins || {}, o.bins)) ? combine(bins || {}, o.bins) : null, o.laps);
        if (!seen) continue; // nicht angemeldet
        // Was während des Hochladens dazukam, bleibt für das nächste Mal
        const cur = load(o.track) || o, same = cur.laps === o.laps;
        save(!sent ? { ...cur, seen } : same ? { track: o.track, laps: 0, bins: {}, seen } : { ...cur, laps: cur.laps - o.laps, seen });
        if (sent) log('strecke verbessert', o.track, o.laps + ' Laps');
      } catch (e) { log('strecke hochladen', e.message); }
    }
  }
  const flush = () => (running ??= flushAll().finally(() => { running = null; }));

  return { add, flush };
}

module.exports = { create };
