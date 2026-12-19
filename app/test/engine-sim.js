// Lässt den Datenkern gegen den Python-Simulator laufen (ohne Pitwall-Anmeldung).
// Start: python ../machbarkeitstest/simulator.py 45  und dann  node test/engine-sim.js
const { Engine } = require('../src/main/engine');

const writes = [];
const sync = {
  team: { id: 't1', name: 'Team 1', car_number: '', est_lap_time_seconds: 102.0, raceStart: Date.now() - 3600e3 },
  stints: [
    { id: 's1', position: 1, driver_name: 'Alex', laps: 28, duration_minutes: 48 },
    { id: 's2', position: 2, driver_name: 'Ben', laps: 28, duration_minutes: 48 },
  ],
  members: [{ user_id: 'u1', name: 'Alex' }, { user_id: 'u2', name: 'Ben' }],
  incidents: [], presence: {}, user: { id: 'u1' }, laps: [],
  addLap(row) { if (this.laps.some(l => l.lap === row.lap)) return; this.laps.push(row); writes.push(['lap', row.lap, row.lap_time, row.stint_position, row.ve, row.pit]); },
  state() { return { user: this.user, team: this.team, stints: this.stints, members: this.members, presence: [], driverData: null, online: true, pending: 0, incidents: [] }; },
  isWriter: () => true,
  setRole: async () => {},
  updateStint: async (id, patch, why) => { writes.push(['stint', id, patch, why]); },
  addIncident(row) { const r = { id: 'i' + this.incidents.length, ...row }; this.incidents.push(r); writes.push(['incident', row.kind, row.lap, row.body]); return r; },
  updateIncident(id, patch) { Object.assign(this.incidents.find(i => i.id === id) || {}, patch); writes.push(['incident-update', id, patch.body]); },
  findAppIncident(lap) { return this.incidents.find(i => i.source === 'app' && Math.abs(i.lap - lap) <= 1) || null; },
  event: { duration_minutes: 360 },
  upsertLive: async row => { writes.push(['live', row.laps, row.pit_state, row.driver_name]); },
  reportRaceStart: ms => { if (!global.raceStart) { global.raceStart = ms; console.log('RACESTART vor', Math.round((Date.now() - ms) / 1000), 's'); } },
  sendDriver: () => {},
};
const settings = { get: k => ({ replanCleanLaps: 5, useRest: false, replanThreshold: 1, replanAgain: 1 })[k] };
let last = null;
const eng = new Engine({ sync, settings, memName: 'LMU_Data_Pitwall_Test', onState: s => { last = s; }, log: (...a) => console.log('log', ...a) });
eng.start();
const seen = new Set();
const iv = setInterval(() => {
  if (!last) return;
  const L = last.live || {};
  const line = `${last.status} driver=${L.driver} laps=${L.laps} pit=${L.pitState} stops=${L.stops} stint=${last.stintIdx} inStint=${last.lapsInStint}`;
  if (!seen.has(line)) { seen.add(line); console.log(line); }
}, 500);
setTimeout(() => {
  clearInterval(iv); eng.stop();
  console.log('FEED', JSON.stringify(eng.feed.map(f => f.text)));
  console.log('WRITES', JSON.stringify(writes));
  process.exit(0);
}, Number(process.argv[2] || 32) * 1000);
