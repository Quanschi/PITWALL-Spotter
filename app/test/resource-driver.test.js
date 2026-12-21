// Ende-zu-Ende-Test 21.12.: Beim Stopp mit Fahrerwechsel schreibt der Spotter-PC. Er hat keine eigene VE –
// ohne den Wert vom Fahrer-PC fehlte der gemessene Verbrauch (consumption_per_lap) nach jedem Fahrerwechsel.
const assert = require('assert');
const { Engine } = require('../src/main/engine');

let driverData = { ve: 80 };
const sync = { team: { id: 'T', resource_type: 'VE' }, state: () => ({ driverData }) };
const e = new Engine({ sync, settings: { get: () => 5 } });

assert.strictEqual(e.resource({ ve: null }), 80, 'Spotter nimmt VE vom Fahrer-PC');
assert.strictEqual(e.resource({ ve: 55 }), 55, 'eigene VE geht vor');
e.resStart = 80;
driverData = { ve: 50 };
assert.strictEqual(e.resourceUsed({ ve: null }), 30, 'Verbrauch seit Stintbeginn');
driverData = null;
assert.strictEqual(e.resource({ ve: null }), null, 'ohne Fahrer-PC kein Wert');
console.log('resource-driver ok');
