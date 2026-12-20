// PC-Uhr geht falsch (Rennen 20.12.: 4 min vor): Serverzeit aus der Antwort-Kopfzeile, Rennstart bei allen Apps gleich.
const assert = require('assert');
const fs = require('fs');
const { Sync } = require('../src/main/sync');
const { Engine } = require('../src/main/engine');
const storage = { getItem() { return null; }, setItem() {}, removeItem() {} };
const realNow = Date.now;

try {
  // Uhr 4 min vor: Kopfzeile "Date" (auf die Sekunde) -> serverNow stimmt auf ~1 s.
  Date.now = () => realNow() + 240000;
  const fast = new Sync({ storage });
  fast.noteServerTime(new Date(realNow()).toUTCString(), 1000);
  assert.ok(Math.abs(fast.serverNow() - realNow()) < 1500, 'Abweichung aus Kopfzeile gelernt');

  // tick() übergibt dem Rennstart die Serverzeit, nicht die PC-Zeit.
  assert.ok(/this\.checkRaceStart\(data, this\.serverNow\(\)\)/.test(fs.readFileSync(require.resolve('../src/main/engine'), 'utf8')));

  // Zwei Apps, B mit Uhr 4 min vor (Abweichung gelernt): beide melden denselben Start.
  const reported = [];
  const data = { info: { mGamePhase: 5, mCurrentET: 3600, mEndET: 3600 + 300 * 60 } };   // 1 h gefahren
  for (const ahead of [0, 240000]) {
    Date.now = () => realNow() + ahead;
    const sync = { event: { duration_minutes: 360 }, serverNow: () => Date.now() - ahead, reportRaceStart: ms => reported.push(ms) };
    const e = new Engine({ sync, settings: { get: () => 5 } });
    e.checkRaceStart(data, e.serverNow());
  }
  assert.strictEqual(reported.length, 2);
  assert.ok(Math.abs(reported[0] - reported[1]) <= 2000, 'gleicher Start trotz falscher Uhr: ' + (reported[0] - reported[1]));
  console.log('clock-skew ok');
} finally { Date.now = realNow; }
