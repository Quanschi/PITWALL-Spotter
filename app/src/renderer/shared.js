// Hilfsfunktionen für Overlay und Einstellungen.
// Teile des Renn-Overlays, die man einzeln ausblenden kann: Name, Reiter, früherer Sammelschalter.
const OV_EL = {
  live: ['Fahrer und Spotter live', 'alle'],
  driver: ['Fahrer und Stint', 'jetzt'], spotter: ['Spotter und Stopps', 'jetzt'], position: ['Platz in der Klasse', 'jetzt'],
  progress: ['Laps im Stint', 'jetzt', 'laps'], avgbest: ['Ø und beste Lap', 'jetzt', 'laps'], laptile: ['Laps im Rennen', 'jetzt', 'laps'], cuts: ['Cuts', 'jetzt', 'laps'],
  ve: ['VE', 'jetzt', 'tank'], fuel: ['Sprit', 'jetzt', 'tank'], tyres: ['Reifen', 'jetzt'], damage: ['Schaden', 'jetzt', 'tank'], boxin: ['Box in', 'jetzt', 'tank'],
  hint: ['Hinweise', 'jetzt'], feed: ['Erkannt', 'jetzt'], next: ['Als Nächstes', 'jetzt'], btnswap: ['Knopf Fahrerwechsel', 'jetzt'], btninc: ['Knopf Vorfall', 'jetzt'],
  boxstatus: ['Boxenstatus', 'box'], boxnext: ['Nächster Stopp', 'box'], boxwindow: ['Boxenfenster', 'box'], nextdriver: ['Fahrer beim Stopp', 'box'], nexttyres: ['Reifen beim Stopp', 'box'], nextve: ['VE beim Stopp', 'box'], nextfuel: ['Sprit beim Stopp', 'box'], nextreserve: ['Reserve beim letzten Stopp', 'box'], boxrejoin: ['Stopp in dieser Lap', 'box'], boxloss: ['Zeitverlust beim Stopp', 'box'], boxstops: ['Letzte Stopps', 'box'], boxtotal: ['Boxenzeit gesamt', 'box'],
  planspotter: ['Spotter im Plan', 'plan'], plantyres: ['Reifen im Plan', 'plan'], replan: ['Folgende neu rechnen', 'plan'], planlast: ['Letzter Stopp im Plan', 'plan'],
  increport: ['Knopf Vorfall melden', 'vorfaelle'], incloss: ['Zeitverlust', 'vorfaelle'], incdamage: ['Schaden je Vorfall', 'vorfaelle'], inckinds: ['Art des Vorfalls', 'vorfaelle'], inccomments: ['Kommentare zum Vorfall', 'vorfaelle'], stintcomments: ['Kommentare zum Stint', 'vorfaelle'], incold: ['Frühere Vorfälle', 'vorfaelle'],
  tbgap: ['Aufholen', 'toolbox'], tbstops: ['Stopps offen', 'toolbox'], tbwx: ['Wetter', 'toolbox'],
};
const ovShown = (blocks, id) => (blocks?.[id] ?? blocks?.[OV_EL[id][2]]) !== false;
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const PALETTE = ['#FFB020', '#38BDF8', '#A78BFA', '#F472B6', '#34D399', '#FB923C', '#60A5FA', '#E879F9'];
const TC = { Soft: '#E8433B', Medium: '#F5D033', Hard: '#F0EFEA', Wet: '#3B82C4' };
const SHORT = { Soft: 'S', Medium: 'M', Hard: 'H', Wet: 'W' };
const CORNERS = [['fl', 'VL', 'Vorn links'], ['fr', 'VR', 'Vorn rechts'], ['rl', 'HL', 'Hinten links'], ['rr', 'HR', 'Hinten rechts']];

function hhmm(ms) { if (!ms) return '–'; const d = new Date(ms); return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0'); }
function clock(sec) { if (!(sec >= 0)) return '–'; sec = Math.floor(sec); const h = Math.floor(sec / 3600), m = Math.floor(sec % 3600 / 60), s = sec % 60; return h + ':' + String(m).padStart(2, '0') + ':' + String(s).padStart(2, '0'); }
function lapT(t) { if (!(t > 0)) return '–'; const m = Math.floor(t / 60), s = t - m * 60; return m + ':' + s.toFixed(3).padStart(6, '0'); }
function secs(t, d = 1) { return t == null ? '–' : Number(t).toFixed(d).replace('.', ',') + ' s'; }
function mmss(t) { if (!(t > 0)) return '–'; const m = Math.floor(t / 60), s = Math.round(t % 60); return m + ':' + String(s).padStart(2, '0'); }

// Spielname und Pitwall-Name weichen oft ab („Max“ / „Max_82“, „M. Muster“ / „Max Muster“):
// Groß/klein, Zahlen-Anhänge und Sonderzeichen zählen nicht, ein gleicher Vor- oder Nachname reicht.
function nameKey(s) { return String(s || '').toLowerCase().replace(/[_\-.\s]*\d+$/, '').replace(/[^a-z0-9äöüß ]+/g, ' ').replace(/\s+/g, ' ').trim(); }
function sameName(a, b) {
  const x = nameKey(a), y = nameKey(b);
  if (!x || !y) return false;
  if (x === y) return true;
  const tx = x.split(' ').filter(t => t.length >= 3), ty = y.split(' ').filter(t => t.length >= 3);
  if (tx.length === 1 || ty.length === 1) return tx.some(t => ty.includes(t));
  return tx[0] === ty[0] && tx[tx.length - 1] === ty[ty.length - 1];
}
// App-Version eines Teammitglieds älter als die eigene? Ohne Angabe = vor 0.7.14 (meldet noch keine Version).
function verOld(v, mine) {
  if (!mine) return false;
  if (!v) return true;
  const a = String(v).split('.').map(Number), b = String(mine).split('.').map(Number);
  for (let i = 0; i < 3; i++) { if ((a[i] || 0) !== (b[i] || 0)) return (a[i] || 0) < (b[i] || 0); }
  return false;
}
function colorFor(state, userId, name) {
  const ids = (state.members || []).map(m => m.user_id);
  let i = ids.indexOf(userId);
  if (i < 0) { const names = (state.members || []).map(m => m.name); i = names.indexOf(name); }
  return i < 0 ? '#8B9099' : PALETTE[i % PALETTE.length];
}
function nameOf(state, userId, fallback) {
  const m = (state.members || []).find(x => x.user_id === userId);
  return (m && m.name) || fallback || '';
}
function driverName(state, s) { return s ? (s.driver_name || nameOf(state, s.user_id) || 'offen') : ''; }
function spotterName(state, s) { return s ? (s.spotter_name || nameOf(state, s.spotter_id) || 'offen') : ''; }
function playable(state) { return (state.stints || []).filter(s => (s.laps ?? 1) !== 0 || (s.duration_minutes ?? 1) !== 0); }

const ICON = {
  update: '<svg aria-hidden="true" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3v12M7 10l5 5 5-5M5 21h14"/></svg>',
  flag: '<svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16"><path d="M3 1.5v13" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/><path d="M3.8 2h9.7v7H3.8z" fill="#E9E7E1"/><path d="M3.8 2h2.4v2.3H3.8zM8.6 2H11v2.3H8.6zM6.2 4.3h2.4v2.4H6.2zM11 4.3h2.5v2.4H11zM3.8 6.7h2.4V9H3.8zM8.6 6.7H11V9H8.6z" fill="#111317"/></svg>',
  warn: '<svg aria-hidden="true" width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M8 2l6.5 12h-13z"/><path d="M8 7v3"/></svg>',
  swap: '<svg aria-hidden="true" width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M2 5h10l-3-3M14 11H4l3 3"/></svg>',
  up: '<svg aria-hidden="true" width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><path d="m6 15 6-6 6 6"/></svg>',
  back: '<svg aria-hidden="true" width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M10 3l-5 5 5 5"/></svg>',
  lock: '<svg role="img" aria-label="Position gesperrt" width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="#8B9099" stroke-width="2.4" stroke-linecap="round"><rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/></svg>',
  collapse: '<svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M4 10l4-4 4 4"/></svg>',
  expand: '<svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M4 6l4 4 4-4"/></svg>',
  plus: '<svg aria-hidden="true" width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M8 3v10M3 8h10"/></svg>',
  padlock: '<svg aria-hidden="true" width="11" height="11" viewBox="0 0 16 16" fill="none" stroke="#8B9099" stroke-width="2"><rect x="3" y="7" width="10" height="7" rx="1"/><path d="M5 7V5a3 3 0 016 0v2"/></svg>',
};
