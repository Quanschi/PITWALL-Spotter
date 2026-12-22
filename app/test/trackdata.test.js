'use strict';
const assert = require('assert'), fs = require('fs'), os = require('os'), path = require('path');
const trackdata = require('../src/main/trackdata');

(async () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'td-')), 'turns.json');
  let db = [{ track: 'A', length_m: 4000, turns: [['1', 100]], updated_at: 'u1' }, { track: 'B', length_m: 5000, turns: [['1', 200]], updated_at: 'u1' }];
  let online = true, t = 1e7; const asked = [];
  const sync = {
    trackTurnStamps: async () => online ? db.map(({ turns, ...s }) => s) : null,
    trackTurns: async tracks => { asked.push(tracks.join()); return db.filter(r => tracks.includes(r.track)); },
  };
  const get = trackdata.create(file, sync, () => t);
  assert.strictEqual((await get()).length, 2, 'erstes Mal alles');
  assert.deepStrictEqual(asked, ['A,B']);
  await get(); t += 3600e3; await get();
  assert.deepStrictEqual(asked, ['A,B'], 'ohne Änderung nichts nachladen');
  db = [{ ...db[0], turns: [['1', 150]], updated_at: 'u2' }]; t += 3600e3;
  const rows = await get();
  assert.deepStrictEqual(asked, ['A,B', 'A'], 'nur Geändertes');
  assert.deepStrictEqual([rows.length, rows[0].turns[0][1]], [1, 150], 'Änderung übernommen, Gelöschtes weg');
  online = false;
  assert.strictEqual((await trackdata.create(file, sync, () => t)()).length, 1, 'offline aus der lokalen Datei');
  // Streckenform: gemeinsames Modell nur bei mehr Laps laden, lokal merken, sonst eigene Vermessung
  {
    const f2 = path.join(path.dirname(file), 'strecken.json'), own = () => [{ d: 0, x: 9, z: 9, l: null, r: null }], calls = [];
    let row = { laps: 3, bins: { 5: [1, 2, 6, null, 3, 3, 0], 0: [0, 0, 6, 6, 3, 3, 3], 10: ['böse', 0, 1, 1, 1, 1, 1] } };
    const s2 = { trackBins: async (n, have) => { calls.push(have); return row && row.laps > have ? row : null; } };
    const o = trackdata.createOutline(f2, s2, own, () => t);
    assert.deepStrictEqual(await o('A'), [{ d: 0, x: 0, z: 0, l: 6, r: 6 }, { d: 5, x: 1, z: 2, l: 6, r: null }], 'sortiert, Unsinn fällt weg');
    await o('A'); assert.deepStrictEqual(calls, [0]);
    t += 3600e3; await o('A'); assert.deepStrictEqual(calls, [0, 3], 'fragt nur nach Neuerem');
    row = null;
    const again = trackdata.createOutline(f2, s2, own, () => t);
    assert.strictEqual((await again('A')).length, 2, 'aus der lokalen Datei');
    assert.strictEqual((await again('B'))[0].x, 9, 'ohne gemeinsames Modell die eigene Vermessung');
  }
  console.log('trackdata ok');
})().catch(e => { console.error(e); process.exit(1); });
