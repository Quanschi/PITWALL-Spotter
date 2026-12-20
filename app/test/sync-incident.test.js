// Vorfall-Abgleich in Datenbank-Zeit: eine falsch gehende PC-Uhr erzeugt keine Doppelten,
// zwei echte Treffer in derselben Lap bleiben getrennt.
const assert = require('assert');
const { Sync } = require('../src/main/sync');
const t0 = Date.parse('2026-12-20T16:12:00Z');
const realNow = Date.now;
try {
  // Thorstens PC: Uhr 4 min vor. Eine Lap von Tobias kommt an (recorded_at = Datenbank-Zeit), 0,3 s Übertragung.
  const s = Object.create(Sync.prototype);
  s.user = { id: 'thorsten' }; s.clockSkew = 0;
  Date.now = () => t0 + 240000 + 300; s.noteServerTime(new Date(t0).toISOString());
  Date.now = () => t0 + 240000 + 1200; s.noteServerTime(new Date(t0 + 1000).toISOString());
  assert.ok(Math.abs(s.clockSkew - 240000) <= 300, 'Abweichung gemessen: ' + s.clockSkew);
  // Tobias' Kontakt in Lap 90 (Datenbank created_at 16:12:01).
  s.incidents = [{ source: 'app', lap: 90, created_by: 'tobias', body: 'Schaden 13 % → 19 %', created_at: new Date(t0 + 1000).toISOString(), occurred_at: new Date(t0 + 1000).toISOString() }];
  Date.now = () => t0 + 240000 + 4000;
  assert.ok(s.findAppIncident(90), 'derselbe Treffer trotz falscher Uhr');
  // 8 s später sieht Thorsten denselben Schadenssprung (heute): über die Zeit erkannt.
  Date.now = () => t0 + 240000 + 9000;
  assert.ok(s.findAppIncident(90), 'Fall von heute (8 s) über die Zeit');
  // Noch später: über den Schaden erkannt.
  Date.now = () => t0 + 240000 + 20000;
  assert.strictEqual(s.findAppIncident(90), null, 'nach 10 s nicht mehr über die Zeit');
  assert.ok(s.findDamageIncident(90, 19), 'derselbe Schadenssprung = derselbe Treffer');
  assert.strictEqual(s.findDamageIncident(90, 25), null, 'neuer Schaden = neuer Treffer');
  // Ein zweiter echter Treffer 15 s später in derselben Lap ist ein neuer Vorfall; die langsame Lap am Lap-Ende gehört zum Kontakt.
  Date.now = () => t0 + 240000 + 16000;
  assert.ok(s.findAppIncident(90, undefined, 120000), 'langsame Lap hängt sich an den Kontakt');
  assert.strictEqual(s.findAppIncident(90), null, 'zweiter Treffer in derselben Lap = neuer Vorfall');
  assert.strictEqual(s.findAppIncident(93, t0 + 1000), null, 'andere Lap = neuer Vorfall');
  // Ohne Messung: wie bisher eigene Uhr.
  const f = Object.create(Sync.prototype); f.incidents = s.incidents;
  Date.now = () => t0 + 3000; assert.ok(f.findAppIncident(90), 'ohne Messung, richtige Uhr');
} finally { Date.now = realNow; }
console.log('sync-incident ok');
