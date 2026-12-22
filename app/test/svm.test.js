// Setup-Datei: gefahrene Werte eintragen, Rest unverändert, fremde Dateien prüfen.
const assert = require('assert');
const zlib = require('zlib');
const S = require('../src/main/svm');
const { view } = require('../src/main/lapview');
const text = ['VehicleClassSetting="BMW_M4_LMGT3 GT3 WEC2026"', '//VEH=C:\\Users\\Max\\LMU\\Installed\\Vehicles\\x.VEH', '[GENERAL]', 'Notes="Ä"', 'FuelSetting=97//0.98', '[REARWING]', 'RWSetting=11//4.6 deg', '[FRONTLEFT]', 'CamberSetting=34//-1.60 deg', '//PressureSetting=0//136 kPa', '[REARRIGHT]', 'CamberSetting=23//-1.70 deg', ''].join('\r\n');
const g = { VM_FUEL_LEVEL: { value: 97, stringValue: '0.98' }, VM_REAR_WING: { value: 8, stringValue: '2.7 deg' }, 'WM_CAMBER-W_FL': { value: 30, stringValue: '-2.00 deg' }, 'WM_PRESSURE-W_FL': { value: 2, stringValue: '138 kPa' }, 'WM_CAMBER-W_RR': { value: 23, stringValue: '-1.70 deg' } };
const out = S.apply(text, g);
assert.strictEqual(out, text.replace('RWSetting=11//4.6 deg', 'RWSetting=8//2.7 deg').replace('CamberSetting=34//-1.60 deg', 'CamberSetting=30//-2.00 deg').replace('//PressureSetting=0//136 kPa', 'PressureSetting=2//138 kPa').replace('C:\\Users\\Max\\LMU\\', ''));
assert(S.valid(out)); assert(!S.valid('MZ\0')); assert(!S.valid(out + 'x'.repeat(S.MAX))); assert(!S.valid(null));
assert.strictEqual(S.fileName('Road Atlanta: Jonas ../..\\x'), 'Road Atlanta- Jonas ..-..-x.svm');
assert.strictEqual(S.fileName('GO V1.4.2 M4EVO LMGT3 RATL Endu Esport'), 'GO V1.4.2 M4EVO LMGT3 RATL Endu Esport.svm'); // 38 Zeichen: bleibt
const [q, r] = ['Q', 'R'].map(k => S.fileName(`GO V1.4.2 M4EVO LMGT3 Road Atlanta Endurance ${k} Esport`));
assert(q !== r && q.length <= 42 && q.endsWith('Q Esport.svm')); assert.strictEqual(S.fileName(''), 'Setup.svm');
const lap = svm => view(zlib.gzipSync(JSON.stringify({ time: 80, channels: { t: [0, 1], d: [0, 1] }, svm })));
assert.strictEqual(lap({ text: out, folder: 'Road Atlanta' }).svm.folder, 'Road Atlanta');
assert.strictEqual(lap({ text: out, name: 'GO R Wet', folder: 'x' }).svm.name, 'GO R Wet'); assert.strictEqual(lap({ text: out }).svm.name, '');
assert.strictEqual(lap({ text: 'kein Setup', folder: 5 }).svm, null); assert.strictEqual(lap(undefined).svm, null);
console.log('svm ok');
