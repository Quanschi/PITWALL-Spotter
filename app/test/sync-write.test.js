// Offline-Warteschlange: Aufträge behalten ihr Team, Datenbank-Ablehnungen werden nicht endlos wiederholt.
const assert = require('assert');
const { Sync, isNetworkError } = require('../src/main/sync');

(async () => {
  assert.strictEqual(isNetworkError({ message: 'TypeError: fetch failed', code: '' }), true);
  assert.strictEqual(isNetworkError(new Error('fetch failed')), true);
  assert.strictEqual(isNetworkError({ message: 'new row violates row-level security policy', code: '42501' }), false);
  assert.strictEqual(isNetworkError({ message: 'connection failure', code: '08006' }), true);

  const sync = new Sync({ storage: { getItem() { return null; }, setItem() {}, removeItem() {} } });
  sync.user = { id: 'u1' }; sync.members = [{ user_id: 'u1' }];
  const sent = [];
  let mode = 'offline';
  sync.db = { from: table => ({ upsert: row => {
    if (mode === 'offline') return Promise.resolve({ error: { message: 'TypeError: fetch failed', code: '' } });
    if (mode === 'denied') return Promise.resolve({ error: { message: 'rls', code: '42501' } });
    sent.push({ table, row }); return Promise.resolve({ error: null });
  } }) };

  // Offline: Lap von Team A kommt in die Warteschlange, dann Rennwechsel zu Team B, dann wieder online.
  sync.team = { id: 'A' };
  await sync.addLap({ lap: 7, lap_time: 100 });
  assert.strictEqual(sync.pending.length, 1, 'Netzfehler -> Warteschlange');
  sync.team = { id: 'B' };
  mode = 'online';
  await sync.flush();
  assert.strictEqual(sent[0].row.team_id, 'A', 'Lap bleibt bei Team A');
  assert.strictEqual(sync.pending.length, 0);
  assert.strictEqual(sync.flushTimer, null, 'Wiederholen endet, wenn alles gesendet ist');

  // Abgelehnt: nicht in die Warteschlange, nicht „offline“.
  mode = 'denied'; sync.online = true;
  await sync.upsertLive({ laps: 3 });
  assert.strictEqual(sync.pending.length, 0, 'Ablehnung wird nicht wiederholt');
  assert.strictEqual(sync.online, true);
  console.log('sync-write ok');
})().catch(e => { console.error(e); process.exit(1); });
