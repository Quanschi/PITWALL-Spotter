// Training im Einstellungsfenster: Startseite mit allen Runden und die Vergleichsansicht.
// Verwaltet seinen Teil des Fensters selbst, damit Zoom, Stelle und Suche beim Status-Update bleiben.
/* global Analysis, cmd, set, esc */
(function () {
  const A = Analysis;
  const STORE = 'pitwall-training';
  const saved = (() => { try { return JSON.parse(localStorage.getItem(STORE)) || {}; } catch { return {}; } })();
  const opts = { brakes: false, holo: true, corners: true, sectors: false, follow: false, speed: 1, panels: [], list: 'laps', ...saved.opts };
  const filt = { q: '', track: '', car: '', tank: '', who: '', ...saved.filt, q2: undefined };
  const save = () => { try { localStorage.setItem(STORE, JSON.stringify({ opts, filt: { ...filt, q: '' } })); } catch {} };

  let S = null, root = null, view = 'home', sel = { a: null, b: null };
  let turnRows = [], shareArm = null, shareSetup = false;
  let team = null, teamLoading = false, delArm = null, msg = '', sig = '';
  const cache = {};
  let V = null; // laufende Vergleichsansicht

  const lapTime = t => { if (!(t > 0)) return '–'; const m = Math.floor(t / 60), r = t - m * 60; return m + ':' + r.toFixed(3).padStart(6, '0').replace('.', ','); };
  const num = (t, n = 3) => t > 0 ? t.toFixed(n).replace('.', ',') : '–';
  const gap = d => (d > 0 ? '+' : d < 0 ? '−' : '±') + Math.abs(d).toFixed(3).replace('.', ',');

  // ---------- Runden-Liste (lokal und Team) ----------
  function laps() {
    const T = S.training || { laps: [] };
    const me = (S.user && S.user.name) || 'Ich';
    const mine = (T.laps || []).map(l => ({ key: 'L:' + l.id, id: l.id, own: true, local: true, name: me, track: l.track, car: l.vehicle, time: l.time, s1: l.s1, s2: l.s2, s3: l.s3, tank: l.tank, tankPct: l.tankPct, valid: l.valid, reason: l.reason, lap: l.lap, at: l.at, shared: l.shared, keep: l.keep, session: l.session, sessionKeep: l.sessionKeep, hasSetup: l.hasSetup }));
    const others = (team || []).filter(l => !(S.user && l.user_id === S.user.id && mine.some(m => String(l.file_path).endsWith('/' + m.id + '.json.gz'))))
      .map(l => ({ key: 'T:' + l.file_path, path: l.file_path, own: !!(S.user && l.user_id === S.user.id), local: false, name: l.driver_name || '–', track: l.track, car: l.vehicle, time: Number(l.lap_time), s1: Number(l.s1) || null, s2: Number(l.s2) || null, tank: l.tank, tankPct: l.tank_pct, valid: true, lap: l.lap, at: Date.parse(l.driven_at), shared: true }));
    return [...mine, ...others];
  }

  function filtered() {
    const q = filt.q.trim().toLowerCase();
    return laps().filter(l => (!filt.track || l.track === filt.track) && (!filt.car || l.car === filt.car) && (!filt.tank || l.tank === filt.tank)
      && (!filt.who || (filt.who === 'mine' ? l.own : !l.own))
      && (!q || [l.name, l.track, l.car, l.tank, lapTime(l.time)].join(' ').toLowerCase().includes(q)))
      .sort((a, b) => b.at - a.at);
  }

  // Letzte eigene gültige Runde gegen die schnellste andere auf derselben Strecke (gleiches Auto zuerst).
  function quickPair() {
    const all = laps().filter(l => l.valid);
    const last = all.filter(l => l.own && l.local).sort((a, b) => b.at - a.at)[0];
    if (!last) return null;
    const same = all.filter(l => l.key !== last.key && l.track === last.track).sort((a, b) => (b.car === last.car) - (a.car === last.car) || a.time - b.time);
    return { a: last, b: same[0] || null };
  }

  function loadTeam() {
    if (team !== null || teamLoading) return;
    teamLoading = true;
    cmd('teamLaps', { track: null }).then(r => { team = (r && r.laps) || []; teamLoading = false; if (view === 'home') home(); })
      .catch(() => { team = []; teamLoading = false; });
  }

  // ---------- Startseite ----------
  function status() {
    const T = S.training || {};
    const c = { rec: ['var(--green)', 'zeichnet auf', true], pause: ['var(--muted)', 'pausiert'], wait: ['var(--amber)', 'wartet auf LMU'] }[T.status]
      || ['var(--muted)', T.kind === 'training' ? 'nicht im Auto' : T.kind ? (T.kind === 'race' ? 'Rennen' : 'Quali') + ' · keine Aufnahme' : 'kein Training'];
    return `<span class="livechip" style="color:${c[0]};background:var(--panel2)"><span class="dot ${c[2] ? 'pulse' : ''}" style="background:${c[0]}"></span>${c[1]}</span>`;
  }

  const options = (list, cur, all) => `<option value="">${all}</option>` + list.map(v => `<option value="${esc(v)}" ${v === cur ? 'selected' : ''}>${esc(v)}</option>`).join('');

  function home() {
    const T = S.training || {};
    const all = laps();
    const uniq = k => [...new Set(all.map(l => l[k]).filter(Boolean))].sort();
    const byKey = k => all.find(l => l.key === k) || null;
    const q = quickPair();
    const a = byKey(sel.a), b = byKey(sel.b);
    const card = (l, tag) => l ? `<div class="trpick"><b class="trtag ${tag}">${tag.toUpperCase()}</b><div><div class="t">${esc(l.name)} <span class="mono">${lapTime(l.time)}</span></div><div class="s">${esc(l.car || '–')} · ${esc(l.track || '–')}</div></div></div>`
      : `<div class="trpick"><b class="trtag ${tag}">${tag.toUpperCase()}</b><div class="s">unten wählen</div></div>`;
    root.innerHTML = `<div class="tr">
      <div class="trhead"><h1>Training</h1>${status()}<div style="flex:1"></div>
        <label class="switch"><input type="checkbox" data-tr="record" ${S.settings.trainingRecord !== false ? 'checked' : ''}>Automatisch aufzeichnen</label></div>
      <div class="card trcur"><div><div class="lbl">Strecke</div><div class="t">${esc(T.track || '–')}</div></div><div><div class="lbl">Fahrzeug</div><div class="t">${esc(T.vehicle || '–')}</div></div></div>
      <div class="card trquick">
        <button type="button" class="btn primary" data-tr="quick" ${q && q.a ? '' : 'disabled'}>Letzte gegen beste Runde</button>
        ${card(a, 'a')}${card(b, 'b')}
        <button type="button" class="btn" data-tr="open" ${a ? '' : 'disabled'}>${b ? 'Vergleichen' : 'Ansehen'}</button>
      </div>
      <div class="trfilter">
        <span class="trseg">${[['laps', 'Runden'], ['sessions', 'Sessions']].map(([k, t]) => `<button type="button" class="${opts.list === k ? 'on' : ''}" data-tr="list" data-k="${k}" aria-pressed="${opts.list === k}">${t}</button>`).join('')}</span>
        <input type="text" id="trq" placeholder="Suchen" aria-label="Runden suchen" value="${esc(filt.q)}">
        <select data-tr="track" aria-label="Strecke">${options(uniq('track'), filt.track, 'Alle Strecken')}</select>
        <select data-tr="car" aria-label="Fahrzeug">${options(uniq('car'), filt.car, 'Alle Fahrzeuge')}</select>
        <select data-tr="tank" aria-label="Tank">${options(['Quali', 'Mittel', 'Voll'], filt.tank, 'Jeder Tank')}</select>
        <select data-tr="who" aria-label="Fahrer"><option value="">Alle</option><option value="mine" ${filt.who === 'mine' ? 'selected' : ''}>Meine</option><option value="team" ${filt.who === 'team' ? 'selected' : ''}>Team</option></select>
      </div>
      ${msg ? `<div class="err" role="status">${esc(msg)}</div>` : ''}
      <div class="card trlist" id="trlist">${opts.list === 'sessions' ? sessions() : list()}</div>
    </div>`;
  }

  function list() {
    const rows = filtered();
    if (!rows.length) return `<div class="trempty">${laps().length ? 'Keine Runde passt zum Filter.' : 'Noch keine Runde. Fahr im Training eine volle Runde, sie erscheint dann hier.'}</div>`;
    return rows.map(l => `<div class="trrow ${l.valid ? '' : 'off'}">
      <span class="trab"><button type="button" class="${sel.a === l.key ? 'on a' : ''}" data-tr="a" data-key="${esc(l.key)}" aria-label="Als A wählen" aria-pressed="${sel.a === l.key}">A</button><button type="button" class="${sel.b === l.key ? 'on b' : ''}" data-tr="b" data-key="${esc(l.key)}" aria-label="Als B wählen" aria-pressed="${sel.b === l.key}">B</button></span>
      <span class="mono trtime">${lapTime(l.time)}</span>
      <span class="trwho"><span class="t">${esc(l.name)}</span><span class="s">${esc(l.car || '–')} · ${esc(l.track || '–')} · ${new Date(l.at).toLocaleString('de-DE', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}</span></span>
      <span class="s">${esc(l.tank || '–')}${l.tankPct != null ? ' ' + l.tankPct + ' %' : ''}</span>
      <span class="s" style="color:${l.valid ? 'var(--green)' : 'var(--amber)'}">${l.valid ? 'gültig' : esc(l.reason || 'ungültig')}</span>
      <span class="tract">${shareArm === l.id && l.local ? `<label class="switch"><input type="checkbox" data-tr="shsetup" ${shareSetup ? 'checked' : ''}>Setup mitteilen</label><button type="button" class="btn primary" data-tr="sharego" data-id="${esc(l.id)}">Runde teilen</button><button type="button" class="ibtn" data-tr="shareoff" aria-label="Abbrechen">✕</button>` : `${l.local ? `<button type="button" class="ibtn ${l.keep ? 'on' : ''}" data-tr="keep" data-id="${esc(l.id)}" aria-pressed="${!!l.keep}" aria-label="Behalten" title="Behalten">★</button>` : ''}
        ${l.local && l.valid ? `<button type="button" class="btn" data-tr="${l.shared ? 'unshare' : 'share'}" data-id="${esc(l.id)}">${l.shared ? 'Zurückziehen' : 'Teilen'}</button>` : ''}
        ${l.local ? `<button type="button" class="btn ${delArm === l.id ? 'danger' : ''}" data-tr="del" data-id="${esc(l.id)}">${delArm === l.id ? 'Wirklich löschen' : 'Löschen'}</button>` : ''}`}</span>
    </div>`).join('');
  }

  // Eigene Runden je Session: Bestzeit, Schnitt und wie gleichmäßig (100 % = jedes Mal dieselbe Zeit).
  function sessions() {
    const groups = new Map();
    for (const l of filtered().filter(x => x.local)) { const k = l.session || l.id; if (!groups.has(k)) groups.set(k, []); groups.get(k).push(l); }
    if (!groups.size) return '<div class="trempty">Noch keine Session mit eigenen Runden.</div>';
    return [...groups.entries()].map(([key, ls]) => {
      const inOrder = [...ls].sort((a, b) => a.at - b.at), ok = inOrder.filter(l => l.valid);
      const c = ok.length >= 2 ? A.consistency(ok.map(l => l.time)) : null;
      const sec = ok.length >= 2 ? ['s1', 's2', 's3'].map(s => ok.every(l => l[s] > 0) ? A.consistency(ok.map(l => l[s])) : null) : [null, null, null];
      const worst = sec.reduce((w, x, i) => x && (w < 0 || x.percent < sec[w].percent) ? i : w, -1);
      const best = ok.length ? Math.min(...ok.map(l => l.time)) : 0, slowest = ok.length ? Math.max(...ok.map(l => l.time)) : 0;
      const pct = x => x ? x.percent.toFixed(1).replace('.', ',') + ' %' : '–';
      const box = (label, val, sub, warn) => `<div class="trbox ${warn ? 'warn' : ''}"><span class="lbl">${label}</span><b class="mono">${val}</b><span class="s">${sub}</span></div>`;
      const kept = ls.every(l => l.sessionKeep);
      return `<div class="trsess">
        <div class="trhead"><span class="t">${esc(ls[0].track || '–')}</span><span class="s">${esc(ls[0].car || '–')} · ${new Date(inOrder[0].at).toLocaleString('de-DE', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })} · ${ok.length} von ${ls.length} gültig</span><div style="flex:1"></div>
          <button type="button" class="btn ${kept ? 'primary' : ''}" data-tr="keepses" data-id="${esc(key)}" aria-pressed="${kept}">${kept ? 'Session wird behalten' : 'Session behalten'}</button></div>
        <div class="trboxes">${box('Beste', lapTime(best), 'Schnitt ' + (c ? lapTime(c.avg) : '–'))}${box('Konstanz', pct(c), c ? '± ' + num(c.sd) + ' s' : 'ab 2 gültigen Runden')}${sec.map((x, i) => box('Sektor ' + (i + 1), pct(x), x ? '± ' + num(x.sd) + ' s' : '–', i === worst)).join('')}</div>
        <div class="trbars">${inOrder.map(l => `<i class="${l.valid ? '' : 'off'} ${l.valid && l.time === best ? 'best' : ''}" style="height:${l.valid && slowest > best ? 100 - (l.time - best) / (slowest - best) * 70 : l.valid ? 100 : 18}%" title="Runde ${l.lap}: ${lapTime(l.time)}${l.valid ? '' : ' (' + esc(l.reason || 'ungültig') + ')'}"></i>`).join('')}</div>
      </div>`;
    }).join('');
  }

  // ---------- Vergleich ----------
  async function load(l) {
    if (cache[l.key]) return cache[l.key];
    const r = await cmd('lapData', l.local ? { local: l.id } : { path: l.path });
    if (!r || !r.ok) throw new Error('Runde konnte nicht geladen werden');
    return (cache[l.key] = A.prepare({ time: r.time || l.time, s1: l.s1, s2: l.s2, name: l.name, car: l.car, track: l.track, trackLen: r.trackLen, slow: r.slow || {}, env: r.env || {}, setup: r.setup || null }, r.channels));
  }

  async function open() {
    const all = laps(), la = all.find(l => l.key === sel.a), lb = all.find(l => l.key === sel.b);
    if (!la) return;
    msg = '';
    try {
      const a = await load(la), b = lb ? await load(lb) : null;
      if (a.c.d.length < 10 || (b && b.c.d.length < 10)) throw new Error('Diese Runde hat keine Streckendaten');
      turnRows = (await cmd('turns').catch(() => null))?.rows || turnRows;
      view = 'lap'; build(a, b);
    } catch (e) { msg = e.message; view = 'home'; home(); }
  }

  const COL = ['var(--amber)', 'var(--violet)'];
  const path = pts => pts.map((p, i) => (i ? 'L' : 'M') + p[0].toFixed(1) + ',' + p[1].toFixed(1)).join('');
  const line = c => c.x.map((x, i) => A.point(x, c.z[i]));
  const posAt = (lap, m) => A.point(A.at(lap.c, 'x', m), A.at(lap.c, 'z', m));

  // Runden-Meter einer Runde zur Zeit t (beide Punkte laufen nach Zeit, so sieht man den Abstand).
  function distAt(lap, t) {
    const T = lap.c.t, D = lap.c.d;
    let lo = 0, hi = T.length - 1;
    if (t <= T[0]) return D[0]; if (t >= T[hi]) return D[hi];
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (T[m] <= t) lo = m; else hi = m; }
    return D[lo] + (D[hi] - D[lo]) * (t - T[lo]) / ((T[hi] - T[lo]) || 1);
  }

  function build(a, b) {
    stop();
    const runs = b ? [a, b] : [a];
    const len = Math.max(a.trackLen || 0, ...runs.map(r => r.c.d[r.c.d.length - 1]));
    const ref = b || a;
    const pts = runs.map(r => line(r.c));
    const xs = pts.flat().map(p => p[0]), ys = pts.flat().map(p => p[1]);
    const pad = 40 + 0.06 * Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)); // Platz für die Kurvennummern
    const box = { x: Math.min(...xs) - pad, y: Math.min(...ys) - pad, w: Math.max(...xs) - Math.min(...xs) + 2 * pad, h: Math.max(...ys) - Math.min(...ys) + 2 * pad };
    const turnDef = A.turnDef(turnRows, ref.track, ref.trackLen), corners = A.turns(turnDef, ref.c), zones = runs.map(r => A.brakes(r.c)), sectors = A.sectorEnds(ref);
    const dl = b ? A.delta(a, b, len) : null;
    V = { a, b, runs, len, ref, box, turnDef, corners, zones, sectors, dl, t: a.c.t[0], playing: false, zoom: 1, cx: box.x + box.w / 2, cy: box.y + box.h / 2, loop: null, mark: null, last: 0, raf: 0 };

    const vmax = Math.max(...runs.flatMap(r => r.c.v)) || 1;
    const chart = (key, max, h, colors) => runs.map((r, i) => `<path d="${path(r.c.d.map((d, k) => [d / len * 1000, h - r.c[key][k] / max * (h - 4) - 2]))}" fill="none" stroke="${colors[i]}" stroke-width="1.4" vector-effect="non-scaling-stroke"/>`).join('');
    const row = (label, h, inner, id) => `<div class="trc"><span class="lbl">${label}</span><svg viewBox="0 0 1000 ${h}" preserveAspectRatio="none" height="${h}" data-scrub="1">${inner}<line class="trcur-l" y1="0" y2="${h}" stroke="var(--text)" vector-effect="non-scaling-stroke"/></svg><span class="mono trval" id="${id}"></span></div>`;
    let dRow = '';
    if (dl) {
      const m = Math.max(0.2, ...dl.map(p => Math.abs(p.dt)));
      dRow = row('Δ Zeit', 44, `<line x1="0" x2="1000" y1="22" y2="22" stroke="var(--line2)" vector-effect="non-scaling-stroke"/><path d="${path(dl.map(p => [p.d / len * 1000, 22 - p.dt / m * 20]))}" fill="none" stroke="var(--text)" stroke-width="1.4" vector-effect="non-scaling-stroke"/>`, 'trv-d');
    }
    const head = (r, i) => `<div class="trside ${i ? 'r' : ''}"><b class="trtag ${i ? 'b' : 'a'}">${i ? 'B' : 'A'}</b><div><div class="t">${esc(r.name)}</div><div class="s">${esc(r.car || '–')}</div></div><span class="mono trbig" style="color:${COL[i]}">${lapTime(r.time)}</span></div>`;
    const zone = (r, i) => A.brakes(r.c).map(z => {
      const seg = []; for (let m = z.from; m <= z.end; m += 4) seg.push(posAt(r, m));
      seg.push(posAt(r, z.end));
      // neben der Linie, je Fahrer eine Spur
      const off = seg.map((p, k) => { const q = seg[Math.min(k + 1, seg.length - 1)], o = seg[Math.max(k - 1, 0)], dx = q[0] - o[0], dy = q[1] - o[1], h = Math.hypot(dx, dy) || 1, s = 4 + i * 2.5; return [p[0] - dy / h * s, p[1] + dx / h * s]; });
      return `<path d="${path(off)}" fill="none" stroke="${COL[i]}" stroke-width="3" vector-effect="non-scaling-stroke"/>`;
    }).join('');

    root.innerHTML = `<div class="tr trlap">
      <div class="trhead"><button type="button" class="btn" data-tr="back">‹ Runden</button><div style="flex:1"></div>
        <span class="trseg">${Object.entries(PANELS).map(([k, p]) => `<button type="button" class="${opts.panels.includes(k) ? 'on' : ''}" data-tr="panel" data-k="${k}" aria-pressed="${opts.panels.includes(k)}">${p[0]}</button>`).join('')}</span>
        ${[['corners', 'T-Nummern'], ['sectors', 'Sektorgrenzen'], ['brakes', 'Bremsbalken'], ['holo', 'Info am Punkt'], ['follow', 'Kamera folgt']].map(([k, l]) => `<button type="button" class="chip ${opts[k] ? 'on' : ''}" data-tr="opt" data-k="${k}" aria-pressed="${!!opts[k]}">${l}</button>`).join('')}</div>
      <div class="card trvs">${head(a, 0)}${b ? `<span class="mono trgap" style="color:${a.time > b.time ? 'var(--red)' : 'var(--green)'}">${gap(a.time - b.time)}</span>${head(b, 1)}` : ''}</div>
      <div class="trmid">
      <div class="trmap" id="trmap">
        <svg id="trsvg" aria-label="Streckenkarte mit Fahrlinien">
          <path d="${path(line(ref.c))}" fill="none" stroke="#262B33" stroke-width="14" stroke-linejoin="round" stroke-linecap="round"/>
          <g id="trz">${zone(a, 0)}${b ? zone(b, 1) : ''}</g>
          <path d="${path(pts[0])}" fill="none" stroke="${COL[0]}" stroke-width="2.6" vector-effect="non-scaling-stroke"/>
          ${b ? `<path d="${path(pts[1])}" fill="none" stroke="${COL[1]}" stroke-width="2" stroke-dasharray="7 6" vector-effect="non-scaling-stroke"/>` : ''}
          <g id="trfin" aria-label="Start-Ziel-Linie"><path d="M-7-2h14v4h-14z" fill="#111317"/><path d="M-7-2h2v2h-2zM-3-2h2v2h-2zM1-2h2v2h-2zM5-2h2v2h-2zM-5 0h2v2h-2zM-1 0h2v2h-2zM3 0h2v2h-2z" fill="#E9E7E1"/></g>
          <path id="trloop" fill="none" stroke="#7DD3FC" stroke-width="7" stroke-opacity=".55" vector-effect="non-scaling-stroke"/>
          ${runs.map((r, i) => `<circle id="trdot${i}" fill="${COL[i]}" stroke="var(--carbon)" stroke-width="2" vector-effect="non-scaling-stroke"/>`).join('')}
        </svg>
        <div id="trlabels"></div>
        ${turnDef ? '' : '<div class="trnote">Kurven für diese Strecke noch nicht festgelegt</div>'}
        ${runs.map((r, i) => `<div class="trholo" id="trholo${i}" style="border-color:${COL[i]}"></div>`).join('')}
        <div class="trzoom"><button type="button" class="ibtn" data-tr="zin" aria-label="Vergrößern">+</button><button type="button" class="ibtn" data-tr="zout" aria-label="Verkleinern">−</button><button type="button" class="ibtn" data-tr="zfit" aria-label="Ganze Strecke">⛶</button></div>
      </div>
      <aside class="trside-col" id="trpanels"></aside>
      </div>
      <div class="card trtl">
        <div class="trc"><button type="button" class="btn primary" data-tr="play" id="trplay" aria-label="Abspielen">▶</button>
          <div class="trcorners" id="trcorners"><svg aria-hidden="true"></svg>${corners.map(k => `<button type="button" data-tr="corner" data-n="${k.n}">T${k.n}</button>`).join('')}</div>
          <select data-tr="speed" aria-label="Tempo">${[0.25, 0.5, 1, 2, 4].map(v => `<option value="${v}" ${opts.speed === v ? 'selected' : ''}>${String(v).replace('.', ',')}×</option>`).join('')}</select></div>
        ${dRow}
        ${row('Speed', 56, chart('v', vmax, 56, COL), 'trv-v')}
        ${row('Gas', 36, chart('g', 1, 36, ['var(--green)', COL[1]]), 'trv-g')}
        ${row('Bremse', 36, chart('b', 1, 36, ['var(--red)', COL[1]]), 'trv-b')}
        <div class="trc"><span></span><span class="s" id="trhint">${corners.length ? 'Klick auf eine Kurve spielt sie in Schleife. ' : ''}Rechtsklick setzt Start und Ende selbst.</span><span></span></div>
      </div>
    </div>`;
    panels();
    draw();
    placeCorners();
  }

  // Kurvennummern in einer Zeile: zu enge rücken auseinander, ein Strich zeigt auf die echte Stelle.
  function placeCorners() {
    const el = document.getElementById('trcorners');
    if (!el || !V) return;
    const btns = [...el.querySelectorAll('button')], W = el.clientWidth, GAP = 3;
    if (!btns.length || !W) return;
    btns.forEach(b => { b.textContent = 'T' + b.dataset.n; });
    if (btns.reduce((n, b) => n + b.offsetWidth + GAP, 0) > W) btns.forEach(b => { b.textContent = b.dataset.n; }); // lange Strecken: ohne „T“
    const real = V.corners.map(k => k.d / V.len * W), half = btns.map(b => b.offsetWidth / 2), x = [...real];
    for (let i = 0; i < x.length; i++) x[i] = Math.max(x[i], i ? x[i - 1] + half[i - 1] + half[i] + GAP : half[i]);
    for (let i = x.length - 1; i >= 0; i--) x[i] = Math.min(x[i], i < x.length - 1 ? x[i + 1] - half[i + 1] - half[i] - GAP : W - half[i]);
    btns.forEach((b, i) => { b.style.left = x[i] + 'px'; });
    el.firstElementChild.innerHTML = x.map((v, i) => `<path d="M${v} 17L${real[i]} 26"/>`).join('');
  }

  // ---------- Seitenfenster (mehrere gleichzeitig) ----------
  const WHEELS = [['FL', 'VL'], ['FR', 'VR'], ['RL', 'HL'], ['RR', 'HR']];
  const COLS = () => V.runs.map((r, i) => `<th style="color:${COL[i]}">${i ? 'B' : 'A'}</th>`).join('');
  const table = (head, rows) => `<table class="trt"><thead><tr><th>${head}</th>${COLS()}</tr></thead><tbody>${rows.map(([l, f]) => `<tr><td>${l}</td>${V.runs.map((r, i) => `<td class="mono">${f(r, i)}</td>`).join('')}</tr>`).join('')}</tbody></table>`;
  const unit = (v, u, n = 0) => v == null ? '–' : v.toFixed(n).replace('.', ',') + u;

  // Zeilen des Setup-Vergleichs: [Name, Schlüssel aus der LMU-Garage]. „F*“/„R*“ = linkes und rechtes Rad der Achse.
  const axle = (name, key) => [[name + ' vorn', key + '-W_F*'], [name + ' hinten', key + '-W_R*']];
  const SETUP = [
    ['Aerodynamik', [['Heckflügel', 'VM_REAR_WING'], ['Frontflügel', 'VM_FRONT_WING'], ...axle('Bodenfreiheit', 'WM_RIDEHEIGHT'), ['Kühler Wasser', 'VM_WATER_RADIATOR'], ['Kühler Öl', 'VM_OIL_RADIATOR'], ['Belüftung vorn', 'VM_BRAKE_DUCTS'], ['Belüftung hinten', 'VM_BRAKE_DUCTS_REAR']]],
    ['Reifen', [['Mischung vorn', 'VM_FRONT_TIRE_COMPOUND'], ['Mischung hinten', 'VM_REAR_TIRE_COMPOUND'], ...axle('Druck', 'WM_PRESSURE'), ...axle('Sturz', 'WM_CAMBER'), ['Spur vorn', 'VM_FRONT_TOEIN'], ['Spur hinten', 'VM_REAR_TOEIN']]],
    ['Fahrwerk', [...axle('Feder', 'WM_SPRING'), ['Stabi vorn', 'VM_FRONT_ANTISWAY'], ['Stabi hinten', 'VM_REAR_ANTISWAY'], ...axle('Packer', 'WM_PACKERS'), ...axle('Druckstufe langsam', 'WM_SLOWBUMP'), ...axle('Druckstufe schnell', 'WM_FASTBUMP'), ...axle('Zugstufe langsam', 'WM_SLOWREBOUND'), ...axle('Zugstufe schnell', 'WM_FASTREBOUND')]],
    ['Bremse und Elektronik', [['Bias', 'VM_BRAKE_BALANCE'], ['Bremsdruck', 'VM_BRAKE_PRESSURE'], ['Migration', 'VM_BRAKE_MIGRATION'], ['TC', 'VM_TRACTIONCONTROLMAP'], ['TC-Cut', 'VM_TRACTIONCONTROLPOWERCUTMAP'], ['TC-Slip', 'VM_TRACTIONCONTROLSLIPANGLEMAP'], ['ABS', 'VM_ANTILOCKBRAKESYSTEMMAP'], ['Rekuperation', 'VM_REGEN_LEVEL'], ['E-Motor', 'VM_ELECTRIC_MOTOR_MAP']]],
    ['Antrieb und Sprit', [['Diff-Vorspannung', 'VM_DIFF_PRELOAD'], ['Übersetzung', 'VM_RATIO_SET'], ['Drehzahlgrenze', 'VM_REV_LIMITER'], ['Gemisch', 'VM_ENGINE_MIXTURE'], ['Lenkwinkel', 'VM_STEER_LOCK'], ['Sprit', 'VM_FUEL_CAPACITY'], ['Virtuelle Energie', 'VM_VIRTUAL_ENERGY']]],
  ];

  const PANELS = {
    corners: ['Kurven', () => {
      if (!V.corners.length) return '<div class="s">Kurven für diese Strecke noch nicht festgelegt.</div>';
      const hits = V.b ? A.compareLine(V.a.c, V.b.c, V.len, undefined, V.corners).apex : [];
      const mine = A.turns(V.turnDef, V.a.c);
      return `<table class="trt"><thead><tr><th>Kurve</th><th>Min. km/h</th><th>Gang</th><th>Apex</th></tr></thead><tbody>${V.corners.map(k => {
        const own = mine.find(x => x.n === k.n);
        const h = hits.find(x => x.d === k.d);
        return `<tr data-tr="corner" data-n="${k.n}"><td><button type="button" data-tr="corner" data-n="${k.n}">T${k.n}</button></td><td class="mono"><span style="color:${COL[0]}">${own ? Math.round(own.v) : '–'}</span>${V.b ? ` <span style="color:${COL[1]}">${Math.round(k.v)}</span>` : ''}</td><td class="mono">${own ? own.gear : '–'}</td><td class="mono" style="color:${!h ? 'var(--muted)' : h.hit ? 'var(--green)' : 'var(--amber)'}">${!h ? '–' : h.hit ? '✓' : num(Math.abs(h.off), 1) + ' m'}</td></tr>`;
      }).join('')}</tbody></table>${V.b ? '<div class="s">Apex: Abstand zur Linie von B, ✓ bis 1 m.</div>' : ''}`;
    }],
    sectors: ['Sektoren', () => {
      const sec = r => r.s1 > 0 && r.s2 > 0 ? [r.s1, r.s2, r.time - r.s1 - r.s2] : null;
      return table('Zeit', [0, 1, 2].map(n => ['S' + (n + 1), r => { const s = sec(r); return s ? num(s[n]) : '–'; }]).concat([['Runde', r => lapTime(r.time)]]))
        + (V.b && sec(V.a) && sec(V.b) ? `<div class="s">Abstand A zu B: ${[0, 1, 2].map(n => `S${n + 1} <b style="color:${sec(V.a)[n] > sec(V.b)[n] ? 'var(--red)' : 'var(--green)'}">${gap(sec(V.a)[n] - sec(V.b)[n])}</b>`).join(' · ')}</div>` : '');
    }],
    setup: ['Setup', () => {
      if (!V.runs.some(r => r.setup)) return '<div class="s">Für diese Runden gibt es kein Setup. Es wird bei neuen Trainingsrunden mit aufgezeichnet; bei Team-Runden nur, wenn der Fahrer es mitteilt.</div>';
      const val = (r, key) => !r.setup ? '–' : key.includes('*') ? (() => { const [a, b] = ['L', 'R'].map(side => r.setup[key.replace('*', key.at(-2) + side)] ?? '–'); return a === b ? a : a + ' | ' + b; })() : r.setup[key] ?? '–';
      const html = SETUP.map(([group, rows]) => {
        const lines = rows.map(([label, key]) => ({ label, vals: V.runs.map(r => val(r, key)) })).filter(x => x.vals.some(v => v !== '–'))
          .map(x => ({ ...x, diff: V.runs.length > 1 && V.runs.every(r => r.setup) && x.vals[0] !== x.vals[1] }))
          .filter(x => opts.setupAll || x.diff || !V.runs.every(r => r.setup) || V.runs.length < 2);
        return lines.length ? `<tr class="grp"><td colspan="3">${group}</td></tr>` + lines.map(x => `<tr class="${x.diff ? 'diff' : ''}"><td>${x.label}</td>${x.vals.map(v => `<td class="mono">${esc(v)}</td>`).join('')}</tr>`).join('') : '';
      }).join('');
      const both = V.runs.length > 1 && V.runs.every(r => r.setup);
      return (both ? `<div class="trseg">${[[false, 'Unterschiede'], [true, 'Alle']].map(([v, t]) => `<button type="button" class="${!!opts.setupAll === v ? 'on' : ''}" data-tr="setupall" data-k="${v ? 1 : ''}" aria-pressed="${!!opts.setupAll === v}">${t}</button>`).join('')}</div>` : '')
        + `<table class="trt"><thead><tr><th></th>${COLS()}</tr></thead><tbody>${html || '<tr><td colspan="3">Keine Unterschiede.</td></tr>'}</tbody></table>`;
    }],
    car: ['Auto', () => '<div id="trcar"></div>'],
    track: ['Strecke', () => table('Bedingungen', [
      ['Luft', r => unit(r.env.ambient, ' °C')], ['Asphalt', r => unit(r.env.trackTemp, ' °C')],
      ['Regen', r => unit(r.env.rain == null ? null : r.env.rain * 100, ' %')], ['Nässe', r => unit(r.env.wetness == null ? null : r.env.wetness * 100, ' %')],
      ['Wolken', r => unit(r.env.cloud == null ? null : r.env.cloud * 100, ' %')], ['Wind', r => unit(r.env.wind == null ? null : r.env.wind * 3.6, ' km/h')],
      ['Reifen vorn', r => esc(r.env.compoundF || '–')], ['Reifen hinten', r => esc(r.env.compoundR || '–')],
    ])],
  };

  function panels() {
    const el = document.getElementById('trpanels');
    const open = Object.keys(PANELS).filter(k => opts.panels.includes(k));
    el.style.display = open.length ? '' : 'none';
    el.innerHTML = open.map(k => `<div class="card trpanel"><h2>${PANELS[k][0]}</h2>${PANELS[k][1]()}</div>`).join('');
  }

  // Werte, die sich mit der Stelle ändern (Stand beim Fahrer an diesem Meter).
  function carAt(dA) {
    const el = document.getElementById('trcar');
    if (!el) return;
    el.innerHTML = V.runs.map((r, i) => {
      const s = r.slow, t = s.t || [], at = A.timeAt(r, i ? distAt(r, V.t) : dA, V.len);
      let j = 0; while (j < t.length - 1 && t[j + 1] <= at) j++;
      const v = k => s[k] ? s[k][j] : null;
      const bias = v('bias');
      return `<div class="trcarbox"><div class="t" style="color:${COL[i]}">${esc(r.name)}</div>
        <div class="trwheels">${WHEELS.map(([w, n]) => `<div><span class="lbl">${n}</span><b class="mono">${unit(v('tempM' + w) == null ? null : v('tempM' + w) - 273.15, ' °C')}</b><span class="s">${unit(v('press' + w), ' kPa')} · ${unit(v('wear' + w) == null ? null : v('wear' + w) * 100, ' %')}</span><span class="s">Bremse ${unit(v('brakeTemp' + w), ' °C')}</span></div>`).join('')}</div>
        <div class="s">Bias <b class="mono">${bias == null ? '–' : unit((1 - bias) * 100, '', 1) + ':' + unit(bias * 100, '', 1)}</b> · TC <b class="mono">${v('tcSet') ?? '–'}</b> · TC-Cut <b class="mono">${v('tcCut') ?? '–'}</b> · TC-Slip <b class="mono">${v('tcSlip') ?? '–'}</b> · ABS <b class="mono">${v('absSet') ?? '–'}</b></div></div>`;
    }).join('');
  }

  // Alles, was von Stelle, Zoom und Schaltern abhängt.
  function draw() {
    const map = document.getElementById('trmap'), svg = document.getElementById('trsvg');
    if (!V || !svg) return;
    const W = map.clientWidth || 600, H = map.clientHeight || 360;
    const scale = Math.max(V.box.w / W, V.box.h / H) / V.zoom; // Meter je Pixel
    const dA = distAt(V.a, V.t);
    if (opts.follow && V.zoom > 1) [V.cx, V.cy] = posAt(V.a, dA);
    const x0 = V.cx - W * scale / 2, y0 = V.cy - H * scale / 2;
    svg.setAttribute('viewBox', `${x0} ${y0} ${W * scale} ${H * scale}`);
    V.view = { x0, y0, scale };
    const px = p => [(p[0] - x0) / scale, (p[1] - y0) / scale];
    const spots = [];
    V.runs.forEach((r, i) => {
      const m = i ? distAt(r, V.t) : dA, p = posAt(r, m), dot = document.getElementById('trdot' + i);
      dot.setAttribute('cx', p[0]); dot.setAttribute('cy', p[1]); dot.setAttribute('r', 7 * scale);
      const h = document.getElementById('trholo' + i), [hx, hy] = px(p);
      h.style.display = opts.holo && hx > 0 && hx < W && hy > 0 && hy < H ? 'block' : 'none';
      spots[i] = { h, x: hx, y: hy };
      const g = Math.round(A.at(r.c, 'g', m) * 100), b = Math.round(A.at(r.c, 'b', m) * 100), gear = Math.round(A.at(r.c, 'n', m));
      h.innerHTML = `<div class="n" style="color:${COL[i]}">${esc(r.name)}</div><div class="v"><b class="mono">${Math.round(A.at(r.c, 'v', m))}</b> km/h · Gang ${gear < 0 ? 'R' : gear || 'N'}</div><div class="p"><span>Gas</span><i style="width:${g * 0.4}px;background:var(--green)"></i><b class="mono">${g} %</b></div><div class="p"><span>Bremse</span><i style="width:${b * 0.4}px;background:var(--red)"></i><b class="mono">${b} %</b></div>`;
    });
    // Über dem Punkt, oben am Rand darunter. Zwei Fenster nie übereinander: sonst links und rechts der Mitte.
    const BW = 142, BH = 92;
    const boxes = spots.map(s => ({ x: s.x - BW / 2, y: s.y - BH - 10 >= 0 ? s.y - BH - 10 : s.y + 12 }));
    const [p, q] = boxes;
    if (q && Math.abs(p.x - q.x) < BW + 6 && Math.abs(p.y - q.y) < BH + 6) {
      const mid = (spots[0].x + spots[1].x) / 2, first = spots[0].x <= spots[1].x ? p : q, y = Math.min(p.y, q.y);
      first.x = mid - BW - 6; (first === p ? q : p).x = mid + 6; p.y = q.y = y;
    }
    boxes.forEach((b, i) => { spots[i].h.style.left = b.x + 'px'; spots[i].h.style.top = b.y + 'px'; });
    // Ziellinie in Metern (so breit wie die gezeichnete Strecke, zoomt mit) an Meter 0; fehlt, wenn keine Runde dort beginnt (Start aus der Box).
    const fin = document.getElementById('trfin'), at0 = V.runs.find(r => r.c.d[0] < 30);
    fin.style.display = at0 ? '' : 'none';
    if (at0) {
      const p0 = posAt(at0, at0.c.d[0]), p1 = posAt(at0, at0.c.d[0] + 10);
      fin.setAttribute('transform', `translate(${p0[0]} ${p0[1]}) rotate(${Math.atan2(p1[1] - p0[1], p1[0] - p0[0]) * 180 / Math.PI + 90})`);
    }
    document.getElementById('trz').style.display = opts.brakes ? '' : 'none';
    const labels = [];
    if (opts.corners) for (const k of V.corners) labels.push([posAt(V.ref, k.d), 'T' + k.n]);
    if (opts.sectors && V.sectors) V.sectors.forEach((d, i) => d != null && labels.push([posAt(V.ref, d), 'S' + (i + 2)]));
    document.getElementById('trlabels').innerHTML = labels.map(([p, t]) => { const [x, y] = px(p); return x > 0 && x < W && y > 0 && y < H ? `<span class="trlbl" style="left:${x + 8}px;top:${y + 6}px">${t}</span>` : ''; }).join('');
    const loop = V.loop ? (() => { const s = []; for (let m = V.loop[0]; m <= V.loop[1]; m += 4) s.push(posAt(V.ref, m)); return path(s); })() : '';
    document.getElementById('trloop').setAttribute('d', loop);
    for (const l of root.querySelectorAll('.trcur-l')) { l.setAttribute('x1', dA / V.len * 1000); l.setAttribute('x2', dA / V.len * 1000); }
    const val = (id, html) => { const e = document.getElementById(id); if (e) e.innerHTML = html; };
    const each = (key, f) => V.runs.map((r, i) => `<span style="color:${COL[i]}">${f(A.at(r.c, key, dA))}</span>`).join(' ');
    val('trv-v', each('v', Math.round));
    val('trv-g', each('g', v => Math.round(v * 100)));
    val('trv-b', each('b', v => Math.round(v * 100)));
    if (V.dl) { const i = Math.max(0, Math.min(V.dl.length - 1, Math.round(dA / V.len * (V.dl.length - 1)))); val('trv-d', gap(V.dl[i].dt)); }
    val('trplay', V.playing ? '❚❚' : '▶');
    carAt(dA);
  }

  const timeAtDist = m => A.timeAt(V.a, m, V.len);
  function seek(m) { V.t = timeAtDist(Math.max(0, Math.min(V.len, m))); draw(); }
  function setLoop(from, to) { V.loop = [Math.max(0, Math.min(from, to)), Math.min(V.len, Math.max(from, to))]; V.t = timeAtDist(V.loop[0]); play(true); }
  function zoom(f, at) {
    const z = Math.max(1, Math.min(40, V.zoom * f));
    if (at && V.view) { // Punkt unter dem Mauszeiger bleibt stehen
      const wx = V.view.x0 + at[0] * V.view.scale, wy = V.view.y0 + at[1] * V.view.scale, k = V.zoom / z;
      V.cx = wx + (V.cx - wx) * k; V.cy = wy + (V.cy - wy) * k;
    }
    V.zoom = z;
    if (z === 1) { V.cx = V.box.x + V.box.w / 2; V.cy = V.box.y + V.box.h / 2; }
    draw();
  }
  function play(on) {
    if (!V) return;
    V.playing = on; V.last = 0;
    cancelAnimationFrame(V.raf);
    if (on) V.raf = requestAnimationFrame(tick); else draw();
  }
  function tick(now) {
    if (!V || !V.playing || !document.getElementById('trsvg')) return;
    const dt = V.last ? (now - V.last) / 1000 : 0; V.last = now;
    V.t += dt * opts.speed;
    const end = V.loop ? timeAtDist(V.loop[1]) : V.a.time;
    if (V.t >= end) V.t = V.loop ? timeAtDist(V.loop[0]) : V.a.c.t[0];
    draw();
    V.raf = requestAnimationFrame(tick);
  }
  function stop() { if (V) { V.playing = false; cancelAnimationFrame(V.raf); } V = null; }

  // ---------- Bedienung ----------
  async function click(t) {
    const act = t.dataset.tr, id = t.dataset.id;
    switch (act) {
      case 'a': case 'b': {
        const other = act === 'a' ? 'b' : 'a';
        sel[act] = sel[act] === t.dataset.key ? null : t.dataset.key;
        if (sel[other] === sel[act]) sel[other] = null;
        return home();
      }
      case 'quick': { const q = quickPair(); if (!q) return; sel = { a: q.a.key, b: q.b && q.b.key }; return open(); }
      case 'open': return open();
      case 'back': stop(); view = 'home'; return home();
      case 'list': opts.list = t.dataset.k; save(); return home();
      case 'keepses': { const on = t.getAttribute('aria-pressed') !== 'true'; await cmd('keepSession', { session: id, keep: on }); return; }
      case 'setupall': opts.setupAll = !!t.dataset.k; save(); return panels();
      case 'panel': {
        const k = t.dataset.k;
        opts.panels = opts.panels.includes(k) ? opts.panels.filter(x => x !== k) : [...opts.panels, k];
        save(); t.classList.toggle('on'); t.setAttribute('aria-pressed', opts.panels.includes(k)); panels(); draw(); return placeCorners();
      }
      case 'keep': { const l = laps().find(x => x.id === id); await cmd('keepLap', { id, keep: !(l && l.keep) }); return; }
      case 'shareoff': shareArm = null; return home();
      case 'share': case 'sharego': case 'unshare': {
        const l = laps().find(x => x.id === id);
        if (act === 'share' && l && l.hasSetup) { shareArm = id; shareSetup = false; return home(); }
        t.disabled = true;
        const r = await cmd(act === 'unshare' ? 'unshareLap' : 'shareLap', { id, setup: act === 'sharego' && shareSetup });
        shareArm = null;
        msg = r && r.ok ? '' : (r && r.error) || 'Hat nicht geklappt';
        team = null; loadTeam(); return home();
      }
      case 'del': {
        if (delArm === id) { delArm = null; await cmd('deleteLap', { id }); return; }
        delArm = id; setTimeout(() => { if (delArm === id) { delArm = null; if (view === 'home') home(); } }, 4000); return home();
      }
      case 'opt': { const k = t.dataset.k; opts[k] = !opts[k]; save(); t.classList.toggle('on', opts[k]); t.setAttribute('aria-pressed', opts[k]); if (k === 'follow' && opts[k] && V.zoom === 1) V.zoom = 6; return draw(); }
      case 'play': return play(!V.playing);
      case 'zin': return zoom(1.6);
      case 'zout': return zoom(1 / 1.6);
      case 'zfit': V.zoom = 1; return zoom(1);
      case 'corner': {
        const k = V.corners.find(c => c.n === t.dataset.n);
        setLoop(k.d - 120, k.d + 100);
        const [x, y] = posAt(V.ref, k.d); V.cx = x; V.cy = y; V.zoom = Math.max(V.zoom, 5);
        return draw();
      }
    }
  }

  function scrubAt(svg, e) { const r = svg.getBoundingClientRect(); return (e.clientX - r.left) / r.width * V.len; }
  // Nächste Stelle der Vergleichslinie zu einem Kartenpunkt
  function nearest(e) {
    const r = document.getElementById('trsvg').getBoundingClientRect();
    const wx = V.view.x0 + (e.clientX - r.left) * V.view.scale, wy = V.view.y0 + (e.clientY - r.top) * V.view.scale;
    let best = 0, dist = Infinity;
    for (let i = 0; i < V.ref.c.d.length; i++) { const p = A.point(V.ref.c.x[i], V.ref.c.z[i]), h = Math.hypot(p[0] - wx, p[1] - wy); if (h < dist) { dist = h; best = V.ref.c.d[i]; } }
    return best;
  }
  function mark(m) {
    if (V.mark == null) { V.mark = m; V.loop = null; document.getElementById('trhint').textContent = 'Start gesetzt. Rechtsklick für das Ende.'; return draw(); }
    const from = V.mark; V.mark = null; setLoop(from, m);
    document.getElementById('trhint').textContent = 'Schleife läuft. Klick in die Zeitleiste beendet sie.';
  }

  let drag = null;
  function bind(el) {
    el.addEventListener('click', e => { const t = e.target.closest('[data-tr]'); if (t && (t.tagName === 'BUTTON' || t.tagName === 'TR')) click(t); });
    el.addEventListener('change', e => {
      const t = e.target, k = t.dataset.tr;
      if (!k) return;
      if (k === 'record') return set('trainingRecord', t.checked);
      if (k === 'shsetup') { shareSetup = t.checked; return; }
      if (k === 'speed') { opts.speed = Number(t.value); return save(); }
      filt[k] = t.value; save(); home();
    });
    el.addEventListener('input', e => { if (e.target.id === 'trq') { filt.q = e.target.value; document.getElementById('trlist').innerHTML = opts.list === 'sessions' ? sessions() : list(); } });
    el.addEventListener('wheel', e => {
      if (view !== 'lap' || !V || !e.target.closest('#trmap')) return;
      e.preventDefault();
      const r = document.getElementById('trsvg').getBoundingClientRect();
      zoom(e.deltaY < 0 ? 1.25 : 0.8, [e.clientX - r.left, e.clientY - r.top]);
    }, { passive: false });
    el.addEventListener('pointerdown', e => {
      if (view !== 'lap' || !V) return;
      const svg = e.target.closest('[data-scrub]');
      if (svg && e.button === 0) { V.loop = null; V.mark = null; drag = { svg }; el.setPointerCapture(e.pointerId); return seek(scrubAt(svg, e)); }
      if (e.target.closest('#trmap') && !e.target.closest('button') && e.button < 2) {
        e.preventDefault();
        drag = { x: e.clientX, y: e.clientY }; el.setPointerCapture(e.pointerId);
        if (opts.follow) { opts.follow = false; const c = el.querySelector('[data-k=follow]'); if (c) c.classList.remove('on'); save(); }
      }
    });
    el.addEventListener('pointermove', e => {
      if (!drag || !V) return;
      if (drag.svg) return seek(scrubAt(drag.svg, e));
      V.cx -= (e.clientX - drag.x) * V.view.scale; V.cy -= (e.clientY - drag.y) * V.view.scale;
      drag.x = e.clientX; drag.y = e.clientY; draw();
    });
    el.addEventListener('pointerup', () => { drag = null; });
    el.addEventListener('contextmenu', e => {
      if (view !== 'lap' || !V) return;
      const svg = e.target.closest('[data-scrub]');
      if (svg) { e.preventDefault(); return mark(scrubAt(svg, e)); }
      if (e.target.closest('#trmap')) { e.preventDefault(); mark(nearest(e)); }
    });
    window.addEventListener('resize', () => { if (view === 'lap') { draw(); placeCorners(); } });
  }

  // Wird bei jedem Status-Update gerufen, solange der Bereich Training offen ist.
  function update(main, state) {
    S = state;
    let el = main.querySelector(':scope > #training');
    if (!el) {
      stop();
      main.innerHTML = '<div id="training"></div>';
      el = main.firstChild; root = el; view = 'home'; sig = '';
      bind(el);
    }
    loadTeam();
    if (view !== 'home') return;
    const T = S.training || {};
    const next = JSON.stringify([T.status, T.kind, T.track, T.vehicle, S.settings.trainingRecord, (T.laps || []).map(l => [l.id, l.shared, l.keep, l.sessionKeep])]);
    if (next !== sig) { sig = next; home(); }
  }

  window.TrainingView = { update };
})();
