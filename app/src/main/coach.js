'use strict';
// Trainings-Overlay: vergleicht das eigene Auto live mit einer Vergleichsrunde.
// Reine Rechnung ohne Fenster: frame() liefert, was gerade anzuzeigen ist, evaluate() die Auswertung nach der Runde.
const A = require('../renderer/analysis');

const COUNTDOWN_M = 200;   // ab hier zählt der Bremspunkt herunter
const GAS_SHOW_M = 60;     // so lange bleibt „GAS“ stehen
const FEEDBACK_S = 4;      // so lange die Rückmeldung nach der Kurve
const NAME_M = 130;        // so weit darf der Scheitel vom offiziellen Kurvenpunkt weg sein
const SEARCH_M = 40, OFF_LINE_M = 20; // Suche entlang der Linie, größter Abstand quer dazu
const OPTIONS = { brakes: true, curve: true, meters: true, gas: true, tempo: true, feedback: true, lap: true };

const gearAt = (c, k) => { for (let i = k; i < Math.min(c.n?.length || 0, k + 40); i++) if (c.n[i]) return c.n[i]; return null; }; // beim Schalten kurz 0

// Bremszonen der Vergleichsrunde mit Löse- und Gaspunkt, Scheitel und Kurvenname.
function zonesOf(c, def, len) {
  const list = A.brakes(c);
  return list.map((z, i) => {
    const until = Math.min(list[i + 1]?.from ?? len, (z.gas ?? z.end) + 100);
    const idx = [];
    for (let k = 0; k < c.d.length; k++) if (c.d[k] >= z.from && c.d[k] <= until) idx.push(k);
    // Apex = Übergang von der Bremse aufs Gas, sonst die langsamste Stelle
    const on = idx.find(k => c.d[k] === z.gas), apex = on ?? idx.reduce((a, k) => c.v[k] < c.v[a] ? k : a, idx[0]);
    // Lösen = nach dem letzten festen Bremsdruck (halbe Spitze)
    const firm = idx.filter(k => c.d[k] <= z.end && c.b[k] >= z.peak * 0.5).at(-1);
    const gas = z.gas != null && z.gas < until ? z.gas : z.end;
    const turn = (def?.turns || []).map(([n, m]) => [String(n), Math.abs(m - c.d[apex])]).sort((a, b) => a[1] - b[1])[0];
    return { from: z.from, release: Math.min(c.d[firm], gas), gas, apex: c.d[apex], v: c.v[apex], gear: gearAt(c, apex), name: turn && turn[1] <= NAME_M ? 'T' + turn[0] : 'Kurve' };
  });
}

// Bremse und Gas der Vergleichsrunde rund um eine Zone als SVG-Punkte (Breite 266, Höhe 40).
function curveOf(c, z) {
  const a = z.from - 100, b = Math.max(z.gas + 60, z.from + 160), X = m => (m - a) / (b - a) * 266;
  const line = key => { const p = []; for (let i = 0; i <= 66; i++) { const m = a + (b - a) * i / 66; p.push(X(m).toFixed(1) + ',' + (36 - A.at(c, key, m) * 32).toFixed(1)); } return p.join(' '); };
  return { a, b, gas: line('g'), brake: line('b') };
}

class Coach {
  constructor() { this.clear(); }
  clear() { this.ref = null; this.zones = []; this.curves = new Map(); this.reset(); }
  reset() { this.zi = null; this.near = false; this.mine = []; this.lastD = null; this.feedback = null; }

  // lap: { time, channels, trackLen } aus lapview, name = Fahrer, def = offizielle Kurven (oder null)
  setRef(lap, name, def = null) {
    this.clear();
    const c = A.track(lap.channels);
    if (c.d.length < 50) return false;
    this.len = lap.trackLen || c.d.at(-1);
    this.ref = { time: lap.time, name, c }; this.def = def;
    this.zones = zonesOf(c, def, this.len);
    return true;
  }

  // Meter bis m, über Start/Ziel hinweg
  ahead(m, d) { const x = m - d; return x < -this.len / 2 ? x + this.len : x > this.len / 2 ? x - this.len : x; }

  // Ort des Autos auf die Linie der Vergleichsrunde gelotet: genauer als LMUs Runden-Meter, die nur ca. 5-mal je Sekunde
  // kommen (der Ort kommt mit jedem Messwert). Gesucht wird nur rund um diese Meter; passt nichts, gelten sie weiter.
  locate(f) {
    const { d, x, z } = this.ref.c, n = d.length;
    if (!Number.isFinite(f.x) || !Number.isFinite(f.z) || x?.length !== n || z?.length !== n) return f.d;
    let lo = 0, hi = n - 1;
    const from = f.d - SEARCH_M;
    while (lo < hi) { const m = (lo + hi) >> 1; if (d[m] < from) lo = m + 1; else hi = m; }
    let best = f.d, dist = OFF_LINE_M ** 2;
    for (let i = Math.max(1, lo); i < n && d[i - 1] <= f.d + SEARCH_M; i++) {
      const dx = x[i] - x[i - 1], dz = z[i] - z[i - 1], q = dx * dx + dz * dz;
      if (!(q > 0) || q > 400) continue;
      const u = Math.max(0, Math.min(1, ((f.x - x[i - 1]) * dx + (f.z - z[i - 1]) * dz) / q));
      const h = (f.x - x[i - 1] - u * dx) ** 2 + (f.z - z[i - 1] - u * dz) ** 2;
      // Anfang und Ende der Aufzeichnung: davor und dahinter liegt keine Linie
      if (h < dist && !(i === 1 && u === 0) && !(i === n - 1 && u === 1)) { dist = h; best = d[i - 1] + u * (d[i] - d[i - 1]); }
    }
    return best;
  }

  // f: { d Runden-Meter, x, z Ort (optional), t Sekunden (laufende Uhr), v, g, b }. Ergebnis null ohne Vergleichsrunde.
  frame(f, opts = OPTIONS) {
    if (!this.ref || !this.zones.length || !Number.isFinite(f.d)) return null;
    f = { ...f, d: this.locate(f) };
    // Zurück in die Box oder andere Stelle: neu ansetzen
    if (this.lastD != null && Math.abs(this.ahead(f.d, this.lastD)) > 150) this.reset();
    this.lastD = f.d;
    if (this.zi == null) this.zi = this.nextZone(f.d);
    const z = this.zones[this.zi], last = this.ahead(z.gas + GAS_SHOW_M, f.d);
    // Erst in Reichweite kann eine Kurve gefahren sein (bei langen Wegen dreht sich sonst das Vorzeichen um)
    if (Math.abs(this.ahead(z.from, f.d)) <= COUNTDOWN_M) this.near = true;
    if (this.near) { this.mine.push(f); if (this.mine.length > 4000) this.mine.shift(); }
    const next = this.zones[(this.zi + 1) % this.zones.length];
    // Folgt gleich der nächste Bremspunkt, endet diese Kurve früher.
    if (this.near && (last <= 0 || (this.zones.length > 1 && this.ahead(z.gas, f.d) < 0 && this.ahead(next.from, f.d) < GAS_SHOW_M))) {
      this.feedback = this.judgeZone(z, f.t);
      this.mine = []; this.near = false; this.zi = (this.zi + 1) % this.zones.length;
      return this.frame({ ...f, x: null }, opts); // Meter sind schon genau
    }
    return this.view(z, f, opts);
  }

  nextZone(d) {
    let best = 0, dist = Infinity;
    this.zones.forEach((z, i) => { const m = ((z.from - d) % this.len + this.len) % this.len; if (m < dist) { dist = m; best = i; } });
    return best;
  }

  view(z, f, o) {
    const m = this.near ? this.ahead(z.from, f.d) : ((z.from - f.d) % this.len + this.len) % this.len, i = this.zi;
    if (!this.curves.has(i)) this.curves.set(i, curveOf(this.ref.c, z));
    const cv = this.curves.get(i), foot = [`Scheitel ${Math.round(z.v)} km/h`, z.gear ? 'Gang ' + z.gear : ''];
    const base = { zone: i, x: Math.max(1, Math.min(265, (z.from - m - cv.a) / (cv.b - cv.a) * 266)), curve: cv, foot };
    if (m > 0) {
      if (o.feedback && this.feedback && f.t - this.feedback.t < FEEDBACK_S && f.t >= this.feedback.t && m > COUNTDOWN_M / 2) return { ...base, kind: 'feedback', ...this.feedback.view };
      if (m > COUNTDOWN_M) return { ...base, kind: 'next', label: z.name, big: 'als Nächstes' };
      return o.meters ? { ...base, kind: 'count', label: z.name + ' · Bremsen in', big: Math.ceil(m / 10) * 10 + ' m', close: m <= 50 }
        : { ...base, kind: 'next', label: z.name, big: m <= 100 ? 'gleich bremsen' : 'als Nächstes', close: m <= 50 };
    }
    if (this.ahead(z.release, f.d) > 0) return { ...base, kind: 'brake', label: z.name, big: 'JETZT BREMSEN' };
    if (!o.gas) { const n = this.zones[(i + 1) % this.zones.length]; return { ...base, kind: 'next', label: n.name, big: 'als Nächstes', foot: [`Scheitel ${Math.round(n.v)} km/h`, n.gear ? 'Gang ' + n.gear : ''] }; }
    if (this.ahead(z.gas, f.d) > 0) return { ...base, kind: 'release', label: z.name, big: 'LÖSEN → GAS' };
    return { ...base, kind: 'gas', label: z.name, big: 'GAS' };
  }

  // Eigene Durchfahrt gegen die Vergleichsrunde
  judgeZone(z, t) {
    const p = this.mine;
    if (p.length < 5) return null;
    const c = { t: p.map(f => f.t), d: p.map(f => z.from - this.ahead(z.from, f.d)), g: p.map(f => f.g), b: p.map(f => f.b) };
    const b = A.brakes(c)[0], low = b?.gas != null ? p[c.d.indexOf(b.gas)].v : Math.min(...p.map(f => f.v)), far = (x, late, early, same) => Math.abs(x) < 3 ? same : Math.round(Math.abs(x)) + ' m ' + (x > 0 ? late : early);
    const brake = b ? b.from - z.from : null, gas = b?.gas != null ? b.gas - z.gas : null;
    return { t, brake, gas, view: {
      label: z.name + ' gebremst', big: brake == null ? 'gar nicht' : far(brake, 'später', 'früher', 'gleich'), off: brake == null || Math.abs(brake) >= 3,
      foot: [gas == null ? '' : 'am Gas ' + far(gas, 'später', 'früher', 'gleich'), `Scheitel ${Math.round(low)} · ${this.ref.name} ${Math.round(z.v)}`],
    } };
  }

  // Fertige eigene Runde: Zeit, Anteil gleicher Linie und getroffene Apexe.
  evaluate(time, channels) {
    if (!this.ref) return null;
    const mine = A.track(channels);
    if (mine.d.length < 50) return null;
    const list = this.def ? A.turns(this.def, this.ref.c) : this.zones.map((z, i) => ({ n: String(i + 1), d: z.apex }));
    const r = A.compareLine(mine, this.ref.c, this.len, undefined, list);
    return { time, diff: time - this.ref.time, same: Math.round(r.same * 100), apex: r.apex.map(a => ({ n: a.n, hit: a.hit })) };
  }
}

module.exports = { Coach, OPTIONS };
