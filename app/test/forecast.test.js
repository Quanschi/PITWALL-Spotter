// Wettervorhersage: LMU-Antwort (Aufbau wie live im Training 20.12.) → 5 Abschnitte, laufender Abschnitt und Uhrzeit.
const assert = require('assert');
const path = require('path');
const sample = require(path.join(__dirname, 'forecast.sample.json'));
const rest = require('../src/main/lmu/rest');
const { Engine } = require('../src/main/engine');

(async () => {
  const realFetch = global.fetch;
  global.fetch = async url => ({ ok: true, status: 200, json: async () => (String(url).endsWith('/rest/sessions/weather') ? sample : null) });
  const fc = await rest.forecast();
  global.fetch = realFetch;
  assert.deepStrictEqual(Object.keys(fc), ['PRACTICE', 'QUALIFY', 'RACE']);
  assert.strictEqual(fc.RACE.length, 5);
  assert.deepStrictEqual(fc.RACE.map(n => n.at), [0, 0.25, 0.5, 0.75, 1]);
  const s = fc.RACE[0];
  assert.strictEqual(s.sky, 'Light Clouds'); assert.strictEqual(s.temp, 20); assert.strictEqual(s.rain, 0);
  assert.strictEqual(s.windKph, 7.2); assert.strictEqual(s.windDir, 6);
  assert.strictEqual(fc.RACE[2].windKph, 18);

  // Rennen (Sitzung 10), 6 h, nach 2 h: Abschnitt 25 % läuft, Start ist vorbei, 50 % kommt in 1 h.
  const now = 1_000_000_000_000;
  const view = Engine.prototype.forecastView.call({ fc, sessTime: { session: 10, et: 7200, end: 21600 } }, now);
  assert.deepStrictEqual(view.map(n => [n.past, n.now]), [[true, false], [false, true], [false, false], [false, false], [false, false]]);
  assert.strictEqual(view[2].clock, now + 3600e3);
  // Training (Sitzung 1) nimmt PRACTICE; Rennen ohne Zeitlimit: keine Uhrzeit, kein laufender Abschnitt.
  assert.strictEqual(Engine.prototype.forecastView.call({ fc, sessTime: { session: 1, et: 10, end: 3600 } }, now)[0].sky, fc.PRACTICE[0].sky);
  const noTime = Engine.prototype.forecastView.call({ fc, sessTime: { session: 10, et: 100, end: 0 } }, now);
  assert.ok(noTime.every(n => n.clock == null && !n.now && !n.past));
  // Kaputte Antwort: keine Vorhersage.
  global.fetch = async () => ({ ok: true, status: 200, json: async () => ({ RACE: { START: {} } }) });
  assert.strictEqual(await rest.forecast(), null);
  global.fetch = realFetch;
  console.log('forecast ok');
})().catch(e => { console.error('forecast FEHLER', e); process.exitCode = 1; });
