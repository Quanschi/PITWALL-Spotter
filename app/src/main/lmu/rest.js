// Lokale LMU-Seite auf diesem PC. Nur lesend, nur diese zwei Adressen, alle 5 s.
// Keine Verbindung zu LMU-Servern, kein Login, kein Token.
const BASE = 'http://127.0.0.1:6397';
const ALLOWED = new Set(['/rest/watch/sessionInfo', '/rest/watch/standings']);

async function get(path) {
  if (!ALLOWED.has(path)) throw new Error('nicht erlaubt: ' + path);
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), 1500);
  try {
    const r = await fetch(BASE + path, { method: 'GET', signal: ctrl.signal });
    if (!r.ok) return null;
    return await r.json();
  } catch { return null; } finally { clearTimeout(t); }
}

// Liefert { ok, sessionInfo, standings } – standings auf das Nötigste gekürzt.
async function poll() {
  const [sessionInfo, standings] = await Promise.all([get('/rest/watch/sessionInfo'), get('/rest/watch/standings')]);
  if (!Array.isArray(standings)) return { ok: !!sessionInfo, sessionInfo, standings: [] };
  return {
    ok: true,
    sessionInfo,
    standings: standings.map(e => ({
      slotId: e.slotID, carNumber: e.carNumber != null ? String(e.carNumber) : '', driverName: e.driverName || '',
      carClass: e.carClass || '', vehicleName: e.vehicleName || '', teamName: e.fullTeamName || '',
      veFraction: typeof e.veFraction === 'number' ? e.veFraction : null, hasFocus: !!e.hasFocus, player: !!e.player,
      penalties: typeof e.penalties === 'number' ? e.penalties : null,
      qualification: typeof e.qualification === 'number' && e.qualification > 0 ? e.qualification : null,
      timeBehindClassLeader: typeof e.timeBehindClassLeader === 'number' ? e.timeBehindClassLeader : null,
      lapsBehindClassLeader: typeof e.lapsBehindClassLeader === 'number' ? e.lapsBehindClassLeader : null,
    })),
  };
}

module.exports = { poll };
