// Aufnahme-Hinweis im Training: Punkt grün = zeichnet auf, grau = pausiert, gelb = wartet.
const COLORS = { rec: 'var(--green)', pause: 'var(--muted)', wait: 'var(--amber)' };
const TEXT = { rec: 'Pitwall zeichnet auf', pause: 'Pitwall pausiert', wait: 'Pitwall wartet auf LMU' };
window.spotter.onState(({ status }) => {
  const dot = document.getElementById('dot');
  dot.style.background = COLORS[status] || 'transparent';
  dot.classList.toggle('rec', status === 'rec');
  document.getElementById('sr').textContent = TEXT[status] || '';
});
