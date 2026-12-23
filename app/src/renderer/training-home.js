// Training-Startseite: Aufnahme, Schnellvergleich, Rundenliste und Sessions.
// ctx kommt aus training-view.js: { S, opts, filt, save, laps, load, open, turns, root, offline, reload }
/* global Analysis, cmd, set, esc */
(function () {
  const A = Analysis;
  const lapTime = t => { if (!(t > 0)) return '–'; const ms = Math.round(t * 1000), m = Math.floor(ms / 60000); return m + ':' + ((ms - m * 60000) / 1000).toFixed(3).padStart(6, '0').replace('.', ','); };
  const num = (t, n = 3) => t > 0 ? t.toFixed(n).replace('.', ',') : '–';
  const gap = d => (d > 0 ? '+' : d < 0 ? '−' : '±') + Math.abs(d).toFixed(3).replace('.', ',');
  const when = at => new Date(at).toLocaleString('de-DE', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
  const pct = x => x ? x.percent.toFixed(1).replace('.', ',') + ' %' : '–';

  // ---------- Klassen und Autos ----------
  const CLASSES = ['Hypercar', 'LMP2', 'LMP3', 'GT3', 'GTE', 'IC']; // IC: Chevrolet Camaro ZL1 (Garage 56)
  function classOf(l) {
    const c = String(l.cls || '');
    if (/hyper/i.test(c)) return 'Hypercar';
    const s = c + ' ' + (l.car || '');
    if (/^ic$|innovative/i.test(c) || /camaro|zl1|garage ?56/i.test(s)) return 'IC';
    if (/lmp2|oreca/i.test(s)) return 'LMP2';
    if (/lmp3|ligier|ginetta|duqueine/i.test(s)) return 'LMP3';
    if (/gte|rsr|488|c8\.r\b/i.test(s)) return 'GTE';
    if (/gt3|hurac|mclaren|720s/i.test(s)) return 'GT3';
    if (/499p|gr010|\b963\b|9x8|v-series|valkyrie|m hybrid|a424|sc63|isotta|tipo ?6|vanwall|vandervell|glickenhaus|scg/i.test(s)) return 'Hypercar';
    return null;
  }
  // Eigene schnellste gültige Runde je Strecke und Auto (Schlüssel der Runden).
  function ownBest(all) {
    const best = new Map();
    for (const l of all) { if (!l.own || !l.valid || !(l.time > 0)) continue; const k = l.track + '|' + l.car, b = best.get(k); if (!b || l.time < b.time) best.set(k, l); }
    return new Set([...best.values()].map(l => l.key));
  }
  const carMatch = (f, l) => !f || (f.startsWith('cls:') ? classOf(l) === f.slice(4) : l.car === f.slice(4));
  function carOptions(all, cur) {
    const opt = (v, t, off) => `<option value="${esc(v)}" ${v === cur ? 'selected' : ''} ${off ? 'disabled' : ''}>${esc(t)}</option>`;
    const cars = cls => [...new Set(all.filter(l => l.car && classOf(l) === cls).map(l => l.car))].sort();
    const known = CLASSES.map(c => { const list = cars(c); return opt('cls:' + c, 'Alle ' + c + (list.length ? '' : ' · noch keine Runden'), !list.length) + list.map(x => opt('car:' + x, '\u00a0\u00a0\u00a0' + x)).join(''); });
    return opt('', 'Alle Fahrzeuge') + known.join('') + cars(null).map(x => opt('car:' + x, x)).join('');
  }

  // Letzte eigene gültige Runde gegen die schnellste im gleichen Auto, egal von wem. Nie ein anderes Auto.
  function quickPair(all) {
    const ok = all.filter(l => l.valid);
    const a = ok.filter(l => l.own && l.local).sort((x, y) => y.at - x.at)[0];
    if (!a) return null;
    const best = ok.filter(l => l.track === a.track && l.car === a.car).sort((x, y) => x.time - y.time);
    return { a, b: best.find(l => l.key !== a.key) || null, best: best[0] };
  }

  const ICON_SHARE = '<svg aria-hidden="true" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 15V4M8 8l4-4 4 4M5 13v6h14v-6"/></svg>';
  const ICON_DEL = '<svg aria-hidden="true" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/></svg>';

  function create(ctx) {
    const { opts, filt, save } = ctx;
    const svm = new Map(); // Team-Runde -> hat eine Setup-Datei zum Laden
    const askSetup = {};   // Runde -> Haken „Setup mitteilen“
    let teamAsked = '', shareArm = null, shareSetup = false, delArm = null, msg = '', sid = null;
    const losses = new Map(); // Session -> { sig, rows | 'load' | 'none' }

    // ---------- Kopf ----------
    function top() {
      const T = ctx.S.training || {}, rec = ctx.S.settings.trainingRecord !== false;
      const c = !rec ? ['var(--muted)', 'Aufnahme aus'] : { rec: ['var(--green)', 'Zeichnet auf', true], pause: ['var(--muted)', 'Pausiert'], wait: ['var(--amber)', 'Wartet auf LMU'] }[T.status]
        || ['var(--muted)', T.kind === 'training' ? 'Nicht im Auto' : T.kind ? (T.kind === 'race' ? 'Rennen' : 'Quali') + ' · keine Aufnahme' : 'Kein Training'];
      const chip = (k, v) => `<span class="trchip"><b style="color:${v ? 'var(--green)' : 'var(--muted)'}">${v ? '✓' : '–'}</b><span class="s">${k}</span><b>${esc(v || 'nicht erkannt')}</b></span>`;
      return `<div class="trq trtop"><label class="switch"><input type="checkbox" data-tr="record" ${rec ? 'checked' : ''}>Training automatisch aufnehmen</label>
        <span class="trstat" role="status" style="color:${c[0]}"><span class="dot ${c[2] ? 'pulse' : ''}" style="width:9px;height:9px;background:${c[0]}"></span>${c[1]}</span><span class="grow"></span>${chip('Strecke', T.track)}${chip('Auto', T.vehicle)}</div>`;
    }

    // ---------- Neue Bestzeiten ----------
    // Kam ein neuer Hinweis, kennt die Teamliste die Runde noch nicht: einmal neu laden.
    function hintLap(h, all) {
      const l = all.find(x => x.path === h.path);
      if (!l && teamAsked !== h.path) { teamAsked = h.path; setTimeout(ctx.reload, 0); }
      if (l && !svm.has(h.path)) { svm.set(h.path, false); ctx.load(l).then(r => { if (r.svm) { svm.set(h.path, true); ctx.redraw(); } }).catch(() => {}); }
      return l;
    }
    function news(all) {
      const B = ctx.S.best;
      if (!B) return '';
      const what = x => `${esc(x.track)} · ${esc(x.car)} · ${x.wet ? 'Nass' : 'Trocken'}`;
      const h = B.hints[0], d = B.done;
      const hint = h ? `<div class="trnews team" role="status"><span class="trwho grow"><span class="t">Neue Team-Bestzeit von ${esc(h.name)}</span><span class="s">${what(h)} · ${when(h.at)}${B.hints.length > 1 ? ` · noch ${B.hints.length - 1} weitere` : ''}</span></span>
          <span class="trnewt"><b class="mono">${lapTime(h.time)}</b><span class="s"><span class="mono" style="color:var(--red)">${num(h.mine - h.time)} s</span> schneller als du</span></span>
          <button type="button" class="btn primary" data-tr="bestgo" data-id="${esc(h.path)}" ${hintLap(h, all) ? '' : 'disabled'}>Mit meiner vergleichen</button>${svm.get(h.path) ? `<button type="button" class="btn" data-tr="bestsvm" data-id="${esc(h.path)}">Setup laden</button>` : ''}
          <button type="button" class="ibtn" data-tr="bestclose" data-id="${esc(h.path)}" aria-label="Hinweis schließen">✕</button></div>` : '';
      const asks = B.asks.map(a => `<div class="trnews ask" role="status"><span class="trwho grow"><span class="t">Neue Bestzeit mit dem Team teilen?</span><span class="s">${what(a)}${a.old ? ' · ersetzt deine geteilte Runde mit ' + lapTime(a.old) : ''}</span></span>
          <span class="trnewt"><b class="mono">${lapTime(a.time)}</b></span>${a.hasSetup ? `<label class="switch"><input type="checkbox" data-tr="asksetup" data-id="${esc(a.id)}" ${askSetup[a.id] ?? ctx.S.settings.shareBestSetup ? 'checked' : ''}>Setup mitteilen</label>` : ''}
          <button type="button" class="btn primary" data-tr="bestshare" data-id="${esc(a.id)}">Teilen</button><button type="button" class="btn" data-tr="bestskip" data-id="${esc(a.id)}">Nicht teilen</button></div>`).join('');
      const done = d ? `<div class="trnews done" role="status"><b style="color:var(--green)">✓</b><span class="t grow">Bestzeit ${lapTime(d.time)} geteilt, ${d.setup ? 'mit' : 'ohne'} Setup.</span><button type="button" class="btn" data-tr="bestundo">Rückgängig</button><button type="button" class="ibtn" data-tr="bestdone" aria-label="Schließen">✕</button></div>` : '';
      return hint + asks + done;
    }

    function first(all) {
      const steps = [['LMU starten', 'Training auf einer beliebigen Strecke öffnen.'], ['Losfahren', 'Die App erkennt Strecke und Auto und zeichnet von allein auf.'], ['Vergleichen', 'Nach der ersten vollen Runde steht sie hier.']];
      return `<div class="trq trfirst"><span class="trh">Noch keine Runde aufgezeichnet</span><div>${steps.map(([t, d], i) => `<div class="trstep"><b class="trtag a">${i + 1}</b><b>${t}</b><span class="s">${d}</span></div>`).join('')}</div>
        ${all.length ? `<button type="button" class="btn" data-tr="showteam">${all.length} ${all.length === 1 ? 'Runde' : 'Runden'} vom Team ansehen</button>` : ''}</div>`;
    }

    function quick(all) {
      const q = quickPair(all), ref = ctx.S.settings.trainRef || 'best';
      const side = (label, l, col) => `<div class="trqs"><span class="s">${label}</span><b class="mono" style="color:${col}">${l ? lapTime(l.time) : '–'}</b><span class="s">${l ? esc(l.name) + ' · ' + esc(l.car || '–') : 'noch keine'}</span></div>`;
      const d = q && q.best ? q.a.time - q.best.time : null;
      const picked = ctx.S.settings.trainRefLap;
      const refs = [['best', 'Meine beste Runde'], ['team', 'Schnellste im Team'], ['last', 'Meine letzte Runde'], ['pick', 'In der Analyse gewählte Runde' + (picked ? ` · ${picked.name} ${lapTime(picked.time)}` : '')]];
      return `<div class="trquick"><div class="trq trqbox">${side('Letzte Runde', q && q.a, 'var(--amber)')}
          <b class="mono trgap" style="color:${d > 0 ? 'var(--red)' : 'var(--green)'}">${d == null ? '' : d === 0 ? 'Bestzeit' : gap(d)}</b>${side('Beste Runde', q && q.best, 'var(--violet)')}<span class="grow"></span>
          <button type="button" class="btn primary" data-tr="quick" ${q ? '' : 'disabled'}>${q && !q.b ? 'Ansehen' : 'Vergleichen'}</button></div>
        <button type="button" class="trq trself" data-tr="free" ${all.length ? '' : 'disabled'}><b class="trtag a">A</b><b class="trtag b">B</b><span class="t">Selbst wählen</span></button></div>
        <label class="trq trref"><span class="t">Im Trainings-Overlay vergleichen mit</span><select data-tr="ref">${refs.map(([v, t]) => `<option value="${v}" ${v === ref ? 'selected' : ''} ${v === 'pick' && !picked ? 'disabled' : ''}>${esc(t)}</option>`).join('')}</select></label>`;
    }

    // ---------- Rundenliste ----------
    function filtered() {
      const q = filt.q.trim().toLowerCase();
      return ctx.laps().filter(l => (!filt.track || l.track === filt.track) && carMatch(filt.car, l) && (!filt.tank || l.tank === filt.tank)
        && (!filt.who || (filt.who === 'mine' ? l.own : !l.own))
        && (!q || [l.name, l.track, l.car, classOf(l), l.tank, lapTime(l.time)].join(' ').toLowerCase().includes(q))).sort((a, b) => b.at - a.at);
    }

    function list() {
      const all = ctx.laps(), rows = filtered(), mine = ownBest(all);
      const foot = ctx.offline ? '<div class="trempty">Ohne Internet: nur deine Runden auf diesem PC. <button type="button" class="btn" data-tr="reload">Neu laden</button></div>' : '';
      const head = `<div class="trrow trhd"><span>Fahrer</span><span>Strecke · Auto</span><span>Zeit</span><span class="w">S1</span><span class="w">S2</span><span class="w">S3</span><span class="w">Tank</span><span class="r">${rows.length} ${rows.length === 1 ? 'Runde' : 'Runden'}</span></div>`;
      if (!rows.length) return head + `<div class="trempty">${all.length ? 'Keine Runde passt zu deiner Suche.' : 'Noch keine Runde.'}</div>` + foot;
      return head + rows.map(l => {
        const s3 = l.s3 || (l.s1 && l.s2 ? l.time - l.s1 - l.s2 : null), id = esc(l.id || ''), key = esc(l.key);
        const armed = shareArm === l.id && l.local, slower = armed && all.find(x => x.own && x.shared && x.id !== l.id && x.track === l.track && x.car === l.car && (x.wetness > 0.1) === (l.wetness > 0.1) && x.time > l.time);
        return `<div class="trrow ${l.valid ? '' : 'off'} ${mine.has(l.key) ? 'best' : ''}">
          <span class="trwho"><span class="t">${esc(l.name)}</span><span class="s" ${l.valid ? '' : 'style="color:var(--amber)"'}>${when(l.at)}${l.valid ? '' : ' · ' + esc(l.reason || 'ungültig')}</span></span>
          <span class="trwho"><span>${esc(l.track || '–')}</span><span class="s">${esc(l.car || '–')}${l.wetness == null ? '' : l.wetness > 0.1 ? ' · <b class="trwet">Nass</b>' : ' · Trocken'}</span></span>
          <b class="mono trtime" ${mine.has(l.key) ? 'title="Deine schnellste Runde mit diesem Auto"' : ''}>${lapTime(l.time)}</b><span class="mono w">${num(l.s1)}</span><span class="mono w">${num(l.s2)}</span><span class="mono w">${num(s3)}</span><span class="s w">${esc(l.tank || '–')}${l.tankPct != null ? ' ' + l.tankPct + ' %' : ''}</span>
          <span class="tract"><button type="button" class="btn" data-tr="view" data-key="${key}">Ansehen</button>
            ${l.own ? '' : `<button type="button" class="btn" data-tr="versus" data-key="${key}">Vergleich</button>`}
            ${l.local ? `<button type="button" class="ibtn ${l.keep ? 'on' : ''}" data-tr="keep" data-id="${id}" aria-pressed="${!!l.keep}" aria-label="Behalten" title="${l.keep ? 'Wird behalten' : 'Behalten'}">${l.keep ? '★' : '☆'}</button>
            <button type="button" class="ibtn ${l.shared ? 'on' : ''}" data-tr="${l.shared ? 'unshare' : 'share'}" data-id="${id}" ${l.valid ? '' : 'style="visibility:hidden"'} aria-label="${l.shared ? 'Geteilt, zurückziehen' : 'Teilen'}" title="${l.shared ? 'Geteilt. Klick zieht sie zurück' : 'Mit dem Team teilen'}">${ICON_SHARE}</button>
            <button type="button" class="ibtn ${delArm === l.id ? 'del' : ''}" data-tr="del" data-id="${id}" aria-label="${delArm === l.id ? 'Wirklich löschen' : 'Löschen'}" title="${delArm === l.id ? 'Nochmal klicken zum Löschen' : 'Löschen'}">${ICON_DEL}</button>` : ''}</span>
        </div>${armed ? `<div class="trshare"><span>${slower ? 'Ersetzt deine geteilte Runde mit ' + lapTime(slower.time) : ''}</span>${l.hasSetup ? `<label class="switch"><input type="checkbox" data-tr="shsetup" ${shareSetup ? 'checked' : ''} title="Mit Setup-Datei zum Herunterladen, falls sie aufgezeichnet ist">Setup mitteilen</label>` : ''}<button type="button" class="btn" data-tr="shareoff">Abbrechen</button><button type="button" class="btn primary" data-tr="sharego" data-id="${id}">Runde teilen</button></div>` : ''}`;
      }).join('') + foot;
    }

    // ---------- Sessions ----------
    function sessionList() {
      const groups = new Map();
      for (const l of ctx.laps().filter(x => x.local)) { const k = l.session || l.id; if (!groups.has(k)) groups.set(k, []); groups.get(k).push(l); }
      return [...groups.entries()].map(([key, ls]) => ({ key, laps: ls.sort((a, b) => a.at - b.at) })).sort((a, b) => b.laps[0].at - a.laps[0].at);
    }
    const current = all => all.find(s => s.key === sid) || all[0];

    // Zeitverlust je Kurve: Telemetrie der gültigen Runden im Hintergrund laden, dann neu zeichnen.
    function loss(s, ok) {
      const sig = ok.map(l => l.key).join();
      const have = losses.get(s.key);
      if (have && have.sig === sig) return have.rows;
      if (ok.length < 2) return [];
      const entry = { sig, rows: 'load' };
      losses.set(s.key, entry);
      (async () => {
        const rows = await ctx.turns(), loaded = [];
        for (const l of ok) { const r = await ctx.load(l).catch(() => null); if (r && r.c.d.length > 10) loaded.push({ ...r, key: l.key }); }
        const len = Math.max(0, ...loaded.map(r => r.trackLen || r.c.d.at(-1))), def = loaded.length ? A.turnDef(rows, loaded[0].track, loaded[0].trackLen) : null;
        entry.rows = def ? A.timeLoss(def, loaded, len) : 'none';
      })().catch(() => { entry.rows = []; }).finally(ctx.redraw);
      return entry.rows;
    }

    function reasons(x) {
      const out = [];
      if (x.apex != null && x.apex <= -2) out.push(`Am Apex ${Math.round(-x.apex)} km/h langsamer`);
      if (x.brake != null && Math.abs(x.brake) >= 4) out.push(`Du bremst im Schnitt ${Math.round(Math.abs(x.brake))} m ${x.brake < 0 ? 'früher' : 'später'}`);
      return [out[0] || 'Kein einzelner Grund erkennbar', out[1] || `Am besten in deiner Runde mit ${lapTime(x.best.time)}`];
    }

    function session(s) {
      if (!s) return '<div class="trq trempty">Noch keine Session mit eigenen Runden.</div>';
      const ok = s.laps.filter(l => l.valid), c = A.consistency(ok.map(l => l.time)), best = ok.length ? Math.min(...ok.map(l => l.time)) : 0;
      const full = ok.filter(l => l.s1 > 0 && l.s2 > 0), secs = l => l.s1 > 0 && l.s2 > 0 ? [l.s1, l.s2, l.s3 || l.time - l.s1 - l.s2] : [null, null, null];
      const sec = [0, 1, 2].map(i => A.consistency(full.map(l => secs(l)[i])));
      const worst = sec.every(Boolean) ? sec.reduce((w, x, i) => x.percent < sec[w].percent ? i : w, 0) : -1;
      const bestSec = [0, 1, 2].map(i => full.length ? Math.min(...full.map(l => secs(l)[i])) : 0);
      const box = (k, v, u, col = 'var(--text)') => `<div class="trq trval1"><span class="s">${k}</span><b class="mono" style="color:${col}">${v}</b><span class="s">${u}</span></div>`;
      const L = loss(s, ok);
      const topLoss = Array.isArray(L) ? L.filter(x => x.loss >= 0.01).slice(0, 3) : [];
      const zeit = L === 'none' ? '<div class="trq trpad s">Kurven für diese Strecke noch nicht festgelegt.</div>' : L === 'load' ? '<div class="trq trpad s">Kurven werden ausgewertet …</div>'
        : topLoss.length ? `<div class="trq trpad"><div class="trbase"><span class="t">Hier holst du ${num(topLoss.reduce((n, x) => n + x.loss, 0), 2)} s je Runde</span><span class="s">im Schnitt je Runde, verglichen mit deiner besten Durchfahrt</span></div>
          ${topLoss.map(x => { const [r1, r2] = reasons(x); return `<button type="button" class="trloss" data-tr="lossgo" data-n="${esc(x.n)}"><b class="mono">T${esc(x.n)}</b><b class="mono" style="color:var(--red)">${num(x.loss, 2)} s</b><span class="trwho"><span class="t">${r1}</span><span class="s">${r2}</span></span><span class="s">Ansehen ›</span></button>`; }).join('')}</div>` : '';
      const cell = (v, i, valid) => { const d = v && valid ? v - bestSec[i] : null; return `<span class="mono trsec ${d === 0 ? 'best' : d > 0.3 ? 'bad' : ''}">${num(v)}</span>`; };
      return `<div class="trvals">${box('Bestzeit', lapTime(best), ok.length ? 'Runde ' + ok.find(l => l.time === best).lap : 'keine gültige Runde', 'var(--violet)')}${box('Schnitt', c ? lapTime(c.avg) : '–', c ? gap(c.avg - best) + ' s zur Bestzeit' : 'ab 2 gültigen Runden')}${box('Konstanz', pct(c), c ? '± ' + num(c.sd) + ' s je Runde' : 'ab 2 gültigen Runden')}${box('Gültige Runden', `${ok.length} von ${s.laps.length}`, esc(s.laps[0].car || ''))}</div>
        ${worst >= 0 ? `<div class="trq trpad"><span class="t">Am wenigsten konstant bist du in Sektor ${worst + 1}.</span><div class="trsecs">${sec.map((x, i) => `<div class="${i === worst ? 'bad' : ''}"><span class="s">Sektor ${i + 1}</span><b class="mono">${pct(x)}</b><span class="s">± ${num(x.sd)} s</span></div>`).join('')}</div></div>` : ''}
        ${zeit}
        <div class="trq trtab"><div class="s"><span>Runde</span><span>Zeit</span><span>Abstand</span><span>Sektor 1</span><span>Sektor 2</span><span>Sektor 3</span></div>
          ${s.laps.map(l => `<button type="button" data-tr="seslap" data-key="${esc(l.key)}"><span class="s">R${l.lap}</span><b class="mono" style="color:${!l.valid ? 'var(--muted)' : l.time === best ? 'var(--violet)' : 'var(--text)'}">${lapTime(l.time)}</b><span class="mono s">${!l.valid ? esc(l.reason || 'ungültig') : l.time === best ? 'Bestzeit' : gap(l.time - best)}</span>${secs(l).map((v, i) => cell(v, i, l.valid)).join('')}</button>`).join('')}</div>`;
    }

    // ---------- Seite ----------
    const options = (vals, cur, all) => `<option value="">${all}</option>` + vals.map(v => `<option value="${esc(v)}" ${v === cur ? 'selected' : ''}>${esc(v)}</option>`).join('');
    function draw() {
      const all = ctx.laps(), ses = opts.list === 'sessions', ss = ses ? sessionList() : [], cur = ses ? current(ss) : null;
      const scroll = ctx.root.querySelector('.trbody')?.scrollTop || 0, typing = document.activeElement?.id === 'trq' ? document.activeElement.selectionStart : null;
      const kept = !!cur && cur.laps.every(l => l.sessionKeep);
      const body = !all.some(l => l.own) && !opts.team ? first(all) : `${quick(all)}
        <div class="trfilter"><span class="trseg" role="group" aria-label="Ansicht">${[['laps', 'Runden'], ['sessions', 'Sessions']].map(([k, t]) => `<button type="button" class="${opts.list === k ? 'on' : ''}" data-tr="list" data-k="${k}" aria-pressed="${opts.list === k}">${t}</button>`).join('')}</span>
        ${ses ? (cur ? `<select data-tr="sid" aria-label="Session" class="grow">${ss.map(s => `<option value="${esc(s.key)}" ${s === cur ? 'selected' : ''}>${esc(`${when(s.laps[0].at)} · ${s.laps[0].track || '–'} · ${s.laps[0].car || '–'} · ${s.laps.length} ${s.laps.length === 1 ? 'Runde' : 'Runden'}`)}</option>`).join('')}</select>
          <button type="button" class="btn ${kept ? 'on' : ''}" data-tr="keepses" data-id="${esc(cur.key)}" aria-pressed="${kept}">${kept ? '★ Session wird behalten' : '☆ Session behalten'}</button>` : '')
        : `<input type="search" id="trq" placeholder="Suchen …" aria-label="Runden suchen" value="${esc(filt.q)}">
          <select data-tr="track" aria-label="Strecke filtern">${options([...new Set(all.map(l => l.track).filter(Boolean))].sort(), filt.track, 'Alle Strecken')}</select>
          <select data-tr="car" aria-label="Fahrzeug filtern">${carOptions(all, filt.car)}</select>
          <select data-tr="tank" aria-label="Tank filtern" title="100 % = der Sprit, den 100 % VE brauchen (Fuel Ratio)"><option value="">Jeder Tank</option>${[['Quali', 'Quali (bis 35 %)'], ['Mittel', 'Mittel (36–69 %)'], ['Voll', 'Voll (ab 70 %)']].map(([v, t]) => `<option value="${v}" ${v === filt.tank ? 'selected' : ''}>${t}</option>`).join('')}</select>
          <span class="trseg" role="group" aria-label="Herkunft">${[['', 'Alle'], ['mine', 'Meine'], ['team', 'Team']].map(([v, t]) => `<button type="button" class="${filt.who === v ? 'on' : ''}" data-tr="who" data-k="${v}" aria-pressed="${filt.who === v}">${t}</button>`).join('')}</span>`}</div>
        ${msg ? `<div class="err" role="status">${esc(msg)}</div>` : ''}
        ${ses ? `<div class="trses">${session(cur)}</div>` : `<div class="trlist" id="trlist">${list()}</div>`}`;
      ctx.root.innerHTML = `<div class="tr trbody"><h1>Training</h1>${news(all)}${top()}${body}</div>`;
      ctx.root.querySelector('.trbody').scrollTop = scroll;
      if (typing != null) { const q = document.getElementById('trq'); if (q) { q.focus(); q.setSelectionRange(typing, typing); } }
    }

    async function click(act, t) {
      const id = t.dataset.id, key = t.dataset.key, all = ctx.laps();
      switch (act) {
        case 'quick': { const q = quickPair(all); return q && ctx.open(q.a.key, q.b && q.b.key); }
        case 'free': { const q = quickPair(all), a = q ? q.a : all.find(l => l.valid) || all[0]; return a && ctx.open(a.key, q && q.b && q.b.key, { pick: 'a' }); }
        case 'view': return ctx.open(key, null);
        case 'versus': { const l = all.find(x => x.key === key), mine = all.filter(x => x.own && x.valid && x.track === l.track).sort((x, y) => (y.car === l.car) - (x.car === l.car) || x.time - y.time)[0]; return mine ? ctx.open(mine.key, key) : ctx.open(key, null); }
        case 'showteam': opts.team = true; save(); return draw();
        case 'list': opts.list = t.dataset.k; save(); return draw();
        case 'who': filt.who = t.dataset.k; save(); return draw();
        case 'reload': return ctx.reload();
        case 'keep': await cmd('keepLap', { id, keep: t.getAttribute('aria-pressed') !== 'true' }); return;
        case 'keepses': await cmd('keepSession', { session: id, keep: t.getAttribute('aria-pressed') !== 'true' }); return;
        case 'seslap': { const s = current(sessionList()), best = s.laps.filter(l => l.valid).sort((x, y) => x.time - y.time)[0]; return ctx.open(key, best && best.key !== key ? best.key : null); }
        case 'lossgo': {
          const s = current(sessionList()), have = losses.get(s.key), x = Array.isArray(have?.rows) && have.rows.find(r => r.n === t.dataset.n);
          return x && ctx.open(x.slowest.key, x.best.key, { turn: x.n });
        }
        case 'bestgo': {
          const h = ctx.S.best.hints.find(x => x.path === id), l = all.find(x => x.path === id);
          if (!h || !l) return;
          await ctx.open('L:' + h.mineId, l.key);
          return void cmd('hintClose', { path: id });
        }
        case 'bestsvm': { const l = all.find(x => x.path === id), r = await cmd('saveSetup', { path: id, name: l && l.name }); if (!r || !r.canceled) msg = r && r.ok ? 'Setup gespeichert.' : 'Setup konnte nicht gespeichert werden.'; return ctx.redraw(); }
        case 'bestclose': return void cmd('hintClose', { path: id });
        case 'bestskip': return void cmd('bestSkip', { id });
        case 'bestdone': return void cmd('bestDone');
        case 'bestshare': case 'bestundo': {
          t.disabled = true;
          const r = await cmd(act === 'bestundo' ? 'bestUndo' : 'bestShare', { id, setup: askSetup[id] ?? !!ctx.S.settings.shareBestSetup });
          msg = r && r.ok ? '' : (r && r.error) || 'Hat nicht geklappt';
          return ctx.reload();
        }
        case 'share': shareArm = id; shareSetup = false; return draw();
        case 'shareoff': shareArm = null; return draw();
        case 'sharego': case 'unshare': {
          t.disabled = true;
          const r = await cmd(act === 'unshare' ? 'unshareLap' : 'shareLap', { id, setup: act === 'sharego' && shareSetup });
          shareArm = null; msg = r && r.ok ? '' : (r && r.error) || 'Hat nicht geklappt';
          return ctx.reload();
        }
        case 'del':
          if (delArm === id) { delArm = null; await cmd('deleteLap', { id }); return; }
          delArm = id; setTimeout(() => { if (delArm === id) { delArm = null; ctx.redraw(); } }, 4000); return draw();
      }
    }
    function change(k, t) {
      if (k === 'record') return set('trainingRecord', t.checked);
      if (k === 'asksetup') { askSetup[t.dataset.id] = t.checked; return; }
      if (k === 'shsetup') { shareSetup = t.checked; return; }
      if (k === 'ref') return set('trainRef', t.value);
      if (k === 'sid') { sid = t.value; return draw(); }
      if (k in filt) { filt[k] = t.value; save(); draw(); }
    }
    const search = v => { filt.q = v; document.getElementById('trlist').innerHTML = list(); };
    return { draw, click, change, search, say: m => { msg = m; } };
  }

  window.TrainingHome = { create, quickPair, classOf, carMatch, carOptions, ownBest, lapTime, num, gap, when };
})();
