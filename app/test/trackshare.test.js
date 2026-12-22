'use strict';
// Jede Lap zählt lokal, die Datenbank wird nur bei echtem Mehrwert gefragt.
const assert = require('assert'), fs = require('fs'), os = require('os'), path = require('path');
const { create } = require('../src/main/trackshare');
const { Training } = require('../src/main/training');

const lap = (te = 6, pit = false) => { const s = { t: [], d: [], x: [], z: [], pl: [], te: [], pit: [] }; for (let d = 0; d < 1000; d += 5) { s.d.push(d); s.x.push(d); s.z.push(0); s.pl.push(0); s.te.push(d % 10 ? te : -te); s.pit.push(+pit); } return s; };

(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pw-share-')), local = {};
  let row = null, reads = 0, writes = 0, online = true, during = null;
  const sync = { improveTrack: async (t, change, laps) => {
    if (!online) throw new Error('offline');
    reads++;
    during?.(); during = null;
    const bins = change(row && row.bins);
    if (!bins) return row.bins;
    writes++; row = JSON.parse(JSON.stringify({ bins, laps: (row?.laps || 0) + laps })); return row.bins;
  } };
  const share = create({ dir, sync, model: t => local[t] || {}, tracks: () => Object.keys(local) });
  const { addLap } = require('../src/main/trackmap');
  const drive = () => { local.T = addLap(local.T, lap()); share.add('T', lap(), null); };

  drive(); await share.flush();
  assert.deepStrictEqual([reads, writes, row.laps], [1, 1, 1], 'neue Strecke geht hoch');
  await share.flush(); assert.strictEqual(reads, 1, 'nichts gefahren: keine Anfrage');
  share.add('T', lap(6, true), null); await share.flush(); assert.strictEqual(reads, 1, 'Boxenrunde zählt nicht');
  online = false; for (let i = 0; i < 5; i++) drive(); await share.flush();
  online = true; await share.flush();
  assert.deepStrictEqual([reads, writes, row.laps], [2, 2, 6], 'offline gesammelt, zusammen gespeichert');
  during = drive; drive(); await share.flush(); await share.flush();
  assert.strictEqual(row.laps, 8, 'Lap während des Hochladens geht nicht verloren');
  for (let i = 0; i < 30; i++) drive(); await share.flush();
  const r = reads; for (let i = 0; i < 50; i++) { drive(); await share.flush(); }
  assert.strictEqual(reads, r, 'Strecke fertig vermessen: 50 Laps ohne Anfrage');
  // Andere waren schon fertig: einmal lesen, nicht schreiben, danach Ruhe
  local.U = addLap({}, lap()); row = { laps: 90, bins: Object.fromEntries(Object.entries(row.bins).map(([k, b]) => [k, [b[0], b[1], 6, 6, 90, 90, 90]])) };
  const w = writes; await share.flush(); await share.flush();
  assert.deepStrictEqual([reads, writes], [r + 1, w], 'schon Vermessenes wird nicht noch einmal gespeichert');

  // Quali und Rennen: Strecke vermessen, aber keine Laps speichern; Training rührt diese Instanz nicht an
  const d2 = path.join(dir, 'survey'), sv = new Training({ dir: d2, survey: true }), seen = [];
  sv.onMeasure = (t, s) => seen.push([t, s.d.length > 100]);
  let now = 0;
  const go = (session, n) => { for (let x = 0.04; x < 60; x += 0.04) sv.update({ info: { mSession: session, mInRealtime: true, mTrackName: 'T', mCurrentET: n * 60 + x }, player: { mElapsedTime: n * 60 + x, mLapStartET: n * 60, mLapNumber: n, mLocalVel: { x: 50, y: 0, z: 0 }, mPos: { x: x * 50, z: 0 }, wheels: [] }, car: { mIsPlayer: true, mControl: 0, mLapDist: x * 50, mPos: { x: x * 50, z: 0 }, mPathLateral: 0, mTrackEdge: 6, mLastLapTime: 60 + n / 100 } }, (now += 40)); };
  go(10, 1); go(10, 2); go(10, 3);
  assert.deepStrictEqual(seen, [['T', true], ['T', true]], 'Rennrunden vermessen');
  assert.ok(Object.keys(sv.trackModel('T')).length > 100);
  assert.ok(!fs.existsSync(path.join(d2, 'index.json')) && !fs.readdirSync(d2).some(f => f.endsWith('.gz')), 'keine Laps gespeichert');
  fs.rmSync(dir, { recursive: true });
  console.log('trackshare ok');
})().catch(e => { console.error(e); process.exit(1); });
