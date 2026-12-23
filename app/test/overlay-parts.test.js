'use strict';
// Ausblendbare Teile: Liste und Overlay passen zusammen, alte Sammelschalter gelten weiter.
const assert = require('assert'), fs = require('fs'), path = require('path'), vm = require('vm');
const dir = path.join(__dirname, '../src/renderer/'), read = f => fs.readFileSync(dir + f, 'utf8');
const { OV_EL, ovShown } = vm.runInNewContext(read('shared.js') + ';({ OV_EL, ovShown })', { window: {}, document: {} });
const js = read('overlay.js'), used = new Set([...js.matchAll(/data-el="([a-z]+)"/g)].map(m => m[1]));
for (const [, id] of js.matchAll(/\$\{row\('([a-z]+)'/g)) used.add(id);
for (const [, id] of js.matchAll(/\btile\('([a-z]+)', TB_ICON/g)) used.add('tb' + id);
for (const id of ['nextve', 'nextfuel']) if (js.includes(`'${id}'`)) used.add(id);
assert.deepStrictEqual([...used].sort(), Object.keys(OV_EL).sort());
assert.ok(ovShown(undefined, 've') && ovShown({}, 'replan') && ovShown({ laps: true }, 'cuts'));
assert.ok(!ovShown({ tyres: false }, 'tyres') && !ovShown({ laps: false }, 'cuts') && !ovShown({ tank: false }, 'boxin'));
assert.ok(ovShown({ laps: false, cuts: true }, 'cuts'), 'einzeln wieder eingeblendet');
console.log('overlay-parts ok');
