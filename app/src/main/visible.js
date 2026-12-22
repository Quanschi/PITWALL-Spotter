'use strict';
// Wann die Overlays im Spiel zu sehen sein dürfen: nur in Training, Quali und Rennen, nie in LMUs Menü.
// LMU lässt im Hauptmenü die letzte Session im Speicher stehen, nur ihre Uhr läuft nicht weiter.
const STILL_MS = 2000;

// null = Menü oder Laden, 'monitor' = Garage-Menü einer laufenden Session, 'car' = im Auto
class Place {
  constructor() { this.et = null; this.at = 0; }
  update(data, now) {
    const et = data?.info.mCurrentET ?? null;
    if (et !== this.et) { this.at = this.et == null ? 0 : now; this.et = et; } // der erste Wert kann ein alter Stand sein
    if (!data || !data.vehicles.length || now - this.at > STILL_MS) return null;
    return data.info.mInRealtime ? 'car' : 'monitor';
  }
}

// Trainings-Overlay: nur im Auto
const training = ({ place, kind, status }) => place === 'car' && kind === 'training' && !!status;

// Renn-Overlay: Spotter sehen es die ganze Session, Fahrer im Garage-Menü nicht. Nach dem Ziel sieht es jeder (Ergebnis).
function race({ place, kind, mode, driving, finished, whenDriving, inPits }) {
  if (!place || (kind !== 'quali' && kind !== 'race')) return false;
  if ((driving || mode === 'driver') && !finished && mode !== 'spotter') {
    if (place !== 'car' || whenDriving === 'hide') return false;
    if (whenDriving === 'box') return !!inPits;
  }
  return true;
}

module.exports = { Place, training, race };
