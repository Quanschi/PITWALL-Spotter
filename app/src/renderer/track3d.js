// 3D-Ansicht der Trainingsanalyse. data() bereitet Strecke und Runden auf (reine Rechnung, auch für Tests),
// mount() zeichnet mit WebGL genau das, was training-view.js je Bild vorgibt.
// Welt: x rechts, y hoch, z = −z von LMU. Runden liegen in Schritten von 0,1 s vor.
(function () {
  const A = typeof module !== 'undefined' ? require('./analysis') : window.Analysis;
  const WHEELS = ['FL', 'FR', 'RL', 'RR'], GRID = 2.5, HZ = 10;
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v)), mix = (a, b, f) => a + (b - a) * f;
  const median = a => { const s = [...a].sort((x, y) => x - y); return s.length ? s[s.length >> 1] : 0; };

  // Fehlende Einzelwerte übernehmen den letzten bekannten; ein Kanal ganz ohne Werte zählt als nicht vorhanden.
  function filled(a) {
    if (!Array.isArray(a) || !a.some(Number.isFinite)) return null;
    let last = a.find(Number.isFinite);
    return a.map(v => Number.isFinite(v) ? (last = v) : last);
  }
  // Kanal (Zeiten times) auf das Raster von 0,1 s bringen
  function raster(times, values, n) {
    const v = filled(values);
    if (!v || v.length !== times.length || times.length < 2) return null;
    const out = [];
    let i = 1;
    for (let k = 0; k < n; k++) {
      const t = k / HZ;
      while (i < times.length - 1 && times[i] < t) i++;
      out.push(mix(v[i - 1], v[i], clamp((t - times[i - 1]) / ((times[i] - times[i - 1]) || 1), 0, 1)));
    }
    return out;
  }
  const unwrap = a => { let off = 0; return a.map((v, i) => { if (i) { const d = v - a[i - 1]; if (d > Math.PI) off -= 2 * Math.PI; else if (d < -Math.PI) off += 2 * Math.PI; } return v + off; }); };

  // Gemessene Bewegung des Autos: Neigung aus der Bodenfreiheit, echte Raddrehung (blockiert, dreht durch) und Lenkwinkel.
  // null = nicht aufgezeichnet, dann schätzt CAR3.bewegung sie aus der Bahn.
  function measured(run, n, base) {
    const c = run.c, s = run.slow || {}, st = s.t;
    if (!Array.isArray(st) || !WHEELS.every(w => c['rot' + w] && filled(s['rh' + w]))) return null;
    const slow = k => raster(st, s[k], n), wheels = f => WHEELS.map(f);
    const m = {};
    // Drehzahl der Räder im Verhältnis zum Tempo: 1 = rollt, darunter blockiert, darüber dreht durch
    m.spin = wheels(w => {
      const free = [];
      for (let i = 0; i < c.t.length; i++) if (c.v[i] > 60 && c.b[i] < 0.02 && c.g[i] < 0.3 && c['rot' + w][i] != null) free.push(Math.abs(c['rot' + w][i]) / (c.v[i] / 3.6));
      const k = median(free), rot = raster(c.t, c['rot' + w], n);
      return base.v.map((v, i) => k > 0 && rot && v > 20 ? Math.min(3, Math.abs(rot[i]) / (v / 3.6) / k) : 1);
    });
    m.height = wheels(w => slow('rh' + w));
    m.roll = wheels((_, w) => { let r = 0; return base.d.map((d, i) => (r += i ? Math.max(0, d - base.d[i - 1]) * m.spin[w][i] : 0)); });
    const h = m.height, flat = a => { const q = median(a); return a.map(v => v - q); };
    const front = h[0].map((v, i) => (v + h[1][i]) / 2), rear = h[2].map((v, i) => (v + h[3][i]) / 2);
    m.pitch = flat(front.map((v, i) => (v - rear[i]) / 2.8));
    m.lean = flat(h[0].map((v, i) => (h[1][i] + h[3][i] - v - h[2][i]) / 2 / 1.6));
    m.lift = flat(front.map((v, i) => (v + rear[i]) / 2));
    const tl = slow('toeFL'), tr = slow('toeFR');
    m.steer = tl && tr && tl.map((v, i) => -(v + tr[i]) / 2);
    return m;
  }

  function lapData(run, zones) {
    const c = run.c, n = Math.max(2, Math.floor(Math.min(run.time, c.t.at(-1)) * HZ) + 1), get = k => raster(c.t, c[k], n);
    const L = { x: get('x'), z: get('z'), d: get('d'), v: get('v'), g: get('g').map(v => v * 100), b: get('b').map(v => v * 100), s: get('s') || new Array(n).fill(0) };
    // Beim Schalten meldet LMU kurz Leerlauf; dann zählt der nächste eingelegte Gang
    let j = 0, next = 0;
    L.n = L.v.map((v, i) => { while (j < c.t.length - 1 && c.t[j] < i / HZ) j++; let g = c.n ? c.n[j] : 0; if (!g && v > 15) { for (next = j; next < Math.min(c.t.length, j + 40) && !c.n?.[next]; next++); g = c.n?.[next] || 0; } return g; });
    // Fahrtrichtung: aufgezeichnet, sonst aus der Bahn
    const yaw = c.yaw && filled(c.yaw);
    L.k = yaw ? raster(c.t, unwrap(yaw), n).map(v => -v - Math.PI) : unwrap(L.x.map((_, i) => { const a = Math.max(0, i - 1), b = Math.min(n - 1, i + 1); return Math.atan2(L.x[b] - L.x[a], L.z[b] - L.z[a]); }));
    L.zones = zones.map(z => [z.from, z.gas ?? z.end]);
    L.m = measured(run, n, L);
    return L;
  }

  // Strecke im festen Raster: Mitte, Höhe, Ränder und Curbs. points = Vermessung, runs = gezeigte Runden.
  // Um wie viel Meter B an d später bremst als A. Nur wenn beide Bremspunkte zueinander gehören (gegenseitig die nächsten),
  // sonst null: ein zweites Antippen in derselben Kurve ist kein späterer Bremspunkt.
  function brakeGap(za, zb, d) {
    const near = (z, x) => z.map(q => q[0]).sort((p, q) => Math.abs(p - x) - Math.abs(q - x))[0];
    const a = near(za, d);
    return a == null || Math.abs(a - d) > 150 || near(zb, a) !== d ? null : Math.round(d - a);
  }

  function data({ points, runs, zones, len }) {
    const N = Math.max(50, Math.round(len / GRID)), step = len / N, ref = runs.at(-1).c, ds = Array.from({ length: N }, (_, i) => i * step);
    const near = (a, w) => a.map((_, i) => { let s = 0; for (let k = -w; k <= w; k++) s += a[(i + k + N) % N] * (w + 1 - Math.abs(k)); return s / (w + 1) ** 2; });
    const known = points.length >= 50, edge = known ? A.edges(points) : null;
    const cyc = get => { // Wert der Vermessung an jedem Rasterpunkt, über Start/Ziel hinweg
      let i = 0;
      return ds.map(d => {
        while (i < points.length && points[i].d <= d) i++;
        const a = (i - 1 + points.length) % points.length, b = i % points.length, da = points[a].d - (i ? 0 : len), db = points[b].d + (i < points.length ? 0 : len);
        return mix(get(points[a], a), get(points[b], b), clamp((d - da) / ((db - da) || 1), 0, 1));
      });
    };
    const x = near(known ? cyc(p => p.x) : ds.map(d => A.at(ref, 'x', d)), 2), z = near(known ? cyc(p => p.z) : ds.map(d => A.at(ref, 'z', d)), 2);
    const heights = runs.filter(r => r.c.y && filled(r.c.y)).map(r => ({ d: r.c.d, y: filled(r.c.y) }));
    const y = heights.length ? near(ds.map(d => heights.reduce((s, c) => s + A.at(c, 'y', d), 0) / heights.length), 4) : ds.map(() => 0);
    const l = known ? cyc((_, i) => edge.l[i]) : ds.map(() => 6.5), r = known ? cyc((_, i) => edge.r[i]) : ds.map(() => 6.5);
    const curbs = known ? A.curbShapes(points, edge).map(c => ({ s: c.side === 'l' ? 0 : 1, p: gridCurb(c.p, step, c.side === 'l' ? l : r) })).filter(c => c.p.length > 1) : [];
    return { len, step, x, y, z, l, r, curbs, cls: runs.map(q => q.cls), runs: runs.map((q, i) => lapData(q, zones[i])) };
  }
  // Curb-Stützpunkte [d, innen, außen] auf das Raster [Index, innen, außen]
  function gridCurb(p, step, edge) {
    const out = [];
    let k = 0;
    for (let i = Math.max(0, Math.ceil(p[0][0] / step)); i * step <= p.at(-1)[0] && i < edge.length; i++) {
      while (k < p.length - 2 && p[k + 1][0] < i * step) k++;
      const f = clamp((i * step - p[k][0]) / ((p[k + 1][0] - p[k][0]) || 1), 0, 1);
      out.push([i, edge[i], edge[i] + mix(p[k][2] - p[k][1], p[k + 1][2] - p[k + 1][1], f)]);
    }
    return out;
  }

  // Umgebung: durchgehendes Gelände und Bäume, erfunden (LMU liefert nichts neben der Strecke).
  // road = [[x, y, z], …] ringsum. Neben der Strecke folgt der Boden ihrer Höhe, weiter weg kommen flache Hügel dazu.
  const SINK = 0.8, GRASS = 34;
  function scenery(road) {
    const hash = (a, b) => { const s = Math.sin(a * 127.1 + b * 311.7) * 43758.5453; return s - Math.floor(s); };
    const noise = (x, z) => { const a = Math.floor(x), b = Math.floor(z), s = v => v * v * (3 - 2 * v), f = s(x - a), g = s(z - b); return mix(mix(hash(a, b), hash(a + 1, b), f), mix(hash(a, b + 1), hash(a + 1, b + 1), f), g); };
    const green = (x, z) => { const n = 0.65 * noise(x / 46, z / 46) + 0.35 * noise(x / 13, z / 13); return [0.082 + 0.045 * n, 0.118 + 0.062 * n, 0.1 + 0.04 * n]; };
    const xs = road.map(p => p[0]), zs = road.map(p => p[2]), M = 650, x0 = Math.min(...xs) - M, z0 = Math.min(...zs) - M, W = Math.max(...xs) + M - x0, H = Math.max(...zs) + M - z0;
    const cell = Math.max(16, Math.sqrt(W * H / 26000)), nx = Math.ceil(W / cell), nz = Math.ceil(H / cell), each = k => { const q = road.filter((_, i) => i % k === 0); return [0, 1, 2].map(a => Float64Array.from(q, p => p[a])); }, [fx, fy, fz] = each(8), [ex, ey, ez] = each(2);
    const at = (x, z) => { // Boden und Abstand zur Strecke
      let sum = 0, all = 0, d2 = Infinity;
      for (let i = 0; i < fx.length; i++) { const u = fx[i] - x, v = fz[i] - z, q = u * u + v * v, g = 1 / ((q + 300) * (q + 300)); sum += g * fy[i]; all += g; if (q < d2) d2 = q; }
      let y = sum / all, d = Math.sqrt(d2);
      if (d < cell * 1.5 + 40) { // nie über einer Strecke in Reichweite, auch nicht unter einer Brücke
        let low = Infinity; d2 = Infinity;
        for (let i = 0; i < ex.length; i++) { const u = ex[i] - x, v = ez[i] - z, q = u * u + v * v; if (q < d2) d2 = q; if (q < (cell * 1.5 + 8) ** 2 && ey[i] < low) low = ey[i]; }
        y = Math.min(y, low); d = Math.sqrt(d2);
      }
      const hill = clamp((d - 70) / 330, 0, 1);
      return { y: y - SINK + hill * hill * 26 * noise(x / 210 + 7, z / 210 + 3), d };
    };
    const grid = []; for (let b = 0; b <= nz; b++) for (let a = 0; a <= nx; a++) { const x = x0 + a * cell, z = z0 + b * cell; grid.push({ x, z, ...at(x, z), c: green(x, z) }); }
    const land = [], trees = [], spots = [], put = (v, x, y, z, c) => v.push(x, y, z, c[0], c[1], c[2], 1);
    for (let b = 0; b < nz; b++) for (let a = 0; a < nx; a++) {
      const i = b * (nx + 1) + a, q = [grid[i], grid[i + 1], grid[i + nx + 2], grid[i + nx + 1]];
      if (Math.min(...q.map(g => g.d)) > M) continue;
      for (const k of [0, 1, 2, 0, 2, 3]) put(land, q[k].x, q[k].y, q[k].z, q[k].c);
      const n = noise(q[0].x / 95 + 20, q[0].z / 95 + 11), want = q[0].d > 300 ? 0 : n > 0.6 ? 3 : n > 0.46 ? 1 : 0; // Baumgruppen mit Lücken
      for (let t = 0; t < want; t++) {
        const f = hash(i, t + 1), g = hash(i + 5, t + 9), x = q[0].x + f * cell, z = q[0].z + g * cell;
        const y = f + g < 1e-9 ? q[0].y : f > g ? q[0].y + (q[1].y - q[0].y) * f + (q[2].y - q[1].y) * g : q[0].y + (q[3].y - q[0].y) * g + (q[2].y - q[3].y) * f;
        if (q[0].d < 80 + cell * 1.5 && ex.some((u, k) => (u - x) ** 2 + (ez[k] - z) ** 2 < (GRASS + 6) ** 2)) continue;
        spots.push([x, y, z, f, g, hash(i + 2, t)]);
      }
    }
    const keep = 5000 / spots.length; // höchstens etwa 5000 Bäume, gleichmäßig ausgedünnt
    spots.forEach(([x, y, z, f, g, big], n) => {
      if (hash(n, 3) > keep) return;
      const h = 6 + 7 * big, r = h * (0.2 + 0.08 * f), s = 0.85 + 0.3 * g;
      for (const [lo, hi, w] of [[0.12, 0.68, 1], [0.42, 1, 0.72]]) for (let k = 0; k < 6; k++) { // zwei Kegel, eine Seite heller
        const u = k / 3 * Math.PI, v = (k + 1) / 3 * Math.PI, l = s * (0.8 + 0.35 * Math.cos(u - 0.9)), c = [0.075 * l, 0.15 * l, 0.105 * l];
        put(trees, x + Math.cos(u) * r * w, y + h * lo, z + Math.sin(u) * r * w, c); put(trees, x + Math.cos(v) * r * w, y + h * lo, z + Math.sin(v) * r * w, c); put(trees, x, y + h * hi, z, c.map(q => q * 1.35));
      }
      for (let k = 0; k < 2; k++) { const e = k ? [0, 0.16] : [0.16, 0], c = [0.11, 0.09, 0.075]; for (const [m, j] of [[-1, -0.3], [1, -0.3], [1, 0.2], [-1, -0.3], [1, 0.2], [-1, 0.2]]) put(trees, x + e[0] * m, y + h * j, z + e[1] * m, c); }
    });
    return { land, trees, at, green };
  }

  const BODY = { GT3: 'LMGT3', GTE: 'LMGTE' };
  const COLORS = [[1, 0.69, 0.125], [0.655, 0.545, 0.98]];

  const around = D => D.env ||= scenery(D.x.map((x, i) => [x, D.y[i], -D.z[i]]));
  // Automodelle vorab rechnen lassen: classes = Klasse von A und B
  const warm = (classes, ready) => classes.forEach((c, i) => window.CAR3.laden(BODY[c] || c || 'LMGT3', COLORS[i], M => ready?.(i, M)));

  // Zeichenfläche. ctl: redraw(), hit(m, shift), lost(). null = WebGL gibt es hier nicht.
  function mount(host, D, ctl) {
    const { CAR3, Sky3D } = window, N = D.x.length, [LA, LB] = D.runs;
    host.innerHTML = '<canvas aria-label="3D-Ansicht der Strecke"></canvas><div class="tr3tags"></div><div class="tr3signs"></div>';
    const [cv, tagBox, signBox] = host.children, gl = cv.getContext('webgl', { antialias: true, alpha: true, stencil: true, premultipliedAlpha: false });
    if (!gl) { host.innerHTML = ''; return null; }
    const eye = { yaw: 0, pitch: 0, dist: 1 };
    let cam = null, Z = null;

    // ---- Lage auf der Strecke
    const w = i => ((i % N) + N) % N, P = i => [D.x[w(i)], D.y[w(i)], -D.z[w(i)]], idx = d => Math.round(d / D.step);
    const SIDE = D.x.map((_, i) => { const a = P(i - 1), b = P(i + 1), h = Math.hypot(b[0] - a[0], b[2] - a[2]) || 1; return [-(b[2] - a[2]) / h, (b[0] - a[0]) / h]; }); // nach rechts
    const swap = (() => { const i = 10, dx = D.x[11] - D.x[9], dz = D.z[11] - D.z[9]; return Math.sign(dz * SIDE[i][0] + dx * SIDE[i][1]) > 0; })();
    const [left, right] = swap ? [D.r, D.l] : [D.l, D.r];
    const roadY = d => { const u = d / D.step, i = Math.floor(u); return mix(D.y[w(i)], D.y[w(i + 1)], u - i); };
    const off = (i, m, h) => { const p = P(i), s = SIDE[w(i)]; return [p[0] + s[0] * m, p[1] + h, p[2] + s[1] * m]; };
    const spline = (a, b, c, d, f) => b + 0.5 * f * (c - a + f * (2 * a - 5 * b + 4 * c - d + f * (3 * (b - c) + d - a)));
    const lap = (L, t) => {
      const n = L.x.length - 1, u = clamp(t * HZ, 0, n - 0.001), i = Math.floor(u), f = u - i, q = k => clamp(k, 0, n);
      const smooth = a => spline(a[q(i - 1)], a[i], a[q(i + 1)], a[q(i + 2)], f), line = a => mix(a[i], a[q(i + 1)], f), d = line(L.d);
      return { x: smooth(L.x), y: roadY(d), z: -smooth(L.z), k: line(L.k), v: line(L.v), g: line(L.g), b: line(L.b), n: L.n[i], s: line(L.s), d };
    };
    const timeOf = (L, d) => { let a = 0, b = L.d.length - 1; if (d <= L.d[0]) return 0; if (d >= L.d[b]) return b / HZ; while (b - a > 1) { const m = (a + b) >> 1; if (L.d[m] <= d) a = m; else b = m; } return (a + (d - L.d[a]) / (L.d[b] - L.d[a] || 1)) / HZ; };
    const across = (L, t, wide) => { const p = lap(L, t), q = lap(L, t + 0.05), r = lap(L, t - 0.05), dx = q.x - r.x, dz = q.z - r.z, l = Math.hypot(dx, dz) || 1; return { p, sx: -dz / l * wide, sz: dx / l * wide }; };

    // ---- Netze: [x, y, z, r, g, b, a]
    const mesh = () => { const v = []; return { v, quad(a, b, c, d, col) { for (const p of [a, b, c, a, c, d]) v.push(p[0], p[1], p[2], col[0], col[1], col[2], col[3]); } }; };
    const world = mesh(), road = mesh(), marks = mesh(), curbs = mesh(), shadow = mesh();
    // Wiese nur so breit, dass sie benachbarte Streckenteile nicht überdeckt
    const free = D.x.map((_, i) => { let m = 80; for (let j = i % 4; j < N; j += 4) { const q = Math.abs(i - j); if (Math.min(q, N - q) > 24) m = Math.min(m, Math.hypot(D.x[i] - D.x[j], D.z[i] - D.z[j])); } return clamp(m / 2 - 10, 1, GRASS); });
    const env = around(D);
    for (let i = 0; i < N; i++) {
      const j = i + 1, a0 = -left[i], a1 = -left[w(j)], b0 = right[i], b1 = right[w(j)], F0 = free[i], F1 = free[w(j)], n0 = Math.min(9, F0), n1 = Math.min(9, F1);
      for (const [p0, p1, q0, q1, h0, h1] of [[a0, a1, a0 - n0, a1 - n1, -0.03, -0.35], [a0 - n0, a1 - n1, a0 - F0, a1 - F1, -0.35, -SINK], [b0, b1, b0 + n0, b1 + n1, -0.03, -0.35], [b0 + n0, b1 + n1, b0 + F0, b1 + F1, -0.35, -SINK]]) { const q = [off(i, p0, h0), off(j, p1, h0), off(j, q1, h1), off(i, q0, h1)]; for (const k of [0, 1, 2, 0, 2, 3]) world.v.push(...q[k], ...env.green(q[k][0], q[k][2]), 1); }
      road.quad(off(i, a0, 0), off(j, a1, 0), off(j, b1, 0), off(i, b0, 0), [0.202, 0.21, 0.224, 1]); // einfarbig: jeder Wechsel flimmert bei hohem Tempo
      for (const [p, q, e] of [[a0, a1, 0.22], [b0, b1, -0.22]]) marks.quad(off(i, p, 0.025), off(j, q, 0.025), off(j, q + e, 0.025), off(i, p + e, 0.025), [0.8, 0.81, 0.82, 1]);
    }
    { // Start/Ziel kariert
      const p = P(0), q = P(1), dx = (q[0] - p[0]) / D.step, dz = (q[2] - p[2]) / D.step, on = (v, s) => [v[0] + dx * s, v[1], v[2] + dz * s], wide = right[0] + left[0];
      for (let k = 0; k < 10; k++) for (let r = 0; r < 2; r++) { const c = (k + r) % 2 ? 0.95 : 0.06, a = off(0, wide * k / 10 - left[0], 0.035), b = off(0, wide * (k + 1) / 10 - left[0], 0.035); marks.quad(on(a, r), on(a, r + 1), on(b, r + 1), on(b, r), [c, c, c, 1]); }
    }
    for (const c of D.curbs) for (let n = 0; n < c.p.length - 1; n++) {
      const [i, in0, out0] = c.p[n], [, in1, out1] = c.p[n + 1], g = (c.s === 0) === swap ? 1 : -1;
      const at = (f, m0, m1, h) => { const a = off(i, g * m0, h), b = off(i + 1, g * m1, h); return a.map((v, q) => mix(v, b[q], f)); };
      for (let q = 0; q < 4; q++) curbs.quad(at(q / 4, in0, in1, 0.02), at((q + 1) / 4, in0, in1, 0.02), at((q + 1) / 4, out0, out1, 0.05), at(q / 4, out0, out1, 0.05), (q >> 1) % 2 ? [0.86, 0.87, 0.88, 1] : [0.78, 0.13, 0.12, 1]);
    }
    { // weicher Schatten unter dem Auto
      const R = [[0.55, 1.9, 0.6], [0.85, 2.25, 0.5], [1.1, 2.6, 0.2], [1.5, 3.05, 0]], n = 32, at = (q, k) => { const u = q / n * 2 * Math.PI, c = Math.cos(u), s = Math.sin(u), [a, b, al] = R[k]; return [Math.sign(c) * Math.abs(c) ** 0.45 * a, 0.03, Math.sign(s) * Math.abs(s) ** 0.45 * b, 0, 0, 0, al]; };
      for (let q = 0; q < n; q++) { shadow.v.push(...at(q, 0), ...at(q + 1, 0), 0, 0.03, 0, 0, 0, 0, 0.6); for (let k = 0; k < 3; k++) for (const p of [at(q, k), at(q + 1, k), at(q + 1, k + 1), at(q, k), at(q + 1, k + 1), at(q, k + 1)]) shadow.v.push(...p); }
    }
    const line = (L, color, wide, h) => { const M = mesh(), n = (L.x.length - 1) * 3; let last = null; for (let i = 0; i <= n; i++) { const { p, sx, sz } = across(L, i / 30, wide), y = p.y + h, e = [[p.x - sx, y, p.z - sz], [p.x + sx, y, p.z + sz]]; if (last) M.quad(last[0], e[0], e[1], last[1], color(p)); last = e; } return M; };
    const band = (M, d, h, col, deep = 0.7) => { const i = idx(d), a = off(i, -left[w(i)], h), b = off(i, right[w(i)], h), p = P(i), q = P(i + 1), l = Math.hypot(q[0] - p[0], q[2] - p[2]) || 1, on = m => [m[0] + (q[0] - p[0]) / l * deep, m[1], m[2] + (q[2] - p[2]) / l * deep]; M.quad(a, b, on(b), on(a), col); };
    // Bremsbereich: Fläche auf der gefahrenen Linie und ein Strich quer über die Strecke am Bremspunkt
    const brakes = (L, col, wide, h) => { const M = mesh(); for (const [from, end] of L.zones) { const t1 = timeOf(L, end); let last = null; for (let t = timeOf(L, from); ; t = Math.min(t1, t + 0.1)) { const { p, sx, sz } = across(L, t, wide), y = p.y + h, e = [[p.x - sx, y, p.z - sz], [p.x + sx, y, p.z + sz]]; if (last) M.quad(last[0], e[0], e[1], last[1], [...col, 0.5]); last = e; if (t >= t1) break; } band(M, from, h + 0.01, [...col, 1], 0.9); } return M; };

    // ---- WebGL
    const sky = Sky3D.create(gl), U = sky.U;
    const fill = (g, M, mode) => { gl.bindBuffer(gl.ARRAY_BUFFER, g.b); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(M.v), mode || gl.DYNAMIC_DRAW); g.n = M.v.length / 7; return g; };
    const empty = () => ({ b: gl.createBuffer(), n: 0 }), buf = M => fill(empty(), M, gl.STATIC_DRAW);
    gl.enable(gl.DEPTH_TEST); gl.depthFunc(gl.LEQUAL);
    gl.enable(gl.BLEND); gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    const ID = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
    const draw = (g, m = ID, al = 1) => { if (!g.n) return; gl.uniformMatrix4fv(U.m, false, m); gl.uniform1f(U.al, al); gl.bindBuffer(gl.ARRAY_BUFFER, g.b); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 28, 0); gl.vertexAttribPointer(1, 4, gl.FLOAT, false, 28, 12); gl.drawArrays(gl.TRIANGLES, 0, g.n); };
    const sub = (a, b) => a.map((v, i) => v - b[i]), dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2], cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]], unit = a => { const l = Math.hypot(...a) || 1; return a.map(v => v / l); };
    const look = (e, t) => { const f = unit(sub(e, t)), s = unit(cross([0, 1, 0], f)), v = cross(f, s); return [s[0], v[0], f[0], 0, s[1], v[1], f[1], 0, s[2], v[2], f[2], 0, -dot(s, e), -dot(v, e), -dot(f, e), 1]; };
    const mul = (a, b) => { const r = []; for (let c = 0; c < 4; c++) for (let q = 0; q < 4; q++) r.push(a[q] * b[c * 4] + a[q + 4] * b[c * 4 + 1] + a[q + 8] * b[c * 4 + 2] + a[q + 12] * b[c * 4 + 3]); return r; };
    // Lage des Autos: Fahrtrichtung k, Steigung aus dem Streckenprofil
    const place = c => { const fx = Math.sin(c.k), fz = -Math.cos(c.k), up = (roadY(c.d + 3) - roadY(c.d - 3)) / 6, l = Math.hypot(1, up), F = [fx / l, up / l, fz / l], R = [-fz, 0, fx], T = cross(R, F); return [...R, 0, ...T, 0, -F[0], -F[1], -F[2], 0, c.x, c.y, c.z, 1]; };

    const cars = [];
    let gone = false; // die Autos kommen aus dem Hintergrund, die Strecke ist sofort da
    warm(D.cls, (i, M) => { if (!gone) { cars[i] = CAR3.teile(M, buf); ctl.redraw(); } });
    const B = { world: buf(world), road: buf(road), land: buf({ v: env.land }), trees: buf({ v: env.trees }), marks: buf(marks), curbs: buf(curbs), shadow: buf(shadow), la: empty(), lb: LB ? buf(line(LB, () => [...COLORS[1], 1], 0.16, 0.05)) : null, brake: [buf(brakes(LA, COLORS[0], 1.15, 0.03)), LB && buf(brakes(LB, COLORS[1], 0.7, 0.045))], extra: empty() };

    // ---- Messwerte
    const val = (a, t) => { const u = clamp(t * HZ, 0, a.length - 1.001), i = Math.floor(u); return mix(a[i], a[i + 1], u - i); };
    // Neigung und Räder aus den Messwerten; ohne sie die Schätzung aus der Bahn
    const motion = (L, t) => { const m = L.m, est = CAR3.bewegung(q => lap(L, q), t); return m ? { nick: val(m.pitch, t), wank: val(m.lean, t), hub: val(m.lift, t), lenk: m.steer ? val(m.steer, t) : est.lenk, rolls: m.roll.map(a => -val(a, t) * 0.35) } : est; };
    // ---- Auswahl, Sektorlinien, Apex
    function extras() {
      const M = mesh();
      for (const [from, to, col] of Z.select) for (const s of [-1, 1]) for (let i = idx(from); i < idx(to); i++) { const e = k => (s < 0 ? left : right)[w(k)]; M.quad(off(i, s * e(i), 0.05), off(i + 1, s * e(i + 1), 0.05), off(i + 1, s * (e(i + 1) - 0.7), 0.05), off(i, s * (e(i) - 0.7), 0.05), [...col, 1]); }
      for (const d of Z.sectors) band(M, d, 0.045, [0.31, 0.82, 0.91, 1]);
      for (const [d, x, z, k] of Z.apex) { // Ring auf dem Boden und ein Stab
        const c = [...COLORS[k], 1], y = roadY(d) + 0.07, R = k ? 1.05 : 1.6;
        const ring = (r0, r1, col, h) => { for (let n = 0; n < 20; n++) { const u = n / 10 * Math.PI, v = (n + 1) / 10 * Math.PI, q = (r, a) => [x + Math.cos(a) * r, h, z + Math.sin(a) * r]; M.quad(q(r0, u), q(r1, u), q(r1, v), q(r0, v), col); } };
        ring(R - 0.38, R, c, y); ring(0, 0.3, [1, 1, 1, 1], y + 0.005);
        M.quad([x - 0.06, y, z], [x + 0.06, y, z], [x + 0.06, y + 1.7, z], [x - 0.06, y + 1.7, z], c); M.quad([x, y, z - 0.06], [x, y, z + 0.06], [x, y + 1.7, z + 0.06], [x, y + 1.7, z - 0.06], c);
      }
      return M;
    }
    // ---- Schilder: Kurven, Bremspunkte, Apex
    const sign = (box, cls, d, p, text) => { const e = document.createElement(cls ? 'span' : 'button'); e.className = 'tr3t ' + cls; e.textContent = text; e.style.display = 'none'; box.append(e); return { e, d, p }; };
    let tags = [], signs = [];
    function makeTags() {
      tagBox.innerHTML = '';
      tags = Z.tags.map(t => { const p = P(idx(t.d)), s = sign(tagBox, '', t.d, [p[0], p[1] + 5, p[2]], t.t); s.e.type = 'button'; if (t.act) { s.e.dataset.tr = t.act; s.e.dataset.k = t.k; } else s.e.disabled = true; if (t.sub) { const b = document.createElement('b'); b.textContent = ' ' + t.sub; b.style.color = t.ink; s.e.append(b); } if (t.on) s.e.classList.add('on'); return s; });
    }
    function makeSigns() {
      signBox.innerHTML = ''; signs = [];
      const add = (d, k, text, p) => signs.push(sign(signBox, 'small ' + 'ab'[k], d, p, text));
      if (Z.brakes) {
        for (const [d] of LA.zones) { const p = P(idx(d)); add(d, 0, LB ? 'A bremst' : 'Bremspunkt', [p[0], p[1] + 3.2, p[2]]); }
        if (LB && Z.lineB) for (const [d] of LB.zones) { const m = brakeGap(LA.zones, LB.zones, d), p = P(idx(d)); add(d, 1, 'B bremst' + (m == null ? '' : m ? ` ${Math.abs(m)} m ${m > 0 ? 'später' : 'früher'}` : ' gleich'), [p[0], p[1] + 2.3, p[2]]); }
      }
      for (const [d, x, z, k] of Z.apex) add(d, k, LB ? 'Apex ' + 'AB'[k] : 'Apex', [x, roadY(d) + (k ? 2.1 : 2.9), z]);
    }

    // ---- Ein Bild. z: tA, tB, on, cam und Einstellungen; gibt die Bildschirmpunkte über den Autos zurück.
    const keys = {}, changed = (name, v) => { const k = JSON.stringify(v); if (keys[name] === k) return false; keys[name] = k; return true; };
    function frame(z) {
      Z = z || Z;
      const W = cv.clientWidth, H = cv.clientHeight, dp = Math.min(2, window.devicePixelRatio || 1);
      if (!Z || !W || !H) return [];
      if (cv.width !== Math.round(W * dp) || cv.height !== Math.round(H * dp)) { cv.width = Math.round(W * dp); cv.height = Math.round(H * dp); }
      if (changed('color', Z.colorKey)) fill(B.la, line(LA, Z.color ? p => Z.color(p.d) : () => [...COLORS[0], 1], 0.16, 0.06));
      if (changed('extra', [Z.select, Z.sectors, Z.apex])) fill(B.extra, extras());
      if (changed('tags', Z.tags)) makeTags();
      if (changed('signs', [Z.brakes, Z.lineB, Z.apex])) makeSigns();
      const times = [Z.tA, Z.tB], pos = D.runs.map((L, i) => lap(L, times[i])), c = pos[Z.on] || pos[0], heli = Z.cam === 'heli';
      const r = (heli ? 34 : 9.5) * eye.dist, el = clamp((heli ? 1.05 : 0.38) + eye.pitch, 0.06, 1.5), k = c.k + eye.yaw, ahead = heli ? 8 : 3.5, fov = 0.95;
      const e = [c.x - Math.sin(k) * r * Math.cos(el), c.y + 0.9 + r * Math.sin(el), c.z + Math.cos(k) * r * Math.cos(el)], t = [c.x + Math.sin(c.k) * ahead, c.y + (heli ? 0.9 : -0.2), c.z - Math.cos(c.k) * ahead];
      const near_ = 0.4, far_ = 2500, f = 1 / Math.tan(fov / 2), VP = mul([f / (W / H), 0, 0, 0, 0, f, 0, 0, 0, 0, (far_ + near_) / (near_ - far_), -1, 0, 0, 2 * far_ * near_ / (near_ - far_), 0], look(e, t));
      cam = { e, t, fov, d: c.d };
      gl.viewport(0, 0, cv.width, cv.height); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      const at = pos.map(place), moves = pos.map((_, i) => motion(D.runs[i], times[i]));
      // Wetter und Licht. Alles Bewegte hängt an der Rundenzeit, bei Pause steht auch der Regen.
      const sees = unit(sub(t, e));
      sky.begin(Sky3D.mood(Z.weather), { vp: VP, eye: e, far: heli ? 900 : 620, dist: r, px: cv.height / 2 * f, speed: [Math.sin(c.k), 0, -Math.cos(c.k)].map(q => q * c.v / 3.6), cars: at.map(m => [[m[12], m[13], m[14]], [-m[8], -m[9], -m[10]]]), lights: Z.lights });
      host.style.background = sky.css(H / 2 * (1 + sees[1] / Math.hypot(sees[0], sees[2]) * f));
      const lane = () => { gl.polygonOffset(4, 8); draw(B.road); }, ground = () => { gl.polygonOffset(6, 16); draw(B.land); gl.polygonOffset(4, 8); draw(B.world); sky.kind(1); lane(); sky.kind(0); };
      gl.enable(gl.POLYGON_OFFSET_FILL); ground();
      sky.mirror(lane, al => at.forEach((m, i) => { const q = [...m]; for (const k of [4, 5, 6]) q[k] = -q[k]; sky.kind(2, i); CAR3.zeichne(cars[i], q, moves[i], draw, al); }), ground);
      gl.polygonOffset(2, 4); draw(B.marks); if (Z.curbs) draw(B.curbs); gl.disable(gl.POLYGON_OFFSET_FILL); if (Z.trees) draw(B.trees);
      sky.kind(3); draw(B.extra);
      if (Z.lines) { if (LB && Z.lineB) draw(B.lb); draw(B.la); }
      gl.depthMask(false);
      if (Z.brakes) { if (LB && Z.lineB) draw(B.brake[1]); draw(B.brake[0]); }
      at.forEach(m => draw(B.shadow, m));
      gl.depthMask(true); sky.kind(2);
      CAR3.zeichne(cars[0], at[0], moves[0], draw);
      if (LB) { sky.kind(2, 1); // B leicht durchsichtig: erst nur die Tiefe, dann die Farbe
        gl.colorMask(false, false, false, false); CAR3.zeichne(cars[1], at[1], moves[1], draw);
        gl.colorMask(true, true, true, true); CAR3.zeichne(cars[1], at[1], moves[1], draw, 0.72);
      }
      sky.weather(times[Z.on] ?? times[0], D.runs.map((L, i) => ({ v: pos[i].v, wheels: (side, age) => { const q = lap(L, Math.max(0, times[i] - age)), s = side ? 0.8 : -0.8; return [q.x + Math.cos(q.k) * s - Math.sin(q.k) * 1.5, q.y, q.z + Math.sin(q.k) * s + Math.cos(q.k) * 1.5]; } })));
      const screen = p => { const q = [0, 1, 2, 3].map(i => VP[i] * p[0] + VP[i + 4] * p[1] + VP[i + 8] * p[2] + VP[i + 12]); return q[3] > 1 && Math.abs(q[0]) < q[3] && Math.abs(q[1]) < q[3] ? [(q[0] / q[3] + 1) / 2 * W, (1 - q[1] / q[3]) / 2 * H] : null; };
      const used = [], ordered = list => list.map(s => [(s.d - c.d + D.len) % D.len, s]).sort((x, y) => x[0] - y[0]);
      const show = (s, q) => { s.e.style.display = q ? '' : 'none'; if (q) { used.push(q); s.e.style.transform = `translate(${q[0].toFixed(1)}px,${q[1].toFixed(1)}px) translate(-50%,-50%)`; } };
      for (const [far, s] of ordered(tags)) { const q = far < 420 && screen(s.p); show(s, q && !used.some(u => Math.abs(u[0] - q[0]) < 80 && Math.abs(u[1] - q[1]) < 24) ? q : null); }
      for (const [far, s] of ordered(signs)) { const q = (far < 230 || far > D.len - 12) && screen(s.p); if (q) { q[1] = Math.max(16, q[1]); while (used.some(u => Math.abs(u[0] - q[0]) < 96 && Math.abs(u[1] - q[1]) < 20)) q[1] += 20; } show(s, q || null); }
      return pos.map(p => screen([p.x, p.y + 1.5, p.z]));
    }

    // ---- Maus: ziehen dreht, Rad zoomt, Klick trifft die Strecke
    function spot(ev) { // Boden unter der Maus -> Runden-Meter
      if (!cam) return null;
      const r = cv.getBoundingClientRect(), f = unit(sub(cam.t, cam.e)), s = unit(cross(f, [0, 1, 0])), up = cross(s, f), th = Math.tan(cam.fov / 2), nx = ((ev.clientX - r.left) / r.width * 2 - 1) * th * r.width / r.height, ny = (1 - (ev.clientY - r.top) / r.height * 2) * th;
      const d = f.map((v, i) => v + s[i] * nx + up[i] * ny);
      if (d[1] >= -1e-4) return null;
      let best = null, ground = roadY(cam.d);
      for (let k = 0; k < 4; k++) { // die Strecke hat Höhen: mit der gefundenen Stelle nachrechnen
        const l = (ground - cam.e[1]) / d[1], x = cam.e[0] + d[0] * l, z = cam.e[2] + d[2] * l;
        let m = Infinity;
        for (let i = 0; i < N; i++) { const q = Math.hypot(D.x[i] - x, -D.z[i] - z); if (q < m) { m = q; best = i; } }
        if (m > 60) return null;
        if (k === 3 && m > 14) return null;
        ground = D.y[best];
      }
      return best * D.step;
    }
    const zoom = f => { eye.dist = f ? clamp(eye.dist * f, 0.45, 5) : 1; if (!f) eye.yaw = eye.pitch = 0; ctl.redraw(); };
    cv.addEventListener('pointerdown', ev => {
      if (ev.button) return;
      cv.setPointerCapture(ev.pointerId);
      let x = ev.clientX, y = ev.clientY, far = 0;
      const move = q => { far += Math.abs(q.clientX - x) + Math.abs(q.clientY - y); eye.yaw += (q.clientX - x) * 0.006; eye.pitch = clamp(eye.pitch + (q.clientY - y) * 0.004, -0.9, 1.2); x = q.clientX; y = q.clientY; ctl.redraw(); };
      const up = q => { cv.removeEventListener('pointermove', move); cv.removeEventListener('pointerup', up); cv.removeEventListener('pointercancel', up); if (far < 5 && q.type === 'pointerup') { const m = spot(q); if (m != null) ctl.hit(m, q.shiftKey); } };
      cv.addEventListener('pointermove', move); cv.addEventListener('pointerup', up); cv.addEventListener('pointercancel', up);
    });
    cv.addEventListener('wheel', ev => { ev.preventDefault(); zoom(Math.exp(ev.deltaY * 0.001)); }, { passive: false });
    cv.addEventListener('dblclick', () => zoom(0));
    const size = new ResizeObserver(() => ctl.redraw()); size.observe(cv);
    cv.addEventListener('webglcontextlost', () => ctl.lost());
    return { frame, zoom, spot, off: () => { gone = true; size.disconnect(); ctl.lost = () => {}; gl.getExtension('WEBGL_lose_context')?.loseContext(); host.innerHTML = ''; } };
  }

  const api = { data, mount, warm, around, brakeGap, scenery };
  if (typeof module !== 'undefined') module.exports = api; else window.Track3D = api;
})();
