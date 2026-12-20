// Strafen und Cut-Punkte des Teamautos aus LMUs Ergebnis-Textstrom (Shared Memory, scoring.scoringStream).
// Der Strom ist ein gleitendes Fenster mit XML-Zeilen für alle Autos. Gemerkt wird nur, was das eigene
// Teamauto betrifft, und nur im Speicher – nichts davon wird gespeichert oder hochgeladen.
const { sameName } = require('./detect');

const KIND = [[/stop\s*\/?\s*-?\s*(and\s*-?\s*)?go/i, 'Stop-and-Go'], [/drive\s*-?\s*thr(u|ough)/i, 'Durchfahrt'],
  [/disq/i, 'Disqualifikation'], [/time/i, 'Zeitstrafe']];
function kindOf(s) { for (const [re, k] of KIND) if (re.test(s || '')) return k; return 'Strafe'; }
function attrs(s) { const o = {}; for (const m of String(s).matchAll(/(\w+)="([^"]*)"/g)) o[m[1]] = m[2]; return o; }
const num = v => (v == null || v === '' || isNaN(Number(v)) ? null : Number(v));

class PenaltyLog {
  constructor() { this.reset(); }
  reset() { this.seen = new Set(); this.list = []; this.points = null; this.lastEt = null; this.primed = false; }

  ours(a, text, car) {
    if (a.ID != null && a.ID !== '' && Number(a.ID) === Number(car.id)) return true;
    if (a.Driver && car.driver && sameName(a.Driver, car.driver)) return true;
    return !a.ID && !a.Driver && !!car.driver && sameName(text.split(/\s+(served|received|has)\b/i)[0], car.driver);
  }

  // car: { id: Slot (mID), driver: aktueller Fahrer }, lap: Lap des Teamautos
  feed(stream, car, lap) {
    if (!stream || !car || car.id == null) return;
    for (const m of stream.matchAll(/<(Penalty|TrackLimits)\b([^>]*?)\/?>([^<]*)/g)) {
      const [line, tag, rawAttrs, rawText] = m;
      const a = attrs(rawAttrs), text = rawText.trim(), et = num(a.et);
      // Neue Sitzung: die Sitzungszeit läuft rückwärts.
      if (et != null && this.lastEt != null && et < this.lastEt - 60) this.reset();
      if (et != null) this.lastEt = Math.max(this.lastEt ?? 0, et);
      if (this.seen.has(line)) continue;
      this.seen.add(line);
      if (this.seen.size > 5000) this.seen = new Set([...this.seen].slice(-2000));
      if (!this.ours(a, text, car)) continue;
      if (tag === 'TrackLimits') {
        // Zeilen, die beim ersten Lesen schon im Strom stehen, sind alt (Punkte können seitdem zurückgesetzt sein).
        const p = num(a.CurrentPoints);
        if (p != null && this.primed) this.points = p;
        continue;
      }
      if (/served/i.test(text)) {
        const k = kindOf(text);
        const open = this.list.find(p => !p.served && (p.kind === k || k === 'Strafe'));
        if (open) { open.served = true; open.servedLap = lap ?? null; }
        else this.list.push({ kind: k, seconds: null, reason: null, lap: lap ?? null, served: true, servedLap: lap ?? null });
        continue;
      }
      this.list.push({ kind: kindOf(a.Penalty || text), seconds: num(a.Time), reason: a.Reason || null, lap: lap ?? null, served: false, servedLap: null });
    }
    this.primed = true;
  }

  // openCount: Anzahl offener Strafen laut LMU (mNumPenalties) – maßgeblich, der Strom kann Zeilen verpassen.
  view(openCount) {
    let open = this.list.filter(p => !p.served);
    if (openCount != null) open = open.slice(Math.max(0, open.length - openCount));
    return { open, served: this.list.filter(p => p.served), points: this.points };
  }
}

module.exports = { PenaltyLog, kindOf };
