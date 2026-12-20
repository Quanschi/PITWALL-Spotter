// Stintplan-Rechnung wie in Pitwall (index.html: computeMaxLapsPerStint,
// computeStintPlan, applyRemainingTime, countedTires). Fahrer und Spotter
// werden hier nie verändert – nur Laps und Minuten.

const TIRE_KEYS = ['tire_fl', 'tire_fr', 'tire_rl', 'tire_rr'];

function computeMaxLapsPerStint(team, lapTimeSeconds) {
  let max = null;
  if (team.resource_type === 'Fuel') {
    if (team.tank_liters > 0 && team.consumption_per_lap > 0) max = Math.floor(team.tank_liters / team.consumption_per_lap);
  } else if (team.consumption_per_lap > 0) {
    max = Math.floor(100 / team.consumption_per_lap);
  }
  if (team.max_stint_minutes > 0 && lapTimeSeconds > 0) {
    const byTime = Math.max(1, Math.floor((team.max_stint_minutes * 60) / lapTimeSeconds));
    max = max != null ? Math.min(max, byTime) : byTime;
  }
  return max > 0 ? max : null;
}

function computeStintPlan({ raceDurationMinutes, lapTimeSeconds, maxLapsPerStint }) {
  const totalLaps = Math.ceil((raceDurationMinutes * 60) / lapTimeSeconds);
  const safeMax = Math.max(1, maxLapsPerStint);
  const numStints = Math.max(1, Math.ceil(totalLaps / safeMax));
  let remaining = totalLaps;
  const stints = [];
  for (let i = 0; i < numStints; i++) {
    const laps = i < numStints - 1 ? Math.min(safeMax, remaining) : remaining;
    stints.push({ laps, durationMinutes: (laps * lapTimeSeconds) / 60 });
    remaining -= laps;
  }
  return { totalLaps, numStints, stints };
}

// Wets zählen nie ins Kontingent.
function countedTires(s) {
  return TIRE_KEYS.filter(k => s[k] && s[k] !== 'Wet').length;
}

function durationFor(laps, lapTime) {
  return lapTime > 0 ? Math.max(1, Math.round((laps * lapTime) / 60)) : 30;
}

// Startzeit jedes Stints: Rennstart (nach Training und Quali) + Summe der Minuten davor.
function stintStarts(raceStartMs, stints) {
  let t = raceStartMs;
  return stints.map(s => { const start = t; t += (s.duration_minutes || 0) * 60000; return start; });
}

// Neu planen ab dem Stint nach `idx`, wie „Ist-Rest“ in Pitwall:
// verbleibende Zeit / Lapzeit = Laps, volle Stints zuerst, der letzte endet mit dem Rennen.
// Ein Stint kommt nur dazu, wenn es wirklich nicht anders geht: Erst wird der laufende Stint
// bis zur Reichweite verlängert (curSpare Laps), und auf 0 gesetzte Stints (spare) werden wiederverwendet.
// Gibt { patches, newStints, dropped, added, curExtended } zurück, ohne etwas zu speichern.
// pitLoss: Sekunden, die ein Stopp gegenüber einer normalen Lap kostet (Boxengasse + Stehen). Jeder folgende Stint
// beginnt mit einem Stopp; diese Zeit fehlt zum Fahren. Die Minuten eines Stints enthalten den Stopp an seinem Ende
// (wie die echte Dauer, die die App nach dem Stopp einträgt), damit die Uhrzeiten der Stints stimmen.
function replanAfter({ team, stints, idx, remainingMinutes, lapTime, spare = [], curSpare = 0, pitLoss = 0 }) {
  const following = stints.slice(idx + 1);
  const maxLaps = computeMaxLapsPerStint(team, lapTime);
  const cur = stints[idx];
  const loss = pitLoss > 0 ? pitLoss / 60 : 0;
  // Fahrzeit bei n Stopps.
  const drive = n => Math.max(0, remainingMinutes - n * loss);
  const total = n => (lapTime > 0 ? Math.ceil((drive(n) * 60) / lapTime) : 0);
  let extend = 0;
  if (maxLaps && remainingMinutes > 0 && lapTime > 0 && cur) {
    // Mit so vielen Stopps wie bisher geplant: passt es, wenn der laufende Stint etwas länger fährt?
    const over = total(following.length) - following.length * maxLaps;
    if (over > 0 && over <= curSpare) extend = over;
  }
  const plan = n => {
    const mins = Math.max(0, drive(n) - (extend * lapTime) / 60);
    if (!(mins > 0 && lapTime > 0)) return [];
    if (maxLaps) return computeStintPlan({ raceDurationMinutes: mins, lapTimeSeconds: lapTime, maxLapsPerStint: maxLaps }).stints.map(x => x.laps);
    const t = Math.ceil((mins * 60) / lapTime);
    const k = Math.max(1, following.length);
    const base = Math.floor(t / k);
    return Array.from({ length: k }, (_, i) => base + (i < t - base * k ? 1 : 0));
  };
  // Zahl der Stopps hängt vom Plan ab und umgekehrt: so lange rechnen, bis beides zusammenpasst.
  let lapsPlan = plan(following.length);
  for (let i = 0; i < 5 && loss; i++) {
    const next = plan(lapsPlan.length);
    if (next.length === lapsPlan.length) { lapsPlan = next; break; }
    lapsPlan = next;
  }
  const minutes = lapsPlan.map((l, k) => Math.max(1, Math.round((l * lapTime) / 60 + (k < lapsPlan.length - 1 ? loss : 0))));
  if (minutes.length) {
    const before = minutes.slice(0, -1).reduce((a, b) => a + b, 0);
    // Der letzte Stint endet mit dem Rennen (die Summe der Minuten ist die Restzeit).
    minutes[minutes.length - 1] = Math.max(1, Math.round(remainingMinutes - (extend * lapTime) / 60 - before));
  }
  const patches = [], newStints = [], dropped = [], added = [];
  if (extend) patches.push({ id: cur.id, laps: (cur.laps ?? 0) + extend, duration_minutes: (cur.duration_minutes || 0) + Math.round((extend * lapTime) / 60), laps_increased: true, edited: true });
  const reuse = spare.slice();
  let nextPosition = stints.concat(spare).length ? Math.max(...stints.concat(spare).map(s => s.position)) + 1 : 0;
  lapsPlan.forEach((l, k) => {
    if (k < following.length) {
      const s = following[k];
      if (s.laps !== l || s.duration_minutes !== minutes[k]) patches.push({ id: s.id, laps: l, duration_minutes: minutes[k], laps_increased: l > (s.laps ?? 0), edited: true });
    } else if (reuse.length) {
      const s = reuse.shift();
      patches.push({ id: s.id, laps: l, duration_minutes: minutes[k], laps_increased: true, edited: true });
      added.push({ id: s.id, laps: l, duration_minutes: minutes[k], user_id: s.user_id, driver_name: s.driver_name, spotter_id: s.spotter_id, spotter_name: s.spotter_name });
    } else {
      const row = { team_id: team.id, position: nextPosition++, laps: l, duration_minutes: minutes[k], laps_increased: true, ist_added: true };
      newStints.push(row); added.push(row);
    }
  });
  following.slice(lapsPlan.length).forEach(s => {
    if (s.laps !== 0 || s.duration_minutes !== 0) { patches.push({ id: s.id, laps: 0, duration_minutes: 0, edited: true }); dropped.push(s.id); }
  });
  return { patches, newStints, dropped, added, curExtended: extend };
}

// Vorschlag „Plan anpassen“: ab dem nächsten Stint wird mit der gemessenen Lapzeit gerechnet;
// der laufende Stint wird nur verlängert, wenn sonst ein Stopp dazukäme. lapsDoneInStint = Laps im laufenden Stint.
// spare = auf 0 gesetzte Stints nach dem laufenden (werden vor neuen Stints wiederverwendet).
function proposeReplan({ team, stints, currentIdx, timeRemainingSeconds, avgLap, lapsDoneInStint, spare = [], pitLoss = 0 }) {
  const cur = stints[currentIdx];
  const lapsLeftInStint = Math.max(0, (cur?.laps ?? 0) - lapsDoneInStint);
  const remainingMinutes = Math.max(0, timeRemainingSeconds - lapsLeftInStint * avgLap) / 60;
  const maxLaps = computeMaxLapsPerStint(team, avgLap);
  const curSpare = maxLaps && cur ? Math.max(0, maxLaps - (cur.laps ?? 0)) : 0;
  return replanAfter({ team, stints, idx: currentIdx, remainingMinutes, lapTime: avgLap, spare, curSpare, pitLoss });
}

// Drag-and-Drop im Overlay: Fahrer/Spotter wandern mit, Zeit, Laps und Reifen bleiben am Platz.
// movable: Indizes, die verschoben werden dürfen (kommende, nicht gesperrte Stints).
function reorderPeople(stints, movable, fromIdx, toIdx) {
  const keys = ['user_id', 'driver_name', 'spotter_id', 'spotter_name'];
  const order = movable.slice();
  const from = order.indexOf(fromIdx), to = order.indexOf(toIdx);
  if (from < 0 || to < 0 || from === to) return [];
  const people = order.map(i => Object.fromEntries(keys.map(k => [k, stints[i][k] ?? null])));
  const [moved] = people.splice(from, 1);
  people.splice(to, 0, moved);
  const patches = [];
  order.forEach((i, k) => {
    const s = stints[i];
    if (keys.some(key => (s[key] ?? null) !== people[k][key])) patches.push({ id: s.id, ...people[k] });
  });
  return patches;
}

module.exports = { computeMaxLapsPerStint, computeStintPlan, countedTires, durationFor, stintStarts, replanAfter, proposeReplan, reorderPeople, TIRE_KEYS };
