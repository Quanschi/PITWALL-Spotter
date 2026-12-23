// Rechenkern der Trainingsanalyse: reine Funktionen auf den Kanälen einer Runde
// (t Zeit seit Rundenbeginn, d Runden-Meter, x/z Ort, v km/h, g Gas, b Bremse, s Lenkung).
// Läuft im Fenster (window.Analysis) und in den Tests (require).
(function () {
  const BRAKE_ON = 0.1, BRAKE_MERGE_S = 0.3, THROTTLE_ON = 0.2;
  const CORNER_DROP = 12; // km/h: so viel muss das Tempo vor und nach einem Scheitel höher sein
  const NEAR_M = 1;       // gleiche Linie / Apex getroffen

  // Kartenpunkt. LMU-Koordinaten sind gespiegelt: nur mit -x geht eine Rechtskurve nach rechts.
  const point = (x, z) => [-x, z];

  // Nur Messwerte mit streng wachsenden Runden-Metern (Stillstand, Zurückrollen fallen weg).
  function track(c) {
    const i = [];
    let last = -Infinity;
    for (let k = 0; k < c.d.length; k++) if (c.d[k] >= 0 && c.d[k] > last) { i.push(k); last = c.d[k]; }
    return Object.fromEntries(Object.keys(c).filter(k => c[k].length === c.d.length).map(k => [k, i.map(n => c[k][n])]));
  }

  // Wert eines Kanals an Runden-Meter m (linear), außerhalb der Runde der Randwert.
  function at(c, key, m) {
    const d = c.d, v = c[key], n = d.length;
    if (!n) return null;
    if (m <= d[0]) return v[0];
    if (m >= d[n - 1]) return v[n - 1];
    let lo = 0, hi = n - 1;
    while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (d[mid] <= m) lo = mid; else hi = mid; }
    return v[lo] + (v[hi] - v[lo]) * (m - d[lo]) / (d[hi] - d[lo]);
  }

  // Zeit an Runden-Meter m. Vor dem ersten Messwert zählt 0, hinter dem letzten die Rundenzeit,
  // damit der Zeitabstand am Ziel genau der Differenz der Rundenzeiten entspricht.
  function timeAt(lap, m, len) {
    const d = lap.c.d, t = lap.c.t, n = d.length;
    if (m < d[0]) return t[0] * Math.max(0, m) / (d[0] || 1);
    if (m > d[n - 1]) return len > d[n - 1] ? t[n - 1] + (lap.time - t[n - 1]) * Math.min(1, (m - d[n - 1]) / (len - d[n - 1])) : lap.time;
    return at(lap.c, 't', m);
  }

  // Zeitabstand a gegen b (positiv: a liegt zurück), in `steps` gleichen Schritten über die Runde.
  function delta(a, b, len, steps = 400) {
    return Array.from({ length: steps + 1 }, (_, i) => {
      const m = len * i / steps;
      return { d: m, dt: i === steps ? a.time - b.time : timeAt(a, m, len) - timeAt(b, m, len) };
    });
  }

  // Wo a gegen b Zeit verliert (plus) oder gewinnt (minus), alle `step` Meter von -1 bis 1, geglättet über ca. 80 m.
  // 1 = die stärksten Stellen dieser Runde; winzige Unterschiede (unter 0,04 s je 100 m) bleiben blass.
  function gainMap(a, b, len, step = 5) {
    const n = Math.max(1, Math.round(len / step)), dl = delta(a, b, len, n), W = Math.ceil(90 / step), w = Array.from({ length: 2 * W + 1 }, (_, i) => Math.exp(-(((i - W) * step / 35) ** 2) / 2));
    const raw = Array.from({ length: n }, (_, i) => (dl[i + 1].dt - dl[i].dt) / (len / n));
    // Rundum geglättet, damit Start und Ziel nahtlos anschließen
    const sum = w.reduce((x, y) => x + y), soft = r => r.map((_, i) => w.reduce((x, f, j) => x + f * r[(((i + j - W) % n) + n) % n], 0) / sum), v = soft(raw);
    const top = Math.max(0.0004, v.map(Math.abs).sort((x, y) => x - y)[Math.floor(n * 0.9)]);
    return soft(v.map(x => Math.max(-1, Math.min(1, x / top)))); // nochmal, sonst kippt die Farbe neben starken Stellen hart
  }

  // Bremsphasen: Beginn, Ende und der Punkt, an dem danach wieder Gas kommt.
  function brakes(c) {
    const out = [];
    for (let i = 0; i < c.b.length; i++) {
      if (c.b[i] <= BRAKE_ON) continue;
      let j = i, peak = c.b[i];
      while (j + 1 < c.b.length && c.b[j + 1] > BRAKE_ON) { j++; peak = Math.max(peak, c.b[j]); }
      const prev = out[out.length - 1];
      if (prev && c.t[i] - prev.endT < BRAKE_MERGE_S) { prev.end = c.d[j]; prev.endT = c.t[j]; prev.peak = Math.max(prev.peak, peak); }
      else out.push({ from: c.d[i], fromT: c.t[i], end: c.d[j], endT: c.t[j], peak });
      i = j;
    }
    for (const z of out) {
      const k = c.t.findIndex((t, i) => t >= z.endT && c.g[i] > THROTTLE_ON);
      z.gas = k < 0 ? null : c.d[k];
    }
    return out.filter(z => z.endT - z.fromT >= 0.15);
  }

  // Kurven: Tempominima, davor und danach mindestens CORNER_DROP km/h schneller.
  function corners(c) {
    const out = [];
    let hi = c.v[0] ?? 0, lo = null;
    for (let i = 0; i < c.v.length; i++) {
      const v = c.v[i];
      if (lo) {
        if (v < lo.v) lo = { v, i };
        else if (v - lo.v >= CORNER_DROP) { out.push({ n: out.length + 1, d: c.d[lo.i], v: lo.v, gear: c.n?.[lo.i] ?? null }); lo = null; hi = v; }
      } else if (v > hi) hi = v;
      else if (hi - v >= CORNER_DROP) lo = { v, i };
    }
    return out;
  }

  // Offizielle Kurven (aus der Datenbank, LMU liefert keine): passender Eintrag zu Strecke und Länge (Layout).
  function turnDef(rows, track, trackLen) {
    return (rows || []).find(r => r.track === track && (!trackLen || Math.abs(trackLen - r.length_m) <= 20)) || null;
  }

  // Apex = Übergang von der Bremse aufs Gas (nächster an m, zwischen from und to). null = dort nicht gebremst.
  const apexOf = (zones, m, from, to) => zones.map(z => z.gas).filter(g => g != null && g >= from && g <= to).sort((a, b) => Math.abs(a - m) - Math.abs(b - m))[0] ?? null;

  // Richtungsänderung der Fahrlinie von a bis b in Grad, rechts plus.
  function bend(c, a, b) {
    const head = m => Math.atan2(at(c, 'z', m + 4) - at(c, 'z', m - 4), at(c, 'x', m + 4) - at(c, 'x', m - 4));
    let w = head(a) - head(b);
    while (w > Math.PI) w -= 2 * Math.PI;
    while (w < -Math.PI) w += 2 * Math.PI;
    return w * 180 / Math.PI;
  }

  // Apex: wo das Auto dem inneren Streckenrand am nächsten kommt. Gesucht wird, solange die Linie in Richtung der Kurve
  // (offizieller Punkt m) dreht. null = keine Randdaten oder das Auto kommt innen nicht heran (Knick, reine Ausfahrt).
  function innermost(c, m, lo, hi) {
    if (!c.pl || !c.edge) return null;
    const side = Math.sign(bend(c, Math.max(lo, m - 30), Math.min(hi, m + 30))), turning = d => bend(c, d - 8, d + 8) * side > 1.5;
    let from = m, to = m;
    while (from > lo && (turning(from - 4) || turning(from - 20))) from -= 4;
    while (to < hi && (turning(to + 4) || turning(to + 20))) to += 4;
    from = Math.max(lo, from); to = Math.min(hi, to);
    let best = -1;
    for (let k = 0; k < c.d.length; k++) if (c.d[k] >= from && c.d[k] <= to && c.pl[k] * side > 0 && (best < 0 || c.edge[k] < c.edge[best])) best = k;
    // An der Grenze zur Nachbarkurve gehört die Stelle zu dieser, nicht zu m
    return best < 0 || c.d[best] - lo < 3 || hi - c.d[best] < 3 ? null : c.d[best];
  }

  // Bereich, in dem der Apex einer Kurve liegen kann: bis zum Nachbarpunkt, bei gleicher Richtung nur bis zur Mitte.
  function scope(def, i, c) {
    const T = def.turns, m = T[i][1], len = +def.length_m, dir = k => Math.sign(bend(c, T[k][1] - 30, T[k][1] + 30));
    const edge = k => T[k] ? dir(k) === dir(i) ? (T[k][1] + m) / 2 : T[k][1] : null;
    return [Math.max(edge(i - 1) ?? 0, m - 150), Math.min(edge(i + 1) ?? len, m + 150)];
  }

  // Kurven einer Runde mit Apex. Fehlen Randdaten (ältere Runden): Übergang Bremse zu Gas, sonst langsamste Stelle.
  // Kommt das Auto innen nicht heran, gilt der offizielle Kurvenpunkt.
  function turns(def, c) {
    if (!def || !c.d.length) return [];
    const zones = brakes(c);
    return def.turns.map(([n, m], i) => {
      const prev = def.turns[i - 1], next = def.turns[i + 1];
      const from = Math.max(m - 70, prev ? (prev[1] + m) / 2 : 0), to = Math.min(m + 70, next ? (m + next[1]) / 2 : +def.length_m);
      let best = -1, first = -1, last = -1;
      for (let k = 0; k < c.d.length; k++) {
        if (c.d[k] < from || c.d[k] > to) continue;
        if (first < 0) first = k;
        last = k;
        if (best < 0 || c.v[k] < c.v[best]) best = k;
      }
      if (best < 0) return null; // Runde endet vorher
      const real = c.d[best] - c.d[first] > 3 && c.d[last] - c.d[best] > 3;
      const within = c.pl ? scope(def, i, c) : null, d = within ? innermost(c, m, ...within) ?? m : apexOf(zones, m, from, to) ?? (real ? c.d[best] : m);
      return { n: String(n), d, m, within, v: at(c, 'v', d), gear: c.n ? Math.round(at(c, 'n', d)) : null };
    }).filter(Boolean);
  }

  // Seitlicher Abstand (m) von b zur Linie von a an Runden-Meter m, quer zur Fahrtrichtung von a.
  const offset = (a, b, m) => Math.abs(lateral(a, b, m));
  function lateral(a, b, m) {
    const px = at(a, 'x', m), pz = at(a, 'z', m);
    const hx = at(a, 'x', m + 3) - at(a, 'x', m - 3), hz = at(a, 'z', m + 3) - at(a, 'z', m - 3), h = Math.hypot(hx, hz) || 1;
    return (at(b, 'x', m) - px) * hz / h - (at(b, 'z', m) - pz) * hx / h;
  }

  // Wie weit liegt a an Runden-Meter m weiter innen als b (Meter, negativ = weiter außen)?
  function inside(a, b, m) {
    const dir = p => [at(b, 'x', p + 5) - at(b, 'x', p - 5), at(b, 'z', p + 5) - at(b, 'z', p - 5)];
    const [x1, z1] = dir(m - 25), [x2, z2] = dir(m + 25), [hx, hz] = dir(m);
    return lateral(b, a, m) * (Math.sign((x2 - x1) * hz - (z2 - z1) * hx) || 1);
  }

  // Grenzen je Kurve: seg = lückenlos von Mitte zu Mitte, near = Bereich fürs Ansehen (120 m davor, 100 m danach).
  function turnRanges(list, len) {
    return list.map((k, i) => {
      const a = i ? (list[i - 1].d + k.d) / 2 : 0, b = i < list.length - 1 ? (k.d + list[i + 1].d) / 2 : len;
      return { n: k.n, d: k.d, seg: [a, b], near: [Math.max(a, Math.min(k.d, k.m ?? k.d) - 120), Math.min(b, Math.max(k.d, k.m ?? k.d) + 100)], m: k.m, within: k.within };
    });
  }

  // Kurvenausgang: 100 m hinter dem Apex, höchstens bis zur nächsten Kurve. Für alle Runden dieselbe Stelle.
  const exitOf = range => Math.min(range.d + 100, range.seg[1]);

  // Was in einer Kurve zählt. Meter jeweils bis zum Apex dieser Runde (vor dem Apex positiv).
  function turnStats(lap, range, zones = brakes(lap.c)) {
    const c = lap.c, [a, b] = range.seg, mid = range.m ?? range.d, turn = apexOf(zones, mid, Math.max(a, mid - 70), Math.min(b, mid + 70));
    const inner = c.pl && range.within ? innermost(c, mid, ...range.within) ?? mid : null, at0 = inner ?? turn;
    let k = at0 == null ? -1 : c.d.findIndex(d => d >= at0);
    if (k < 0) for (let i = 0; i < c.d.length; i++) if (Math.abs(c.d[i] - range.d) <= 70 && c.d[i] >= a && c.d[i] <= b && (k < 0 || c.v[i] < c.v[k])) k = i;
    if (k < 0) return null;
    const apex = c.d[k], z = zones.filter(x => (x.from >= a - 60 || x.end >= a) && x.from < Math.max(apex, range.d)).at(-1) || null;
    let lift = null;
    if (z) { let i = c.d.findIndex(d => d >= z.from); while (i > 0 && c.g[i - 1] < 0.6) i--; lift = c.d[i]; }
    return { apex, v: c.v[k], gear: c.n ? c.n[k] : null, edge: c.edge ? c.edge[k] : null, brake: z ? apex - z.from : null, brakeAt: z ? z.from : null, peak: z ? z.peak : null, lift: lift == null ? null : apex - lift, roll: z && turn != null ? Math.max(0, turn - z.end) : null, liftAt: lift, gasAt: z ? turn : null, out: at(c, 'v', exitOf(range)) };
  }

  // Vergleich der eigenen Runde mit der Vergleichsrunde: Apex je Kurve und Anteil gleicher Linie.
  function compareLine(mine, ref, len, near = NEAR_M, list = corners(ref)) {
    const apex = list.map(k => { const m = offset(ref, mine, k.d); return { n: k.n, d: k.d, off: m, hit: m <= near }; });
    let same = 0, total = 0;
    for (let m = 0; m <= len; m += 5) { total++; if (offset(ref, mine, m) <= near) same++; }
    return { apex, same: total ? same / total : 0 };
  }

  // Runden-Meter der beiden Sektorgrenzen, null wenn LMU keine Sektorzeiten geliefert hat.
  function sectorEnds(lap) {
    if (!(lap.s1 > 0) || !(lap.s2 > 0)) return null;
    const dAt = s => { const c = lap.c, k = c.t.findIndex(t => t >= s); return k < 0 ? null : c.d[k]; };
    return [dAt(lap.s1), dAt(lap.s1 + lap.s2)];
  }

  // Konstanz in Prozent: 100 = jedes Mal dieselbe Zeit. Braucht mindestens zwei Werte.
  function consistency(times) {
    const list = times.filter(t => t > 0);
    if (list.length < 2) return null;
    const avg = list.reduce((a, b) => a + b, 0) / list.length;
    const sd = Math.sqrt(list.reduce((a, t) => a + (t - avg) ** 2, 0) / list.length);
    return { avg, sd, percent: 100 * (1 - sd / avg) };
  }

  // Wo über eine Session Zeit liegen bleibt: je Kurve der Schnitt aller Durchfahrten gegen die eigene beste.
  // laps: vorbereitete gültige Runden. Ergebnis nach Verlust sortiert, brake/apex = Schnitt minus beste Durchfahrt.
  const LOSS_BEFORE = 200, LOSS_AFTER = 100;
  function timeLoss(def, laps, len) {
    if (!def || laps.length < 2) return [];
    const mean = a => a.reduce((x, y) => x + y, 0) / a.length;
    const zones = laps.map(l => brakes(l.c)), apex = laps.map(l => turns(def, l.c));
    return def.turns.map(([n, m], i) => {
      const prev = def.turns[i - 1], next = def.turns[i + 1];
      const from = Math.max(m - LOSS_BEFORE, prev ? (prev[1] + m) / 2 : 0), to = Math.min(m + LOSS_AFTER, next ? (m + next[1]) / 2 : len);
      const pass = laps.map((l, k) => {
        const z = zones[k].filter(x => x.from >= from && x.from < m).at(-1), a = apex[k].find(x => x.n === String(n));
        return { lap: l, time: timeAt(l, to, len) - timeAt(l, from, len), brake: z ? z.from : null, v: a ? a.v : null };
      }).sort((x, y) => x.time - y.time);
      const best = pass[0], diff = key => pass.every(p => p[key] != null) ? mean(pass.map(p => p[key])) - best[key] : null;
      return { n: String(n), d: m, from, to, loss: mean(pass.map(p => p.time)) - best.time, best: best.lap, slowest: pass.at(-1).lap, brake: diff('brake'), apex: diff('v') };
    }).sort((x, y) => y.loss - x.loss);
  }

  // Gespeicherte oder geladene Runde (Meta + Kanäle) für die Anzeige vorbereiten.
  function prepare(meta, channels) {
    return { ...meta, c: track(channels) };
  }

  // ---------- Streckenränder und Curbs ----------
  // points: vermessene Strecke [{ d, x, z, l, r, c }], l/r = Abstand der Ränder zur Mitte, c siehe curbHits.
  // Ränder je Punkt; einzelne Messfehler dürfen keine Zacken geben: erst Median, dann Mittelwert über die Nachbarn.
  function edges(points) {
    const n = points.length, clip = v => Math.max(3, Math.min(14, v));
    const half = (i, k) => { for (let j = 0; j < 12; j++) { const v = points[(i + j) % n][k] ?? points[(i - j + n) % n][k]; if (v != null) return clip(v); } return 6; };
    const near = (a, i, w) => Array.from({ length: 2 * w + 1 }, (_, j) => a[(i + j - w + n) % n]);
    const smooth = k => { const raw = points.map((_, i) => half(i, k)), med = raw.map((_, i) => near(raw, i, 5).sort((x, y) => x - y)[5]); return med.map((_, i) => near(med, i, 4).reduce((x, y) => x + y, 0) / 9); };
    return { l: smooth('l'), r: smooth('r') };
  }

  // Wo stand ein Rad auf einem Curb? Je 5-m-Abschnitt der kleinste und größte Abstand zur Streckenmitte:
  // LMU meldet hohe Curbs als Untergrund 5 (RMBLRAZOR), flache als 6 (RMBLFLAT, geprüft in Monza und Indianapolis).
  // { Abschnitt: [l von, l bis, r von, r bis] } (l/r wie die Ränder). mid(k) liefert [x, z] der Mitte bei 5 · k m.
  const CURBS = [5, 6], BIN = 5, WHEEL_AT = { FL: [1.35, -0.82], FR: [1.35, 0.82], RL: [-1.45, -0.82], RR: [-1.45, 0.82] };
  function curbHits(c, mid) {
    const out = {}, n = c.d ? c.d.length : 0;
    const beside = (k, s) => mid(k + s) || mid(k + 2 * s) || mid(k + 3 * s); // einzelne Abschnitte können fehlen
    for (const w of Object.keys(WHEEL_AT)) {
      const s = c['surf' + w], [ahead, right] = WHEEL_AT[w];
      if (!s || s.length !== n) continue;
      for (let i = 1; i < n - 1; i++) {
        if (!CURBS.includes(s[i])) continue;
        let a = i, b = i;
        while (a > 0 && i - a < 40 && Math.hypot(c.x[i] - c.x[a], c.z[i] - c.z[a]) < 1) a--;
        while (b < n - 1 && b - i < 40 && Math.hypot(c.x[i] - c.x[b], c.z[i] - c.z[b]) < 1) b++;
        const dx = c.x[b] - c.x[a], dz = c.z[b] - c.z[a], h = Math.hypot(dx, dz);
        if (h < 0.5 || h > 12) continue; // steht oder wurde zurückgesetzt
        const x = c.x[i] + (dx * ahead + dz * right) / h, z = c.z[i] + (dz * ahead - dx * right) / h;
        let best = null;
        for (let k = Math.round(c.d[i] / BIN) - 2, e = k + 4; k <= e; k++) { const m = mid(k), q = m && Math.hypot(x - m[0], z - m[1]); if (m && (!best || q < best.q)) best = { k, q, m }; }
        const p = best && beside(best.k, -1), q = best && beside(best.k, 1);
        if (!p || !q) continue;
        const tx = q[0] - p[0], tz = q[1] - p[1], off = ((x - best.m[0]) * tz - (z - best.m[1]) * tx) / Math.hypot(tx, tz), m = Math.round(Math.abs(off) * 100) / 100;
        if (m < 2 || m > 18) continue;
        out[best.k] = curbJoin(out[best.k], off > 0 ? [m, m, null, null] : [null, null, m, m]);
      }
    }
    return out;
  }
  function curbJoin(a, b) {
    if (!a || !b) return a || b || null;
    return [0, 1, 2, 3].map(i => a[i] == null ? b[i] : b[i] == null ? a[i] : i % 2 ? Math.max(a[i], b[i]) : Math.min(a[i], b[i]));
  }

  // Aus den befahrenen Stellen ganze Curbs schätzen: Lücken bis 15 m schließen, innen am Streckenrand,
  // außen die weiteste Stelle in der Nähe (0,8 bis 3 m breit). Ergebnis: [{ side: 'l'|'r', p: [[d, innen, außen], …] }]
  function curbShapes(points, edge = edges(points)) {
    const out = [], n = points.length;
    for (const [side, o] of [['l', 0], ['r', 2]]) {
      const hit = points.map((p, i) => p.c && p.c[o + 1] != null ? p.c[o + 1] - edge[side][i] : null);
      for (let i = 0; i < n; i++) {
        if (hit[i] == null) continue;
        let end = i;
        for (let j = i + 1; j < n && points[j].d - points[end].d <= 15; j++) if (hit[j] != null) end = j;
        const wide = [];
        for (let j = i; j <= end; j++) { let w = 0; for (let k = Math.max(i, j - 4); k <= Math.min(end, j + 4); k++) if (hit[k] != null) w = Math.max(w, hit[k]); wide.push(Math.max(0.8, Math.min(3, w + 0.15))); }
        const p = wide.map((_, j) => { const near = wide.slice(Math.max(0, j - 1), j + 2), e = edge[side][i + j]; return [points[i + j].d, e, e + near.reduce((x, y) => x + y, 0) / near.length]; });
        const cap = (q, d) => [d, q[1], q[1] + 0.3]; // läuft an beiden Enden schmal aus
        out.push({ side, p: [cap(p[0], p[0][0] - 2.5), ...p, cap(p.at(-1), p.at(-1)[0] + 2.5)] });
        i = end;
      }
    }
    return out;
  }

  const api = { edges, curbHits, curbJoin, curbShapes, point, track, at, timeAt, delta, gainMap, brakes, corners, turnDef, turns, innermost, apexOf, offset, inside, turnRanges, exitOf, turnStats, compareLine, sectorEnds, consistency, timeLoss, prepare };
  if (typeof module !== 'undefined') module.exports = api; else window.Analysis = api;
})();
