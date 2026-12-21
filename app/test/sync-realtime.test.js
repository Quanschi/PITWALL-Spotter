// Live-Abgleich App <-> Datenbank: veraltete Antworten, Löschungen, Wiederverbinden.
const assert = require('assert');
const { Sync } = require('../src/main/sync');
const wait = ms => new Promise(r => setTimeout(r, ms));

function fakeDb({ delayFor = () => 0 } = {}) {
  const channels = [];
  const loads = [];
  const query = table => {
    const q = { filters: {} };
    const result = () => {
      if (table === 'team_event_teams') { loads.push(q.filters.id); return { data: { id: q.filters.id, slot_time: '2026-12-20T13:00:00Z', team_events: { duration_minutes: 360 } }, error: null }; }
      if (table === 'team_stints') return { data: [{ id: 'st-' + q.filters.team_id, position: 0 }], error: null };
      if (table === 'team_live') return { data: null, error: null };
      return { data: [], error: null };
    };
    const p = new Proxy(q, { get(t, k) {
      if (k === 'then') return (res, rej) => wait(delayFor(table, q.filters)).then(() => result()).then(res, rej);
      if (k === 'eq') return (col, v) => { q.filters[col] = v; return p; };
      return () => p;
    } });
    return p;
  };
  const db = {
    from: query,
    channel: name => {
      const ch = { name, handlers: [], status: null,
        on(type, filter, fn) { this.handlers.push({ type, filter, fn }); return this; },
        subscribe(fn) { this.status = fn; return this; }, presenceState: () => ({}), track: async () => {}, send() {} };
      channels.push(ch); return ch;
    },
    removeChannel: async () => {},
  };
  return { db, channels, loads };
}

(async () => {
  // 1) Rennwechsel: Antwort für Team A kommt später als die für B -> B bleibt.
  let f = fakeDb({ delayFor: (table, fl) => (fl.id === 'A' || fl.team_id === 'A') ? 200 : 10 });
  let sync = new Sync({ storage: { getItem() { return null; }, setItem() {}, removeItem() {} } });
  sync.db = f.db; sync.user = { id: 'u1' };
  const a = sync.selectRace('A');
  await wait(20);
  await sync.selectRace('B');
  await a;
  await wait(250);
  assert.strictEqual(sync.team.id, 'B', 'späte Antwort vom vorigen Rennen überschreibt nichts');
  assert.strictEqual(sync.stints[0].id, 'st-B');

  // 2) Löschung eines eigenen Stints (ungefiltert, nur ID) -> lokal entfernen, ohne Abfrage; fremde ID -> nichts.
  f = fakeDb(); sync = new Sync({ storage: { getItem() { return null; }, setItem() {}, removeItem() {} } });
  sync.db = f.db; sync.user = { id: 'u1' };
  await sync.selectRace('T');
  const ch = f.channels.find(c => c.name === 'spotter-db-T');
  const del = ch.handlers.find(h => h.filter.table === 'team_stints' && h.filter.event === 'DELETE');
  assert.ok(del && !del.filter.filter, 'Löschungen ungefiltert abonniert');
  let n = f.loads.length;
  del.fn({ old: { id: 'fremd' } }); await wait(350);
  assert.strictEqual(f.loads.length, n, 'fremde Löschung lädt nicht neu');
  assert.strictEqual(sync.stints.length, 1);
  del.fn({ old: { id: 'st-T' } });
  assert.strictEqual(sync.stints.length, 0, 'eigene Löschung sofort übernommen');
  await wait(350);
  assert.strictEqual(f.loads.length, n, 'ohne Neuladen');
  sync.stints = [{ id: 'st-T', position: 0 }];

  // 2b) Laps in Pitwall geändert: Zeilen aus der Meldung sofort übernehmen, ohne Abfrage, Reihenfolge nach Position.
  const upd = ch.handlers.find(h => h.filter.table === 'team_stints' && h.filter.event === '*');
  let emits = 0; sync.onChange = () => emits++;
  const rev = sync.state().planRev;
  upd.fn({ eventType: 'UPDATE', new: { id: 'st-T', team_id: 'T', position: 0, laps: 25 } });
  upd.fn({ eventType: 'INSERT', new: { id: 'st-neu', team_id: 'T', position: 1, laps: 12 } });
  assert.strictEqual(sync.stints[0].laps, 25, 'Änderung sofort da');
  assert.deepStrictEqual(sync.stints.map(s => s.id), ['st-T', 'st-neu']);
  assert.strictEqual(emits, 2, 'Overlay bekommt jede Änderung sofort');
  assert.ok(sync.state().planRev > rev, 'Planstand zählt hoch');
  // Gekürzte Meldung (zu große Zeile) -> wie bisher neu laden.
  upd.fn({ eventType: 'UPDATE', new: { id: 'st-T' }, errors: ['payload too large'] });
  await wait(350);
  assert.strictEqual(f.loads.length, n + 1, 'gekürzte Meldung lädt neu');
  n = f.loads.length;
  // Teamwerte (z. B. Rundenzeit) übernommen, Rennstart bleibt berechnet.
  ch.handlers.find(h => h.filter.table === 'team_event_teams').fn({ eventType: 'UPDATE', new: { id: 'T', slot_time: '2026-12-20T13:00:00Z', est_lap_time_seconds: 101 } });
  assert.strictEqual(sync.team.est_lap_time_seconds, 101);
  assert.ok(Number.isFinite(sync.team.raceStart));
  await wait(350);
  assert.strictEqual(f.loads.length, n, 'ohne Neuladen');
  sync.onChange = () => {};

  // 3) Verbindung weg und wieder da -> einmal neu laden (verpasste Änderungen).
  n = f.loads.length;
  ch.status('SUBSCRIBED'); await wait(350);
  assert.strictEqual(f.loads.length, n, 'erstes Verbinden lädt nicht doppelt');
  ch.status('CHANNEL_ERROR'); ch.status('SUBSCRIBED'); await wait(350);
  assert.strictEqual(f.loads.length, n + 1, 'nach Wiederverbinden neu geladen');

  // 4) Neues Mitglied im Team -> neu laden.
  n = f.loads.length;
  ch.handlers.find(h => h.filter.table === 'team_event_members' && h.filter.event === '*').fn({ new: { team_id: 'T' } }); await wait(350);
  assert.strictEqual(f.loads.length, n + 1, 'Mitgliederänderung kommt an');

  // 5) Rennen verlassen: ein noch geplantes Neuladen läuft nicht mehr.
  n = f.loads.length;
  del.fn({ old: { id: 'st-T' } }); await sync.selectRace(null); await wait(350);
  assert.strictEqual(f.loads.length, n, 'nach Verlassen kein Nachladen');
  assert.strictEqual(sync.team, null);
  console.log('sync-realtime ok');
})().catch(e => { console.error(e); process.exit(1); });

// Anwesenheit: viele Änderungen in kurzer Zeit -> höchstens eine Meldung je 2 s, der letzte Stand kommt an.
(async () => {
  const sync = new Sync({ storage: { getItem() { return null; }, setItem() {}, removeItem() {} } });
  sync.user = { id: 'u1' }; sync.members = [{ user_id: 'u1' }];
  const sent = [];
  sync.liveChannel = { track: async m => { sent.push(m.role); } };
  for (let i = 0; i < 10; i++) await sync.setRole(i % 2 ? 'driver' : 'spotter');
  assert.strictEqual(sent.length, 1, 'nur eine sofort');
  await wait(2100);
  assert.strictEqual(sent.length, 2, 'eine nachgereicht');
  assert.strictEqual(sent[1], sync.role, 'mit dem letzten Stand');
  console.log('presence-throttle ok');
})().catch(e => { console.error(e); process.exit(1); });

// Netz kurz weg beim Neuladen: Stintplan bleibt stehen.
(async () => {
  const f = fakeDb();
  const sync = new Sync({ storage: { getItem() { return null; }, setItem() {}, removeItem() {} } });
  sync.db = f.db; sync.user = { id: 'u1' };
  await sync.selectRace('T');
  assert.strictEqual(sync.stints.length, 1);
  const from = f.db.from;
  f.db.from = t => t === 'team_stints' ? { select: () => ({ eq: () => ({ order: () => Promise.resolve({ data: null, error: { message: 'fetch failed' } }) }) }) } : from(t);
  await sync.loadTeam('T');
  assert.strictEqual(sync.stints.length, 1, 'alter Plan bleibt');
  assert.strictEqual(sync.online, false);
  console.log('load-keeps-plan ok');
})().catch(e => { console.error(e); process.exit(1); });
