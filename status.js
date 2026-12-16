// Statusarna (version 27 av appen, Kod.gs version 10) – samma flöde som ekonomin.
// Gamla statusar (1–3, 4 Genomförd, 5 Avförd) läses som de nya, så appen fungerar både före och efter att arket flyttats över.
(function (g) {
  'use strict';
  const LISTA = [
    { s: 'Inventering', farg: '#7c3aed' },
    { s: 'Observation', farg: '#2f6fb0' },
    { s: 'Planerad åtgärd', farg: '#d9620b' },
    { s: 'Beställd', farg: '#0e7490' },
    { s: 'Utförd', farg: '#2e9e44' },
    { s: 'Avslutad', farg: '#6b7380' },
    { s: 'Avförd', farg: '#a3a8ae' }
  ];
  const AV = Object.fromEntries(LISTA.map(x => [x.s.toLowerCase(), x]));
  function norm(st) {
    const t = String(st || '').trim();
    if (!t) return 'Observation';
    const m = /^([1-5])\b/.exec(t);
    if (m) return m[1] <= '3' ? 'Planerad åtgärd' : m[1] === '4' ? 'Utförd' : 'Avförd';
    const x = AV[t.toLowerCase()];
    return x ? x.s : t;
  }
  const farg = st => (AV[norm(st).toLowerCase()] || {}).farg || '#777';
  const stangd = st => ['Utförd', 'Avslutad', 'Avförd'].includes(norm(st));   // inte förbockad, inte på kartan som standard
  const inventering = st => norm(st) === 'Inventering';
  g.Status = { LISTA, norm, farg, stangd, inventering, namn: LISTA.map(x => x.s) };
})(window);
