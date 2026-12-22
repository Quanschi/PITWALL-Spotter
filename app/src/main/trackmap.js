// Streckenvermessung: jede Lap verbessert Mittellinie und Ränder der Strecke.
// Grundlage ist der Block `score` einer Lap. Mittellinie = Ort + pl quer zur Fahrtrichtung,
// te = Rand auf der Seite des Autos (Vorzeichen = Seite). Ergebnis je 5-m-Abschnitt als Median.
// Eigene Datei je Strecke: bleibt erhalten, auch wenn alte Laps gelöscht werden.
const STEP = 5, KEEP = 60; // je Abschnitt die neuesten Werte
const { curbHits, curbJoin } = require('../renderer/analysis');

const median = a => { const s = [...a].sort((x, y) => x - y), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const push = (list, v) => { list.push(Math.round(v * 100) / 100); if (list.length > KEEP) list.shift(); };

function addLap(model = {}, score) {
  const { d, x, z, pl, te, pit } = score;
  // Out- und In-Laps gar nicht: in Boxenausfahrt und -einfahrt misst LMU gegen die Boxengasse, auch wenn „pit“ schon aus ist
  if (pit?.some(Boolean)) return model;
  for (let i = 1; i < d.length - 1; i++) {
    const dx = x[i + 1] - x[i - 1], dz = z[i + 1] - z[i - 1], h = Math.hypot(dx, dz);
    // Stillstand, Sprünge (Zurücksetzen) und Unsinnswerte nicht vermessen
    if (d[i] < 0 || h < 2 || h > 60 || pl[i] == null || te[i] == null || Math.abs(te[i]) > 25) continue;
    const tx = dx / h, tz = dz / h, k = Math.round(d[i] / STEP), along = k * STEP - d[i];
    const b = model[k] || (model[k] = { x: [], z: [], l: [], r: [] });
    push(b.x, x[i] - pl[i] * tz + tx * along);
    push(b.z, z[i] + pl[i] * tx + tz * along);
    if (te[i]) push(te[i] > 0 ? b.l : b.r, Math.abs(te[i]));
  }
  return model;
}

// Curbs aus den Rädern einer Lap ergänzen (Analysis.curbHits). Die Mitte muss schon vermessen sein.
function addCurbs(model, channels) {
  const mid = k => model[k] ? [median(model[k].x), median(model[k].z)] : null;
  for (const [k, c] of Object.entries(curbHits(channels, mid))) model[k].c = curbJoin(model[k].c, c);
  return model;
}

// [{ d, x, z, l, r, c }] entlang der Strecke; l/r = Rand auf der Seite mit te > 0 / te < 0, null = noch nie dort gefahren.
// c = Curbs [l von, l bis, r von, r bis], nur wo ein Rad darauf stand
const outline = model => Object.keys(model).map(Number).sort((a, b) => a - b).map(k => {
  const b = model[k];
  return { d: k * STEP, x: median(b.x), z: median(b.z), l: b.l.length ? median(b.l) : null, r: b.r.length ? median(b.r) : null, ...(b.c && { c: b.c }) };
});

// Gemeinsames Modell (Datenbank): nur das Ergebnis je Abschnitt { d: [x, z, l, r, n, nl, nr, c?] },
// jede weitere Lap zählt als ein Wert im laufenden Mittel (höchstens WEIGHT alte Werte, damit Umbauten nachziehen).
const WEIGHT = 30;
function merge(bins = {}, score, channels) {
  const out = { ...bins };
  for (const p of outline(addLap({}, score))) {
    let [x, z, l, r, n, nl, nr, c] = out[p.d] || [0, 0, null, null, 0, 0, 0];
    const mean = (old, count, v) => Math.round((v == null ? old : old == null ? v : old + (v - old) / (Math.min(count, WEIGHT) + 1)) * 100) / 100;
    out[p.d] = [mean(x, n, p.x), mean(z, n, p.z), p.l == null ? l : mean(l, nl, p.l), p.r == null ? r : mean(r, nr, p.r), n + 1, nl + (p.l != null), nr + (p.r != null), ...(c ? [c] : [])];
  }
  if (channels) for (const [k, c] of Object.entries(curbHits(channels, k => out[k * STEP] || null))) out[k * STEP][7] = curbJoin(out[k * STEP][7], c);
  return out;
}

module.exports = { addLap, addCurbs, outline, merge };
