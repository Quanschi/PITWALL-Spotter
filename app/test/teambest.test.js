// Neue Bestzeit teilen und Hinweis bei neuer Team-Bestzeit (teambest.js)
const assert = require('assert'), fs = require('fs'), os = require('os'), path = require('path');
const { TeamBest, POLL_MS } = require('../src/main/teambest');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tb-'));
function make(set = {}, laps = []) {
  const cfg = { shareBest: 'ask', shareBestSetup: false, teamHint: 'game', ...set }, calls = [], db = [];
  let online = true, n = 0;
  const training = { laps };
  const sync = {
    user: { id: 'me' },
    sharedLaps: async (t, c, own) => { calls.push('shared'); return online ? db.filter(r => r.track === t && r.vehicle === c && (!own || r.user_id === 'me')).sort((a, b) => a.lap_time - b.lap_time) : null; },
    lastShared: async () => { calls.push('last'); return online ? db.at(-1)?.created_at || '' : null; },
    teamLapsSince: async at => { calls.push('since'); return online ? db.filter(r => r.user_id !== 'me' && r.created_at > at) : null; },
  };
  const share = async (id, setup) => {
    if (!online) return { ok: false, error: 'offline' };
    const l = laps.find(x => x.id === id), replaced = laps.filter(x => x.shared && x.track === l.track && x.time > l.time).map(x => x.id);
    calls.push(['share', id, setup]); l.shared = true; l.sharedSetup = setup;
    for (const r of replaced) laps.find(x => x.id === r).shared = false;
    return { ok: true, replaced };
  };
  const unshare = async id => { calls.push(['unshare', id]); laps.find(x => x.id === id).shared = false; return { ok: true }; };
  const tb = new TeamBest({ training, sync, settings: { get: k => cfg[k] }, file: path.join(dir, 't' + Math.random() + '.json'), share, unshare });
  return { tb, cfg, calls, db, laps, net: v => { online = v; },
    drive: l => { const m = { id: 'l' + n++, track: 'T', model: 'BMW', vehicle: 'Lack', valid: true, wetness: 0, hasSetup: true, ...l }; laps.push(m); tb.onLap(m); return m; },
    team: r => db.push({ id: 'du/' + db.length, file_path: 'du/' + db.length, user_id: 'du', driver_name: 'Jo', track: 'T', vehicle: 'BMW', wetness: null, created_at: '2026-01-01T00:00:0' + db.length, driven_at: '2026-01-01', ...r }) };
}
const box = { status: 'pause', kind: 'training' }, shares = c => c.filter(x => x[0] === 'share');

(async () => {
  // Nachfragen: erst wenn man nicht fährt, nur die beste Runde, nichts wird von selbst geteilt
  let m = make();
  m.drive({ time: 110 }); const b = m.drive({ time: 108 }); m.drive({ time: 109 }); m.drive({ time: 100, valid: false });
  await m.tb.tick({ status: 'rec', kind: 'training' }, 1); assert.strictEqual(m.tb.state().asks.length, 0, 'nicht beim Fahren');
  await m.tb.tick({ status: null, kind: 'race' }, 1); assert.strictEqual(m.tb.state().asks.length, 0, 'nicht im Rennen');
  await m.tb.tick(box, 2);
  assert.deepStrictEqual(m.tb.state().asks.map(a => a.id), [b.id]); assert.strictEqual(shares(m.calls).length, 0);
  await m.tb.shareNow(b.id, true);
  assert.deepStrictEqual(shares(m.calls), [['share', b.id, true]]); assert.strictEqual(m.tb.state().asks.length, 0); assert.strictEqual(m.tb.state().done.setup, true);
  // Schneller: ersetzt die alte; Rückgängig stellt die alte samt Setup wieder her
  const c = m.drive({ time: 107 }); await m.tb.tick(box, 3); await m.tb.shareNow(c.id, false); await m.tb.undo();
  assert.ok(!c.shared && b.shared && b.sharedSetup); assert.strictEqual(m.tb.state().done, null);
  // Ablehnen
  const e = m.drive({ time: 106 }); await m.tb.tick(box, 4); m.tb.decline(e.id); await m.tb.tick(box, 5); assert.strictEqual(m.tb.state().asks.length, 0);

  // Aus: nichts. Immer: Setup nur mit Schalter. Offline: später noch einmal.
  m = make({ shareBest: 'off' }); m.drive({ time: 100 }); await m.tb.tick(box, 1); assert.strictEqual(shares(m.calls).length, 0);
  m = make({ shareBest: 'always' }); const o = m.drive({ time: 100 }); m.net(false); await m.tb.tick(box, 1); assert.strictEqual(shares(m.calls).length, 0);
  m.net(true); await m.tb.tick(box, 100); assert.strictEqual(shares(m.calls).length, 0, 'wartet');
  await m.tb.tick(box, 70000); assert.deepStrictEqual(shares(m.calls), [['share', o.id, false]]);
  m.cfg.shareBestSetup = true; const p = m.drive({ time: 99 }); await m.tb.tick(box, 80000); assert.deepStrictEqual(shares(m.calls)[1], ['share', p.id, true]);
  // Eine kaputte Runde hält die nächste nicht auf und wird nicht ewig versucht; ein Neustart vergisst nichts
  m = make({ shareBest: 'always' }); const bad = m.drive({ time: 100, track: 'X' }), good = m.drive({ time: 100 }), real = m.tb.share;
  let failed = 0; m.tb.share = async (id, s) => { if (id === bad.id) { failed++; throw new Error('Datei fehlt'); } return real(id, s); };
  const fresh = new TeamBest({ training: { laps: m.laps }, sync: m.tb.sync, settings: m.tb.settings, file: m.tb.file });
  assert.strictEqual(fresh.pending.size, 2);
  await m.tb.tick(box, 1); assert.deepStrictEqual(shares(m.calls), [['share', good.id, false]]);
  for (let i = 1; i < 10; i++) await m.tb.tick(box, i * 61000);
  assert.strictEqual(failed, 5); assert.strictEqual(m.tb.pending.size, 0);
  // Von einem anderen PC schon schneller geteilt
  m = make({ shareBest: 'always' }); m.team({ user_id: 'me', lap_time: 90 }); m.drive({ time: 100 }); await m.tb.tick(box, 1); assert.strictEqual(shares(m.calls).length, 0);
  // Nasse Bestzeit zählt getrennt
  m.drive({ time: 120, wetness: 0.5 }); await m.tb.tick(box, 2); assert.strictEqual(shares(m.calls).length, 1);

  // Hinweis: nichts Altes beim ersten Start, dann nur echte Team-Bestzeiten für gefahrene Strecken und Autos
  m = make({ shareBest: 'off' }); m.drive({ time: 100 }); m.team({ lap_time: 95 });
  let t = POLL_MS; const poll = () => m.tb.tick(box, t += POLL_MS);
  await poll(); assert.strictEqual(m.tb.state().hints.length, 0);
  m.team({ lap_time: 96 }); m.team({ lap_time: 80, vehicle: 'Porsche' }); m.team({ lap_time: 80, track: 'U' }); m.team({ lap_time: 80, wetness: 0.6 });
  await poll(); assert.strictEqual(m.tb.state().hints.length, 0, 'langsamer als das Team, anderes Auto, andere Strecke, nass');
  m.team({ lap_time: 94, driver_name: 'Kim' }); await poll();
  let h = m.tb.state().hints; assert.strictEqual(h.length, 1); assert.strictEqual(h[0].name, 'Kim'); assert.strictEqual(h[0].mine, 100);
  m.calls.length = 0; await poll(); assert.deepStrictEqual(m.calls, ['since'], 'ohne Neues nur eine Abfrage');
  await m.tb.tick(box, t + 1000); assert.strictEqual(m.calls.length, 1, 'höchstens alle 5 Minuten');
  // Im Spiel genau einmal, nur zu Strecke und Auto
  assert.strictEqual(m.tb.takeGame('U', 'BMW'), null); assert.strictEqual(m.tb.takeGame('T', 'BMW').gap, 6); assert.strictEqual(m.tb.takeGame('T', 'BMW'), null);
  // Neustart: Hinweis bleibt, kommt im Spiel aber nicht noch einmal
  const again = new TeamBest({ training: { laps: m.laps }, sync: m.tb.sync, settings: m.tb.settings, file: m.tb.file });
  assert.strictEqual(again.state().hints.length, 1); assert.strictEqual(again.takeGame('T', 'BMW'), null);
  // Selbst schneller: Hinweis weg
  m.drive({ time: 93 }); assert.strictEqual(m.tb.state().hints.length, 0);
  // Offline geht nichts verloren
  m.net(false); m.team({ lap_time: 92 }); await poll(); m.net(true); await m.tb.tick(box, t + 61000); assert.strictEqual(m.tb.state().hints.length, 1);
  m.tb.keepHints(new Set(m.db.map(r => r.file_path))); assert.strictEqual(m.tb.state().hints.length, 1);
  m.tb.closeHint(m.tb.state().hints[0].path); assert.strictEqual(m.tb.state().hints.length, 0);
  fs.rmSync(dir, { recursive: true });
  console.log('teambest ok');
})().catch(e => { console.error(e); process.exit(1); });
