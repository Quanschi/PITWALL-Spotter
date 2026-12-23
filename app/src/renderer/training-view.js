// Training im Einstellungsfenster: Runden laden und die Analyse (Einzeln oder Vergleich).
// Die Startseite steht in training-home.js. Verwaltet seinen Teil des Fensters selbst,
// damit Zoom, Stelle und Suche beim Status-Update bleiben.
/* global Analysis, TrainingHome, Blueprints, Track3D, Sky3D, cmd, set, esc */
(function () {
  const A = Analysis;
  const { lapTime, num, gap, carOptions, carMatch, when } = TrainingHome;
  const $ = id => document.getElementById(id);
  const STORE = 'pitwall-training-2';
  const saved = (() => { try { return JSON.parse(localStorage.getItem(STORE)) || {}; } catch { return {}; } })();
  const BASE = { traces: { cmp: ['dt', 'v', 'g', 'b'], one: ['v', 'g', 'b'] }, trScale: 1, open: true, live: false, panels: [], color: { cmp: 'driver', one: 'speed' }, tacho: { cmp: 'off', one: 'big', cmp3: 'off', one3: 'off' },
    brakes: false, holo: true, corners: true, sectors: false, apex: false, lineB: true, follow: false, speed: 1, sync: true, box: {}, off: [], setupAll: false, curbs: true, trees: true, sky: 'lap', lamps: 'lap', view3d: false, cam: 'chase', lines: true };
  const fresh = () => JSON.parse(JSON.stringify(BASE));
  const opts = { ...fresh(), list: 'laps', ...saved.opts };
  opts.tacho = { ...BASE.tacho, ...opts.tacho };
  const filt = { q: '', track: '', car: '', tank: '', who: '', ...saved.filt };
  const save = () => { try { localStorage.setItem(STORE, JSON.stringify({ opts, filt: { ...filt, q: '' } })); } catch {} };

  let S = null, root = null, view = 'home', sel = { a: null, b: null }, lastB = null;
  let turnRows = [], team = null, offline = false, sig = '', opening = 0;
  const cache = new Map();
  let V = null; // laufende Analyse

  const AMBER = '#FFB020', VIOLET = '#A78BFA', GREEN = '#34C769', RED = '#E85C4A';
  const COL = [AMBER, VIOLET];
  const ink = d => d < -0.0005 ? GREEN : d > 0.0005 ? '#EC6B5A' : '#9BA0A9';
  const de = (v, n = 0) => v == null || !Number.isFinite(v) ? '–' : v.toFixed(n).replace('.', ',').replace('-', '−');
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

  // ---------- Runden (lokal und Team) ----------
  // Auto = Modell („BMW M4 LMGT3“); ältere Runden kennen nur den Lackierungsnamen.
  function laps() {
    const T = S.training || { laps: [] };
    const me = (S.user && S.user.name) || 'Ich';
    const mine = (T.laps || []).map(l => ({ ...l, key: 'L:' + l.id, own: true, local: true, name: me, car: l.model || l.vehicle }));
    const others = (team || []).filter(l => !(S.user && l.user_id === S.user.id && mine.some(m => String(l.file_path).endsWith('/' + m.id + '.json.gz'))))
      .map(l => ({ key: 'T:' + l.file_path, path: l.file_path, own: !!(S.user && l.user_id === S.user.id), local: false, name: l.driver_name || '–', track: l.track, car: l.vehicle, time: Number(l.lap_time), s1: Number(l.s1) || null, s2: Number(l.s2) || null, s3: Number(l.s3) || null, tank: l.tank, tankPct: l.tank_pct, wetness: l.wetness == null ? null : Number(l.wetness), valid: true, lap: l.lap, at: Date.parse(l.driven_at), shared: true }));
    return [...mine, ...others];
  }
  async function loadTeam() {
    if (team) return;
    team = [];
    const r = await cmd('teamLaps', { track: null }).catch(() => null);
    offline = !(r && r.ok); team = (r && r.laps) || [];
    if (view === 'home') home.draw();
  }
  async function turns() { turnRows = (await cmd('turns').catch(() => null))?.rows || turnRows; return turnRows; }

  const home = TrainingHome.create({
    get S() { return S; }, get root() { return root; }, get offline() { return offline; },
    opts, filt, save, laps, load, turns,
    reload: () => { team = null; return loadTeam(); },
    redraw: () => { if (view === 'home') home.draw(); },
    open: (a, b, how) => { sel = { a, b: b || null }; return open(how); },
  });

  // Telemetrie einer Runde; die zuletzt gebrauchten bleiben im Speicher.
  async function load(l) {
    const hit = cache.get(l.key);
    if (hit) { cache.delete(l.key); cache.set(l.key, hit); return hit; }
    const r = await cmd('lapData', l.local ? { local: l.id } : { path: l.path });
    if (!r || !r.ok) throw new Error('Runde konnte nicht geladen werden');
    const p = A.prepare({ key: l.key, own: l.own, time: r.time || l.time, s1: l.s1, s2: l.s2, name: l.name, car: l.car, cls: TrainingHome.classOf(l), track: l.track, at: l.at, tank: l.tank, tankPct: l.tankPct, local: l.local, shared: l.shared, trackLen: r.trackLen, slow: r.slow || {}, env: r.env || {}, weather: r.weather || null, setup: r.setup || null, svm: !!r.svm }, r.channels);
    cache.set(l.key, p);
    if (cache.size > 40) cache.delete(cache.keys().next().value);
    return p;
  }

  // how: { turn } öffnet eine Kurve im Replay, { pick } die Rundenauswahl, { keep } behält Ausschnitt und Stelle
  async function open(how = {}) {
    const my = ++opening, all = laps(), la = all.find(l => l.key === sel.a), lb = all.find(l => l.key === sel.b);
    if (!la) return;
    home.say('');
    Track3D.warm([la, lb].filter(Boolean).map(TrainingHome.classOf));
    try {
      const a = await load(la), b = lb ? await load(lb) : null;
      if (a.c.d.length < 10 || (b && b.c.d.length < 10)) throw new Error('Diese Runde hat keine Streckendaten');
      await turns();
      const outline = (await cmd('outline', { track: la.track }).catch(() => null))?.points || [];
      if (my !== opening) return;
      if (lb) lastB = sel.b;
      view = 'lap'; build(a, b, outline, how);
    } catch (e) { if (my !== opening) return; stop(); home.say(e.message); view = 'home'; home.draw(); }
  }

  // ---------- Geometrie ----------
  const f1 = p => p[0].toFixed(1) + ',' + p[1].toFixed(1);
  const path = pts => pts.map((p, i) => (i ? 'L' : 'M') + f1(p)).join('');
  const posAt = (lap, m) => A.point(A.at(lap.c, 'x', m), A.at(lap.c, 'z', m));
  const normal = (lap, m) => { const p = posAt(lap, m - 4), q = posAt(lap, m + 4), h = Math.hypot(q[0] - p[0], q[1] - p[1]) || 1; return [-(q[1] - p[1]) / h, (q[0] - p[0]) / h]; };
  const stretch = (lap, a, b, step = 4) => { const o = []; for (let m = a; m < b; m += step) o.push(posAt(lap, m)); o.push(posAt(lap, b)); return o; };
  // Runden-Meter einer Runde zur Zeit t (beide Punkte laufen nach Zeit, so sieht man den Abstand).
  function distAt(lap, t) {
    const T = lap.c.t, D = lap.c.d;
    let lo = 0, hi = T.length - 1;
    if (t <= T[0]) return D[0]; if (t >= T[hi]) return D[hi];
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (T[m] <= t) lo = m; else hi = m; }
    return D[lo] + (D[hi] - D[lo]) * (t - T[lo]) / ((T[hi] - T[lo]) || 1);
  }
  // Asphalt aus der Vermessung (Mitte und Ränder); fehlt sie, ein gleich breites Band um die gefahrene Linie.
  function road(points, ref) {
    if (points.length < 50) return `<path d="${path(ref.c.x.map((x, i) => A.point(x, ref.c.z[i])))}" fill="none" stroke="#262B33" stroke-width="13" stroke-linejoin="round" stroke-linecap="round"/>`;
    const n = points.length, L = [], R = [], { l: wl, r: wr } = A.edges(points);
    for (let i = 0; i < n; i++) {
      const p = points[(i - 1 + n) % n], q = points[(i + 1) % n], dx = q.x - p.x, dz = q.z - p.z, h = Math.hypot(dx, dz) || 1, c = points[i], l = wl[i], r = wr[i];
      L.push(A.point(c.x + l * dz / h, c.z - l * dx / h)); R.push(A.point(c.x - r * dz / h, c.z + r * dx / h));
    }
    const closed = Math.hypot(points[0].x - points[n - 1].x, points[0].z - points[n - 1].z) < 40;
    const area = closed ? path(L) + 'Z' + path(R.reverse()) + 'Z' : path([...L, ...R.reverse()]) + 'Z';
    return `<path d="${area}" fill="#262B33" fill-rule="evenodd" stroke="#4A515D" stroke-width="1" stroke-linejoin="round" vector-effect="non-scaling-stroke"/>`;
  }

  // Curbs auf der Karte: je Curb eine Linie in der Mitte seiner Breite. Dicke und Muster setzt draw() passend zum Zoom.
  function curbLines(points) {
    if (points.length < 50) return '';
    const n = points.length;
    const at = (d, off) => { const i = points.findIndex(p => p.d >= d), k = i < 0 ? n - 1 : i, p = points[(k - 1 + n) % n], q = points[(k + 1) % n], c = points[k], h = Math.hypot(q.x - p.x, q.z - p.z) || 1, dx = (q.x - p.x) / h, dz = (q.z - p.z) / h, m = clamp(d - c.d, -5, 5); return A.point(c.x + dx * m + off * dz, c.z + dz * m - off * dx); };
    const d = A.curbShapes(points).map(c => path(c.p.map(([m, a, b]) => at(m, (c.side === 'l' ? 1 : -1) * (a + b) / 2)))).join('');
    return `<path d="${d}" fill="none" stroke="#E4E5E7"/><path d="${d}" fill="none" stroke="#C9302B"/>`;
  }
  // Curbs aus den gezeigten Runden ergänzen: ältere Vermessungen kennen sie noch nicht.
  function withCurbs(points, runs) {
    if (points.length < 50) return points;
    const by = new Map(points.map(p => [Math.round(p.d / 5), p])), mid = k => { const p = by.get(k); return p ? [p.x, p.z] : null; };
    const hits = runs.map(r => A.curbHits(r.c, mid));
    return points.map(p => { const c = hits.reduce((x, h) => A.curbJoin(x, h[Math.round(p.d / 5)]), p.c); return c ? { ...p, c } : p; });
  }

  // ---------- Aufbau ----------
  const TRACES = {
    dt: { t: 'Δ Zeit', h: 34 }, v: { t: 'Speed', h: 46, u: ' km/h', max: r => Math.max(...r.map(x => Math.max(...x.c.v))) }, g: { t: 'Gas', h: 30, k: 100, u: ' %' }, b: { t: 'Bremse', h: 30, k: 100, u: ' %' },
    s: { t: 'Lenkung', h: 28, k: 100, u: ' %', mid: 1 }, n: { t: 'Gang', h: 24, max: () => 8 }, r: { t: 'Drehzahl', h: 34, u: ' U/min', max: r => Math.max(...r.map(x => x.env.maxRpm || 9000)) },
    gl: { t: 'Längs-G', h: 34, n: 1, u: ' g', mid: 3 }, gq: { t: 'Quer-G', h: 34, n: 1, u: ' g', mid: 3 }, edge: { t: 'Abstand zum Rand', h: 30, n: 1, u: ' m', max: () => 8 }, abs: { t: 'ABS', h: 20 }, tc: { t: 'TC', h: 20 }, aid: { t: 'ABS / TC', h: 20 },
  };
  const mode = () => V.b ? 'cmp' : 'one';
  const in3d = () => opts.view3d && !!V.m3;
  // In 3D merken sich Tacho und Fenster eigene Einstellungen, weil dort anderes am Rand steht
  const tk = () => mode() + (in3d() ? '3' : ''), bk = name => name + (in3d() ? '@3' : '');
  const ICO = { x: '<path d="M6 6l12 12M18 6L6 18"/>', plus: '<path d="M12 5v14M5 12h14"/>', minus: '<path d="M5 12h14"/>', fit: '<path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/>', eye: '<circle cx="12" cy="12" r="3"/><path d="M12 2v4M12 18v4M2 12h4M18 12h4"/>', swap: '<path d="M4 7h16M16 3l4 4-4 4M20 17H4M8 13l-4 4 4 4"/>', down: '<path d="M6 9l6 6 6-6"/>', back: '<path d="M15 5l-7 7 7 7"/>', tune: '<path d="M4 7h9M19 7h1M4 17h1M11 17h9"/><circle cx="16" cy="7" r="3"/><circle cx="8" cy="17" r="3"/>' };
  const icon = (k, s = 16) => `<svg aria-hidden="true" width="${s}" height="${s}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">${ICO[k]}</svg>`;

  function build(a, b, outline, how) {
    const old = how.keep && V;
    stop();
    const runs = b ? [a, b] : [a], ref = b || a;
    outline = withCurbs(outline, runs);
    const len = Math.max(a.trackLen || 0, ...runs.map(r => r.c.d.at(-1)));
    const pts = runs.map(r => r.c.x.map((x, i) => A.point(x, r.c.z[i])));
    const shape = outline.length >= 50 ? outline.map(p => A.point(p.x, p.z)) : pts.flat();
    const xs = shape.map(p => p[0]), ys = shape.map(p => p[1]), min = l => l.reduce((x, y) => Math.min(x, y), Infinity), max = l => l.reduce((x, y) => Math.max(x, y), -Infinity);
    const w = max(xs) - min(xs), h = max(ys) - min(ys), pad = 30 + 0.05 * Math.max(w, h);
    const box = { x: min(xs) - pad, y: min(ys) - pad, w: w + 2 * pad, h: h + 2 * pad };
    const def = A.turnDef(turnRows, ref.track, ref.trackLen), corners = A.turns(def, ref.c), ranges = A.turnRanges(corners, len), zones = runs.map(r => A.brakes(r.c));
    V = { a, b, runs, len, ref, outline, pts, box, def, corners, ranges, zones, stats: runs.map((r, i) => ranges.map(k => A.turnStats(r, k, zones[i]))), sectors: A.sectorEnds(ref) || A.sectorEnds(a), dl: b ? A.delta(a, b, len, 800) : null,
      t: old ? clamp(old.t, a.c.t[0], a.time) : a.c.t[0], playing: false, zoom: old ? old.zoom : 1, cx: old ? old.cx : box.x + box.w / 2, cy: old ? old.cy : box.y + box.h / 2, who: 0, raf: 0, last: 0,
      rp: { on: false, sel: null, man: false, start: null, hov: null }, focus: -1, sector: -1, menu: null, pick: null, setup: false, pickCar: 'same', pickTank: '' };
    if (old && old.rp.on) V.rp = { ...old.rp, hov: null };

    root.innerHTML = `<div class="tr trlap" id="trlap">
      <div class="trhead"><button type="button" class="btn" data-tr="back">${icon('back')}Runden</button><span class="grow"></span><span class="trseg" id="trquickbar" role="group" aria-label="Einblenden"></span>
        <button type="button" class="btn" data-tr="menu" data-k="view" id="trmenub" aria-expanded="false">${icon('tune')}Anpassen</button>
        <span class="trseg" role="group" aria-label="Modus"><button type="button" class="${b ? '' : 'on'}" data-tr="mode" data-k="one" aria-pressed="${!b}">Einzeln</button><button type="button" class="${b ? 'on' : ''}" data-tr="mode" data-k="cmp" aria-pressed="${!!b}">Vergleich</button></span></div>
      <div class="trq trvs ${b ? '' : 'one'}">${headSide(a, 0)}${b ? `<div class="trmidgap"><b class="mono" style="color:${ink(a.time - b.time)}">${gap(a.time - b.time)}</b><span><button type="button" class="ibtn" data-tr="swap" aria-label="A und B tauschen" title="A und B tauschen">${icon('swap', 15)}</button><button type="button" class="trmini" data-tr="useref" id="truse"></button></span></div>${headSide(b, 1)}` : facts(a)}</div>
      <div class="trmap" id="trmap">
        <svg id="trsvg" role="img" aria-label="Streckenkarte mit Fahrlinien">${road(outline, ref)}<g id="trcurbs">${curbLines(outline)}</g><g id="trfin" aria-label="Start-Ziel-Linie"><path d="M-6.5-1.5h13v3h-13z" fill="#111317"/><path d="${Array.from({ length: 13 }, (_, i) => `M${i - 6.5} ${i % 2 ? 0 : -1.5}h1v1.5h-1z`).join('')}" fill="#E9E7E1"/></g>
          <g id="trrpm"></g><g id="trlines"></g><g id="trmarks"></g>${runs.map((r, i) => `<circle id="trdot${i}" fill="${COL[i]}" stroke="#0E1013" stroke-width="2" vector-effect="non-scaling-stroke" data-tr-dot="${i}" style="cursor:pointer"/>`).join('')}</svg>
        <div id="trlabels"></div><div id="tr3d"></div>
        ${def ? '' : '<div class="trnote">Kurven für diese Strecke noch nicht festgelegt</div>'}
        ${runs.map((r, i) => `<div class="trholo" id="trholo${i}" style="border-color:${COL[i]}"><div class="n" style="color:${COL[i]}">${esc(r.name)}</div><div class="v"><b class="mono"></b> km/h · Gang <span></span></div><div class="p"><span>Gas</span><i><u style="background:var(--green)"></u></i><b class="mono"></b></div><div class="p"><span>Bremse</span><i><u style="background:var(--red)"></u></i><b class="mono"></b></div></div>`).join('')}
        <div id="trboxes"></div><div class="tr3hud" id="tr3hud"></div>
        <div class="trzoom"><span class="trseg" id="trdim" role="group" aria-label="Ansicht"></span><button type="button" class="ibtn" data-tr="zin" aria-label="Hineinzoomen">${icon('plus', 18)}</button><button type="button" class="ibtn" data-tr="zout" aria-label="Herauszoomen">${icon('minus', 18)}</button><button type="button" class="ibtn" data-tr="zfit" aria-label="Ganze Strecke">${icon('fit', 18)}</button><button type="button" class="ibtn" data-tr="opt" data-k="follow" id="trfollow" aria-label="Kamera folgt dem Fahrer" title="Kamera folgt dem Fahrer">${icon('eye', 18)}</button></div>
      </div>
      <div id="trstrip"></div><div id="trrpbar"></div>
      <div class="trq trtl" id="trtl"></div><div id="trpop"></div></div>`;
    refresh();
    const v = V; requestIdleCallback(() => { if (V === v && !V.no3d) Track3D.around(track3()); }); // damit 3D gleich sofort aufgeht
    if (how.turn) { const i = V.ranges.findIndex(k => k.n === how.turn); if (i >= 0) { V.rp.on = true; refresh(); opts.follow = true; V.zoom = 9; runLoop(V.ranges[i].near); refresh(); } }
    if (how.pick) { V.pick = how.pick; pop(); }
  }

  const badge = i => `<b class="trtag ${i ? 'b' : 'a'}">${V && !V.b ? '✓' : i ? 'B' : 'A'}</b>`;
  function headSide(r, i) {
    return `<button type="button" class="trside ${i ? 'r' : ''}" data-tr="pick" data-k="${i ? 'b' : 'a'}" aria-label="Runde ${i ? 'B' : 'A'} wählen">${badge(i)}<span class="trwho"><span class="t">${esc(r.name)} ${icon('down', 13)}</span><span class="s">${esc(r.car || '–')}${r.tank ? ' · ' + esc(r.tank) + (r.tankPct != null ? ' ' + r.tankPct + ' %' : '') : ''} · ${r.local ? r.shared ? 'Geteilt' : 'Lokal' : 'Team'}</span></span><b class="mono trbig" style="color:${i ? '#B9A3FB' : AMBER}">${lapTime(r.time)}</b></button>`;
  }
  const secTimes = r => r.s1 > 0 && r.s2 > 0 ? [r.s1, r.s2, r.time - r.s1 - r.s2] : null;
  function facts(a) {
    const s = secTimes(a), best = Math.min(...laps().filter(l => l.valid && l.track === a.track && l.car === a.car).map(l => l.time));
    return `<div class="trfacts">${[...(s ? s.map((v, i) => ['S' + (i + 1), num(v)]) : []), ['Top', Math.round(Math.max(...a.c.v)) + ' km/h'], ['Zur Bestzeit', Number.isFinite(best) && a.time - best > 0.0005 ? gap(a.time - best) : '–']].map(([k, v]) => `<span><span class="s">${k}</span><b class="mono">${v}</b></span>`).join('')}</div>`;
  }

  // Alles, was sich nur durch Bedienung ändert (nicht bei jedem Bild).
  function refresh() {
    view3d(); quickbar(); strip(); rpbar(); timeline(); boxes(); mapLayers(); hide(); pop(); draw();
  }

  // ---------- 3D-Ansicht: ersetzt die Karte, alles andere bleibt gleich ----------
  const track3 = () => V.d3 ||= Track3D.data({ points: V.outline, runs: V.runs, zones: V.zones, len: V.len });
  function view3d() {
    if (opts.view3d && !V.m3 && !V.no3d) {
      const v = V, D = track3();
      let wait = 0;
      V.m3 = Track3D.mount($('tr3d'), D, {
        redraw: () => { if (!wait && V === v) wait = requestAnimationFrame(() => { wait = 0; if (V === v && !V.playing) draw(); }); },
        hit: (m, shift) => { const i = turnAt(m); if (!V.rp.on) return i >= 0 && click({ dataset: { tr: 'focus', k: i } }, {}); if (V.rp.man || !V.corners.length) return setPoint(m); if (i >= 0) pickTurn(i, shift); },
        lost: () => { if (V === v) { V.no3d = true; close3d(); refresh(); } } });
      if (!V.m3) V.no3d = true;
    } else if (!opts.view3d && V.m3) close3d();
    const on = in3d(), b = (act, k, t, p, title = '') => `<button type="button" class="${p ? 'on' : ''}" data-tr="${act}" data-k="${k}" aria-pressed="${!!p}" title="${title}">${t}</button>`;
    $('trmap').classList.toggle('is3d', on); $('trmap').classList.toggle('heli', on && opts.cam === 'heli');
    $('trdim').innerHTML = b('dim', '', 'Karte', !on) + b('dim', 1, '3D', on, V.no3d ? '3D wird auf diesem Gerät nicht unterstützt' : '');
    $('tr3hud').innerHTML = !on ? '' : `<span class="trseg" role="group" aria-label="Kamera">${b('cam', 'chase', 'Verfolger', opts.cam !== 'heli')}${b('cam', 'heli', 'Von oben', opts.cam === 'heli')}</span>${V.b ? `<span class="trseg" role="group" aria-label="Auto">${b('who', 0, 'A folgen', !V.who)}${b('who', 1, 'B folgen', V.who)}</span>` : ''}<span class="trseg">${b('opt', 'lines', 'Linien', opts.lines, 'Gefahrene Linien ein- oder ausblenden')}</span>`;
  }
  function close3d() { const m = V.m3; V.m3 = null; m?.off(); }
  const rgb = c => (c[0] === '#' ? [1, 3, 5].map(i => parseInt(c.slice(i, i + 2), 16)) : c.match(/\d+/g).map(Number)).map(v => v / 255);
  // Alles, was die 3D-Ansicht außer der Zeit braucht
  function state3() {
    const R = V.rp, kind = opts.color[mode()], sky = [0.49, 0.827, 0.988], white = [0.91, 0.9, 0.88], paint = ['speed', 'pedal', 'gear'].includes(kind) && inkOf(kind);
    // Der gewählte Replay-Bereich steht nur in der Zeitleiste, nicht auf der Strecke
    const select = [...(R.on && R.hov ? [[...R.hov, white]] : []), ...(!R.on && (V.focus >= 0 || V.sector >= 0) ? [[...(V.focus >= 0 ? V.ranges[V.focus].near : range()), sky]] : [])];
    const apex = !opts.apex ? [] : V.runs.flatMap((r, i) => i && !opts.lineB ? [] : V.stats[i].filter(Boolean).map(s => [s.apex, A.at(r.c, 'x', s.apex), -A.at(r.c, 'z', s.apex), i]));
    // „Wie in der Runde“ rechnet draw() je Bild aus dem Verlauf der verfolgten Runde. Fehlt die Uhrzeit (ältere Runden), ist es Tag.
    const dry = { tod: null, rain: 0, wet: 0, cloud: 0 };
    const weather = { lap: 'lap', day: dry, dusk: { ...dry, tod: 20.6 * 3600 }, night: { ...dry, tod: 0 }, rain: { ...dry, rain: 0.6, wet: 0.9, cloud: 0.8 }, off: null }[opts.sky];
    return { cam: opts.cam, weather, lines: opts.lines, lineB: opts.lineB, curbs: opts.curbs, trees: opts.trees, brakes: opts.brakes, sectors: opts.sectors && V.sectors ? V.sectors.filter(d => d != null) : [], select, apex, color: paint && (m => [...rgb(paint(m)), 1]), colorKey: paint ? kind : '',
      tags: [...(opts.corners ? V.ranges.map((k, i) => { const d = V.b ? segGap(k.seg) : 0; return { d: k.d, t: 'T' + k.n, sub: Math.abs(d) >= 0.05 ? gap(d).slice(0, -1) : '', ink: ink(d), on: V.focus === i || (R.on && R.sel && k.d >= R.sel[0] && k.d <= R.sel[1]), act: R.on ? 'turn' : 'focus', k: i }; }) : []), ...(opts.sectors && V.sectors ? V.sectors.map((d, i) => ({ d, t: 'S' + (i + 2), sub: '' })).filter(t => t.d != null) : [])] };
  }

  const PANELS = [['corners', 'Kurven'], ['sectors', 'Sektoren'], ['car', 'Auto'], ['track', 'Strecke']];
  function quickbar() {
    const b = (act, k, t, on) => `<button type="button" class="${on ? 'on' : ''}" data-tr="${act}" data-k="${k}" aria-pressed="${!!on}">${t}</button>`;
    $('trquickbar').innerHTML = b('replay', '', 'Replay', V.rp.on) + b('setup', '', 'Setup', V.setup) + PANELS.map(([k, t]) => b('panel', k, t, opts.panels.includes(k))).join('') + (V.b ? b('opt', 'live', 'Live', opts.live) : '');
    $('trfollow').classList.toggle('on', opts.follow); $('trfollow').setAttribute('aria-pressed', opts.follow);
    const u = $('truse');
    if (u) { const p = S.settings.trainRefLap, on = S.settings.trainRef === 'pick' && p && p.key === V.b.key; u.textContent = on ? '✓ Im Overlay' : 'Ins Overlay'; u.classList.toggle('on', !!on); u.title = 'Runde B im Trainings-Overlay nutzen'; }
  }

  // ---------- Leisten unter der Karte ----------
  function strip() {
    const out = [], has = k => opts.panels.includes(k);
    if (has('corners')) out.push(!V.corners.length ? '<div class="trq trpad s">Kurven für diese Strecke noch nicht festgelegt.</div>' : `<div class="trq trcs">${V.ranges.map((k, i) => {
      const a = V.stats[0][i], b = V.b && V.stats[1][i], on = V.focus === i ? 'on' : '', head = `<button type="button" class="${on}" data-tr="focus" data-k="${i}" aria-label="Kurve ${esc(k.n)} ansehen" title="${V.b ? 'Zeitabstand in Sekunden, Speed beider an Apex B' : 'Speed und Gang am Apex, Bremsweg bis zum Apex'}">`;
      if (!V.b) return `${head}<span class="s">T${esc(k.n)}</span><b class="mono">${a ? Math.round(a.v) : '–'}</b><span class="s">km/h</span><span class="s">${a && a.gear != null ? 'G' + a.gear : ''}${a && a.brake ? ' · ' + Math.round(a.brake) + ' m' : ''}</span></button>`;
      const d = segGap(k.seg), h = Math.min(18, Math.abs(d) * 60);
      return `${head}<span><span class="s">T${esc(k.n)}</span> <b class="mono" style="color:${ink(d)}">${gap(d).slice(0, -1)}</b></span><i><u style="background:${ink(d)};height:${h}px;${d > 0 ? 'top' : 'bottom'}:50%"></u></i><span class="mono"><span style="color:${AMBER}">${Math.round(A.at(V.a.c, 'v', k.d))}</span> <span style="color:#B9A3FB">${Math.round(A.at(V.b.c, 'v', k.d))}</span></span><span class="s">km/h</span></button>`;
    }).join('')}</div>`);
    if (has('sectors')) {
      const sa = secTimes(V.a), sb = V.b && secTimes(V.b), pool = laps().filter(l => l.valid && l.track === V.a.track && l.car === V.a.car && l.s1 > 0 && l.s2 > 0);
      out.push(!sa ? '<div class="trq trpad s">Für diese Runde hat LMU keine Sektorzeiten geliefert.</div>' : `<div class="trq trsx">${[0, 1, 2].map(i => {
        const best = pool.map(l => ({ v: [l.s1, l.s2, l.s3 || l.time - l.s1 - l.s2][i], n: l.name })).sort((x, y) => x.v - y.v)[0], d = sb ? sa[i] - sb[i] : best ? sa[i] - best.v : null;
        return `<button type="button" class="${V.sector === i ? 'on' : ''}" data-tr="sector" data-k="${i}"><span class="s">Sektor ${i + 1}<b class="mono" style="color:${ink(d || 0)}">${d == null ? '' : gap(d)}</b></span><b class="mono"><span style="color:${AMBER}">${num(sa[i])}</span> <span style="color:#B9A3FB">${sb ? num(sb[i]) : ''}</span></b><span class="s">${best ? 'Beste ' + num(best.v) + ' · ' + esc(best.n) : ''}</span></button>`;
      }).join('')}</div>`);
    }
    if (has('track')) out.push(weather());
    $('trstrip').innerHTML = out.join('');
  }
  // Zeitabstand A zu B, der in diesem Bereich entsteht (positiv: A verliert)
  const segGap = ([a, b]) => (A.timeAt(V.a, b, V.len) - A.timeAt(V.a, a, V.len)) - (A.timeAt(V.b, b, V.len) - A.timeAt(V.b, a, V.len));

  const GRIP = ['Green', 'Light', 'Medium', 'Heavy', 'Saturated'];
  function weather() {
    const bar = (k, v, p) => `<span><span class="s">${k}</span><b class="mono">${v}</b><i><u style="width:${clamp(p || 0, 0, 100)}%"></u></i></span>`;
    const pct = x => x == null ? '–' : Math.round(x * 100) + ' %';
    // Ändert sich das Wetter in der Runde, stehen Anfang und Ende da
    const span = (w, k, x) => { const a = w?.[k][0], b = w?.[k].at(-1); return a == null || b == null || pct(a) === pct(b) ? pct(x) : Math.round(a * 100) + ' bis ' + pct(b); };
    const km = V.len / 1000, s = V.sectors;
    return `<div class="trq trwx"><div class="trtrack"><svg viewBox="${V.box.x} ${V.box.y} ${V.box.w} ${V.box.h}" aria-hidden="true"><path d="${path(V.pts.at(-1))}" fill="none" stroke="#C9D1DC" stroke-width="2.5" vector-effect="non-scaling-stroke"/></svg><b>${esc(V.a.track || '–')}</b><span class="s">${de(km, 2)} km${V.def ? ' · ' + V.def.turns.length + ' Kurven' : ''}</span>${s && s[0] && s[1] ? `<span class="s mono">S1 ${de(s[0] / 1000, 2)} · S2 ${de((s[1] - s[0]) / 1000, 2)} · S3 ${de(km - s[1] / 1000, 2)} km</span>` : ''}</div>
      ${V.runs.map((r, i) => { const e = r.env, wt = r.weather, most = (k, x) => Math.max(x || 0, ...(wt?.[k] || [])), wet = most('wet', e.wetness) > 0.02, rain = most('rain', e.rain) > 0, cloudy = e.cloud > 0.5;
        const sky = rain ? '<path d="M15 32h19a8 8 0 0 0 1-15.9A11 11 0 0 0 14 18a7 7 0 0 0 1 14z" stroke="#C9D1DC"/><path d="M17 37l-2 6M26 37l-2 6M35 37l-2 6" stroke="#4FA8E8"/>' : cloudy ? '<path d="M15 38h19a8 8 0 0 0 1-15.9A11 11 0 0 0 14 24a7 7 0 0 0 1 14z" stroke="#C9D1DC"/>' : '<circle cx="24" cy="24" r="8" stroke="#FFB020"/><path d="M24 8v4M24 36v4M8 24h4M36 24h4M13 13l3 3M32 32l3 3M35 13l-3 3M16 32l-3 3" stroke="#FFB020"/>';
        const known = e.trackTemp != null;
        return `<div class="trcard"><div><svg aria-hidden="true" width="44" height="44" viewBox="0 0 48 48" fill="none" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round">${sky}</svg><span class="trwho"><b style="color:${i ? '#B9A3FB' : AMBER}">${esc(r.name)}</b><span class="s">${known ? (rain ? 'Regen' : cloudy ? 'bewölkt' : 'heiter') + ', ' + (wet ? 'nass' : 'trocken') : 'nicht aufgezeichnet'}</span></span><span class="r"><b class="mono">${e.trackTemp == null ? '–' : Math.round(e.trackTemp) + '°'}</b><span class="s">Strecke · Luft ${e.ambient == null ? '–' : Math.round(e.ambient) + ' °C'}</span></span></div>
          <div class="trbars4">${rain ? bar('Regen', span(wt, 'rain', e.rain), most('rain', e.rain) * 100) : ''}${bar('Nässe', span(wt, 'wet', e.wetness), most('wet', e.wetness) * 100)}${bar('Wolken', pct(e.cloud), e.cloud * 100)}${bar('Wind', e.wind == null ? '–' : de(e.wind, 0) + ' m/s', e.wind * 10)}${bar('Grip', GRIP[e.grip] || '–', GRIP[e.grip] ? (e.grip + 1) * 20 : 0)}</div></div>`; }).join('')}</div>`;
  }

  // ---------- Replay ----------
  const clock = t => { const m = Math.floor(t / 60); return m + ':' + (t - m * 60).toFixed(1).padStart(4, '0').replace('.', ','); };
  const tA = m => A.timeAt(V.a, m, V.len);
  function rpbar() {
    const R = V.rp, el = $('trrpbar');
    if (!R.on) { el.innerHTML = ''; return; }
    const inside = R.sel ? V.ranges.filter(k => k.d >= R.sel[0] && k.d <= R.sel[1]).map(k => 'T' + k.n) : [];
    const what = inside.length > 2 ? inside[0] + ' bis ' + inside.at(-1) : inside.join(' und ') || 'Eigener Bereich';
    const hint = R.start != null ? 'Jetzt das Ende anklicken' : R.man || !V.corners.length ? 'Ziehen oder Start anklicken' : 'Kurve anklicken (Umschalt: mehrere) · Rechtsklick: selbst setzen';
    el.innerHTML = `<div class="trq trrp"><span class="trseg" role="group" aria-label="Bereich wählen">${[[false, 'Kurven'], [true, 'Selbst setzen']].map(([v, t]) => `<button type="button" class="${R.man === v ? 'on' : ''}" data-tr="rpman" data-k="${v ? 1 : ''}" aria-pressed="${R.man === v}">${t}</button>`).join('')}</span>
      ${R.sel ? `<b style="color:#7DD3FC">${esc(what)}</b><span class="mono s">${clock(tA(R.sel[0]))} – ${clock(tA(R.sel[1]))} · ${de(tA(R.sel[1]) - tA(R.sel[0]), 1)} s in Schleife</span>` : `<span class="s">${hint}</span>`}<span class="grow"></span>
      ${V.b ? `<button type="button" class="trmini ${opts.sync ? 'on' : ''}" data-tr="opt" data-k="sync" aria-pressed="${opts.sync}">Gleichzeitig starten</button>` : ''}${in3d() ? '' : `<button type="button" class="trmini" data-tr="rpzoom" ${R.sel ? '' : 'disabled'}>Heranzoomen</button>`}<button type="button" class="ibtn" data-tr="replay" aria-label="Replay beenden">${icon('x', 15)}</button></div>`;
  }
  function runLoop(r) { V.rp.sel = [clamp(r[0], 0, V.len - 5), clamp(Math.max(r[1], r[0] + 5), 5, V.len)]; V.rp.start = null; V.rp.hov = null; V.t = tA(V.rp.sel[0]); rpbar(); timeline(); mapLayers(); play(true); }
  function pickTurn(i, shift) {
    const n = V.ranges[i].near, s = V.rp.sel;
    if (shift && s) return runLoop([Math.min(s[0], n[0]), Math.max(s[1], n[1])]);
    if (s && Math.abs(s[0] - n[0]) < 1 && Math.abs(s[1] - n[1]) < 1) { V.rp.sel = null; play(false); return refresh(); }
    runLoop(n);
  }
  function setPoint(m) {
    if (!V.rp.on) { V.rp.on = true; clearFocus(); }
    if (V.rp.start == null) { play(false); V.rp.start = m; V.rp.sel = null; V.t = tA(m); refresh(); } else runLoop([Math.min(V.rp.start, m), Math.max(V.rp.start, m)]);
  }
  const turnAt = m => V.ranges.findIndex(k => m >= k.near[0] && m <= k.near[1]);
  const clearFocus = () => { V.focus = -1; V.sector = -1; };

  // ---------- Zeitleiste und Verläufe ----------
  const range = () => V.rp.on ? [0, V.len] : V.focus >= 0 ? [V.ranges[V.focus].seg[0], V.ranges[V.focus].seg[1]] : V.sector >= 0 && V.sectors ? [[0, V.sectors[0]], [V.sectors[0], V.sectors[1]], [V.sectors[1], V.len]][V.sector] : [0, V.len];
  // Eigene Werte in den Standardfarben, die der anderen in Lila.
  const swapped = () => !!V.b && !V.a.own && V.b.own;
  const traceInk = (k, i) => (swapped() ? 1 - i : i) ? VIOLET : { g: '#22c55e', b: RED, v: '#E9E7E1', dt: '#E9E7E1' }[k] || AMBER;
  function chart(k, h) {
    const T = TRACES[k], [r0, r1] = range(), X = m => (m - r0) / (r1 - r0) * 1000;
    if (k === 'dt') {
      const m = Math.max(0.2, ...V.dl.map(p => Math.abs(p.dt))), pts = V.dl.filter(p => p.d >= r0 - 10 && p.d <= r1 + 10).map(p => [X(p.d), h / 2 - p.dt / m * (h / 2 - 2)]);
      return `<line x1="0" x2="1000" y1="${h / 2}" y2="${h / 2}" stroke="#343A44" vector-effect="non-scaling-stroke"/><path d="${path(pts)}" fill="none" stroke="#E9E7E1" stroke-width="1.6" vector-effect="non-scaling-stroke"/>`;
    }
    const top = T.mid || (T.max ? T.max(V.runs) : 1) || 1;
    const y = v => T.mid ? h / 2 - clamp(v / T.mid, -1, 1) * (h / 2 - 2) : h - 2 - clamp(v / top, 0, 1) * (h - 4);
    const lines = V.runs.map((r, i) => {
      const c = r.c, src = k === 'aid' ? c.abs && c.tc && c.abs.map((v, j) => v ? 1 : c.tc[j] ? 0.5 : 0) : c[k];
      if (!src) return '';
      const pts = [];
      for (let j = 0; j < c.d.length; j++) if (src[j] != null && c.d[j] >= r0 - 20 && c.d[j] <= r1 + 20) pts.push([X(c.d[j]), y(src[j])]);
      const col = traceInk(k, i);
      return pts.length < 2 ? '' : `${i || !['v', 'g', 'b'].includes(k) ? '' : `<path d="${path([[pts[0][0], h], ...pts, [pts.at(-1)[0], h]])}Z" fill="${col}" fill-opacity=".12"/>`}<path d="${path(pts)}" fill="none" stroke="${col}" stroke-width="${i ? 1.5 : 1.7}" stroke-linejoin="round" vector-effect="non-scaling-stroke"/>`;
    });
    return `<line x1="0" x2="1000" y1="${T.mid ? h / 2 : h - 1}" y2="${T.mid ? h / 2 : h - 1}" stroke="#343A44" vector-effect="non-scaling-stroke"/>` + lines.reverse().join('');
  }
  const traceList = () => opts.traces[mode()].filter(k => TRACES[k] && (k !== 'dt' || V.b));
  function timeline() {
    const [r0, r1] = range(), P = m => (m - r0) / (r1 - r0) * 100, F = m => m / V.len * 100, R = V.rp;
    const ends = V.sectors && V.sectors[0] && V.sectors[1] ? [0, ...V.sectors, V.len] : null, sa = secTimes(V.a), sb = V.b && secTimes(V.b);
    const secs = ends ? [0, 1, 2].map(i => { const d = sa && sb ? sa[i] - sb[i] : null; return `<div style="width:${F(ends[i + 1] - ends[i])}%;background:${d == null || Math.abs(d) < 0.005 ? '#262B33' : d > 0 ? 'rgba(232,92,74,.16)' : 'rgba(52,199,105,.15)'}"><span class="s">S${i + 1}</span><b class="mono" style="color:${d == null ? 'var(--text)' : ink(d)}">${d == null ? sa ? num(sa[i]) : '' : gap(d)}</b></div>`; }).join('') : '<div style="width:100%;background:#262B33"><span class="s">Runde</span></div>';
    const selBox = (p, cls, sel) => sel ? `<span class="${cls} fill" style="left:${p(sel[0])}%;width:${p(sel[1]) - p(sel[0])}%"></span><span class="${cls} grip" data-grip="0" title="Start verschieben" style="left:${p(sel[0])}%"></span><span class="${cls} grip" data-grip="1" title="Ende verschieben" style="left:${p(sel[1])}%"></span>` : '';
    const list = traceList(), hs = list.map(k => Math.round(TRACES[k].h * opts.trScale));
    const bands = V.ranges.map((k, i) => ({ i, n: k.n, d: k.d, a: P(Math.max(k.seg[0], k.d - 80)), b: P(Math.min(k.seg[1], k.d + 60)) })).filter(k => k.b > 0 && k.a < 100);
    const on = i => R.on && R.sel && V.ranges[i].d >= R.sel[0] && V.ranges[i].d <= R.sel[1];
    $('trtl').innerHTML = `<div class="trsize" data-size="1" title="Höhe ändern"><i></i></div>
      <div class="trc trctl"><span><button type="button" class="btn primary" data-tr="play" id="trplay" aria-label="Abspielen"></button><span class="mono" id="trclock"></span></span>
        <div class="trbar ${R.on ? 'rp' : ''}" data-bar="1"><div>${secs}</div>${R.on && R.start != null ? `<span class="trst" style="left:${F(R.start)}%"></span>` : ''}${R.on ? selBox(F, 'trsel', R.sel) : ''}<u id="trcur"></u></div>
        <span><select data-tr="speed" aria-label="Tempo">${[0.25, 0.5, 1, 2].map(v => `<option value="${v}" ${opts.speed === v ? 'selected' : ''}>${String(v).replace('.', ',')}×</option>`).join('')}</select><button type="button" class="ibtn" data-tr="opt" data-k="open" aria-expanded="${opts.open}" aria-label="Verläufe ein- oder ausklappen" style="transform:rotate(${opts.open ? 0 : 180}deg)">${icon('down', 18)}</button></span></div>
      ${opts.open && list.length ? `<div class="trtraces"><div class="trlay"><div class="trnums" id="trnums">${bands.map(k => `<button type="button" class="${on(k.i) ? 'on' : ''}" data-tr="turn" data-k="${k.i}" data-x="${P(k.d)}" ${R.on ? '' : 'disabled'}>T${esc(k.n)}</button>`).join('')}</div>${bands.map(k => `<span class="trband ${on(k.i) ? 'on' : ''}" style="left:${clamp(k.a, 0, 100)}%;width:${clamp(k.b, 0, 100) - clamp(k.a, 0, 100)}%"></span>`).join('')}</div>
        ${list.map((k, i) => `<div class="trc" data-row="${k}"><span class="trname" draggable="true"><span class="s">${TRACES[k].t}</span><button type="button" data-tr="trace" data-k="${k}" aria-label="${TRACES[k].t} ausblenden">×</button></span><svg viewBox="0 0 1000 ${hs[i]}" preserveAspectRatio="none" height="${hs[i]}" data-scrub="1" role="img" aria-label="${TRACES[k].t} über die Runde">${chart(k, hs[i])}</svg><span class="mono trval" id="trv-${k}"></span></div>`).join('')}
        <div class="trlay top" data-over="1">${R.on ? bands.map(k => `<button type="button" class="trhit" data-tr="turn" data-k="${k.i}" aria-label="Nur T${esc(k.n)} ansehen" title="T${esc(k.n)} ansehen" style="left:${clamp(k.a, 0, 100)}%;width:${clamp(k.b, 0, 100) - clamp(k.a, 0, 100)}%"></button>`).join('') + selBox(P, 'trselc', R.sel) : ''}<u id="trcur2"></u></div></div>` : ''}`;
    placeNums();
  }
  // Kurvennummern in einer Zeile; zu enge rücken auseinander.
  function placeNums() {
    const el = $('trnums');
    if (!el || !el.clientWidth) return;
    const b = [...el.children], W = el.clientWidth, x = b.map(e => +e.dataset.x / 100 * W), half = b.map(e => e.offsetWidth / 2 + 1.5);
    for (let i = 0; i < x.length; i++) x[i] = Math.max(x[i], i ? x[i - 1] + half[i - 1] + half[i] : half[i]);
    for (let i = x.length - 1; i >= 0; i--) x[i] = Math.min(x[i], i < x.length - 1 ? x[i + 1] - half[i + 1] - half[i] : W - half[i]);
    b.forEach((e, i) => { e.style.left = x[i] + 'px'; });
  }

  // ---------- Kartenebenen ----------
  const mix = (a, b, f) => `rgb(${a.map((v, i) => Math.round(v + (b[i] - v) * f)).join(',')})`;
  const cR = [232, 92, 74], cA = [255, 176, 32], cG = [52, 199, 105], cN = [150, 156, 166], cB = [38, 43, 51];
  const ramp = f => f < 0.5 ? mix(cR, cA, f * 2) : mix(cA, cG, f * 2 - 1);
  // Zeitgewinn an Runden-Meter m, -1 (A schneller) bis 1 (A langsamer), siehe Analysis.gainMap
  const gainAt = m => { const g = V.gain ||= A.gainMap(V.a, V.b, V.len), f = clamp(m / V.len, 0, 1) * g.length - 0.5, i = Math.floor(f), a = g.at(i % g.length); return a + (g[(i + 1) % g.length] - a) * (f - i); };
  // Farbstärke ohne Knick bei null, damit Rot und Grün weich ineinander laufen
  const tint = (from, m) => { const g = gainAt(m), s = Math.abs(g); return mix(from, g < 0 ? cG : cR, s * (1.6 - 0.6 * s)); };
  // Runde in Stücke gleicher Farbe teilen. Jedes reicht etwas ins nächste hinein, damit keine Fugen bleiben.
  function shades(col, lap, step) {
    const end = lap.c.d.at(-1), out = [];
    let from = lap.c.d[0], cur = col(from);
    for (let m = from + step; m <= end; m += step) { const k = col(m); if (k !== cur) { out.push([from, Math.min(end, m + 2), cur]); from = m; cur = k; } }
    out.push([from, end, cur]);
    return out;
  }
  // Farbe der Linie von A an Runden-Meter m
  function inkOf(kind) {
    const c = V.a.c, vmin = Math.min(...c.v), vmax = Math.max(...c.v);
    return m => {
      if (kind === 'speed') return ramp(Math.round((A.at(c, 'v', m) - vmin) / (vmax - vmin || 1) * 12) / 12);
      if (kind === 'gear') return ramp(clamp((Math.round(A.at(c, 'n', m)) - 1) / 5, 0, 1));
      if (kind === 'pedal') return A.at(c, 'b', m) > 0.1 ? RED : A.at(c, 'g', m) > 0.5 ? GREEN : AMBER;
      if (kind === 'gain') return tint(cN, m);
      return AMBER;
    };
  }
  function colored(kind, attrs) {
    return shades(inkOf(kind), V.a, kind === 'gain' ? 3 : 8).map(([a, b, k]) => `<path d="${path(stretch(V.a, a, b))}" stroke="${k}" ${attrs}/>`).join('');
  }
  function mapLayers() {
    $('trcurbs').style.display = opts.curbs ? '' : 'none';
    if (in3d()) { V.s3 = state3(); return; } // die Karte ist verdeckt
    const R = V.rp, kind = opts.color[mode()], cmp = !!V.b, showB = cmp && opts.lineB, fastA = !cmp || V.a.time <= V.b.time;
    const hov = R.hov, wide = (r, c, o) => { const p = path(stretch(V.ref, r[0], r[1])); return `<path d="${p}" fill="none" stroke="${c}" stroke-opacity="${o}" stroke-width="30" stroke-linecap="round" stroke-linejoin="round" vector-effect="non-scaling-stroke"/><path d="${p}" fill="none" stroke="#262B33" stroke-width="24" stroke-linecap="round" stroke-linejoin="round" vector-effect="non-scaling-stroke"/>`; };
    $('trrpm').innerHTML = !R.on ? '' : (hov ? wide(hov, '#E9E7E1', 0.55) : '') + (R.sel ? wide(R.sel, '#7DD3FC', 1) : '');
    // Die schnellere Runde liegt gestrichelt oben, die langsamere durchgezogen darunter.
    const base = 'fill="none" stroke-linejoin="round" vector-effect="non-scaling-stroke"', top = 'stroke-width="3" stroke-dasharray="11 8"', low = 'stroke-width="5" stroke-linecap="round"';
    const one = i => `<path d="${path(V.pts[i])}" stroke="${COL[i]}" ${base} ${showB && (i === 0) === fastA ? top : low}/>`;
    const lineA = kind === 'driver' || kind === 'plain' ? one(0) : colored(kind, `${base} ${showB && fastA ? 'stroke-width="3.5" stroke-dasharray="11 8"' : 'stroke-width="5" stroke-linecap="round"'}`);
    // Ganz herausgezoomt: wo A Zeit gewinnt oder verliert
    let band = '';
    if (cmp && kind === 'driver') band = `<path d="${path(stretch(V.ref, 0, V.len))}" stroke="#262B33" ${base} stroke-width="18"/>` + shades(m => tint(cB, m), V.ref, 3).map(([a, b, k]) => `<path d="${path(stretch(V.ref, a, b))}" stroke="${k}" ${base} stroke-width="18"/>`).join('');
    $('trlines').innerHTML = `<g id="trgain">${band}</g>` + (showB ? fastA ? one(1) + lineA : lineA + one(1) : lineA);
    const rails = !opts.brakes ? '' : V.runs.map((r, i) => i && !showB ? '' : V.zones[i].map(z => {
      const end = z.gas ?? z.end, off = 9 + i * 3.5, pts = [];
      for (let m = z.from; ; m = Math.min(end, m + 4)) { const p = posAt(V.ref, m), n = normal(V.ref, m); pts.push([p[0] + n[0] * off, p[1] + n[1] * off]); if (m >= end) break; }
      const p = posAt(V.ref, z.from), n = normal(V.ref, z.from), c = cmp ? COL[i] : RED;
      return `<path d="${path(pts)}" fill="none" stroke="${c}" stroke-width="4" vector-effect="non-scaling-stroke"/><path d="M${f1([p[0] + n[0] * (off - 1.6), p[1] + n[1] * (off - 1.6)])}L${f1([p[0] + n[0] * (off + 1.6), p[1] + n[1] * (off + 1.6)])}" stroke="${c}" stroke-width="3" stroke-linecap="round" vector-effect="non-scaling-stroke"/>`;
    }).join('')).join('');
    const sec = opts.sectors && V.sectors ? V.sectors.filter(d => d != null).map(d => { const p = posAt(V.ref, d), n = normal(V.ref, d); return `<path d="M${f1([p[0] - n[0] * 11, p[1] - n[1] * 11])}L${f1([p[0] + n[0] * 11, p[1] + n[1] * 11])}" stroke="#4FD1E8" stroke-width="3" vector-effect="non-scaling-stroke"/>`; }).join('') : '';
    $('trmarks').innerHTML = rails + sec;
    if (showB !== undefined) { const d = $('trdot1'); if (d) d.style.display = showB ? '' : 'none'; }
  }

  // ---------- Frei verschiebbare Fenster auf der Karte ----------
  const WHEELS = ['FL', 'FR', 'RL', 'RR'];
  const box = (name, pos, org, inner, cls = '') => `<div class="trbx ${cls}" data-box="${name}" style="${pos};transform-origin:${org}">${inner}</div>`;
  const arc = (a0, a1, r) => { const q = a => [113 + r * Math.cos(a * Math.PI / 180), 113 + r * Math.sin(a * Math.PI / 180)].map(x => x.toFixed(1)).join(' '); return `M${q(a0)}A${r} ${r} 0 ${a1 - a0 > 180 ? 1 : 0} 1 ${q(a1)}`; };
  const maxRpm = () => V.a.env.maxRpm || 9000;
  const angle = rpm => 135 + clamp(rpm / (Math.ceil(maxRpm() / 1000) * 1000), 0, 1) * 270;
  const wheelSvg = '<svg id="trsteer" aria-hidden="true" width="62" height="62" viewBox="0 0 62 62"><circle cx="31" cy="31" r="26" fill="none" stroke="#6E9FDB" stroke-width="6"/><path d="M6 28H22L26 36H36L40 28H56M31 36V56" fill="none" stroke="#6E9FDB" stroke-width="5" stroke-linejoin="round"/><path d="M27 5H35" stroke="#E9E7E1" stroke-width="6"/></svg>';
  function boxes() {
    const cmp = !!V.b, m = mode(), out = [], tacho = opts.tacho[tk()], d3 = in3d();
    if (cmp) {
      const diff = V.a.car !== V.b.car ? (V.a.cls && V.b.cls && V.a.cls !== V.b.cls ? 'Verschiedene Klassen' : 'Verschiedene Autos') : V.a.tank && V.b.tank && V.a.tank !== V.b.tank ? `Tank: ${V.a.tank} gegen ${V.b.tank}` : '';
      out.push(box('diff', 'left:10px;top:8px', '0 0', `<b class="mono" id="trnow"></b><span class="s">an dieser Stelle</span>${diff ? `<span class="trwarn">${esc(diff)}</span>` : ''}`));
      if (opts.live) out.push(box('live', 'right:14px;top:58px;width:204px', '100% 0', V.runs.map((r, i) => `<div class="trhud" id="trhud${i}"><div><span class="t" style="color:${i ? '#B9A3FB' : AMBER}">${esc(r.name)}</span><b class="mono"></b><span class="s">km/h</span><b class="g"></b></div>${['Gas', 'Bremse', 'Lenkung'].map((t, k) => `<div class="s"><span>${t}</span><i><u style="background:${(swapped() ? 1 - i : i) ? VIOLET : ['#22c55e', RED, '#6E9FDB'][k]}"></u></i></div>`).join('')}</div>`).join('')));
    }
    if (V.focus >= 0) {
      const i = V.focus, k = V.ranges[i], a = V.stats[0][i], b = cmp ? V.stats[1][i] : null, mt = v => v == null ? '–' : Math.round(v) + ' m', d = cmp ? segGap(k.seg) : null;
      // Meter zählen für beide bis zum selben Apex (Runde B), sonst wären sie nicht vergleichbar
      const kmh = v => v == null ? '–' : Math.round(v) + ' km/h', apx = cmp ? 'Apex B' : 'Apex', to = m => m == null ? '–' : k.d - m > -0.5 ? mt(Math.max(0, k.d - m)) : `${Math.round(m - k.d)} m danach`;
      const rows = [['Vom Gas vor ' + apx, x => to(x.liftAt)], ['Bremsen vor ' + apx, x => to(x.brakeAt)], ['Bremsdruck max.', x => x.peak == null ? '–' : Math.round(x.peak * 100) + ' %'], ['Rollen ohne Pedal', x => mt(x.roll)], ['Am Gas vor ' + apx, x => to(x.gasAt)], ['Speed an ' + apx, (x, r) => kmh(r ? A.at(r.c, 'v', k.d) : x.v)], [`Speed ${Math.round(A.exitOf(k) - k.d)} m nach ${apx}`, x => kmh(x.out)], ['Zum Rand an ' + apx, (x, r) => { const e = r && r.c.edge ? A.at(r.c, 'edge', k.d) : x.edge; return e == null ? '–' : de(Math.max(0, e), 1) + ' m'; }]].filter(([, f]) => [a, b].some(x => x && f(x) !== '–'));
      const ins = cmp && a ? A.inside(V.a.c, V.b.c, b ? b.apex : k.d) : null;
      out.push(box('turn', `right:${cmp && opts.live ? 236 : 14}px;top:58px;width:${cmp ? 360 : 280}px`, '100% 0', `<div class="trkt"><b>Kurve ${esc(k.n)}</b><b class="mono" style="color:${ink(d || 0)}">${d == null ? '' : gap(d) + ' s'}</b><button type="button" class="ibtn" data-tr="focus" data-k="${i}" aria-label="Zurück zur ganzen Runde">${icon('x', 15)}</button></div>${cmp ? `<div class="trkr"><span></span><span class="s" style="color:${AMBER}">A ${esc(V.a.name)}</span><span class="s" style="color:#B9A3FB">B ${esc(V.b.name)}</span></div>` : ''}${rows.map(([t, f]) => `<div class="trkr"><span class="s">${t}</span><b class="mono" style="color:${AMBER}">${a ? f(a, cmp && V.a) : '–'}</b>${cmp ? `<b class="mono" style="color:#B9A3FB">${b ? f(b, V.b) : '–'}</b>` : ''}</div>`).join('')}${ins == null ? '' : `<div class="trkf">${Math.abs(ins) < 0.1 ? 'Gleiche Linie an Apex B' : `A fährt an Apex B ${de(Math.abs(ins), 1)} m weiter ${ins > 0 ? 'innen' : 'außen'}`}</div>`}`, 'solid'));
    }
    if (tacho === 'big') {
      const topR = Math.ceil(maxRpm() / 1000), ticks = Array.from({ length: topR + 1 }, (_, i) => { const w = angle(i * 1000) * Math.PI / 180, p = r => [113 + r * Math.cos(w), 113 + r * Math.sin(w)].map(x => x.toFixed(1)), c = i * 1000 >= maxRpm() * 0.93 ? RED : '#9BA0A9', [x1, y1] = p(90), [x2, y2] = p(83), [lx, ly] = p(71); return `<path d="M${x1} ${y1}L${x2} ${y2}" stroke="${c}" stroke-width="2"/><text x="${lx}" y="${ly}" fill="${c}" text-anchor="middle" dominant-baseline="central" class="mono" font-size="12">${i}</text>`; }).join('');
      out.push(box('tacho', `right:18px;bottom:${!d3 ? 12 : cmp ? 122 : 62}px`, '100% 100%', `<div class="trtch"><span>${wheelSvg}<span class="s mono" id="trst"></span></span><span class="v"><i><u id="trtb" style="background:var(--red)"></u></i><span class="s">Bremse</span></span><svg width="226" height="226" viewBox="0 0 226 226" aria-hidden="true"><circle cx="113" cy="113" r="110" fill="#0E1013" stroke="#2E333C" stroke-width="2"/><path d="${arc(135, 405, 96)}" fill="none" stroke="#2A2F38" stroke-width="12"/><path d="${arc(angle(maxRpm() * 0.93), 405, 96)}" fill="none" stroke="#7A2E27" stroke-width="12"/><path id="trarc" fill="none" stroke-width="12"/>${ticks}<text x="113" y="106" text-anchor="middle" dominant-baseline="central" fill="#E9E7E1" font-family="Rajdhani" font-weight="700" font-size="92" id="trtn"></text><text x="113" y="160" text-anchor="middle" dominant-baseline="central" fill="#E9E7E1" class="mono" font-weight="700" font-size="28" id="trtv"></text><text x="113" y="185" text-anchor="middle" dominant-baseline="central" fill="#9BA0A9" font-size="12">km/h</text></svg><span class="v"><i><u id="trtg" style="background:var(--green)"></u></i><span class="s">Gas</span></span></div>`));
    } else if (tacho === 'dot') out.push(`<div class="trbx" data-box="dot" id="trdotbox" style="left:0;top:0;transform-origin:0 0"><svg width="104" height="104" viewBox="0 0 226 226" aria-hidden="true"><circle cx="113" cy="113" r="112" fill="#0E1013" fill-opacity=".92"/><path d="${arc(135, 405, 96)}" fill="none" stroke="#2A2F38" stroke-width="16"/><path id="trarc" fill="none" stroke-width="16"/><text x="113" y="92" text-anchor="middle" dominant-baseline="central" fill="#E9E7E1" font-family="Rajdhani" font-weight="700" font-size="92" id="trtn"></text><text x="113" y="152" text-anchor="middle" dominant-baseline="central" fill="#E9E7E1" class="mono" font-weight="700" font-size="32" id="trtv"></text></svg></div>`);
    if (opts.panels.includes('car')) V.runs.forEach((r, i) => {
      const w = k => `<span data-w="${k}"><b class="mono"></b><span class="mono"></span><span class="mono s"></span><span class="mono s"></span></span>`;
      out.push(box(i ? 'carB' : 'carA', `${i ? 'right' : 'left'}:${i ? cmp && opts.live ? 232 : d3 ? 196 : 10 : d3 ? 196 : 176}px;bottom:${d3 ? 62 : 4}px`, i ? '100% 100%' : '0 100%', `<b style="color:${i ? '#B9A3FB' : AMBER}">${esc(r.name)}</b><div class="trcar" id="trcar${i}"><span>${w('FL')}${w('RL')}</span>${['Hypercar', 'LMP2', 'LMP3'].includes(r.cls) ? Blueprints.proto : Blueprints.gt}<span>${w('FR')}${w('RR')}</span></div><div class="s" id="trset${i}"></div>`, 'carbx'));
    });
    if (d3) V.runs.forEach((r, i) => out.push(box(i ? 'spdB' : 'spdA', `${i ? 'right' : 'left'}:14px;bottom:14px`, i ? '100% 100%' : '0 100%', `<div><b style="color:${i ? '#B9A3FB' : AMBER}">${cmp ? 'AB'[i] + ' · ' : ''}${esc(r.name)}</b><span class="mono"></span></div><div><b class="mono"></b><span class="s">km/h</span></div>${[['Gas', 'var(--green)'], ['Bremse', 'var(--red)']].map(([t, c]) => `<div class="s"><span>${t}</span><i><u style="background:${c}"></u></i></div>`).join('')}`, 'tr3spd')));
    if (!cmp || (d3 && !opts.live && V.focus < 0)) out.push(`<div id="trminiw">${box('mini', d3 ? 'right:8px;top:56px' : 'left:12px;top:12px', d3 ? '100% 0' : '0 0', `<svg width="200" height="110" viewBox="${V.box.x} ${V.box.y} ${V.box.w} ${V.box.h}" aria-label="Position auf der Strecke"><path d="${path(V.pts[0])}" fill="none" stroke="#6B7380" stroke-width="4" vector-effect="non-scaling-stroke"/>${cmp ? `<circle id="trminid1" r="${V.box.w / 32}" fill="${VIOLET}" stroke="${VIOLET}" vector-effect="non-scaling-stroke"/>` : ''}<circle id="trminid0" r="${V.box.w / 32}" fill="${AMBER}" stroke="${AMBER}" vector-effect="non-scaling-stroke"/></svg>`)}</div>`);
    // Linie färben und Legende
    const kinds = [...(cmp ? [['driver', 'Fahrerfarben'], ...(d3 ? [] : [['gain', 'Zeitgewinn']])] : []), ['speed', 'Speed'], ['pedal', 'Gas / Bremse'], ['gear', 'Gang'], ['plain', 'Einfarbig']], kind = d3 && opts.color[m] === 'gain' ? 'driver' : opts.color[m], fastA = !cmp || V.a.time <= V.b.time;
    const LEG = { gain: ['schneller', 'langsamer', `${GREEN},#969CA6,${RED}`], speed: ['langsam', 'schnell', `${RED},${AMBER},${GREEN}`], pedal: ['Bremse', 'Gas', `${RED} 33%,${AMBER} 33% 66%,${GREEN} 66%`], gear: ['1', '6', `${RED},${AMBER},${GREEN}`] }[kind];
    out.push(box('legend', d3 ? `left:10px;top:${cmp ? 74 : 10}px;width:156px` : 'left:10px;bottom:8px;width:156px', d3 ? '0 0' : '0 100%', `<select data-tr="color" aria-label="Linie färben nach">${kinds.map(([k, t]) => `<option value="${k}" ${k === kind ? 'selected' : ''}>${t}</option>`).join('')}</select>${cmp ? V.runs.map((r, i) => `<span><i style="border-top:3px ${!d3 && (i === 0) === fastA ? 'dashed' : 'solid'} ${COL[i]}"></i>${esc(r.name)}</span>`).join('') : ''}${!d3 && cmp && kind === 'driver' ? `<span id="trgl"><span><i style="height:9px;background:${GREEN};opacity:.7"></i>A schneller</span><span><i style="height:9px;background:${RED};opacity:.7"></i>A langsamer</span></span>` : ''}${opts.apex ? '<span><i class="ap"></i>Apex</span>' : ''}${opts.brakes ? '<span><i class="br"></i>Bremsen bis Gas</span>' : ''}${LEG ? `<span class="ramp"><u style="background:linear-gradient(90deg,${LEG[2]})"></u><span class="s"><span>${LEG[0]}</span><span>${LEG[1]}</span></span></span>` : ''}`));
    $('trboxes').innerHTML = out.join('');
    for (const el of $('trboxes').querySelectorAll('[data-box]')) place(el);
  }
  // Gespeicherte Lage anwenden; ein Fenster kann nie ganz aus der Karte rutschen.
  function place(el) {
    if (el.dataset.box === 'dot') { const f = opts.box[bk('dot')]?.f || 1; el.style.transform = `scale(${f})`; el.style.setProperty('--f', f); return; }
    const o = opts.box[bk(el.dataset.box)] || {}, f = o.f || auto(el.dataset.box);
    el.style.setProperty('--f', f);
    const put = (x, y) => { el.style.transform = x || y || f !== 1 ? `translate(${x}px,${y}px) scale(${f})` : ''; };
    let x = o.x || 0, y = o.y || 0;
    put(x, y);
    if (!x && !y) return;
    const r = el.getBoundingClientRect(), p = $('trmap').getBoundingClientRect(), dx = clamp(r.left, p.left - r.width + 40, p.right - 40) - r.left, dy = clamp(r.top, p.top, p.bottom - 30) - r.top;
    if (dx || dy) put(x + dx, y + dy);
  }
  // Ohne eigene Größe passt sich der Tacho einer niedrigen Karte an.
  const auto = name => name === 'tacho' ? in3d() ? clamp(($('trmap').clientHeight - 180) / 300, 0.45, 0.75) : clamp(($('trmap').clientHeight - 60) / 240, 0.5, 1) : 1;
  // Rand zum Ändern der Größe: innen 14 px, außen 12 px (.trbx::before), an den Ecken 28 px. Kleine Fenster behalten eine Mitte zum Verschieben.
  const side = (a, b, max) => (a < max && a <= b ? -1 : b < max ? 1 : 0);
  function edgeOf(el, e) {
    const r = el.getBoundingClientRect(), l = e.clientX - r.left, t = e.clientY - r.top, h = max => side(l, r.width - l, Math.min(max, r.width / 4)), v = max => side(t, r.height - t, Math.min(max, r.height / 4));
    const x = h(14), y = v(14);
    return x && !y ? [x, v(28)] : y && !x ? [h(28), y] : [x, y];
  }
  function boxDrag(el, e) {
    const name = el.dataset.box, key = bk(name), o = { x: 0, y: 0, f: auto(name), ...opts.box[key] }, r = el.getBoundingClientRect(), [kx, ky] = edgeOf(el, e), p = $('trmap').getBoundingClientRect(), x0 = e.clientX, y0 = e.clientY;
    if (!kx && !ky && name === 'dot') return null;
    const org = getComputedStyle(el).transformOrigin.split(' ').map((v, i) => parseFloat(v) / (i ? el.offsetHeight : el.offsetWidth) || 0);
    return { move: ev => {
      const dx = ev.clientX - x0, dy = ev.clientY - y0;
      if (!kx && !ky) opts.box[key] = { ...o, x: o.x + clamp(dx, Math.min(0, p.left - r.left), Math.max(0, p.right - r.right)), y: o.y + clamp(dy, Math.min(0, p.top - r.top), Math.max(0, p.bottom - r.bottom)) };
      else { // Gegenüberliegende Kante bleibt stehen
        const rx = (r.width + kx * dx) / r.width, ry = (r.height + ky * dy) / r.height, nf = clamp(o.f * (kx && ky ? (rx + ry) / 2 : kx ? rx : ry), 0.5, 2), dw = r.width * (nf / o.f - 1), dh = r.height * (nf / o.f - 1);
        opts.box[key] = { f: nf, x: o.x + (kx < 0 ? (org[0] - 1) * dw : org[0] * dw), y: o.y + (ky < 0 ? (org[1] - 1) * dh : org[1] * dh) };
      }
      place(el);
    }, up: save };
  }

  // ---------- Rechtsklick: Teile ein- und ausblenden ----------
  // Je Element: Überschrift und seine Teile [Name, Beschriftung, CSS-Auswahl]
  const PARTS = {
    tacho: ['Tacho', [['g', 'Gas', '.trtch>.v:last-child'], ['b', 'Bremse', '.trtch>.v:nth-child(2)'], ['s', 'Lenkung', '.trtch>span:first-child']]],
    live: ['Live-Werte', [['g', 'Gas', '.trhud>:nth-child(2)'], ['b', 'Bremse', '.trhud>:nth-child(3)'], ['s', 'Lenkung', '.trhud>:nth-child(4)']]],
    holo: ['Info am Punkt', [['g', 'Gas', '.trholo>:nth-child(3)'], ['b', 'Bremse', '.trholo>:nth-child(4)']]],
    car: ['Auto', [['t', 'Reifentemperatur', '.trcar [data-w]>:nth-child(1)'], ['p', 'Reifendruck', '.trcar [data-w]>:nth-child(2)'], ['w', 'Profil', '.trcar [data-w]>:nth-child(3)'], ['b', 'Bremstemperatur', '.trcar [data-w]>:nth-child(4)'], ['e', 'TC, ABS und Bias', '.carbx>.s']]],
    spdA: ['Werte unten links', [['n', 'Gang', '[data-box=spdA]>:first-child>span'], ['v', 'Speed', '[data-box=spdA]>:nth-child(2)'], ['g', 'Gas', '[data-box=spdA]>:nth-child(3)'], ['b', 'Bremse', '[data-box=spdA]>:nth-child(4)']]],
    spdB: ['Werte unten rechts', [['n', 'Gang', '[data-box=spdB]>:first-child>span'], ['v', 'Speed', '[data-box=spdB]>:nth-child(2)'], ['g', 'Gas', '[data-box=spdB]>:nth-child(3)'], ['b', 'Bremse', '[data-box=spdB]>:nth-child(4)']]],
    legend: ['Legende', []], diff: ['Zeitabstand', []], mini: ['Streckenbild', []], turn: ['Kurvenwerte', []],
    corners: ['Kurven', []], sectors: ['Sektoren', []], track: ['Strecke', []], trace: ['Verläufe', []],
  };
  const WHOLE = { legend: '[data-box=legend]', diff: '[data-box=diff]', mini: '#trminiw', spdA: '[data-box=spdA]', spdB: '[data-box=spdB]' };
  function hide() {
    let el = $('troff');
    if (!el) { el = document.createElement('style'); el.id = 'troff'; document.head.append(el); }
    const css = opts.off.map(k => { const [n, p] = k.split('.'); return p ? PARTS[n]?.[1].find(x => x[0] === p)?.[2] : WHOLE[n]; }).filter(Boolean);
    el.textContent = css.length ? css.join(',') + '{display:none!important}' : '';
  }
  // Welches Element liegt unter der Maus? null = Karte oder Zeitleiste selbst
  function targetOf(e) {
    const b = e.target.closest('[data-box]')?.dataset.box;
    if (b) return { name: b === 'dot' ? 'tacho' : b.startsWith('car') ? 'car' : b, box: b };
    const row = e.target.closest('.trname')?.parentElement.dataset.row;
    if (row) return { name: 'trace', row };
    const s = e.target.closest('.trcs,.trsx,.trwx');
    if (s) return { name: s.matches('.trcs') ? 'corners' : s.matches('.trsx') ? 'sectors' : 'track' };
    const inside = el => { const r = el.getBoundingClientRect(); return r.width && getComputedStyle(el).visibility !== 'hidden' && e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom; };
    return !V.rp.on && [...document.querySelectorAll('.trholo')].some(inside) ? { name: 'holo' } : null;
  }
  function openCtx(t, e) {
    const r = $('trpop').parentElement.getBoundingClientRect();
    V.ctx = { ...t, x: e.clientX - r.left, y: e.clientY - r.top }; V.pick = V.menu = null; pop();
    const m = $('trpop').querySelector('.ctx');
    V.ctx.x = clamp(V.ctx.x, 0, Math.max(0, r.width - m.offsetWidth)); V.ctx.y = clamp(V.ctx.y, 0, Math.max(0, r.height - m.offsetHeight));
    m.style.left = V.ctx.x + 'px'; m.style.top = V.ctx.y + 'px';
  }
  function ctxMenu() {
    const { name, row, box: b, x, y } = V.ctx, [title0, parts] = PARTS[name], m = mode(), title = name === 'holo' && in3d() ? 'Info am Fahrzeug' : title0;
    const chk = (act, k, t, on) => `<label class="trck"><span>${t}</span><input type="checkbox" data-tr="${act}" data-k="${k}" ${on ? 'checked' : ''}></label>`;
    return `<div class="trpop ctx" role="dialog" aria-label="${title}" style="left:${x}px;top:${y}px"><b>${title}</b>
      ${name === 'tacho' ? `<span class="trseg">${[['big', 'Groß'], ['dot', 'Am Fahrer']].map(([k, t]) => `<button type="button" class="${opts.tacho[tk()] === k ? 'on' : ''}" data-tr="ctxtacho" data-k="${k}" aria-pressed="${opts.tacho[tk()] === k}">${t}</button>`).join('')}</span>` : ''}
      ${name === 'tacho' && opts.tacho[tk()] === 'dot' ? '' : parts.map(([k, t]) => chk('off', name + '.' + k, t, !opts.off.includes(name + '.' + k))).join('')}
      ${name === 'trace' ? Object.entries(TRACES).filter(([k]) => k !== 'dt' || V.b).map(([k, T]) => chk('trace', k, T.t, opts.traces[m].includes(k))).join('') : ''}
      ${b && opts.box[bk(b)] ? `<button type="button" class="btn" data-tr="ctxreset" data-k="${b}">Größe und Platz zurücksetzen</button>` : ''}
      <button type="button" class="btn" data-tr="ctxhide" data-k="${row || ''}">${name === 'trace' ? esc(TRACES[row].t) + ' ausblenden' : 'Ausblenden'}</button></div>`;
  }
  function hideWhole(name, row) {
    if (name === 'tacho') opts.tacho[tk()] = 'off';
    else if (name === 'live' || name === 'holo') opts[name] = false;
    else if (['car', 'corners', 'sectors', 'track'].includes(name)) opts.panels = opts.panels.filter(x => x !== name);
    else if (name === 'trace') opts.traces[mode()] = opts.traces[mode()].filter(x => x !== row);
    else if (name === 'turn') { clearFocus(); return fit(); }
    else if (!opts.off.includes(name)) opts.off = [...opts.off, name];
    save();
  }

  // ---------- Fenster im Vordergrund: Anpassen, Setup, Rundenauswahl ----------
  // Zeilen des Setup-Vergleichs: [Name, Schlüssel aus der LMU-Garage]. „F*“/„R*“ = linkes und rechtes Rad der Achse.
  const axle = (name, key) => [[name + ' vorn', key + '-W_F*'], [name + ' hinten', key + '-W_R*']];
  const SETUP = [
    ['Aerodynamik', [['Heckflügel', 'VM_REAR_WING'], ['Frontflügel', 'VM_FRONT_WING'], ...axle('Bodenfreiheit', 'WM_RIDEHEIGHT'), ['Kühler Wasser', 'VM_WATER_RADIATOR'], ['Kühler Öl', 'VM_OIL_RADIATOR'], ['Belüftung vorn', 'VM_BRAKE_DUCTS'], ['Belüftung hinten', 'VM_BRAKE_DUCTS_REAR']]],
    ['Reifen', [['Mischung vorn', 'VM_FRONT_TIRE_COMPOUND'], ['Mischung hinten', 'VM_REAR_TIRE_COMPOUND'], ...axle('Druck', 'WM_PRESSURE'), ...axle('Sturz', 'WM_CAMBER'), ['Spur vorn', 'VM_FRONT_TOEIN'], ['Spur hinten', 'VM_REAR_TOEIN']]],
    ['Fahrwerk', [...axle('Feder', 'WM_SPRING'), ['Stabi vorn', 'VM_FRONT_ANTISWAY'], ['Stabi hinten', 'VM_REAR_ANTISWAY'], ...axle('Packer', 'WM_PACKERS'), ...axle('Druckstufe langsam', 'WM_SLOWBUMP'), ...axle('Druckstufe schnell', 'WM_FASTBUMP'), ...axle('Zugstufe langsam', 'WM_SLOWREBOUND'), ...axle('Zugstufe schnell', 'WM_FASTREBOUND')]],
    ['Bremse und Elektronik', [['Bias', 'VM_BRAKE_BALANCE'], ['Bremsdruck', 'VM_BRAKE_PRESSURE'], ['Migration', 'VM_BRAKE_MIGRATION'], ['TC', 'VM_TRACTIONCONTROLMAP'], ['TC-Cut', 'VM_TRACTIONCONTROLPOWERCUTMAP'], ['TC-Slip', 'VM_TRACTIONCONTROLSLIPANGLEMAP'], ['ABS', 'VM_ANTILOCKBRAKESYSTEMMAP'], ['Rekuperation', 'VM_REGEN_LEVEL'], ['E-Motor', 'VM_ELECTRIC_MOTOR_MAP']]],
    ['Antrieb und Sprit', [['Diff-Vorspannung', 'VM_DIFF_PRELOAD'], ['Übersetzung', 'VM_RATIO_SET'], ['Drehzahlgrenze', 'VM_REV_LIMITER'], ['Gemisch', 'VM_ENGINE_MIXTURE'], ['Lenkwinkel', 'VM_STEER_LOCK'], ['Sprit', 'VM_FUEL_CAPACITY'], ['Virtuelle Energie', 'VM_VIRTUAL_ENERGY']]],
  ];
  function setupBox() {
    const R = V.runs, val = (r, key) => !r.setup ? '–' : key.includes('*') ? (() => { const [a, b] = ['L', 'R'].map(side => r.setup[key.replace('*', side)] ?? '–'); return a === b ? a : a + ' | ' + b; })() : r.setup[key] ?? '–';
    const both = R.length > 1 && R.every(r => r.setup), none = !R.some(r => r.setup);
    const number = s => { const m = String(s).match(/^\s*([-+]?\d+(?:[.,]\d+)?)\s*([^\d|:]*)$/); return m ? [parseFloat(m[1].replace(',', '.')), m[2].trim(), (m[1].split(/[.,]/)[1] || '').length] : null; };
    let changes = 0;
    const groups = SETUP.map(([g, rows]) => [g, rows.map(([label, key]) => ({ label, v: R.map(r => val(r, key)) })).filter(x => x.v.some(v => v !== '–')).map(x => {
      const diff = both && x.v[0] !== x.v[1], p = diff && number(x.v[0]), q = diff && number(x.v[1]);
      if (diff) changes++;
      return { ...x, diff, delta: p && q && p[1] === q[1] ? (p[0] > q[0] ? '+' : '−') + de(Math.abs(p[0] - q[0]), Math.max(p[2], q[2])) : diff ? '≠' : '' };
    })]).map(([g, rows]) => [g, both && !opts.setupAll ? rows.filter(x => x.diff) : rows]).filter(x => x[1].length);
    const cols = `grid-template-columns:minmax(0,1.3fr) repeat(${R.length},minmax(0,1fr))${both ? ' 62px' : ''}`;
    return `<div class="trpop setup" role="dialog" aria-label="Setup"><div class="trph"><span class="grow"><b>Setup</b><span class="s">${none ? 'nicht aufgezeichnet' : both ? changes ? changes + (changes === 1 ? ' Unterschied' : ' Unterschiede') : 'Beide Setups sind gleich' : R.length > 1 ? 'Nur von einer Runde vorhanden' : ''}</span></span>
      ${both ? `<span class="trseg">${[[false, 'Unterschiede'], [true, 'Alle']].map(([v, t]) => `<button type="button" class="${opts.setupAll === v ? 'on' : ''}" data-tr="setupall" data-k="${v ? 1 : ''}" aria-pressed="${opts.setupAll === v}">${t}</button>`).join('')}</span>` : ''}<button type="button" class="ibtn" data-tr="setup" aria-label="Setup schließen">${icon('x', 15)}</button></div>
      ${none ? '<div class="s trpad">Für diese Runden gibt es kein Setup. Es wird bei neuen Trainingsrunden mit aufgezeichnet. Bei Team-Runden ist es nur dabei, wenn der Fahrer es mitteilt.</div>' : `<div class="trsh" style="${cols}"><span></span>${R.map((r, i) => `<span style="background:${i ? 'rgba(167,139,250,.14)' : 'rgba(255,176,32,.12)'}"><b style="color:${i ? '#B9A3FB' : AMBER}">${esc(r.name)}</b><span class="s mono">${lapTime(r.time)}</span></span>`).join('')}</div>
      <div class="trsb">${groups.map(([g, rows]) => `<div class="trsg"><span class="lbl">${g}</span>${rows.map(x => `<div style="${cols}"><span>${x.label}</span>${x.v.map(v => `<span class="mono" style="${x.diff ? 'color:var(--text)' : ''}">${esc(v)}</span>`).join('')}${both ? `<span class="r">${x.delta ? `<b class="mono trdl">${x.delta}</b>` : ''}</span>` : ''}</div>`).join('')}</div>`).join('')}</div><div class="trsf">${R.some(r => r.svm) ? R.map((r, i) => r.svm ? `<button type="button" class="btn" data-tr="svm" data-k="${i}">${badge(i)} ${V.saved?.i === i ? V.saved.t : 'Setup-Datei speichern'}</button>` : '').join('') : '<span class="s">Die Setup-Datei gibt es bei Runden ab Version 0.8.0.</span>'}</div>`}</div>`;
  }
  async function saveSvm(i) {
    const v = V, r = v.runs[i], [kind, id] = [r.key[0], r.key.slice(2)], say = t => { if (V !== v) return; v.saved = t && { i, t }; pop(); };
    const res = await cmd('saveSetup', { ...(kind === 'L' ? { local: id } : { path: id }), name: r.name }).catch(() => null);
    if (res?.canceled) return;
    say(res?.ok ? 'Gespeichert ✓' : 'Hat nicht geklappt');
    setTimeout(say, 4000);
  }
  function viewMenu() {
    const m = mode(), list = opts.traces[m], d3 = in3d(), vis = (k, t) => chk('off', k, t, !opts.off.includes(k)), chk = (act, k, t, on) => `<label class="trck"><span>${t}</span><input type="checkbox" data-tr="${act}" data-k="${k}" ${on ? 'checked' : ''}></label>`;
    return `<div class="trpop view" role="dialog" aria-label="Ansicht anpassen"><div class="trph"><b class="grow">Ansicht anpassen</b><button type="button" class="trmini" data-tr="reset">Zurücksetzen</button><button type="button" class="ibtn" data-tr="menu" data-k="view" aria-label="Schließen">${icon('x', 15)}</button></div>
      <div class="trpre">${[['basic', 'Basis'], ['pedals', 'Gas & Bremse'], ['all', 'Alles']].map(([k, t]) => `<button type="button" class="btn" data-tr="preset" data-k="${k}">${t}</button>`).join('')}</div>
      <span class="s">Verläufe</span><div class="tr2">${Object.entries(TRACES).filter(([k]) => k !== 'dt' || V.b).map(([k, T]) => chk('trace', k, T.t, list.includes(k))).join('')}</div>
      <span class="s">${d3 ? 'In der 3D-Ansicht' : 'Auf der Karte'}</span><div class="tr2">${chk('opt', 'corners', 'Kurven-Nr.', opts.corners)}${chk('opt', 'holo', d3 ? 'Info am Fahrzeug' : 'Info am Punkt', opts.holo)}${chk('opt', 'apex', 'Apex', opts.apex)}${chk('opt', 'brakes', 'Bremsbereiche', opts.brakes)}${chk('opt', 'sectors', 'Sektoren', opts.sectors)}${chk('opt', 'curbs', 'Curbs', opts.curbs)}${d3 ? chk('opt', 'lines', 'Linien', opts.lines) + chk('opt', 'trees', 'Bäume', opts.trees) : ''}${V.b ? chk('opt', 'lineB', 'Linie von B', opts.lineB) : ''}${vis('legend', 'Legende')}${V.b ? vis('diff', 'Zeitabstand') : ''}${d3 || !V.b ? vis('mini', 'Streckenbild') : ''}${d3 ? vis('spdA', V.b ? 'Werte A links' : 'Werte links') + (V.b ? vis('spdB', 'Werte B rechts') : '') : ''}</div>
      ${d3 ? `<label class="trck"><span>Wetter und Tageszeit</span><select data-tr="sky">${[['lap', 'Wie in der Runde'], ['day', 'Tag'], ['dusk', 'Abend'], ['night', 'Nacht'], ['rain', 'Regen'], ['off', 'Neutral']].map(([k, t]) => `<option value="${k}" ${opts.sky === k ? 'selected' : ''}>${t}</option>`).join('')}</select></label><label class="trck"><span>Scheinwerfer</span><select data-tr="lamps">${[['lap', 'Wie in der Runde'], ['on', 'An'], ['off', 'Aus']].map(([k, t]) => `<option value="${k}" ${opts.lamps === k ? 'selected' : ''}>${t}</option>`).join('')}</select></label>` : ''}
      <label class="trck"><span>Tacho</span><select data-tr="tacho">${[['big', 'Groß'], ['dot', 'Am Fahrer'], ['off', 'Aus']].map(([k, t]) => `<option value="${k}" ${opts.tacho[tk()] === k ? 'selected' : ''}>${t}</option>`).join('')}</select></label>
      </div>`;
  }
  function picker() {
    const other = V.pick === 'a' ? V.b : V.a, all = laps().filter(l => l.track === V.a.track);
    const f = V.pickCar === 'same' ? 'car:' + (other || V.a).car : V.pickCar;
    const fit = all.filter(l => carMatch(f, l) && (!V.pickTank || l.tank === V.pickTank)).sort((x, y) => y.valid - x.valid || x.time - y.time), best = fit.find(l => l.valid)?.time, mine = TrainingHome.ownBest(all);
    const row = l => { const cur = l.key === sel.a ? 0 : V.b && l.key === sel.b ? 1 : -1; return `<button type="button" class="trpr ${cur === (V.pick === 'a' ? 0 : 1) ? 'on' : ''}" data-tr="take" data-key="${esc(l.key)}">${cur < 0 ? '<span></span>' : badge(cur)}<span class="trwho"><span class="t">${esc(l.name)} <span class="s">${when(l.at)}${l.valid ? l.own ? l.shared ? ' · geteilt' : ' · nur lokal' : '' : ` · <span style="color:var(--amber)">${esc(l.reason || 'ungültig')}</span>`}</span></span></span><span class="s">${esc(l.car || '–')}</span><span class="s">${esc(l.tank || '–')}${l.tankPct != null ? ' ' + l.tankPct + ' %' : ''}</span><b class="mono" style="color:${(l.time === best && l.valid) || mine.has(l.key) ? '#B9A3FB' : 'var(--text)'}">${lapTime(l.time)}</b><span class="mono s r">${l.valid && l.time !== best ? gap(l.time - best) : ''}</span></button>`; };
    const group = (t, s, list, empty) => `<div class="trpg"><b>${t}</b><span class="s">${s}</span></div>${list.length ? list.map(row).join('') : `<div class="s trpe">${empty}</div>`}`;
    return `<div class="trpop pick ${V.pick}" role="dialog" aria-label="Runde wählen"><div class="trph"><b class="grow">${V.b ? 'Runde ' + V.pick.toUpperCase() + ' wählen' : 'Runde wählen'}</b><span class="trseg">${[['', 'Alle'], ['Quali', 'Quali'], ['Mittel', 'Mittel'], ['Voll', 'Voll']].map(([k, t]) => `<button type="button" class="${V.pickTank === k ? 'on' : ''}" data-tr="ptank" data-k="${k}" aria-pressed="${V.pickTank === k}">${t}</button>`).join('')}</span><button type="button" class="ibtn" data-tr="pick" data-k="" aria-label="Schließen">${icon('x', 15)}</button></div>
      <select data-tr="pcar" aria-label="Fahrzeug filtern">${carOptions(all, f)}</select>${group('Meine Runden', 'auf diesem PC, auch ohne Internet', fit.filter(l => l.own), 'Keine eigene Runde passt.')}${group('Vom Team geteilt', '', fit.filter(l => !l.own), offline ? 'Ohne Internet. Team-Runden erscheinen, sobald du wieder verbunden bist.' : 'Keine geteilten Runden.')}</div>`;
  }
  function pop() {
    const el = $('trpop'), top = el.firstElementChild?.scrollTop || 0, same = el.dataset.k, now = V.pick ? 'pick' + V.pick : V.menu || (V.ctx ? 'ctx' : '');
    el.dataset.k = now;
    el.innerHTML = (V.setup ? setupBox() : '') + (V.menu === 'view' ? viewMenu() : '') + (V.pick ? picker() : '') + (V.ctx ? ctxMenu() : '');
    if (same === now && el.firstElementChild) el.firstElementChild.scrollTop = top;
    $('trmenub').setAttribute('aria-expanded', V.menu === 'view');
  }

  // ---------- Bei jedem Bild: Punkte, Werte, Kamera ----------
  function draw() {
    const map = $('trmap'), svg = $('trsvg');
    if (!V || !svg) return;
    const d3 = in3d();
    const W = map.clientWidth || 600, H = map.clientHeight || 360, scale = Math.max(V.box.w / W, V.box.h / H) / V.zoom; // Meter je Pixel
    const dA = distAt(V.a, V.t), sel = V.rp.on && V.rp.sel;
    const tB = V.b ? sel && opts.sync ? A.timeAt(V.b, sel[0], V.len) + V.t - tA(sel[0]) : V.t : 0, ds = V.b ? [dA, distAt(V.b, tB)] : [dA], who = V.b && (d3 || opts.lineB) ? V.who : 0;
    const cars3 = d3 && V.m3.frame({ ...V.s3, ...(V.s3.weather === 'lap' ? { weather: Sky3D.at(V.runs[who] || V.a, who ? tB : V.t) } : {}), lights: V.runs.map((r, i) => (opts.lamps === 'lap' ? Sky3D.lights(r, i ? tB : V.t) : +(opts.lamps === 'on'))), tA: V.t, tB: clamp(tB, 0, V.b ? V.b.time : 0), on: who });
    if (opts.follow && V.zoom > 1) [V.cx, V.cy] = posAt(V.runs[who], ds[who]);
    const x0 = V.cx - W * scale / 2, y0 = V.cy - H * scale / 2;
    svg.setAttribute('viewBox', `${x0} ${y0} ${W * scale} ${H * scale}`);
    V.view = { x0, y0, scale };
    const px = p => [(p[0] - x0) / scale, (p[1] - y0) / scale], seen = ([x, y], m = 0) => x > m && x < W - m && y > m && y < H - m;
    const spots = [];
    V.runs.forEach((r, i) => {
      const m = ds[i], c = r.c, p = posAt(r, m), dot = $('trdot' + i), h = $('trholo' + i), q = d3 ? cars3[i] : px(p);
      dot.setAttribute('cx', p[0]); dot.setAttribute('cy', p[1]); dot.setAttribute('r', 7 * scale);
      const g = Math.round(A.at(c, 'g', m) * 100), b = Math.round(A.at(c, 'b', m) * 100), v = Math.round(A.at(c, 'v', m)), n = gear(c, m), show = opts.holo && q && seen(q) && (!i || opts.lineB);
      h.style.display = show ? 'block' : 'none';
      if (show) {
        spots.push({ h, x: q[0], y: q[1] });
        const [vb, gb, bb] = h.querySelectorAll('b'), [ub, uc] = h.querySelectorAll('u');
        vb.textContent = v; h.querySelector('.v span').textContent = n; gb.textContent = g + ' %'; bb.textContent = b + ' %'; ub.style.width = g + '%'; uc.style.width = b + '%';
      }
      const hud = $('trhud' + i);
      if (hud) { const s = clamp(A.at(c, 's', m), -1, 1), u = hud.querySelectorAll('u'); hud.querySelector('b.mono').textContent = v; hud.querySelector('b.g').textContent = n; u[0].style.width = g + '%'; u[1].style.width = b + '%'; u[2].style.width = Math.abs(s) * 50 + '%'; u[2].style.marginLeft = 50 + Math.min(0, s) * 50 + '%'; }
      const spd = d3 && $('trboxes').querySelector(i ? '[data-box=spdB]' : '[data-box=spdA]');
      if (spd) { const u = spd.querySelectorAll('u'); spd.querySelector('span.mono').textContent = 'Gang ' + n; spd.querySelector('b.mono').textContent = v; u[0].style.width = g + '%'; u[1].style.width = b + '%'; }
      if ($('trcar' + i)) carBox(r, i, i ? tB : V.t);
      if (!i && $('trtn')) tachoAt(c, m, v, n, g, b, q, H, W);
      const md = $('trminid' + i);
      if (md) { md.setAttribute('cx', p[0]); md.setAttribute('cy', p[1]); $('trminiw').style.display = d3 || V.zoom > 1.4 ? '' : 'none'; }
    });
    // Info über dem Punkt, oben am Rand darunter. Zwei Fenster nie übereinander: sonst links und rechts der Mitte.
    const BW = 142, BH = 88, at = spots.map(s => ({ x: s.x - BW / 2, y: s.y - BH - 12 >= 0 ? s.y - BH - 12 : s.y + 14 })), [p, q] = at;
    if (q && Math.abs(p.x - q.x) < BW + 6 && Math.abs(p.y - q.y) < BH + 6) {
      const mid = (spots[0].x + spots[1].x) / 2, first = spots[0].x <= spots[1].x ? p : q, y = Math.min(p.y, q.y);
      first.x = mid - BW - 6; (first === p ? q : p).x = mid + 6; p.y = q.y = y;
    }
    at.forEach((b, i) => { spots[i].h.style.transform = `translate(${b.x}px,${b.y}px)`; });
    if (!d3) flat(scale, px, seen, spots);
    const [r0, r1] = range(), cur = $('trcur'), cur2 = $('trcur2');
    cur.style.left = dA / V.len * 100 + '%';
    if (cur2) { cur2.style.left = (dA - r0) / (r1 - r0) * 100 + '%'; cur2.style.display = dA >= r0 && dA <= r1 ? '' : 'none'; }
    for (const k of traceList()) { const e = $('trv-' + k); if (e) e.innerHTML = traceVal(k, dA); }
    if (V.dl && $('trnow')) { const d = deltaAt(dA); $('trnow').textContent = gap(d); $('trnow').style.color = ink(d); }
    $('trplay').textContent = V.playing ? '❚❚' : '▶'; $('trplay').setAttribute('aria-label', V.playing ? 'Pause' : 'Abspielen');
    $('trclock').textContent = clock(V.t);
  }
  // Was nur zur Karte gehört: Ziellinie, Curbs, Zeitgewinn, Beschriftung
  function flat(scale, px, seen, spots) {
    const w = Math.max(1.3, 3 * scale), dash = Math.max(2.5, 5 * scale), [white, red] = $('trcurbs').children;
    if (red) { white.setAttribute('stroke-width', w); red.setAttribute('stroke-width', w); red.setAttribute('stroke-dasharray', `${dash} ${dash}`); }
    // Ziellinie in Metern (so breit wie die Strecke, zoomt mit) an Meter 0; fehlt, wenn keine Runde dort beginnt.
    const fin = $('trfin'), o0 = V.outline[0], at0 = V.runs.find(r => r.c.d[0] < 30);
    fin.style.display = at0 ? '' : 'none';
    if (at0 && !V.finSet) {
      const d0 = at0.c.d[0], p0 = V.outline.length >= 50 && o0.d <= 10 ? A.point(o0.x, o0.z) : posAt(at0, d0), a0 = posAt(at0, d0), a1 = posAt(at0, d0 + 10);
      fin.setAttribute('transform', `translate(${p0[0]} ${p0[1]}) rotate(${Math.atan2(a1[1] - a0[1], a1[0] - a0[0]) * 180 / Math.PI + 90})`); V.finSet = true;
    }
    $('trgain').style.display = V.zoom <= 1.6 ? '' : 'none';
    const gl = $('trgl'); if (gl) gl.style.display = V.zoom <= 1.6 ? '' : 'none';
    labels(px, seen, scale, spots);
  }
  const deltaAt = m => { const f = clamp(m / V.len, 0, 1) * (V.dl.length - 1), i = Math.min(V.dl.length - 2, Math.floor(f)); return V.dl[i].dt + (V.dl[i + 1].dt - V.dl[i].dt) * (f - i); };
  const nearest = (c, k, m) => { let lo = 0, hi = c.d.length - 1; while (hi - lo > 1) { const q = (lo + hi) >> 1; if (c.d[q] <= m) lo = q; else hi = q; } return c[k] ? c[k][lo] : null; };
  // Beim Schalten meldet LMU kurz Leerlauf; dann zählt der nächste eingelegte Gang.
  const gear = (c, m) => { let n = nearest(c, 'n', m); for (let k = 4; !n && k <= 40 && A.at(c, 'v', m) > 15; k += 4) n = nearest(c, 'n', m + k); return n < 0 ? 'R' : n || 'N'; };
  function traceVal(k, m) {
    const T = TRACES[k];
    if (k === 'dt') { const d = deltaAt(m); return `<span style="color:${ink(d)}">${gap(d)} s</span>`; }
    return V.runs.map((r, i) => {
      let v = null;
      if (k === 'abs' || k === 'tc') v = r.c[k] ? nearest(r.c, k, m) ? 'an' : 'aus' : '–';
      else if (k === 'aid') v = r.c.abs ? nearest(r.c, 'abs', m) ? 'ABS' : nearest(r.c, 'tc', m) ? 'TC' : '–' : '–';
      else if (k === 'n') v = r.c.n ? gear(r.c, m) : '–';
      else { const x = r.c[k] ? (k === 'edge' ? nearest(r.c, k, m) : A.at(r.c, k, m)) : null; v = x == null ? '–' : de(x * (T.k || 1), T.n || 0); }
      return `<span style="color:${traceInk(k, i) === VIOLET ? '#B9A3FB' : traceInk(k, i)}">${v}${V.b || v === '–' ? '' : T.u || ''}</span>`;
    }).join('') + (V.b && T.u ? `<span class="s">${T.u.trim()}</span>` : '');
  }
  function labels(px, seen, scale, spots) {
    const out = [], M = $('trmap');
    if (opts.corners) V.ranges.forEach((k, i) => {
      const [x1, y1] = posAt(V.ref, k.d - 25), [x2, y2] = posAt(V.ref, k.d + 25), p = posAt(V.ref, k.d), n = normal(V.ref, k.d);
      const inner = Math.sign(((x1 + x2) / 2 - p[0]) * n[0] + ((y1 + y2) / 2 - p[1]) * n[1]) || 1, r = 8 + (V.b && V.zoom <= 1.6 ? 26 : 17) * scale; // außen an der Kurve
      const q = px([p[0] - inner * n[0] * r, p[1] - inner * n[1] * r]);
      if (!seen(q, 12) || spots.some(s => Math.hypot(s.x - q[0], s.y - q[1]) < 22)) return;
      const d = V.b && V.zoom <= 1.6 ? segGap(k.seg) : 0;
      out.push(`<span class="trlbl mono" style="left:${q[0]}px;top:${q[1]}px">T${esc(k.n)}${Math.abs(d) >= 0.05 ? `<b style="color:${ink(d)}">${gap(d).slice(0, -1)}</b>` : ''}</span>`);
    });
    if (opts.sectors && V.sectors) [0, ...V.sectors].forEach((d, i) => { if (d == null) return; const p = posAt(V.ref, d), n = normal(V.ref, d), r = 10 + 14 * scale, q = px([p[0] + n[0] * r, p[1] + n[1] * r]); if (seen(q, 8)) out.push(`<span class="trsl mono" style="left:${q[0]}px;top:${q[1]}px">S${i + 1}</span>`); });
    if (opts.apex) V.runs.forEach((r, i) => { if (i && !opts.lineB) return; V.stats[i].forEach((s, j) => { if (!s) return; const q = px(posAt(r, s.apex)); if (!seen(q)) return; const o = V.b ? V.stats[1 - i][j] : null, hit = !o || A.offset(r.c, V.runs[1 - i].c, s.apex) <= 1; out.push(`<span class="trap" style="left:${q[0]}px;top:${q[1]}px;border-color:${COL[i]};background:${hit ? COL[i] : 'transparent'}"></span>`); }); });
    if (M) $('trlabels').innerHTML = out.join('');
  }
  function tachoAt(c, m, v, n, g, b, at, H, W) {
    const rpm = c.r ? A.at(c, 'r', m) : 0, hot = rpm > maxRpm() * 0.93;
    $('trtn').textContent = n; $('trtv').textContent = v;
    $('trarc').setAttribute('d', arc(135, Math.max(135.5, angle(rpm)), 96)); $('trarc').setAttribute('stroke', hot ? RED : AMBER);
    if ($('trtb')) { $('trtb').style.height = b + '%'; $('trtg').style.height = g + '%'; const s = A.at(c, 's', m); $('trsteer').style.transform = `rotate(${s * 200}deg)`; $('trst').textContent = Math.round(s * 100) + ' %'; }
    const db = $('trdotbox'); if (db) { db.style.display = at ? '' : 'none'; if (!at) return; const [x, y] = at, f = opts.box[bk('dot')]?.f || 1, w = 104 * f; db.style.left = clamp(x + 18, 0, W - w) + 'px'; db.style.top = clamp(y + 14 + w > H ? y - w - 14 : y + 14, 0, Math.max(0, H - w)) + 'px'; }
  }
  // Werte vom Auto zur Zeit t dieser Runde (Räder in Kelvin aufgezeichnet)
  // Reifen ab angezeigten 70 °C grün
  const tyreInk = t => t == null ? '#6B7380' : t < 69.5 ? '#4FA8E8' : t <= 95 ? GREEN : t <= 105 ? AMBER : RED;
  function carBox(r, i, at) {
    const s = r.slow, t = s.t || [], el = $('trcar' + i);
    let lo = 0, hi = t.length - 1; while (hi - lo > 1) { const m = (lo + hi) >> 1; if (t[m] <= at) lo = m; else hi = m; }
    if (el.dataset.j === String(lo)) return;
    el.dataset.j = lo;
    const v = k => s[k] ? s[k][lo] : null, u = (x, n, e) => x == null ? '–' : de(x, n) + e;
    WHEELS.forEach((w, k) => {
      const temp = v('tempM' + w) == null ? null : v('tempM' + w) - 273.15, c = tyreInk(temp), [a, b, d, e] = el.querySelector(`[data-w=${w}]`).children;
      a.textContent = u(temp, 0, '°'); a.style.color = c; b.textContent = u(v('press' + w), 0, ' kPa'); d.textContent = u(v('wear' + w) == null ? null : v('wear' + w) * 100, 0, ' %'); e.textContent = 'Br. ' + u(v('brakeTemp' + w), 0, '°');
      el.style.setProperty('--w' + k, c);
    });
    const bias = v('bias');
    $('trset' + i).innerHTML = `TC ${v('tcSet') ?? '–'} · TC-Cut ${v('tcCut') ?? '–'} · TC-Slip ${v('tcSlip') ?? '–'}<br>ABS ${v('absSet') ?? '–'} · Bias ${bias == null ? '–' : ((1 - bias) * 100).toFixed(1) + ':' + (bias * 100).toFixed(1)}`;
  }

  // ---------- Abspielen und Zoom ----------
  function seek(m) { V.t = tA(clamp(m, 0, V.len)); draw(); }
  const loopOf = () => { if (V.rp.on) return V.rp.sel; if (V.focus >= 0 || V.sector >= 0) return range(); return null; };
  function play(on) {
    if (!V) return;
    V.playing = on; V.last = 0; cancelAnimationFrame(V.raf);
    if (on) V.raf = requestAnimationFrame(tick); else draw();
  }
  function tick(now) {
    if (!V || !V.playing || !$('trsvg')) return;
    const dt = V.last ? Math.min(0.25, (now - V.last) / 1000) : 0, L = loopOf(), from = L ? tA(L[0]) : V.a.c.t[0], to = L ? tA(L[1]) : V.a.time;
    V.last = now; V.t += dt * opts.speed;
    if (V.t >= to || V.t < from - 0.01) V.t = from;
    draw();
    V.raf = requestAnimationFrame(tick);
  }
  function stop() { if (V) { V.playing = false; cancelAnimationFrame(V.raf); close3d(); } V = null; }
  function zoom(f, at) {
    const z = clamp(V.zoom * f, 1, 40);
    if (at && V.view) { const wx = V.view.x0 + at[0] * V.view.scale, wy = V.view.y0 + at[1] * V.view.scale, k = V.zoom / z; V.cx = wx + (V.cx - wx) * k; V.cy = wy + (V.cy - wy) * k; } // Punkt unter der Maus bleibt stehen
    V.zoom = z;
    if (z === 1) fit(); else draw();
  }
  function fit() { V.zoom = 1; V.cx = V.box.x + V.box.w / 2; V.cy = V.box.y + V.box.h / 2; draw(); }
  function zoomTo([a, b]) {
    const p = stretch(V.ref, a, b, 10), xs = p.map(q => q[0]), ys = p.map(q => q[1]), w = Math.max(60, Math.max(...xs) - Math.min(...xs)), h = Math.max(60, Math.max(...ys) - Math.min(...ys));
    const W = $('trmap').clientWidth, H = $('trmap').clientHeight, s0 = Math.max(V.box.w / W, V.box.h / H);
    opts.follow = false; V.cx = (Math.max(...xs) + Math.min(...xs)) / 2; V.cy = (Math.max(...ys) + Math.min(...ys)) / 2; V.zoom = clamp(s0 / Math.max(w / Math.max(100, W - 340), h / Math.max(80, H - 110)), 1, 14);
  }

  // ---------- Bedienung ----------
  const flip = (list, k) => list.includes(k) ? list.filter(x => x !== k) : [...list, k];
  function click(t, e) {
    const act = t.dataset.tr, k = t.dataset.k;
    if (view !== 'lap' || !V) return home.click(act, t);
    switch (act) {
      case 'back': stop(); view = 'home'; return home.draw();
      case 'mode': if (k === mode()) return; if (k === 'one') { sel.b = null; return open({ keep: true }); } {
        const all = laps(), prev = all.find(l => l.key === lastB && l.key !== sel.a && l.track === V.a.track), best = all.filter(l => l.valid && l.key !== sel.a && l.track === V.a.track && l.car === V.a.car).sort((x, y) => x.time - y.time)[0], b = prev || best;
        if (b) { sel.b = b.key; return open({ keep: true }); }
        V.pick = 'b'; V.menu = null; return pop();
      }
      case 'swap': [sel.a, sel.b] = [sel.b, sel.a]; return open({ keep: true });
      case 'useref': { const b = V.b, on = t.classList.contains('on'); set('trainRef', on ? 'best' : 'pick'); if (!on) set('trainRefLap', { key: b.key, name: b.name, time: b.time, track: b.track, car: b.car }); return; }
      case 'pick': V.ctx = null; V.pick = V.pick === k ? null : k || null; V.menu = null; V.pickCar = 'same'; return pop();
      case 'ptank': V.pickTank = k; return pop();
      case 'take': { const key = t.dataset.key, side = V.pick, other = side === 'a' ? 'b' : 'a'; if (sel[other] === key) sel[other] = V.b ? sel[side] : null; sel[side] = key; V.pick = null; return open({ keep: true }); }
      case 'menu': V.menu = V.menu === k ? null : k; V.pick = null; return pop();
      case 'setup': V.setup = !V.setup; quickbar(); return pop();
      case 'setupall': opts.setupAll = !!k; save(); return pop();
      case 'panel': opts.panels = flip(opts.panels, k); save(); return refresh();
      case 'svm': return saveSvm(+k);
      case 'off': opts.off = flip(opts.off, k); save(); return refresh();
      case 'dim': opts.view3d = !!k; save(); return refresh();
      case 'cam': opts.cam = k; save(); V.m3.zoom(0); return refresh();
      case 'who': V.who = +k; return refresh();
      case 'ctxtacho': opts.tacho[tk()] = k; save(); return refresh();
      case 'ctxreset': delete opts.box[bk(k)]; V.ctx = null; save(); return refresh();
      case 'ctxhide': { const { name, row } = V.ctx; V.ctx = null; hideWhole(name, row); return refresh(); }
      case 'opt': opts[k] = !opts[k]; save(); if (k === 'follow' && opts.follow && V.zoom === 1) V.zoom = 9; return refresh();
      case 'trace': opts.traces[mode()] = flip(opts.traces[mode()], k); opts.open = true; save(); return refresh();
      case 'preset': { const all = Object.keys(TRACES).filter(x => x !== 'dt' || V.b); opts.traces[mode()] = k === 'all' ? all : (k === 'basic' ? ['dt', 'v', 'g', 'b'] : ['dt', 'g', 'b']).filter(x => all.includes(x)); opts.trScale = k === 'pedals' ? 1.8 : 1; opts.open = true; save(); return refresh(); }
      case 'reset': { const { list, team: teamSeen, view3d: d3 } = opts; Object.assign(opts, fresh(), { list, team: teamSeen, view3d: d3 }); save(); return refresh(); }
      case 'replay': V.rp = { on: !V.rp.on, sel: null, man: false, start: null, hov: null }; clearFocus(); if (V.rp.on) V.zoom = 1, V.cx = V.box.x + V.box.w / 2, V.cy = V.box.y + V.box.h / 2; play(false); return refresh();
      case 'rpman': V.rp.man = !!k; V.rp.start = null; rpbar(); return timeline(), draw();
      case 'rpzoom': if (V.rp.sel) { zoomTo(V.rp.sel); quickbar(); draw(); } return;
      case 'turn': return pickTurn(+k, e.shiftKey);
      case 'focus': { const i = +k, on = V.focus !== i; play(false); V.rp.on = false; clearFocus(); if (on) { V.focus = i; V.t = tA(V.ranges[i].d); zoomTo(V.ranges[i].near); } else fit(); return refresh(); }
      case 'sector': { const i = +k, on = V.sector !== i; play(false); V.rp.on = false; clearFocus(); if (on && V.sectors && V.sectors[0] && V.sectors[1]) { V.sector = i; V.t = tA(range()[0]); zoomTo(range()); } else fit(); return refresh(); }
      case 'play': return play(!V.playing);
      case 'zin': return in3d() ? V.m3.zoom(0.8) : zoom(1.6);
      case 'zout': return in3d() ? V.m3.zoom(1.25) : zoom(1 / 1.6);
      case 'zfit': return in3d() ? V.m3.zoom(0) : fit();
    }
  }
  function change(t) {
    const k = t.dataset.tr;
    if (!k) return;
    if (view !== 'lap' || !V) return home.change(k, t);
    if (t.type === 'checkbox') return click(t, {});
    if (k === 'speed') { opts.speed = Number(t.value); return save(); }
    if (k === 'sky' || k === 'lamps') { opts[k] = t.value; save(); return refresh(); }
    if (k === 'color' || k === 'tacho') { opts[k][k === 'tacho' ? tk() : mode()] = t.value; save(); return refresh(); }
    if (k === 'pcar') { V.pickCar = t.value; return pop(); }
  }

  // Runden-Meter unter der Maus: Leiste oben (ganze Runde) oder Verläufe (sichtbarer Ausschnitt)
  function meter(e, el) { const r = el.getBoundingClientRect(), f = clamp((e.clientX - r.left) / r.width, 0, 1), [a, b] = el.dataset.bar ? [0, V.len] : range(); return a + f * (b - a); }
  const plot = e => e.target.closest('[data-bar]') || (e.target.closest('.trtraces') && !e.target.closest('.trname') ? e.target.closest('.trtraces').querySelector('[data-over]') : null);
  // Nächste Stelle der Strecke zu einem Kartenpunkt: [Meter, Abstand in Pixeln]
  function onTrack(e) {
    const r = $('trsvg').getBoundingClientRect(), wx = V.view.x0 + (e.clientX - r.left) * V.view.scale, wy = V.view.y0 + (e.clientY - r.top) * V.view.scale, c = V.ref.c;
    let best = 0, dist = Infinity;
    for (let i = 0; i < c.d.length; i++) { const p = A.point(c.x[i], c.z[i]), h = Math.hypot(p[0] - wx, p[1] - wy); if (h < dist) { dist = h; best = c.d[i]; } }
    return [best, dist / V.view.scale];
  }
  function hover(m) {
    const R = V.rp, i = m == null || R.man ? -1 : turnAt(m), h = R.start != null && m != null ? [Math.min(R.start, m), Math.max(R.start, m)] : i >= 0 ? V.ranges[i].near : null;
    if (JSON.stringify(h) === JSON.stringify(R.hov)) return;
    R.hov = h; mapLayers(); if (in3d() && !V.playing) draw();
    document.querySelectorAll('.trhit').forEach(b => b.classList.toggle('hov', +b.dataset.k === i));
  }

  let drag = null, moved = false, dragTrace = null;
  function bind(el) {
    el.addEventListener('click', e => { if (moved) { moved = false; return; } const t = e.target.closest('[data-tr]'); if (t && t.tagName === 'BUTTON') click(t, e); });
    el.addEventListener('change', e => change(e.target));
    el.addEventListener('input', e => { if (e.target.id === 'trq') home.search(e.target.value); });
    el.addEventListener('wheel', e => {
      if (view !== 'lap' || !V || !e.target.closest('#trmap')) return;
      e.preventDefault();
      if (in3d()) return e.target.closest('canvas') ? undefined : V.m3.zoom(Math.exp(e.deltaY * 0.001)); // auf der Zeichenfläche zoomt sie selbst
      const r = $('trsvg').getBoundingClientRect();
      zoom(e.deltaY < 0 ? 1.25 : 0.8, [e.clientX - r.left, e.clientY - r.top]);
    }, { passive: false });
    el.addEventListener('mousedown', e => { if (e.button === 1 && e.target.closest('#trmap')) e.preventDefault(); }); // kein Windows-Autoscroll mit dem Mausrad
    el.addEventListener('dblclick', e => { const b = e.target.closest('[data-box]'); if (b && V && !e.target.closest('button,select')) { delete opts.box[bk(b.dataset.box)]; save(); place(b); draw(); } });
    el.addEventListener('pointerdown', e => {
      moved = false;
      if (V?.ctx && !e.target.closest('.ctx')) { V.ctx = null; pop(); }
      if (view !== 'lap' || !V || e.button > 1) return;
      const x0 = e.clientX, y0 = e.clientY, grab = d => { drag = { ...d, x0, y0, id: e.pointerId }; };
      const b = e.target.closest('[data-box]');
      if (b && e.button === 0) { if (e.target.closest('button,select')) return; const d = boxDrag(b, e); if (d) { e.preventDefault(); return grab(d); } }
      if (e.target.closest('[data-size]')) { const s0 = opts.trScale, sum = traceList().reduce((n, k) => n + TRACES[k].h, 0) || 1; return grab({ move: ev => { opts.trScale = clamp(s0 + (y0 - ev.clientY) / sum, 0.5, 3); timeline(); draw(); }, up: save }); }
      const bar = plot(e);
      if (bar && e.button === 0) {
        const R = V.rp, grip = e.target.dataset.grip;
        if (!R.on) { play(false); seek(meter(e, bar)); return grab({ move: ev => seek(meter(ev, bar)) }); }
        // Replay: ein Ende verschieben, frei markieren oder (ohne Ziehen) Kurve bzw. Punkt wählen
        const isBar = !!bar.dataset.bar, live = () => isBar ? el.querySelector('[data-bar]') : el.querySelector('[data-over]');
        const anchor = grip != null && R.sel ? R.sel[1 - +grip] : meter(e, bar), startM = meter(e, bar);
        let used = false;
        return grab({ move: ev => { if (!used && grip == null && Math.abs(ev.clientX - x0) < 5) return; used = true; const m = meter(ev, live()); play(false); R.sel = [Math.min(anchor, m), Math.max(anchor, m, Math.min(anchor, m) + 5)]; R.start = null; R.hov = null; V.t = tA(m); rpbar(); timeline(); mapLayers(); draw(); },
          up: ev => { if (used) { moved = true; setTimeout(() => { moved = false; }, 0); return runLoop(R.sel); } if (grip != null || ev.target.closest('[data-tr=turn]')) return; if (R.man || !V.corners.length) return setPoint(startM); const i = turnAt(startM); if (i >= 0) pickTurn(i, ev.shiftKey); else { play(false); seek(startM); } } });
      }
      if (e.target.closest('#trmap') && !in3d() && !e.target.closest('button,select')) {
        e.preventDefault();
        const dot = e.target.dataset.trDot, last = { x: x0, y: y0 };
        grab({ move: ev => {
          if (!last.on && Math.hypot(ev.clientX - x0, ev.clientY - y0) < 4) return;
          if (!last.on && opts.follow) { opts.follow = false; save(); quickbar(); }
          last.on = true; V.cx -= (ev.clientX - last.x) * V.view.scale; V.cy -= (ev.clientY - last.y) * V.view.scale; last.x = ev.clientX; last.y = ev.clientY; draw();
        }, up: ev => {
          if (last.on || e.button) return;
          if (dot != null) { V.who = +dot; opts.follow = true; V.zoom = Math.max(V.zoom, 9); save(); return refresh(); }
          if (!V.rp.on) return;
          const [m, px] = onTrack(ev); if (px > 24) return;
          if (V.rp.man || !V.corners.length) return setPoint(m);
          const i = turnAt(m); if (i >= 0) pickTurn(i, ev.shiftKey);
        } });
      }
    });
    window.addEventListener('pointermove', e => {
      if (drag) return drag.move(e);
      if (view !== 'lap' || !V || !el.contains(e.target)) return;
      const b = e.target.closest('[data-box]');
      if (b) { const [x, y] = edgeOf(b, e); b.style.cursor = x && y ? x * y > 0 ? 'nwse-resize' : 'nesw-resize' : x ? 'ew-resize' : y ? 'ns-resize' : b.dataset.box === 'dot' ? '' : 'move'; }
      if (!V.rp.on) return;
      const bar = plot(e);
      if (bar) return hover(meter(e, bar));
      if (e.target.closest('#trmap') && in3d()) return e.buttons ? undefined : hover(e.target.closest('canvas') ? V.m3.spot(e) : null);
      if (e.target.closest('#trmap') && !b) { const [m, px] = onTrack(e); return hover(px < 24 ? m : null); }
      hover(null);
    });
    window.addEventListener('pointerup', e => { const d = drag; drag = null; if (d && d.up && V) d.up(e); });
    window.addEventListener('pointercancel', () => { drag = null; });
    el.addEventListener('contextmenu', e => {
      if (view !== 'lap' || !V || e.target.closest('.trpop')) return;
      const hit = targetOf(e);
      if (hit) { e.preventDefault(); return openCtx(hit, e); }
      const bar = plot(e);
      if (bar) { e.preventDefault(); return setPoint(meter(e, bar)); }
      if (e.target.closest('#trmap')) { e.preventDefault(); const d3 = in3d(), [m, px] = d3 ? [V.m3.spot(e), 0] : onTrack(e); if (m != null && px < 40) setPoint(m); else { V.menu = 'view'; V.pick = V.ctx = null; pop(); } }
    });
    // Verläufe am Namen ordnen; außerhalb losgelassen = ausgeblendet
    el.addEventListener('dragstart', e => { const r = e.target.closest('.trname'); if (!r) return; dragTrace = r.parentElement.dataset.row; e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', dragTrace); });
    el.addEventListener('dragover', e => { if (dragTrace && e.target.closest('#trtl')) e.preventDefault(); });
    el.addEventListener('drop', e => {
      if (!dragTrace || !V) return;
      e.preventDefault();
      const rows = [...el.querySelectorAll('[data-row]')], to = rows.find(r => e.clientY < r.getBoundingClientRect().bottom) || rows.at(-1), list = opts.traces[mode()];
      if (to && to.dataset.row !== dragTrace) { const i = list.indexOf(to.dataset.row), l = list.filter(x => x !== dragTrace); l.splice(i, 0, dragTrace); opts.traces[mode()] = l; save(); refresh(); }
      dragTrace = null;
    });
    el.addEventListener('dragend', e => { if (dragTrace && V && e.dataTransfer.dropEffect === 'none') { opts.traces[mode()] = opts.traces[mode()].filter(x => x !== dragTrace); save(); refresh(); } dragTrace = null; });
    window.addEventListener('resize', () => { if (view === 'lap' && V) { draw(); placeNums(); for (const b of $('trboxes').querySelectorAll('[data-box]')) place(b); } });
    window.addEventListener('keydown', e => {
      if (view !== 'lap' || !V || !root.isConnected) return;
      if (e.key === 'Escape' && (V.pick || V.menu || V.setup || V.ctx)) { V.pick = V.menu = V.ctx = null; V.setup = false; quickbar(); pop(); }
      if (e.key === ' ' && !e.target.closest('button,select,input')) { e.preventDefault(); play(!V.playing); }
    });
  }

  // Wird bei jedem Status-Update gerufen, solange der Bereich Training offen ist.
  let bound = null;
  function update(main, state) {
    S = state;
    let el = main.querySelector(':scope > #training');
    if (!el) {
      stop();
      main.innerHTML = '';
      if (!bound) { bound = document.createElement('div'); bound.id = 'training'; bind(bound); }
      el = bound; main.append(el); root = el; view = 'home'; sig = '';
    }
    loadTeam();
    if (view === 'lap') { if (V) quickbar(); return; }
    const T = S.training || {};
    const next = JSON.stringify([T.status, T.kind, T.track, T.vehicle, S.settings.trainingRecord, S.settings.trainRef, S.settings.trainRefLap, S.best, (T.laps || []).map(l => [l.id, l.shared, l.keep, l.sessionKeep])]);
    if (next !== sig) {
      sig = next; home.draw();
      const last = laps().sort((p, q) => q.at - p.at)[0];
      if (last) Track3D.warm([last, last].map(TrainingHome.classOf)); // Autos der zuletzt gefahrenen Klasse schon rechnen
    }
  }

  window.TrainingView = { update };
})();
