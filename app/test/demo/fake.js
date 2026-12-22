// Testzustand für Overlay und Einstellungen im Browser (ohne Electron).
(function () {
  const now = Date.now();
  const start = now - 3.2 * 3600e3;
  const members = [['u1', 'Alex'], ['u2', 'Chris'], ['u3', 'Ben'], ['u4', 'Dana']].map(([user_id, name]) => ({ user_id, name }));
  const plan = [['u2', 'u3', 27, 46, 'Medium'], ['u3', 'u2', 28, 48, 'Medium'], ['u2', 'u1', 27, 48, null], ['u1', 'u2', 28, 48, 'Medium'], ['u3', 'u1', 28, 48, 'Medium'], ['u2', 'u4', 28, 48, null], ['u4', 'u3', 28, 48, 'Medium'], ['u1', 'u2', 24, 42, 'Hard']];
  const stints = plan.map(([d, s, laps, min, t], i) => ({ id: 's' + i, position: i + 1, user_id: d, spotter_id: s, driver_name: null, spotter_name: null, laps, duration_minutes: min, tire_fl: t, tire_fr: t, tire_rl: i === 4 ? 'Soft' : t, tire_rr: i === 4 ? 'Soft' : t, pit_seconds: i > 0 && i < 4 ? [52.0, 38.7, 51.2][i - 1] : null }));
  let t = start; const starts = stints.map(s => { const x = t; t += s.duration_minutes * 60000; return x; });
  const state = {
    user: { id: 'u1', name: 'Alex' }, isMember: true, online: true, pending: 0, version: '0.7.14',
    races: [{ teamId: 't1', teamName: 'Team 1', car: 'BMW M4 GT3', eventName: '6h Watkins Glen', start, end: start + 6 * 3600e3, running: true }],
    team: { id: 't1', name: 'Team 1', car_number: '23', est_lap_time_seconds: 106.4, pit_delta_seconds: 50 },
    event: { name: '6h Watkins Glen', track: 'Watkins Glen', tyre_sets: 12 },
    stints, members, starts, stintIdx: 3, lapsInStint: 12.4, consumption: { ve: { avg: 2.84, last: 2.91, n: 5 }, fuel: { avg: 2.31, last: 2.27, n: 5 }, fuelUnit: 'L' }, weather: { air: 22, track: 31.4, rain: 0, cloud: 30, wetAvg: 0, wetMin: 0, wetMax: 0, wind: 0, windKph: 11.5, windDir: 7, sky: 'Light Clouds' }, forecast: [['Clear', 23, 0, -1.2], ['Light Clouds', 22, 10, 0.3], ['Mostly Cloudy', 21, 20, 1.5], ['Light Rain', 19, 60, 2.7], ['Overcast', 18, 30, 3.9]].map(([sky, temp, rain, h], i) => ({ at: i / 4, sky, temp, rain, humidity: 55, windKph: 11.5, windDir: 7, clock: Date.now() + h * 3600e3, now: i === 1, past: i === 0 })), cuts: { count: 4, complete: true, allowed: 5, points: 2, openList: [], open: 0, byDriver: [{ name: 'Alex', n: 2 }, { name: 'Dana', n: 1 }, { name: 'Chris', n: 1 }], served: [{ lap: 61, body: 'Stop-and-Go · 10,4 s' }], laps: [{ lap: 91, driver: 'Alex', time: 107.412, stint: 4 }, { lap: 77, driver: 'Alex', time: 108.03, stint: 3 }, { lap: 52, driver: 'Dana', time: 107.9, stint: 2 }, { lap: 18, driver: 'Chris', time: 109.2, stint: 1 }] },
    status: 'ok',
    live: { slot: 14, carNumber: '23', driver: 'Alex', vehicle: 'BMW M4 GT3', carClass: 'GT3', driving: false, pitState: 'none', laps: 94, lastLap: 107.381, bestLap: 106.802, avgLap: 107.9, classPosition: 3, startClassPosition: 6, damagePct: 19, fuel: 45, stops: 3, ve: 52, veLapsLeft: 19.4, fuelLapsLeft: 21.7, forcedLeft: 16.3, vePerLap: 2.84, fuelPerLap: 2.31, timeRemaining: 3 * 3600 + 42 * 60 + 18 },
    driverData: { at: now - 2000, fuel: 61, ve: 52, tyres: [['fl', 78, 88], ['fr', 64, 99], ['rl', 83, 84], ['rr', 81, 72]].map(([pos, wear, temp]) => ({ pos, wear, temp, compound: 'Medium' })), damage: {} },
    presence: [{ user_id: 'u1', name: 'Alex', role: 'driver', version: '0.7.14' }, { user_id: 'u2', name: 'Chris', role: 'spotter', version: '0.7.13' }, { user_id: 'u3', name: 'Ben', role: 'spotter', openStint: 's5' }],
    feed: [{ at: now - 60000, type: 'pit_out', text: 'Box raus' }, { at: now - 100000, type: 'driver_change', text: 'Fahrerwechsel Chris → Alex' }, { at: now - 120000, type: 'pit_stop', text: 'Stopp 3 · 51.2 s' }],
    hint: { kind: 'pace', avgLap: 107.9, planned: 106.4, delta: 1.5 },
    incidentLoss: { i0: { lost: 4.2, after: 0.6, afterN: 5, ref: 108.5 }, i1: { lost: 14.1, after: 0.9, afterN: 4, ref: 107.95 }, i2: { lost: 9.8, after: 0.2, afterN: 2, ref: 107.8 } },
    incidents: [{ id: 'i0', stint_id: 's1', occurred_at: new Date(now - 150 * 60000).toISOString(), lap: 41, driver_name: 'Ben', kind: 'Schaden', body: 'Schaden 0 % → 13 %', source: 'app', damage: { front: 'leicht', rear: 'leicht' } }, { id: 'i00', stint_id: 's2', occurred_at: new Date(now - 95 * 60000).toISOString(), lap: 66, driver_name: 'Chris', kind: 'Strafe', body: 'Offene Strafen: 1', source: 'app', damage: null }, { id: 'i1', stint_id: 's3', occurred_at: new Date(now - 30 * 60000).toISOString(), lap: 88, driver_name: 'Alex', kind: 'Kontakt', body: 'Kontakt mit #7 in Kurve 1', source: 'manual', damage: {} }, { id: 'i2', stint_id: 's3', occurred_at: new Date(now - 5 * 60000).toISOString(), lap: 93, driver_name: 'Alex', kind: 'Langsame Lap', body: 'Lap 93: 1:57.600 (+9.8 s)', source: 'app', damage: { front: 'leicht' } }],
    comments: [{ id: 'c1', stint_id: 's3', user_id: 'u2', body: 'Gelb in S2, Kurve 7.', created_at: new Date(now - 8 * 60000).toISOString() }, { id: 'c2', stint_id: 's3', user_id: 'u2', incident_id: 'i1', body: 'Wurde in T1 abgedrängt.', created_at: new Date(now - 29 * 60000).toISOString() }],
    settings: { mode: 'auto', whenDriving: 'hide', preview: true, rememberPos: true, lockPos: false, overlayHeight: 'jetzt', scale: 100, opacity: 94, startTab: new URLSearchParams(location.search).get('tab') || 'jetzt', clickThrough: false, display: 0, blocks: {}, replanThreshold: 1, replanCleanLaps: 5, replanAgain: 1, shortcuts: { toggle: 'Ctrl+Shift+P', mouse: 'Ctrl+Shift+M', tab1: 'Ctrl+Shift+1', tab2: 'Ctrl+Shift+2', tab3: 'Ctrl+Shift+3', tab4: 'Ctrl+Shift+4', incident: 'Ctrl+Shift+V', driverChange: 'Ctrl+Shift+F' }, autostart: false, tray: true, autoUpdate: true, useRest: true },
    overlayOn: true, previewActive: false, lastReplan: new URLSearchParams(location.search).get('undo'),
    sessionKind: 'training',
    training: {
      kind: 'training', status: 'rec', track: 'Watkins Glen', vehicle: 'BMW M4 LMGT3', rate: 88,
      live: { lapTime: 52.318, speed: 238, gear: 5, gas: 100, brake: 0, steer: 0.08, lap: 8, best: 87.311 },
      check: [['Gas', '88/s'], ['Bremse', '88/s'], ['Lenkung', '88/s'], ['Gang', '88/s'], ['Speed', '88/s'], ['Position', '88/s'], ['VE', '88/s'], ['Sprit', '88/s'], ['Reifen', 'bei Änderung'], ['Schaden', 'bei Änderung']].map(([label, text]) => ({ label, text, ok: true })),
      laps: [[5, 87.311, 29.012, 30.463, 27.836, 279, 'Quali', 14, true], [7, 87.495, 29.071, 30.532, 27.892, 279, 'Quali', 11, true], [3, 88.104, 29.207, 30.738, 28.159, 277, 'Voll', 94, true], [2, 88.689, 29.384, 30.951, 28.354, 276, 'Voll', 97, true], [6, 88.012, 29.122, 30.604, 28.286, 278, 'Quali', 12, false, 'Track Limits'], [4, 103.215, null, null, null, 262, 'Quali', 15, false, 'In-Lap'], [1, 101.88, null, null, null, 255, 'Voll', 100, false, 'Out-Lap']]
        .map(([lap, time, s1, s2, s3, top, tank, tankPct, valid, reason]) => ({ id: 'l' + lap, lap, time, s1, s2, s3, top, tank, tankPct, valid, reason, track: 'Watkins Glen', vehicle: 'BMW M4 LMGT3' })),
    },
  };
  const q = new URLSearchParams(location.search).get('state');
  if (q) state.status = q;
  if (q === 'no_car') state.candidates = [{ slot: 14, carNumber: '23', driver: 'Alex', carClass: 'GT3' }, { slot: 9, carNumber: '32', driver: 'A. Müller', carClass: 'GT3' }];
  if (q === 'offline') { state.status = 'ok'; state.online = false; state.pending = 3; }
  const fin = new URLSearchParams(location.search).get('finish');
  if (fin) {
    state.live.finish = Number(fin);
    state.finish = { teamId: 't1', at: now, status: Number(fin), classPosition: 3, startClassPosition: 6, place: 9, carClass: 'GT3', laps: 201, recordedLaps: 201, cleanLaps: 172, avg: 107.62, sd: 0.41, best: 106.802, stops: 6, pitTotal: 302.4, incidents: 4,
      drivers: [{ name: 'Alex', laps: 72, avg: 107.41 }, { name: 'Chris', laps: 66, avg: 107.88 }, { name: 'Ben', laps: 63, avg: 107.59 }] };
  }
  // Toolbox wie aus toolbox.js (view): Klasse GT3, wir P3.
  {
    const mk = (pos, slot, num, name, gap, ld, ve, per, stops, reach, us) => ({ slot, carNumber: num, name, carClass: 'GT3', classPos: pos, us: !!us, gap, lapsDiff: ld, inPits: false,
      energy: { kind: 've', pct: ve, per }, reach, stops, togo: 124, avg: 107.6, stopsDone: 2 });
    const cars = [mk(1, 7, '7', 'Iron Lynx', -41.8, 0, 12, 3.0, 4, 4), mk(2, 91, '91', 'Manthey EMA', -12.6, 0, 71, 2.9, 3, 24), mk(3, 14, '23', 'SCC', 0, 0, 58, 2.84, 3, 20, true),
      mk(4, 54, '54', 'AF Corse', 6.9, 0, 96, 2.8, 3, 34), mk(5, 88, '88', 'Proton Competition', 19.4, 0, 33, 3.1, 4, 10), mk(6, 12, '12', 'Rinaldi', 0, 1, 88, 2.7, 3, 32)];
    const pc = (d) => cars.map((c, i) => ({ slot: c.slot, delta: c.us ? null : d[i], eta: c.slot === 91 && d[i] < 0 ? 12.6 / -d[i] : null }));
    state.toolbox = { carClass: 'GT3', timeLeft: 13338, fcy: false, cars, pace: {
      3: { n: 3, from: 91, to: 93, ourAvg: 107.71, cars: pc([0.5, -0.61, null, 0.22, -0.3, 0.9]) },
      5: { n: 5, from: 89, to: 93, ourAvg: 107.62, cars: pc([0.31, -0.42, null, 0.18, -0.27, 0.8]) },
      10: { n: 10, from: 84, to: 93, ourAvg: 107.66, cars: pc([0.28, -0.35, null, 0.02, -0.21, 0.75]) },
      stint: { n: 15, from: 79, to: 93, ourAvg: 107.69, cars: pc([0.25, -0.3, null, 0.04, -0.2, 0.7]) } } };
    if (new URLSearchParams(location.search).get('toolbox') === 'leer') state.toolbox = null;
    if (new URLSearchParams(location.search).get('update')) { state.update = new URLSearchParams(location.search).get('update'); state.version = '0.7.10'; }
    if (new URLSearchParams(location.search).get('laps') === 'geschaetzt') state.lapsGuess = true;
    if (new URLSearchParams(location.search).get('hint') === 'stint') state.hint = { kind: 'stint', idx: 2, planned: 34, actual: 31, at: now };
    if (new URLSearchParams(location.search).get('cuts') === 'limit') state.cuts = Object.assign({}, state.cuts, { count: 5, points: 5, allowed: 5, open: 1, openList: [{ kind: 'Stop-and-Go', seconds: 10, reason: 'Track Limits', lap: 118 }] });
  }
  let cb = null;
  window.spotter = {
    onState(f) { cb = f; setTimeout(() => f(state), 0); },
    onAction() {},
    async cmd(name, args) {
      console.log('cmd', name, JSON.stringify(args || {}));
      if (name === 'setSetting') { state.settings[args.key] = args.value; cb(state); }
      if (name === 'checks') return ['Pitwall angemeldet', 'Rennen gefunden', 'LMU läuft', 'Plugins an', 'Shared Memory lesbar', 'LMU-Seite :6397 erreichbar', 'Teamauto gefunden', 'Fahrer-App sendet', 'Spotter live', 'Overlay', 'Supabase verbunden'].map((label, i) => ({ label, state: i === 9 ? 'warn' : 'ok', detail: i === 9 ? 'LMU im Vollbild · auf „Randlos“ oder „Fenster“ stellen' : 'ok' }));
      if (name === 'proposal') return { fromIdx: 4, avgLap: 107.9, planned: 106.4, patches: [{ id: 's4', laps: 27, duration_minutes: 48 }, { id: 's7', laps: 22, duration_minutes: 40 }], newStints: [] };
      if (name === 'updateStint') { Object.assign(state.stints.find(s => s.id === args.id), args.patch); cb(state); }
      if (name === 'reorder') return { ok: true, changeId: 'x' };
      if (name === 'deleteStint') { state.stints = state.stints.filter(s => s.id !== args.id); cb(state); return { ok: true, changeId: 'x' }; }
      if (name === 'teamLaps') return { ok: true, laps: [['Ben', 87.102, 'Quali', 12], ['Chris', 87.655, 'Voll', 95], ['Dana', 88.31, 'Voll', 90]].map(([driver_name, lap_time, tank, tank_pct], i) => ({ user_id: 'u' + (i + 2), driver_name, lap_time, tank, tank_pct, vehicle: 'BMW M4 LMGT3', track: 'Watkins Glen', file_path: 'u' + (i + 2) + '/lap' + i + '.json.gz' })) };
      if (name === 'lapData') {
        const k = args.local ? 0 : Number(String(args.path).slice(-9, -8)) + 1, N = 1700, c = { t: [], d: [], x: [], z: [], v: [], g: [], b: [], s: [], n: [] };
        let t = 0, d = 0;
        for (let i = 0; i < N; i++) {
          const a = i / N * Math.PI * 2, r = 400 + 120 * Math.sin(3 * a) + 40 * Math.cos(5 * a), v = 150 + 110 * Math.max(-0.3, Math.cos(3 * a + 0.3 + k * 0.05)) - k * 2;
          c.x.push(Math.cos(a) * r + k * 2); c.z.push(Math.sin(a) * r * 0.7); c.v.push(v); c.g.push(Math.max(0, Math.cos(3 * a + 0.3))); c.b.push(Math.max(0, -Math.cos(3 * a + 0.6)) * 0.9); c.s.push(0); c.n.push(Math.round(2 + v / 60));
          c.d.push(d); c.t.push(t); d += 3.2; t += 3.2 / (v / 3.6);
        }
        return { ok: true, time: t, channels: c };
      }
      return { ok: true };
    },
  };
})();
