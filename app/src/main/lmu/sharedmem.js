// Liest das offizielle LMU-Plugin-Speicherabbild "LMU_Data" – nur lesend.
// Es wird nie in den Speicher des Spiels geschrieben.
const koffi = require('koffi');
const L = require('./layout.json');

const FILE_MAP_READ = 0x0004;
const k32 = koffi.load('kernel32.dll');
const OpenFileMappingW = k32.func('void* __stdcall OpenFileMappingW(uint32 access, int inherit, const char16_t* name)');
const MapViewOfFile = k32.func('void* __stdcall MapViewOfFile(void* h, uint32 access, uint32 hi, uint32 lo, size_t size)');
const UnmapViewOfFile = k32.func('int __stdcall UnmapViewOfFile(void* p)');
const CloseHandle = k32.func('int __stdcall CloseHandle(void* h)');
// Kopiert in einen eigenen Puffer (Electron erlaubt keine fremden Speicherblöcke als Buffer).
const RtlMoveMemory = k32.func('void __stdcall RtlMoveMemory(_Out_ uint8_t* dst, void* src, size_t n)');
// Gleiche Funktion mit Adresse als Zahl, um nur einen Ausschnitt zu kopieren.
const RtlMoveMemoryAt = k32.func('RtlMoveMemory', 'void', ['_Out_ uint8_t*', 'uintptr_t', 'size_t']);

class SharedMemory {
  constructor(name = 'LMU_Data') { this.name = name; this.h = null; this.view = null; }

  open() {
    if (this.view) return true;
    const h = OpenFileMappingW(FILE_MAP_READ, 0, this.name);
    if (!h) return false;
    const v = MapViewOfFile(h, FILE_MAP_READ, 0, 0, L.size);
    if (!v) { CloseHandle(h); return false; }
    this.h = h; this.view = v;
    return true;
  }

  // Kopie des ganzen Bereichs, damit beim Auslesen nichts mitten drin wechselt.
  snapshot() {
    if (!this.open()) return null;
    const buf = Buffer.alloc(L.size);
    RtlMoveMemory(buf, this.view, L.size);
    return buf;
  }

  // Nur einen Ausschnitt kopieren (für die schnelle Trainings-Aufnahme).
  range(off, len) {
    if (!this.open()) return null;
    const buf = Buffer.alloc(len);
    RtlMoveMemoryAt(buf, koffi.address(this.view) + BigInt(off), len);
    return buf;
  }

  close() {
    if (this.view) UnmapViewOfFile(this.view);
    if (this.h) CloseHandle(this.h);
    this.h = null; this.view = null;
  }
}

function readField(buf, base, [off, kind, a, b]) {
  const p = base + off;
  switch (kind) {
    case 'str': { const raw = buf.subarray(p, p + a); const z = raw.indexOf(0); return raw.subarray(0, z < 0 ? a : z).toString('utf8'); }
    case 'c_double': return buf.readDoubleLE(p);
    case 'vec3': return { x: buf.readDoubleLE(p), y: buf.readDoubleLE(p + 8), z: buf.readDoubleLE(p + 16) };
    case 'c_float': return buf.readFloatLE(p);
    case 'c_long': case 'c_int': return buf.readInt32LE(p);
    case 'c_ulong': case 'c_uint': return buf.readUInt32LE(p);
    case 'c_short': return buf.readInt16LE(p);
    case 'c_ushort': return buf.readUInt16LE(p);
    case 'c_byte': return buf.readInt8(p);
    case 'c_ubyte': return buf.readUInt8(p);
    case 'c_bool': return buf.readUInt8(p) !== 0;
    case 'arr': {
      const size = { c_double: 8, c_float: 4, c_ubyte: 1, Vect3: 24 }[a];
      const out = [];
      for (let i = 0; i < b; i++) {
        const q = p + i * size;
        out.push(a === 'Vect3' ? { x: buf.readDoubleLE(q), y: buf.readDoubleLE(q + 8), z: buf.readDoubleLE(q + 16) }
          : a === 'c_double' ? buf.readDoubleLE(q) : a === 'c_float' ? buf.readFloatLE(q) : buf.readUInt8(q));
      }
      return out;
    }
    default: return null;
  }
}

function readStruct(buf, base, spec) {
  const o = {};
  for (const [k, f] of Object.entries(spec)) if (f[1] !== 'arr' || k !== 'mWheel') o[k] = readField(buf, base, f);
  return o;
}

// Wandelt einen Speicher-Schnappschuss in ein schlichtes Objekt um.
function parse(buf) {
  const si = readStruct(buf, L.scoringInfo, L.SI);
  const n = Math.max(0, Math.min(si.mNumVehicles, L.maxVehicles));
  const vehicles = [];
  for (let i = 0; i < n; i++) vehicles.push(readStruct(buf, L.vehScoring + i * L.vehScoringSize, L.VS));
  const active = buf.readUInt8(L.activeVehicles);
  const playerIdx = buf.readUInt8(L.playerVehicleIdx);
  const playerHasVehicle = buf.readUInt8(L.playerHasVehicle) !== 0;
  let player = null;
  if (playerHasVehicle && playerIdx < L.maxVehicles) {
    const base = L.telemInfo + playerIdx * L.telemInfoSize;
    const t = readStruct(buf, base, Object.fromEntries(Object.entries(L.TI).filter(([k]) => k !== 'mWheel')));
    const wheelBase = base + L.TI.mWheel[0];
    t.wheels = [0, 1, 2, 3].map(w => readStruct(buf, wheelBase + w * L.wheelSize, L.TW));
    player = t;
  }
  const windowed = buf.readUInt32LE(L.appWindowed);
  // Schaden (8 Stufen ums Auto) liefert LMU auch für fremde Autos echt – Reifen/Sprit dort nicht.
  const remoteDents = id => {
    for (let i = 0; i < Math.min(active, L.maxVehicles); i++) {
      const base = L.telemInfo + i * L.telemInfoSize;
      if (readField(buf, base, L.TI.mID) === id) return readField(buf, base, L.TI.mDentSeverity);
    }
    return null;
  };
  // Ergebnis-Textstrom (XML-Zeilen zu Strafen, Track Limits, Kontakten), gleitendes Fenster.
  let stream = '';
  if (L.scoringStream) {
    const len = Number(buf.readBigUInt64LE(L.scoringStreamSize));
    if (len > 0) stream = buf.subarray(L.scoringStream, L.scoringStream + Math.min(len, L.scoringStreamMax)).toString('utf8').replace(/\0+$/, '');
  }
  return { info: si, vehicles, activeVehicles: active, playerHasVehicle, player, windowed, remoteDents, stream };
}

// Schneller Weg fürs Training: nur Sitzung, eigener Scoring-Eintrag und eigene Telemetrie.
// scoringIdx kommt aus dem letzten vollständigen parse() (Position von mIsPlayer).
const TI_NO_WHEEL = Object.fromEntries(Object.entries(L.TI).filter(([k]) => k !== 'mWheel'));
function readPlayer(sm, scoringIdx) {
  const head = sm.range(L.scoringInfo, L.vehScoring - L.scoringInfo);
  if (!head) return null;
  const info = readStruct(head, 0, L.SI);
  const flags = sm.range(L.activeVehicles, L.telemInfo - L.activeVehicles);
  const playerIdx = flags.readUInt8(L.playerVehicleIdx - L.activeVehicles);
  const has = flags.readUInt8(L.playerHasVehicle - L.activeVehicles) !== 0;
  if (!has || playerIdx >= L.maxVehicles || scoringIdx == null) return { info, player: null, car: null };
  const tb = sm.range(L.telemInfo + playerIdx * L.telemInfoSize, L.telemInfoSize);
  const player = readStruct(tb, 0, TI_NO_WHEEL);
  player.wheels = [0, 1, 2, 3].map(w => readStruct(tb, L.TI.mWheel[0] + w * L.wheelSize, L.TW));
  const car = readStruct(sm.range(L.vehScoring + scoringIdx * L.vehScoringSize, L.vehScoringSize), 0, L.VS);
  return { info, player, car };
}

// Feinere Windows-Zeitauflösung (1 ms), nur solange im Training aufgezeichnet wird.
let winmm = null, fine = false;
function fineTimer(on) {
  if (on === fine) return;
  try {
    winmm = winmm || koffi.load('winmm.dll');
    winmm.func(on ? 'uint32 __stdcall timeBeginPeriod(uint32 ms)' : 'uint32 __stdcall timeEndPeriod(uint32 ms)')(1);
    fine = on;
  } catch {}
}

module.exports = { SharedMemory, parse, readPlayer, fineTimer, layout: L };
