// Strafen und Cut-Punkte aus dem LMU-Textstrom: nur das eigene Auto, keine Doppelungen, abgesessen erkannt.
const assert = require('assert');
const { PenaltyLog, kindOf } = require('../src/main/penalties');

assert.strictEqual(kindOf('Stop/Go'), 'Stop-and-Go');
assert.strictEqual(kindOf('Drive Thru'), 'Durchfahrt');
assert.strictEqual(kindOf('Time'), 'Zeitstrafe');
assert.strictEqual(kindOf('Disqualify'), 'Disqualifikation');

const car = { id: 7, driver: 'Arved Grün' };
const log = new PenaltyLog();
let stream = [
  '<Score et="100.0">Lap 3 ...</Score>',
  '<Penalty Driver="Max Fremd" ID="12" Penalty="Drive Thru" Time="0" Laps="3" Reason="Speeding" et="120.0"/>',
  '<Penalty Driver="Arved Grün" ID="7" Penalty="Stop/Go" Time="10" Laps="3" Reason="Speeding In Pitlane" et="130.0"/>',
  '<TrackLimits Driver="Arved Grün" ID="7" Lap="4" WarningPoints="2.75" CurrentPoints="1.5" Resolution="1" et="140.0"/>',
  '<TrackLimits Driver="Arved Grün" ID="7" Lap="4" WarningPoints="2.75" CurrentPoints="1.5" Resolution="1" et="140.0"/>',
  '<TrackLimits Driver="Max Fremd" ID="12" Lap="4" WarningPoints="2.75" CurrentPoints="3" Resolution="1" et="141.0"/>',
].join('\n');
log.feed(stream, car, 4);
log.feed(stream, car, 4); // gleiches Fenster noch einmal: nichts doppelt
let v = log.view(1);
assert.strictEqual(v.open.length, 1, 'eine offene Strafe');
assert.deepStrictEqual([v.open[0].kind, v.open[0].seconds, v.open[0].reason], ['Stop-and-Go', 10, 'Speeding In Pitlane']);
assert.strictEqual(v.points, null, 'Punkte aus dem ersten Fenster sind alt (Spotter-Neustart 20.12.: 2 statt 0,75)');
log.feed('<TrackLimits Driver="Max Fremd" ID="12" Lap="5" CurrentPoints="3" et="150.0"/>\n<TrackLimits Driver="Arved Grün" ID="7" Lap="5" CurrentPoints="1.5" et="151.0"/>', car, 5);
v = log.view(1);
assert.strictEqual(v.points, 1.5, 'neue Zeile, nur vom eigenen Auto');
assert.strictEqual(log.list.length, 1, 'fremde Strafe nicht gemerkt');

// Fenster rutscht weiter, Strafe wird abgesessen.
stream = '<Penalty et="200.0">Arved Grün served 1st Stop/Go penalty, result: penalties=0</Penalty>';
log.feed(stream, car, 6);
v = log.view(0);
assert.strictEqual(v.open.length, 0);
assert.strictEqual(v.served.length, 1);
assert.strictEqual(v.served[0].servedLap, 6);

// Fahrerwechsel: Zuordnung über die Slot-ID.
log.feed('<Penalty Driver="Tobias" ID="7" Penalty="Drive Thru" Time="0" Laps="3" Reason="Track Limits" et="300.0"/>', { id: 7, driver: 'Tobias' }, 9);
assert.strictEqual(log.view(1).open[0].kind, 'Durchfahrt');

// Neue Sitzung (Zeit läuft zurück): alles neu.
log.feed('<Penalty Driver="Arved Grün" ID="7" Penalty="Time" Time="5" Laps="0" Reason="x" et="10.0"/>', car, 1);
assert.strictEqual(log.list.length, 1);
assert.strictEqual(log.view(1).open[0].kind, 'Zeitstrafe');

// LMU zählt weniger offene Strafen als der Strom: LMU gilt.
assert.strictEqual(log.view(0).open.length, 0);
// Leerer oder kaputter Strom: kein Fehler.
log.feed('', car, 1); log.feed('<Penalty', car, 1); log.feed(null, car, 1);
console.log('penalties ok');
