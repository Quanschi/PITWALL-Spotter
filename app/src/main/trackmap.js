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

// Eigenes Modell im Format des gemeinsamen
const fromModel = model => Object.fromEntries(outline(model).map(p => { const b = model[p.d / STEP]; return [p.d, [p.x, p.z, p.l, p.r, b.x.length, b.l.length, b.r.length, ...(p.c ? [p.c] : [])]]; }));

// Zwei gemeinsame Modelle zusammenrechnen, jedes zählt mit höchstens WEIGHT Laps.
function combine(a, b) {
  const out = { ...a };
  const mean = (x, n, y, m) => x == null || !n ? y ?? x : y == null || !m ? x : Math.round((x * Math.min(n, WEIGHT) + y * Math.min(m, WEIGHT)) / (Math.min(n, WEIGHT) + Math.min(m, WEIGHT)) * 100) / 100;
  for (const [k, q] of Object.entries(b)) {
    const p = out[k];
    if (!p) { out[k] = q; continue; }
    const c = curbJoin(p[7], q[7]);
    out[k] = [mean(p[0], p[4], q[0], q[4]), mean(p[1], p[4], q[1], q[4]), mean(p[2], p[5], q[2], q[5]), mean(p[3], p[6], q[3], q[6]), p[4] + q[4], p[5] + q[5], p[6] + q[6], ...(c ? [c] : [])];
  }
  return out;
}

// Macht b die Strecke a wirklich besser? Ja, wenn mindestens 3 Abschnitte neu sind, einen Rand dazubekommen, einen neuen oder
// mehr als 10 cm größeren Curb haben oder inzwischen woanders liegen (Umbau) – oder ein Zehntel noch zu selten vermessen ist.
const CURB_GAIN = 0.1, MOVED = 0.5, SURE = 5, ENOUGH = 10;
function better(a, b) {
  let n = 0, thin = 0;
  for (const [k, q] of Object.entries(b)) {
    const p = a[k], c = p?.[7], e = q[7];
    if (!p || p[2] == null && q[2] != null || p[3] == null && q[3] != null
      || e?.some((v, i) => v != null && (c?.[i] == null || (i % 2 ? v - c[i] : c[i] - v) > CURB_GAIN))
      || q[4] >= SURE && Math.hypot(p[0] - q[0], p[1] - q[1]) > MOVED) n++;
    else if (p[4] < ENOUGH) thin++;
  }
  return n >= 3 || thin > 0 && thin >= Object.keys(b).length / 10;
}

module.exports = { addLap, addCurbs, outline, merge, fromModel, combine, better };
