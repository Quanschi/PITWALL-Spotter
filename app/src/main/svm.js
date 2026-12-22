'use strict';
// Setup-Datei (.svm) zur gefahrenen Runde: die geladene Datei aus dem LMU-Ordner (nur lesen), mit den Werten,
// die beim Fahren wirklich in der Garage standen. So stimmt sie auch bei nicht gespeicherten Änderungen.
const MAX = 100 * 1024;

// Zeile in der Datei -> Schlüssel in LMUs Garage. „*“ steht für das Rad aus dem Abschnitt.
const GENERAL = {
  GENERAL: { CGHeight: 'VM_WEIGHT_VERTICAL', CGRight: 'VM_WEIGHT_LATERAL', CGRear: 'VM_WEIGHT_DISTRIB', Wedge: 'VM_WEIGHT_WEDGE', Fuel: 'VM_FUEL_LEVEL', FuelCapacity: 'VM_FUEL_CAPACITY', VirtualEnergy: 'VM_VIRTUAL_ENERGY', NumPitstops: 'VM_NUM_PITSTOPS', Pitstop1: 'VM_PITSTOP_1', Pitstop2: 'VM_PITSTOP_2', Pitstop3: 'VM_PITSTOP_3' },
  LEFTFENDER: { FenderFlare: 'VM_LEFT_FENDER_FLARE' }, RIGHTFENDER: { FenderFlare: 'VM_RIGHT_FENDER_FLARE' },
  FRONTWING: { FW: 'VM_FRONT_WING' }, REARWING: { RW: 'VM_REAR_WING' },
  BODYAERO: { WaterRadiator: 'VM_WATER_RADIATOR', OilRadiator: 'VM_OIL_RADIATOR', BrakeDuct: 'VM_BRAKE_DUCTS', BrakeDuctRear: 'VM_BRAKE_DUCTS_REAR' },
  SUSPENSION: {
    FrontWheelTrack: 'VM_FRONT_WHEEL_TRACK', RearWheelTrack: 'VM_REAR_WHEEL_TRACK', FrontAntiSway: 'VM_FRONT_ANTISWAY', RearAntiSway: 'VM_REAR_ANTISWAY',
    FrontToeIn: 'VM_FRONT_TOEIN', FrontToeOffset: 'VM_FRONT_TOEOFFSET', RearToeIn: 'VM_REAR_TOEIN', RearToeOffset: 'VM_REAR_TOEOFFSET',
    LeftCaster: 'VM_LEFT_CASTER', RightCaster: 'VM_RIGHT_CASTER', LeftTrackBar: 'VM_LEFT_TRACK_BAR', RightTrackBar: 'VM_RIGHT_TRACK_BAR',
    ...Object.fromEntries(['Front', 'Rear'].flatMap(a => [['Packer', 'PACKERS'], ['Spring', 'SPRING'], ['TenderSpring', 'TENDERSPRING'], ['TenderTravel', 'TENDERSPRINGTRAVEL'], ['SlowBump', 'SLOWBUMP'], ['FastBump', 'FASTBUMP'], ['SlowRebound', 'SLOWREBOUND'], ['FastRebound', 'FASTREBOUND']].map(([n, k]) => [`${a}3rd${n}`, `VM_${a.toUpperCase()}_3RD_${k}`]))),
    ...Object.fromEntries(Array.from({ length: 12 }, (_, i) => String(i).padStart(2, '0')).map(n => [`ChassisAdj${n}`, `VM_CHASSIS_ADJ_${n}`])),
  },
  CONTROLS: { SteerLock: 'VM_STEER_LOCK', RearBrake: 'VM_BRAKE_BALANCE', BrakeMigration: 'VM_BRAKE_MIGRATION', BrakePressure: 'VM_BRAKE_PRESSURE', HandfrontbrakePress: 'VM_HANDFRONTBRAKE_PRESSURE', HandbrakePress: 'VM_HANDBRAKE_PRESSURE', TC: 'VM_TRACTION_CONTROL', ABS: 'VM_ANTILOCK_BRAKES', TractionControlMap: 'VM_TRACTIONCONTROLMAP', TCPowerCutMap: 'VM_TRACTIONCONTROLPOWERCUTMAP', TCSlipAngleMap: 'VM_TRACTIONCONTROLSLIPANGLEMAP', AntilockBrakeSystemMap: 'VM_ANTILOCKBRAKESYSTEMMAP' },
  ENGINE: { RevLimit: 'VM_REV_LIMITER', EngineBoost: 'VM_ENGINE_BOOST', RegenerationMap: 'VM_REGEN_LEVEL', ElectricMotorMap: 'VM_ELECTRIC_MOTOR_MAP', EngineMixture: 'VM_ENGINE_MIXTURE', EngineBrakingMap: 'VM_ENGINE_BRAKEMAP' },
  DRIVELINE: {
    FinalDrive: 'VM_GEAR_FINAL', Reverse: 'VM_GEAR_REVERSE', ...Object.fromEntries([1, 2, 3, 4, 5, 6, 7, 8, 9].map(n => [`Gear${n}`, `VM_GEAR_${n}`])), RatioSet: 'VM_RATIO_SET',
    DiffPump: 'VM_DIFF_PUMP', DiffPower: 'VM_DIFF_POWER', DiffCoast: 'VM_DIFF_COAST', DiffPreload: 'VM_DIFF_PRELOAD', FrontDiffPump: 'VM_FRONT_DIFF_PUMP', FrontDiffPower: 'VM_FRONT_DIFF_POWER', FrontDiffCoast: 'VM_FRONT_DIFF_COAST', FrontDiffPreload: 'VM_FRONT_DIFF_PRELOAD',
    RearSplit: 'VM_TORQUE_SPLIT', GearAutoUpShift: 'VM_GEAR_AUTOUPSHIFT', GearAutoDownShift: 'VM_GEAR_AUTODOWNSHIFT',
  },
};
const WHEEL = { Camber: 'CAMBER', Pressure: 'PRESSURE', Packer: 'PACKERS', Spring: 'SPRING', TenderSpring: 'TENDERSPRING', TenderTravel: 'TENDERSPRINGTRAVEL', SpringRubber: 'SRUBBER', RideHeight: 'RIDEHEIGHT', SlowBump: 'SLOWBUMP', FastBump: 'FASTBUMP', SlowRebound: 'SLOWREBOUND', FastRebound: 'FASTREBOUND', BrakeDisc: 'BRAKEDISC', BrakePad: 'BRAKEPAD', Compound: 'COMPOUND' };
const SIDE = { FRONTLEFT: 'FL', FRONTRIGHT: 'FR', REARLEFT: 'RL', REARRIGHT: 'RR' };
const keyOf = (sec, name) => SIDE[sec] ? WHEEL[name] && `WM_${WHEEL[name]}-W_${SIDE[sec]}` : GENERAL[sec]?.[name];

// Garage-Werte in den Text einer .svm eintragen. Unveränderte Zeilen bleiben Zeichen für Zeichen stehen.
function apply(text, garage) {
  let sec = '';
  return text.split('\n').map(line => {
    const s = line.match(/^\[(\w+)\]/);
    if (s) { sec = s[1]; return line; }
    const m = line.match(/^(?:\/\/)?(\w+)Setting=(-?\d+)(?:\/\/.*?)?(\r?)$/), v = m && garage[keyOf(sec, m[1])];
    if (!v || !Number.isInteger(v.value) || v.value === Number(m[2])) return line;
    return `${m[1]}Setting=${v.value}//${String(v.stringValue ?? '').replace(/[\r\n]/g, ' ')}${m[3]}`;
  }).join('\n').replace(/^(\/\/VEH=).*?\\(Installed\\)/m, '$1$2'); // Installationsordner geht niemanden etwas an
}

// Fremde Dateien: nur echte Setup-Texte annehmen.
const valid = t => typeof t === 'string' && t.length <= MAX && /^VehicleClassSetting="[^"\r\n]*"/.test(t) && /^\[GENERAL\]/m.test(t) && !/[\0-\x08\x0b\x0c\x0e-\x1f]/.test(t);
// Dateiname für LMUs Setup-Ordner. Zu lange Namen fehlten in LMU: Mitte kürzen, das Ende („Q Safe“, „R Wet“) bleibt.
const NAME_MAX = 38; // längster Name (ohne .svm), der in LMUs Liste nachweislich erscheint
function fileName(s) {
  const n = String(s || '').replace(/[<>:"/\\|?*\0-\x1f]+/g, '-').replace(/\s+/g, ' ').trim().replace(/[. ]+$/, '') || 'Setup';
  return (n.length > NAME_MAX ? n.slice(0, NAME_MAX - 16).trim() + '_' + n.slice(-15).trim() : n) + '.svm';
}

module.exports = { apply, valid, fileName, keyOf, MAX };
