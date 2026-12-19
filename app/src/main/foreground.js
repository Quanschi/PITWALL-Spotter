// Welches Programm ist gerade im Vordergrund? Nur lesend (Fenster-Handle und Programmname).
// Damit verschwindet das Overlay, sobald man aus LMU heraustabbt.
const koffi = require('koffi');

const u32 = koffi.load('user32.dll');
const k32 = koffi.load('kernel32.dll');
const GetForegroundWindow = u32.func('void* __stdcall GetForegroundWindow()');
const GetWindowThreadProcessId = u32.func('uint32 __stdcall GetWindowThreadProcessId(void* hwnd, _Out_ uint32* pid)');
const OpenProcess = k32.func('void* __stdcall OpenProcess(uint32 access, int inherit, uint32 pid)');
const QueryFullProcessImageNameW = k32.func('int __stdcall QueryFullProcessImageNameW(void* h, uint32 flags, _Out_ uint8_t* buf, _Inout_ uint32* size)');
const CloseHandle = k32.func('int __stdcall CloseHandle(void* h)');
const PROCESS_QUERY_LIMITED_INFORMATION = 0x1000;

const names = new Map();
function exeName(pid) {
  if (names.has(pid)) return names.get(pid);
  let name = '';
  const h = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid);
  if (h) {
    const buf = Buffer.alloc(1040), size = [520];
    if (QueryFullProcessImageNameW(h, 0, buf, size)) name = buf.toString('utf16le', 0, size[0] * 2).split('\\').pop().toLowerCase();
    CloseHandle(h);
  }
  if (names.size > 200) names.clear();
  names.set(pid, name);
  return name;
}

// { pid, exe } des Vordergrundfensters, null wenn keins.
function foreground() {
  const hwnd = GetForegroundWindow();
  if (!hwnd) return null;
  const pid = [0];
  GetWindowThreadProcessId(hwnd, pid);
  if (!pid[0]) return null;
  return { pid: pid[0], exe: exeName(pid[0]) };
}

// LMU vorne? „Le Mans Ultimate.exe“ (Name ohne Leerzeichen geprüft, falls er abweicht).
function isLmu(fg) { return !!fg && fg.exe.replace(/[\s_-]/g, '').startsWith('lemansultimate'); }

module.exports = { foreground, isLmu };
