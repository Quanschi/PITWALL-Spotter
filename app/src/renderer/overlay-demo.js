// Vorschau in den Einstellungen: das echte Overlay (overlay.js) mit Beispieldaten in einem eigenen Rahmen.
// Klick auf ein Teil meldet den Einstellungen, was ausgeblendet werden soll. Nichts davon geht an die App.
(() => {
  const now = Date.now(), min = 60000;
  const members = [['u1', 'Alex'], ['u2', 'Chris'], ['u3', 'Ben'], ['u4', 'Dana']].map(([user_id, name]) => ({ user_id, name }));
  const stints = [['u2', 'u3', 'Medium', null], ['u3', 'u2', 'Medium', 52], ['u2', 'u1', null, 38.7], ['u1', 'u2', 'Medium', 51.2], ['u3', 'u1', 'Medium', null], ['u2', 'u4', null, null], ['u4', 'u3', 'Hard', null]]
    .map(([d, s, t, pit], i) => ({ id: 's' + i, position: i + 1, user_id: d, spotter_id: s, laps: 28, duration_minutes: 50, tire_fl: t, tire_fr: t, tire_rl: t, tire_rr: t, pit_seconds: pit }));
  const starts = stints.map((_, i) => now - (172 - i * 50) * min);
  const car = (classPos, slot, carNumber, name, gap, stops, us) => ({ slot, carNumber, name, carClass: 'LMGT3', classPos, us: !!us, gap, lapsDiff: 0, inPits: false, energy: { kind: 've', pct: 58, per: 2.8 }, reach: 20, stops, togo: 98 });
  const cars = [car(2, 91, '91', 'Team A', -12.6, 4), car(3, 14, '23', 'Wir', 0, 3, true), car(4, 54, '54', 'Team B', 6.9, 3)];
  const pace = { n: 5, from: 89, to: 93, ourAvg: 107.62, cars: cars.map(c => ({ slot: c.slot, delta: c.us ? null : c.classPos === 2 ? -0.42 : 0.18, eta: null })) };
  const iso = m => new Date(now - m * min).toISOString();
  const state = {
    user: { id: 'u1', name: 'Alex' }, isMember: true, online: true, pending: 0, version: '', races: [], status: 'ok', sessionKind: 'race', previewActive: false, overlayOn: true,
    team: { id: 't1', name: 'Euer Team', car_number: '23', est_lap_time_seconds: 106.4, refuel_reserve_laps: 1, resource_type: 'VE' }, event: { name: '6h Beispielrennen', track: 'Watkins Glen', tyre_sets: 12 },
    stints, members, starts, stintIdx: 3, lapsInStint: 12.4, lastReplan: null,
    consumption: { ve: { avg: 2.84, last: 2.91, n: 5 }, fuel: { avg: 2.31, last: 2.27, n: 5 }, fuelUnit: 'L' },
    weather: { air: 22, track: 31, rain: 0, cloud: 30, wetAvg: 0, wetMax: 0 },
    cuts: { count: 4, complete: true, allowed: 5, points: 2, openList: [], open: 0, byDriver: [], served: [], laps: [] },
    live: { slot: 14, carNumber: '23', driver: 'Alex', carClass: 'LMGT3', driving: false, pitState: 'none', laps: 94, lastLap: 107.381, bestLap: 106.802, avgLap: 107.9, classPosition: 3, startClassPosition: 6, damagePct: 19, fuel: 61, stops: 3, ve: 52, veLapsLeft: 18.3, fuelLapsLeft: 21.7, forcedLeft: 18.3, vePerLap: 2.84, fuelPerLap: 2.31, timeRemaining: 10938 },
    driverData: { at: now, fuel: 61, ve: 52, tyres: [['fl', 78], ['fr', 64], ['rl', 83], ['rr', 81]].map(([pos, wear]) => ({ pos, wear, compound: 'Medium' })) },
    presence: [{ user_id: 'u1', name: 'Alex', role: 'driver', version: '' }, { user_id: 'u2', name: 'Chris', role: 'spotter', version: '' }],
    feed: [{ at: now - 22 * min, type: 'pit_out', text: 'Box raus' }, { at: now - 23 * min, type: 'pit_stop', text: 'Stopp 3 · 51.2 s' }],
    hint: { kind: 'pace', avgLap: 107.9, planned: 106.4, delta: 1.5 },
    incidentLoss: { i1: { lost: 9.8, after: 0.2 } },
    incidents: [{ id: 'i0', stint_id: 's1', occurred_at: iso(95), lap: 41, driver_name: 'Ben', kind: 'Dreher', body: 'Dreher in Kurve 5', source: 'manual', damage: null }, { id: 'i1', stint_id: 's3', occurred_at: iso(14), lap: 88, driver_name: 'Alex', kind: 'Kontakt', body: 'Kontakt in Kurve 1', source: 'app', damage: { front: 'leicht' } }],
    comments: [{ id: 'c1', stint_id: 's3', user_id: 'u2', body: 'Gelb in Sektor 2.', created_at: iso(8) }, { id: 'c2', stint_id: 's3', user_id: 'u2', incident_id: 'i1', body: 'Wurde abgedrängt.', created_at: iso(13) }],
    canReserve: true,
    pit: { window: { earliest: 101, latest: 112, left: 18.3 }, loss: { lane: 32, work: 51, repair: 14, total: 97 }, rejoin: { from: 3, to: 5, lap: 107.6, ahead: { carNumber: '54', name: 'Team B', gap: -4.2, reach: 11, stops: 3 }, behind: { carNumber: '77', name: 'Team C', gap: 8.1, reach: 6, stops: 4 } } },
    toolbox: { carClass: 'LMGT3', timeLeft: 10938, fcy: false, cars, pace: { 3: pace, 5: pace, 10: pace, stint: pace } },
    settings: null,
  };
  const tell = m => parent.postMessage({ ovdemo: 1, ...m }, '*');
  let draw = null;
  // overlay.js meldet seine Höhe über overlaySize, sonst braucht es hier keine Befehle.
  window.spotter = { onState(f) { draw = f; }, onAction() {}, async cmd(name, args) { if (name === 'overlaySize') tell({ height: args.height }); return { ok: true }; } };
  window.addEventListener('message', e => {
    if (e.source !== parent || !e.data?.settings || !draw) return;
    state.settings = { ...e.data.settings, scale: 100, clickThrough: false }; draw(state);
  });
  const root = document.getElementById('root'), tip = document.getElementById('eltip');
  const hideTip = () => { tip.hidden = true; root.querySelectorAll('.elhot').forEach(x => x.classList.remove('elhot')); };
  // Nur die Reiter arbeiten wie im echten Overlay, jeder andere Klick blendet das Teil unter der Maus aus.
  window.addEventListener('click', e => {
    if (e.target.closest('[data-tab]')) return;
    e.preventDefault(); e.stopImmediatePropagation();
    const el = e.target.closest('[data-el]');
    if (el) { hideTip(); tell({ hide: el.dataset.el }); }
  }, true);
  for (const t of ['dragstart', 'keydown']) window.addEventListener(t, e => {
    if (t === 'keydown' && (!['Enter', ' '].includes(e.key) || e.target.closest?.('[data-tab]'))) return;
    e.preventDefault(); e.stopImmediatePropagation();
    if (t === 'keydown' && e.target.dataset?.el) tell({ hide: e.target.dataset.el });
  }, true);
  document.addEventListener('mousemove', e => {
    const el = e.target.closest?.('[data-el]');
    if (!el) return hideTip();
    if (!el.classList.contains('elhot')) { hideTip(); el.classList.add('elhot'); }
    tip.textContent = OV_EL[el.dataset.el][0] + ' ausblenden'; tip.hidden = false;
    tip.style.left = Math.max(4, Math.min(innerWidth - tip.offsetWidth - 4, e.clientX + 12)) + 'px';
    tip.style.top = (e.clientY > innerHeight - 50 ? e.clientY - 34 : e.clientY + 18) + 'px';
  });
  document.addEventListener('mouseleave', hideTip);
  new MutationObserver(() => root.querySelectorAll('[data-el]').forEach(x => { x.tabIndex = 0; x.setAttribute('aria-label', OV_EL[x.dataset.el][0] + ' ausblenden'); if (x.tagName !== 'BUTTON') x.setAttribute('role', 'button'); })).observe(root, { childList: true });
  window.addEventListener('load', () => tell({ ready: true }));
})();
