(function () {
  'use strict';
  const $ = id => document.getElementById(id);
  const fmtM = Render.fmtM;
  const COLORS = { e: '#1a7f3c', r: '#1d5fb4', l: '#c2410c' };
  const KRIT_COLOR = { 'röd': '#d7261e', 'gul': '#f2b705', 'grön': '#2e9e44' };

  Engine.load(window.ROADS);
  // Mät åtgärd (längre ner): på/av och en pågående mätning. Deklareras här eftersom knappen Ny punkt ritas tidigt.
  // Version 36: Mät sträcka görs i gatuvyn (Trafikverkets vägbild). GPS-mätningen på startskärmen är avstängd men finns kvar i koden.
  let matPa = false, mat = null; Ark.LS.set('matPa', false); Ark.LS.set('matning', null);

  let toastT;
  function toast(msg, ms) { const t = $('toast'); t.textContent = msg; t.classList.remove('hidden'); clearTimeout(toastT); toastT = setTimeout(() => t.classList.add('hidden'), ms || 2800); }
  function busy(on, text) { $('busyText').textContent = on ? text || 'Arbetar …' : ''; $('busy').classList.toggle('hidden', !on); }
  function setShield(el, hit) { el.className = 'shield ' + (hit ? hit.cls : 'none'); el.textContent = hit ? hit.name : '–'; }
  document.querySelectorAll('[data-close]').forEach(b => b.onclick = () => {
    const sheet = b.closest('.sheet'); sheet.classList.add('hidden');
    if (sheet.id === 'sheetEntry') { if (draft && draft.franGatuvy) gvFormTillbaka(draft, false); draft = null; if (navigator.onLine) setTimeout(() => { void invRetryPending(); }, 0); }
  });
  // Temporary panels and disclosure menus close when the user taps outside them.
  document.addEventListener('pointerdown', ev => {
    if (ev.target.closest?.('.bas-dialog')) return;
    const openMenus = [...document.querySelectorAll('.sheet[data-dismiss-outside]:not(.hidden)')];
    const menu = openMenus[openMenus.length - 1];
    const karttryck = menu?.id === 'sheetPunkter' && ev.target.closest?.('#map');
    if (menu && !menu.contains(ev.target) && !karttryck) {
      const close = menu.querySelector('[data-close]');
      if (close) close.click(); else menu.classList.add('hidden');
    }
    document.querySelectorAll('details[data-dismiss-outside][open]').forEach(details => {
      if (!details.contains(ev.target)) details.open = false;
    });
  }, true);
  const pinSvg = (c, nr) => `<svg width="30" height="40" viewBox="0 0 30 40"><path d="M15 39 C15 39 3 22 3 14 A12 12 0 0 1 27 14 C27 22 15 39 15 39Z" fill="${c}" stroke="#fff" stroke-width="2.5"/>`
    + (nr ? `<circle cx="15" cy="14" r="9" fill="#fff"/><text x="15" y="18" text-anchor="middle" font-size="${nr > 99 ? 9 : 11}" font-weight="800" fill="${c}" font-family="Inter,Arial">${nr}</text>` : '<circle cx="15" cy="14" r="4.5" fill="#fff"/>') + '</svg>';
  const PIN = L.divIcon({ className: '', iconSize: [30, 40], iconAnchor: [15, 38], popupAnchor: [0, -34], html: pinSvg('#d7261e') });

  // ---------- Karta ----------
  const map = L.map('map', { zoomControl: false, preferCanvas: true, maxZoom: 19, attributionControl: false }).setView([59.78, 14.05], 9);
  // Kartkällorna visas i den kompakta källrutan.   // källraden syns ovanför raden längst ner (se app.css)
  // Bakgrundskarta:
  //  "ren" = OpenFreeMap (OpenStreetMaps data, ritas i telefonen) utan text, symboler, toppar och vägnummer –
  //          ortnamn och vägnummer ritar appen själv. Stilen ligger i bakgrund.json.
  //  "osm" = OpenStreetMaps vanliga karta med egna namn, vägnummer och toppar.
  //  "topo" = OpenTopoMap: terrängkarta med höjdkurvor och skuggad terräng (OpenStreetMaps data, CC-BY-SA).
  //           Ingen nyckel. Kartrutorna finns till zoom 17, längre in förstoras de. Ren karta ligger under som reserv.
  //           (Lantmäteriets öppna terrängkarta stängs 2026-12-31 och kräver inloggning, därför används den inte.)
  // Kan telefonen inte rita den rena kartan (ingen WebGL, eller stilen går inte att hämta) visas OSM i stället.
  const ATTR_VAG = ' · vägdata Trafikverket PMSv4';
  const OSM_ATTR = '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>';
  const OFM_ATTR = '<a href="https://openfreemap.org">OpenFreeMap</a> © <a href="https://www.openmaptiles.org/">OpenMapTiles</a> ' + OSM_ATTR;
  const HAR_GL = (() => {
    try { const c = document.createElement('canvas'); return !!(window.maplibregl && L.maplibreGL && (c.getContext('webgl2') || c.getContext('webgl'))); }
    catch (e) { return false; }
  })();
  let renStil = null, renFel = !HAR_GL;
  const hamtaRenStil = () => renStil || (renStil = fetch('bakgrund.json').then(r => { if (!r.ok) throw new Error('bakgrund ' + r.status); return r.json(); })
    .catch(e => { renStil = null; throw e; }));
  const osmLager = () => L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: OSM_ATTR + ATTR_VAG });
  function renLager(m, agare, klar) {
    const g = L.layerGroup(), agd = agare || g;
    const reserv = () => g.addLayer(osmLager().once('load', klar));
    if (!HAR_GL) return reserv();
    hamtaRenStil().then(st => {
      if (m._basBg !== agd) return;   // hann bytas
      const gl = L.maplibreGL({ style: st, interactive: false, attributionControl: { customAttribution: OFM_ATTR + ATTR_VAG } });
      g.addLayer(gl); m._basGL = gl;
      // när kartdata har laddats: placera landmärken (bara huvudkartan)
      const gm = gl.getMaplibreMap && gl.getMaplibreMap();
      if (gm) gm.once('idle', klar); else klar();
      if (gm && m === map) { let t = 0; gm.on('idle', () => { clearTimeout(t); t = setTimeout(() => { if (lmBehov()) placeLabels(); }, 150); }); }
    }).catch(e => {
      console.warn('Ren karta gick inte att ladda, visar OpenStreetMap', e);
      if (!renFel) { renFel = true; visaOsmKlass(); placeLabels(); }
      if (m._basBg === agd) reserv();
    });
    return g;
  }
  const TOPO_URL = 'https://{s}.tile.opentopomap.org/{z}/{x}/{y}.png';
  // OpenStreetMap krediteras redan av Ren karta, som alltid ligger under terrängkartan
  const TOPO_ATTR = '© <a href="https://opentopomap.org">OpenTopoMap</a> (CC-BY-SA) · SRTM';
  let topoFelVisat = false;
  function topoLager(m, klar) {
    const g = L.layerGroup();
    g.addLayer(renLager(m, g, () => {}));   // under: Ren karta, som syns medan rutorna laddas och om terrängkartan inte svarar
    let ok = 0, fel = 0;
    const t = L.tileLayer(TOPO_URL, { subdomains: 'abc', maxZoom: 19, maxNativeZoom: 17, className: 'topo-lager', attribution: TOPO_ATTR });   // vägdatan står redan i Ren kartas källrad
    t.once('load', klar);
    t.on('tileload', () => { ok++; });
    t.on('tileerror', () => {
      if (++fel > 6 && !ok && !topoFelVisat && m === map) { topoFelVisat = true; toast('Terrängkartan svarar inte just nu – Ren karta visas under tiden', 6000); }
    });
    return g.addLayer(t);
  }
  let bakgrund = Ark.LS.get('bakgrund', 'ren'); if (!['osm', 'topo'].includes(bakgrund)) bakgrund = 'ren';
  const visarOsm = () => bakgrund === 'osm' || bakgrund === 'topo' || renFel;   // bakgrunden har egna ortnamn
  const visaOsmKlass = () => map.getContainer().classList.toggle('bg-osm', visarOsm());
  let kartLaddning = 0, kartLaddTimer;
  function sattBakgrund(m) {
    if (!m) return;
    if (m._basBg) m.removeLayer(m._basBg);
    m._basGL = null; m._basBg = null;
    let klar = () => {};
    if (m === map) {
      const status = $('mapLoading'), nr = ++kartLaddning;
      clearTimeout(kartLaddTimer);
      status.textContent = 'Laddar kartbakgrund …'; status.classList.remove('hidden');
      klar = () => {
        if (nr !== kartLaddning) return;
        clearTimeout(kartLaddTimer); status.classList.add('hidden');
      };
      kartLaddTimer = setTimeout(klar, 15000);
    }
    m._basBg = bakgrund === 'osm' ? osmLager().once('load', klar) : bakgrund === 'topo' ? topoLager(m, klar) : renLager(m, null, klar);
    m._basBg.addTo(m);
  }
  sattBakgrund(map);
  function setBakgrund(v) {
    bakgrund = v; Ark.LS.set('bakgrund', v);
    sattBakgrund(map); skKartor.forEach(sattBakgrund);
    visaOsmKlass(); placeLabels();
  }
  visaOsmKlass();
  const canvasR = L.canvas({ padding: 0.3 });
  // ---------- Vägdata från PMSv4: vägklass, slitlager, ÅDT, hastighet, bärighet per MED ----------
  const VK_COLOR = { 1: '#3e4de7', 2: '#ff26b3', 3: '#006137', 4: '#a907f2', 5: '#e17b04' };  // samma färger som PMSv4
  const SL_COLOR = { 1: '#475569', 2: '#a16207' };
  const vdKey = r => r.n + (r.u ? '.' + r.u : '');
  function vagdata(r, med) {
    const e = r && window.VAGDATA && window.VAGDATA[vdKey(r)]; if (!r || med == null) return {};
    const fresh = RoadInfo.facts(r.name,med); if (!e) return fresh;
    const at = runs => { let v = null; for (const [m0, x] of runs || []) if (med >= m0) v = x; return v; };
    return { k: at(e.k), s: at(e.s), a: at(e.a), h: at(e.h), b: at(e.b), ...fresh };
  }
  const vdText = (r, med) => { const d = vagdata(r, med), t = [];
    if (d.k) t.push('Vägklass ' + d.k); if (d.s) t.push(d.s === 2 ? 'Grus' : 'Belagd'); return t.join(' · '); };
  // Delar upp vägen i bitar efter ett vägdataattribut
  function runsOf(r, kk) {
    const e = window.VAGDATA && window.VAGDATA[vdKey(r)], runs = (e && e[kk]) || [];
    const merged = RoadInfo.runs(r, kk, runs); if (merged) return merged;
    const out = [];
    for (let i = 0; i < runs.length; i++) {
      const [m0, v] = runs[i], m1 = i + 1 < runs.length ? runs[i + 1][0] : r.lm;
      if (v != null && m1 > m0) out.push([m0, Math.min(m1, r.lm), v]);
    }
    return out;
  }

  // ---------- Kartlager ----------
  // Vägnummer är alltid valt när appen startar. Vägklass och belagd/grus gäller tills appen stängs.
  // Mitt driftområde (sparas i telefonen) framhäver områdets vägar och styr vilka punkter som visas.
  let gammalPunkt = Ark.LS.get('lgPunkter', 'av');
  if (Engine.DO_LIST().includes(gammalPunkt)) { if (!Ark.LS.get('mittDo', null)) Ark.LS.set('mittDo', gammalPunkt); gammalPunkt = 'mitt'; Ark.LS.set('lgPunkter', 'mitt'); }
  const LAGER = { punkter: gammalPunkt === 'av' ? 'av' : 'pa', vagar: 'nummer', granser: Ark.LS.get('lgGranser', 'pa'), mitt: Ark.LS.get('mittDo', 'av'), inv: Ark.LS.get('lgInvLager', 'av') };
  // Punktfilter (version 27): driftområde överst, sedan status och arbete (SBV-kontona som träd). Sparas i telefonen.
  // Inventeringsläge visar bara punkter med status Inventering – i kartan, listan och rapporterna.
  const PF = Object.assign({ do: gammalPunkt === 'mitt' && LAGER.mitt !== 'av' ? LAGER.mitt : 'alla',
    status: { 'Observation': true, 'Planerad åtgärd': true, 'Beställd': true }, av: {} }, Ark.LS.get('lgP', null) || {});
  let invLage = !!Ark.LS.get('invLage', false);
  let invAvslutar = false;
  let invRetryPromise = null, invTimer = 0, invAgain = false, invReady = false;
  let invFocus = null, invReveal = null, invStorageOk = true, invSyncError = false;
  const invBusy = new Set();
  // Inventering (version 36): en enkel uppsättning arbeten (sparas i Förslag till åtgärd) och en kritisk skala (sparas i Prioritet)
  const invNames = () => WorkRegister.names();
  const invKnown = () => WorkRegister.known();
  const invPiece = a => WorkRegister.piece(a);
  const PRIO = [{ v: '1 Akut', n: 'Akut', f: '#d7261e' }, { v: '2 Hög', n: 'Hög', f: '#ef7d00' }, { v: '3 Medel', n: 'Medel', f: '#e3b100' }, { v: '4 Låg', n: 'Låg', f: '#2e9e44' }];
  const INV_FARG = '#64748b';   // neutralt för ID utan arbetstyp
  const invSideNorm = s => /båda|vä\s*\+\s*hö/i.test(String(s || '')) ? 'Båda' : /^v/i.test(String(s || '')) ? 'Vä' : /^h/i.test(String(s || '')) ? 'Hö' : null;
  const prioAv = s => { const m = /^\s*([1-4])\b/.exec(String(s || '')); return m ? PRIO[+m[1] - 1] : null; };
  const arbeteAv = p => { const f = String((p && p.forslag) || '').trim().toLowerCase(); return invKnown().find(a => f === a.toLowerCase() || f.startsWith(a.toLowerCase() + ' ') || f.startsWith(a.toLowerCase() + ',') || f.startsWith(a.toLowerCase() + ' ·')) || null; };
  const arbeteLista = p => {
    const f = String((p && p.forslag) || '').trim();
    const vald = f.split(/\s*(?:\+|·|;)\s*/).filter(a => WorkRegister.lookup(a));
    const primar = arbeteAv(p);
    return vald.length ? vald : primar ? [primar] : [f ? 'Annat' : 'Utan arbete'];
  };
  const arbeteNamn = p => arbeteLista(p).join(' + ');
  const numM = v => { const t = String(v ?? '').replace(/\D/g, ''); return t ? +t : null; };
  // Gatuvy-intervall lagras som läsbar text i Vad, medan väg, start/slut och sida ligger i vanliga kolumner.
  function invDetaljer(p) {
    const rows = [];
    for (const line of String(p && p.vad || '').split(/\r?\n/)) {
      const m = /^(.+?)\s+·\s+([\d\s]+)\s*m\s*→\s*([\d\s]+)\s*m\s*·\s*(Vänster|Höger|Båda)$/i.exec(line.trim());
      if (!m) continue;
      const a = numM(m[2]), b = numM(m[3]);
      if (a == null || b == null) continue;
      rows.push({ type: m[1].trim(), a: Math.min(a, b), b: Math.max(a, b), side: /^v/i.test(m[4]) ? 'Vä' : /^h/i.test(m[4]) ? 'Hö' : 'Båda' });
    }
    return rows;
  }
  function invVadForRange(p, a, b) {
    const text = String(p && p.vad || ''), lines = text.split(/\r?\n/);
    const re = /^(.+?)\s+·\s+([\d\s]+)\s*m\s*→\s*([\d\s]+)\s*m\s*·\s*(Vänster|Höger|Båda)$/i;
    const lo = Math.min(a, b), hi = Math.max(a, b); let found = false;
    const updated = [];
    for (const line of lines) {
      const m = re.exec(line.trim());
      if (!m) { updated.push(line); continue; }
      found = true;
      const from = numM(m[2]), to = numM(m[3]);
      if (from == null || to == null) { updated.push(line); continue; }
      const x = Math.max(lo, Math.min(from, to)), y = Math.min(hi, Math.max(from, to));
      if (y < x) continue;
      const start = from <= to ? x : y, end = from <= to ? y : x;
      updated.push(`${m[1].trim()} · ${fmtM(start)} → ${fmtM(end)} · ${m[4]}`);
    }
    return found ? updated.join('\n') : text;
  }
  const invOverlapsPoint = (a, b, p) => {
    const m = numM(p && p.med), t = numM(p && p.till);
    return m != null && Math.max(a, Math.min(m, t ?? m)) <= Math.min(b, Math.max(m, t ?? m));
  };
  const invArbFarg = a => {
    const t = String(a || '').trim();
    if (t === 'Utan arbete') return INV_FARG;
    const exact = WorkRegister.lookup(t);
    if (exact) return exact.color;
    const first = invKnown().find(x => t.toLocaleLowerCase('sv').includes(x.toLocaleLowerCase('sv')));
    return WorkRegister.lookup(first || 'Annat')?.color || INV_FARG;
  };
  const invArbTextFarg = a => invArbFarg(a) === '#f2b705' ? '#916300' : invArbFarg(a);
  const INV_WORK_KEY = 'invWork';
  let invWork = Ark.LS.get(INV_WORK_KEY, null);
  if (!invWork || typeof invWork !== 'object' || !invWork.roads || typeof invWork.roads !== 'object') invWork = { road: '', roads: {} };
  if (!Array.isArray(invWork.actions)) invWork.actions = invWork.action ? [invWork.action] : [];
  invWork.actions = invWork.actions.filter(a => typeof a === 'string' && a); delete invWork.action;
  let invRoad = String(Ark.LS.get('invRoad', invWork.road || '') || '');
  let invRecentSel = '';
  let invRecentEdit = { key: '', start: '', end: '' };
  function invSaveWork() {
    invWork.road = invRoad;
    invStorageOk = Ark.LS.set(INV_WORK_KEY, invWork);
    if (!invStorageOk) {
      // Den hämtade listan går att läsa om. Prioritera alltid användarens egna mätningar.
      Ark.LS.set('listaCache', null);
      invStorageOk = Ark.LS.set(INV_WORK_KEY, invWork);
      if (!invStorageOk) toast('Lagringen är full. Håll appen öppen tills synken är klar.', 7000);
    }
    Ark.LS.set('invRoad', invRoad);
    return invStorageOk;
  }
  function invRoadState(road) {
    const key = String(road || '').trim();
    if (!invWork.roads[key]) invWork.roads[key] = { groups: [], active: null, lastEnd: null };
    const s = invWork.roads[key];
    if (!Array.isArray(s.groups)) s.groups = [];
    return s;
  }
  function invOffsetSegments(R, a, b, side, offset = 5, lane = 0) {
    const lo = Math.max(0, Math.min(R.lm, Math.min(a, b))), hi = Math.max(lo, Math.max(0, Math.min(R.lm, Math.max(a, b))));
    const base = Engine.segment(R, lo, hi);
    if (base.length < 2) return [base];
    const sideNorm = invSideNorm(side), sides = sideNorm === 'Båda' ? ['Vä', 'Hö'] : [sideNorm];
    return sides.map(s => base.map((ll, i) => {
      if (!s) return ll;
      const cur = Sweref.toSweref(ll[0], ll[1]);
      const p0 = Sweref.toSweref(base[Math.max(0, i - 1)][0], base[Math.max(0, i - 1)][1]);
      const p1 = Sweref.toSweref(base[Math.min(base.length - 1, i + 1)][0], base[Math.min(base.length - 1, i + 1)][1]);
      const dx = p1[0] - p0[0], dy = p1[1] - p0[1], len = Math.hypot(dx, dy) || 1, k = s === 'Vä' ? 1 : -1;
      const laneForSide = lane && typeof lane === 'object' ? (lane[s] ?? 0) : lane;
      const distance = offset * (1 + Math.max(0, Number(laneForSide) || 0));
      return Sweref.toWgs(cur[0] - dy / len * distance * k, cur[1] + dx / len * distance * k);
    }));
  }
  function invRangeLanes(parts) {
    const used = { Vä: [], Hö: [] };
    const conflicts = (rows, lane, a, b) => rows.some(x => x.lane === lane
      && ((a < x.b && b > x.a) || (a === b && a >= x.a && a <= x.b)));
    return (parts || []).map(part => {
      const side = invSideNorm(part && part.side), sides = side === 'Båda' ? ['Vä', 'Hö'] : side ? [side] : [];
      const rawA = Number(part && part.a), rawB = Number(part && part.b);
      const a = Number.isFinite(rawA) ? Math.min(rawA, Number.isFinite(rawB) ? rawB : rawA) : 0;
      const b = Number.isFinite(rawB) ? Math.max(rawB, Number.isFinite(rawA) ? rawA : rawB) : a;
      const assigned = {};
      for (const s of sides) {
        let lane = 0;
        while (conflicts(used[s], lane, a, b)) lane++;
        assigned[s] = lane;
        used[s].push({ a, b, lane });
      }
      if (sides.length === 1) return assigned[sides[0]];
      if (sides.length === 2 && assigned.Vä === assigned.Hö) return assigned.Vä;
      return assigned;
    });
  }
  const sparaPF = () => Ark.LS.set('lgP', PF);
  // Version 34: ETT val av driftområde (överst i rutan Karta och i Listan) styr vägarna som framhävs,
  // punkterna på kartan och listan. 'alla' = inget tonas ner, alla punkter.
  let DOVAL = Ark.LS.get('doVal', null);
  if (!DOVAL || (DOVAL !== 'alla' && !Engine.DO_LIST().includes(DOVAL))) DOVAL = PF.do !== 'alla' ? PF.do : LAGER.mitt !== 'av' ? LAGER.mitt : 'alla';
  const synkDo = () => { LAGER.mitt = DOVAL === 'alla' ? 'av' : DOVAL; PF.do = DOVAL; };
  synkDo();
  const doAv = p => p.do || 'Östra';
  const lageOk = p => Status.norm(p.status) !== 'Avförd' && invLage === Status.inventering(p.status);          // inventering syns bara i inventeringsläget
  const pfVag = p => {                                                     // nycklarna för punktens plats i arbetsträdet
    const [h, g, b] = SBV.plats(p.konto);
    return ['h:' + h.k].concat(g ? ['g:' + g.k] : [], ['b:' + b.k]);
  };
  const pfVisaVanliga = p => Status.norm(p.status) !== 'Avförd' && !Status.inventering(p.status)
    && (PF.do === 'alla' || doAv(p) === PF.do)
    && !!PF.status[Status.norm(p.status)]
    && !pfVag(p).some(k => PF.av[k]);
  function pfVisa(p, utanArbete) {
    if (!lageOk(p)) return false;
    if (PF.do !== 'alla' && doAv(p) !== PF.do) return false;
    if (!invLage && !PF.status[Status.norm(p.status)]) return false;
    return utanArbete || !pfVag(p).some(k => PF.av[k]);
  }
  const roadLayer = L.layerGroup(), labelLayer = L.layerGroup().addTo(map), hiLayer = L.layerGroup().addTo(map);
  const pointsLayer = L.layerGroup(), granserLayer = L.layerGroup(), invLayer = L.layerGroup();
  // Linjebredd och synlighet efter zoom: tunnt och lugnt på översikt, småvägar först när man zoomar in
  function vagStil(o, z) {
    const huvud = o._k !== 'l';
    let w = z <= 8 ? (huvud ? 1.6 : 0) : z === 9 ? (huvud ? 2 : 1) : z === 10 ? (huvud ? 2.5 : 1.5) : z === 11 ? (huvud ? 3 : 2.2) : (huvud ? 4 : 3);
    let op = z <= 9 ? (huvud ? 0.6 : 0.45) : 0.6;
    if (o._mode === 'data') { w += w ? 0.5 : 0; op = Math.min(0.85, op + 0.15); if (o._saknas) op = 0.35; }
    if (o._in === true) { w += w ? 0.5 : 0; op = 0.85; }
    if (o._in === false) { w = Math.max(w - 0.5, 0); op = 0.15; }
    return { weight: w, opacity: w ? op : 0 };
  }
  const vag = (ll, o) => L.polyline(ll, Object.assign({ renderer: canvasR, interactive: false }, o, vagStil(o, map.getZoom()))).addTo(roadLayer);
  let byggdVagar = null, roadBuildToken = 0;
  function buildRoads() {
    const nyckel = LAGER.vagar + '|' + LAGER.mitt;
    if (byggdVagar === nyckel) return;
    roadLayer.clearLayers(); byggdVagar = nyckel;
    const token = ++roadBuildToken, roads = Engine.roads, mode = LAGER.vagar, mitt = LAGER.mitt;
    let i = 0;
    const chunk = () => {
      if (token !== roadBuildToken) return;
      const end = Math.min(i + 48, roads.length);
      const start = i, began = performance.now();
      for (; i < end && (i === start || performance.now() - began < 8); i++) {
        const r = roads[i], k = r.cls === 'l' ? 'l' : 'p';
        if (mode === 'klass' || mode === 'slitlager') {
          const kk = mode === 'klass' ? 'k' : 's', runs = runsOf(r, kk);
          if (!runs.length) vag(Engine.latlngs(r), { color: '#9ca3af', _k: k, _mode: 'data', _saknas: true });
          for (const [a, b, v] of runs) vag(Engine.segment(r, a, b), { color: (kk === 'k' ? VK_COLOR : SL_COLOR)[v] || '#9ca3af', _k: k, _mode: 'data', dashArray: kk === 's' && v === 2 ? '7 5' : null });
        } else if (mitt !== 'av' && window.ROAD_DO) {
          const runs = (ROAD_DO.roads[vdKey(r)] || []).map(([m0, j], x, a) => [m0, x + 1 < a.length ? a[x + 1][0] : r.lm, ROAD_DO.do[j]]);
          if (!runs.length) vag(Engine.latlngs(r), { color: COLORS[r.cls], _k: k, _in: false });
          for (const [a, b, d] of runs) vag(Engine.segment(r, a, Math.min(b, r.lm)), { color: COLORS[r.cls], _k: k, _in: d === mitt });
        } else vag(Engine.latlngs(r), { color: COLORS[r.cls], _k: k });
      }
      if (i < roads.length) requestAnimationFrame(chunk);
    };
    requestAnimationFrame(chunk);
  }
  function styleRoads() { const z = map.getZoom(); roadLayer.eachLayer(l => l.setStyle(vagStil(l.options, z))); }
  const showRoadsOn = () => LAGER.vagar !== 'av';
  function applyRoads() {
    if (showRoadsOn()) { buildRoads(); roadLayer.addTo(map); } else map.removeLayer(roadLayer);
    updateLabels(); renderLegend();
  }
  // Driftområdesgränser: smal röd streckad linje i eget lager ovanför vägarna
  let granserByggda = false;
  const gransStil = z => z <= 9 ? { weight: 1.2, opacity: 0.6, dashArray: '6 4' } : { weight: 1.6, opacity: 0.7, dashArray: '8 5' };
  function applyGranser() {
    const G = window.DO_GRANSER;
    if (!granserByggda && G) {
      granserByggda = true;
      map.createPane('granser').style.zIndex = 420;
      const cv = L.canvas({ pane: 'granser', padding: 0.3 });
      for (const l of G.inre.concat([G.lan])) L.polyline(l, Object.assign({ renderer: cv, color: '#d7261e', lineCap: 'butt', interactive: false, lineJoin: 'round' }, gransStil(map.getZoom()))).addTo(granserLayer);
    }
    LAGER.granser === 'pa' ? granserLayer.addTo(map) : map.removeLayer(granserLayer);
    updateOrter();
  }
  // Ortnamn efter storlek ovanpå vägarna: Karlstad alltid, kommunhuvudorter från zoom 8, mindre orter vid inzoomning.
  // Ortnamnen ligger kvar till och med zoom 12, därefter tar bakgrundskartans namn över. Driftområdenas namn bara på översikt.
  map.createPane('orter').style.zIndex = 460;
  const orterLayer = L.layerGroup().addTo(map);
  const ORT_MINZ = { 1: 6, 2: 8, 3: 9, 4: 10, 5: 11 };
  // Vägklass som kursiv text i vägens sträck bredvid skylten, följer vägens kurva (från zoom 12)
  const klassSvg = L.svg({ pane: 'orter', padding: 0.5 });
  const klassLayer = L.layerGroup().addTo(map);
  let klassText = [], klassN = 0;
  // Alla texter på kartan placeras i prioritetsordning så att inget hamnar ovanpå något annat:
  // ortnamn → driftområdesnamn → vägskyltar → vägklass.
  function placeLabels() {
    orterLayer.clearLayers(); labelLayer.clearLayers(); klassLayer.clearLayers(); klassText.splice(0).forEach(t => t.remove());
    const z = map.getZoom(), b = map.getBounds().pad(0.08), used = [];
    const ledig = (q, w, h, m = 4) => !used.some(u => Math.abs(u.x - q.x) < (u.w + w) / 2 + m && Math.abs(u.y - q.y) < (u.h + h) / 2 + m);
    const ta = (q, w, h) => used.push({ x: q.x, y: q.y, w, h });
    // det som ligger under rutan överst och knapparna syns ändå inte – lägg texterna där de syns
    { const mc = map.getContainer().getBoundingClientRect(); skyltMinne._hinder = [];
      for (const el of [document.getElementById('hud'), ...document.querySelectorAll('.fabs > *'), map.getContainer().querySelector('.leaflet-control-attribution')]) {
        if (!el) continue; const r = el.getBoundingClientRect();
        if (r.width && r.height) { const u = { x: r.left - mc.left + r.width / 2, y: r.top - mc.top + r.height / 2, w: r.width, h: r.height }; used.push(u); skyltMinne._hinder.push(u); }
      } }
    // skyltar som redan syns går först när man panorerar eller zoomar in – så står de kvar
    const skyltarForst = showRoadsOn() && z >= 9 && skyltMinne.z != null && z >= skyltMinne.z;
    if (skyltarForst) vagSkyltar(z, b, ledig, ta, 1);
    // ortnamn
    const ortMax = visarOsm() ? 9 : 99;   // OSM har egna namn från zoom 10 – undvik dubbla
    if (z <= ortMax) for (const [namn, lat, lon, t, inne] of window.ORTER || []) {
      if (t === 5 && visarOsm()) continue;
      if (z < ORT_MINZ[t] + (inne ? 0 : 1) || !b.contains([lat, lon])) continue;
      // lite större text ju längre in man zoomar
      const fs = (t === 1 ? 15 : t === 2 ? 13 : t === 3 ? 12 : t === 4 ? 11 : 11) + (z >= 11 && t < 5 ? 2 : 0) + (z >= 12 ? 1 : 0) + (z >= 14 ? 1 : 0), w = namn.length * fs * 0.62, h = fs + 4, q = map.latLngToContainerPoint([lat, lon]);
      if (!ledig(q, w, h)) continue; ta(q, w, h);
      L.marker([lat, lon], { pane: 'orter', interactive: false, keyboard: false, icon: L.divIcon({ className: 'ort-lbl', iconSize: [0, 0], html: `<span class="t${t}${inne ? '' : ' ute'}" style="font-size:${fs}px">${namn}</span>` }) }).addTo(orterLayer);
    }
    // driftområdenas namn på översikt
    const G = window.DO_GRANSER;
    if (G && LAGER.granser === 'pa' && z <= 9) for (const e of G.etiketter) {
      const q = map.latLngToContainerPoint([e.lat, e.lon]), w = e.namn.length * 10, h = 16;
      if (!b.contains([e.lat, e.lon]) || !ledig(q, w, h)) continue; ta(q, w, h);
      L.marker([e.lat, e.lon], { pane: 'orter', interactive: false, keyboard: false, icon: L.divIcon({ className: 'do-lbl', iconSize: [0, 0], html: `<span>${e.namn}</span>` }) }).addTo(orterLayer);
    }
    // vägskyltar och vägklass
    if (showRoadsOn() && z >= 9) vagSkyltar(z, b, ledig, ta, skyltarForst ? 2 : undefined);
    skyltMinne.z = z;
    // landmärken från OpenStreetMap (bara på den rena kartan – den detaljerade har egna)
    if (!visarOsm() && z >= 11) placeLandmarken(z, ledig, ta); else lmSenast = '';
  }
  // ---------- Vägskyltar: mitt på varje sträcka mellan korsningar, på fasta platser ----------
  // Vägen delas där en annan statlig väg ansluter, korsar eller delar sträcka (korsningar.js). Skylten står mitt
  // på varje bit. Långa bitar får fler skyltar på halva, fjärdedelar osv – men bara när det är mer än ungefär en
  // skärmhöjd mellan dem. Alla lägen är fasta på vägen och samma på alla zoomnivåer: zoomar man in tillkommer
  // skyltar, zoomar man ut försvinner de minst viktiga, men ingen flyttar sig. En skylt som syns går före en ny.
  const SKYLT_MIN_PX = 60, SKYLT_UPPREPA_PX = 420, SKYLT_SAMMA_PX = 260, KLASS_RANG = { e: 0, r: 1, l: 2 };   // SAMMA: minsta avstånd mellan två skyltar med samma nummer
  const vagIx = new Map(Engine.roads.map((r, j) => [r, j])), ANKARE = new Map();
  function skyltLagen(r) {
    if (r._skylt) return r._skylt;
    const k = (window.KORSNINGAR || {})[r.n + (r.u ? '.' + r.u : '')] || [];
    const kanter = [0, ...k, r.lm], ut = [];
    for (let s = 0; s < kanter.length - 1; s++) {
      const a = kanter[s], L = kanter[s + 1] - a; if (L < 30) continue;
      ut.push({ r, med: Math.round(a + L / 2), niva: 0, L, avst: L });
      for (let n = 1, delar = 4; n <= 6 && L / delar >= 150; n++, delar *= 2)
        for (let j = 1; j < delar; j += 2) ut.push({ r, med: Math.round(a + L * j / delar), niva: n, L, avst: L / delar * 2 });
    }
    const bra = [];
    for (const x of ut) {
      const p = Engine.pointAt(r, Math.min(Math.max(x.med, 0), r.lm - 1), 'med') || Engine.pointAt(r, x.med, 'med'); if (!p) continue;
      x.ll = Sweref.toWgs(p.E, p.N); x.key = vagIx.get(r) + '|' + x.med; bra.push(x); ANKARE.set(x.key, x);
    }
    r._bbox = L.latLngBounds(Engine.latlngs(r));
    return (r._skylt = bra);
  }
  // m/pixel vid kartans mitt
  const mPerPx = (karta) => 156543.034 * Math.cos(karta.getCenter().lat * Math.PI / 180) / Math.pow(2, karta.getZoom());
  // Väljer skyltar för en karta i två steg; minne = { keys: [] } följer kartan mellan anrop.
  // Steg 1: skyltar som redan syns (de behåller sin plats). Steg 2: nya, i ordning efter vikt.
  function valjSkyltar(karta, b, ledig, ta, minne, steg) {
    const z = karta.getZoom();
    if (steg !== 2) {
      const mpp = mPerPx(karta), ok = x => (x.niva === 0 ? x.L / mpp >= SKYLT_MIN_PX : x.avst / mpp >= SKYLT_UPPREPA_PX) && b.contains(x.ll);
      const alla = [];
      for (const r of Engine.roads) { if (r.cls === 'l' && z < 10) continue; for (const x of skyltLagen(r)) if (ok(x)) alla.push(x); }
      const perKey = new Map(alla.map(x => [x.key, x])), forra = [], sett = new Set();
      const inzoom = minne.z == null || z >= minne.z;
      for (const k of minne.keys) {
        // en utfyllnadsskylt (se nedan) får stå kvar vid panorering och inzoomning, annars gäller vanliga regler
        const x = perKey.get(k) || (inzoom && minne.fyll && minne.fyll.has(k) && ANKARE.get(k));
        if (x && b.contains(x.ll) && !(x.r.cls === 'l' && z < 10)) { forra.push(x); sett.add(k); }
      }
      const nya = alla.filter(x => !sett.has(x.key)).sort((a, c) => KLASS_RANG[a.r.cls] - KLASS_RANG[c.r.cls] || a.niva - c.niva || c.L - a.L);
      minne._valda = []; minne._plats = []; minne._nya = nya; minne._b = b;
      minne._fyll = new Set([...sett].filter(k => minne.fyll && minne.fyll.has(k)));
      skyltaUt(karta, forra, ledig, ta, minne);
      if (steg === 1) return minne._valda;
    }
    skyltaUt(karta, minne._nya || [], ledig, ta, minne);
    if (z >= 11) fyllUt(karta, minne._b || b, ledig, ta, minne);
    minne.keys = minne._valda.map(x => x.key); minne.fyll = minne._fyll; minne.z = z;
    return minne._valda;
  }
  // Utfyllnad: en väg som syns en bra bit på skärmen men saknar skylt (mitten av sträckan ligger utanför bild)
  // får en skylt på närmaste fasta läge längs vägen – de finns ungefär var 250:e meter.
  function fyllUt(karta, b, ledig, ta, minne) {
    const sz = karta.getSize(), hinder = minne._hinder || [];
    const inne = q => q.x > 24 && q.y > 24 && q.x < sz.x - 24 && q.y < sz.y - 24 && !hinder.some(u => Math.abs(u.x - q.x) < u.w / 2 + 20 && Math.abs(u.y - q.y) < u.h / 2 + 14);
    // vägar som redan har en skylt som faktiskt syns (inte utanför kanten eller under rutan överst)
    const har = new Set(minne._valda.filter(x => inne(karta.latLngToContainerPoint(x.ll))).map(x => x.r));
    for (const r of Engine.roads) {
      if (har.has(r) || (r.cls === 'l' && karta.getZoom() < 10)) continue;
      const lagen = skyltLagen(r); if (!r._bbox.intersects(b)) continue;
      let langd = 0, forra = null;
      for (const ll of Engine.latlngs(r)) {
        const q = b.contains(ll) ? karta.latLngToContainerPoint(ll) : null;
        if (q && forra) langd += q.distanceTo(forra);
        forra = q; if (langd >= 260) break;
      }
      if (langd < 260) continue;
      const kand = lagen.filter(x => b.contains(x.ll)).map(x => [x, karta.latLngToContainerPoint(x.ll)]).filter(([, q]) => inne(q))
        .sort((a, c) => a[0].niva - c[0].niva || a[0].med - c[0].med);
      const fore = minne._valda.length;
      skyltaUt(karta, kand.map(([x]) => x), ledig, ta, minne, 1);
      if (minne._valda.length > fore) minne._fyll.add(minne._valda[minne._valda.length - 1].key);
    }
  }
  function skyltaUt(karta, lista, ledig, ta, minne, max) {
    const fore = minne._valda.length;
    for (const x of lista) {
      const q = karta.latLngToContainerPoint(x.ll), w = 18 + String(x.r.name).length * 9;
      if (minne._plats.some(([n, p]) => n === x.r.name && p.distanceTo(q) < SKYLT_SAMMA_PX)) continue;   // samma nummer alldeles intill
      if (!ledig(q, w, 22, 6)) continue; ta(q, w, 22); minne._valda.push(x); minne._plats.push([x.r.name, q]);
      if (max && minne._valda.length - fore >= max) break;
    }
  }
  const skyltMinne = { keys: [], z: null };
  function vagSkyltar(z, b, ledig, ta, steg) {
    const valda = valjSkyltar(map, b, ledig, ta, skyltMinne, steg);
    if (steg === 1) return;
    for (const x of valda) L.marker(x.ll, { interactive: false, keyboard: false, icon: L.divIcon({ className: 'lbl-shield', iconSize: [0, 0], html: `<span class="shield sm ${x.r.cls}">${x.r.name}</span>` }) }).addTo(labelLayer);
    if (z >= 12) for (const x of valda) klassLangsVag(x.r, x.med, ledig, ta);
  }
  function klassLangsVag(r, med, ledig, ta) {
    const d = vagdata(r, med); if (!d.k) return;
    const z = map.getZoom(), mpp = 156543.03 * Math.cos(map.getCenter().lat * Math.PI / 180) / Math.pow(2, z);
    for (const sida of [1, -1]) {   // helst efter skylten, annars före
      let a = med + sida * 30 * mpp, b = med + sida * 100 * mpp; if (a > b) [a, b] = [b, a];
      if (a < 0 || b > r.lm || vagdata(r, (a + b) / 2).k !== d.k) continue;
      let ll = Engine.segment(r, a, b); if (!ll || ll.length < 2) continue;
      // ruta runt textens verkliga sträckning på skärmen, så att två texter aldrig hamnar på varandra
      const pts = ll.map(x => map.latLngToContainerPoint(x)), xs = pts.map(q => q.x), ys = pts.map(q => q.y);
      const box = { x: (Math.min(...xs) + Math.max(...xs)) / 2, y: (Math.min(...ys) + Math.max(...ys)) / 2 },
        bw = Math.max(...xs) - Math.min(...xs) + 12, bh = Math.max(...ys) - Math.min(...ys) + 12;
      if (!ledig(box, bw, bh, 2)) continue; ta(box, bw, bh);
      const p0 = map.latLngToLayerPoint(ll[0]), p1 = map.latLngToLayerPoint(ll[ll.length - 1]);
      if (p1.x < p0.x) ll = ll.slice().reverse();   // texten läses alltid från vänster
      const line = L.polyline(ll, { renderer: klassSvg, stroke: true, opacity: 0, weight: 1, interactive: false }).addTo(klassLayer);
      const id = 'kl' + (++klassN); line._path.setAttribute('id', id);
      const NS = 'http://www.w3.org/2000/svg', t = document.createElementNS(NS, 'text'), tp = document.createElementNS(NS, 'textPath');
      t.setAttribute('class', 'klass-txt'); tp.setAttribute('href', '#' + id); tp.setAttributeNS('http://www.w3.org/1999/xlink', 'xlink:href', '#' + id);
      tp.setAttribute('startOffset', '50%'); tp.setAttribute('text-anchor', 'middle');
      tp.textContent = 'klass ' + d.k; t.appendChild(tp);
      line._path.parentNode.appendChild(t); klassText.push(t);
      return;
    }
  }
  // ---------- Landmärken ur OpenFreeMaps kartdata (OpenStreetMap) ----------
  // Natur (naturreservat, nationalparker, höjder, öar), vatten (sjöar, älvar, kanaler), platser (flygplatser,
  // sevärdheter, utsiktspunkter, museer, slott, ruiner, färjelägen) och militära områden.
  // Lägst prioritet: ortnamn, skyltar och vägklass går först, landmärken tar bara ledig plats.
  let lmSenast = '';
  const POI_SORT = { attraction: 1, viewpoint: 1, museum: 1, castle: 1, ruins: 1, monument: 1, ferry_terminal: 1, zoo: 1, theme_park: 1 };
  function lmFeatures() {
    const gl = map._basGL && map._basGL.getMaplibreMap && map._basGL.getMaplibreMap();
    if (!gl || !gl.getSource || !gl.getSource('openmaptiles')) return null;
    return (sl, f) => { try { return gl.querySourceFeatures('openmaptiles', f ? { sourceLayer: sl, filter: f } : { sourceLayer: sl }); } catch (e) { return []; } };
  }
  // anropas när kartdata laddats klart: placera om bara om något nytt finns att visa
  const lmSig = q => ['aerodrome_label', 'park', 'water_name', 'waterway', 'poi', 'mountain_peak', 'landuse', 'place'].map(sl => q(sl).length).join(',');
  function lmBehov() {
    if (visarOsm() || map.getZoom() < 11) return false;
    const q = lmFeatures(); return !!q && lmSig(q) !== lmSenast;
  }
  const lmPunkt = g => g.type === 'Point' ? g.coordinates : g.type === 'MultiPoint' ? g.coordinates[0] : null;
  function lmLinjer(g) { return g.type === 'LineString' ? [g.coordinates] : g.type === 'MultiLineString' ? g.coordinates : []; }
  function placeLandmarken(z, ledig, ta) {
    const q = lmFeatures(); if (!q) { lmSenast = ''; return; }
    lmSenast = lmSig(q);
    const vy = map.getBounds(), sz = map.getSize(), lista = [];
    const namnAv = p => p['name:sv'] || p.name || '';
    const punkt = (typ, f, minz) => {
      if (z < minz) return; const n = namnAv(f.properties), c = lmPunkt(f.geometry); if (!n || !c) return;
      if (!vy.contains([c[1], c[0]])) return;
      if (lista.some(o => o.namn === n && o.ll && map.distance(o.ll, [c[1], c[0]]) < 4000)) return;
      lista.push({ typ, namn: n, ll: [c[1], c[0]] });
    };
    // 1 flygplatser
    for (const f of q('aerodrome_label')) punkt('plats', f, 11);
    // 2 naturreservat och nationalparker
    for (const f of q('park')) { punkt('natur', f, 12); const o = lista[lista.length - 1]; if (o && !o.yta && o.typ === 'natur') o.yta = true; }
    // 3 militära områden (namn finns inte i kartdatan – området märks ut)
    if (z >= 12) {
      const mil = [];
      for (const f of q('landuse', ['==', ['get', 'class'], 'military'])) {
        const ringar = f.geometry.type === 'Polygon' ? [f.geometry.coordinates[0]] : f.geometry.type === 'MultiPolygon' ? f.geometry.coordinates.map(p => p[0]) : [];
        for (const r of ringar) {
          let x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9;
          for (const [lo, la] of r) { const p = map.latLngToContainerPoint([la, lo]); x0 = Math.min(x0, p.x); x1 = Math.max(x1, p.x); y0 = Math.min(y0, p.y); y1 = Math.max(y1, p.y); }
          x0 = Math.max(x0, 0); x1 = Math.min(x1, sz.x); y0 = Math.max(y0, 0); y1 = Math.min(y1, sz.y);
          if (x1 - x0 < 130 || y1 - y0 < 40) continue;   // för litet eller utanför bild
          const ll = map.containerPointToLatLng([(x0 + x1) / 2, (y0 + y1) / 2]);
          if (!mil.some(m => map.distance(m, ll) < 3000)) { mil.push(ll); lista.push({ typ: 'mil', namn: 'Militärt område', ll: [ll.lat, ll.lng], yta: true }); }
        }
      }
    }
    // 4 sjöar och fjärdar
    const linjer = new Map();
    for (const f of q('water_name')) {
      if (f.geometry.type.includes('Line')) { if (z >= 12) for (const l of lmLinjer(f.geometry)) { const n = namnAv(f.properties); if (n) (linjer.get(n) || linjer.set(n, { typ: 'vatten', delar: [] }).get(n)).delar.push(l); } }
      else punkt('vatten', f, 12);
    }
    // 5 älvar och kanaler (bäckar först nära inzoomat)
    for (const f of q('waterway')) {
      const k = f.properties.class, n = namnAv(f.properties);
      if (!n || !(k === 'river' || k === 'canal' || (k === 'stream' && z >= 14))) continue;
      for (const l of lmLinjer(f.geometry)) (linjer.get(n) || linjer.set(n, { typ: 'vatten', delar: [] }).get(n)).delar.push(l);
    }
    // 6 sevärdheter, utsiktspunkter, museer, slott, ruiner, färjelägen
    for (const f of q('poi')) if (POI_SORT[f.properties.subclass] || POI_SORT[f.properties.class]) punkt('plats', f, 13);
    // 7 höjder och berg – bara de viktigaste tills man zoomar in långt
    const maxRank = z >= 15 ? 99 : z >= 14 ? 4 : 2;
    for (const f of q('mountain_peak')) if (['peak', 'volcano'].includes(f.properties.class) && (f.properties.rank || 1) <= maxRank) punkt('natur', f, 13);
    // 8 öar
    for (const f of q('place', ['==', ['get', 'class'], 'island'])) punkt('natur', f, 13);
    // Fri plats: inte på andra texter, helt inne i bild och inte under rutan överst, knapparna eller källraden
    const mc = map.getContainer().getBoundingClientRect(), hinder = [];
    for (const el of [document.getElementById('hud'), ...document.querySelectorAll('.fabs > *'), map.getContainer().querySelector('.leaflet-control-attribution')]) {
      if (!el) continue; const r = el.getBoundingClientRect();   // tom ruta = dold
      if (r.width && r.height) hinder.push({ x: r.left - mc.left + r.width / 2, y: r.top - mc.top + r.height / 2, w: r.width, h: r.height });
    }
    const fri = (p, w, h, m = 3) => ledig(p, w, h, m) && p.x - w / 2 >= 4 && p.x + w / 2 <= sz.x - 4 && p.y - h / 2 >= 4 && p.y + h / 2 <= sz.y - 4
      && !hinder.some(u => Math.abs(u.x - p.x) < (u.w + w) / 2 + 2 && Math.abs(u.y - p.y) < (u.h + h) / 2 + 2);
    // placera punkterna – flytta texten lite om platsen är upptagen (ytor som naturreservat får flyttas mer)
    for (const o of lista) {
      const p0 = map.latLngToContainerPoint(o.ll), w = o.namn.length * 6.6 + 4, h = 15;
      const steg = o.yta ? [[0, 0], [0, -20], [0, 20], [-60, 0], [60, 0], [0, -45], [0, 45], [-60, -30], [60, 30]] : [[0, 0], [0, -15], [0, 15], [0, -28], [0, 28]];
      let p = null;
      for (const [dx, dy] of steg) {
        let c = L.point(p0.x + dx, p0.y + dy);
        const inåt = Math.max(0, 6 - (c.x - w / 2)) - Math.max(0, c.x + w / 2 - (sz.x - 6));   // skjut in i bild om texten sticker ut
        if (Math.abs(inåt) > (o.yta ? w : 30)) continue;
        c = L.point(c.x + inåt, c.y);
        if (fri(c, w, h)) { p = c; break; }
      }
      if (!p) continue; ta(p, w, h);
      L.marker(map.containerPointToLatLng(p), { pane: 'orter', interactive: false, keyboard: false, icon: L.divIcon({ className: 'lm-lbl', iconSize: [0, 0], html: `<span class="lm-${o.typ}">${esc(o.namn)}</span>` }) }).addTo(orterLayer);
    }
    // vattendrag och långsmala sjöar: texten följer linjen
    for (const [namn, { typ, delar }] of linjer) textLangs(namn, typ, delar, fri, ta);
  }
  // Lägger text längs den längsta synliga biten av en linje (älv, kanal, sjö).
  function textLangs(namn, typ, delar, fri, ta) {
    const sz = map.getSize(), tw = namn.length * 6.6 + 16, bitar = [];
    for (const d of delar) {
      const pts = d.map(([lo, la]) => map.latLngToContainerPoint([la, lo]));
      let bit = [];   // sammanhängande bitar inne i bild
      const spara = () => { if (bit.length >= 2) { let len = 0; for (let i = 1; i < bit.length; i++) len += bit[i].distanceTo(bit[i - 1]); if (len >= tw) bitar.push({ pts: bit, len }); } bit = []; };
      for (const p of pts) { if (p.x > 8 && p.y > 8 && p.x < sz.x - 8 && p.y < sz.y - 8) bit.push(p); else spara(); }
      spara();
    }
    bitar.sort((a, c) => c.len - a.len);
    // fönster lika långt som texten; pröva mitten först, sedan längre ut på biten
    const fonster = ({ pts, len }, andel) => {
      const start = (len - tw) * andel; let acc = 0, win = [];
      for (let i = 1; i < pts.length; i++) {
        const a = pts[i - 1], c = pts[i], l = a.distanceTo(c);
        if (l > 0 && acc + l >= start && acc <= start + tw) {
          if (!win.length) win.push(a.add(c.subtract(a).multiplyBy(Math.max(0, (start - acc) / l))));
          win.push(acc + l <= start + tw ? c : a.add(c.subtract(a).multiplyBy((start + tw - acc) / l)));
        }
        acc += l;
      }
      if (win.length < 2) return null;
      win = L.LineUtil.simplify(win, 4);
      let svang = 0;   // för krokig för att läsas – hoppa över
      for (let i = 2; i < win.length; i++) {
        const v1 = win[i - 1].subtract(win[i - 2]), v2 = win[i].subtract(win[i - 1]);
        svang += Math.abs(Math.atan2(v1.x * v2.y - v1.y * v2.x, v1.x * v2.x + v1.y * v2.y));
      }
      if (svang > 1.6) return null;
      const xs = win.map(p => p.x), ys = win.map(p => p.y);
      const box = { x: (Math.min(...xs) + Math.max(...xs)) / 2, y: (Math.min(...ys) + Math.max(...ys)) / 2 },
        bw = Math.max(...xs) - Math.min(...xs) + 12, bh = Math.max(...ys) - Math.min(...ys) + 14;
      return fri(box, bw, bh) ? { win, box, bw, bh } : null;
    };
    let hit = null;
    for (const bit of bitar.slice(0, 4)) { for (const andel of [0.5, 0.3, 0.7, 0.15, 0.85]) { hit = fonster(bit, andel); if (hit) break; } if (hit) break; }
    if (!hit) return;
    let { win } = hit; ta(hit.box, hit.bw, hit.bh);
    if (win[win.length - 1].x < win[0].x) win.reverse();   // läses alltid från vänster
    const ll = win.map(p => map.containerPointToLatLng(p));
    const line = L.polyline(ll, { renderer: klassSvg, stroke: true, opacity: 0, weight: 1, interactive: false }).addTo(klassLayer);
    const id = 'kl' + (++klassN); line._path.setAttribute('id', id);
    const NS = 'http://www.w3.org/2000/svg', t = document.createElementNS(NS, 'text'), tp = document.createElementNS(NS, 'textPath');
    t.setAttribute('class', 'lm-txt lm-' + typ); tp.setAttribute('href', '#' + id); tp.setAttributeNS('http://www.w3.org/1999/xlink', 'xlink:href', '#' + id);
    tp.setAttribute('startOffset', '50%'); tp.setAttribute('text-anchor', 'middle');
    tp.textContent = namn; t.appendChild(tp);
    line._path.parentNode.appendChild(t); klassText.push(t);
  }
  const updateLabels = placeLabels, updateOrter = placeLabels;
  function zoomKlass() { map.getContainer().classList.toggle('z-oversikt', map.getZoom() <= 10); }
  map.on('zoomend', () => { styleRoads(); granserLayer.eachLayer(l => l.setStyle(gransStil(map.getZoom()))); zoomKlass(); });
  let labelFrame = 0;
  map.on('moveend zoomend', () => {
    if (labelFrame) cancelAnimationFrame(labelFrame);
    labelFrame = requestAnimationFrame(() => { labelFrame = 0; placeLabels(); invUpdateWorkText(map); });
  });
  zoomKlass();
  const LEGEND = {
    nummer: [['#1a7f3c', 'Europaväg'], ['#1d5fb4', 'Väg 1–499'], ['#c2410c', 'Väg 500 och uppåt']],
    klass: [[VK_COLOR[1], 'Vägklass 1'], [VK_COLOR[2], 'Vägklass 2'], [VK_COLOR[3], 'Vägklass 3'], [VK_COLOR[4], 'Vägklass 4'], [VK_COLOR[5], 'Vägklass 5'], ['#9ca3af', 'Uppgift saknas']],
    slitlager: [[SL_COLOR[1], 'Belagd'], [SL_COLOR[2], 'Grus', true], ['#9ca3af', 'Uppgift saknas']]
  };
  function renderLegend() {
    const l = LEGEND[LAGER.vagar];
    $('lgLegend').innerHTML = l ? l.map(([c, t, dash]) => `<span><i style="background:${dash ? `repeating-linear-gradient(90deg,${c} 0 7px,transparent 7px 11px)` : c}"></i>${t}</span>`).join('') + (LAGER.vagar !== 'nummer' ? '<small>Vägnummer återställs vid omstart.</small>' : '') : '';
  }
  function chips(el, opts, cur, set) {
    $(el).innerHTML = opts.map(([v, t]) => `<button data-v="${v}" class="${v === cur ? 'sel' : ''}" aria-pressed="${v === cur}">${t}</button>`).join('');
    $(el).querySelectorAll('button').forEach(b => b.onclick = () => {
      const focused = document.activeElement === b;
      set(b.dataset.v);
      if (focused && !b.isConnected) $(el).querySelector(`[data-v="${b.dataset.v}"]`)?.focus();
    });
  }
  function renderKartaDo() {
    const select = $('kartaDo');
    select.replaceChildren(new Option('Alla', 'alla'), ...Engine.DO_LIST().map(d => new Option(d, d)));
    select.value = DOVAL;
    select.onchange = () => valjDo(select.value);
  }
  async function valjDo(v) {
    DOVAL = v; Ark.LS.set('doVal', v); synkDo(); planUI?.areaChanged();
    Ark.LS.set('mittDo', LAGER.mitt); sparaPF();
    listDo = myDo(); if (v !== 'alla') Ark.LS.set('listDo', v);
    renderKartaDo(); applyRoads();
    if (pfOppen()) renderPunktfilter();
    if (listCache && !$('sheetList').classList.contains('hidden')) {
      renderDoChips();
      if (!$('listStep2').classList.contains('hidden')) refreshPicks(); else renderRoads();
    }
    if (LAGER.punkter !== 'av' && Ark.conn()) await applyPoints(true);
    renderInvLager(); applyInvLager();
  }
  // ---------- Inventeringslagret (version 36): alla inventeringar som sträckor på kartan, även utanför inventeringsläget ----------
  // Tänds i Kartlager. Varje arbete kan släckas för sig. Färgen är den kritiska nivån.
  const invAvArb = new Set(Ark.LS.get('lgInvAv', []) || []);
  const escI = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const invTextRendererMap = new WeakMap(), invWorkTextByLayer = new WeakMap(), invWorkTextItems = new Set();
  let invWorkTextId = 0;
  function invTextRenderer(m) {
    if (m === map) return klassSvg;
    let pane = m.getPane('invWorkText');
    if (!pane) { pane = m.createPane('invWorkText'); pane.style.zIndex = 640; }
    let renderer = invTextRendererMap.get(m);
    if (!renderer) { renderer = L.svg({ pane: 'invWorkText', padding: 0.5 }); invTextRendererMap.set(m, renderer); }
    return renderer;
  }
  function invClearWorkText(layer) {
    const items = invWorkTextByLayer.get(layer) || [];
    for (const item of items) { item.text.remove(); invWorkTextItems.delete(item); }
    invWorkTextByLayer.delete(layer);
  }
  function invUpdateWorkText(m) {
    for (const item of invWorkTextItems) {
      if (m && item.map !== m) continue;
      if (!item.text.isConnected || !item.path.isConnected) continue;
      let length = 0; try { length = item.path.getTotalLength(); } catch (e) {}
      const natural = Math.max(24, item.value.length * 6.6 + 8), available = Math.max(0, length - 8);
      if (available < natural * 0.72) { item.text.style.display = 'none'; continue; }
      item.text.style.display = '';
      if (available < natural) { item.textPath.setAttribute('textLength', String(available)); item.textPath.setAttribute('lengthAdjust', 'spacingAndGlyphs'); }
      else { item.textPath.removeAttribute('textLength'); item.textPath.removeAttribute('lengthAdjust'); }
    }
  }
  function invAddWorkLabel(m, layer, seg, type) {
    if (!m || !Array.isArray(seg) || seg.length < 2) return;
    let points = seg;
    const p0 = m.latLngToLayerPoint(points[0]), p1 = m.latLngToLayerPoint(points[points.length - 1]);
    if (p1.x < p0.x || (Math.abs(p1.x - p0.x) < 0.5 && p1.y < p0.y)) points = seg.slice().reverse();
    const line = L.polyline(points, { renderer: invTextRenderer(m), stroke: true, opacity: 0, weight: 1, interactive: false }).addTo(layer);
    if (!line._path || !line._path.parentNode) return;
    const path = line._path, id = 'invWorkText' + (++invWorkTextId); path.setAttribute('id', id);
    const NS = 'http://www.w3.org/2000/svg', text = document.createElementNS(NS, 'text'), textPath = document.createElementNS(NS, 'textPath');
    text.setAttribute('class', 'inv-work-text'); textPath.setAttribute('href', '#' + id);
    textPath.setAttributeNS('http://www.w3.org/1999/xlink', 'xlink:href', '#' + id);
    textPath.setAttribute('startOffset', '50%'); textPath.setAttribute('text-anchor', 'middle'); textPath.textContent = String(type || '');
    text.appendChild(textPath); path.parentNode.appendChild(text);
    const item = { map: m, layer, path, text, textPath, value: String(type || '') };
    const items = invWorkTextByLayer.get(layer) || []; items.push(item); invWorkTextByLayer.set(layer, items); invWorkTextItems.add(item);
  }
  function invLocalPoints() {
    return Object.entries(invWork.roads).flatMap(([road, state]) => (state.groups || []).map(g => {
      const row = { id: 'lokal-' + g.uid, invGroup: g, invRanges: g.ranges, road, vag: road, med: g.a, till: g.b,
        created: g.created, status: 'Inventering', localState: 'Sparad lokalt', forslag: [...new Set(g.ranges.map(r => r.type))].join(' · ') };
      autoDo(row);
      return row;
    }));
  }
  function invHighlighted(p) {
    return invReveal && String(p.vag || '').split('/')[0] === invReveal.road && invOverlapsPoint(invReveal.a, invReveal.b, p);
  }
  function invPunkter(rows) {
    if (!invReady) return [];
    return (rows || [...invLista(), ...invLocalPoints()]).filter(p => Status.inventering(p.status)
      && (invHighlighted(p) || ((PF.do === 'alla' || doAv(p) === PF.do) && (!invLage || !pfVag(p).some(k => PF.av[k])))));
  }
  function renderInvLager() {
    const b = $('lgInvLager'); if (!b) return;
    const invMap = $('lgInvPunkter');
    const pa = LAGER.inv === 'pa', lista = invPunkter(), ant = Object.create(null), met = Object.create(null);
    lista.forEach(p => {
      const ranges = invPunktArbeten(p), types = [...new Set(ranges.map(x => x.type))];
      for (const a of types) { ant[a] = (ant[a] || 0) + 1; met[a] = (met[a] || 0) + ranges.filter(x => x.type === a).reduce((n, x) => n + Math.max(0, x.b - x.a), 0); }
    });
    const syns = lista.filter(p => invPunktArbeten(p).some(x => !invAvArb.has(x.type))).length;
    b.classList.toggle('pa', pa);
    b.classList.toggle('hidden', invLage);
    b.setAttribute('aria-pressed', String(pa));
    b.innerHTML = `<span class="pa-txt"><b>Inventering</b></span>${pa && pfLista ? `<small class="lg-antal">${syns} av ${lista.length}</small>` : ''}<span class="pa-sw" aria-hidden="true"><i></i></span>`;
    const vaxla = () => { invReveal = null; LAGER.inv = pa ? 'av' : 'pa'; Ark.LS.set('lgInvLager', LAGER.inv); renderInvLager(); applyInvLager(); };
    b.onclick = vaxla;
    if (invMap) {
      invMap.classList.toggle('hidden', !invLage);
      invMap.classList.toggle('pa', pa);
      invMap.setAttribute('aria-pressed', String(pa));
      invMap.innerHTML = `<span class="pa-txt"><b>Inventerings-ID</b></span>${pa && pfLista ? `<small class="lg-antal">${syns} på kartan</small>` : ''}<span class="pa-sw" aria-hidden="true"><i></i></span>`;
      invMap.onclick = vaxla;
    }
    const typer = [...new Set([...invNames(), ...Object.keys(ant)])];
    const details = $('lgInvDetails');
    details.classList.toggle('hidden', !pa || invLage);
    if (!pa || invLage) details.open = false;
    $('lgInvArb').innerHTML = typer.map(a => `<button data-a="${escI(a)}" class="${invAvArb.has(a) ? '' : 'sel'}" aria-pressed="${!invAvArb.has(a)}"><i class="lg-prick" style="background:${invArbFarg(a)}"></i>${escI(a)}${ant[a] ? `<small>${ant[a]}${met[a] ? ' · ' + fmtM(met[a]) : ''}</small>` : ''}</button>`).join('');
    $('lgInvArb').querySelectorAll('button').forEach(x => x.onclick = () => {
      invReveal = null; const a = x.dataset.a; invAvArb.has(a) ? invAvArb.delete(a) : invAvArb.add(a); Ark.LS.set('lgInvAv', [...invAvArb]); renderInvLager(); applyInvLager();
    });
    $('lgInvLegend').innerHTML = typer.filter(a=>a!=='Utan arbete').map(a => `<span class="lg-item"><i class="lg-prick" style="background:${invArbFarg(a)}"></i>${escI(a)}</span>`).join('')
      + `<small class="lg-inv-not">Ringen runt ID-numret visar kritisk nivå:</small>`
      + PRIO.map(x => `<span class="lg-item"><i class="lg-prick lg-ring" style="border-color:${x.f}"></i>${x.n}</span>`).join('');
  }
  let invPts = [], invKorning = 0, invKartVal = null;
  map.createPane('invWorkLines').style.zIndex = 425;
  const invKartLinjerRenderer = L.svg({ pane: 'invWorkLines', padding: 0.5 });
  const invKartLinjer = new Map();
  const invLinjekant = { color: '#fff', weight: 11, opacity: 0.95, lineCap: 'round', interactive: false };
  const invLinjekantVald = { color: '#ffc145', weight: 16, opacity: 1 };
  function invValjKartlinje(val = null) {
    if (invKartVal) invKartLinjer.get(invKartVal.key)?.setStyle(invLinjekant);
    invKartVal = val;
    if (val) invKartLinjer.get(val.key)?.setStyle(invLinjekantVald);
  }
  map.on('click', () => {
    if (!invKartVal) return;
    invValjKartlinje();
    if (invLage) invRecentRita();
  });
  const invForhandsLager = L.layerGroup();
  let invForhandsKalla = '';
  function invForhandsvisa(R, ranges, kalla) {
    invForhandsLager.clearLayers(); invForhandsKalla = '';
    const ok = (ranges || []).filter(x => x && Number.isFinite(x.a) && Number.isFinite(x.b));
    if (!R || !ok.length) { map.removeLayer(invForhandsLager); return; }
    invForhandsKalla = kalla || 'popup';
    const lanes = invRangeLanes(ok);
    ok.forEach((x, i) => {
      const a = Math.max(0, Math.min(R.lm, Math.min(x.a, x.b))), b = Math.max(0, Math.min(R.lm, Math.max(x.a, x.b))), color = invArbFarg(x.type);
      if (b - a < 1) { const q = Engine.pointAt(R, a, 'med'); if (q) L.circleMarker(Sweref.toWgs(q.E, q.N), { radius: 7, color: '#fff', weight: 3, fillColor: color, fillOpacity: 1, interactive: false }).addTo(invForhandsLager); return; }
      for (const seg of invOffsetSegments(R, a, b, x.side, 5, lanes[i])) {
        L.polyline(seg, { color: '#111827', weight: 12, opacity: 0.35, lineCap: 'round', interactive: false }).addTo(invForhandsLager);
        L.polyline(seg, { color, weight: 7, dashArray: '10 8', lineCap: 'butt', interactive: false }).addTo(invForhandsLager);
      }
    });
    invForhandsLager.addTo(map);
  }
  map.on('popupclose', () => { if (invForhandsKalla === 'popup') invForhandsvisa(null); });
  // Klick på en inventering på kartan: välj samma ID i rutan Senaste ID överst till vänster.
  function invVisaIRuta(p) {
    if (!invLage || !p || !p.id) return;
    const R = Engine.findRoad(String(p.vag || '').split('/')[0].trim());
    if (R && R.name !== invRoad) invSetRoad(R.name);
    invRecentSel = p.invGroup ? 'g:' + p.invGroup.uid : 'p:' + p.id;
    invRecentRita();
    if (window.BasSlope && R) {
      BasSlope.auto(R.name, invKartVal?.id === invRecentSel ? [invKartVal.work] : invPunktArbeten(p));
      invRitaKarta();
    }
    const box = $('invRecent');
    if (box) { box.classList.remove('vald'); void box.offsetWidth; box.classList.add('vald'); }
  }
  // Arbetena i ett ID beskurna till en ny start/slut (samma regel som när ID:t justeras)
  function invPunktArbeten(p) {
    const stored = Array.isArray(p && p.invRanges) ? p.invRanges : [];
    const valid = stored.filter(x => x && x.type && x.a != null && x.b != null && String(x.a).trim() !== '' && String(x.b).trim() !== ''
      && Number.isFinite(+x.a) && Number.isFinite(+x.b))
      .map(x => ({ ...x, a: Math.min(+x.a, +x.b), b: Math.max(+x.a, +x.b), side: invSideNorm(x.side) || 'Båda' }));
    if (valid.length) return invSlaIhopArbeten(valid);
    const m = numM(p && p.med) ?? 0, t = numM(p && p.till) ?? m;
    const saved = invDetaljer(p);
    if (saved.length) return invSlaIhopArbeten(saved);
    return invSlaIhopArbeten((arbeteLista(p).length ? arbeteLista(p) : ['Utan arbete'])
      .map(type => ({ type, a: Math.min(m, t), b: Math.max(m, t), side: invSideNorm(p && p.sida) || 'Båda' })));
  }
  function invRecentPreview(item, detailsEl) {
    const R = Engine.findRoad(invRoad), ranges = item.kind === 'group' ? item.g.ranges : invPunktArbeten(item.p);
    if (!R || !detailsEl || !ranges.length) { invForhandsvisa(null); return; }
    const edited = ranges.map((d, j) => {
      const aText = detailsEl.querySelector(`[data-range-a="${j}"]`)?.value || '';
      const bText = detailsEl.querySelector(`[data-range-b="${j}"]`)?.value || '';
      const a = numM(aText), b = numM(bText);
      if (!/^\d[\d\s]*$/.test(aText.trim()) || !/^\d[\d\s]*$/.test(bText.trim()) || a == null || b == null || a > R.lm || b > R.lm) return null;
      return { ...d, a: Math.min(a, b), b: Math.max(a, b) };
    });
    if (edited.some(x => !x)) { invForhandsvisa(null); return; }
    if (edited.every((x, i) => x.a === ranges[i].a && x.b === ranges[i].b)) { invForhandsvisa(null); return; }
    invForhandsvisa(R, edited, 'ruta');
  }
  async function invSparaKarta(p, popupEl) {
    if (!p || !p.id) return toast('Det här ID:t saknar ett sparat ID-nummer');
    const R = p && Engine.findRoad(String(p.vag || '').split('/')[0].trim());
    if (!R || !popupEl) return toast('Vägen eller ID:t kunde inte läsas');
    const source = invPunktArbeten(p);
    const edited = source.map((d, j) => ({ d, a: popupEl.querySelector(`[data-range-a="${j}"]`)?.value || '', b: invPiece(d.type) ? popupEl.querySelector(`[data-range-a="${j}"]`)?.value : popupEl.querySelector(`[data-range-b="${j}"]`)?.value || '' }));
    if (edited.some(x => !/^\d[\d\s]*$/.test(x.a.trim()) || !/^\d[\d\s]*$/.test(x.b.trim()))) return toast('Ange start och stopp som hela MED-meter');
    if (edited.some(x => numM(x.a) > R.lm || numM(x.b) > R.lm)) return toast(`MED-sektionen kan inte överstiga ${fmtM(R.lm)}`);
    const rows = edited.map(x => {
      const a = numM(x.a), b = numM(x.b);
      return a == null || b == null ? null : { ...x.d, a: Math.min(a, b), b: Math.max(a, b) };
    });
    if (rows.some(x => !x)) return toast('Ange start och stopp för varje arbete');
    const button = popupEl.querySelector('[data-save-id]') || $('invRecentApply');
    if (button.disabled) return;
    button.disabled = true;
    try {
      if (await invWritePoint(p, rows)) { map.closePopup(); toast('Sektionerna är uppdaterade · sparat lokalt'); }
    } catch (e) { toast('Kunde inte spara sektionerna. ' + e.message, 5000); }
    finally { if (button.isConnected && popupEl.querySelector('[data-range-a]')) button.disabled = false; }
  }
  function invFields(p, rows) {
    if (!rows.length) return { status: 'Avförd' };
    const lo = Math.min(...rows.map(x => x.a)), hi = Math.max(...rows.map(x => x.b));
    const re = /^(.+?)\s+·\s+([\d\s]+)\s*m\s*→\s*([\d\s]+)\s*m\s*·\s*(Vänster|Höger|Båda)$/i;
    const notes = String(p.vad || '').split(/\r?\n/).filter(line => line.trim() && !re.test(line.trim()));
    const vad = [...notes, ...rows.map(x => `${x.type} · ${fmtM(x.a)} → ${fmtM(x.b)} · ${invSidaTxt(x.side)}`)].join('\n');
    const sides = [...new Set(rows.map(r => r.side))];
    const fields = { med: String(lo), till: hi > lo ? String(hi) : '', vad, sida: sides.length === 1 ? sides[0] : 'Båda' };
    if (!rows.some(r => r.type === 'Utan arbete')) fields.forslag = [...new Set(rows.map(r => r.type))].join(' · ');
    return Object.fromEntries(Object.entries(fields).filter(([k, v]) => String(p[k] ?? '') !== v));
  }
  const invFingerprint = rows => JSON.stringify(rows.map(r => [r.type, r.side, r.a, r.b]));
  async function invWritePoint(p, rows, removed) {
    const id = Ark.resolveId(p.id);
    const current = invLista().find(x => String(x.id) === String(id) && Status.inventering(x.status));
    if (!current || invFingerprint(invPunktArbeten(current)) !== invFingerprint(invPunktArbeten(p))) {
      invRefresh(); toast('ID:t har ändrats. Kontrollera sträckorna igen.'); return false;
    }
    const falt = invFields(current, invSlaIhopArbeten(rows));
    if (!Object.keys(falt).length) { toast('Sektionerna är oförändrade'); return false; }
    await Ark.queue.put({ uid: crypto.randomUUID(), typ: 'andra', created: Date.now(), id, falt, invRemove: removed ? { work: removed, road: current.vag } : null, wms: [], tumme: null });
    invForhandsvisa(null); invRefresh(); invSchedule(0);
    return true;
  }
  const invRemoveButton = (work, i) => `<button type="button" class="inv-remove" data-remove-range="${i}" aria-label="Ta bort ${escI(work.type)}, ${escI(invSidaTxt(work.side))}, ${fmtM(work.a)}–${fmtM(work.b)}">×</button>`;
  function invBindRemove(el, group, p, nr) {
    const works = group ? group.ranges : invPunktArbeten(p);
    const version = invFingerprint(works);
    el.querySelectorAll('[data-remove-range]').forEach(button => button.onclick = async ev => {
      ev.stopPropagation();
      const index = +button.dataset.removeRange, work = works[index];
      if (!work || button.disabled || !$('fraga').classList.contains('hidden')) return;
      button.disabled = true;
      try {
        const last = works.length === 1;
        const message = `Ta bort ${work.type} (${invSidaTxt(work.side)}), MED ${fmtM(work.a)}–${fmtM(work.b)}, från ID ${nr}?`;
        if (!await fraga(message + (last ? ' Det är sista sträckan. Hela ID:t försvinner ur inventeringen.' : ' Övriga sträckor ligger kvar.'))) return;
        const keep = works.filter((_, i) => i !== index);
        if (group) {
          const state = invRoadState(group.road);
          if (!state.groups.includes(group) || invBusy.has(group.uid) || version !== invFingerprint(group.ranges)) {
            invRefresh(); toast('ID:t har ändrats. Kontrollera sträckorna igen.'); return;
          }
          if (last) state.groups = state.groups.filter(g => g !== group);
          else {
            group.ranges = keep; group.a = Math.min(...keep.map(x => x.a)); group.b = Math.max(...keep.map(x => x.b));
          }
          if (state.lastEnd === work.to || state.lastEnd === work.b) {
            const remaining = keep.at(-1) || state.groups.at(-1)?.ranges.at(-1);
            state.lastEnd = remaining?.to ?? remaining?.b ?? null;
          }
          state.extraNotices = (state.extraNotices || []).filter(x => x.type !== work.type || x.side !== work.side || x.a !== work.a || x.b !== work.b);
          invSaveWork(); invForhandsvisa(null); invRefresh(); invSchedule();
        } else if (!await invWritePoint(p, keep, work)) return;
        if (invFocus && (group ? invFocus.uid === group.uid : invHighlighted(p))) {
          invFocus = last ? null : { ...invFocus, a: Math.min(...keep.map(x => x.a)), b: Math.max(...keep.map(x => x.b)), types: keep.map(x => x.type) };
          invReveal = invFocus;
        }
        clearTimeout(gvInvToastTimer); $('gvInvToast').classList.add('hidden');
        toast(last ? 'ID ' + nr + ' borttaget ur inventeringen' : work.type + ' borttagen · övriga sträckor finns kvar');
      } catch (e) { toast('Kunde inte ta bort sträckan. ' + e.message, 5000); }
      finally { button.disabled = false; }
    });
  }
  // En kollega kan ha arbetat på samma ID under tiden enheten var offline.
  // Tillämpa bara krysset på exakt samma sträcka i den färska raden.

  // En analys kan vara öppen medan lokalt ID byts mot kö-ID eller ID i arket.
  const invSlopeIds = new Map();
  function invSlopeContext(road, group, point, rows, w) {
    const uid=group?.uid, initial=point?.id;
    const connection=Ark.conn();
    return {road,w,rows,add:async parts=>{
      if(Ark.conn()?.url!==connection?.url||Ark.conn()?.key!==connection?.key)throw Error('Anslutningen har ändrats. Öppna ID:t igen.');
      const currentGroup=uid&&invRoadState(road).groups.find(x=>x.uid===uid);
      const id=Ark.resolveId(uid?(invSlopeIds.get(uid)??Ark.localId(uid)):initial);
      if(uid&&invBusy.has(uid))throw Error('ID:t håller på att sparas. Försök igen om en stund.');
      const p=!currentGroup&&invLista().find(x=>String(x.id)===String(id)&&Status.inventering(x.status)&&String(x.vag).split('/')[0]===road);
      if(!currentGroup&&!p)throw Error('ID:t har flyttats eller tagits bort. Välj det igen.');
      const current=currentGroup?currentGroup.ranges:invPunktArbeten(p);
      const extra=BasSlope.addition(current,w,parts);
      if(typeof document!=='undefined'&&document.querySelectorAll){
        const changed=[...document.querySelectorAll('#invRecentDetails input,#gvInvQueue input')].some(el=>el.value!==el.defaultValue);
        if(changed)throw Error('Spara dina pågående sektionsändringar innan du lägger till hylla.');
      }
      if(!extra.length)throw Error('Hylla finns redan på den valda sträckan.');
      const combined=invSlaIhopArbeten([...current,...extra]);
      if(currentGroup){
        currentGroup.ranges=combined;
        if(!invSaveWork()){currentGroup.ranges=current;throw Error('Lagringen är full. Hyllan kunde inte sparas.')}
        invRecentSel='g:'+uid;
      }else{
        await Ark.queue.put({uid:crypto.randomUUID(),typ:'andra',id,created:Date.now(),falt:invFields(p,combined),
          invShelf:{road,acceptedName:extra[0].type,work:{type:w.type,a:w.a,b:w.b,side:w.side},parts},wms:[],tumme:null});
        invRecentSel='p:'+Ark.resolveId(id);
      }
      invFocus=invReveal={road,a:w.a,b:w.b,types:combined.map(r=>r.type),uid:currentGroup?.uid};
      invRefresh();invSchedule(0);
      toast('Hylla tillagd · '+fmtM(extra.reduce((n,r)=>n+r.b-r.a,0))+' · sparad lokalt',4000);
    }};
  }
  Ark.checkShelf=function(p,request){
    if(!p||!Status.inventering(p.status)||String(p.vag).split('/')[0]!==request.road)return null;
    const rows=invPunktArbeten(p), w=request.work;
    if(!rows.some(x=>x.a===w.a&&x.b===w.b&&x.side===w.side&&invRangeWorkKey(x)===invRangeWorkKey(w)))return null;
    const extra=BasSlope.addition(rows,w,request.parts,request.acceptedName);
    return extra.length?invFields(p,invSlaIhopArbeten([...rows,...extra])):null;
  };
  function invSlopeDraw(layer,p,works){
    const road=String(p.vag).split('/')[0],lanes=invRangeLanes(works),seen=new Set();
    for(const w of works.filter(BasSlope.rail)){
      const ctx=invSlopeContext(road,p.invGroup,p,invPunktArbeten(p),w);
      BasSlope.draw(layer,ctx,(side,m)=>{
        let max=0;
        works.forEach((v,i)=>{
          if(v.a<=m&&v.b>=m&&(v.side===side||v.side==='Båda'))max=Math.max(max,Number(lanes[i]?.[side]??lanes[i])||0);
        });
        return 5*(max+2);
      },seen);
    }
  }

  Ark.checkRemoval = function (p, deletion) {
    if (!p || String(p.vag) !== String(deletion.road) || !Status.inventering(p.status)) return null;
    const rows = invPunktArbeten(p);
    const i = rows.findIndex(r => invFingerprint([r]) === invFingerprint([deletion.work]));
    if (i < 0) return null;
    return invFields(p, rows.filter((_, n) => n !== i));
  };
  window.addEventListener('ark-changed', () => toast('Sträckan hade redan ändrats i arket. Kontrollera ID:t igen.', 6500));
  async function applyInvLager() {
    const kor = ++invKorning;
    const buttons = [$('lgInvLager'), $('lgInvPunkter')];
    buttons.forEach(b => b.removeAttribute('data-loading'));
    invRitaKarta();
    if (LAGER.inv !== 'pa' || (pfLista && !pfGammal) || !Ark.conn() || !navigator.onLine) return;
    let rows;
    buttons.forEach(b => b.setAttribute('data-loading', ''));
    try { rows = await Ark.lista(); } catch { return; }
    finally { if (kor === invKorning) buttons.forEach(b => b.removeAttribute('data-loading')); }
    if (kor !== invKorning) return;
    pfLista = rows; pfGammal = false; if (listCache) listCache = Ark.project(rows);
    invRitaKarta(); invSum(); renderGvInvWork();
    if (pfOppen()) renderInvLager();
  }
  function invRitaKarta() {
    invClearWorkText(invLayer); invLayer.clearLayers(); invKartLinjer.clear(); invPts = [];
    if (!invReady || LAGER.inv !== 'pa') { invKartVal = null; map.removeLayer(invLayer); return; }
    invLayer.addTo(map);
    const rows = [...invLista(), ...invLocalPoints()];
    invNrRakna(rows);
    for (const p of invPunkter(rows)) {
      const R = p.vag && Engine.findRoad(String(p.vag).split('/')[0].trim()), m = numM(p.med);
      if (!R || m == null) continue;
      const t = numM(p.till), pr = prioAv(p.prio), i = invPts.push(p) - 1, nr = invNr.get(p) || '–';
      const parts = invPunktArbeten(p);
      const visibleParts = parts.filter(x => !invAvArb.has(x.type) || (invHighlighted(p) && invReveal.types.includes(x.type)));
      if (!visibleParts.length) { invPts.pop(); continue; }
      const f = invArbFarg(visibleParts[0] && visibleParts[0].type);
      const id = p.invGroup ? 'g:' + p.invGroup.uid : 'p:' + p.id;
      const vidOppning = ev => {
        const el = ev.popup.getElement();
        const val = invKartVal?.id === id ? invKartVal : null;
        const pos = val ? parts.findIndex(work => invFingerprint([work]) === val.workKey) : -1;
        if (pos >= 0) {
          const row = el.querySelector(`[data-range-a="${pos}"]`).closest('.inv-map-range');
          row.classList.add('inv-work-selected');
          row.querySelector('small').textContent = 'Vald linje · ' + invSidaTxt(val.side);
          el.querySelector('.inv-map-popup > b').after(row);
          window.BasSlope?.attach(row, invSlopeContext(R.name, p.invGroup, p, parts, parts[pos]), val.side);
        }
        el.querySelector('[data-save-id]')?.addEventListener('click', () => invSparaKarta(p, el));
        el.querySelector('[data-open-id]')?.addEventListener('click', () => openPoint(p));
        // Ändringar i rutan syns direkt som en streckad sträcka på kartan
        el.querySelectorAll('[data-range-a], [data-range-b]').forEach(inp => inp.addEventListener('input', () => {
          const R2 = Engine.findRoad(String(p.vag || '').split('/')[0].trim());
          invForhandsvisa(R2, parts.map((d, j) => ({ ...d, a: numM(el.querySelector(`[data-range-a="${j}"]`)?.value), b: numM(el.querySelector(`[data-range-b="${j}"]`)?.value) })), 'popup');
        }));
        invVisaIRuta(p);
      };
      const pop = () => `<div class="inv-map-popup"><b>ID ${nr} · Väg ${escI(p.vag)}${pr ? ` · <span style="color:${pr.f}">${pr.n}</span>` : ''}</b>`
        + parts.map((d, j) => `<div class="inv-map-range"><b>${escI(d.type)}</b><small>${escI(invSidaTxt(d.side))}</small><label>Start MED<input data-range-a="${j}" inputmode="numeric" value="${d.a}"></label><label ${invPiece(d.type) ? "hidden" : ""}>Slut MED<input data-range-b="${j}" inputmode="numeric" value="${d.b}"></label></div>`).join('')
        + `<button type="button" class="inv-map-save" data-save-id="${i}" data-save-label="Spara sektioner">Spara sektioner</button><button type="button" class="link inv-map-open" data-open-id="${i}">Öppna hela inventeringen ›</button></div>`;
      const segments = visibleParts.filter(part => part.b - part.a >= 1), lanes = invRangeLanes(segments);
      const q = Engine.pointAt(R, Math.min(m, R.lm), 'med');
      if (q) {
        const sideCounts = { Vä: 0, Hö: 0 }, sideLanes = { Vä: -1, Hö: -1 };
        for (const [j, part] of segments.entries()) {
          const side = invSideNorm(part && part.side), sides = side === 'Båda' ? ['Vä', 'Hö'] : side ? [side] : [];
          for (const s of sides) {
            const lane = lanes[j] && typeof lanes[j] === 'object' ? (lanes[j][s] ?? 0) : (Number(lanes[j]) || 0);
            sideCounts[s]++; sideLanes[s] = Math.max(sideLanes[s], lane);
          }
        }
        const labelSide = sideCounts.Hö > sideCounts.Vä || (sideCounts.Hö === sideCounts.Vä && sideLanes.Hö > sideLanes.Vä) ? 'Hö' : 'Vä';
        const ranges = segments.map(part => ({ a: Number(part.a), b: Number(part.b) })).filter(x => Number.isFinite(x.a) && Number.isFinite(x.b));
        const firstMed = ranges.length ? Math.min(...ranges.map(x => Math.min(x.a, x.b))) : m;
        const lastMed = ranges.length ? Math.max(...ranges.map(x => Math.max(x.a, x.b))) : (t ?? m);
        const idMed = Math.max(0, Math.min(R.lm, (firstMed + lastMed) / 2));
        const from = Math.max(0, idMed - 12), to = Math.min(R.lm, idMed + 12);
        // Förankra vid yttersta arbetet och håll skylten på läsbart avstånd i skärmpixlar även vid utzoomning.
        const mid = Engine.pointAt(R, idMed, 'med') || q;
        const start = Engine.pointAt(R, from, 'med') || mid, end = Engine.pointAt(R, to, 'med') || mid;
        const dx = end.E - start.E, dy = end.N - start.N, len = Math.hypot(dx, dy);
        const k = labelSide === 'Vä' ? 1 : -1;
        const nx = len ? -dy * k / len : 1, ny = len ? dx * k / len : 0;
        const dist = 5 * (1 + sideLanes[labelSide]), sx = nx * 38, sy = -ny * 38;
        const labelPos = Sweref.toWgs(mid.E + nx * dist, mid.N + ny * dist);
        const ring = pr ? ` style="border-color:${pr.f}"` : '';
        const leader = `<i aria-hidden="true" style="transform:rotate(${Math.atan2(-sy, -sx)}rad)"></i>`;
        const title = `Inventerings-ID ${nr} · Väg ${R.name} · MED ${firstMed}–${lastMed} m`;
        const icon = L.divIcon({ className: 'inv-map-id-icon', iconSize: [36, 36], iconAnchor: [18 - sx, 18 - sy], popupAnchor: [sx, sy - 20], html: `${leader}<span${ring} aria-label="${title}">${nr}</span>` });
        bindInventory(L.marker(labelPos, { icon, zIndexOffset: 800, title }).addTo(invLayer));
      }
      for (const [partIndex, part] of segments.entries()) {
        const partSegments = invOffsetSegments(R, part.a, part.b, part.side, 5, lanes[partIndex]);
        const workKey = invFingerprint([part]), workSide = invSideNorm(part.side);
        const drawnSides = workSide === 'Båda' && partSegments.length === 2 ? ['Vä', 'Hö'] : [workSide];
        for (const [j, seg] of partSegments.entries()) {
          const side = drawnSides[j], key = JSON.stringify([id, workKey, side]);
          const color = invArbFarg(part.type);
          const edge = L.polyline(seg, { renderer: invKartLinjerRenderer, ...invLinjekant, ...(invKartVal?.key === key ? invLinjekantVald : {}) }).addTo(invLayer);
          invKartLinjer.set(key, edge);
          bindInventory(L.polyline(seg, { renderer: invKartLinjerRenderer, color, weight: 7, lineCap: 'round', bubblingMouseEvents: false }).addTo(invLayer), { key, id, work: part, workKey, side });
        }
        if (partSegments.length) invAddWorkLabel(map, invLayer, partSegments[0], part.type);
      }
      for (const part of visibleParts.filter(x => invPiece(x.type))) {
        const pos = Engine.pointAt(R, part.a, 'med');
        if (pos) bindInventory(L.circleMarker(Sweref.toWgs(pos.E,pos.N), {radius:7,color:'#fff',weight:2,fillColor:invArbFarg(part.type),fillOpacity:1,bubblingMouseEvents:false}).addTo(invLayer));
      }
      if (!segments.length && q && !visibleParts.some(x=>invPiece(x.type))) L.circleMarker(Sweref.toWgs(q.E, q.N), { radius: 5, color: '#fff', weight: 2, fillColor: f, fillOpacity: 1, interactive: false }).addTo(invLayer);
      if(window.BasSlope&&invLage&&!routePlanner?.picking()&&invRecentSel===id)invSlopeDraw(invLayer,p,visibleParts);
      function bindInventory(layer, val) {
        if (routePlanner?.picking() && q) {
          layer.on('click', () => routePlanner.add(...Sweref.toWgs(q.E, q.N), `ID ${nr} · Väg ${R.name} · MED ${fmtM(m)}`, p.id));
          return;
        }
        layer.on('click', () => invValjKartlinje(val));
        if (invLage) layer.on('click', () => invVisaIRuta(p));
        else if (p.invGroup || Ark.provisional(p.id)) {
          layer.on('click', () => { satInvLage(true); gubbe(false); invVisaIRuta(p); });
        } else layer.bindPopup(pop, { ...popPan(), minWidth: 250, maxWidth: 320 }).on('popupopen', vidOppning);
      }
    }
    if (invKartVal && !invKartLinjer.has(invKartVal.key)) invKartVal = null;
    invUpdateWorkText(map);
  }
  function renderLayers() {
    renderKartaDo();
    chips('lgRoads', [['nummer', 'Vägnummer'], ['slitlager', 'Belagd/grus'], ['av', 'Av']], LAGER.vagar, v => { LAGER.vagar = v; renderLayers(); applyRoads(); });
    chips('lgDo', [['pa', 'Visa'], ['av', 'Dölj']], LAGER.granser, v => { LAGER.granser = v; Ark.LS.set('lgGranser', v); renderLayers(); applyGranser(); });
    chips('lgBg', [['ren', 'Ren'], ['topo', 'Terräng'], ['osm', 'Detaljerad']].map(([v, label]) =>
      [v, `<i class="bg-mini ${v}" aria-hidden="true"></i><span>${label}</span>`]), bakgrund, v => { setBakgrund(v); renderLayers(); });
    renderInvLager();
  }
  // Kartrutan (knappnålen): flikarna Punkter och Kartlager
  let kartFlik = 'lager';
  function visaFlik(f) {
    const byterFlik = kartFlik !== f;
    kartFlik = f;
    const sheet = $('sheetPunkter');
    $('kartFlikar').querySelectorAll('button').forEach(b => {
      b.classList.toggle('sel', b.dataset.f === f);
      b.setAttribute('aria-pressed', String(b.dataset.f === f));
    });
    $('flikPunkter').classList.toggle('hidden', f !== 'punkter'); $('flikLager').classList.toggle('hidden', f !== 'lager');
    if (byterFlik) sheet.querySelector('.sheet-body').scrollTop = 0;
    if (f === 'lager') { renderLayers(); renderLegend(); } else renderPunktfilter();
  }
  $('kartFlikar').querySelectorAll('button').forEach(b => b.onclick = () => visaFlik(b.dataset.f));
  // Knappnålen öppnar listan med punkterna: visa/dölj, inventeringsläge, driftområde, status och arbete
  const pfOppen = () => !$('sheetPunkter').classList.contains('hidden');
  async function oppnaPunkter() {
    const hamta = (!pfLista || pfGammal) && Ark.conn() && !pfHamtar;
    if (hamta) pfHamtar = true;
    $('sheetPunkter').classList.remove('hidden'); visaFlik(kartFlik);
    if (!hamta) return;
    try { pfLista = await Ark.lista(); pfGammal = false; invNrRakna(pfLista); renderInvLager(); }
    catch (e) {}
    finally { pfHamtar = false; renderPunktfilter(); }
  }
  // ---------- Punktfiltret i Kartlager: driftområde, status och arbetsträdet ----------
  let pfLista = null, pfGammal = false, pfHamtar = false;
  const oppna = new Set();   // utfällda grenar i arbetsträdet
  const kodSort = (a, b) => { const x = parseFloat(a.k.slice(2)), y = parseFloat(b.k.slice(2));
    return (isNaN(x) ? 1e9 : x) - (isNaN(y) ? 1e9 : y) || a.namn.localeCompare(b.namn, 'sv'); };
  function pfTrad(lista) {
    const rot = { k: 'rot', barn: new Map() };
    for (const p of lista) {
      const [h, g, b] = SBV.plats(p.konto);
      let nod = rot;
      for (const [k, namn] of [['h:' + h.k, h.namn]].concat(g ? [['g:' + g.k, g.namn]] : [], [['b:' + b.k, b.namn]])) {
        if (!nod.barn.has(k)) nod.barn.set(k, { k, namn, n: 0, barn: new Map(), far: nod });
        nod = nod.barn.get(k); nod.n++;
      }
    }
    return rot;
  }
  const dold = n => { for (let x = n; x && x.k !== 'rot'; x = x.far) if (PF.av[x.k]) return true; return false; };
  const blad = n => n.barn.size ? [...n.barn.values()].flatMap(blad) : [n];
  function lage(n) {   // 'pa' | 'av' | 'del'
    if (dold(n)) return 'av';
    const b = blad(n), syns = b.filter(x => !dold(x)).length;
    return syns === b.length ? 'pa' : syns ? 'del' : 'av';
  }
  function pfVaxla(n) {
    const rensa = x => x.barn.forEach(c => { delete PF.av[c.k]; rensa(c); });
    if (lage(n) !== 'av') { PF.av[n.k] = true; rensa(n); }
    else {
      delete PF.av[n.k]; rensa(n);
      // ligger grenen under en släckt förälder tänds föräldern, men bara den här grenen syns under den
      const kedja = []; for (let x = n; x.far && x.far.k !== 'rot'; x = x.far) kedja.push(x);
      for (let i = kedja.length - 1; i >= 0; i--) {
        const x = kedja[i], f = x.far;
        if (PF.av[f.k]) { delete PF.av[f.k]; f.barn.forEach(c => { if (c !== x) PF.av[c.k] = true; }); }
      }
      // var alla blad släckta ett och ett tänds hela grenen
      blad(n).forEach(b => delete PF.av[b.k]);
    }
    sparaPF();
  }
  let pfTimer = 0;
  const pfUppdatera = () => {   // ändrar man filtret vill man se punkterna
    if (!invLage && LAGER.punkter === 'av') setPunkter('pa');
    renderPunktfilter(); clearTimeout(pfTimer); pfTimer = setTimeout(() => { applyPoints(true); if (invLage) applyInvLager(); }, 250);
  };
  let pfVisade = null;   // antal punkter som syns just nu
  function renderPunktfilter() {
    const pa = LAGER.punkter !== 'av';
    $('lgPa').classList.toggle('pa', pa);
    $('lgPa').setAttribute('aria-pressed', String(pa));
    const punktNamn = invLage ? 'Vanliga punkter' : 'Punkter på kartan';
    $('lgPa').innerHTML = `<span class="pa-txt"><b>${punktNamn}</b></span>${pa && pfVisade != null ? `<small class="lg-antal">${pfVisade} visas</small>` : ''}<span class="pa-sw" aria-hidden="true"><i></i></span>`;
    $('lgPa').onclick = async () => { setPunkter(pa ? 'av' : 'pa'); renderPunktfilter(); await applyPoints(true); renderPunktfilter(); };
    $('lgInv').innerHTML = `<b>${invLage ? 'Avsluta inventering' : 'Starta inventering'}</b><i aria-hidden="true">›</i>`;
    const lista = pfLista || listCache || [];
    const st = $('lgPStatus');
    $('lgPStatusKort').classList.toggle('hidden', invLage);
    if (!invLage) {
      const ant = {};
      lista.forEach(p => { if (lageOk(p) && (PF.do === 'alla' || doAv(p) === PF.do)) { const n = Status.norm(p.status); ant[n] = (ant[n] || 0) + 1; } });
      st.innerHTML = Status.namn.filter(x => x !== 'Inventering' && x !== 'Avförd').map(x => `<button type="button" data-v="${esc(x)}" class="${PF.status[x] ? 'sel' : ''}" aria-pressed="${!!PF.status[x]}"><i class="st" style="background:${Status.farg(x)}" aria-hidden="true"></i>${esc(x)}${ant[x] ? `<small>${ant[x]}</small>` : ''}</button>`).join('');
      st.querySelectorAll('button').forEach(b => b.onclick = () => { PF.status[b.dataset.v] = !PF.status[b.dataset.v]; sparaPF(); pfUppdatera(); });
    }
    const rot = pfTrad(lista.filter(p => pfVisa(p, true)));
    const rad = (n, niva) => {
      const l = lage(n), barn = [...n.barn.values()].sort(kodSort), ihop = barn.length === 1 && !barn[0].barn.size && barn[0].namn.startsWith(n.namn.split(' ')[0]);
      const kan = barn.length > 0 && !ihop, ut = kan && oppna.has(n.k);
      return `<div class="tr-rad tr-${niva}"><button class="tr-chk ${l}" data-k="${esc(n.k)}" aria-label="Visa ${esc(n.namn)}" aria-pressed="${l === 'del' ? 'mixed' : l === 'pa'}"></button>`
        + `<button class="tr-namn" data-u="${kan ? esc(n.k) : ''}" ${kan ? `aria-expanded="${ut}"` : ''}>${kan ? `<i class="tr-pil${ut ? ' ut' : ''}" aria-hidden="true">›</i>` : '<i class="tr-pil tom"></i>'}<span>${esc(n.namn)}</span></button><span class="tr-n">${n.n}</span></div>`
        + (ut ? barn.map(c => rad(c, niva + 1)).join('') : '');
    };
    const topp = [...rot.barn.values()].sort(kodSort);
    $('lgPArbete').innerHTML = topp.length ? topp.map(n => rad(n, 1)).join('') : pfHamtar ? '<p class="hint bas-loading" role="status">Hämtar punkter …</p>'
      : `<p class="hint">${pfLista || listCache ? 'Inga punkter med det här urvalet.' : Ark.conn() ? 'Kunde inte hämta punkter.' : 'Koppla appen till listan för att visa arbeten.'}</p>`;
    const hitta = k => { const leta = n => n.k === k ? n : [...n.barn.values()].map(leta).find(Boolean); return leta(rot); };
    $('lgPArbete').querySelectorAll('.tr-chk').forEach(b => b.onclick = () => { const n = hitta(b.dataset.k); if (n) { pfVaxla(n); pfUppdatera(); } });
    $('lgPArbete').querySelectorAll('.tr-namn').forEach(b => b.onclick = () => {
      const k = b.dataset.u; if (!k) return b.previousElementSibling.click();
      oppna.has(k) ? oppna.delete(k) : oppna.add(k); renderPunktfilter();
    });
  }
  $('lgArbAlla').onclick = () => { PF.av = {}; sparaPF(); pfUppdatera(); };
  $('lgArbInga').onclick = () => { pfTrad((pfLista || listCache || []).filter(p => pfVisa(p, true))).barn.forEach(n => PF.av[n.k] = true); sparaPF(); pfUppdatera(); };
  // Inventeringsläge: på och av i Kartlager, och med krysset i den lila raden överst
  async function satInvLage(on) {
    if (on === invLage || invAvslutar) return;
    const leaving = !on && invLage;
    if (leaving) invAvslutar = true;
    try {
      if (on && !invRoad && curName) invSetRoad(curName);
      if (leaving && invRoad && invRoadState(invRoad).active) invStopAtCurrent(false, true);
      invLage = on; Ark.LS.set('invLage', on);
      if (on) {
        Ark.LS.set('lgPunkterBeforeInv', LAGER.punkter); setPunkter('av');
        LAGER.inv = 'pa'; Ark.LS.set('lgInvLager', 'pa'); pfGammal = true;
      }
      else if (leaving) setPunkter(Ark.LS.get('lgPunkterBeforeInv', 'av') === 'pa' ? 'pa' : 'av');
      document.body.classList.toggle('inv-lage', on);
      gubbe(on);
      $('invBar').classList.toggle('hidden', !on);
      if (leaving) { invRecentRita(); invForhandsvisa(null); }
      invBarRita(); invMenuRita(); renderGvInvWork();
      nyKnappText();
      if (on) $('sheetPunkter').classList.add('hidden');
      toast(on ? 'Inventering på – släpp gubben på vägen du ska inventera.'
        : invCount() ? 'Inventeringen avslutad · väntar på synk' : 'Inventeringen avslutad', 3500);
      renderLayers(); if (pfOppen()) renderPunktfilter();
      if (listCache && !$('sheetList').classList.contains('hidden')) { listDo = myDo(); renderDoChips(); renderRoads(); showStep(1); }
      if (Ark.conn()) void applyPoints(true).catch(e => console.warn('Punkterna uppdateras i bakgrunden', e));
      void applyInvLager().catch(e => console.warn('Inventeringslagret uppdateras i bakgrunden', e));
      if (leaving) { invShowLast(); invSchedule(0); }
    } finally {
      if (leaving) invAvslutar = false;
    }
  }
  // Raden överst i inventeringsläget: antal ID och meter på vägen man är på
  function invSum() {
    if (!invLage) return;
    const vag = invRoad || null;
    const inv = [...invLista(), ...invLocalPoints()].filter(p => Status.inventering(p.status) && (!vag || String(p.vag || '').split('/')[0] === vag));
    const pending = inv.filter(p => p.localState).length;
    $('invSum').textContent = vag ? 'Väg ' + vag + ' · ' + inv.length + ' ID' +
      (pending ? ' · ' + pending + ' ' + invLocalStatus() : inv.length ? ' · i arket' : '') : 'Släpp gubben på vägen du ska inventera';
    invRecentRita();
  }
  function invBarRita() {
    invSum();
  }
  function invMenuRita() {
    const b = $('moreInventory'); if (!b) return;
    b.classList.toggle('on', invLage);
    b.setAttribute('aria-pressed', String(invLage));
    b.innerHTML = invLage
      ? `<b>Avsluta inventering</b><small>På${invRoad ? ` · väg ${escI(invRoad)}` : ' · inväntar vald plats'}</small>`
      : '<b>Inventeringsläge</b><small>Starta fokuserad inventering i Gatuvy</small>';
  }
  function invSetRoad(name) {
    const R = Engine.findRoad(String(name || '').trim().replace(/^väg\s*/i, ''));
    const next = R ? R.name : '';
    if (next === invRoad) return;
    if (invRoad && invRoadState(invRoad).active) invStopAtCurrent(false, true);
    invRoad = next; invSaveWork(); invBarRita(); invMenuRita(); renderGvInvWork();
  }
  $('lgInv').onclick = () => satInvLage(!invLage);
  $('invBarAv').onclick = () => satInvLage(false);
  document.body.classList.toggle('inv-lage', invLage); $('invBar').classList.toggle('hidden', !invLage);
  // listCache and IKON_PLUS are declared further down. Wait until the script has
  // finished its declarations before rendering these initial inventory controls.
  setTimeout(() => { invBarRita(); invMenuRita(); if (invLage) { nyKnappText(); gubbe(true); } }, 0);
  applyRoads(); applyGranser(); renderLayers();

  // Punkter från listan på kartan (position räknas fram från väg + MED), filtrerade på driftområde
  // Inventerings-ID: per väg i MED-ordning (1 = lägst MED), räknas om automatiskt
  const invNr = new Map();
  function invNrRakna(lista) {
    invNr.clear();
    const per = {};
    const rows = lista || [];
    const all = rows.some(p => p.invGroup) ? rows : [...rows, ...invLocalPoints()];
    all.filter(p => Status.inventering(p.status)).forEach(p => { const v = String(p.vag || '').split('/')[0]; (per[v] = per[v] || []).push(p); });
    Object.values(per).forEach(l => l.sort((a, b) => (medOf(a.med) ?? 1e9) - (medOf(b.med) ?? 1e9) || (medOf(a.till) ?? 0) - (medOf(b.till) ?? 0) || String(a.sida).localeCompare(String(b.sida)) || String(a.id).localeCompare(String(b.id)))
      .forEach((p, i) => { invNr.set(p, i + 1); if (p.invGroup) invNr.set(p.invGroup, i + 1); }));
  }
  let mapPoints = [];
  // Punkterna från listan: ●-knappen på kartan tänder och släcker, Kartlager väljer Mitt område eller Alla områden.
  function setPunkter(v) {
    LAGER.punkter = v; Ark.LS.set('lgPunkter', v);
    $('btnPoints').classList.toggle('on', v !== 'av');
  }
  $('btnPoints').classList.toggle('on', LAGER.punkter !== 'av');
  $('btnPoints').onclick = () => oppnaPunkter();
  // Popupen ska inte hamna under rutan överst eller knapparna till höger
  const popPan = () => {
    const h = $('hud').getBoundingClientRect(), m = map.getContainer().getBoundingClientRect();
    return { autoPanPaddingTopLeft: L.point(12, Math.max(12, Math.round(h.bottom - m.top) + 12)), autoPanPaddingBottomRight: L.point(72, 12) };
  };
  let pointRequest = 0;
  async function applyPoints(quiet, available) {
    const current = ++pointRequest, button = $('lgPa');
    button.removeAttribute('data-loading');
    if (LAGER.punkter === 'av' && !routePlanner?.picking()) { pointsLayer.clearLayers(); map.removeLayer(pointsLayer); pfVisade = null; return; }
    if (!Ark.conn()) { if (!routePlanner?.picking()) openSettings('Koppla appen till listan först.'); return; }
    let list;
    button.toggleAttribute('data-loading', !available);
    try { list = available || await Ark.lista(); } catch (e) {
      if (current !== pointRequest) return;
      const c = Ark.LS.get('listaCache', null); list = c && c.punkter;
      if (!list) { toast('Kunde inte hämta listan: ' + e.message, 4000); return; }
      toast('Visar sparad lista – ingen kontakt med arket', 3500);
    } finally { if (current === pointRequest) button.removeAttribute('data-loading'); }
    if (current !== pointRequest || LAGER.punkter === 'av' && !routePlanner?.picking()) return;
    pointsLayer.clearLayers();
    pfLista = list; if (!available) pfGammal = false;
    list = Ark.project(list); invNrRakna(list);
    let shown = 0, noPos = 0; mapPoints = [];
    for (const p of list) {
      if (!pfVisaVanliga(p)) continue;
      const st = Status.norm(p.status), farg = Status.farg(st);
      const r = p.vag && Engine.findRoad(p.vag), med = parseInt(String(p.med ?? '').replace(/\D/g, ''), 10);
      const pt = r && !isNaN(med) ? Engine.pointAt(r, Math.min(med, r.lm), 'med') : null;
      if (!pt) { noPos++; continue; }
      const [lat, lon] = Sweref.toWgs(pt.E, pt.N);
      const till = parseInt(String(p.till || '').replace(/\D/g, ''), 10);
      if (!isNaN(till) && till !== med) {
        L.polyline(Engine.segment(r, med, till), { color: farg, weight: 6, dashArray: '2 10', lineCap: 'round', interactive: false }).addTo(pointsLayer);
      }
      const i = mapPoints.push(p) - 1, nr = shown + 1;
      const marker = L.marker([lat, lon], { icon: L.divIcon({ className: '', iconSize: [30, 40], iconAnchor: [15, 38], popupAnchor: [0, -34], html: pinSvg(farg, nr) }) });
      if (routePlanner?.picking()) {
        marker.on('click', () => routePlanner.add(lat, lon, `Väg ${p.vag} · ${p.vad || 'MED ' + fmtM(med)}`, p.id)).addTo(pointsLayer);
        shown++;
        continue;
      }
      marker
        .bindPopup(() => {   // byggs när den öppnas, så att redan hämtade bilder syns direkt
          const b1 = String(p.bilder || '').split(/[,\s]+/).filter(Boolean)[0];
          return (b1 ? `<button class="pop-bild" data-bid="${esc(b1)}" data-i="${i}" aria-label="Öppna punkten">${slideMedia(b1)}</button>` : '')
            + `<b>Väg ${esc(p.vag)} · ${fmtM(med)}</b>${!isNaN(till) && till !== med ? ' – ' + fmtM(till) : ''}<br>${esc(p.vad)}<br><span class="muted">${esc(st)} · ${esc(p.id)}</span><div class="pop-act"><button class="link pop-gv" data-i="${i}">Gatuvy</button><a href="https://www.google.com/maps/dir/?api=1&destination=${lat.toFixed(6)},${lon.toFixed(6)}" target="_blank" rel="noopener">Navigera hit</a><button class="link pop-open" data-i="${i}">Öppna punkten ›</button></div>`;
        }, { ...popPan(), minWidth: 240, maxWidth: 260 })
        .addTo(pointsLayer);
      shown++;
    }
    pointsLayer.addTo(map);
    pfVisade = shown; if (pfOppen()) renderPunktfilter(); invSum();
    applyInvLager();
    if (!quiet && !pfOppen()) toast(`${shown} ${invLage ? 'inventeringar' : 'punkter'} i ${PF.do === 'alla' ? 'alla driftområden' : PF.do}` + (noPos ? ` · ${noPos} saknar sektion (öppna dem i listan)` : ''), 4000);
  }
  map.on('popupopen', ev => {
    const el = ev.popup.getElement();
    el.querySelectorAll('.pop-open, .pop-bild').forEach(b => b.onclick = () => { map.closePopup(); openPoint(mapPoints[+b.dataset.i]); });
    el.querySelectorAll('.pop-gv').forEach(b => b.onclick = () => { map.closePopup(); openPoint(mapPoints[+b.dataset.i], { gatuvy: true }); });
    el.querySelectorAll('.pop-inv').forEach(b => b.onclick = () => { map.closePopup(); const p = invPts[+b.dataset.i]; if (p) openPoint(p); });
    // bild 1: liten direkt, stor i bakgrunden (sparas i telefonen)
    const bild = el.querySelector('.pop-bild');
    if (bild) { const id = bild.dataset.bid; if (!thumbs.has(id) && !fullUrl.has(id)) loadThumbs([id]); laddaFulla([id]); }
  });
  const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  if (LAGER.punkter !== 'av') setTimeout(() => applyPoints(true), 1500);
  else if (LAGER.inv === 'pa') setTimeout(() => applyInvLager(), 1500);

  // ---------- GPS ----------
  let fix = null, follow = true, curName = null, lastMed = null, dirText = '', dirHist = [];
  const gpsCamera = MapCamera.mount(map, $('mapViewport'));
  const gpsModes = { center: 'Centrerad', heading: 'Körriktning upp', north: 'Norr upp' };
  const savedGpsMode = Ark.LS.get('gpsMapMode', 'center');
  let gpsMode = Object.hasOwn(gpsModes, savedGpsMode) ? savedGpsMode : 'center';
  let course = null, zooming = false, zoomFrom = map.getZoom();
  const nearestAngle = (a, b) => a + ((b - a) % 360 + 540) % 360 - 180;
  function followCenter(ll, zoom) {
    return gpsMode === 'center' ? ll : gpsCamera.ahead(ll, zoom, course, gpsMode === 'heading');
  }
  function renderFollow() {
    const button = $('btnFollow'), name = gpsModes[gpsMode];
    button.dataset.mapMode = gpsMode;
    button.title = `Kartläge: ${name}`;
    button.setAttribute('aria-label', `Kartläge: ${name}. Byt kartläge`);
    button.classList.toggle('on', follow);
    map.getContainer().classList.toggle('map-orient-follow', follow && gpsMode === 'heading');
    $('gpsRecenter').classList.toggle('hidden', follow || !fix);
  }
  function pauseFollow(overview = false) {
    follow = false;
    if (overview) gpsCamera.expand(false);
    renderFollow();
  }
  function recenter(zoom = map.getZoom()) {
    follow = true; renderFollow();
    gpsCamera.expand(gpsMode === 'heading');
    gpsCamera.setBearing(gpsMode === 'heading' ? (course ?? 0) : 0);
    if (!fix) return;
    const ll = [fix.lat, fix.lon];
    cancelAnimationFrame(gpsFrame);
    gpsFrame = 0;
    me.setLatLng(ll);
    accC.setLatLng(ll);
    map.setView(followCenter(ll, zoom), zoom, { animate: false });
  }
  function cycleMapMode() {
    const modes = Object.keys(gpsModes);
    gpsMode = modes[(modes.indexOf(gpsMode) + 1) % modes.length];
    Ark.LS.set('gpsMapMode', gpsMode);
    if (follow) recenter();
    else {
      gpsCamera.expand(gpsMode === 'heading');
      gpsCamera.setBearing(gpsMode === 'heading' ? (course ?? 0) : 0);
      renderFollow();
    }
    toast(gpsModes[gpsMode], 1600);
  }
  const gpsRoad = (E, N, accuracy, heading) => Engine.locateGps(E, N, {
    prevName: curName, accuracy, heading, widthAt: (name, med) => RoadInfo.facts(name, med).width
  });
  const gpsAccuracyText = acc => Number.isFinite(acc) ? `GPS ±${Math.round(acc)} m` : 'GPS-noggrannhet saknas';
  const gpsRoadStatus = f => f ? (f.res.poorAccuracy ? 'Osäker GPS-position' : 'Ingen säker vägträff') : 'Väntar på GPS …';
  function nearestRoadText(n) {
    if (!n) return '';
    const distance = n.d < 1000 ? Math.round(n.d) + ' m' : (n.d / 1000).toFixed(1) + ' km';
    return `Närmast väg ${n.name} (${distance} från vägmitt)`;
  }
  let routeDragTimer = null;
  var routePlanner = FieldRoute.mount({
    map, $, esc, distance: avstM, gps: () => fix, toast, ask: fraga,
    follow(on) {
      const was = follow;
      if (on) recenter(Math.max(map.getZoom(), 14));
      else pauseFollow(true);
      return was;
    },
    refreshPoints() {
      invRitaKarta();
      if (Ark.conn()) void applyPoints(true, pfLista || Ark.LS.get('listaCache', null)?.punkter);
    },
    ownPlace(lat, lon) {
      const [E, N] = Sweref.toSweref(lat, lon);
      const hit = Engine.locate(E, N, { maxD: 60 }).hit;
      return hit ? `Väg ${hit.name} · MED ${fmtM(hit.med)}` : 'Egen plats';
    }
  });
  function updateRouteHint() {
    if (!routePlanner.current()) return;
    routePlanner.drive();
    const hit = fix?.res?.hit || null;
    setShield($('routeDriveShield'), hit);
    $('routeDriveRoad').textContent = hit ? `Väg ${hit.name} · MED ${fmtM(hit.med)}` : gpsRoadStatus(fix);
    $('routeDriveGps').textContent = fix ? [gpsAccuracyText(fix.acc), nearestRoadText(fix.near)].filter(Boolean).join(' · ') : '';
  }
  $('btnRoute').onclick = () => {
    gubbe(false); stangVagkort(); map.closePopup();
    routePlanner.open();
  };
  $('btnMore').onclick = () => $('sheetMore').classList.remove('hidden');
  $('moreRoute').onclick = () => { $('sheetMore').classList.add('hidden'); $('btnRoute').click(); };
  $('moreInventory').onclick = () => { $('sheetMore').classList.add('hidden'); satInvLage(!invLage); };
  $('moreSettings').onclick = () => { $('sheetMore').classList.add('hidden'); $('btnSettings').click(); };
  $('routeDriveArrow').onclick = () => recenter();
  $('routeDriveInfo').onclick = () => { const hit = fix?.res?.hit; if (hit) visaVagkort(hit); else toast('Väntar på en vägträff från GPS'); };
  const meIcon = L.divIcon({ className: 'me', iconSize: [26, 26], iconAnchor: [13, 13], html:
    '<svg viewBox="0 0 26 26" aria-hidden="true"><circle cx="13" cy="13" r="8" fill="#1d5fb4" stroke="#fff" stroke-width="3"/><path d="M13 2 L22 23 L13 18 L4 23 Z" fill="#1d5fb4" stroke="#fff" stroke-width="2.2" stroke-linejoin="round"/></svg>' });
  const me = L.marker([0, 0], { icon: meIcon, interactive: false, keyboard: false, zIndexOffset: 1000 });
  const accC = L.circle([0, 0], { renderer: L.svg(), radius: 1, color: '#1d5fb4', weight: 1, fillOpacity: 0.08, interactive: false });
  const trackGps = Engine.trackGps(), gpsReducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
  const speedChips = [$('hudSpeed'), $('routeDriveSpeed')];
  let hiRoadName = null, firstFix = true;
  let gpsFrame = 0, meAngle = null, roadSpeedHit = null;

  function showRoadSpeed(hit) {
    roadSpeedHit = hit;
    const limit = hit ? Number(vagdata(hit.road, hit.med).h) : 0;
    const show = Number.isFinite(limit) && limit > 0;
    for (const chip of speedChips) {
      chip.classList.toggle('hidden', !show);
      if (!show) continue;
      const value = String(limit);
      if (chip.firstElementChild.textContent !== value) chip.firstElementChild.textContent = value;
    }
  }

  function moveGps(ll, accuracy, heading, duration) {
    cancelAnimationFrame(gpsFrame);
    gpsFrame = 0;
    const draw = position => { me.setLatLng(position); accC.setLatLng(position); };
    accC.setRadius(accuracy || 1);
    if (firstFix) { draw(ll); accC.addTo(map); me.addTo(map); }
    const marker = me.getElement();
    marker.classList.toggle('me-heading', heading != null);
    if (heading != null) {
      meAngle = meAngle == null ? heading : nearestAngle(meAngle, heading);
      marker.firstElementChild.style.transform = `rotate(${meAngle}deg)`;
    }
    if (gpsReducedMotion.matches || document.hidden) duration = 0;
    const trackView = follow && !zooming;
    const bearing = gpsCamera.getBearing();
    const targetBearing = trackView && gpsMode === 'heading' && course != null ? nearestAngle(bearing, course) : bearing;
    const from = me.getLatLng();
    if (duration && (!from.equals(ll, 0) || bearing !== targetBearing)) {
      const start = performance.now();
      const step = now => {
        const f = Math.max(0, Math.min(1, (now - start) / duration));
        draw([from.lat + (ll[0] - from.lat) * f, from.lng + (ll[1] - from.lng) * f]);
        if (trackView && follow && !zooming && gpsMode === 'heading') gpsCamera.setBearing(bearing + (targetBearing - bearing) * f);
        gpsFrame = f < 1 ? requestAnimationFrame(step) : 0;
      };
      gpsFrame = requestAnimationFrame(step);
    } else if (!firstFix) {
      draw(ll);
      gpsCamera.setBearing(targetBearing);
    }
    if (trackView) {
      if (firstFix) recenter(15);
      else {
        const center = followCenter(ll, map.getZoom());
        if (map.latLngToContainerPoint(center).distanceTo(map.getSize().divideBy(2)) > 1) {
          map.panTo(center, { animate: duration > 0, duration: duration / 1000, easeLinearity: 1 });
        }
      }
    }
  }

  function onFix(p) {
    const c = p.coords;
    const [E, N] = Sweref.toSweref(c.latitude, c.longitude);
    const motion = trackGps({ E, N, accuracy: c.accuracy, speed: c.speed, heading: c.heading, t: p.timestamp || Date.now() });
    if (!motion) return;
    const { heading, duration } = motion;
    if (heading != null) course = heading;
    const res = gpsRoad(E, N, c.accuracy, heading);
    const near = res.hit ? null : Engine.nearestAny(E, N);
    fix = { lat: c.latitude, lon: c.longitude, E, N, acc: c.accuracy, heading, t: Date.now(), res, near };
    moveGps([fix.lat, fix.lon], c.accuracy, heading ?? (gpsMode === 'heading' ? course : null), duration);
    showRoadSpeed(res.hit);
    if (firstFix) renderFollow();
    firstFix = false;
    updateHud(res);
    updateRouteHint();
    if (typeof updateLive === 'function') updateLive();
    try { matUppdatera(); } catch (e) {}
  }
  function updateHud(res) {
    $('hudInfo').classList.remove('bas-loading');
    const hit = res.hit;
    setShield($('hudShield'), hit);
    $('hud').classList.toggle('far', !hit);
    if (hit) {
      if (hit.name !== curName) { curName = hit.name; RoadInfo.ensure(hit.name); lastMed = null; dirHist = []; dirText = ''; invSum(); }
      if (lastMed != null) {
        const d = hit.med - lastMed;
        if (Math.abs(d) >= 4) { dirHist.push(Math.sign(d)); if (dirHist.length > 3) dirHist.shift(); lastMed = hit.med; }
        const s = dirHist.reduce((a, b) => a + b, 0);
        if (dirHist.length >= 2 && Math.abs(s) >= 2) dirText = s > 0 ? '▲ kör MED' : '▼ kör MOT';
      } else lastMed = hit.med;
      $('hudMed').textContent = fmtM(hit.med);
      $('hudMot').innerHTML = 'MOT <b>' + fmtM(hit.mot) + '</b>';
      $('hudDir').textContent = dirText;
      const parts = [`${Math.round(hit.d)} m från vägmitt`, gpsAccuracyText(fix.acc)];
      { const vt = vdText(Engine.findRoad(hit.name), hit.med); if (vt) parts.unshift(vt); }
      if (hit.also && hit.also.length) parts.unshift('Även väg ' + hit.also.join(', '));
      { const ra = rastVid(fix.lat, fix.lon); if (ra) parts.unshift('🅿 ' + ra.namn); }
      $('hudInfo').textContent = parts.join(' · ');
      highlight(hit.road);
    } else {
      curName = null;
      $('hudMed').textContent = '–'; $('hudMot').textContent = 'MOT –'; $('hudDir').textContent = '';
      const ra = rastVid(fix.lat, fix.lon);
      $('hudInfo').textContent = [ra ? '🅿 ' + ra.namn : '', gpsRoadStatus(fix), nearestRoadText(fix.near), gpsAccuracyText(fix.acc)].filter(Boolean).join(' · ');
      highlight(null);
    }
  }
  function highlight(r) {
    const name = r ? r.name : null;
    if (name === hiRoadName) return; hiRoadName = name; hiLayer.clearLayers();
    if (r) L.polyline(Engine.latlngs(r), { color: '#ffd400', weight: 9, opacity: 0.55, interactive: false }).addTo(hiLayer);
  }
  function onErr(e) {
    showRoadSpeed(null);
    $('hudInfo').classList.remove('bas-loading');
    $('hudInfo').textContent = e.code === 1 ? 'Platsåtkomst nekad – tillåt plats för sidan i webbläsarens inställningar'
      : e.code ? 'Söker GPS …' : 'GPS saknas i den här webbläsaren';
  }
  if ('geolocation' in navigator) navigator.geolocation.watchPosition(onFix, onErr, { enableHighAccuracy: true, maximumAge: 2000, timeout: 20000 });
  else onErr({});

  map.on('dragstart', () => { pauseFollow(); document.body.classList.add('map-pan'); clearTimeout(routeDragTimer); routeDragTimer = setTimeout(() => document.body.classList.remove('map-pan'), 4000); });
  map.on('dragend', () => { clearTimeout(routeDragTimer); routeDragTimer = setTimeout(() => document.body.classList.remove('map-pan'), 850); });
  map.on('zoomstart', () => { zoomFrom = map.getZoom(); zooming = true; });
  map.on('zoomend', () => {
    if (map.getZoom() < zoomFrom) pauseFollow();
    zooming = false;
  });
  $('btnFollow').onclick = cycleMapMode;
  $('gpsRecenter').onclick = () => recenter();
  window.addEventListener('online', () => { if (roadSpeedHit) RoadInfo.ensure(roadSpeedHit.name); });
  gpsCamera.expand(gpsMode === 'heading');
  renderFollow();

  let wake = null;
  async function keepAwake() { try { if ('wakeLock' in navigator && document.visibilityState === 'visible') wake = await navigator.wakeLock.request('screen'); } catch {} }
  document.addEventListener('visibilitychange', () => { keepAwake(); if (document.visibilityState === 'visible') { document.body.classList.remove('map-pan'); clearTimeout(routeDragTimer); invSchedule(250); invFetchVisible(); } });
  keepAwake();

  // ---------- Rastplatser ----------
  // Fliken Rastplatser i arket (Kod.gs version 9). Ligger en ny punkts startplats inom rastplatsens cirkel
  // (diameter 75 m om inget annat står i arket) blir platsen "Vägnr/Rastplats", t.ex. 62/Ransäter.
  function avstM(a, b, c, d) { const k = Math.PI / 180, x = (d - b) * k * Math.cos((a + c) / 2 * k), y = (c - a) * k; return Math.hypot(x, y) * 6371000; }
  function rastVid(lat, lon) {
    if (lat == null || lon == null) return null;
    let bast = null;
    for (const r of Ark.LS.get('rast', []) || []) {
      const d = avstM(lat, lon, r.lat, r.lon);
      if (d <= (r.r || 38) && (!bast || d < bast.d)) bast = { ...r, d };
    }
    return bast;
  }
  const vagMedRast = (vag, rast) => rast ? `${vag || rast.vag || ''}/${rast.namn}` : vag;
  const rastLager = L.layerGroup();
  function ritaRast() {
    rastLager.clearLayers();
    for (const r of Ark.LS.get('rast', []) || []) {
      L.circle([r.lat, r.lon], { radius: r.r || 38, color: '#1d5fb4', weight: 1.5, dashArray: '4 4', fillOpacity: 0.07, interactive: false }).addTo(rastLager);
      L.marker([r.lat, r.lon], { interactive: false, keyboard: false, icon: L.divIcon({ className: 'rast-lbl', html: `<span>🅿 ${esc(r.namn)}</span>`, iconSize: null }) }).addTo(rastLager);
    }
  }
  function visaRastLager() { const on = map.getZoom() >= 14; if (on && !map.hasLayer(rastLager)) rastLager.addTo(map); if (!on && map.hasLayer(rastLager)) map.removeLayer(rastLager); }
  ritaRast(); map.on('zoomend', visaRastLager); visaRastLager();
  window.onKonton = () => { ritaRast(); if (draft && !$('sheetEntry').classList.contains('hidden')) fillEntryRoad(draft); };

  // ---------- Ny punkt ----------
  // "📷 Ny punkt" öppnar formuläret direkt (start = där du står) och samtidigt kameran.
  // Avbryter man kameran blir det en punkt utan bild.
  let draft = null;
  const liveHit = () => (fix && Date.now() - fix.t < 30000 && fix.res && fix.res.hit) || null;

  async function downscale(file, max) {
    let bmp;
    try { bmp = await createImageBitmap(file, { imageOrientation: 'from-image' }); } catch { bmp = await createImageBitmap(file); }
    const k = Math.min(1, max / Math.max(bmp.width, bmp.height));
    const cv = document.createElement('canvas'); cv.width = Math.round(bmp.width * k); cv.height = Math.round(bmp.height * k);
    cv.getContext('2d').drawImage(bmp, 0, 0, cv.width, cv.height);
    return new Promise(res => cv.toBlob(res, 'image/jpeg', 0.88));
  }
  function freshFix() {
    return new Promise(res => {
      if (!('geolocation' in navigator)) return res(null);
      navigator.geolocation.getCurrentPosition(p => {
        const c = p.coords, [E, N] = Sweref.toSweref(c.latitude, c.longitude);
        res({ lat: c.latitude, lon: c.longitude, E, N, acc: c.accuracy, t: Date.now() });
      }, () => res(null), { enableHighAccuracy: true, timeout: 12000, maximumAge: 10000 });
    });
  }
  function roadInfoAt(lat, lon, prevName, maxD) {
    const [E, N] = Sweref.toSweref(lat, lon);
    const r = Engine.locate(E, N, { prevName, maxD: maxD || 100 }).hit;
    return entryPosition(lat, lon, E, N, r);
  }
  function entryPosition(lat, lon, E, N, r) {
    return { lat, lon, E, N, road: r ? r.name : null, cls: r ? r.cls : null, med: r ? r.med : null, mot: r ? r.mot : null, dist: r ? r.d : null, also: r ? r.also : [], snap: r ? Sweref.toWgs(r.E, r.N) : null };
  }
  function gpsEntry(f) {
    const { lat, lon, E, N, acc } = f;
    const { hit } = f.res || gpsRoad(E, N, acc);
    return { acc, rastPos: [lat, lon], ...entryPosition(lat, lon, E, N, hit) };
  }

  $('btnNew').addEventListener('click', ev => {
    if (matPa) { ev.preventDefault(); if (!mat) matStart(); return; }   // Mät åtgärd: knappen är Start här, ingen kamera
    const f = fix && Date.now() - fix.t < 30000 ? fix : null;
    newDraft(f ? gpsEntry(f) : null);
    if (!f) {
      const waiting = draft;
      freshFix().then(ff => {
        if (draft !== waiting || draft.placed) return;
        if (ff) Object.assign(draft, gpsEntry(ff));
        else { const c = map.getCenter(); Object.assign(draft, { rastPos: [c.lat, c.lng] }, roadInfoAt(c.lat, c.lng, null)); toast('Ingen GPS-position – flytta kartan så att nålen hamnar rätt', 4500); }
        draft.placed = true; fillEntryRoad(draft); placeEntryMap();
      });
    }
  });
  function newDraft(o) {
    draft = { uid: crypto.randomUUID(), created: Date.now(), text: '', photos: [], sel: 0, status: invLage ? 'Inventering' : null, sida: null, konto: '', till: null, do: null, doManual: false,
      lat: null, lon: null, road: null, med: null, placed: !!o, ...(o || {}) };
    showEntry(draft);
  }

  async function readFiles(files) {
    const out = [];
    for (const f of files) { try { out.push(await downscale(f, 1600)); } catch (e) { console.warn(e); } }
    return out;
  }
  async function addPhotos(ev) {
    const files = [...(ev.target.files || [])]; ev.target.value = '';
    if (!files.length || !draft) return;
    busy(true, 'Lägger till bild …');
    const ph = await readFiles(files);
    draft.photos.push(...ph); draft.sel = draft.photos.length - 1;
    busy(false); renderPhotos();
    if (ev.target.id === 'addLib' && draft.photos.length === ph.length) toast('Bild från album: kontrollera att nålen står där bilden togs', 4500);
  }
  $('addCam').onchange = addPhotos; $('addLib').onchange = addPhotos;
  const thumbUrls = [];
  function removePhoto(i) { if (i === 0) delete draft.vagbildRef; draft.photos.splice(i, 1); draft.sel = Math.max(0, Math.min(draft.sel, draft.photos.length - 1)); renderPhotos(); }
  $('bigDel').onclick = () => { if (draft && draft.photos.length) removePhoto(draft.sel); };
  let kartBildNr = 0, kartBildTimer = 0;
  async function kartbildUppdatera(e, background = false) {
    if (!e || !e.vagbildRef) return;
    const R = e.road && Engine.findRoad(e.road);
    if (!R || e.med == null) { if (!background) $('entryKartbildLoading').classList.add('hidden'); return; }
    const a = Math.min(e.med, e.till ?? e.med), b = Math.max(e.med, e.till ?? e.med);
    const q0 = Engine.pointAt(R, a, 'med'), q1 = Engine.pointAt(R, b, 'med');
    if (!q0 || !q1) { if (!background) $('entryKartbildLoading').classList.add('hidden'); return; }
    const l0 = Sweref.toWgs(q0.E, q0.N), l1 = Sweref.toWgs(q1.E, q1.N);
    const nr = background ? 0 : ++kartBildNr;
    const status = $('entryKartbildLoading');
    if (!background) status.classList.remove('hidden');
    try {
      const pts = [{ lat: l0[0], lon: l0[1], label: '' }];
      if (b !== a) pts.push({ lat: l1[0], lon: l1[1], label: '' });
      const invRanges = Array.isArray(e.invRanges) ? e.invRanges : [];
      const lanes = invRangeLanes(invRanges);
      const routes = invRanges.map((x, i) => {
        const x0 = Math.max(0, Math.min(R.lm, Math.min(x.a, x.b))), x1 = Math.max(x0, Math.min(R.lm, Math.max(x.a, x.b)));
        return { path: Engine.segment(R, x0, x1), side: x.side, color: invArbFarg(x.type), lane: lanes[i] };
      }).filter(x => x.path.length > 1);
      const cv = await Render.mapCanvas(pts, 1600, 1200, { scale: 2, pinScale: 1.4, side: e.sida, route: b !== a ? Engine.segment(R, a, b) : null, routes });
      const ph = await new Promise(r => cv.toBlob(r, 'image/jpeg', 0.85));
      if (!ph || (!background && (draft !== e || nr !== kartBildNr)) || !e.vagbildRef) return;
      ph.kartbild = true; e.photos[0] = ph; e.vagbildRef = { road: R.name, med: a };
      if (!background && !$('sheetEntry').classList.contains('hidden')) renderPhotos();
    } catch (err) { console.warn('Kartbilden kunde inte uppdateras', err); }
    finally { if (!background && nr === kartBildNr) status.classList.add('hidden'); }
  }
  function kartbildPlanera() {
    if (!draft || !draft.vagbildRef) return;
    $('entryKartbildLoading').classList.remove('hidden');
    ++kartBildNr; clearTimeout(kartBildTimer);
    const e = draft;
    kartBildTimer = setTimeout(() => {
      if (draft === e && e.vagbildRef) kartbildUppdatera(e);
      else $('entryKartbildLoading').classList.add('hidden');
    }, 500);
  }
  let vagbildForhandsNr = 0;
  async function visaVagbildForhands() {
    const nr = ++vagbildForhandsNr, box = $('bigImgBox'), img = $('entryVagBild'), status = $('entryVagBildLoading');
    status.classList.add('hidden');
    box.classList.remove('vagbild-komb'); img.removeAttribute('src');
    const ref = draft && draft.vagbildRef;
    if (!ref || draft.sel !== 0 || !draft.photos.length) return;
    const R = Engine.findRoad(ref.road); if (!R) return;
    status.classList.remove('hidden');
    const f = await Vagbild.ladda(R, ref.med).catch(() => null);
    if (nr !== vagbildForhandsNr) return;
    status.classList.add('hidden');
    if (!f || !draft) return;
    img.onload = () => { if (nr === vagbildForhandsNr) box.classList.add('vagbild-komb'); };
    img.src = f.src;
  }
  function renderPhotos() {
    if (!draft.vagbildRef) $('entryKartbildLoading').classList.add('hidden');
    thumbUrls.splice(0).forEach(u => URL.revokeObjectURL(u));
    const ph = draft.photos, strip = $('photoStrip');
    visaVagbildForhands();
    $('bigImgBox').classList.toggle('hidden', !ph.length); $('noImg').classList.toggle('hidden', !!ph.length);
    document.querySelector('.addph').classList.toggle('nophoto', !ph.length);
    if (ph.length) { const u = URL.createObjectURL(ph[Math.min(draft.sel, ph.length - 1)]); thumbUrls.push(u); $('entryImg').src = u; }
    strip.innerHTML = '';
    if (ph.length < 2) return;
    ph.forEach((b, i) => {
      const u = URL.createObjectURL(b); thumbUrls.push(u);
      const d = document.createElement('div'); d.className = 'ph' + (i === draft.sel ? ' sel' : '');
      d.innerHTML = `<img src="${u}" alt=""><button class="del" title="Ta bort">✕</button>`;
      d.querySelector('img').onclick = () => { draft.sel = i; renderPhotos(); };
      d.querySelector('.del').onclick = () => removePhoto(i);
      strip.appendChild(d);
    });
  }

  // ---------- Väg, driftområde, sektion ----------
  const num = v => { const t = String(v ?? '').replace(/\D/g, ''); return t ? +t : null; };
  $('entryDo').innerHTML = Engine.DO_LIST().map(d => `<option value="${d}">${d}</option>`).join('');
  // DO räknas fram ur väg och sektion (eller position). Väljer man DO själv gäller det valet för punkten,
  // även om nålen flyttas, vägen ändras eller GPS:en hinner uppdatera – appen visar då bara en notis om
  // att positionen ligger i ett annat område enligt områdeskartan.
  function autoDo(e) {
    const r = e.road && Engine.findRoad(e.road);
    const d = (r && e.med != null && Engine.doAt(r, e.med)) || (e.E != null ? Engine.doNear(e.E, e.N) : null);
    e.doAuto = d ? d.name : null;
    if (e.doManual) { e.doBorder = false; return; }
    e.do = d ? d.name : (e.do || Ark.LS.get('senasteDo', 'Östra')); e.doBorder = !!(d && d.border);
  }
  $('entryDo').onchange = () => { draft.do = $('entryDo').value || null; draft.doManual = true; draft.doBorder = false; fillEntryRoad(draft); };
  function fillEntryRoad(e) {
    if (e.lat == null) {
      setShield($('entryShield'), null); $('entryMot').textContent = 'Hämtar position …';
    } else {
      const rp = e.rastPos || [e.lat, e.lon];
      e.rast = e.rastAv ? null : rastVid(rp[0], rp[1]);
      // rastplats en bit från vägen: vägen från arket, sektionen där rastplatsen ansluter
      if (e.rast && !e.road && e.rast.vag) {
        const R = Engine.findRoad(e.rast.vag), q = R && e.E != null ? Engine.nearestOn(R, e.E, e.N) : null;
        Object.assign(e, R ? { road: R.name, cls: R.cls, med: q ? q.med : null, mot: q ? q.mot : null } : { road: e.rast.vag, cls: 'l' });
      }
      autoDo(e);
      setShield($('entryShield'), e.road ? { name: e.road, cls: e.cls } : null);
      const t = e.till != null && e.till !== e.med ? e.till : null;
      $('entryMot').textContent = !e.road ? 'Ingen statlig väg här – skriv vägnummer eller flytta kartan' :
        !Engine.findRoad(e.road) ? 'Finns inte i vägdatan – skriv sektionen själv' :
        t != null && e.med != null ? `Sträcka ${fmtM(Math.abs(t - e.med))}` :
        [e.mot != null ? `MOT ${fmtM(e.mot)}` : '', vdText(Engine.findRoad(e.road), e.med)].filter(Boolean).join(' · ') + (e.also && e.also.length ? ' · även ' + e.also.join(', ') : '');
    }
    $('entryDo').value = e.do || '';
    $('entryRast').classList.toggle('hidden', !e.rast);
    if (e.rast) {
      $('entryRast').innerHTML = `<span>🅿 <b>Rastplats ${esc(e.rast.namn)}</b><small>Sparas som ${esc(vagMedRast(e.road, e.rast))}</small></span><button class="link" aria-label="Inte rastplats">✕</button>`;
      $('entryRast').querySelector('button').onclick = () => { e.rastAv = true; fillEntryRoad(e); };
    }
    $('doWarn').classList.toggle('hidden', !e.doBorder);
    const annat = e.doManual && e.doAuto && e.doAuto !== e.do;
    $('doNote').classList.toggle('hidden', !annat);
    if (annat) $('doNote').textContent = `Du har valt ${e.do}. Enligt områdeskartan ligger platsen i ${e.doAuto}. Punkten hamnar i ${e.do}.`;
    if (document.activeElement !== $('entryVag')) $('entryVag').value = e.road || '';
    if (document.activeElement !== $('entryMed')) $('entryMed').value = e.med != null ? e.med : '';
    if (document.activeElement !== $('entryTill')) $('entryTill').value = e.till != null ? e.till : '';
    $('btnMinus50').disabled = !e.road || e.med == null;
    // inventering: vilket ID punkten får (räknas per väg i MED-ordning, räknas om när den sparas)
    const idEl = $('entryInvId'), visaId = formInv && e === draft && e.road && e.med != null;
    idEl.classList.toggle('hidden', !visaId);
    if (visaId) {
      const v = String(e.road).split('/')[0], lista = listCache || (Ark.LS.get('listaCache', null) || {}).punkter || [];
      const fore = lista.filter(p => Status.inventering(p.status) && String(p.vag || '').split('/')[0] === v && (medOf(p.med) ?? 1e9) <= e.med).length;
      idEl.innerHTML = `Blir <b>ID ${fore + 1}</b> på väg ${esc(v)}`;
    }
    updateLive();
    if (e === draft) entrySk.rita();
  }
  // Visar var man står just nu, så att "Slutpunkt här" går att använda från bilen
  function updateLive() {
    if (!draft || $('sheetEntry').classList.contains('hidden')) return;
    const h = liveHit(), el = $('liveSek'), btn = $('btnEndHere');
    if (!draft.road) { el.textContent = ''; btn.disabled = true; return; }
    if (draft.mattKalla === 'vagbild') { el.textContent = 'Start och slut från Trafikverkets vägbild – ändra siffrorna om det behövs'; btn.disabled = true; return; }
    if (draft.franGatuvy) { el.textContent = 'Lagd från gatuvyn – välj slut på kartan nedan om det är en sträcka'; btn.disabled = true; return; }
    if (!h) { el.textContent = 'Väntar på GPS för slutpunkt …'; btn.disabled = true; return; }
    if (h.name !== draft.road) { el.textContent = `Du står på ${h.name.match(/^E/) ? '' : 'väg '}${h.name}, inte väg ${draft.road}`; btn.disabled = true; return; }
    btn.disabled = false;
    el.textContent = `Du är nu på ${fmtM(h.med)}` + (draft.med != null ? ` · ${fmtM(Math.abs(h.med - draft.med))} från start` : '');
  }
  $('btnEndHere').onclick = () => {
    const h = liveHit(); if (!h || !draft || h.name !== draft.road) return updateLive();
    draft.till = h.med; $('entryTill').value = h.med;
    if (navigator.vibrate) navigator.vibrate(60);
    toast(`Slutpunkt ${fmtM(h.med)}`, 2000);
    fillEntryRoad(draft);
  };
  $('btnMinus50').onclick = () => {
    if (!draft.road || draft.med == null) return;
    const r = Engine.findRoad(draft.road); if (!r) return;
    const med = Math.max(0, draft.med - 50), p = Engine.pointAt(r, med, 'med');
    draft.med = med;
    if (p) { const [lat, lon] = Sweref.toWgs(p.E, p.N); Object.assign(draft, { lat, lon, E: p.E, N: p.N, mot: p.mot }); placeEntryMap(); }
    fillEntryRoad(draft);
  };
  // skriver man själv sektionen ska en GPS-position som kommer senare inte skriva över den
  $('entryMed').addEventListener('input', () => { draft.med = num($('entryMed').value); draft.placed = true; fillEntryRoad(draft); });
  // Skriven sektion eller väg: flytta nålen dit
  function placeOnRoad(R, med) {
    const q = Engine.pointAt(R, Math.max(0, Math.min(med, R.lm)), 'med'); if (!q) return;
    const [lat, lon] = Sweref.toWgs(q.E, q.N);
    Object.assign(draft, { lat, lon, E: q.E, N: q.N, mot: q.mot, dist: 0, placed: true });
    placeEntryMap();
  }
  $('entryMed').addEventListener('change', () => { const R = draft.road && Engine.findRoad(draft.road); if (R && draft.med != null) { placeOnRoad(R, draft.med); fillEntryRoad(draft); } });
  $('entryVag').addEventListener('input', () => { const t = $('entryVag').value.trim(), R = t && Engine.findRoad(t.replace(',', '.')); setShield($('entryShield'), R ? R : t ? { name: t, cls: 'l' } : null); });
  $('entryVag').addEventListener('change', () => {
    const t = $('entryVag').value.trim().replace(',', '.').toUpperCase();
    draft.also = [];
    if (!t) { draft.road = null; draft.cls = null; draft.med = null; draft.till = null; fillEntryRoad(draft); return; }
    const R = Engine.findRoad(t);
    if (!R) { Object.assign(draft, { road: t, cls: 'l', mot: null }); fillEntryRoad(draft); return; }
    const wasRoad = draft.road; Object.assign(draft, { road: R.name, cls: R.cls });
    if (draft.med != null && wasRoad === R.name) placeOnRoad(R, draft.med);
    else if (draft.E != null) { const q = Engine.nearestOn(R, draft.E, draft.N); draft.med = q.med; draft.till = null; placeOnRoad(R, q.med); }
    fillEntryRoad(draft);
  });
  $('entryTill').addEventListener('input', () => { draft.till = num($('entryTill').value); fillEntryRoad(draft); });
  const SIDA = { 'Vä': ['Vä'], 'Hö': ['Hö'], 'Båda': ['Vä', 'Hö'] };
  // Statusknapparna ritas från Status-listan (status.js) i statusens färg
  function statusKnappar(el, lista, cur, set) {
    el.innerHTML = lista.map(x => `<button data-s="${esc(x)}" style="--c:${Status.farg(x)}" class="${x === cur ? 'sel' : ''}">${esc(x)}</button>`).join('');
    el.querySelectorAll('button').forEach(b => b.onclick = () => set(b.dataset.s));
  }
  // formInv: formuläret som är öppet gäller en inventering (inventeringsläget, eller Inventering efter Mät åtgärd)
  let formInv = invLage;
  const NY_STATUS = () => formInv ? ['Inventering'] : ['Observation', 'Planerad åtgärd', 'Beställd', 'Utförd'];
  // Inventering: arbetet (knappar) och hur kritiskt (1–4). get ger { forslag, prio }, set tar emot det som ändrades.
  function invValRita(elA, elP, get, set) {
    const cur = get(), valda = new Set(arbeteLista(cur).filter(a => WorkRegister.lookup(a))), pr = prioAv(cur.prio);
    elA.innerHTML = [...new Set([...invNames(),...valda])].map(a => `<button type="button" style="--work:${invArbFarg(a)}" data-a="${escI(a)}" class="${valda.has(a) ? 'sel' : ''}" aria-pressed="${valda.has(a)}">${escI(a)}${invPiece(a) ? " · st" : ""}</button>`).join('');
    elA.querySelectorAll('button').forEach(b => b.onclick = () => {
      const next = new Set(valda); next.has(b.dataset.a) ? next.delete(b.dataset.a) : next.add(b.dataset.a);
      const o = { forslag: [...next].join(' · ') };
      if (cur===draft && (!cur.konto || cur.konto===WorkRegister.account([...valda]))) o.konto = WorkRegister.account([...next]);
      set(o);
    });
    elP.innerHTML = PRIO.map((x, i) => `<button type="button" data-v="${x.v}" class="${pr === x ? 'sel' : ''}" aria-pressed="${pr === x}" style="--pf:${x.f}"><b>${i + 1}</b><span>${x.n}</span></button>`).join('');
    elP.querySelectorAll('button').forEach(b => b.onclick = () => set({ prio: pr && pr.v === b.dataset.v ? '' : b.dataset.v }));
  }
  const PT_STATUS = cur => (invLage || cur === 'Inventering' ? ['Inventering'] : []).concat(['Observation', 'Planerad åtgärd', 'Beställd', 'Utförd', 'Avslutad'], cur === 'Avförd' ? ['Avförd'] : []);
  function renderChoices() {
    statusKnappar($('statBox'), NY_STATUS(), draft.status, x => { draft.status = x; renderChoices(); });
    if (formInv) invValRita($('invArbete'), $('invPrio'), () => draft, o => { Object.assign(draft, o); if ('konto' in o) renderKonto(); if ('forslag' in o) $('entryForslag').value = draft.forslag || ''; renderChoices(); });
    // Förslag till åtgärd som fri text visas bara för äldre inventeringar (nya har arbetet i knapparna)
    $('entryForslagF').classList.toggle('hidden', formInv ? (!draft.forslag || !!arbeteAv(draft)) : (draft.status !== 'Inventering' && !draft.forslag));
    document.querySelectorAll('#sideBox button, #invSideBox button').forEach(b => {
      b.classList.toggle('sel', draft.sida === b.dataset.v);
      b.onclick = () => { draft.sida = draft.sida === b.dataset.v ? null : b.dataset.v; renderChoices(); kartbildPlanera(); };
    });
    renderKonto();
  }
  const kontoKort = k => { const m = /^([\d.]+)\s*(?:\((?:OR|R)\))?\s*(.*)$/.exec(k || ''); return m ? { kod: m[1], namn: m[2] || m[1] } : { kod: '', namn: k }; };
  const kontoLista = () => (Ark.LS.get('konton', []) || []).filter(v => !/tillägg/i.test(v));
  // Tre snabbval + "Alla konton – Sök". get/set läser och skriver valt konto.
  // Först de konton telefonen använde senast, sedan de mest använda i arket (från skriptet), sedan vanliga driftkonton.
  // I inventeringsläget kommer inventeringskontona först. Rullistan finns kvar dold (samma värden).
  const SNABB_ANTAL = 9;
  const senasteKonton = () => Ark.LS.get('senasteKonton', []) || [];
  function kontoAnvant(v) { if (v) Ark.LS.set('senasteKonton', [v].concat(senasteKonton().filter(x => x !== v)).slice(0, 8)); }
  const SNABB_STANDARD = ['83.141', '83.131', '83.1721', '82.52123', '82.4', '84.171', '82.52122', '83.171', '86.161', '82.612', '84.151', 'Konto 89'];
  const invKonto = v => /inventering/i.test(String(v || ''));
  function kontoPick(qEl, selEl, get, set) {
    const cur = get() || '', alla = kontoLista().filter(v => formInv || !invKonto(v) || v === cur);
    selEl.innerHTML = '<option value="">Annat konto … (inget valt)</option>' + (cur && !alla.includes(cur) ? `<option value="${esc(cur)}">${esc(cur)}</option>` : '') +
      alla.map(v => `<option value="${esc(v)}">${esc(v)}</option>`).join('');
    const ok = v => alla.includes(v) && !(formInv && invKonto(v));
    const frekvens = new Map();
    (pfLista || Ark.LS.get('listaCache', null)?.punkter || []).forEach(p => {
      const konto = String(p && p.konto || '').trim(); if (ok(konto)) frekvens.set(konto, (frekvens.get(konto) || 0) + 1);
    });
    const vanligast = [...frekvens.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'sv')).map(x => x[0]);
    let topp = [...new Set(invNames().map(a=>WorkRegister.lookup(a).account).filter(ok).concat(formInv ? alla.filter(invKonto) : []).concat(vanligast, (Ark.LS.get('topp', []) || []).filter(ok), senasteKonton().filter(ok)))];
    for (const kod of SNABB_STANDARD) {
      if (topp.length >= SNABB_ANTAL) break;
      const v = alla.find(x => x === kod || kontoKort(x).kod === kod);
      if (v && !topp.includes(v)) topp.push(v);
    }
    if (topp.length < SNABB_ANTAL) topp = topp.concat(alla.filter(v => !topp.includes(v)).slice(0, SNABB_ANTAL - topp.length));
    topp = topp.slice(0, SNABB_ANTAL);
    qEl.innerHTML = topp.map(v => { const k = kontoKort(v); return `<button data-k="${esc(v)}" class="${cur === v ? 'sel' : ''}">${esc(k.namn.length > 34 ? k.namn.slice(0, 32) + '…' : k.namn)}<small>${esc(k.kod)}</small></button>`; }).join('');
    qEl.querySelectorAll('button').forEach(b => b.onclick = () => { set(get() === b.dataset.k ? '' : b.dataset.k); kontoPick(qEl, selEl, get, set); });
    selEl.value = cur;
    selEl.onchange = () => { set(selEl.value); kontoPick(qEl, selEl, get, set); };
    // Alla konton – Sök: visar valt konto när det inte är ett av snabbvalen
    let sb = qEl.nextElementSibling;
    if (!sb || !sb.classList.contains('ks-knapp')) { sb = document.createElement('button'); sb.type = 'button'; sb.className = 'ks-knapp'; qEl.after(sb); }
    const egen = cur && !topp.includes(cur), kk = kontoKort(cur);
    sb.classList.toggle('vald', !!egen);
    sb.innerHTML = '<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><circle cx="10.5" cy="10.5" r="6"/><line x1="15" y1="15" x2="20" y2="20"/></svg>'
      + (egen ? `<span class="ks-t"><b>${esc(kk.namn)}</b></span><small>${esc(kk.kod)}</small>` : `<span class="ks-t">Alla konton – Sök</span>${cur ? `<small>${esc(kk.kod)}</small>` : ''}`) + '<span class="ks-pil">›</span>';
    sb.onclick = () => oppnaKontoSok(get, v => { set(v); kontoPick(qEl, selEl, get, set); });
  }
  // Alla konton – en egen ruta med sökfält
  let ksGet = null, ksSet = null;
  function oppnaKontoSok(get, set) {
    ksGet = get; ksSet = set; $('ksText').value = ''; ksRita();
    $('kontoSok').classList.remove('hidden'); setTimeout(() => $('ksText').focus(), 80);
  }
  function ksRita() {
    const cur = ksGet ? ksGet() || '' : '', ord = $('ksText').value.trim().toLowerCase().split(/\s+/).filter(Boolean);
    const alla = kontoLista().filter(v => formInv || !invKonto(v) || v === cur), traff = alla.filter(v => ord.every(o => v.toLowerCase().includes(o)));
    $('ksLista').innerHTML = (ord.length ? '' : `<button class="ks-rad${cur ? '' : ' sel'}" data-k=""><span>Inget konto</span></button>`)
      + traff.slice(0, 150).map(v => { const k = kontoKort(v); return `<button class="ks-rad${v === cur ? ' sel' : ''}" data-k="${esc(v)}"><span>${esc(k.namn)}</span><small>${esc(k.kod)}</small></button>`; }).join('')
      + (traff.length ? '' : '<p class="muted">Inget konto matchar. Prova en del av namnet eller koden.</p>');
    $('ksLista').querySelectorAll('.ks-rad').forEach(b => b.onclick = () => { const f = ksSet; $('kontoSok').classList.add('hidden'); if (f) f(b.dataset.k); });
  }
  $('ksText').oninput = ksRita;
  $('ksStang').onclick = () => $('kontoSok').classList.add('hidden');
  function renderKonto() { kontoPick($('kontoQuick'), $('entryKonto'), () => draft.konto, v => draft.konto = v); }

  function readForm() {
    if (!draft) return;
    draft.text = $('entryText').value.trim();
    draft.forslag = $('entryForslag').value.trim();
    draft.med = num($('entryMed').value) ?? draft.med;
    draft.till = num($('entryTill').value);
    if (draft.till != null && draft.med != null && draft.till < draft.med) { const t = draft.till; draft.till = draft.med; draft.med = t; }
    if (draft.till === draft.med) draft.till = null;
    if (draft.matt != null || draft.till != null) draft.matt = draft.till != null && draft.med != null ? Math.abs(draft.till - draft.med) : null;
  }
  function showEntry(e) {
    draft = e;
    entrySk.valjSenast(e.till != null ? 'slut' : 'start');
    formInv = e.inv != null ? !!e.inv : invLage;
    if (formInv) e.status = 'Inventering';
    $('sheetEntry').classList.toggle('inv-form', formInv);
    $('entryTitle').textContent = formInv ? 'Ny inventering' : 'Ny punkt';
    $('entryBack').textContent = formInv ? 'Återgå' : 'Avbryt';
    $('entryText').value = e.text || '';
    $('entryForslag').value = e.forslag || '';
    renderPhotos(); fillEntryRoad(e); renderChoices();
    $('entrySave2').textContent = formInv ? 'Spara inventering' : 'Spara punkt';
    $('entryMatt').classList.toggle('hidden', e.matt == null);
    if (e.matt != null) $('entryMatt').innerHTML = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="4,12 10,18 20,6"/></svg>'
      + (e.mattKalla === 'vagbild' ? `Mätt i Trafikverkets vägbild · ${fmtM(e.matt)}` : `Sträckan mättes med GPS · ${fmtM(e.matt)}`);
    $('sheetEntry').classList.remove('hidden');
    $('sheetEntry').querySelector('.sheet-body').scrollTop = 0;
    updateLive();
    setTimeout(placeEntryMap, 60);
  }

  // ---------- Sektionskartan: en låg remsa som fälls ut när man väljer start eller slut ----------
  // Ihopfälld visar den var punkten (och sträckan) ligger. "Välj start" eller ett tryck i Start-rutan fäller ut den:
  // nålen står still i mitten och man flyttar kartan under den. Ett tryck i Slut-rutan ger en andra nål som bara
  // kan hamna på samma väg, och sträckan ritas ut. Klart eller ett tryck utanför fäller ihop den.
  // o.box: behållare, o.inne: element som räknas som innanför (sektionsfälten),
  // o.valt(): { road, med, till, lat, lon }, o.start(info från roadInfoAt), o.slut(med eller null).
  const skKartor = [];
  const PIN_START = L.divIcon({ className: '', iconSize: [24, 32], iconAnchor: [12, 30], html: pinSvg('#2e9e44').replace('width="30" height="40"', 'width="24" height="32"') });
  const PIN_SLUT = L.divIcon({ className: '', iconSize: [24, 32], iconAnchor: [12, 30], html: pinSvg('#d7261e').replace('width="30" height="40"', 'width="24" height="32"') });
  function sektionsKarta(o) {
    const box = o.box;
    box.className = 'sk';
    box.innerHTML = `<div class="sk-map"></div><div class="center-pin"></div>
      <div class="sk-top"><span class="sk-info"></span><button type="button" class="sk-klart">Klart</button></div>
      <button type="button" class="sk-oppna">📍 Öppna karta</button>
      <button type="button" class="sk-rensa hidden">✕ Ta bort slut</button>`;
    const el = box.querySelector('.sk-map'), info = box.querySelector('.sk-info'), rensa = box.querySelector('.sk-rensa');
    let m = null, lager = null, skyltar = null, lage = null, tyst = false, avstand = 0, raf = 0, senast = 'start';
    // vägnummer på kartan (glesare när den är ihopfälld)
    const skMinne = { keys: [] };
    function vagSkyltarSk() {
      if (!m) return; skyltar.clearLayers();
      const used = [], ledig = (q, w, h, mg = 4) => !used.some(u => Math.abs(u.x - q.x) < (u.w + w) / 2 + mg && Math.abs(u.y - q.y) < (u.h + h) / 2 + mg);
      for (const x of valjSkyltar(m, m.getBounds(), ledig, (q, w, h) => used.push({ x: q.x, y: q.y, w, h }), skMinne))
        L.marker(x.ll, { interactive: false, keyboard: false, icon: L.divIcon({ className: 'lbl-shield', iconSize: [0, 0], html: `<span class="shield sm ${x.r.cls}">${x.r.name}</span>` }) }).addTo(skyltar);
    }
    const R_ = () => { const v = o.valt(); return v.road && Engine.findRoad(v.road); };
    const llAt = (R, med) => { const q = Engine.pointAt(R, Math.max(0, Math.min(med, R.lm)), 'med'); return Sweref.toWgs(q.E, q.N); };
    const startLL = () => { const v = o.valt(), R = R_(); return R && v.med != null ? llAt(R, v.med) : v.lat != null ? [v.lat, v.lon] : null; };
    function skapa() {
      if (m) return;
      m = L.map(el, { maxZoom: 19, zoomControl: false, attributionControl: false, inertia: false, preferCanvas: true,
        dragging: false, touchZoom: false, doubleClickZoom: false, scrollWheelZoom: false, boxZoom: false, keyboard: false });
      L.control.zoom({ position: 'bottomright' }).addTo(m);
      sattBakgrund(m); skKartor.push(m);
      const cv = L.canvas({ padding: 0.3 });
      for (const r of Engine.roads) L.polyline(Engine.latlngs(r), { renderer: cv, color: COLORS[r.cls], weight: 3, opacity: 0.5, interactive: false }).addTo(m);
      lager = L.layerGroup().addTo(m); skyltar = L.layerGroup().addTo(m);
      m.on('move', () => { cancelAnimationFrame(raf); raf = requestAnimationFrame(vidFlytt); });
      m.on('moveend', snappa);
      m.on('moveend zoomend', vagSkyltarSk);
      m.on('click', ev => { if (lage) m.panTo(ev.latlng); });
    }
    function rita() {
      if (!m) return; lager.clearLayers();
      const v = o.valt(), R = R_();
      if (R) L.polyline(Engine.latlngs(R), { color: '#ffd400', weight: 8, opacity: 0.55, interactive: false }).addTo(lager);
      if (R && v.med != null && v.till != null && v.till !== v.med)
        L.polyline(Engine.segment(R, Math.min(v.med, v.till), Math.max(v.med, v.till)), { color: '#e67e00', weight: 7, dashArray: '2 10', lineCap: 'round', interactive: false }).addTo(lager);
      const pin = (ll, typ, icon, forslag = false, forslagMed = null) => {
        const marker = L.marker(ll, { icon, draggable: !!lage, interactive: !!lage, keyboard: false, opacity: forslag ? 0.65 : 1 }).addTo(lager);
        if (!lage) return;
        if (forslag) {
          marker.bindTooltip('Dra för att välja slut');
          marker.on('click', () => { senast = 'slut'; o.slut(forslagMed); rita(); visaInfo(); });
        }
        marker.on('dragstart', () => {
          senast = typ; lage = 'fri';
          box.classList.remove('lage-start', 'lage-slut');
        });
        marker.on('dragend', () => {
          const c = marker.getLatLng(), v = o.valt();
          if (typ === 'start') {
            const h = roadInfoAt(c.lat, c.lng, v.road, 150);
            if (h.road) o.start(h); else toast('Ingen statlig väg här');
          } else {
            const R = R_(), [E, N] = Sweref.toSweref(c.lat, c.lng);
            const q = R && Engine.nearestOn(R, E, N);
            if (q && q.d <= 250) o.slut(Math.round(q.med));
            else toast('Dra slutnålen närmare samma väg');
          }
          rita(); visaInfo();
        });
      };
      const s0 = startLL();
      if (s0) pin(s0, 'start', PIN_START);
      if (R && v.till != null) pin(llAt(R, v.till), 'slut', PIN_SLUT);
      else if (lage && R && v.med != null && R.lm >= 1) {
        const forslag = v.med < R.lm ? Math.min(R.lm, v.med + 50) : Math.max(0, v.med - 50);
        if (forslag !== v.med) pin(llAt(R, forslag), 'slut', PIN_SLUT, true, forslag);
      }
    }
    function visaInfo() {
      const v = o.valt(), R = R_();
      rensa.classList.toggle('hidden', !((lage === 'slut' || lage === 'fri') && v.till != null));
      if (lage === 'fri') info.textContent = 'Dra den gröna startnålen eller den röda slutnålen';
      else if (lage === 'start') info.innerHTML = v.road && R ? `<span class="dot g"></span>Start · väg ${esc(v.road)} · <b>${v.med != null ? fmtM(v.med) : '–'}</b>` : 'Ingen statlig väg här – flytta kartan';
      else if (lage === 'slut') info.innerHTML = avstand > 250 ? `Flytta nålen till väg ${esc(v.road)}` :
        `<span class="dot r"></span>Slut · <b>${v.till != null ? fmtM(v.till) : '–'}</b>${v.till != null && v.med != null ? ` · sträcka ${fmtM(Math.abs(v.till - v.med))}` : ''}`;
    }
    function vidFlytt() {
      if (!lage || lage === 'fri' || tyst) return;
      // skriver man i sektionsrutorna rör sig kartan bara för att tangentbordet tar plats – då gäller det man skriver
      const a = document.activeElement; if (a && a.tagName === 'INPUT' && o.inne && o.inne.contains(a)) return;
      const c = m.getCenter();
      if (lage === 'start') o.start(roadInfoAt(c.lat, c.lng, o.valt().road, 150));
      else {
        const R = R_(); if (!R) return;
        const [E, N] = Sweref.toSweref(c.lat, c.lng), q = Engine.nearestOn(R, E, N);
        avstand = q ? q.d : 1e9;
        if (q && avstand <= 250) o.slut(Math.round(q.med));
      }
      rita(); visaInfo();
    }
    // när man släpper: dra nålen till vägen
    function snappa() {
      if (!lage || lage === 'fri' || tyst) return;
      const v = o.valt(), R = R_(); let mal = null;
      if (lage === 'start' && R && v.med != null) mal = llAt(R, v.med);
      if (lage === 'slut' && R && v.till != null && avstand <= 250) mal = llAt(R, v.till);
      if (!mal) return;
      const a = m.latLngToContainerPoint(mal), c = m.latLngToContainerPoint(m.getCenter());
      if (a.distanceTo(c) > 1) m.panTo(mal, { animate: true, duration: 0.2 });
    }
    function centrera() {
      if (!m) return;
      tyst = true;
      const v = o.valt(), R = R_(), s0 = startLL();
      if (lage === 'start') {
        // ingen start än men känd väg: börja på vägen – närmast där du står, annars mitt på vägen
        let c = s0;
        if (!c && R) { const q = fix ? Engine.nearestOn(R, fix.E, fix.N) : null; c = llAt(R, q && q.d < 20000 ? q.med : R.lm / 2); }
        m.setView(c || m.getCenter(), Math.max(m.getZoom() || 0, 16), { animate: false });
      }
      else if (lage === 'slut') m.setView(R && v.till != null ? llAt(R, v.till) : s0 || m.getCenter(), Math.max(m.getZoom() || 0, 15), { animate: false });
      else if (R && v.med != null && v.till != null && v.till !== v.med) m.fitBounds(L.latLngBounds(Engine.segment(R, Math.min(v.med, v.till), Math.max(v.med, v.till))), { paddingTopLeft: [16, 36], paddingBottomRight: [16, 8], maxZoom: 16, animate: false });
      else if (s0) m.setView(s0, 15, { animate: false });
      else if (R) { const q = fix ? Engine.nearestOn(R, fix.E, fix.N) : null; m.setView(llAt(R, q && q.d < 20000 ? q.med : R.lm / 2), 12, { animate: false }); }
      else m.setView(map.getCenter(), Math.max(map.getZoom(), 12), { animate: false });
      tyst = false; rita(); visaInfo(); vagSkyltarSk();
    }
    // utanför kartan och sektionsfälten: fäll ihop
    // Det man tryckte på ska stå kvar under fingret när kartan krymper, annars missar trycket (version 36)
    const utanfor = ev => {
      if (!lage || box.contains(ev.target) || (o.inne && o.inne.contains(ev.target))) return;
      const t = ev.target, y0 = t.getBoundingClientRect().top, sc = box.closest('.sheet-body');
      stang();
      if (sc && t.isConnected) { const d = t.getBoundingClientRect().top - y0; if (Math.abs(d) > 1) { sc.style.scrollBehavior = 'auto'; sc.scrollTop += d; sc.style.scrollBehavior = ''; } }
    };
    // drar man i kartan medan tangentbordet är uppe: stäng tangentbordet
    el.addEventListener('pointerdown', () => { const a = document.activeElement; if (a && o.inne && o.inne.contains(a)) a.blur(); }, { passive: true });
    function oppna(l) {
      skapa();
      const v = o.valt();
      if (l === 'slut' && !(R_() && v.med != null)) { toast('Välj start först – slutet sätts på samma väg', 2500); l = 'start'; }
      const forst = !lage; lage = l; if (l === 'start' || l === 'slut') senast = l; avstand = 0;
      box.classList.add('open'); box.classList.toggle('lage-start', l === 'start'); box.classList.toggle('lage-slut', l === 'slut');
      if (o.inne) o.inne.classList.add('sk-aktiv');
      ['dragging', 'touchZoom', 'doubleClickZoom', 'scrollWheelZoom'].forEach(h => m[h].enable());
      m.invalidateSize({ pan: false }); centrera();
      if (forst) {
        document.addEventListener('pointerdown', utanfor, true);
        (o.inne || box).scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
    }
    function stang() {
      if (!m) return;
      lage = null; box.classList.remove('open', 'lage-start', 'lage-slut');
      if (o.inne) o.inne.classList.remove('sk-aktiv');
      document.removeEventListener('pointerdown', utanfor, true);
      ['dragging', 'touchZoom', 'doubleClickZoom', 'scrollWheelZoom'].forEach(h => m[h].disable());
      m.invalidateSize({ pan: false }); centrera();
      o.stangd && o.stangd();
    }
    box.querySelector('.sk-klart').onclick = ev => { ev.stopPropagation(); stang(); };
    box.querySelector('.sk-oppna').onclick = ev => { ev.stopPropagation(); oppna('fri'); };
    rensa.onclick = ev => { ev.stopPropagation(); o.slut(null); rita(); visaInfo(); };
    box.addEventListener('click', ev => { if (!lage && !ev.target.closest('.leaflet-control')) oppna('fri'); });
    return {
      visa() { skapa(); if (lage) stang(); else { m.invalidateSize({ pan: false }); centrera(); } },   // när formuläret öppnas
      oppna, stang, centrera, rita() { rita(); visaInfo(); },
      valjSenast(t) { if (t === 'start' || t === 'slut') senast = t; },
        sistaSektion() { const v = o.valt(); return { road: v.road, med: senast === 'slut' && v.till != null ? v.till : v.med }; },
        get lage() { return lage; }, get karta() { return m; }
    };
  }

  // Ny punkt
  const entrySk = sektionsKarta({
    box: $('entrySk'), inne: $('entrySek'),
    valt: () => draft ? { road: draft.road, med: draft.med, till: draft.till, lat: draft.lat, lon: draft.lon } : {},
    start: info => {
      if (!draft) return;
      const forra = draft.road;
      Object.assign(draft, info, { placed: true });
      if (info.lat != null) draft.rastPos = [info.lat, info.lon];
      if (draft.snap) { draft.lat = draft.snap[0]; draft.lon = draft.snap[1]; }
      if (draft.road !== forra) draft.till = null;
      fillEntryRoad(draft); kartbildPlanera();
    },
    slut: med => { if (!draft) return; draft.till = med; fillEntryRoad(draft); kartbildPlanera(); }
  });
  function placeEntryMap() {
    if (!draft || $('sheetEntry').classList.contains('hidden')) return;
    if (entrySk.lage) entrySk.centrera(); else entrySk.visa();
  }
  $('entryMed').addEventListener('focus', () => entrySk.lage !== 'start' && entrySk.oppna('start'));
  $('entryTill').addEventListener('focus', () => entrySk.lage !== 'slut' && entrySk.oppna('slut'));
  $('entryTill').addEventListener('change', () => { if (entrySk.lage) entrySk.centrera(); });

  // Gå tillbaka till den nål som senast flyttades i formuläret.
  function gvFormTillbaka(e, sparad) {
    if (!e || !e.franGatuvy || !gvStor || $('sheetGv').classList.contains('hidden')) return;
    const p = entrySk.sistaSektion(), R = p.road && Engine.findRoad(p.road), target = sparad && e.invNextMed != null ? e.invNextMed : p.med;
    if (!R || target == null) return;
    const ll = vbPos(R, target); if (!ll) return;
    if (sparad) vb = { R, ll: target, start: null, stopp: null };
    else vb = { R, ll: target, start: e.till != null ? e.med : null, stopp: e.till ?? null };
    gvKalla(false);
    if (gvStor.gaaTill) gvStor.gaaTill(ll[0], ll[1], vagRiktning(R, target));
  }
  function invGatuvyTill(road, med) {
    if (!gvStor || $('sheetGv').classList.contains('hidden')) return;
    const R = Engine.findRoad(road), m = R && Math.max(0, Math.min(R.lm, med)), ll = R && vbPos(R, m);
    if (!R || !ll) return;
    vb = { R, ll: m, start: null, stopp: null }; gvKalla(false);
    if (gvStor.gaaTill) gvStor.gaaTill(ll[0], ll[1], vagRiktning(R, m));
  }
  $('sheetEntry').querySelector('[data-close]').addEventListener('click', () => gvFormTillbaka(draft, false));
  // Samma bildläsare används för filval, släpp och inklistring.
  function bildMal() {
    if (draft && !$('sheetEntry').classList.contains('hidden')) return { typ: 'ny', ref: draft };
    if (pt && !$('sheetPoint').classList.contains('hidden')) return { typ: 'pt', ref: pt };
    return null;
  }
  async function slappBilder(files, mal) {
    busy(true, 'Lägger till bild …');
    try {
      const ph = await readFiles(files);
      if (mal.typ === 'ny' && draft === mal.ref) {
        draft.photos.push(...ph); draft.sel = Math.max(0, draft.photos.length - 1); renderPhotos();
      } else if (mal.typ === 'pt' && pt === mal.ref) {
        ptIdx = ptSlides.length; pt.nya.push(...ph); renderPtImgs();
      }
      if (!ph.length) toast('Bilden kunde inte läsas');
    } finally { busy(false); }
  }
  document.addEventListener('dragover', ev => {
    if (!bildMal() || !Array.from(ev.dataTransfer?.types || []).includes('Files')) return;
    ev.preventDefault(); ev.dataTransfer.dropEffect = 'copy';
  });
  document.addEventListener('drop', ev => {
    const mal = bildMal(), files = Array.from(ev.dataTransfer?.files || []).filter(f => f.type.startsWith('image/'));
    if (!mal || !files.length) return;
    ev.preventDefault(); slappBilder(files, mal);
  });
  document.addEventListener('paste', ev => {
    // Excel och Word kan lägga både text och en bild på urklipp. Låt textfältet använda sin vanliga inklistring och ångra.
    if (ev.defaultPrevented) return;
    if (ev.target?.closest?.('textarea,input,[contenteditable="true"]') && ev.clipboardData?.getData('text/plain')) return;
    const mal = bildMal(), files = Array.from(ev.clipboardData?.items || [])
      .filter(x => x.kind === 'file' && x.type.startsWith('image/')).map(x => x.getAsFile()).filter(Boolean);
    if (!mal || !files.length) return;
    ev.preventDefault(); slappBilder(files, mal);
  });

  // ---------- Helskärm ----------
  // Android: webbläsarens fält döljs (Fullscreen API). iPhone saknar det – där visas hur man lägger appen på hemskärmen.
  // Öppnad från hemskärmen (fristående) behövs ingen knapp.
  {
    const de = document.documentElement, btn = $('btnHel');
    const fristaende = () => matchMedia('(display-mode: standalone), (display-mode: fullscreen)').matches || navigator.standalone === true;
    const iHel = () => !!(document.fullscreenElement || document.webkitFullscreenElement);
    const kanHel = !!(de.requestFullscreen || de.webkitRequestFullscreen);
    const visa = () => { btn.classList.toggle('hidden', fristaende() && !iHel()); btn.classList.toggle('pa', iHel()); btn.title = iHel() ? 'Lämna helskärm' : 'Helskärm'; btn.setAttribute('aria-label', btn.title); };
    btn.onclick = async () => {
      if (iHel()) { (document.exitFullscreen || document.webkitExitFullscreen).call(document); return; }
      if (!kanHel) return $('sheetHel').classList.remove('hidden');
      try { await (de.requestFullscreen ? de.requestFullscreen({ navigationUI: 'hide' }) : de.webkitRequestFullscreen()); }
      catch (e) { $('sheetHel').classList.remove('hidden'); }
    };
    document.addEventListener('fullscreenchange', () => { visa(); setTimeout(() => map.invalidateSize(), 200); });
    document.addEventListener('webkitfullscreenchange', visa);
    visa();
  }

  window.BAS_DEBUG = { map, entrySk, get ptSk() { return ptSk; } };
  async function thumbOf(blob) {
    const bmp = await createImageBitmap(blob); const k = Math.min(1, 480 / Math.max(bmp.width, bmp.height));
    const cv = document.createElement('canvas'); cv.width = Math.round(bmp.width * k); cv.height = Math.round(bmp.height * k);
    cv.getContext('2d').drawImage(bmp, 0, 0, cv.width, cv.height);
    return new Promise(res => cv.toBlob(res, 'image/jpeg', 0.75));
  }
  $('entrySave2').onclick = () => $('entrySave').click();
  async function sparaDraft(auto) {
    if (!draft) return false;
    const silent = !!auto || !!draft.invAuto;
    readForm();
    kontoAnvant(draft.konto);
    if (draft.lat == null) return toast('Väntar på position …');
    if (formInv) draft.status = 'Inventering';
    if (formInv && !prioAv(draft.prio)) {
      if (silent) draft.prio = '3 Medel';
      else { $('prioLbl').scrollIntoView({ behavior: 'smooth', block: 'center' }); $('invPrio').classList.add('need'); setTimeout(() => $('invPrio').classList.remove('need'), 1600); return toast('Välj hur kritiskt det är'); }
    }
    if (!draft.status) { $('statLbl').scrollIntoView({ behavior: 'smooth', block: 'center' }); $('statBox').classList.add('need'); setTimeout(() => $('statBox').classList.remove('need'), 1600); return toast('Välj status'); }
    busy(true, 'Sparar …');
    try {
      clearTimeout(kartBildTimer); await kartbildUppdatera(draft);
      if (draft.rast) draft.road = vagMedRast(draft.road, draft.rast);
      const wmData = { ...draft, kritisk: Status.farg(draft.status), kategori: Status.norm(draft.status), sidaTxt: draft.sida === 'Båda' ? 'Vä+Hö' : draft.sida };
      const wms = [];
      for (const [i, ph] of draft.photos.entries()) {
        if (draft.photos.length > 1) $('busyText').textContent = `Stämplar bild ${i + 1} av ${draft.photos.length} …`;
        wms.push(await Render.watermark(ph, { ...wmData, bildNr: [ph.kartbild ? 'Kartbild (gatuvy)' : '', draft.photos.length > 1 ? `Bild ${i + 1}/${draft.photos.length}` : ''].filter(Boolean).join(' · ') }));
      }
      const q = { ...draft, wms, tumme: wms.length ? await thumbOf(wms[0]) : null }; delete q.photos;
      const invUid = draft.invSessionUid, invRoadSaved = draft.invSessionRoad;
      delete q.invAuto; delete q.invSessionUid; delete q.invSessionRoad; delete q.invNextMed; delete q.invRanges;
      if (draft.do) Ark.LS.set('senasteDo', draft.do);
      await Ark.queue.put(q);
      const skv = Ark.LS.get('skriptv', 0) || 0, varInv = Status.inventering(draft.status);
      const flik = varInv && skv >= 12 ? 'fliken Inventering' : draft.do;
      if (varInv && draft.prio && skv && skv < 13) setTimeout(() => toast('Uppdatera Kod.gs till version 13 så sparas hur kritiskt det är i arket', 5000), 4000);
      gvFormTillbaka(draft, true);
      if (invUid && invRoadSaved) invGruppSparad(invUid, invRoadSaved);
      $('sheetEntry').classList.add('hidden'); draft = null;
      if (varInv && !silent) {
        const queued = invLista().find(p => p.id === Ark.localId(q.uid));
        if (queued) invShowPoint(queued);
      }
      busy(false);
      if (silent) await updateBadge(); else await trySync(true, null, flik, false);
      if (LAGER.punkter !== 'av' && navigator.onLine) applyPoints(true);   // nya punkten syns direkt på kartan
      else if (LAGER.inv === 'pa' && navigator.onLine) Ark.lista().then(l => { pfLista = l; pfGammal = false; applyInvLager(); }).catch(() => {});
      else if (pfLista) pfGammal = true;   // hämtas på nytt när lagret eller Kartlager öppnas
      return true;
    } catch (err) { console.error(err); busy(false); toast('Kunde inte spara: ' + err.message, 5000); return false; }
  }
  $('entrySave').onclick = () => sparaDraft(false);

  // ---------- Synk ----------
  function invCount() {
    return Object.values(invWork.roads).reduce((n, state) => n + (state.groups || []).length, 0);
  }
  function invLocalStatus() {
    if (!invStorageOk) return 'ej sparat';
    if (!Ark.conn()) return 'lokalt · koppla ark';
    if (!navigator.onLine) return 'lokalt · offline';
    return invSyncError ? 'lokalt · försöker igen' : 'lokalt · i kö';
  }
  let synkar = 0;
  function renderBadge(n) {
    const total = n + invCount();
    const badge = $('qBadge');
    badge.classList.toggle('bas-loading', !!synkar);
    badge.textContent = synkar ? 'Synkar …' : total + ' ' + (invSyncError ? 'väntar' : navigator.onLine && Ark.conn() ? 'i kö' : 'lokalt');
    badge.classList.toggle('hidden', !total);
    badge.title = total + ' ändringar väntar på att skickas till arket';
  }
  async function updateBadge() {
    const n = await Ark.queue.count();
    renderBadge(n);
    return n;
  }
  function invRefresh() {
    invSum(); renderGvInvWork();
    if ($('sheetGv').classList.contains('hidden')) invRitaKarta();
    else if (vbMap && $('sheetGv').classList.contains('vb-pa')) vbKartaRita();
    if (pfOppen()) renderInvLager();
    void updateBadge().catch(() => { invSyncError = true; });
  }
  async function trySync(afterSave, okMsg, flik, silent) {
    let n = await updateBadge();
    if (!n) return;
    if (!Ark.conn()) { if (afterSave && !silent) { toast('Sparad i telefonen. Koppla appen till listan så skickas den.', 4000); openSettings('Koppla appen till listan så skickas punkterna.'); } return; }
    if (!navigator.onLine) { if (afterSave && !silent) toast('Sparad – skickas till listan när du har täckning', 3500); return; }
    let r;
    synkar++; renderBadge(n);
    try {
      try { r = await Ark.sync(); }
      catch (err) { if (afterSave && !silent) toast('Sparad i telefonen. Synkroniseringen försöker igen när den kan nå listan.', 4000); return; }
      n = await updateBadge();
      // En ny punkt kan ha hamnat i kön medan den första synken redan läste kön.
      // Skicka den också direkt, men lämna felande poster till nästa normala försök.
      if (n && !r.failed) {
        try {
          const next = await Ark.sync();
          r = { sent: (r.sent || 0) + (next.sent || 0), failed: next.failed || 0,
            lastId: next.lastId || r.lastId, lastError: next.lastError || r.lastError };
          n = await updateBadge();
        } catch (e) {}
      }
      invSyncError = !!r.failed;
    } finally { synkar--; renderBadge(n); }
    if (r.sent && (invLage || LAGER.inv === 'pa') && Ark.conn() && navigator.onLine) {
      // Kvittensen har redan uppdaterat kartan. Hämta bilder och andras samtidiga ändringar i bakgrunden.
      void Ark.lista().then(fresh => {
        pfLista = fresh; if (listCache) listCache = Ark.project(fresh); pfGammal = false;
        invRefresh();
      }).catch(() => { pfGammal = true; });
    }
    if (r.failed) invRefresh();
    if (afterSave && !silent) {
      if (!n && r.lastId) toast(okMsg || `Inlagd i ${flik || 'listan'} som ${r.lastId} ✓`, 3500);
      else if (r.lastError) toast('Sparad i telefonen. Listan svarade: ' + r.lastError, 5000);
      else toast('Sparad – skickas när täckningen är bättre', 3000);
    }
  }
  window.addEventListener('ark-sent', ({ detail: { local, id, rows } }) => {
    if (local && invRecentSel === 'p:' + local) invRecentSel = 'p:' + id;
    if (rows) { pfLista = rows; if (listCache) listCache = Ark.project(pfLista); }
    invSyncError = false; invRefresh();
  });
  function invSchedule(delay = 1200) {
    clearTimeout(invTimer);
    invTimer = setTimeout(invRetryPending, delay);
    void updateBadge().catch(() => { invSyncError = true; });
  }
  async function invRetryPending() {
    if (!invReady || !Ark.conn() || !navigator.onLine) return;
    if (invRetryPromise) { invAgain = true; return invRetryPromise; }
    invRetryPromise = (async () => {
      // Ett listanrop för hela omgången. Arbetet i kartan fortsätter under tiden.
      const pending = Object.entries(invWork.roads).flatMap(([road, state]) => (state.groups || []).map(group => ({ road, uid: group.uid })));
      if (pending.length && !draft && !pt) {
        try {
          const fresh = await Ark.lista();
          pfLista = fresh; if (listCache) listCache = Ark.project(fresh); pfGammal = false;
          for (const x of pending) {
            if (draft || pt || !navigator.onLine) break;
            if (invRoadState(x.road).groups.some(g => g.uid === x.uid)) await invSparaGrupp(x.uid, { auto: true, road: x.road });
          }
        } catch (e) { invSyncError = true; console.warn('Inventering ligger kvar lokalt', e); }
      }
      await trySync(false, null, null, true);
    })();
    try { await invRetryPromise; }
    catch (e) { invSyncError = true; console.warn('Synk väntar', e); }
    finally {
      invRetryPromise = null;
      if (invAgain) { invAgain = false; invSchedule(300); }
      if (invSyncError) invRefresh();
    }
  }
  function invFetchVisible() {
    if (!invReady || LAGER.inv !== 'pa' || !Ark.conn() || !navigator.onLine) return;
    if (Date.now() - (Ark.LS.get('listaCache', null)?.t || 0) < 20000 && !pfGammal) return;
    pfGammal = true;
    void applyInvLager();
  }
  window.addEventListener('online', () => { invSchedule(100); invFetchVisible(); });
  window.addEventListener('offline', () => invRefresh());
  // En annan BAS-flik kan redan ha flyttat eller raderat en grupp.
  window.addEventListener('storage', ev => {
    if (invReady && ev.key === 'bas_listaCache' && ev.newValue) {
      const rows = Ark.LS.get('listaCache', null)?.punkter;
      if (!Array.isArray(rows)) return;
      pfLista = rows;
      if (listCache) listCache = Ark.project(rows);
      invRefresh();
      if (!$('sheetList').classList.contains('hidden') && listCache) {
        renderRoads();
        if (!$('listStep2').classList.contains('hidden')) refreshPicks();
      }
      if (LAGER.punkter !== 'av') void applyPoints(true, rows);
      return;
    }
    if (!invReady || ev.key !== 'bas_' + INV_WORK_KEY || !ev.newValue) return;
    const updated = Ark.LS.get(INV_WORK_KEY, null);
    if (!updated?.roads || !Array.isArray(updated.actions)) return;
    invWork = updated;
    delete $('gvInvQueue').dataset.rendered;
    if (!document.hidden) invRefresh();
  });
  setInterval(() => { if (!document.hidden) void invRetryPending(); }, 60000);
  setTimeout(async () => {
    try {
      const queued = await Ark.queue.restore();
      // Om appen stängdes precis mellan köskrivningen och lokal städning.
      for (const q of queued) if (q.sourceGroup && q.sourceRoad) {
        const s = invRoadState(q.sourceRoad);
        s.groups = s.groups.filter(g => g.uid !== q.sourceGroup);
      }
      if (queued.some(q => q.sourceGroup)) invSaveWork();
    } catch { invSyncError = true; toast('Kunde inte läsa kön. Nya mätningar ligger kvar lokalt.', 5000); }
    const cached = Ark.LS.get('listaCache', null);
    if (!pfLista && cached && cached.punkter) { pfLista = cached.punkter; pfGammal = true; }
    invReady = true; invRefresh(); invSchedule(600);
    void invOpenLink();
  }, 0);

  // ---------- Listan ----------
  // Steg 1: driftområde och väg. Steg 2: punkterna med bild – bocka för rapporten, tryck för att öppna och ändra.
  let listCache = null, listDo = null, pickRoad = null, picks = [];
  const thumbs = new Map();
  const isClosed = p => Status.stangd(p.status);
  const medOf = v => { const t = String(v ?? '').replace(/\D/g, ''); return t ? +t : null; };
  const firstImg = p => String(p.bilder || '').split(/[,\s]+/).filter(Boolean)[0];
  const roadSort = (a, b) => (parseFloat(String(a).replace(/^E/i, '')) || 0) - (parseFloat(String(b).replace(/^E/i, '')) || 0);
  const doOf = p => p.do || 'Östra';
  // Listan följer driftområdet som valts i rutan Karta (version 34). Alla = alla driftområden.
  function myDo() { return DOVAL === 'alla' ? 'Alla' : DOVAL; }
  // Där man står (för Dagsrapport när Alla är valt)
  function gpsDo() {
    const valt = Ark.LS.get('listDo', null); if (valt && valt !== 'Alla') return valt;
    const d = fix && Date.now() - fix.t < 120000 ? Engine.doNear(fix.E, fix.N) : null;
    return (d && d.name) || 'Östra';
  }
  async function reloadList() {
    pfLista = await Ark.lista(); pfGammal = false;
    listCache = Ark.project(pfLista);
    $('listNote').classList.add('hidden');
    Ark.loadKonton(true).catch(() => {});
    renderRoads();
    if (!$('listStep2').classList.contains('hidden')) refreshPicks();
  }
  $('btnList').onclick = async () => {
    if (!Ark.conn()) return openSettings('Koppla appen till listan först.');
    listDo = myDo();
    showStep(1);
    $('sheetList').classList.remove('hidden');
    renderDoChips();
    await loadListUi();
  };
  const implId = () => { const c = Ark.conn(), m = c && /\/s\/([^/]+)\/exec/.exec(c.url); return m ? m[1] : ''; };
  // Hämtar listan. Går det inte: ett nytt försök, sedan sparad lista och en förklaring av vad som är fel.
  let listLoading = false;
  async function loadListUi() {
    if (listLoading) return;
    listLoading = true;
    const status = $('listLoading');
    status.textContent = listCache || Ark.LS.get('listaCache', null)?.punkter ? 'Uppdaterar listan …' : 'Hämtar listan …';
    status.classList.remove('hidden');
    try { await fetchListUi(); }
    finally {
      listLoading = false;
      status.classList.add('hidden');
      if (!$('sheetDag').classList.contains('hidden')) renderDag();
    }
  }
  async function fetchListUi() {
    const cached = Ark.LS.get('listaCache', null);
    if (!listCache && cached?.punkter) listCache = Ark.project(cached.punkter);
    if (listCache) { renderRoads(); if (!$('listStep2').classList.contains('hidden')) refreshPicks(); }
    $('listNote').classList.add('hidden');
    let err = null;
    for (let i = 0; i < 2; i++) {
      try { await reloadList(); return; } catch (e) { err = e; if (!e.natet) break; await new Promise(r => setTimeout(r, 1500)); }
    }
    const d = await Ark.diagnos();
    const why = d.gammal ? `Implementeringen som appen är kopplad till (ID som slutar på …${implId().slice(-6)}) kör en äldre version av skriptet. I Apps Script: Implementera → Hantera implementeringar → välj den implementeringen → pennan → Version: Ny version → Implementera.`
      : d.natet ? 'Får ingen kontakt med arket. Kontrollera täckningen och försök igen.' : `Arket svarade: ${err ? err.message : 'okänt fel'}`;
    if (!listCache && cached && cached.punkter) listCache = Ark.project(cached.punkter);
    const t = cached && new Date(cached.t);
    $('listNote').innerHTML = `<p class="warnmsg">${listCache ? `Visar sparad lista${t ? ` från ${t.toLocaleDateString('sv-SE')} ${t.toLocaleTimeString('sv-SE', { hour: '2-digit', minute: '2-digit' })}` : ''}. ` : 'Kunde inte hämta listan. '}${esc(why)}</p><button class="sec-btn retry" id="listRetry">Försök igen</button>`;
    $('listNote').classList.remove('hidden');
    $('listRetry').onclick = loadListUi;
    if (listCache) renderRoads(); else $('repRoads').innerHTML = '';
  }
  function showStep(n) {
    $('listStep1').classList.toggle('hidden', n !== 1); $('listStep2').classList.toggle('hidden', n !== 2);
    $('pickFoot').classList.toggle('hidden', n !== 2);
    $('listBack').textContent = n === 1 ? 'Stäng' : '‹ Vägar';
    $('listTitle').textContent = n === 1 ? 'Listan' : `Väg ${pickRoad}`;
    $('pickAll').style.visibility = n === 2 ? '' : 'hidden';
  }
  $('listBack').onclick = () => { if (!$('listStep2').classList.contains('hidden')) { showStep(1); renderRoads(); } else $('sheetList').classList.add('hidden'); };
  function renderDoChips() {
    $('repDo').innerHTML = ['Alla'].concat(Engine.DO_LIST()).map(d => `<button data-do="${d}" class="${d === listDo ? 'sel' : ''}">${d}</button>`).join('');
    $('repDo').querySelectorAll('button').forEach(b => b.onclick = () => valjDo(b.dataset.do === 'Alla' ? 'alla' : b.dataset.do));
    $('listInv').classList.toggle('hidden', !invLage);
    $('btnDag').classList.toggle('hidden', invLage);
    $('btnInvRap').classList.toggle('hel', invLage);   // inventeringsrapporten finns i båda lägena (version 36)
  }
  const KORT_ST = { 'Planerad åtgärd': 'Planerad' };
  // Punkterna som listan visar: rätt läge (inventering eller inte) och valt driftområde
  const iListan = p => lageOk(p) && (listDo === 'Alla' || doOf(p) === listDo);
  function renderRoads() {
    if (!listCache) return;
    invNrRakna(listCache);
    const cnt = {}, open = {}, perSt = {};
    listCache.filter(p => p.vag && iListan(p)).forEach(p => {
      cnt[p.vag] = (cnt[p.vag] || 0) + 1;
      if (!isClosed(p)) { open[p.vag] = (open[p.vag] || 0) + 1; const st = Status.norm(p.status), o = perSt[p.vag] = perSt[p.vag] || {}; o[st] = (o[st] || 0) + 1; }
    });
    const roads = Object.keys(cnt).sort(roadSort);
    if (!roads.length) { $('repRoads').innerHTML = `<p class="muted">${invLage ? 'Inga inventeringar' : 'Inga punkter'} i ${listDo === 'Alla' ? 'något driftområde' : listDo} än.</p>`; return; }
    $('repRoads').innerHTML = roads.map(r => {
      const R = Engine.findRoad(r), o = open[r] || 0, k = cnt[r] - o;
      const st = perSt[r] || {}, prickar = Status.namn.filter(x => st[x]).map(x => `<span class="rl-st"><i style="background:${Status.farg(x)}"></i>${st[x]} ${esc(KORT_ST[x] || x)}</span>`).join('');
      const plats = String(r).includes('/') ? String(r).split('/').slice(1).join('/') : '';   // rastplats: 62/Ransäter
      const rubrik = (plats ? esc(plats) + ' · ' : '') + (invLage ? `${o} ID` : o ? `${o} ${o === 1 ? 'öppen punkt' : 'öppna punkter'}` : 'Inga öppna punkter');
      return `<button data-v="${esc(r)}" aria-label="Väg ${esc(r)}"><span class="shield ${R ? R.cls : 'l'}">${esc(R ? R.name : r)}</span><span class="rl-txt"><b>${rubrik}</b>`
        + `${prickar ? `<span class="rl-prickar">${prickar}</span>` : ''}${k ? `<small>${k} ${invLage ? (k === 1 ? 'avslutad' : 'avslutade') : (k === 1 ? 'klar' : 'klara')}</small>` : ''}</span><span class="rl-go" aria-hidden="true">›</span></button>`;
    }).join('');
    $('repRoads').querySelectorAll('button').forEach(b => b.onclick = () => openPick(b.dataset.v));
  }
  function openPick(road) {
    pickRoad = road; picks = [];
    refreshPicks();
    showStep(2); $('listStep2').scrollTop = 0;
  }
  // Bygger om listan för vald väg, behåller bockarna
  function refreshPicks() {
    const was = new Map(picks.map(x => [x.p.id || x.p, x.on]));
    invNrRakna(listCache);
    picks = listCache.filter(p => String(p.vag) === String(pickRoad) && iListan(p))
      .sort((a, b) => invLage ? (invNr.get(a) || 0) - (invNr.get(b) || 0) : (medOf(a.med) ?? 1e9) - (medOf(b.med) ?? 1e9))
      .map(p => ({ p, on: was.has(p.id || p) ? (isClosed(p) ? false : was.get(p.id || p)) : !isClosed(p) }));
    renderPicks();
    Ark.forhamta(picks.filter(x => !isClosed(x.p)).slice(0, 12).map(x => firstImg(x.p))); // stora bilder i förväg
  }
  let visaUtforda = false;   // Utförda punkter syns först när man trycker Visa utförda
  const sekTxt = p => { const m = medOf(p.med), t = medOf(p.till); return m == null ? 'Ingen sektion' : t != null && t !== m ? `${fmtM(m)} – ${fmtM(t)}` : fmtM(m); };
  const NOIMG = '<img class="noimg" src="ingen-bild.jpg" alt="Bild saknas">';
  const imgHtml = id => id ? (thumbs.get(id) ? `<img src="${thumbs.get(id)}" alt="">` : '<span class="spin pk-wait" role="status" aria-label="Laddar miniatyr"></span>') : NOIMG;
  function renderPicks() {
    const item = x => {
      const p = x.p, i = picks.indexOf(x), id = firstImg(p), st = Status.norm(p.status), nr = invLage ? invNr.get(p) : null;
      return `<div class="pick${x.on ? ' on' : ''}${isClosed(p) ? ' closed' : ''}${st === 'Utförd' ? ' utford' : ''}">
        <button class="pk-check" data-i="${i}" aria-label="Med i rapporten"><span class="pk-box"></span></button>
        <button type="button" class="pk-main" data-i="${i}" aria-label="Öppna ${nr ? 'ID ' + nr : 'punkten'} på väg ${esc(p.vag)}">
          <span class="pk-img" data-id="${esc(id || '')}">${imgHtml(id)}</span>
          <span class="pk-txt"><b>${nr ? `<span class="pk-id">ID ${nr}</span>` : ''}${esc(sekTxt(p))}${p.sida ? ' · ' + esc(p.sida) : ''}</b><span class="pk-vad">${esc(p.vad || '–')}</span>
          <small><i class="st" style="background:${Status.farg(st)}"></i>${esc(st)}${p.konto ? ' · ' + esc(kontoKort(p.konto).namn) : ''}</small></span>
           <span class="pk-open-label">${invLage ? 'Öppna ID' : 'Öppna'} ›</span>
        </button></div>`;
    };
    const open = picks.filter(x => !isClosed(x.p)), klara = picks.filter(x => isClosed(x.p));
    const utf = klara.filter(x => Status.norm(x.p.status) === 'Utförd'), ovr = klara.filter(x => Status.norm(x.p.status) !== 'Utförd');
    $('pickList').innerHTML = (picks.length ? '' : '<p class="muted">Inga punkter kvar på vägen.</p>') + open.map(item).join('') +
      (ovr.length ? `<div class="fld-lbl pk-sep">Avslutade</div>` + ovr.map(item).join('') : '') +
      (utf.length ? (visaUtforda ? `<div class="fld-lbl pk-sep">Utförda</div>` + utf.map(item).join('') : '') +
        `<button class="link pk-visa" id="pkVisaUtf">${visaUtforda ? 'Dölj utförda' : `Visa utförda (${utf.length})`}</button>` : '');
    if ($('pkVisaUtf')) $('pkVisaUtf').onclick = () => { visaUtforda = !visaUtforda; renderPicks(); };
    $('pickList').querySelectorAll('.pk-check').forEach(c => c.onclick = () => { const x = picks[+c.dataset.i]; x.on = !x.on; c.closest('.pick').classList.toggle('on', x.on); updatePickCount(); });
    $('pickList').querySelectorAll('.pk-main').forEach(c => c.onclick = ev => {
      ev.preventDefault(); ev.stopPropagation();
      const x = picks[Number(c.dataset.i)];
      if (!x || !x.p) return toast('ID-punkten finns inte kvar i den hämtade listan');
      openPoint(x.p, { fromList: true });
    });
    updatePickCount();
    void loadThumbs((visaUtforda ? picks : [...open, ...ovr]).map(x => firstImg(x.p)));
  }
  function updatePickCount() {
    const n = picks.filter(x => x.on).length, total = picks.length;
    $('pickInfo').textContent = `${listDo === 'Alla' ? 'Alla driftområden' : listDo} · bocka i det som ska med i rapporten · tryck på en punkt för att ändra`;
    $('btnReport').textContent = n ? `${invLage ? 'Inventeringsrapport' : 'Skapa rapport'} (${n} av ${total})` : 'Bocka i minst en punkt';
    $('btnExcel').classList.toggle('hidden', !invLage); $('btnExcel').disabled = !n;
    $('btnReport').disabled = !n;
    $('pickAll').textContent = n ? 'Bocka ur alla' : 'Bocka i alla';
  }
  $('pickAll').onclick = () => { const on = !picks.some(x => x.on); picks.forEach(x => x.on = on); renderPicks(); };
  const b64url = b64 => `data:image/${b64.startsWith('iVBOR') ? 'png' : 'jpeg'};base64,${b64}`;
  // Miniatyrer: de som finns sparade i telefonen visas direkt, resten hämtas 20 åt gången, två anrop samtidigt
  async function loadThumbs(ids) {
    const want = [...new Set(ids.filter(id => id && !thumbs.has(id)))];
    if (!want.length) return;
    const visa = got => {
      for (const [id, b64] of Object.entries(got || {})) {
        if (thumbs.has(id)) continue;
        thumbs.set(id, b64url(b64));
        document.querySelectorAll(`[data-id="${CSS.escape(id)}"]`).forEach(el => el.innerHTML = `<img src="${thumbs.get(id)}" alt="">`);
        // bildspelet i punktvyn: liten bild tills den stora är laddad
        document.querySelectorAll(`[data-bid="${CSS.escape(id)}"]`).forEach(el => {
          if (el.querySelector('img')) return;
          const status = el.querySelector('.pt-wait');
          if (status) { status.classList.remove('pt-wait'); status.classList.add('pt-load'); }
          el.insertAdjacentHTML('afterbegin', `<img src="${thumbs.get(id)}" alt="" decoding="async">`);
        });
      }
    };
    try { visa(await Ark.tummarSparade(want)); } catch (e) {}
    const kvar = want.filter(id => !thumbs.has(id)), delar = [];
    for (let i = 0; i < kvar.length; i += 20) delar.push(kvar.slice(i, i + 20));
    let fel = false;
    const arbeta = async () => { while (delar.length && !fel) { try { visa(await Ark.tummar(delar.shift())); } catch (e) { console.warn('tummar', e); fel = true; } } };
    await Promise.all([arbeta(), arbeta()]);
    const missing = new Set(want.filter(id => !thumbs.has(id)));
    document.querySelectorAll('.pk-wait').forEach(el => {
      if (!missing.has(el.parentElement.dataset.id)) return;
      el.className = 'pk-none'; el.removeAttribute('aria-label'); el.textContent = 'Bild';
    });
  }
  $('openSheet').onclick = () => {
    const c = Ark.conn(); if (!c) return;
    const fl = Ark.LS.get('flikar', {}) || {}, gid = invLage && fl.Inventering != null ? fl.Inventering : fl[listDo];
    window.open(c.arkUrl + (gid != null ? '#gid=' + gid : ''), '_blank', 'noopener');
  };
  $('btnReport').onclick = async () => {
    const sel = picks.filter(x => x.on).map(x => x.p); if (!sel.length) return;
    busy(true, 'Skapar rapport …');
    try {
      await visaLaddning();
      const d = new Date(), stamp = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
      if (invLage) {
        const blob = await Report.inventering(pickRoad, invRader(sel), { progress: t => $('busyText').textContent = t });
        busy(false);
        return await deliver(blob, `Inventering väg ${pickRoad} ${stamp}.pdf`);
      }
      const blob = await Report.make(pickRoad, sel, { onlyOpen: false, progress: t => $('busyText').textContent = t });
      busy(false);
      await deliver(blob, `Rapport väg ${pickRoad} ${listDo} ${stamp}.pdf`);
    } catch (e) { console.error(e); busy(false); toast('Rapporten misslyckades: ' + e.message, 5000); }
  };

  // Inventeringens rader till rapport och Excel: ID, längd och förslag till åtgärd
  const invRader = sel => sel.map(p => ({ ...p, nr: p.localNr || invNr.get(p), langd: medOf(p.till) != null && medOf(p.med) != null ? Math.abs(medOf(p.till) - medOf(p.med)) : null,
    ranges: invPunktArbeten(p), arbete: arbeteNamn(p), fri: p.localState || (arbeteAv(p) ? '' : String(p.forslag || '').trim()), kritisk: prioAv(p.prio) }))
    .sort((a, b) => (Number(a.nr) || 0) - (Number(b.nr) || 0));
  const visaLaddning = () => document.hidden ? Promise.resolve() : new Promise(resolve => requestAnimationFrame(() => setTimeout(resolve, 0)));
  async function skapaExcel(groups) {
    busy(true, 'Skapar Excel …');
    try {
      await visaLaddning();
      return Report.inventeringExcel(groups);
    } finally { busy(false); }
  }
  $('btnExcel').onclick = async () => {
    const sel = picks.filter(x => x.on).map(x => x.p); if (!sel.length) return;
    const d = new Date(), stamp = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    try { await deliver(await skapaExcel([{ road: pickRoad, rows: invRader(sel) }]), `Inventering väg ${pickRoad} ${stamp}.xlsx`); }
    catch (e) { console.error(e); toast('Excel-filen misslyckades: ' + e.message, 5000); }
  };

  // ---------- Inventeringsrapport (version 36): välj vägar fritt. Alla ID på en vald väg är med – tryck på ett ID för att ta bort det. ----------
  // PDF och Excel kan skapas var för sig; arbetsraderna behåller varje arbetes egna MED-intervall.
  const irValda = new Set(), irBort = new Set(), irStangd = new Set();
  let irLokala = [];
  const vagNrAv = p => String(p.vag || '').split('/')[0].trim();
  const pNyckel = p => String(p.id || `${p.vag}|${p.med}|${p.till}|${p.inlagd}`);
  function irPerVag() {
    const rows = Ark.project(listCache || []);
    invNrRakna(rows);
    const per = {};
    [...rows, ...irLokala].filter(p => Status.inventering(p.status) && (listDo === 'Alla' || doOf(p) === listDo))
      .forEach(p => { const v = vagNrAv(p); if (v) (per[v] = per[v] || []).push(p); });
    Object.values(per).forEach(l => l.sort((a, b) => (Number(a.localNr) || invNr.get(a) || 0) - (Number(b.localNr) || invNr.get(b) || 0)));
    return per;
  }
  const langdAv = p => {
    const groups = new Map();
    for (const r of invPunktArbeten(p)) { const k = `${r.type}|${invSideNorm(r.side) || 'Båda'}`; if (!groups.has(k)) groups.set(k, []); groups.get(k).push([Math.min(r.a, r.b), Math.max(r.a, r.b)]); }
    let total = 0;
    for (const ranges of groups.values()) { ranges.sort((x, y) => x[0] - y[0]); let end = -Infinity; for (const [a, b] of ranges) { if (b > end) total += b - Math.max(a, end); end = Math.max(end, b); } }
    return total;
  };
  function irGrupper() {
    const per = irPerVag();
    return Object.keys(per).sort(roadSort).filter(v => irValda.has(v))
      .map(v => ({ road: v, rows: invRader(per[v].filter(p => !irBort.has(pNyckel(p)))) })).filter(g => g.rows.length);
  }
  function renderInvRap() {
    const per = irPerVag(), vagar = Object.keys(per).sort(roadSort);
    [...irValda].forEach(v => { if (!per[v]) irValda.delete(v); });
    const antal = vagar.reduce((a, v) => a + per[v].length, 0);
    $('irDo').textContent = antal ? `${listDo === 'Alla' ? 'Alla driftområden' : listDo} · ${antal} ID på ${vagar.length} ${vagar.length === 1 ? 'väg' : 'vägar'}. Bocka i vägarna som ska med. Alla ID på en vald väg är med – tryck på ett för att ta bort det.`
      : `Inga inventeringar i ${listDo === 'Alla' ? 'något driftområde' : listDo} än. Lägg in dem från gatuvyn (Mät sträcka → Inventering) eller i inventeringsläget.`;
    $('irLista').innerHTML = vagar.map(v => {
      const R = Engine.findRoad(v), l = per[v], val = irValda.has(v), ut = val && !irStangd.has(v);
      const med = l.filter(p => !irBort.has(pNyckel(p))), m = med.reduce((a, p) => a + langdAv(p), 0);
      const rad = `<div class="ir-vag${val ? ' val' : ''}"><button class="ir-chk" data-v="${escI(v)}" aria-pressed="${val}" aria-label="Väg ${escI(v)} med i rapporten"><span class="pk-box"></span></button>`
        + `<button class="ir-vnamn" data-v="${escI(v)}"><span class="shield ${R ? R.cls : 'l'}">${escI(R ? R.name : v)}</span><span class="ir-vt"><b>${val ? `${med.length} av ${l.length} ID` : `${l.length} ID`}</b><small>${(val ? m : l.reduce((a, p) => a + langdAv(p), 0)) ? fmtM(val ? m : l.reduce((a, p) => a + langdAv(p), 0)) : 'Inga sträckor'}</small></span>`
        + `${val ? `<i class="tr-pil${ut ? ' ut' : ''}" aria-hidden="true">›</i>` : ''}</button></div>`;
      const pkt = ut ? `<div class="ir-pkt">${l.map(p => {
        const k = pNyckel(p), on = !irBort.has(k), pr = prioAv(p.prio), mm = medOf(p.med), tt = medOf(p.till);
        return `<button class="ir-p${on ? ' on' : ''}" data-k="${escI(k)}" aria-pressed="${on}"><span class="pk-box"></span><span class="ir-pt"><b><span class="pk-id">ID ${p.localNr || invNr.get(p) || '–'}</span>${mm != null ? fmtM(mm) : 'Ingen sektion'}${tt != null && tt !== mm ? ' – ' + fmtM(tt) : ''}${langdAv(p) ? ` · ${fmtM(langdAv(p))}` : ''}</b>`
          + `<small>${p.localState ? `${escI(p.localState)} · ` : ''}${pr ? `<i class="ir-prio" style="background:${pr.f}"></i>${pr.n} · ` : ''}${escI(arbeteNamn(p))}${p.sida ? ' · ' + escI(p.sida) : ''}${p.vad ? ' · ' + escI(p.vad) : ''}</small></span></button>`;
      }).join('')}</div>` : '';
      return rad + pkt;
    }).join('');
    $('irLista').querySelectorAll('.ir-chk').forEach(b => b.onclick = () => { const v = b.dataset.v; irValda.has(v) ? irValda.delete(v) : (irValda.add(v), irStangd.delete(v)); renderInvRap(); });
    $('irLista').querySelectorAll('.ir-vnamn').forEach(b => b.onclick = () => {
      const v = b.dataset.v;
      if (!irValda.has(v)) { irValda.add(v); irStangd.delete(v); } else irStangd.has(v) ? irStangd.delete(v) : irStangd.add(v);
      renderInvRap();
    });
    $('irLista').querySelectorAll('.ir-p').forEach(b => b.onclick = () => { const k = b.dataset.k; irBort.has(k) ? irBort.delete(k) : irBort.add(k); renderInvRap(); });
    const g = irGrupper(), n = g.reduce((a, x) => a + x.rows.length, 0), m = g.reduce((a, x) => a + x.rows.reduce((b, p) => b + (p.langd || 0), 0), 0);
    $('irInfo').textContent = n ? `${n} ID på ${g.length} ${g.length === 1 ? 'väg' : 'vägar'}${m ? ` · ${fmtM(m)} totalt` : ''}` : (antal ? 'Bocka i minst en väg' : '');
    $('irSkapa').disabled = !n;
    $('irExcel').disabled = !n;
    $('irSkapa').textContent = n ? `PDF (${n} ID)` : 'PDF';
    $('irAlla').onclick = () => { vagar.forEach(v => irValda.add(v)); irStangd.clear(); vagar.forEach(v => irStangd.add(v)); renderInvRap(); };
    $('irInga').onclick = () => { irValda.clear(); renderInvRap(); };
  }
  $('btnInvRap').onclick = async () => {
    if (Object.values(invWork.roads).some(state => state.active)) {
      for (const [road, state] of Object.entries(invWork.roads)) if (state.active) { invRoad = road; invStopAtCurrent(false, true); }
    }
    if (Ark.conn() && navigator.onLine) {
      const button = $('btnInvRap'), status = button.querySelector('small'), label = status.textContent;
      button.disabled = true; status.setAttribute('data-loading', ''); status.textContent = 'Hämtar inventeringar …';
      try { listCache = await Ark.lista(); pfLista = listCache; pfGammal = false; }
      catch (e) { if (!listCache) { const cache = Ark.LS.get('listaCache', null); listCache = cache && Array.isArray(cache.punkter) ? cache.punkter : []; } }
      finally { status.removeAttribute('data-loading'); status.textContent = label; button.disabled = false; }
    } else if (!listCache) { const cache = Ark.LS.get('listaCache', null); listCache = cache && Array.isArray(cache.punkter) ? cache.punkter : []; }
    irLokala = [];
    for (const [road, state] of Object.entries(invWork.roads)) for (const group of state.groups || []) {
      if (!group.ranges || !group.ranges.length) continue;
      irLokala.push({ id: `lokal-${group.uid}`, localNr: invGruppNr(group), localState: 'Ej synkad till arket', vag: road, med: group.a, till: group.b,
        status: 'Inventering', sida: [...new Set(group.ranges.map(x => x.side || 'Båda'))].length === 1 ? group.ranges[0].side : 'Båda',
        forslag: [...new Set(group.ranges.map(x => x.type))].join(' · '), vad: group.ranges.map(x => `${x.type} · ${fmtM(x.a)} → ${fmtM(x.b)} · ${invSidaTxt(x.side)}`).join('\n'),
        invRanges: group.ranges, do: (Engine.findRoad(road) && Engine.doAt(Engine.findRoad(road), group.a)?.name) || Ark.LS.get('senasteDo', 'Östra') });
    }
    irBort.clear();
    renderInvRap(); $('sheetInvRap').classList.remove('hidden'); $('irLista').scrollTop = 0;
  };
  // Liten fråga med Ja/Nej i appens stil
  function fraga(text) {
    return new Promise(res => {
      $('fragaText').textContent = text; $('fraga').classList.remove('hidden');
      const klar = v => { $('fraga').classList.add('hidden'); res(v); };
      $('fragaJa').onclick = () => klar(true); $('fragaNej').onclick = () => klar(false);
    });
  }
  $('irSkapa').onclick = async () => {
    const grupper = irGrupper(); if (!grupper.length) return;
    const d = new Date(), stamp = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    const namn = grupper.length === 1 ? `Inventering väg ${grupper[0].road}` : `Inventering ${grupper.length} vägar`;
    busy(true, 'Skapar inventeringsrapport …');
    try {
      await visaLaddning();
      const blob = await Report.inventeringSamlad(grupper, { progress: t => $('busyText').textContent = t });
      busy(false);
      await deliver(blob, `${namn} ${stamp}.pdf`);
    } catch (e) { console.error(e); busy(false); toast('Rapporten misslyckades: ' + e.message, 5000); }
  };
  $('irExcel').onclick = async () => {
    const grupper = irGrupper(); if (!grupper.length) return;
    const d = new Date(), stamp = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    const namn = grupper.length === 1 ? `Inventering väg ${grupper[0].road}` : `Inventering ${grupper.length} vägar`;
    try { await deliver(await skapaExcel(grupper), `${namn} ${stamp}.xlsx`); }
    catch (e) { console.error(e); toast('Excel-filen misslyckades: ' + e.message, 5000); }
  };

  // ---------- Dagsrapport: alla punkter ett visst datum i ett driftområde ----------
  let dagDo = null;
  const isoDag = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  function dagPunkter() {
    const dat = $('dagDatum').value, med = $('dagAndrade').checked;
    if (!dat || !listCache) return [];
    return listCache.filter(p => lageOk(p) && doOf(p) === dagDo && (String(p.inlagd || '').startsWith(dat) ||
      (med && String(p.andrad || '').startsWith(dat) && p.andradAv !== 'Automatiskt efter 30 dagar')));
  }
  function renderDag() {
    $('dagDo').innerHTML = Engine.DO_LIST().map(d => `<button data-do="${d}" class="${d === dagDo ? 'sel' : ''}">${d}</button>`).join('');
    $('dagDo').querySelectorAll('button').forEach(b => b.onclick = () => { dagDo = b.dataset.do; renderDag(); });
    // bara datum då det finns punkter i valt driftområde, senaste först
    const ant = {}, med = $('dagAndrade').checked;
    (listCache || []).filter(p => lageOk(p) && doOf(p) === dagDo).forEach(p => {
      const dd = new Set([String(p.inlagd || '').slice(0, 10)]);
      if (med && p.andradAv !== 'Automatiskt efter 30 dagar') dd.add(String(p.andrad || '').slice(0, 10));
      dd.forEach(x => { if (/^\d{4}-\d{2}-\d{2}$/.test(x)) ant[x] = (ant[x] || 0) + 1; });
    });
    const datum = Object.keys(ant).sort().reverse().slice(0, 40);
    if (datum.length && !ant[$('dagDatum').value]) $('dagDatum').value = datum[0];
    const MAN = ['jan', 'feb', 'mar', 'apr', 'maj', 'jun', 'jul', 'aug', 'sep', 'okt', 'nov', 'dec'];
    const txt = x => `${+x.slice(8, 10)} ${MAN[+x.slice(5, 7) - 1]}${x.slice(0, 4) !== String(new Date().getFullYear()) ? ' ' + x.slice(0, 4) : ''}`;
    $('dagLista').innerHTML = datum.length ? datum.map(x => `<button data-d="${x}" class="${x === $('dagDatum').value ? 'sel' : ''}">${txt(x)}<small>${ant[x]}</small></button>`).join('')
      : `<p class="hint">Inga punkter i ${dagDo} än.</p>`;
    $('dagLista').querySelectorAll('button').forEach(b => b.onclick = () => { $('dagDatum').value = b.dataset.d; renderDag(); });
    const l = dagPunkter(), vagar = [...new Set(l.map(p => String(p.vag || '–')))].sort(roadSort);
    $('dagInfo').toggleAttribute('data-loading', !listCache && listLoading);
    $('dagInfo').textContent = !listCache ? (listLoading ? 'Hämtar listan …' : 'Listan kunde inte hämtas.') : l.length
      ? `${l.length} ${l.length === 1 ? 'punkt' : 'punkter'} – ${vagar.length === 1 ? 'väg' : 'vägarna'} ${vagar.join(', ')}. Rapporten får karta, lista per väg och bilder.`
      : `Inga punkter ${$('dagAndrade').checked ? 'inlagda eller ändrade' : 'inlagda'} i ${dagDo} den dagen.`;
    $('dagSkapa').disabled = !l.length;
  }
  $('btnDag').onclick = () => { dagDo = listDo === 'Alla' ? gpsDo() : listDo; $('dagDatum').value = ''; renderDag(); $('sheetDag').classList.remove('hidden'); };
  $('dagAndrade').onchange = renderDag;
  $('dagSkapa').onclick = async () => {
    const l = dagPunkter(), dat = $('dagDatum').value; if (!l.length) return;
    busy(true, 'Skapar dagsrapport …');
    try {
      await visaLaddning();
      const blob = await Report.make(null, l, { dag: dat, doNamn: dagDo, andrade: $('dagAndrade').checked, progress: t => $('busyText').textContent = t });
      busy(false);
      await deliver(blob, `Dagsrapport ${dagDo} ${dat}.pdf`);
    } catch (e) { console.error(e); busy(false); toast('Dagsrapporten misslyckades: ' + e.message, 5000); }
  };

  // ---------- En punkt: visa, ändra, avför, lägg till bilder ----------
  let pt = null;
  const PT_FALT = ['vag', 'vad', 'konto', 'status', 'sida', 'med', 'till', 'do', 'forslag', 'gatuvy', 'prio'];
  $('ptDo').innerHTML = Engine.DO_LIST().map(d => `<option value="${d}">${d}</option>`).join('');
  // Skriptet (version 8) gör observationer till 4 Genomförd 30 dagar efter att de lades in
  function arkivText(p) {
    if ((Ark.LS.get('skriptv', 0) || 0) < 8 || String(p.status || '').trim().toLowerCase() !== 'observation') return '';
    const m = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(String(p.inlagd || '')); if (!m) return '';
    const d = new Date(+m[1], +m[2] - 1, +m[3] + 31);
    return `Blir ${(Ark.LS.get('skriptv', 0) || 0) >= 10 ? 'Avslutad' : 'Utförd'} automatiskt runt ${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }
  function openPoint(p, opts) {
    const orig = { vag: String(p.vag || ''), vad: p.vad || '', konto: p.konto || '', status: Status.norm(p.status), sida: p.sida || '', med: medOf(p.med), till: medOf(p.till), do: doOf(p), forslag: p.forslag || '', gatuvy: p.gatuvy || '', prio: p.prio || '' };
    const v = { ...orig, ...(opts && opts.values || {}) };
    pt = { p, v, orig, nya: [], invSessionUid: opts && opts.invSessionUid, invSessionRoad: opts && opts.invSessionRoad, invNextMed: opts && opts.invNextMed, invAuto: !!(opts && opts.invAuto), invMergeIds: opts && opts.invMergeIds || [] }; ptIdx = 0;
    formInv = invLage || Status.inventering(p.status);
    const R = Engine.findRoad(v.vag);
    setShield($('ptShield'), R ? { name: R.name, cls: R.cls } : (v.vag ? { name: v.vag, cls: 'l' } : null));
    $('ptVag').value = v.vag || '';
    $('ptMeta').textContent = [p.id || 'Saknar ID', vdText(Engine.findRoad(v.vag), medOf(v.med))].filter(Boolean).join(' · ');
    $('ptTitle').textContent = sekTxt({ ...p, med: v.med, till: v.till });
    $('ptDo').value = v.do; $('ptMed').value = v.med ?? ''; $('ptTill').value = v.till ?? ''; $('ptVad').value = v.vad; $('ptForslag').value = v.forslag;
    $('ptInfo').textContent = [p.av && `Inlagd av ${p.av}${p.inlagd ? ' ' + p.inlagd : ''}`, p.andrad && p.andrad !== p.inlagd && `Ändrad ${p.andrad}${p.andradAv ? ' av ' + p.andradAv : ''}`, arkivText(p)].filter(Boolean).join(' · ');
    const pos = ptPos();
    $('ptNav').href = pos ? `https://www.google.com/maps/dir/?api=1&destination=${pos.lat.toFixed(6)},${pos.lon.toFixed(6)}` : '#';
    $('ptNav').classList.toggle('hidden', !pos); $('ptMap').classList.toggle('hidden', !pos);
    $('ptVy').classList.toggle('hidden', !pos && !v.gatuvy); visaGatuvy(false);
    $('ptSave').disabled = $('ptSave2').disabled = !p.id;
    $('ptRemove').classList.toggle('hidden', Status.norm(p.status) === 'Avförd');
    $('ptRemove').disabled = !p.id;
    $('ptRemove').textContent = !p.id ? 'Saknar ID i arket' : Status.inventering(p.status) ? 'Ta bort hela inventerings-ID:t' : 'Ta bort punkt';
    renderPt(); renderPtImgs();
    $('sheetPoint').classList.remove('hidden');
    const fa = String(p.bilder || '').split(/[,\s]+/).filter(Boolean).length;
    if ((opts && opts.gatuvy && (pos || v.gatuvy)) || (Gatuvy.las(v.gatuvy) && fa <= 1)) visaGatuvy(true);
    setTimeout(() => ptSk.visa(), 60);
    $('sheetPoint').querySelector('.sheet-body').scrollTop = 0;
    if (!p.id) toast('Raden saknar ID i arket – installera Kod.gs version 6 för att kunna ändra', 5000);
  }
  function ptPos() {
    const R = pt && Engine.findRoad(pt.v.vag), m = pt && medOf(pt.v.med);
    const q = R && m != null ? Engine.pointAt(R, Math.min(m, R.lm), 'med') : null;
    if (!q) return null; const [lat, lon] = Sweref.toWgs(q.E, q.N); return { lat, lon, E: q.E, N: q.N, mot: q.mot, R };
  }
  // ---------- Gatuvy (Googles Street View) i en ruta i punktvyn – man lämnar inte appen ----------
  // Nyckeln ligger i skriptegenskapen GATUVY i Apps Script (Kod.gs version 9) och följer med kontolistan.
  // Kameran tittar längs vägen i MED-riktning, vriden en bit åt den sida punkten gäller.
  // Riktningen gatubilden öppnas i: vägens MED-riktning, vriden mot den sida punkten ligger på
  function ptRiktning(pos) {
    const q = Engine.pointAt(pos.R, Math.min(medOf(pt.p.med), pos.R.lm), 'med');
    let h = q ? q.bearing : 0;
    if (pt.v.sida === 'Vä') h -= 35; else if (pt.v.sida === 'Hö') h += 35;
    return (Math.round(h) + 360) % 360;
  }
  // Nyckeln följer med kontolistan. Saknas den (appen startade före bytet) hämtas den nu.
  async function hamtaNyckel() {
    if (!Gatuvy.nyckel() && Ark.conn()) { try { await Ark.loadKonton(true); } catch (e) {} }
    return !!Gatuvy.nyckel();
  }
  // Bilder och Gatuvy delar plats överst i punktvyn: knapparna växlar mellan dem.
  // Har punkten en sparad vy (kolumnen Gatuvy, Kod.gs version 10) visas den först, gratis via inbäddningen.
  // Ändra vyn öppnar den fullständiga gatuvyn med sektionsruta, där Spara den här vyn väljer en ny.
  let gvPt = null;
  const kanSparaVy = () => (Ark.LS.get('skriptv', 0) || 0) >= 10;
  async function visaGatuvy(on, utforska) {
    const box = $('ptGatuvy');
    $('ptVy').querySelectorAll('button').forEach(b => b.classList.toggle('sel', (b.dataset.v === 'gatuvy') === on));
    $('ptGal').classList.toggle('hidden', on); $('ptDots').classList.toggle('hidden', on);
    box.classList.toggle('hidden', !on);
    if (gvPt) { gvPt.stang(); gvPt = null; }
    if (!on) { box.innerHTML = ''; return; }
    const pos = ptPos(), sparad = Gatuvy.las(pt.v.gatuvy);
    if (!pos && !sparad) { box.innerHTML = '<p class="gv-not">Punkten saknar väg och sektion, så det finns ingen plats att visa.</p>'; return; }
    if (!Gatuvy.nyckel()) { box.innerHTML = '<p class="gv-not bas-loading" role="status">Hämtar gatuvyn …</p>'; await hamtaNyckel(); if (box.classList.contains('hidden')) return; }
    const vy = document.createElement('div'), fot = document.createElement('div');
    fot.className = 'gv-fot';
    box.replaceChildren(vy);
    const visaSparad = sparad && !utforska;
    const o = visaSparad ? { ...sparad, inbaddad: true }
      : sparad ? { ...sparad, vag: pos ? pos.R.name : null } : { lat: pos.lat, lon: pos.lon, heading: ptRiktning(pos), vag: pos.R.name };
    const k = await Gatuvy.visa(vy, o);
    if (box.classList.contains('hidden')) { k.stang(); return; }
    gvPt = k;
    if (!Gatuvy.nyckel()) return;
    const knapp = (txt, fn, cls) => { const b = document.createElement('button'); b.className = cls || 'link'; b.textContent = txt; b.onclick = fn; return b; };
    const flerAr = () => knapp('Fler år', () => { const i = gvPt && gvPt.info && gvPt.info(); oppnaFlerAr((i && Gatuvy.lank(i)) || pt.v.gatuvy || panoLank(pos && { lat: pos.lat, lon: pos.lon, heading: ptRiktning(pos) })); });
    if (visaSparad) {
      fot.append(document.createTextNode('Sparad gatuvy – så här såg det ut när vyn valdes. Bilden hämtas från Google varje gång. '),
        knapp('Ändra vyn', () => visaGatuvy(true, true)), document.createTextNode(' · '), flerAr());
    } else {
      fot.append(document.createTextNode(`Googles gatubild närmast väg ${String(pt.p.vag || '')} · ${fmtM(medOf(pt.p.med))}, ofta några år gammal. Dra för att se dig om, tryck på pilarna för att flytta dig. `), flerAr(), document.createTextNode(' '));
      if (kanSparaVy() && pt.p.id && !k.enkel) fot.append(knapp('Spara den här vyn', () => {
        const i = gvPt && gvPt.info(), u = Gatuvy.lank(i);
        if (!u) return toast('Vänta tills gatubilden har laddats');
        pt.v.gatuvy = u; toast('Vyn är vald – tryck Spara längst ner', 3500);
      }, 'sec-btn gv-spara'));
    }
    box.appendChild(fot);
  }
  $('ptVy').querySelectorAll('button').forEach(b => b.onclick = () => visaGatuvy(b.dataset.v === 'gatuvy'));
  function renderPt() {
    const v = pt.v;
    statusKnappar($('ptStat'), PT_STATUS(v.status), v.status, x => { v.status = x; renderPt(); });
    const invV = Status.inventering(v.status);
    $('sheetPoint').classList.toggle('inv-form', invV);
    if (invV) invValRita($('ptInvArbete'), $('ptInvPrio'), () => v, o => { Object.assign(v, o); if ('forslag' in o) $('ptForslag').value = v.forslag || ''; renderPt(); });
    $('ptForslagF').classList.toggle('hidden', invV ? (!v.forslag || !!arbeteAv(v)) : (v.status !== 'Inventering' && !v.forslag));
    document.querySelectorAll('#ptSide button').forEach(b => {
      b.classList.toggle('sel', v.sida === b.dataset.v);
      b.onclick = () => { v.sida = v.sida === b.dataset.v ? '' : b.dataset.v; renderPt(); };
    });
    kontoPick($('ptKq'), $('ptKonto'), () => v.konto, x => v.konto = x);
  }
  // ---------- Bilderna i punktvyn: svep mellan dem ----------
  // Små bilder visas direkt, bilder i full storlek laddas i bakgrunden (den som visas först)
  // och sparas i telefonen så att de kommer direkt nästa gång.
  const ptThumbUrls = [], fullUrl = new Map();
  let ptSlides = [], ptIdx = 0, ptKo = Promise.resolve();
  const bildSrc = id => fullUrl.get(id) || thumbs.get(id) || '';
  function slideMedia(id) {
    const src = bildSrc(id);
    return src ? `<img src="${src}" alt="" decoding="async">${fullUrl.has(id) ? '' : '<span class="pt-load" data-loading role="status">Laddar bild …</span>'}` : '<span class="pt-wait" data-loading role="status">Laddar bild …</span>';
  }
  function renderPtImgs() {
    ptThumbUrls.splice(0).forEach(u => URL.revokeObjectURL(u));
    const ids = String(pt.p.bilder || '').split(/[,\s]+/).filter(Boolean);
    ptSlides = ids.map(id => ({ id })).concat(pt.nya.map((b, i) => { const u = URL.createObjectURL(b); ptThumbUrls.push(u); return { ny: i, url: u }; }));
    const tr = $('ptImgs');
    tr.innerHTML = ptSlides.map((x, i) => x.id
      ? `<button class="pt-slide" data-i="${i}" data-bid="${esc(x.id)}">${slideMedia(x.id)}</button>`
      : `<div class="pt-slide ny" data-i="${i}"><img src="${x.url}" alt=""><span class="ny-tag">Ny</span><button class="del" data-ny="${x.ny}" title="Ta bort">✕</button></div>`).join('')
      || `<div class="pt-slide tom">${NOIMG}</div>`;
    tr.querySelectorAll('.pt-slide[data-bid]').forEach(b => b.onclick = () => oppnaVisare(+b.dataset.i));
    tr.querySelectorAll('.ny .del').forEach(b => b.onclick = ev => { ev.stopPropagation(); pt.nya.splice(+b.dataset.ny, 1); renderPtImgs(); });
    const fler = ptSlides.length > 1;
    $('ptDots').innerHTML = fler ? ptSlides.map(() => '<i></i>').join('') : '';
    ['ptPrev', 'ptNext', 'ptCount'].forEach(k => $(k).classList.toggle('hidden', !fler));
    ptIdx = Math.min(ptIdx, Math.max(0, ptSlides.length - 1)); tr.scrollLeft = ptIdx * tr.clientWidth; ptVisaIdx();
    loadThumbs(ids.filter(id => !fullUrl.has(id)));
    laddaFulla(ids);
  }
  function ptVisaIdx() {
    $('ptCount').textContent = `${ptIdx + 1} / ${ptSlides.length}`;
    $('ptDots').querySelectorAll('i').forEach((d, i) => d.classList.toggle('on', i === ptIdx));
    $('ptPrev').disabled = ptIdx === 0; $('ptNext').disabled = ptIdx >= ptSlides.length - 1;
  }
  { let raf = 0; $('ptImgs').addEventListener('scroll', () => { cancelAnimationFrame(raf); raf = requestAnimationFrame(() => {
      const tr = $('ptImgs'), i = Math.round(tr.scrollLeft / Math.max(1, tr.clientWidth));
      if (i !== ptIdx && i >= 0 && i < ptSlides.length) { ptIdx = i; ptVisaIdx(); const x = ptSlides[i]; if (x && x.id) laddaFulla([x.id]); }
    }); }, { passive: true }); }
  const ptGaTill = i => { const tr = $('ptImgs'); tr.scrollTo({ left: Math.max(0, Math.min(ptSlides.length - 1, i)) * tr.clientWidth, behavior: 'smooth' }); };
  $('ptPrev').onclick = () => ptGaTill(ptIdx - 1);
  $('ptNext').onclick = () => ptGaTill(ptIdx + 1);
  // en eller två bilder åt gången, i den ordning de behövs
  function laddaFulla(ids) {
    const kvar = ids.filter(id => id && !fullUrl.has(id));
    if (!kvar.length) return;
    ptKo = ptKo.then(async () => {
      for (let i = 0; i < kvar.length; i += 2) await Promise.all(kvar.slice(i, i + 2).map(async id => {
        if (fullUrl.has(id)) return;
        const selector = `[data-bid="${CSS.escape(id)}"] :is(.pt-load, .pt-wait)`;
        document.querySelectorAll(selector).forEach(el => { el.setAttribute('data-loading', ''); el.textContent = 'Laddar bild …'; });
        try { fullUrl.set(id, URL.createObjectURL(await Ark.bild(id))); visaFull(id); }
        catch (e) {
          document.querySelectorAll(selector).forEach(el => { el.removeAttribute('data-loading'); el.textContent = 'Bilden kunde inte hämtas.'; });
          console.warn('bild', id, e);
        }
      }));
    });
  }
  function visaFull(id) {
    document.querySelectorAll(`[data-bid="${CSS.escape(id)}"]`).forEach(el => {
      const img = el.querySelector('img');
      if (img) img.src = fullUrl.get(id); else el.insertAdjacentHTML('afterbegin', `<img src="${fullUrl.get(id)}" alt="" decoding="async">`);
      el.querySelectorAll('.pt-load, .pt-wait').forEach(x => x.remove());
    });
  }
  // helskärm: samma bilder, svep åt sidan, tryck på ✕ eller utanför för att stänga
  function oppnaVisare(i) {
    const vis = ptSlides.map((x, j) => ({ ...x, j })).filter(x => x.id);
    const start = Math.max(0, vis.findIndex(x => x.j === i));
    $('viewerTrack').innerHTML = vis.map(x => `<div class="v-slide" data-bid="${esc(x.id)}">${slideMedia(x.id)}</div>`).join('');
    $('viewer').classList.remove('hidden');
    const tr = $('viewerTrack'); tr.scrollLeft = start * tr.clientWidth;
    const rakna = () => { const k = Math.round(tr.scrollLeft / Math.max(1, tr.clientWidth)); $('viewerCount').textContent = vis.length > 1 ? `${k + 1} / ${vis.length}` : ''; if (vis[k]) laddaFulla([vis[k].id]); };
    tr.onscroll = rakna; rakna();
  }
  async function ptAddPhotos(ev) {
    const files = [...(ev.target.files || [])]; ev.target.value = '';
    if (!files.length || !pt) return;
    busy(true, 'Lägger till bild …'); pt.nya.push(...await readFiles(files)); busy(false); ptIdx = ptSlides.length; renderPtImgs();   // visa den nya bilden
  }
  $('ptVag').addEventListener('input', () => { const t = $('ptVag').value.trim(), R = t && Engine.findRoad(t.replace(',', '.')); setShield($('ptShield'), R ? R : t ? { name: t, cls: 'l' } : null); });
  $('ptCam').onchange = ptAddPhotos; $('ptLib').onchange = ptAddPhotos;
  $('viewerClose').onclick = () => $('viewer').classList.add('hidden');
  $('viewer').onclick = ev => { if (ev.target.id === 'viewer' || ev.target.classList.contains('v-slide')) $('viewer').classList.add('hidden'); };
  $('ptBack').onclick = () => {
    if (ptChanged() && !confirm('Stänga utan att spara ändringarna?')) return;
    visaGatuvy(false); $('sheetPoint').classList.add('hidden'); pt = null;
  };
  function ptRead() {
    const v = pt.v;
    const [nr, ...rest] = $('ptVag').value.trim().split('/'), plats = rest.join('/').trim();
    const vt = nr.trim().replace(',', '.').toUpperCase(), VR = vt && Engine.findRoad(vt);
    v.vag = (VR ? VR.name : vt) + (plats ? '/' + plats : '');
    v.vad = $('ptVad').value.trim(); v.forslag = $('ptForslag').value.trim(); v.med = medOf($('ptMed').value); v.till = medOf($('ptTill').value); v.do = $('ptDo').value;
    if (v.till != null && v.med != null && v.till < v.med) { const t = v.till; v.till = v.med; v.med = t; }
    if (v.till === v.med) v.till = null;
  }
  function ptChanged() {
    if (!pt) return false; ptRead();
    return pt.nya.length > 0 || PT_FALT.some(k => (pt.v[k] ?? '') !== (pt.orig[k] ?? ''));
  }
  async function ptSave(extra) {
    if (!pt || !pt.p.id) return;
    ptRead(); Object.assign(pt.v, extra || {});
    if (pt.v.konto !== pt.orig.konto) kontoAnvant(pt.v.konto);
    const falt = {};
    PT_FALT.forEach(k => { if ((pt.v[k] ?? '') !== (pt.orig[k] ?? '')) falt[k] = pt.v[k] ?? ''; });
    if (!Object.keys(falt).length && !pt.nya.length) {
      const invUid = pt.invSessionUid, invRoadSaved = pt.invSessionRoad, invNextMed = pt.invNextMed, invMergeIds = pt.invMergeIds || [], primaryId = pt.p.id, invAuto = !!pt.invAuto;
      try {
        if (invMergeIds.length) { busy(true, 'Slår ihop överlappande ID …'); await invQueueMergeDuplicates(primaryId, invMergeIds); if (!invAuto) await trySync(true, 'Överlappande ID:n har slagits ihop ✓'); }
      } catch (err) { busy(false); return toast('Kunde inte slå ihop ID:n: ' + err.message, 5000); }
      busy(false); $('sheetPoint').classList.add('hidden'); pt = null;
      if (invUid && invRoadSaved) { invGruppSparad(invUid, invRoadSaved); if (!invAuto && invNextMed != null) invGatuvyTill(invRoadSaved, invNextMed); }
      return;
    }
    busy(true, 'Sparar …');
    try {
      let wms = [], tumme = null;
      if (pt.nya.length) {
        const pos = ptPos(), v = pt.v, R = pos && pos.R;
        const data = { road: pt.p.vag, cls: R ? R.cls : 'l', med: v.med, till: v.till, sidaTxt: v.sida === 'Båda' ? 'Vä+Hö' : v.sida, kritisk: Status.farg(v.status),
          kategori: Status.norm(v.status), created: Date.now(), mot: pos ? pos.mot : null, E: pos ? pos.E : 0, N: pos ? pos.N : 0,
          lat: pos ? pos.lat : null, lon: pos ? pos.lon : null, do: v.do, text: v.vad };
        for (const [i, ph] of pt.nya.entries()) { $('busyText').textContent = `Stämplar bild ${i + 1} av ${pt.nya.length} …`; wms.push(await Render.watermark(ph, { ...data, bildNr: '' })); }
        if (!firstImg(pt.p)) tumme = await thumbOf(wms[0]);
      }
      const invUid = pt.invSessionUid, invRoadSaved = pt.invSessionRoad, invNextMed = pt.invNextMed, invMergeIds = pt.invMergeIds || [], primaryId = pt.p.id, invAuto = !!pt.invAuto;
      await Ark.queue.put({ uid: crypto.randomUUID(), typ: 'andra', created: Date.now(), id: pt.p.id, falt, wms, tumme });
      if (invMergeIds.length) await invQueueMergeDuplicates(primaryId, invMergeIds);
      // visa ändringen direkt i listan
      const p = pt.p;
      Object.keys(falt).forEach(k => p[k] = falt[k] == null ? '' : String(falt[k]));
      p.andrad = 'nu'; p.andradAv = Ark.namn();
      if (invUid && invRoadSaved) { invGruppSparad(invUid, invRoadSaved); if (!invAuto && invNextMed != null) invGatuvyTill(invRoadSaved, invNextMed); }
      $('sheetPoint').classList.add('hidden'); pt = null;
      busy(false);
      if (!$('listStep2').classList.contains('hidden')) refreshPicks();
      if (invAuto) await updateBadge(); else await trySync(true, 'Ändringen är sparad i listan ✓');
      if (wms.length) reloadList().catch(() => {});
      if (LAGER.punkter !== 'av') applyPoints(true);
    } catch (err) { console.error(err); busy(false); toast('Kunde inte spara: ' + err.message, 5000); }
  }
  $('ptSave').onclick = () => ptSave();
  $('ptSave2').onclick = () => $('ptSave').click();
  // Sektionskartan i punktvyn: läser och skriver väg- och sektionsfälten
  const ptVagNamn = () => { const t = $('ptVag').value.split('/')[0].trim().replace(',', '.').toUpperCase(), R = t && Engine.findRoad(t); return R ? R.name : t; };
  const ptSk = sektionsKarta({
    box: $('ptSk'), inne: $('ptSek'),
    valt: () => ({ road: ptVagNamn() || null, med: medOf($('ptMed').value), till: medOf($('ptTill').value) }),
    start: info => {
      if (!info.road) return;
      const forra = ptVagNamn();
      $('ptVag').value = info.road; $('ptMed').value = info.med;
      if (info.road !== forra) $('ptTill').value = '';
      const R = Engine.findRoad(info.road); setShield($('ptShield'), R || { name: info.road, cls: 'l' });
    },
    slut: med => { $('ptTill').value = med ?? ''; }
  });
  $('ptMed').addEventListener('focus', () => ptSk.lage !== 'start' && ptSk.oppna('start'));
  $('ptTill').addEventListener('focus', () => ptSk.lage !== 'slut' && ptSk.oppna('slut'));
  ['ptMed', 'ptTill', 'ptVag'].forEach(id => $(id).addEventListener('change', () => ptSk.lage ? ptSk.centrera() : ptSk.rita()));
  async function ptRemove() {
    const current = pt, p = current?.p, button = $('ptRemove');
    if (!p?.id || button.disabled || !$('fraga').classList.contains('hidden')) return;
    button.disabled = true;
    try {
      const what = Status.inventering(p.status) ? 'hela inventerings-ID:t med alla arbeten' : 'punkten';
      if (!await fraga(`Ta bort ${what} på väg ${p.vag} (${sekTxt(p)})? Historiken finns kvar i arket.`) || pt !== current) return;
      // Spara bara avförandet. Även ett ofullständigt formulär ska gå att ta bort utan att ändra övriga fält.
      const id = Ark.resolveId(p.id);
      await Ark.queue.put({ uid: crypto.randomUUID(), typ: 'andra', created: Date.now(), id, falt: { status: 'Avförd' } });
      if (pt === current) {
        visaGatuvy(false); $('sheetPoint').classList.add('hidden'); pt = null;
      }
      const rows = pfLista || listCache || [];
      if (listCache) listCache = Ark.project(listCache);
      if (listCache && !$('sheetList').classList.contains('hidden')) {
        renderRoads();
        if (!$('listStep2').classList.contains('hidden')) refreshPicks();
      }
      if (invRecentSel === 'p:' + p.id) { invRecentSel = ''; invForhandsvisa(null); }
      map.closePopup(); invRefresh();
      if (LAGER.punkter !== 'av') void applyPoints(true, rows);
      toast(navigator.onLine ? 'Borttagen · synkar med listan' : 'Borttagen lokalt · synkar när du har täckning', 3500);
      void trySync(true, 'Borttagen från listan ✓').catch(() => invSchedule(1200));
    } catch (e) { toast('Kunde inte ta bort punkten. ' + e.message, 5000); }
    finally { button.disabled = false; }
  }
  $('ptRemove').onclick = ptRemove;
  $('ptMap').onclick = () => {
    if (!pt) return;
    if (Status.inventering(pt.p.status) && invShowPoint(pt.p)) {
      visaGatuvy(false);
      $('sheetPoint').classList.add('hidden'); $('sheetList').classList.add('hidden'); pt = null;
      return;
    }
    const pos = ptPos(); if (!pos) return;
    $('sheetPoint').classList.add('hidden'); $('sheetList').classList.add('hidden'); pt = null;
    pauseFollow(true);
    searchLayer.clearLayers();
    L.marker([pos.lat, pos.lon], { icon: PIN }).addTo(searchLayer);
    map.setView([pos.lat, pos.lon], 16);
  };

  // ---------- Inställningar ----------
  async function deliver(blob, name) {
    const file = new File([blob], name, { type: blob.type });
    if (matchMedia('(pointer: coarse)').matches && navigator.canShare && navigator.canShare({ files: [file] })) {
      try { await navigator.share({ files: [file], title: name }); return; } catch (e) { if (e.name === 'AbortError') return; }
    }
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; document.body.appendChild(a); a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 5000);
  }
  function openSettings(msg) {
    const c = Ark.conn();
    $('setName').value = Ark.namn();
    $('setName').disabled = !!(c && c.personlig); $('nameHint').classList.toggle('hidden', !(c && c.personlig));
    $('setCode').value = '';
    $('connInfo').innerHTML = (msg ? `<p class="warnmsg">${esc(msg)}</p>` : '') +
      (c ? `<p>✓ Kopplad till <b>${esc(c.ark)}</b></p><p class="muted" id="skriptInfo" role="status"><span class="bas-loading">Kontrollerar skriptet …</span></p>` : '<p>Inte kopplad till någon lista än.</p>');
    $('sheetSettings').classList.remove('hidden'); visaRastInfo();
    const el = $('skriptInfo');
    if (el) Ark.diagnos().then(d => { visaRastInfo();
      if (!el.isConnected) return;
      const id = implId(), kort = id ? `Implementerings-ID: ${esc(id.slice(0, 8))}…${esc(id.slice(-6))}` : '';
      el.innerHTML = (d.ok ? `Skriptversion ${d.v} ✓` : d.gammal ? `<span class="warnmsg">Implementeringen kör en äldre skriptversion – appen behöver ${Ark.BEHOV}. Gör Ny version på just den implementeringen i Apps Script.</span>` : `<span class="warnmsg">Får ingen kontakt med arket just nu.</span>`) + (kort ? `<br><small>${kort}</small>` : '');
    });
  }
  function visaRastInfo() {
    const l = Ark.LS.get('rast', []) || [], v = Ark.LS.get('skriptv', 0) || 0;
    $('rastInfo').textContent = !Ark.conn() ? 'Koppla appen till listan först.' : v < 9 ? 'Rastplatser kräver Kod.gs version 9 i arket.'
      : l.length ? `${l.length} ${l.length === 1 ? 'rastplats' : 'rastplatser'}: ${l.map(r => r.namn + (r.vag ? ' (' + r.vag + ')' : '')).join(', ')}` : 'Inga rastplatser inlagda än.';
  }
  $('btnSettings').onclick = () => openSettings();
  $('setSave2').onclick = () => $('setSave').click();
  $('setSave').onclick = async () => {
    const code = $('setCode').value.trim();
    const name = $('setName').value.trim();
    if (!name && !code) return toast('Skriv ditt namn');
    if (name && !$('setName').disabled) Ark.setNamn(name);
    routePlanner.sync();
    if (code) {
      busy(true, 'Kopplar …');
      try { const c = await Ark.connect(code); routePlanner.sync(); planUI?.refresh(); WorkRegister.refresh().catch(()=>{}); toast(`Kopplad till ${c.ark}${c.personlig ? ' som ' + Ark.namn() : ''} ✓`); if (!Ark.namn()) { busy(false); return openSettings('Kopplad. Skriv ditt namn så syns det i listan.'); } }
      catch (e) { busy(false); return toast('Kunde inte koppla: ' + e.message, 5000); }
      busy(false);
    }
    $('sheetSettings').classList.add('hidden');
    invSchedule(0);
  };
  // Kopplingslänk: …/#koppla=…
  (async () => {
    if (!/koppla(=|%3D)/i.test(location.hash + location.search)) return;
    const code = location.hash + ' ' + location.search; history.replaceState(null, '', location.pathname);
    busy(true, 'Kopplar till listan …');
    try {
      const c = await Ark.connect(code); routePlanner.sync(); planUI?.refresh(); WorkRegister.refresh().catch(()=>{}); busy(false); invSchedule(0);
      if (!Ark.namn()) openSettings(`Kopplad till ${c.ark}. Skriv ditt namn så syns det i listan.`);
      else toast(`Kopplad till ${c.ark} som ${Ark.namn()} ✓`);
    } catch (e) { busy(false); toast('Kopplingen misslyckades: ' + e.message, 5000); }
  })();
  if (Ark.conn()) Ark.loadKonton(true).catch(() => {});

  // ---------- En sökruta: väg och meter, ort, ID, punkt eller adress ----------
  // Närmast dig kommer först – räknat från GPS-positionen, aldrig från kartans mitt. Utan GPS: på namn och nummer.
  const searchLayer = L.layerGroup().addTo(map);
  const sokSenaste = () => Ark.LS.get('sokSenaste', []) || [];
  function sokSpara(t) { t = t.trim(); if (t) Ark.LS.set('sokSenaste', [t].concat(sokSenaste().filter(x => x !== t)).slice(0, 6)); }
  const sokFran = () => { const f = fix && Date.now() - fix.t < 300000 ? fix : null; return f ? [f.lat, f.lon] : null; };
  const avstTxt = m => m == null ? '' : m < 1000 ? `${Math.max(10, Math.round(m / 10) * 10)} m härifrån` : `${(m / 1000).toFixed(m < 10000 ? 1 : 0).replace('.', ',')} km härifrån`;
  const punktLL = p => { const r = p.vag && Engine.findRoad(String(p.vag).split('/')[0]), m = medOf(p.med); const q = r && m != null ? Engine.pointAt(r, Math.min(m, r.lm), 'med') : null; return q ? Sweref.toWgs(q.E, q.N) : null; };
  const sokLista = () => Ark.project(pfLista || listCache || Ark.LS.get('listaCache', null)?.punkter || []);
  function sokTolka(t) {
    const q = t.trim(), fran = sokFran(), grupper = [];
    if (!q) return grupper;
    const bort = ll => fran && ll ? avstM(fran[0], fran[1], ll[0], ll[1]) : null;
    // Tolka vägar lokalt före adressökning. Vägnätet i BAS är avgränsat till Värmland.
    const local = q.replace(/(?:,\s*|\s+)(?:i\s+)?värmland(?:s län)?$/i, '').trim();
    const prefix = /^(?:(?:riks|läns)?väg(?:nummer)?|vagnr|vägnr|rv|lv|v)\.?\s*(?=\d|e\s*\d)/i;
    const idm = /^(?:(.+?)\s+)?id\s*0*(\d+)(?:\s+(.+))?$/i.exec(local);
    const roadText = (idm ? idm[1] || idm[3] || '' : local).replace(prefix, '').trim();
    const vm = /^(e\s*\d{1,3}|\d{1,4}(?:\.\d+)?)(?:(?:\s*[+:,/]\s*|\s+)(?:(med|mot)\s*)?(\d[\d ]*)\s*(med|mot)?)?$/i.exec(roadText);
    const nr = vm && vm[1].replace(/\s/g, '').toUpperCase();
    const road = nr && Engine.findRoad(nr);
    const R = nr && nr.startsWith('E') && road?.name !== nr ? null : road;
    if (!idm && /^\d{5}$/.test(q)) {
      return [['Adress', [{ titel: 'Lägg till gata, husnummer och ort', sub: 'Ett postnummer omfattar flera adresser.', act: null }]]];
    }
    if (vm && !idm) {
      const rader = [];
      if (R && vm[3]) {
        const dir = (vm[2] || vm[4] || 'med').toLowerCase(), m = +vm[3].replace(/\D/g, ''), mot = dir === 'mot', DIR = dir.toUpperCase();
        // På väg 503 går MED baklänges i slutet av källdatan. Bara delen före brottet har pålitliga sektioner.
        const brott = R.m.findIndex((v, i) => i > 0 && v < R.m[i - 1]), sist = brott < 0 ? R.m.length - 1 : brott - 1;
        const skala = mot && R.hasMot ? R.t : R.m, fran0 = Math.min(skala[0], skala[sist]), till0 = Math.max(skala[0], skala[sist]);
        const inomVagen = (!mot || R.hasMot) && m <= (mot ? R.lt : R.lm);
        // Högst en meters avrundning i ändarna. Den sektion som visas är alltid den som finns i vägdatan.
        const nara = Math.max(fran0, Math.min(till0, m)), avrundad = nara !== m;
        const p = inomVagen && Math.abs(nara - m) <= (brott < 0 ? 1 : 0) ? Engine.pointAt(R, nara, dir) : null;
        if (p) {
          const ll = Sweref.toWgs(p.E, p.N), d = Engine.doAt(R, p.med), visad = `${DIR} ${fmtM(mot ? p.mot : p.med)}`;
          rader.push({ vag: R, titel: avrundad ? `Närmaste sektion: ${visad}` : visad,
            sub: [avrundad && `${DIR} ${fmtM(m)} saknas i vägdatan`, mot ? `MED ${fmtM(p.med)}` : `MOT ${fmtM(p.mot)}`, d && d.name, avstTxt(bort(ll))].filter(Boolean).join(' · '),
            act: () => { sokVisaVag(R, p); if (avrundad) toast(`${DIR} ${fmtM(m)} saknas i vägdatan. Visar närmaste sektion, ${visad}.`, 5000); } });
        } else if (inomVagen) {
          rader.push({ vag: R, titel: `${DIR} ${fmtM(m)} saknar säkert läge i vägdatan`, sub: `Giltiga sektioner på väg ${R.name}: ${DIR} ${fmtM(fran0)} – ${fmtM(till0)}`, act: null });
          // Enter hoppar över det här valet, så att förklaringen inte försvinner.
          rader.push({ vag: R, titel: 'Visa hela vägen', sub: 'Översikt utan vald sektion', separat: true, act: () => sokHelaVagen(R) });
        } else rader.push({ vag: R, titel: `Väg ${R.name} är ${fmtM(dir === 'mot' ? R.lt : R.lm)} lång`, sub: dir === 'mot' && !R.hasMot ? 'MOT finns inte för vägen' : 'Skriv en sektion inom vägen', act: null });
      } else if (R) {
        const mid = Engine.pointAt(R, Math.round(R.lm / 2), 'med');
        const inside = mid && Engine.iVarmland(...Sweref.toWgs(mid.E, mid.N));
        if (inside) rader.push({ vag: R, titel: `Väg ${R.name} i Värmland`,
          sub: `Visa mitt på vägen · MED ${fmtM(mid.med)}`, act: () => sokVisaVag(R, mid) });
        if (!inside) rader.push({ vag: R, titel: `Väg ${R.name} vid länsgränsen`, sub: 'Kontrollera läget i översikten nedan', act: null });
        rader.push({ vag: R, titel: 'Visa hela vägen', sub: `${fmtM(R.lm)} · sök på ${R.name} 500 för en sektion`, act: () => sokHelaVagen(R) });
      } else rader.push({ titel: `Väg ${nr} saknas i BAS vägdata för Värmland`, sub: 'Kontrollera vägnumret', act: null });
      grupper.push(['Väg och meter', rader]);
    }
    if (idm || (R && !vm[3])) {
      const lista = [...sokLista(), ...invLocalPoints()];
      invNrRakna(lista);
      const traff = lista.filter(p => invNr.has(p) && (!idm || invNr.get(p) === +idm[2])
        && (!roadText || (R && Engine.findRoad(p.vag) === R)))
        .map(p => ({ p, ll: punktLL(p), n: invNr.get(p) }))
        .sort((a, b) => R ? a.n - b.n : (bort(a.ll) ?? Infinity) - (bort(b.ll) ?? Infinity));
      if (traff.length) grupper.push(['Inventering', traff.map(({ p, n }) => ({
        prick: Status.farg('Inventering'), titel: `ID ${n} · väg ${p.vag} · MED ${sekTxt(p)}`,
        sub: [...new Set(invPunktArbeten(p).map(x => x.type)), 'Visa på kartan'].join(' · '),
        act: () => {
          if (invShowPoint(p)) $('sheetSearch').classList.add('hidden');
          else $('searchResult').textContent = 'ID:t saknar en giltig sektion på vägen.';
        }
      }))]);
      else if (idm) grupper.push(['Inventering', [{ titel: `Hittade inte ID ${idm[2]}`, sub: 'Kontrollera väg och ID-nummer', act: null }]]);
    }
    if (q.length >= 2 && /[a-zåäö]/i.test(q) && !idm && !vm) {
      const ql = q.toLowerCase();
      // punkter vars text eller konto innehåller orden
      const ord = ql.split(/\s+/);
      const pk = sokLista().filter(p => !Status.stangd(p.status) && ord.every(o => `${p.vad || ''} ${p.konto || ''} ${p.vag || ''}`.toLowerCase().includes(o)))
        .map(p => ({ p, ll: punktLL(p) })).sort((a, b) => (bort(a.ll) ?? 1e12) - (bort(b.ll) ?? 1e12)).slice(0, 5);
      if (pk.length) grupper.push(['Punkter', pk.map(({ p, ll }) => ({ prick: Status.farg(Status.norm(p.status)), titel: `${p.vad || 'Punkt'} · ${p.vag} · ${fmtM(medOf(p.med))}`, sub: [Status.norm(p.status), avstTxt(bort(ll))].filter(Boolean).join(' · '), act: () => { $('sheetSearch').classList.add('hidden'); openPoint(p); } }))]);
      // orter och byar
      const sett = new Set(), orter = [];
      for (const [namn, lat, lon, typ] of window.ORTER || []) {
        const n = namn.toLowerCase(), traffar = n.startsWith(ql) ? 0 : n.includes(ql) ? 1 : -1;
        if (traffar < 0 || sett.has(namn + Math.round(lat * 50))) continue;
        sett.add(namn + Math.round(lat * 50)); orter.push({ namn, lat, lon, typ, traffar, d: bort([lat, lon]) });
      }
      orter.sort((a, b) => a.traffar - b.traffar || (a.d != null && b.d != null ? a.d - b.d : a.typ - b.typ));
      if (orter.length) grupper.push(['Orter', orter.slice(0, 5).map(o => ({ titel: o.namn, sub: [o.typ <= 2 ? 'Tätort' : o.typ <= 4 ? 'Ort' : 'By', avstTxt(o.d)].filter(Boolean).join(' · '),
        act: () => { $('sheetSearch').classList.add('hidden'); pauseFollow(true); map.setView([o.lat, o.lon], o.typ <= 2 ? 12 : 14); } }))]);
      const adress = ['Adress', [{ ikon: 'adr', titel: `Sök adressen ”${q}”`, sub: 'Gata, husnummer och ort i Värmland', act: () => sokAdress(q) }]];
      // Enter på en gatuadress ska inte öppna en punkt med liknande fritext.
      if (/\d/.test(q)) grupper.unshift(adress); else grupper.push(adress);
    }
    return grupper;
  }
  let sokGrupper = [], addressRequest = 0;
  function sokRita() {
    const t = $('sokText').value;
    sokGrupper = sokTolka(t);
    const rad = (r, gi, ri) => `<button type="button" class="sok-rad${r.act ? '' : ' av'}" data-g="${gi}" data-r="${ri}"${r.act ? '' : ' disabled'}>`
      + (r.vag ? `<span class="shield ${r.vag.cls}">${esc(r.vag.name)}</span>` : r.prick ? `<i class="sok-prick" style="background:${r.prick}"></i>` : '<i class="sok-prick tom"></i>')
      + `<span class="sok-t"><b>${esc(r.titel)}</b>${r.sub ? `<small>${esc(r.sub)}</small>` : ''}</span>${r.act ? '<span class="sok-pil">›</span>' : ''}</button>`;
    let html = sokGrupper.map(([namn, rader], gi) => `<div class="sok-grupp">${esc(namn)}</div><div class="sok-kort">${rader.map((r, ri) => rad(r, gi, ri)).join('')}</div>`).join('');
    if (!t.trim()) {
      const sen = sokSenaste();
      html = '<p class="sok-tips">Sök på <b>väg 236</b>, <b>236 450</b> för en sektion, <b>236 ID 1</b>, en ort eller en gatuadress med ort.</p>'
        + (sen.length ? `<div class="sok-grupp">Senaste</div><div class="sok-chips">${sen.map(x => `<button class="sok-chip" data-t="${esc(x)}">${esc(x)}</button>`).join('')}</div>` : '');
    } else if (!sokGrupper.length) html = '<p class="sok-tips">Hittar inget. Skriv vägnummer och meter (772 21000), en ort, ID 5 eller en adress.</p>';
    $('sokRes').innerHTML = html;
    $('sokRes').querySelectorAll('.sok-rad').forEach(b => b.onclick = () => { const r = sokGrupper[+b.dataset.g][1][+b.dataset.r]; if (r && r.act) { sokSpara(t); r.act(); } });
    $('sokRes').querySelectorAll('.sok-chip').forEach(b => b.onclick = () => { ++addressRequest; $('searchResult').textContent = ''; $('sokText').value = b.dataset.t; sokRita(); $('sokText').focus(); });
  }
  let sokT = 0;
  $('sokText').addEventListener('input', () => { ++addressRequest; $('searchResult').textContent = ''; clearTimeout(sokT); sokT = setTimeout(sokRita, 120); });
  $('sokForm').onsubmit = ev => {
    ev.preventDefault(); clearTimeout(sokT); sokRita();
    const forsta = sokGrupper.flatMap(g => g[1]).find(r => r.act && !r.separat);
    if (forsta) { document.activeElement && document.activeElement.blur(); sokSpara($('sokText').value); forsta.act(); }
  };
  $('btnSearch').onclick = () => {
    ++addressRequest;
    $('sheetSearch').classList.remove('hidden'); $('searchResult').textContent = ''; $('sokText').value = ''; sokRita();
    setTimeout(() => $('sokText').focus(), 100);
    // punkterna behövs för att kunna söka på text och ID – hämta listan i bakgrunden om den inte finns än
    if (Ark.conn() && navigator.onLine && (!sokLista().length || pfGammal || Date.now() - (Ark.LS.get('listaCache', null)?.t || 0) > 20000)) {
      Ark.lista().then(l => {
        pfLista = l; pfGammal = false; if (listCache) listCache = Ark.project(l);
        if (!$('sheetSearch').classList.contains('hidden')) sokRita();
        invRitaKarta();
      }).catch(() => {});
    }
  };
  function sokVisaVag(R, p) {
    $('sheetSearch').classList.add('hidden'); searchLayer.clearLayers();
    pauseFollow(true);
    const [lat, lon] = Sweref.toWgs(p.E, p.N);
    map.stop(); map.setView([lat, lon], Math.max(map.getZoom(), 15), { animate: false });
    visaVagkort(p);
  }
  function sokHelaVagen(R) {
    window.RoadInfo?.ensure(R.name);
    $('sheetSearch').classList.add('hidden'); searchLayer.clearLayers();
    pauseFollow(true);
    stangVagkort(); map.stop();
    const pl = L.polyline(Engine.latlngs(R), { color: '#ffd400', weight: 9, opacity: 0.7 }).addTo(searchLayer);
    map.fitBounds(pl.getBounds(), { padding: [40, 100], maxZoom: 17 });
  }
  // ---------- Stor gatuvy: släpp gubben på en väg, gå fram i gatubilden och lägg en punkt där ----------
  // Googles gatubilder får inte sparas, så punkten får en kartbild med samma stämpel som ett foto.
  let gvStor = null, gvStart = null;
  const invSidaTxt = s => s === 'Vä' ? 'Vänster' : s === 'Hö' ? 'Höger' : 'Båda';
  function invGruppLista(road) {
    const state = invRoadState(road);
    return state.groups.slice().sort((a, b) => a.a - b.a || a.b - b.b);
  }
  function invGruppNr(group) {
    if (!invNr.has(group)) invNrRakna(invLista());
    return invNr.get(group) || '–';
  }
  let gvInvToastTimer = 0;
  function invGatuvyBekrafta(group, ranges) {
    const el = $('gvInvToast');
    if (!el || !invLage || $('sheetGv').classList.contains('hidden')) return false;
    clearTimeout(gvInvToastTimer);
    const first = ranges[0], nr = String(invGruppNr(group)).padStart(2, '0');
    el.textContent = `ID ${nr} · ${[...new Set(ranges.map(x => x.type))].join(' + ')} · ${invSidaTxt(first.side)} MED ${fmtM(first.a)}–${fmtM(first.b)} tillagd`;
    el.classList.remove('hidden', 'fade');
    gvInvToastTimer = setTimeout(() => { el.classList.add('fade'); gvInvToastTimer = setTimeout(() => el.classList.add('hidden'), 380); }, 9620);
    return true;
  }
  const invRangeWorkKey = range => WorkRegister.lookup(range?.type)?.id || 'legacy:' + String(range?.type || '').trim().toLocaleLowerCase('sv-SE');
  const invRangeKey = range => `${invRangeWorkKey(range)}|${invSideNorm(range && range.side) || 'Båda'}`;
  const invRangeTouches = (a, b) => Math.min(a.a, a.b) <= Math.max(b.a, b.b) && Math.min(b.a, b.b) <= Math.max(a.a, a.b);
  function invSlaIhopArbeten(ranges) {
    const sorted = (ranges || []).filter(r => r && r.type && Number.isFinite(+r.a) && Number.isFinite(+r.b))
      .map(r => ({ ...r, a: Math.min(+r.a, +r.b), b: Math.max(+r.a, +r.b) }))
      .sort((x, y) => invRangeKey(x).localeCompare(invRangeKey(y), 'sv') || x.a - y.a || x.b - y.b);
    const out = [];
    for (const range of sorted) {
      const last = out[out.length - 1];
      if (!last || invRangeKey(last) !== invRangeKey(range) || range.a > last.b) { out.push({ ...range }); continue; }
      const forward = Number.isFinite(last.from) && Number.isFinite(last.to) ? last.from <= last.to : true;
      const a = Math.min(last.a, range.a), b = Math.max(last.b, range.b);
      last.a = a; last.b = b; last.from = forward ? a : b; last.to = forward ? b : a;
    }
    return out;
  }
  function invExistingGroups(road) {
    return invLista().filter(p => Status.inventering(p.status) && String(p.vag || '').split('/')[0] === road)
      .map(p => ({ a: medOf(p.med), b: medOf(p.till) ?? medOf(p.med), ranges: invPunktArbeten(p) })).filter(g => g.a != null);
  }
  function invKonfliktDelstracka(groups, ranges) {
    if (!groups || !ranges || !ranges.length) return null;
    let a = Math.min(...ranges.map(r => Math.min(r.a, r.b))), b = Math.max(...ranges.map(r => Math.max(r.a, r.b)));
    const related = new Set(); let grew = true;
    while (grew) {
      grew = false;
      for (const group of groups) {
        if (related.has(group) || a > group.b || group.a > b) continue;
        related.add(group); a = Math.min(a, group.a); b = Math.max(b, group.b); grew = true;
      }
    }
    const existing = [...related].flatMap(group => group.ranges || []);
    return ranges.find(range => {
      if (invPiece(range.type)) return false;
      const sameType = existing.filter(old => invRangeWorkKey(old) === invRangeWorkKey(range));
      return sameType.length && !sameType.some(old => invRangeTouches(old, range));
    }) || null;
  }
  function invAddRange(road, range) {
    const state = invRoadState(road), groups = state.groups;
    let group = { uid: crypto.randomUUID(), road, a: range.a, b: range.b, ranges: [], created: Date.now() };
    let merged = true;
    while (merged) {
      merged = false;
      for (let i = groups.length - 1; i >= 0; i--) {
        const x = groups[i];
        if (!invBusy.has(x.uid) && group.a <= x.b && x.a <= group.b) {
          group.a = Math.min(group.a, x.a); group.b = Math.max(group.b, x.b);
          group.ranges.push(...(x.ranges || []));
          if (x.created < group.created) { group.uid = x.uid; group.created = x.created; }
          groups.splice(i, 1); merged = true;
        }
      }
    }
    group.ranges.push({ type: range.type, side: range.side, a: range.a, b: range.b, from: range.from, to: range.to });
    group.ranges = invSlaIhopArbeten(group.ranges);
    groups.push(group); groups.sort((a, b) => a.a - b.a || a.b - b.b);
    state.lastEnd = range.to;
    return group;
  }
  function invCurrent() {
    const i = gvStor && gvStor.info && gvStor.info(), h = i && i.hit;
    if (!i || !h || !Number.isFinite(h.med) || (invRoad && h.name !== invRoad)) return null;
    const R = Engine.findRoad(invRoad || h.name);
    return R ? { info: i, road: R.name, med: Math.max(0, Math.min(R.lm, h.med)), R } : null;
  }
  function invStopAtCurrent(strict, quiet) {
    const road = invRoad, state = road && invRoadState(road), active = state && state.active;
    if (!active) return true;
    const at = invCurrent();
    if (strict && !at) { toast(`Stopp måste stå på väg ${road}`); return false; }
    const end = at ? at.med : active.current;
    if (!Number.isFinite(end) || (!active.piece && Math.abs(end - active.start) < 1)) {
      if (strict) { toast('Flytta minst en meter innan du stoppar'); return false; }
      state.active = null; invSaveWork(); renderGvInvWork(); return true;
    }
    let actions = Array.isArray(active.actions) ? active.actions.filter(x => typeof x === 'string' && x.trim()) : [];
    if (!actions.length) actions = String(active.type || '').split(/\s*(?:\+|·|;)\s*/).filter(x => typeof x === 'string' && x.trim());
    actions = [...new Set(actions)];
    if (!actions.length) {
      state.active = null; invSaveWork(); renderGvInvWork();
      if (!quiet) toast('Mätningen saknade en giltig arbetstyp och har avslutats utan att skapa ID.');
      return false;
    }
    const ranges = actions.map(type => ({ type, side: active.side,
      a: Math.min(active.start, end), b: Math.max(active.start, end), from: active.start, to: end }));
    const conflict = invKonfliktDelstracka([...state.groups, ...invExistingGroups(road)], ranges);
    if (conflict && !active.extra && !quiet) {
      const existing = invGruppLista(road).find(g => (g.ranges || []).some(r => invRangeWorkKey(r) === invRangeWorkKey(conflict) && !invRangeTouches(r, conflict)));
      toast(`${existing ? 'ID ' + invGruppNr(existing) : 'ID:t'} har redan ${conflict.type} registrerat. Aktivera ”Tillåt extra delsträcka” och tryck Stopp igen.`, 5000);
      return false;
    }
    state.active = null;
    const group = ranges.reduce((g, range) => invAddRange(road, range) || g, null);
    if (!group) { invSaveWork(); renderGvInvWork(); if (!quiet) toast('Mätningen saknade giltiga sektioner och har avslutats.'); return false; }
    if (conflict && quiet && !active.extra) {
      state.extraNotices = [...(Array.isArray(state.extraNotices) ? state.extraNotices : []),
        { type: conflict.type, side: active.side, a: conflict.a, b: conflict.b, at: Date.now() }].slice(-10);
    }
    invFocus = { road, a: ranges[0].a, b: ranges[0].b, types: actions, uid: group.uid };
    invReveal = invFocus;
    invRecentSel = 'g:' + group.uid;
    LAGER.inv = 'pa'; Ark.LS.set('lgInvLager', 'pa');
    invSaveWork(); invSum(); renderGvInvWork(); invSchedule();
    window.BasSlope?.auto(road,group.ranges);
    if (vbMap && $('sheetGv').classList.contains('vb-pa')) vbKartaRita();
    if (conflict && quiet && !active.extra) toast(`Extra delsträcka sparades automatiskt för ${conflict.type} · ${fmtM(conflict.a)}–${fmtM(conflict.b)}. Granska den i panelen.`, 4500);
    if (!quiet && !invGatuvyBekrafta(group, ranges)) toast(`ID ${String(invGruppNr(group)).padStart(2, '0')} · ${ranges.map(x => x.type).join(' + ')} · ${fmtM(ranges[0].a)}–${fmtM(ranges[0].b)} · ${invSidaTxt(active.side)}`, 3500);
    return true;
  }
  function invStartAtCurrent() {
    if (!invRoad) return toast('Gå in i Gatuvy genom att släppa gubben på en väg');
    const at = invCurrent();
    if (!at) return toast(`Gatuvyn måste visa väg ${invRoad} och en giltig MED-sektion`);
    const actions = invNames().filter(x => invWork.actions.includes(x));
    if (actions.some(invPiece) && !actions.every(invPiece)) return toast('Välj antingen styck eller meter.');
    const side = invWork.side || (at.info.sida === 'Vä' || at.info.sida === 'Hö' ? at.info.sida : '');
    if (!actions.length) return toast('Tänd minst en arbetstyp innan du trycker Start');
    if (!side) return toast('Välj vänster eller höger sida i MED-riktningen');
    invWork.side = side;
    const state = invRoadState(invRoad);
    state.active = { road: invRoad, actions, type: actions.join(' + '), side, start: at.med, current: at.med, started: Date.now(), extra: false };
    if (actions.every(invPiece)) { state.active.piece = true; return invStopAtCurrent(true,false); }
    invSaveWork(); renderGvInvWork();
    toast(`Start · ${actions.join(' + ')} · väg ${invRoad} · ${fmtM(at.med)}`, 2500);
  }
  function invFormForGroup(group) {
    const R = Engine.findRoad(group.road); if (!R) return null;
    const a = Math.max(0, Math.min(group.a, R.lm)), b = Math.max(a, Math.min(group.b, R.lm));
    const q = Engine.pointAt(R, a, 'med'), ll = q && Sweref.toWgs(q.E, q.N);
    if (!q || !ll) return null;
    const ranges = (group.ranges || []).slice().sort((x, y) => x.a - y.a || x.b - y.b);
    const types = [...new Set(ranges.map(x => x.type))], sides = [...new Set(ranges.map(x => x.side))];
    const side = sides.length === 1 ? sides[0] : 'Båda';
    const lines = ranges.map(x => `${x.type} · ${fmtM(x.a)} → ${fmtM(x.b)} · ${invSidaTxt(x.side)}`);
    return { road: R.name, cls: R.cls, med: a, mot: q.mot, till: b > a ? b : null, sida: side, inv: true, status: 'Inventering',
      konto: WorkRegister.account(types), forslag: types.join(' · '), text: `Åtgärder från Gatuvy:\n${lines.join('\n')}`, prio: '', matt: b - a, mattKalla: 'vagbild',
      rastPos: [ll[0], ll[1]], lat: ll[0], lon: ll[1], E: q.E, N: q.N, placed: true, franGatuvy: true,
      invRanges: ranges,
      vagbildRef: { road: R.name, med: a }, gatuvy: panoLank({ lat: ll[0], lon: ll[1], heading: vagRiktning(R, a) }),
      invSessionUid: group.uid, invSessionRoad: group.road, invNextMed: invRoadState(group.road).lastEnd };
  }
  async function invSparaGrupp(uid, options) {
    options = options || {};
    const road = options.road || invRoad, state = road && invRoadState(road);
    if (!state) return;
    if (!options.auto && state.active) invStopAtCurrent(false, true);
    const group = invRoadState(road).groups.find(x => x.uid === uid);
    if (!group || invBusy.has(uid)) return false;
    const version = JSON.stringify(group);
    const valid = () => state === invRoadState(road) && state.groups.includes(group) && JSON.stringify(group) === version && !invBusy.has(uid)
      && (!options.auto || (!draft && !pt && $('fraga').classList.contains('hidden') && !invEditing(uid)));
    if (!Ark.conn() || !navigator.onLine) {
      if (!options.auto) toast('ID:t ligger kvar lokalt och försöker sparas när listan är tillgänglig.', 4500);
      return false;
    }
    if (!options.auto) {
      invBusy.add(uid);
      try { listCache = pfLista = await Ark.lista(); pfGammal = false; }
      catch { toast('Listan gick inte att läsa. ID:t ligger kvar lokalt.', 4500); return false; }
      finally { invBusy.delete(uid); }
    }
    if (!valid()) return false;
    const rows = invLista();
    const overlaps = [], candidates = rows.filter(p => Status.inventering(p.status) && String(p.vag || '').split('/')[0] === group.road);
    let from = group.a, to = group.b, expanded;
    do {
      expanded = false;
      for (const p of candidates) {
        if (overlaps.includes(p) || !invOverlapsPoint(from, to, p)) continue;
        overlaps.push(p);
        const a = medOf(p.med), b = medOf(p.till) ?? a;
        from = Math.min(from, a, b); to = Math.max(to, a, b); expanded = true;
      }
    } while (expanded);
    if (overlaps.some(p => !p.id)) return toast('En överlappande inventeringspunkt saknar ID. Synka listan innan du sparar den här sträckan.', 5000);
    if (overlaps.length) {
      const old = overlaps.sort((a, b) => {
        const al = (medOf(a.till) ?? medOf(a.med)) - medOf(a.med), bl = (medOf(b.till) ?? medOf(b.med)) - medOf(b.med);
        return Math.abs(group.a - medOf(a.med)) - Math.abs(group.a - medOf(b.med)) || al - bl;
      })[0];
      const ranges = [], notes = [];
      for (const p of overlaps) {
        const details = invDetaljer(p), start = medOf(p.med), end = medOf(p.till) ?? start;
        if (details.length) ranges.push(...details);
        else if (start != null && end != null) {
          for (const type of arbeteLista(p)) ranges.push({ type, side: invSideNorm(p.sida) || 'Båda', a: Math.min(start, end), b: Math.max(start, end) });
        }
        const extra = String(p.vad || '').split(/\r?\n/).map(x => x.trim())
          .filter(x => x && x !== 'Åtgärder från Gatuvy:' && x !== 'Tidigare anteckningar:' && !/^.+?\s+·\s+[\d\s]+\s*m\s*→\s*[\d\s]+\s*m\s*·\s*(Vänster|Höger|Båda)$/i.test(x));
        notes.push(...extra);
      }
      ranges.push(...(group.ranges || []));
      const uniqueRanges = invSlaIhopArbeten([...new Map(ranges.filter(x => Number.isFinite(x.a) && Number.isFinite(x.b) && x.type)
        .map(x => [`${x.type}|${x.side}|${Math.min(x.a, x.b)}|${Math.max(x.a, x.b)}`, { ...x, a: Math.min(x.a, x.b), b: Math.max(x.a, x.b) }])).values()]);
      if (!uniqueRanges.length) return toast('Överlappande ID saknar giltiga sektioner');
      const a = Math.min(...uniqueRanges.map(x => x.a)), b = Math.max(...uniqueRanges.map(x => x.b));
      const types = [...new Set(uniqueRanges.flatMap(x => String(x.type).split(/\s*(?:\+|·|;)\s*/)))], sides = [...new Set(uniqueRanges.map(x => x.side || 'Båda'))];
      const q = Engine.pointAt(Engine.findRoad(group.road), a, 'med'), ll = q && Sweref.toWgs(q.E, q.N);
      if (!q || !ll) return toast('Hittar inte sektionen för det överlappande ID:t');
      const vad = `Åtgärder från Gatuvy:\n${uniqueRanges.map(x => `${x.type} · ${fmtM(x.a)} → ${fmtM(x.b)} · ${invSidaTxt(x.side)}`).join('\n')}`
        + (notes.length ? `\n\nTidigare anteckningar:\n${[...new Set(notes)].join('\n')}` : '');
      const prio = overlaps.map(p => prioAv(p.prio)).filter(Boolean).sort((a, b) => PRIO.indexOf(a) - PRIO.indexOf(b))[0];
      const optionsForPoint = { values: { vag: group.road, status: 'Inventering', med: a, till: b > a ? b : null, sida: sides.length === 1 ? sides[0] : 'Båda',
        forslag: types.join(' · '), vad, prio: prio ? prio.v : old.prio || '', gatuvy: old.gatuvy || panoLank({ lat: ll[0], lon: ll[1], heading: vagRiktning(Engine.findRoad(group.road), a) }) },
        invSessionUid: group.uid, invSessionRoad: group.road, invNextMed: invRoadState(group.road).lastEnd, invAuto: !!options.auto,
        invMergeIds: overlaps.filter(p => p !== old).map(p => p.id) };
      if (options.auto) {
        const main = { uid: group.uid, typ: 'andra', id: old.id, created: Date.now(), falt: optionsForPoint.values };
        const others = overlaps.filter(p => p !== old).map(p => ({ uid: crypto.randomUUID(), typ: 'andra', id: p.id,
          created: Date.now(), falt: { status: 'Avförd', vad: [p.vad, 'Sammanslaget med ID ' + old.id].filter(Boolean).join('\n\n') } }));
        return invQueueGroup(group, [main, ...others], old.id, valid);
      }
      openPoint(old, optionsForPoint);
      invNrRakna(rows);
      toast(`Överlapp med ID ${invNr.get(old) || 'befintligt'} · sammanfogar ${overlaps.length} sparade ID`, 3500);
      return false;
    }
    const draftInfo = invFormForGroup(group);
    if (!draftInfo) return toast('Vägen eller sektionen finns inte i vägdatan');
    if (options.auto) {
      const e = { ...draftInfo, uid, created: Date.now(), photos: [], prio: '3 Medel' };
      autoDo(e);
      await kartbildUppdatera(e, true);
      if (!valid()) return false;
      const wms = [];
      if (e.photos[0]) {
        const wm = await Render.watermark(e.photos[0], { ...e, kritisk: Status.farg(e.status), kategori: Status.norm(e.status),
          sidaTxt: e.sida === 'Båda' ? 'Vä+Hö' : e.sida, bildNr: 'Kartbild (gatuvy)' });
        wms.push(wm);
      }
      const q = { ...e, wms, tumme: wms.length ? await thumbOf(wms[0]) : null };
      delete q.photos; delete q.invSessionUid; delete q.invSessionRoad;
      return invQueueGroup(group, [q], Ark.localId(uid), valid);
    }
    newDraft(draftInfo);
    toast('ID ' + invGruppNr(group) + ' är förifyllt · välj kritisk nivå och spara', 3500);
    return false;
  }
  async function invQueueMergeDuplicates(primaryId, ids) {
    const unique = [...new Set((ids || []).filter(id => id && id !== primaryId))], rows = pfLista || listCache || [];
    for (const id of unique) {
      const old = rows.find(p => p.id === id);
      const note = `Sammanslaget med ID ${primaryId}`;
      await Ark.queue.put({ uid: crypto.randomUUID(), typ: 'andra', created: Date.now(), id,
        falt: { status: 'Avförd', vad: [old && old.vad, note].filter(Boolean).join('\n\n') }, wms: [], tumme: null });
      if (old) { old.status = 'Avförd'; old.vad = [old.vad, note].filter(Boolean).join('\n\n'); }
    }
  }
  function invEditing(uid) {
    const changed = el => el && [...el.querySelectorAll('input')].some(input => input.value !== input.defaultValue);
    return (invRecentSel === 'g:' + uid && changed($('invRecentDetails'))) ||
      [...$('gvInvQueue').querySelectorAll('[data-u]')].some(row => row.dataset.u === uid && changed(row));
  }
  async function invQueueGroup(group, entries, id, valid) {
    if (!valid()) return false;
    invBusy.add(group.uid);
    try {
      entries[0].sourceGroup = group.uid; entries[0].sourceRoad = group.road;
      await Ark.queue.putBatch(entries);
      if(window.BasSlope)invSlopeIds.set(group.uid,id);
      if (invRecentSel === 'g:' + group.uid) invRecentSel = 'p:' + id;
      invGruppSparad(group.uid, group.road);
      return true;
    } finally { invBusy.delete(group.uid); }
  }
  function invGruppSparad(uid, road) {
    const state = invRoadState(road);
    state.groups = state.groups.filter(x => x.uid !== uid);
    invSaveWork(); invRefresh();
  }
  function invRecentRita() {
    const box = $('invRecent'), pick = $('invRecentPick'), details = $('invRecentDetails'), save = $('invRecentApply');
    if (!box || !pick || !details || !save) return;
    box.classList.toggle('hidden', !invLage || !invRoad);
    if (!invLage || !invRoad) return;
    const rows = invLista(), state = invRoadState(invRoad);
    const previousKey = details.dataset.key;
    const changes = [...details.querySelectorAll('input')].filter(el => el.value !== el.defaultValue)
      .map(el => [el.getAttribute('aria-label'), el.defaultValue, el.value, el === document.activeElement]);
    invNrRakna(rows);
    const saved = rows.filter(p => Status.inventering(p.status) && String(p.vag || '').split('/')[0] === invRoad && p.id)
      .map(p => ({ key: `p:${p.id}`, kind: 'point', p, med: medOf(p.med) ?? 0, end: medOf(p.till) ?? medOf(p.med) ?? 0,
        ts: Date.parse(String(p.andrad || p.inlagd || '')) || +p.created || 0, label: `ID ${invNr.get(p) || p.id} · ${fmtM(medOf(p.med))}–${fmtM(medOf(p.till) ?? medOf(p.med))}` }));
    const pending = state.groups.map(g => ({ key: `g:${g.uid}`, kind: 'group', g, med: g.a, end: g.b, ts: +g.created || 0,
      label: `ID ${invGruppNr(g)} · ${fmtM(g.a)}–${fmtM(g.b)}` }));
    const alla = [...saved, ...pending].sort((a, b) => b.ts - a.ts || b.med - a.med), items = alla.slice(0, 15);
    // Ett ID som valts på kartan ska synas i listan även om det inte är bland de 15 senaste
    const vald = invRecentSel && !items.some(x => x.key === invRecentSel) && alla.find(x => x.key === invRecentSel);
    if (vald) { items.unshift(vald); items.pop(); }
    if (!items.some(x => x.key === invRecentSel)) invRecentSel = items[0] ? items[0].key : '';
    pick.innerHTML = items.length ? items.map(x => `<option value="${escI(x.key)}">${escI(x.label)}</option>`).join('') : '<option value="">Inga ID ännu</option>';
    pick.value = invRecentSel;
    const drawSelected = () => {
      const item = items.find(x => x.key === pick.value);
      invRecentSel = item ? item.key : '';
      details.dataset.key = invRecentSel;
      $('invRecentMap').disabled = !item;
      if (!item) {
        details.innerHTML = '<div class="inv-recent-empty">Välj ett ID för att se alla arbeten.</div>';
        save.disabled = true; save.textContent = 'Spara ändringar'; invForhandsvisa(null); return;
      }
      const works = item.kind === 'group' ? item.g.ranges : invPunktArbeten(item.p);
      const nr = item.kind === 'group' ? invGruppNr(item.g) : (invNr.get(item.p) || item.p.id);
      const kindText = item.kind === 'group' ? invLocalStatus() : (item.p.localState || 'I arket');
      details.innerHTML = `<div class="inv-recent-title"><span>ID ${escI(nr)} · Väg ${escI(invRoad)}</span><small>${kindText}</small></div>`
        + (works.length ? works.map((work, j) => `<section class="inv-recent-work"><div class="inv-recent-work-head"><i style="background:${invArbFarg(work.type)}"></i><b style="color:${invArbTextFarg(work.type)}">${escI(work.type)}</b><small>${escI(invSidaTxt(work.side))}</small>${invRemoveButton(work, j)}</div>`
          + `<div class="inv-recent-range"><label>Start MED<input data-range-a="${j}" inputmode="numeric" aria-label="Startsektion för ${escI(work.type)}, ${escI(invSidaTxt(work.side))}" value="${Math.round(work.a)}"></label>`
          + `<label ${invPiece(work.type) ? "hidden" : ""}>Slut MED<input data-range-b="${j}" inputmode="numeric" aria-label="Slutsektion för ${escI(work.type)}, ${escI(invSidaTxt(work.side))}" value="${Math.round(work.b)}"></label></div></section>`).join('')
          : '<div class="inv-recent-empty">Inga arbeten har registrerats på ID:t.</div>');
      const val = invKartVal?.id === item.key ? invKartVal : null;
      details.querySelectorAll('.inv-recent-work').forEach((el,j)=>{
        const work = works[j], selected = val && invFingerprint([work]) === val.workKey;
        if (selected) {
          el.classList.add('inv-work-selected');
          el.querySelector('.inv-recent-work-head small').textContent = 'Vald linje · ' + invSidaTxt(val.side);
          details.querySelector('.inv-recent-title').after(el);
        }
        BasSlope.attach(el, invSlopeContext(invRoad, item.g, item.p, works, work), selected ? val.side : null);
      });
      invBindRemove(details, item.g, item.p, nr);
      save.disabled = !works.length;
      save.textContent = item.kind === 'group' ? 'Spara lokalt' : 'Spara ändringar';
      details.querySelectorAll('input[data-range-a], input[data-range-b]').forEach(input => input.oninput = () => {
        const j = input.dataset.rangeA;
        if (j!=null && invPiece(works[j].type)) details.querySelector(`[data-range-b="${j}"]`).value = input.value;
        invRecentPreview(item, details);
      });
      if (previousKey === invRecentSel && changes.length) {
        for (const input of details.querySelectorAll('input')) {
          const i = changes.findIndex(([label, old]) => label === input.getAttribute('aria-label') && old === input.defaultValue);
          if (i < 0) continue;
          const [, , value, focused] = changes.splice(i, 1)[0];
          input.value = value;
          if (focused) input.focus({ preventScroll: true });
        }
      }
      invRecentPreview(item, details);
    };
    const show = () => {
      const item = items.find(x => x.key === pick.value);
      const p = item?.p || (item?.g && invLocalPoints().find(x => x.invGroup === item.g));
      if (p) invShowPoint(p);
    };
    $('invRecentMap').onclick = show;
    pick.onchange = () => { invValjKartlinje(); invForhandsvisa(null); invRecentSel = pick.value; drawSelected(); show(); const x=items.find(i=>i.key===pick.value); if(x)BasSlope.auto(invRoad,x.g?.ranges||invPunktArbeten(x.p)); };
    drawSelected();
    save.onclick = () => {
      const item = items.find(x => x.key === pick.value); if (!item) return;
      if (item.kind === 'group') invSparaRecentGrupp(item, details);
      else invSparaKarta(item.p, box);
    };
  }
  function invSparaRecentGrupp(item, details) {
    const group = item && item.g, R = Engine.findRoad(invRoad);
    if (!group || !R) return toast('Det lokala ID:t kunde inte läsas');
    if (invBusy.has(group.uid) || !invRoadState(invRoad).groups.includes(group)) return toast('ID:t har ändrats. Välj det igen.');
    const rows = group.ranges.map((range, j) => {
      const aText = details.querySelector(`[data-range-a="${j}"]`)?.value || '';
      const bText = invPiece(range.type) ? aText : details.querySelector(`[data-range-b="${j}"]`)?.value || '';
      const a = numM(aText), b = numM(bText);
      if (!/^\d[\d\s]*$/.test(aText.trim()) || !/^\d[\d\s]*$/.test(bText.trim()) || a == null || b == null || a > R.lm || b > R.lm) return null;
      const forward = Number.isFinite(range.from) && Number.isFinite(range.to) ? range.from <= range.to : range.a <= range.b;
      const lo = Math.min(a, b), hi = Math.max(a, b);
      return { ...range, a: lo, b: hi, from: forward ? lo : hi, to: forward ? hi : lo };
    });
    if (rows.some(x => !x)) return toast(`Ange giltiga sektioner mellan 0 och ${fmtM(R.lm)}`);
    const state = invRoadState(invRoad);
    group.ranges = invSlaIhopArbeten(rows); group.a = Math.min(...rows.map(x => x.a)); group.b = Math.max(...rows.map(x => x.b));
    let merged = true;
    while (merged) {
      merged = false;
      for (let i = state.groups.length - 1; i >= 0; i--) {
        const other = state.groups[i];
        if (other === group || !invRangeTouches(group, other)) continue;
        group.a = Math.min(group.a, other.a); group.b = Math.max(group.b, other.b);
        group.ranges.push(...(other.ranges || [])); state.groups.splice(i, 1); merged = true;
      }
    }
    group.ranges = invSlaIhopArbeten(group.ranges);
    state.groups.sort((a, b) => a.a - b.a || a.b - b.b);
    invSaveWork(); invForhandsvisa(null); invRefresh(); invSchedule();
    toast(`ID ${invGruppNr(group)} sparat lokalt · ${rows.length} arbeten`, 3000);
  }
  // En och samma lista för kartan, rutan Senaste ID och Gatuvy-panelen (pfLista hämtas om efter varje sparning)
  function invLista() { return Ark.project(pfLista || listCache || []); }
  function invJusteraGrupp(uid, a, b, road) {
    const state = invRoadState(road || invRoad), group = state.groups.find(x => x.uid === uid);
    if (!group || !group.ranges.length) return toast('ID:t hittades inte i den lokala listan');
    const lo = Math.min(a, b), hi = Math.max(a, b), ranges = [];
    for (const range of group.ranges) {
      const oldLo = Math.min(range.a, range.b), oldHi = Math.max(range.a, range.b);
      const x = Math.max(lo, oldLo), y = Math.min(hi, oldHi);
      if (y < x) continue;
      const from = Number.isFinite(range.from) ? range.from : range.a;
      const to = Number.isFinite(range.to) ? range.to : range.b;
      const forward = from <= to;
      ranges.push({ ...range, a: x, b: y, from: forward ? x : y, to: forward ? y : x });
    }
    if (!ranges.length) return toast('De nya sektionerna täcker inga arbeten i ID:t');
    group.ranges = invSlaIhopArbeten(ranges);
    group.a = a; group.b = b;
    let merged = true;
    while (merged) {
      merged = false;
      for (let i = state.groups.length - 1; i >= 0; i--) {
        const other = state.groups[i]; if (other === group || group.a > other.b || other.a > group.b) continue;
        group.a = Math.min(group.a, other.a); group.b = Math.max(group.b, other.b); group.ranges.push(...other.ranges); state.groups.splice(i, 1); merged = true;
      }
    }
    group.ranges = invSlaIhopArbeten(group.ranges);
    state.groups.sort((x, y) => x.a - y.a || x.b - y.b);
    invSaveWork(); invRefresh(); invSchedule();
    toast(`ID ${invGruppNr(group)} justerat · ${fmtM(a)}–${fmtM(b)}`, 2500);
  }
  function renderGvInvWork() {
    const panel = $('gvInvWork'), normal = $('gvMat');
    if (!panel || !normal) return;
    $('gvStang').textContent = invLage ? 'Till karta' : 'Stäng';
    panel.classList.toggle('hidden', !invLage);
    $('gvBar').classList.toggle('hidden', invLage || $('sheetGv').classList.contains('vb-pa'));
    normal.classList.toggle('hidden', invLage);
    if (!invLage) return;
    const actionKey = invWork.actions.join('|');
    if ($('gvInvActions').dataset.selection !== actionKey) {
      $('gvInvActions').dataset.selection = actionKey;
      $('gvInvActions').innerHTML = invNames().map(a => `<button type="button" style="--work:${invArbFarg(a)}" data-a="${escI(a)}" class="${invWork.actions.includes(a) ? 'sel' : ''}" aria-pressed="${invWork.actions.includes(a)}">${escI(a)}${invPiece(a) ? " · st" : ""}</button>`).join('');
      $('gvInvActions').querySelectorAll('button[data-a]').forEach(b => b.onclick = () => {
        const state = invRoad && invRoadState(invRoad);
        if (state && state.active && !invStopAtCurrent(false, false)) return;
        const selected = new Set(invWork.actions || []), a = b.dataset.a;
        if (selected.has(a)) selected.delete(a);
        else { for (const old of selected) if (invPiece(old)!==invPiece(a)) selected.delete(old); selected.add(a); }
        invWork.actions = invNames().filter(x => selected.has(x)); invSaveWork(); renderGvInvWork();
      });
    }
    $('gvInvRoad').textContent = invRoad ? `Väg ${invRoad}` : 'Lägg gubben på vägen';
    const at = invCurrent(), state = invRoad ? invRoadState(invRoad) : null, active = state && state.active;
    const side = invWork.side || (at && (at.info.sida === 'Vä' || at.info.sida === 'Hö') ? at.info.sida : '');
    $('gvInvSide').querySelectorAll('button').forEach(b => { b.classList.toggle('sel', b.dataset.v === side); b.setAttribute('aria-pressed', String(b.dataset.v === side)); });
    const med = at ? at.med : active && Number.isFinite(active.current) ? active.current : null;
    $('gvInvStatus').textContent = active ? `PÅGÅR · ${active.actions.join(' + ')} · ${fmtM(active.start)} → ${med == null ? 'väg saknas' : fmtM(med)}${active.extra ? ' · extra delsträcka tillåten' : ''}`
      : at ? `${fmtM(at.med)} · sektionen läses från vägnätet${state && state.lastEnd != null ? ` · senaste stopp ${fmtM(state.lastEnd)}` : ''}` : 'Släpp gubben på en väg för att börja';
    const start = $('gvInvStartStop');
    start.classList.toggle('stopp', !!active);
    start.textContent = active ? `Stopp här${med == null ? '' : ' · ' + fmtM(med)}` : `${invWork.actions.some(invPiece) ? "Registrera här" : "Start här"}${med == null ? '' : ' · ' + fmtM(med)}`;
    start.disabled = !active && !at;
    start.onclick = () => active ? invStopAtCurrent(true, false) : invStartAtCurrent();
    const extra = $('gvInvExtra');
    extra.classList.toggle('hidden', !active);
    extra.classList.toggle('sel', !!(active && active.extra));
    extra.setAttribute('aria-pressed', String(!!(active && active.extra)));
    extra.textContent = active && active.extra ? 'Extra delsträcka tillåten' : 'Tillåt extra delsträcka';
    extra.onclick = () => { if (!active) return; active.extra = !active.extra; invSaveWork(); renderGvInvWork(); };
    const notice = $('gvInvNotice'), extraNotices = state && Array.isArray(state.extraNotices) ? state.extraNotices : [];
    notice.classList.toggle('hidden', !extraNotices.length);
    notice.innerHTML = extraNotices.length ? `<b>Granska automatiskt sparad delsträcka</b><ul>${extraNotices.map(x => `<li>${escI(x.type)} · ${invSidaTxt(x.side)} · ${fmtM(x.a)}–${fmtM(x.b)}</li>`).join('')}</ul><button type="button" class="gvi-notice-clear">Markera granskade</button>` : '';
    notice.querySelector('.gvi-notice-clear')?.addEventListener('click', () => { state.extraNotices = []; invSaveWork(); renderGvInvWork(); });
    const groups = state ? invGruppLista(invRoad).sort((a, b) => Number(invRecentSel === 'g:' + b.uid) - Number(invRecentSel === 'g:' + a.uid) || b.created - a.created) : [];
    const rows = invLista();
    const saved = rows.filter(p => Status.inventering(p.status) && p.id && String(p.vag || '').split('/')[0] === invRoad)
      .sort((a, b) => Number(invRecentSel === 'p:' + b.id) - Number(invRecentSel === 'p:' + a.id)
        || (+b.created || Date.parse(b.andrad || b.inlagd) || 0) - (+a.created || Date.parse(a.andrad || a.inlagd) || 0)).slice(0, 15);
    const queue = $('gvInvQueue');
    const signature = JSON.stringify([invRoad, invLocalStatus(), groups, saved.map(p => [p.id, p.med, p.till, p.vad, p.sida, p.forslag, p.localState]), rows.length]);
    if (queue.dataset.rendered === signature) return;
    if (queue.dataset.selection !== invRecentSel) { queue.dataset.selection = invRecentSel; queue.scrollTop = 0; }
    const queueDrafts = new Map([...queue.querySelectorAll('.gvi-row')].map(row => {
      const key = row.dataset.u ? 'g:' + row.dataset.u : 'p:' + Ark.resolveId(row.dataset.p);
      const changed = edge => {
        const el = row.querySelector('[data-edge="' + edge + '"]');
        return el && el.value !== el.defaultValue ? el.value : undefined;
      };
      return [key, { a: changed('a'), b: changed('b') }];
    }));
    invNrRakna(rows);
    const segments = works => works.map((work, j) => `<div class="gvi-segment"><span><b style="color:${invArbTextFarg(work.type)}">${escI(work.type)}</b> · ${escI(invSidaTxt(work.side))}<br>${fmtM(work.a)}–${fmtM(work.b)} · ${fmtM(work.b - work.a)}</span>${invRemoveButton(work, j)}</div>`).join('');
    $('gvInvQueue').innerHTML = groups.map(g => {
      const nr = invGruppNr(g);
      return `<div class="gvi-row" data-u="${escI(g.uid)}"><span><b>ID ${nr} · ${fmtM(g.a)}–${fmtM(g.b)}</b><small>${invLocalStatus()}</small></span>${segments(g.ranges)}<div class="gvi-range-edit"><label>Start<input data-edge="a" inputmode="numeric" value="${g.a}"></label><label>Slut<input data-edge="b" inputmode="numeric" value="${g.b}"></label></div><button class="save-row" type="button" data-save="${escI(g.uid)}">Spara</button></div>`;
    }).join('') + saved.map(p => {
      const a = medOf(p.med) ?? 0, b = medOf(p.till) ?? a;
      return `<div class="gvi-row" data-p="${escI(p.id)}"><span><b>ID ${invNr.get(p) || escI(p.id)} · ${fmtM(a)}–${fmtM(b)}</b><small>${escI(p.localState || 'I arket')}</small></span>${segments(invPunktArbeten(p))}<div class="gvi-range-edit"><label>Start<input data-edge="a" inputmode="numeric" value="${a}"></label><label>Slut<input data-edge="b" inputmode="numeric" value="${b}"></label></div><button type="button" data-open="${escI(p.id)}">Ändra</button></div>`;
    }).join('') + (!groups.length && !saved.length ? '<p class="gvi-empty">När du trycker Start och sedan Stopp visas ditt ID här med sektionerna. Överlappande arbeten blir ett ID.</p>' : '');
    $('gvInvQueue').querySelectorAll('.gvi-row').forEach(row => {
      const group = groups.find(g => g.uid === row.dataset.u), p = saved.find(x => String(x.id) === row.dataset.p);
      if (group || p) {
        invBindRemove(row,group,p,group?invGruppNr(group):invNr.get(p));
        const works=group?.ranges||invPunktArbeten(p);
        row.querySelectorAll('.gvi-segment').forEach((el,i)=>BasSlope.attach(el.querySelector('span'),invSlopeContext(invRoad,group,p,works,works[i])));
      }
      const key = row.dataset.u ? `g:${row.dataset.u}` : `p:${row.dataset.p}`, value = queueDrafts.get(key);
      if (!value) return;
      const a = row.querySelector('[data-edge="a"]'), b = row.querySelector('[data-edge="b"]');
      if (a && value.a !== undefined) a.value = value.a;
      if (b && value.b !== undefined) b.value = value.b;
    });
    queue.dataset.rendered = signature;
    $('gvInvQueue').querySelectorAll('button[data-save]').forEach(button => button.onclick = async () => {
      const row = button.closest('.gvi-row');
      if (row.dataset.u) {
        const a = numM(row.querySelector('[data-edge="a"]').value), b = numM(row.querySelector('[data-edge="b"]').value), R = Engine.findRoad(invRoad);
        if (a == null || b == null || !R) return toast('Ange giltiga start- och slutsektioner');
        if (invBusy.has(row.dataset.u)) return toast('ID:t håller på att sparas');
        invJusteraGrupp(row.dataset.u, Math.min(R.lm, Math.max(0, Math.min(a, b))), Math.min(R.lm, Math.max(0, Math.max(a, b))));
        await invSparaGrupp(row.dataset.u, { road: invRoad });
      }
    });
    $('gvInvQueue').querySelectorAll('button[data-open]').forEach(button => button.onclick = () => {
      const p = saved.find(x => String(x.id) === button.dataset.open), row = button.closest('.gvi-row');
      if (!p || !row) return;
      if (Ark.provisional(p.id)) { invRecentSel = 'p:' + p.id; stangGv(); invRecentRita(); return; }
      const a = numM(row.querySelector('[data-edge="a"]').value), b = numM(row.querySelector('[data-edge="b"]').value);
      if (a == null || b == null) return toast('Ange giltiga start- och slutsektioner');
      const R = Engine.findRoad(invRoad); if (!R) return;
      const lo = Math.min(R.lm, Math.max(0, Math.min(a, b))), hi = Math.min(R.lm, Math.max(0, Math.max(a, b)));
      openPoint(p, { values: { med: lo, till: hi > lo ? hi : null, vad: invVadForRange(p, lo, hi) } });
    });
  }
  $('gvInvSide').querySelectorAll('button').forEach(b => b.onclick = () => {
    const state = invRoad && invRoadState(invRoad);
    if (state && state.active && !invStopAtCurrent(false, false)) return;
    invWork.side = b.dataset.v; invSaveWork(); renderGvInvWork();
  });
  async function oppnaGv(o) {
    if (!navigator.onLine) return toast('Gatuvyn behöver täckning');
    if (!Gatuvy.nyckel()) {
      busy(true, 'Hämtar gatuvyn …');
      try { if (!await hamtaNyckel()) return toast('Gatuvyn är inte påslagen än – se installationsguiden', 4500); }
      finally { busy(false); }
    }
    if (gvStor) gvStor.stang();
    if (invLage && invRoad && invRoadState(invRoad).active) invStopAtCurrent(false, true);
    const detected = roadInfoAt(o.lat, o.lon, o.vag || null, 100);
    if (invLage && detected && detected.road) invSetRoad(detected.road);
    gvStart = { ...o, ...(invLage && detected && detected.road ? { vag: detected.road } : {}) }; vbStang();
    $('gvInfo').textContent = 'Klicka på pilarna i bilden för att gå längs vägen.';
    $('sheetGv').classList.remove('hidden');
    const box = $('gvBox'); box.replaceChildren();
    gvStor = await Gatuvy.visa(box, { ...gvStart, onInfo: (i, notis) => {
      if (notis) $('gvInfo').textContent = notis;
      else if (i) $('gvInfo').textContent = (i.hopp ? `Ingen gatubild just där – det här är närmaste, ${fmtM(i.hopp)} bort. ` : '')
        + (i.hit ? 'Punkten hamnar där bilden är tagen.' : 'Ingen statlig väg här – gå närmare vägen.');
      if (i && i.hit && Number.isFinite(i.hit.med)) gvUnderlagPlanera({ vag: i.hit.name, med: i.hit.med });
      if (invRoad) {
        const s = invRoadState(invRoad);
        if (s.active && i && i.hit && i.hit.name === invRoad && Number.isFinite(i.hit.med)) {
          const m = Math.max(0, Math.min(Engine.findRoad(invRoad).lm, i.hit.med));
          if (Math.abs(m - s.active.current) >= 1) { s.active.current = m; invSaveWork(); }
        }
        renderGvInvWork();
      }
    } });
    renderGvInvWork();
  }
  function stangGv() {
    if (invRoad && invRoadState(invRoad).active) invStopAtCurrent(false, true);
    if (gvStor) gvStor.stang();
    gvStor = null; vbStang(); clearTimeout(gvInvToastTimer);
    $('gvInvToast').classList.add('hidden'); $('sheetGv').classList.add('hidden');
    if (invLage) { gubbe(false); invShowLast(); invRitaKarta(); }
  }
  function invShowPoint(p) {
    const R = p && Engine.findRoad(p.vag);
    if (!R || !Status.inventering(p.status) || numM(p.med) == null) return false;
    const works = invPunktArbeten(p);
    if (!works.length) return false;
    const a = Math.min(...works.map(w => w.a)), b = Math.max(...works.map(w => w.b));
    if (a < 0 || b > R.lm || !Number.isFinite(a + b)) return false;
    invFocus = invReveal = { road: R.name, a, b, types: works.map(w => w.type), uid: p.invGroup?.uid };
    LAGER.inv = 'pa'; Ark.LS.set('lgInvLager', 'pa');
    if (!$('sheetGv').classList.contains('hidden')) return true;
    gubbe(false); map.stop(); map.closePopup(); stangVagkort(); searchLayer.clearLayers();
    if (invLage && (!invRoad || invRoad === R.name || !invRoadState(invRoad).active)) invVisaIRuta(p);
    invShowLast(); invRitaKarta();
    if (pfOppen()) renderInvLager();
    return true;
  }
  // Stabil radnyckel i länken. Det synliga ID-numret kan ändras när sträckor tillkommer.
  async function invOpenLink() {
    const hash = location.hash, params = new URLSearchParams(hash.slice(1)), id = params.get('inventering');
    if (!invReady || !id) return;
    const match = p => String(p.id) === id && Status.inventering(p.status)
      && (!params.has('vag') || String(p.vag).split('/')[0] === params.get('vag'));
    let found = invLista().find(match);
    if (!found && navigator.onLine && Ark.conn()) {
      try {
        const rows = await Ark.lista();
        if (location.hash !== hash) return;
        pfLista = rows; pfGammal = false;
        found = invLista().find(match);
      } catch { return toast('Kunde inte hämta inventeringen. Försök igen när du har täckning.', 5000); }
    }
    if (!found || !invShowPoint(found)) toast('Hittade inte inventeringen. Kontrollera anslutningen till listan.', 5000);
  }
  window.addEventListener('hashchange', invOpenLink);
  function invShowLast() {
    if (!invFocus) return;
    const { road, a, b } = invFocus, R = Engine.findRoad(road);
    invFocus = null;
    const path = R && Engine.segment(R, a, b);
    if (!path || !path.length) return;
    pauseFollow(true);
    const size = map.getSize(), hud = $('hud').getBoundingClientRect();
    const wide = size.x > 760, top = Math.min(size.y * .48, hud.bottom + 18);
    const bounds = [...path, ...invOffsetSegments(R, a, b, 'Båda', 5, (invReveal?.types?.length || 1) + 2).flat()];
    map.fitBounds(L.latLngBounds(bounds), { animate: false, maxZoom: 18,
      paddingTopLeft: wide ? [Math.ceil(hud.right) + 60, 60] : [60, Math.max(top, 60)],
      paddingBottomRight: [Math.min(96, size.x * .24), Math.min(120, size.y * .22)] });
    toast('Väg ' + road + ' · MED ' + fmtM(a) + '–' + fmtM(b) + ' · ' + fmtM(b - a), 3000);
  }
  // Fler år: Google låter inte appar visa äldre årgångar, så samma plats och riktning öppnas i Google Maps (Se fler datum)
  function oppnaFlerAr(u) {
    if (!u) return toast('Vänta tills gatubilden har laddats');
    window.open(u, '_blank', 'noopener');
    toast('I Google Maps: tryck på datumet i bilden → Se fler datum', 5500);
  }
  const panoLank = o => o ? `https://www.google.com/maps/@?api=1&map_action=pano&viewpoint=${(+o.lat).toFixed(6)},${(+o.lon).toFixed(6)}&heading=${Math.round(o.heading || 0)}` : null;
  $('gvAr').onclick = () => { const i = gvStor && gvStor.info && gvStor.info(); oppnaFlerAr((i && Gatuvy.lank(i)) || panoLank(gvStart)); };
  $('gvStang').onclick = stangGv;
  // Ny punkt här: först frågan Ny punkt eller Inventering (version 36)
  function valjTyp(text) {
    return new Promise(res => {
      $('valTypText').textContent = text || 'Vad vill du spara?'; $('valTyp').classList.remove('hidden');
      const klar = v => { $('valTyp').classList.add('hidden'); res(v); };
      $('valPunkt').onclick = () => klar('punkt'); $('valInv').onclick = () => klar('inv'); $('valAvbryt').onclick = () => klar(null);
    });
  }
  $('gvNy').onclick = async () => {
    const i = gvStor && (gvStor.info() || (gvStor.enkel && gvStart ? { lat: gvStart.lat, lon: gvStart.lon, sida: null, hit: null } : null));
    if (!i) return toast('Vänta tills gatubilden har laddats');
    const typ = await valjTyp(); if (!typ) return;
    busy(true, 'Gör kartbild …');
    let ph = null;
    try {
      const cv = await Render.mapCanvas([{ lat: i.lat, lon: i.lon, label: '' }], 1600, 1200, { zoom: 16, scale: 2, pinScale: 1.4 });
      ph = await new Promise(r => cv.toBlob(r, 'image/jpeg', 0.85));
      if (ph) ph.kartbild = true;
    } catch (e) { console.warn('kartbild', e); }
    busy(false);
    const vag = i.hit ? i.hit.name : gvStart && gvStart.vag, inv = typ === 'inv';
    const info = roadInfoAt(i.lat, i.lon, vag, 100);
    newDraft({ ...info, rastPos: [i.lat, i.lon], sida: i.sida || null, franGatuvy: true, photos: ph ? [ph] : [], gatuvy: Gatuvy.lank(i),
      vagbildRef: info.road && info.med != null ? { road: info.road, med: info.med } : null, inv, status: inv ? 'Inventering' : null });
    if (!ph && draft.vagbildRef) kartbildPlanera();
    toast(gvStor.enkel ? 'Punkten hamnar där gubben släpptes – flytta nålen om det behövs' : 'Kartbild tillagd. Ta gärna ett riktigt foto på plats senare.', 4500);
  };

  // ---------- Mät sträcka i gatuvyn: Trafikverkets vägbild (version 36) ----------
  // Googles bild är till för att titta och hitta stället. Start och stopp sätts i Trafikverkets egna foton (PMSv4,
  // vägytemätningen, ett foto per 20 m), så sektionen är vägbildens löpande längd (= appens MED). Var man står i
  // Googles bild används bara för att öppna vägbilden på samma ställe. −5/−1/+1/+5 m finjusterar punkten.
  let vb = null, vbMap = null, vbLager = null, vbNr = 0, vbFitKey = '';
  const vagTxt = n => /^E/i.test(n) ? n : 'väg ' + n, VagTxt = n => /^E/i.test(n) ? n : 'Väg ' + n;
  const IKON_PLAY = '<svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true"><polygon points="7,4 20,12 7,20" fill="currentColor"/></svg>';
  const IKON_STOPP = '<svg width="15" height="15" viewBox="0 0 24 24" aria-hidden="true"><rect x="4" y="4" width="16" height="16" rx="2" fill="currentColor"/></svg>';
  function gvMatVisa() {
      const klar = !!(vb && vb.stopp != null), startad = !!(vb && vb.start != null);
      $('gvMat').querySelector('b').textContent = klar ? 'Uppdatera stopp' : startad ? 'Stopp sträcka' : 'Start sträcka';
      $('gvMatTxt').textContent = klar ? 'Tillfällig mätning · välj Trafikverket för att se den' : startad ? 'Stanna i Google · tryck när sträckan slutar' : 'Mät direkt i Google-fliken';
    }
    function gvMatKlick() {
      // Ett nytt stopp ersätter det tidigare när användaren vill justera slutet.
      const i = gvStor && !gvStor.enkel && gvStor.info && gvStor.info();
      if (!i || !i.hit || !Number.isFinite(i.hit.med)) return toast('Vänta tills vägsektionen har laddats');
      const R = Engine.findRoad(i.hit.name);
      if (!R) return toast('Vägen finns inte i vägdatan');
      const ll = Math.max(0, Math.min(i.hit.med, R.lm));
      if (vb && vb.start != null) {
        if (vb.R !== R) return toast('Stopp måste vara på samma väg som start');
        if (Math.abs(ll - vb.start) < 1) return toast('Flytta dig minst en meter från starten');
        vb.ll = ll; vb.stopp = ll;
        toast('Mätning klar – visas tills du stänger gatuvyn', 3500);
      } else {
        vb = { R, ll, start: ll, stopp: null };
        toast('Start registrerad – klicka dig fram och tryck Stopp sträcka', 3500);
      }
      gvMatVisa();
    }
    function gvKalla(trv) {
      gvMatVisa();
    $('gvKGoogle').classList.toggle('sel', !trv); $('gvKTrv').classList.toggle('sel', trv);
    $('gvKGoogle').setAttribute('aria-selected', String(!trv)); $('gvKTrv').setAttribute('aria-selected', String(trv));
    $('gvBox').classList.toggle('hidden', trv); $('gvBar').classList.toggle('hidden', trv || invLage);
    $('gvInvWork').classList.toggle('source-hidden', trv);
    $('vbVy').classList.toggle('hidden', !trv); $('gvVag').classList.toggle('hidden', !trv);
    if (!trv) { $('vbBar').classList.add('hidden'); $('vbKlar').classList.add('hidden'); $('gvLage').innerHTML = ''; }
    $('sheetGv').classList.toggle('vb-pa', trv);
  }
  // Vägen och MED där man är i gatuvyn – bara för att öppna vägbilden på samma ställe
  function gvHar() {
    const i = gvStor && gvStor.info && gvStor.info();
    if (i && i.hit && i.hit.med != null) return { vag: i.hit.name, med: i.hit.med };
    if (gvStart) {
      const r = roadInfoAt(gvStart.lat, gvStart.lon, gvStart.vag || null, 100);
      if (r && r.road && r.med != null) return { vag: r.road, med: r.med };
    }
    return null;
  }
let gvUnderlagTimer = 0, gvUnderlagSeq = 0;
  const gvUnderlagTal = n => n!=null && Number.isFinite(Number(n)) ? new Intl.NumberFormat('sv-SE', { maximumFractionDigits: 1 }).format(Number(n)) : '–';
  const gvUnderlagDatum = s => { const d = s && new Date(s); return d && !isNaN(d) ? d.toLocaleDateString('sv-SE', { year: 'numeric', month: 'short', day: 'numeric', timeZone: 'Europe/Stockholm' }) : '–'; };
  function gvUnderlagPlanera(pos) {
    const box = $('gvUnderlag'); if (!box || !box.open) return;
    clearTimeout(gvUnderlagTimer);
    const nr = ++gvUnderlagSeq, target = pos || gvHar(), out = $('gvUnderlagBody');
    out.toggleAttribute('data-loading', !!target && target.med != null);
    if (!target || target.med == null) { out.textContent = 'Vänta tills väg och MED-sektion har hittats.'; return; }
    out.textContent = `Hämtar väg ${target.vag}, MED ${fmtM(target.med)} …`;
    gvUnderlagTimer = setTimeout(async () => {
      try {
        const R = Engine.findRoad(target.vag);
        if (R) RoadInfo.ensure(R.name);
        const j = await RoadInfo.detail(target.vag, target.med);
        if (nr !== gvUnderlagSeq || !box.open) return;
        out.innerHTML = `<header><b>Väg ${escI(target.vag)} · MED ${fmtM(target.med)}</b>
          <button type="button" class="bd-link">Släntprofil</button></header><div class="bd-detail">${RoadInfo.showData(j)}</div>`;
        out.querySelector('.bd-link').onclick = () => RoadInfo.open(R, target.med, 'height');
      } catch (e) {
        if (nr !== gvUnderlagSeq || !box.open) return;
        const reason = /okänd åtgärd/i.test(e.message || '')
          ? 'Det kopplade skriptet saknar stöd för vägdata. Uppdatera Apps Script för att hämta aktuella mätningar.'
          : e.message || 'Kunde inte hämta Trafikverkets data.';
        const d = vagdata(Engine.findRoad(target.vag), target.med);
        const facts = [
          ['Hastighet', d.h && gvUnderlagTal(d.h) + ' km/h'],
          ['ÅDT', d.a == null ? null : gvUnderlagTal(d.a)],
          ['Vägklass', d.k],
          ['Slitlager', d.s && (d.s === 2 ? 'Grus' : 'Belagd')]
        ].filter(([, value]) => value != null && value !== 0);
        const fields = facts.map(([label, value]) => '<span><small>' + label + '</small><b>' + escI(value) + '</b></span>').join('');
        out.innerHTML = '<header><b>Väg ' + escI(target.vag) + ' · MED ' + escI(fmtM(target.med)) + '</b><small>' + escI(reason) + '</small></header>'
          + '<section><b>Lokala uppgifter · PMSv4</b>'
          + (fields ? '<div class="gv-underlag-values">' + fields + '</div>' : '<small>Lokala värden saknas på den här sektionen.</small>')
          + '</section><footer>Vägnät byggt ' + escI(window.ROADS.built || '–') + ' <a href="https://pmsv4.trafikverket.se/" target="_blank" rel="noopener">Öppna PMSv4</a></footer>';
      } finally { if (nr === gvUnderlagSeq) out.removeAttribute('data-loading'); }
    }, 350);
  }
  $('gvUnderlag').addEventListener('toggle', () => { if ($('gvUnderlag').open) gvUnderlagPlanera(); });
    function vbOppna() {
      if (vb && vb.start != null && (vb.stopp != null || !gvHar() || gvHar().vag !== vb.R.name)) { gvKalla(true); vbKartaInit(); vbRita(); return; }
    const h = gvHar();
    if (!h) return toast('Vänta tills gatubilden har laddats – eller gå närmare vägen', 3500);
    const R = Engine.findRoad(h.vag);
    if (!R) return toast(`${VagTxt(h.vag)} finns inte i vägdatan`);
    if (!Vagbild.finns(R)) return toast(`Trafikverket har inga vägbilder för ${vagTxt(R.name)} – grusvägar är inte fotograferade än`, 4500);
    const ll = Math.max(0, Math.min(h.med, R.lm));
    if (vb && vb.R === R) { if (vb.stopp == null) vb.ll = ll; }
    else { if (vb && vb.start != null) toast(`Mätningen på ${vagTxt(vb.R.name)} släpptes – du är på ${vagTxt(R.name)} nu`, 3500); vb = { R, ll, start: null, stopp: null }; }
    gvKalla(true); vbKartaInit(); vbRita();
  }
  function vbStang() { vb = null; vbNr++; vbFitKey = ''; gvKalla(false); if (vbMap) { vbMap.remove(); vbMap = null; vbLager = null; } }
  function vbRita() {
    if (!vb) return;
    const R = vb.R, ll = vb.ll, nr = ++vbNr, klar = vb.stopp != null;
    gvUnderlagPlanera({ vag: R.name, med: ll });
    setShield($('gvShield'), { name: R.name, cls: R.cls });
    $('gvMed').textContent = `MED ${fmtM(ll)}`;
    $('gvSub').textContent = 'Riktning MED · Trafikverkets vägbild';
    $('vbNuMed').textContent = fmtM(ll);
    $('vbStartMed').textContent = vb.start != null ? fmtM(vb.start) : '–';
    $('vbStartL').textContent = vb.start != null ? 'START ✓' : 'START';
    $('vbStartRuta').classList.toggle('start', vb.start != null);
    $('vbLangd').textContent = vb.start != null ? fmtM(Math.abs((klar ? vb.stopp : ll) - vb.start)) : '–';
    $('vbBar').classList.toggle('hidden', klar); $('vbKlar').classList.toggle('hidden', !klar);
    $('vbKInfo').textContent = invLage ? 'Vad vill du spara?' : 'Tillfällig mätning · visas tills du stänger gatuvyn.';
    $('vbKlar').querySelector('.mk-val').classList.toggle('hidden', !invLage);
    $('vbVy').classList.toggle('klar', klar);
    $('gvLage').innerHTML = vb.start != null && !klar ? '<span class="vb-pill">PÅGÅR</span>' : klar ? '<span class="vb-pill klar">KLAR</span>' : '';
    const st = $('vbStart'); st.className = vb.start == null ? 'vb-start' : 'vb-stopp';
    st.innerHTML = vb.start == null ? IKON_PLAY + 'Start här' : IKON_STOPP + 'Stopp här';
    $('vbPunkt').classList.toggle('hidden', vb.start != null);
    $('vbInfo').textContent = vb.start == null ? 'Stega till där sträckan börjar och tryck Start här. Pilarna på tangentbordet stegar också.'
      : 'Stega till där sträckan slutar och tryck Stopp här. Tryck på START för att gå tillbaka dit.';
    if (klar) {
      const a = Math.min(vb.start, vb.stopp), b = Math.max(vb.start, vb.stopp);
      setShield($('vbKShield'), { name: R.name, cls: R.cls });
      $('vbKSek').textContent = `${fmtM(a)} → ${fmtM(b)}`; $('vbKLangd').textContent = fmtM(b - a);
    }
    $('vbVantar').classList.remove('hidden'); $('vbVantar').setAttribute('data-loading', '');
    $('vbVantar').textContent = 'Hämtar vägbild …';
    Vagbild.ladda(R, ll).catch(() => null).then(f => {
      if (nr !== vbNr || !vb) return;
      $('vbVantar').removeAttribute('data-loading');
      if (!f) {
        $('vbImg').classList.add('tom'); $('vbVantar').textContent = 'Inget foto just här – stega vidare';
        $('vbEtikett').innerHTML = `<b>${escI(VagTxt(R.name))} · MED ${fmtM(ll)}</b>`; return;
      }
      $('vbImg').classList.remove('tom'); $('vbImg').src = f.src; $('vbVantar').classList.add('hidden');
      $('vbEtikett').innerHTML = `<b>${escI(VagTxt(R.name))} · MED ${fmtM(ll)}</b><small>Foto ${f.datum} · Trafikverket PMSv4 · gäller ${fmtM(f.seg)}–${fmtM(Math.min(f.seg + 20, R.lm))}</small>`;
      Vagbild.forhamta(R, ll);
    });
    vbKartaRita();
  }
  function vbKartaInit() {
    if (vbMap) { setTimeout(() => { if (vbMap) { vbMap.invalidateSize(); vbKartaRita(); } }, 60); return; }
    vbMap = L.map('vbKarta', { zoomControl: false, scrollWheelZoom: 'center', doubleClickZoom: false, boxZoom: false, keyboard: false, attributionControl: true }).setView(map.getCenter(), map.getZoom());
    vbMap.on('moveend zoomend', () => invUpdateWorkText(vbMap));
    vbMap.attributionControl.setPrefix(false);
    sattBakgrund(vbMap);
    vbLager = L.layerGroup().addTo(vbMap);
    setTimeout(() => { if (vbMap) { vbMap.invalidateSize(); vbKartaRita(); } }, 80);
  }
  const vbPos = (R, m) => { const q = Engine.pointAt(R, Math.max(0, Math.min(m, R.lm)), 'med'); return q ? Sweref.toWgs(q.E, q.N) : null; };
  function vbInventeringsArbeten(R) {
    if (!invLage || !R || !invRecentSel) return [];
    const kind=invRecentSel[0],id=invRecentSel.slice(2);
    if (kind === 'g') {
      const group = invRoadState(R.name).groups.find(x => String(x.uid) === id);
      return group && Array.isArray(group.ranges) ? group.ranges : [];
    }
    if (kind === 'p') {
      const p = invLista().find(x => String(x.id) === id && String(x.vag || '').split('/')[0].trim() === R.name);
      return p ? invPunktArbeten(p) : [];
    }
    return [];
  }
  function vbKartaRita() {
    if (!vbMap || !vb || !vbLager) return;
    invClearWorkText(vbLager); vbLager.clearLayers();
    const R = vb.R, klar = vb.stopp != null, b = klar ? vb.stopp : vb.ll, nu = vbPos(R, b); if (!nu) return;
    const workRanges = vbInventeringsArbeten(R).filter(x => x && Number.isFinite(x.a) && Number.isFinite(x.b));
    const workLanes = invRangeLanes(workRanges), boundsPoints = [];
    workRanges.forEach((work, i) => {
      const color = invArbFarg(work.type), segments = invOffsetSegments(R, work.a, work.b, work.side, 5, workLanes[i]);
      segments.forEach((seg, sideIndex) => {
        if (seg.length < 2) return;
        L.polyline(seg, { color: '#fff', weight: 11, opacity: .95, lineCap: 'round', interactive: false }).addTo(vbLager);
        L.polyline(seg, { color, weight: 7, lineCap: 'round', interactive: false }).addTo(vbLager);
        boundsPoints.push(...seg);
        if (sideIndex === 0) invAddWorkLabel(vbMap, vbLager, seg, work.type);
      });
    });
    if(workRanges.length){
      const p=[...invLocalPoints(),...invLista()].find(x=>(x.invGroup?'g:'+x.invGroup.uid:'p:'+x.id)===invRecentSel);
      if(p)invSlopeDraw(vbLager,p,workRanges);
    }
    invUpdateWorkText(vbMap);
    if (vb.start != null && Math.abs(b - vb.start) >= 1) {
      const seg = Engine.segment(R, Math.min(vb.start, b), Math.max(vb.start, b));
      L.polyline(seg, { color: '#fff', weight: 11, opacity: 1, lineCap: 'round', interactive: false }).addTo(vbLager);
      L.polyline(seg, { color: '#2e9e44', weight: 7, lineCap: 'round', interactive: false }).addTo(vbLager);
      if (klar && !boundsPoints.length) vbMap.fitBounds(L.latLngBounds(seg), { padding: [30, 30], maxZoom: 17, animate: false });
    }
    if (vb.start != null) { const sp = vbPos(R, vb.start); if (sp) L.circleMarker(sp, { radius: 8, color: '#fff', weight: 3, fillColor: '#2e9e44', fillOpacity: 1, interactive: false }).addTo(vbLager); }
    L.circleMarker(nu, { radius: 8, color: '#fff', weight: 3, fillColor: klar ? '#d7261e' : '#1d5fb4', fillOpacity: 1, interactive: false }).addTo(vbLager);
    if (boundsPoints.length) {
      const fitKey = invRecentSel + '|' + workRanges.map(x => String(x.type) + ':' + x.a + ':' + x.b + ':' + x.side).join('|');
      if (fitKey !== vbFitKey) { vbMap.fitBounds(L.latLngBounds(boundsPoints), { padding: [28, 28], maxZoom: 16, animate: false }); vbFitKey = fitKey; }
    } else if (!klar) {
      vbFitKey = '';
      vbMap.setView(nu, vbMap._loaded ? Math.max(vbMap.getZoom(), 15) : 16, { animate: false });
    }
  }
  function vbSteg(d) {
    if (!vb || vb.stopp != null) return;
    const ny = Math.max(0, Math.min(vb.R.lm, vb.ll + d));
    if (ny === vb.ll) return toast(ny === 0 ? 'Vägen börjar här' : 'Vägen slutar här');
    vb.ll = ny; vbRita();
  }
  $('vbVy').querySelectorAll('.vb-steg button, .vb-fin button').forEach(b => b.onclick = () => vbSteg(+b.dataset.d));
  document.addEventListener('keydown', ev => {   // på datorn: ← → stegar 20 m, med Shift 1 m
    if (!vb || $('sheetGv').classList.contains('hidden') || $('vbVy').classList.contains('hidden')) return;
    if (/^(INPUT|TEXTAREA|SELECT)$/.test((document.activeElement || {}).tagName || '')) return;
    if (!$('sheetEntry').classList.contains('hidden') || !$('valTyp').classList.contains('hidden')) return;
    if (ev.key === 'ArrowRight' || ev.key === 'ArrowLeft') { ev.preventDefault(); vbSteg((ev.key === 'ArrowRight' ? 1 : -1) * (ev.shiftKey ? 1 : 20)); }
  });
  $('gvKTrv').onclick = () => { if (!$('vbVy').classList.contains('hidden')) return; vbOppna(); };
  $('gvMat').onclick = gvMatKlick;
  $('gvKGoogle').onclick = () => gvKalla(false);
  $('vbStart').onclick = () => {
    if (!vb) return;
    if (vb.start == null) { vb.start = vb.ll; try { navigator.vibrate && navigator.vibrate(40); } catch (e) {} toast(`Start ${fmtM(vb.ll)} – stega till slutet`, 2500); }
    else {
      if (Math.abs(vb.ll - vb.start) < 1) return toast('Stega fram minst en meter först');
      vb.stopp = vb.ll; try { navigator.vibrate && navigator.vibrate(60); } catch (e) {}
      clearTimeout(toastT); $('toast').classList.add('hidden');   // rutan Mätningen klar säger resten
    }
    vbRita();
  };
  $('vbStartRuta').onclick = () => { if (vb && vb.start != null && vb.stopp == null && vb.ll !== vb.start) { vb.ll = vb.start; vbRita(); } };
  $('vbKFortsatt').onclick = () => { if (!vb) return; vb.ll = vb.stopp ?? vb.ll; vb.stopp = null; vbRita(); toast('Mätningen fortsätter – Stopp här vid slutet', 2500); };
  $('vbKAvbryt').onclick = () => { if (!vb) return; vb.ll = vb.start; vb.start = vb.stopp = null; vbRita(); };
  $('vbKPunkt').onclick = () => { if (invLage) vbSpara(false); };
  $('vbKInv').onclick = () => { if (invLage) vbSpara(true); };
  $('vbPunkt').onclick = async () => { if (!vb) return; const typ = await valjTyp(); if (typ) vbSpara(typ === 'inv', true); };
  // Riktningen längs vägen (MED) vid sektionen, så att länken till Googles gatuvy tittar åt rätt håll
  function vagRiktning(R, m) {
    const p1 = Engine.pointAt(R, Math.max(0, m - 8), 'med'), p2 = Engine.pointAt(R, Math.min(R.lm, m + 8), 'med');
    return p1 && p2 ? (Math.atan2(p2.E - p1.E, p2.N - p1.N) * 180 / Math.PI + 360) % 360 : 0;
  }
  // Ny punkt eller Inventering: formuläret öppnas med väg, start, slut och längd ifyllda (ingen kamera, man sitter vid datorn)
  async function vbSpara(inv, enPunkt) {
    if (!vb) return;
    const R = vb.R, a = enPunkt ? vb.ll : Math.min(vb.start, vb.stopp), b = enPunkt ? null : Math.max(vb.start, vb.stopp);
    const s0 = vbPos(R, a), s1 = b != null ? vbPos(R, b) : null;
    if (!s0) return toast('Hittar inte sektionen på vägen');
    busy(true, 'Gör kartbild …');
    let ph = null;
    try {
      const cv = await Render.mapCanvas([{ lat: s0[0], lon: s0[1], label: '' }].concat(s1 ? [{ lat: s1[0], lon: s1[1], label: '' }] : []), 1600, 1200, { zoom: 16, scale: 2, pinScale: 1.4, route: b != null ? Engine.segment(R, a, b) : null });
      ph = await new Promise(r => cv.toBlob(r, 'image/jpeg', 0.85)); if (ph) ph.kartbild = true;
    } catch (e) { console.warn('kartbild', e); }
    busy(false);
    const q = Engine.pointAt(R, Math.min(a, R.lm), 'med');
    const o = { ...roadInfoAt(s0[0], s0[1], R.name, 100), road: R.name, cls: R.cls, med: a, mot: q ? q.mot : null, till: b, rastPos: [s0[0], s0[1]],
      matt: b != null ? b - a : null, mattKalla: 'vagbild', vagbildRef: { road: R.name, med: a }, inv, status: inv ? 'Inventering' : null, photos: ph ? [ph] : [], franGatuvy: true,
      gatuvy: panoLank({ lat: s0[0], lon: s0[1], heading: vagRiktning(R, a) }) };
    if (!enPunkt) { vb.ll = b; vb.start = vb.stopp = null; }   // nästa sträcka kan börja där den här slutade
    vbRita();
    newDraft(o);
  }
  // Gubben: tryck på knappen och sedan på vägen
  let gubbeLage = false;
  function gubbe(on) {
    gubbeLage = on; $('btnGubbe').classList.toggle('on', on); document.body.classList.toggle('gubbe-lage', on);
    if (on) toast('Tryck på vägen – eller håll in gubben och dra ut den på kartan', 3500);
  }
  // Ett kort tryck på gubben: tryck sedan på vägen. Håll in (eller dra) för att lyfta ut gubben över kartan.
  const gbKnapp = $('btnGubbe');
  let gd = null, gbDrogTill = 0, gbFigur = null, gbBubbla = null, gbLjus = null;
  gbKnapp.onclick = () => { if (Date.now() < gbDrogTill) return; gubbe(!gubbeLage); };   // hindra klick efter touch-/musdrag från att slå av läget igen
  gbKnapp.oncontextmenu = ev => ev.preventDefault();
  document.addEventListener('keydown', ev => {
    if (ev.key !== 'Escape') return;
    if (gd) gbStopp(); else if (gubbeLage) gubbe(false);
  });
  const vibrera = ms => { try { navigator.vibrate && navigator.vibrate(ms); } catch (e) {} };
  function gbLyft() {
    if (!gd || gd.aktiv) return;
    clearTimeout(gd.t); gd.aktiv = true;
    if (gubbeLage) gubbe(false);
    document.body.classList.add('gubbe-drar');
    gbFigur = document.createElement('div'); gbFigur.className = 'gubbe-figur';
    gbFigur.innerHTML = gbKnapp.querySelector('svg').outerHTML;
    gbBubbla = document.createElement('div'); gbBubbla.className = 'gubbe-bubbla hidden';
    document.body.append(gbFigur, gbBubbla);
    vibrera(12);
    gbFlytta();
    const loop = () => { if (!gd || !gd.aktiv) return; gbKant(); gd.raf = requestAnimationFrame(loop); };
    gd.raf = requestAnimationFrame(loop);
  }
  // Nära kartans kant flyttar sig kartan, så att man kan dra gubben längre bort
  function gbKant() {
    if (!gd.ute) return;   // medan man håller kvar fingret på knappen står kartan still
    const r = $('map').getBoundingClientRect(), hx = gd.x, hy = gd.y - gd.lyft, z = 40;
    const v = (a, lo, hi) => a < lo + z ? -Math.ceil((lo + z - a) / 4) : a > hi - z ? Math.ceil((a - (hi - z)) / 4) : 0;
    const vx = Math.max(-12, Math.min(12, v(hx, r.left, r.right))), vy = Math.max(-12, Math.min(12, v(hy, r.top + 60, r.bottom)));
    if (vx || vy) { map.panBy([vx, vy], { animate: false }); gbFlytta(); }
  }
  // Närmaste väg vid en punkt på skärmen, inom rad px
  function gbVagVid(x, y, rad) {
    const r = $('map').getBoundingClientRect();
    if (x < r.left || x > r.right || y < r.top || y > r.bottom) return null;
    const ll = map.containerPointToLatLng([x - r.left, y - r.top]), [E, N] = Sweref.toSweref(ll.lat, ll.lng);
    return Engine.locate(E, N, { maxD: Math.max(8, rad * mPerPx(map)) }).hit;
  }
  function gbFlytta() {
    if (!gd.ute && Math.hypot(gd.x - gd.x0, gd.y - gd.y0) > 44) gd.ute = true;
    const r = $('map').getBoundingClientRect(), hx = gd.x, hy = gd.y - gd.lyft;
    const ll = map.containerPointToLatLng([hx - r.left, hy - r.top]);
    const [E, N] = Sweref.toSweref(ll.lat, ll.lng), mpp = mPerPx(map);
    let q = null;
    // Magnet: gubben följer vägen som lyser tills man drar tydligt bort från den (drygt 1 cm)
    if (gd.R) { q = Engine.nearestOn(gd.R, E, N); if (!q || q.d > gd.slapp * mpp) q = null; }
    if (!q) q = Engine.locate(E, N, { maxD: Math.max(8, gd.fang * mpp) }).hit;
    if (!q && gd.lyft) q = gbVagVid(gd.x, gd.y, gd.fang);   // fingret på vägen i stället för gubben
    const R = q ? q.road : null;
    if (R !== gd.R) {
      gd.R = R;
      if (gbLjus) { gbLjus.remove(); gbLjus = null; }
      if (R) { gbLjus = L.polyline(Engine.latlngs(R), { color: '#fbbf24', weight: 11, opacity: 0.6, interactive: false, lineCap: 'round' }).addTo(map); vibrera(8); }
    }
    gd.q = q;
    let fx = hx, fy = hy;
    if (q) {
      const p = map.latLngToContainerPoint(Sweref.toWgs(q.E, q.N));
      fx = r.left + p.x; fy = r.top + p.y;
      gbBubbla.textContent = `${q.name} · ${fmtM(q.med)}`;
    } else if (gd.ute) gbBubbla.textContent = 'Dra till en väg';
    gbBubbla.classList.toggle('hidden', !q && !gd.ute);
    gbBubbla.classList.toggle('ledig', !q);
    gbFigur.classList.toggle('pa-vag', !!q);
    gbFigur.style.transform = `translate(${fx}px, ${fy}px)`;
    gbBubbla.style.transform = `translate(${fx}px, ${fy - 56}px)`;
  }
  function gbStopp() {
    if (!gd) return;
    clearTimeout(gd.t); cancelAnimationFrame(gd.raf);
    if (gd.aktiv) gbDrogTill = Date.now() + 500;
    gd = null;
    document.body.classList.remove('gubbe-drar');
    [gbFigur, gbBubbla].forEach(e => e && e.remove()); gbFigur = gbBubbla = null;
    if (gbLjus) { gbLjus.remove(); gbLjus = null; }
  }
  // Mus och penna: pekarhändelser. Finger: pekhändelser direkt (stoppar webbläsarens egna gester som rullning och långtryck).
  function gbStart(id, x, y, touch) {
    gd = { id, x0: x, y0: y, x, y, lyft: touch ? 56 : 0, fang: touch ? 32 : 24, slapp: touch ? 70 : 55, aktiv: false, R: null, q: null };
    gd.t = setTimeout(gbLyft, touch ? 250 : 300);
  }
  function gbDra(x, y) {
    gd.x = x; gd.y = y;
    if (!gd.aktiv && Math.hypot(gd.x - gd.x0, gd.y - gd.y0) > 8) gbLyft();
    if (gd.aktiv) gbFlytta();
  }
  function gbSlapp() {
    let q = gd.q; const ute = gd.ute;
    if (!q) q = gbVagVid(gd.x, gd.y - gd.lyft, 90) || (gd.lyft ? gbVagVid(gd.x, gd.y, 90) : null);
    gbStopp();
    if (!q) return toast(ute ? 'Ingen statlig väg där. Dra gubben till en väg – vägen lyser gult när gubben sitter fast.'
      : 'Håll in gubben och dra ut den till en väg – eller tryck kort och sedan på vägen.', 4500);
    const [lat, lon] = Sweref.toWgs(q.E, q.N);
    oppnaGv({ lat, lon, heading: q.bearing, vag: q.name });
  }
  gbKnapp.addEventListener('pointerdown', ev => {
    if (ev.pointerType === 'touch' || ev.button > 0 || gd) return;
    gbStart(ev.pointerId, ev.clientX, ev.clientY, false);
    try { gbKnapp.setPointerCapture(ev.pointerId); } catch (e) {}
  });
  gbKnapp.addEventListener('pointermove', ev => { if (gd && ev.pointerId === gd.id) gbDra(ev.clientX, ev.clientY); });
  gbKnapp.addEventListener('pointerup', ev => {
    if (!gd || ev.pointerId !== gd.id) return;
    if (!gd.aktiv) { clearTimeout(gd.t); gd = null; return; }   // kort klick: click sköter det
    gbDra(ev.clientX, ev.clientY);   // använd pekarens slutposition även om sista pointermove uteblev
    gbSlapp();
  });
  gbKnapp.addEventListener('pointercancel', ev => { if (gd && ev.pointerId === gd.id) gbStopp(); });
  gbKnapp.addEventListener('touchstart', ev => {
    if (ev.touches.length !== 1) { if (gd) gbStopp(); return; }
    ev.preventDefault();   // ingen rullning, inget långtrycksmeny, inget klick efteråt
    if (gd) gbStopp();
    const t = ev.touches[0]; gbStart('touch', t.clientX, t.clientY, true);
  }, { passive: false });
  gbKnapp.addEventListener('touchmove', ev => {
    if (!gd || gd.id !== 'touch') return;
    ev.preventDefault();
    const t = ev.touches[0]; if (t) gbDra(t.clientX, t.clientY);
  }, { passive: false });
  gbKnapp.addEventListener('touchend', ev => {
    if (!gd || gd.id !== 'touch') return;
    ev.preventDefault();
    const t = ev.changedTouches && ev.changedTouches[0];
    if (gd.aktiv && t) gbDra(t.clientX, t.clientY);   // touchend kan vara sista positionshändelsen
    if (!gd.aktiv) { clearTimeout(gd.t); gd = null; gbDrogTill = Date.now() + 500; gubbe(!gubbeLage); return; }   // kort tryck: tryck sedan på vägen
    gbSlapp();
  }, { passive: false });
  gbKnapp.addEventListener('touchcancel', () => {
    if (!gd || gd.id !== 'touch') return;
    const aktiv = gd.aktiv; gbStopp();
    if (aktiv) { gubbe(true); toast('Telefonen avbröt dragningen. Tryck på vägen där du vill se gatuvyn.', 4500); }
  });
  map.on('click', ev => {
    if (routePlanner.picking()) return;
    if (!gubbeLage) return vkKlick(ev);
    gubbe(false);
    const [E, N] = Sweref.toSweref(ev.latlng.lat, ev.latlng.lng);
    const hit = Engine.locate(E, N, { maxD: 250 }).hit;
    if (!hit) return toast('Ingen statlig väg där – tryck närmare en väg', 3500);
    const [lat, lon] = Sweref.toWgs(hit.E, hit.N);
    oppnaGv({ lat, lon, heading: hit.bearing, vag: hit.name });
  });
  // Gatuvy-knapp i sökträffarnas ruta
  function gvKnapp(lat, lon, txt) {
    const b = document.createElement('button'); b.className = 'link'; b.textContent = txt || 'Gatuvy här';
    b.onclick = () => {
      map.closePopup();
      const [E, N] = Sweref.toSweref(lat, lon), hit = Engine.locate(E, N, { maxD: 300 }).hit;
      const ll = hit ? Sweref.toWgs(hit.E, hit.N) : [lat, lon];
      oppnaGv({ lat: ll[0], lon: ll[1], heading: hit ? hit.bearing : 0, vag: hit ? hit.name : null });
    };
    return b;
  }

  // ---------- Adressök (Googles Geocoding). Bara positionen används, adresstexten från Google visas inte. ----------
  async function sokAdress(t) {
    const out = $('searchResult'), ticket = ++addressRequest;
    out.parentElement.scrollTop = 0;
    const stale = () => ticket !== addressRequest || $('sheetSearch').classList.contains('hidden') || $('sokText').value.trim() !== t;
    document.activeElement && document.activeElement.blur();
    if (!t) return;
    if (!navigator.onLine) { out.textContent = 'Adressök behöver täckning.'; return; }
    out.innerHTML = '<span class="bas-loading">Söker adress …</span>';
    const ready = await hamtaNyckel();
    if (stale()) return;
    if (!ready) { out.textContent = 'Adressök behöver en Google-nyckel. Vägsök fungerar direkt.'; return; }
    let r;
    try { r = await Gatuvy.adress(t); } catch (e) { if (!stale()) out.textContent = e.message || 'Adressöket fungerade inte.'; return; }
    if (stale()) return;
    if (!r) { out.textContent = 'Ingen säker adress i Värmland. Skriv gata, husnummer och ort, t.ex. Järnvägsgatan 4, Karlstad.'; return; }
    stangVagkort(); map.stop();
    out.textContent = '';
    searchLayer.clearLayers(); pauseFollow(true);
    const info = roadInfoAt(r.lat, r.lon, null, 300);
    const el = document.createElement('div');
    el.innerHTML = `<b>${esc(t)}</b><br>` + (info.road ? `Närmaste statliga väg: <b>${esc(info.road)}</b> · MED ${fmtM(info.med)}${info.dist > 30 ? ` (${Math.round(info.dist)} m bort)` : ''}` : 'Ingen statlig väg inom 300 m')
      + (r.exakt ? '' : '<br><span class="muted">Ungefärligt läge</span>');
    const act = document.createElement('div'); act.className = 'pop-act';
    act.append(gvKnapp(r.lat, r.lon));
    act.insertAdjacentHTML('beforeend', `<a href="https://www.google.com/maps/dir/?api=1&destination=${r.lat.toFixed(6)},${r.lon.toFixed(6)}" target="_blank" rel="noopener">Navigera hit</a>`);
    el.append(act);
    map.setView([r.lat, r.lon], 17, { animate: false }); $('sheetSearch').classList.add('hidden');
    L.marker([r.lat, r.lon], { icon: PIN }).addTo(searchLayer).bindPopup(el, popPan()).openPopup();
  }

  // ---------- Vägkortet: tryck på en statlig väg på kartan ----------
  // Visar väg, MED, MOT, vägklass och driftområde just där, med Gatuvy, Navigera och Ny punkt.
  const vkLager = L.layerGroup().addTo(map);
  let vk = null, vkPopup = false;
  map.on('preclick', () => { vkPopup = !!(map._popup && map.hasLayer(map._popup)); });   // trycket stängde en ruta på kartan
  const vkChip = (t, cls) => `<span class="vk-chip${cls ? ' ' + cls : ''}">${esc(t)}</span>`;
  function visaVagkort(hit) {
    const R = Engine.findRoad(hit.name), [lat, lon] = Sweref.toWgs(hit.E, hit.N);
    vk = { hit, lat, lon };
    vkLager.clearLayers();
    L.circleMarker([lat, lon], { radius: 17, stroke: false, fillColor: '#1d5fb4', fillOpacity: 0.22, interactive: false }).addTo(vkLager);
    L.circleMarker([lat, lon], { radius: 8, color: '#fff', weight: 3, fillColor: '#1d5fb4', fillOpacity: 1, interactive: false }).addTo(vkLager);
    setShield($('vkShield'), hit);
    $('vkMed').textContent = fmtM(hit.med);
    const f = fix && Date.now() - fix.t < 300000 ? fix : null;
    $('vkSub').textContent = [hit.mot != null ? `MOT ${fmtM(hit.mot)}` : '', f ? avstTxt(avstM(f.lat, f.lon, lat, lon)) : ''].filter(Boolean).join(' · ');
    const update = () => {
      if (vk?.hit !== hit) return;
    const d = vagdata(R, hit.med), dd = R && Engine.doAt(R, hit.med);
      $('vkChips').innerHTML = [d.k ? vkChip('Vägklass ' + d.k) : '', d.s ? vkChip(d.s === 2 ? 'Grus' : 'Belagd') : '', d.a ? vkChip('ÅDT ' + d.a) : '',
        d.h ? vkChip(d.h + ' km/h') : '', d.width ? vkChip(BasData.fmt(d.width,' m')) : '', dd ? vkChip(dd.name, 'do') : ''].join('');
      justeraFabs();
    };
    update();
    if (R) RoadInfo.ensure(R.name).then(update);
    $('vkData').onclick = () => RoadInfo.open(R,hit.med);
    $('vkSlope').onclick = () => RoadInfo.open(R,hit.med,'height');
    $('vkNav').href = `https://www.google.com/maps/dir/?api=1&destination=${lat.toFixed(6)},${lon.toFixed(6)}`;
    $('vagkort').classList.remove('hidden'); document.body.classList.add('vk-oppen');
    justeraFabs();
  }
  function stangVagkort() { vk = null; vkLager.clearLayers(); $('vagkort').classList.add('hidden'); document.body.classList.remove('vk-oppen'); justeraFabs(); }
  function vkKlick(ev) {
    if (vkPopup) return;
    const [E, N] = Sweref.toSweref(ev.latlng.lat, ev.latlng.lng);
    const hit = Engine.locate(E, N, { prevName: vk ? vk.hit.name : null, maxD: Math.min(1500, Math.max(25, 30 * mPerPx(map))) }).hit;
    if (!hit) { if (vk) stangVagkort(); return; }
    visaVagkort(hit);
  }
  $('vkX').onclick = stangVagkort;
  $('vkGv').onclick = () => { if (vk) oppnaGv({ lat: vk.lat, lon: vk.lon, heading: vk.hit.bearing, vag: vk.hit.name }); };
  $('vkNy').onclick = () => {
    if (!vk) return; const v = vk; stangVagkort();
    newDraft({ ...roadInfoAt(v.lat, v.lon, v.hit.name, 100), rastPos: [v.lat, v.lon], franKartan: true });
  };

  // ---------- Mät åtgärd: Start här → kör eller gå till slutet → Stopp här → Ny punkt med sträckan ifylld ----------
  // Väg och MED tas från GPS:en, som när man trycker Ny punkt. Mätningen sparas i telefonen, så den överlever en omstart.
  if (mat && !(Date.now() - mat.t < 12 * 3600e3)) mat = null;   // en glömd mätning från igår gäller inte
  const matLager = L.layerGroup().addTo(map);
  const IKON_PLUS = '<svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>';
  function nyKnappText() {
    const b = $('btnNew'); b.classList.toggle('mat', !!matPa);
    b.innerHTML = matPa ? '<svg width="26" height="26" viewBox="0 0 24 24" aria-hidden="true"><polygon points="7,4 20,12 7,20" fill="currentColor"/></svg><b>Start här</b><small>Vid början av sträckan</small>'
      : IKON_PLUS + (invLage ? '<b>Ny inventering</b><small>Välj plats och spara</small>' : '<b>Ny punkt</b><small>Välj plats och spara</small>');
  }
  function renderMat() {
    const v = $('matVaxel'); v.classList.toggle('pa', matPa); v.setAttribute('aria-checked', String(matPa));
    nyKnappText();
    document.body.classList.toggle('mater', !!mat);
    $('matPanel').classList.toggle('hidden', !mat || !!mat.stopp);
    $('matKlar').classList.toggle('hidden', !mat || !mat.stopp);
    document.body.classList.toggle('mk-oppen', !!(mat && mat.stopp));
    matUppdatera(); justeraFabs();
  }
  function matUppdatera() {
    matLager.clearLayers();
    if (!mat) return;
    if (mat.stopp) return matKlarRita();
    const h = liveHit(), R = Engine.findRoad(mat.road), pa = !!(h && h.name === mat.road);
    $('matStartMed').textContent = fmtM(mat.med);
    $('matNuMed').textContent = pa ? fmtM(h.med) : '–';
    $('matLangd').textContent = pa ? fmtM(Math.abs(h.med - mat.med)) : '–';
    $('matInfo').textContent = !h ? 'Väntar på GPS …' : !pa ? `Du är på ${/^E/.test(h.name) ? '' : 'väg '}${h.name}, inte väg ${mat.road}`
      : `Väg ${mat.road}${fix && fix.acc ? ` · GPS ±${Math.round(fix.acc)} m` : ''} · kör eller gå till slutet`;
    $('matStopp').disabled = !pa;
    if (!R) return;
    if (pa && Math.abs(h.med - mat.med) >= 2) {
      const seg = Engine.segment(R, mat.med, h.med);
      L.polyline(seg, { color: '#fff', weight: 11, opacity: 0.9, interactive: false, lineCap: 'round' }).addTo(matLager);
      L.polyline(seg, { color: '#2e9e44', weight: 7, interactive: false, lineCap: 'round' }).addTo(matLager);
    }
    L.circleMarker([mat.lat, mat.lon], { radius: 8, color: '#fff', weight: 3, fillColor: '#2e9e44', fillOpacity: 1, interactive: false }).addTo(matLager);
  }
  function matStart() {
    const h = liveHit();
    if (!h) return toast('Väntar på GPS – stå på vägen en stund och tryck igen', 3500);
    const [lat, lon] = Sweref.toWgs(h.E, h.N);
    mat = { road: h.name, cls: h.cls, med: h.med, lat, lon, acc: fix && fix.acc, t: Date.now() };
    Ark.LS.set('matning', mat); vibrera(40);
    toast(`Start ${/^E/.test(h.name) ? '' : 'väg '}${h.name} · ${fmtM(h.med)} – kör eller gå till slutet`, 3000);
    renderMat();
  }
  function matAvbryt(tyst) { mat = null; Ark.LS.set('matning', null); renderMat(); if (!tyst) toast('Mätningen avbröts'); }
  $('matVaxel').onclick = () => {
    matPa = !matPa; Ark.LS.set('matPa', matPa);
    if (!matPa && mat) matAvbryt(true);
    renderMat();
    toast(matPa ? 'Mät åtgärd: tryck Start här vid början och Stopp här vid slutet' : 'Mät åtgärd av – Ny punkt som vanligt', 3500);
  };
  $('matAvbryt').onclick = () => matAvbryt();
  $('matStartRuta').onclick = () => {   // ny start där man står (om man tryckte Start för tidigt)
    const h = liveHit(); if (!h) return toast('Väntar på GPS');
    matStart();
  };
  // Stopp här: mätningen stannar och två bubblor frågar vad som ska sparas (version 34)
  $('matStopp').onclick = () => {
    const h = liveHit();
    if (!mat || !h || h.name !== mat.road) return matUppdatera();
    mat.stopp = { med: h.med, t: Date.now() };
    Ark.LS.set('matning', mat); vibrera(60); renderMat();
  };
  function matSektion() {
    const a = Math.min(mat.med, mat.stopp.med), b = Math.max(mat.med, mat.stopp.med);
    return { a, b, langd: b - a };
  }
  function matKlarRita() {
    const { a, b, langd } = matSektion(), R = Engine.findRoad(mat.road);
    setShield($('mkShield'), R ? { name: R.name, cls: R.cls } : { name: mat.road, cls: mat.cls || 'l' });
    $('mkSek').textContent = `${fmtM(a)} → ${fmtM(b)}`;
    $('mkLangd').textContent = fmtM(langd);
    $('mkInvTxt').textContent = (Ark.LS.get('skriptv', 0) || 0) >= 12 ? 'Till fliken Inventering' : 'Status Inventering';
    if (!R || langd < 2) return;
    const seg = Engine.segment(R, a, b);
    L.polyline(seg, { color: '#fff', weight: 11, opacity: 0.9, interactive: false, lineCap: 'round' }).addTo(matLager);
    L.polyline(seg, { color: '#2e9e44', weight: 7, interactive: false, lineCap: 'round' }).addTo(matLager);
    const q = Engine.pointAt(R, mat.stopp.med, 'med');
    L.circleMarker([mat.lat, mat.lon], { radius: 8, color: '#fff', weight: 3, fillColor: '#2e9e44', fillOpacity: 1, interactive: false }).addTo(matLager);
    if (q) L.circleMarker(Sweref.toWgs(q.E, q.N), { radius: 8, color: '#fff', weight: 3, fillColor: '#d7261e', fillOpacity: 1, interactive: false }).addTo(matLager);
  }
  // Ny punkt eller Inventering: formuläret öppnas med start, slut och längd ifyllda, och kameran startar
  function matSpara(inv) {
    if (!mat || !mat.stopp) return;
    const { a, b, langd } = matSektion(), R = Engine.findRoad(mat.road);
    const q = R && Engine.pointAt(R, a, 'med'), ll = q ? Sweref.toWgs(q.E, q.N) : [mat.lat, mat.lon];
    const o = { ...roadInfoAt(ll[0], ll[1], mat.road, 100), road: mat.road, cls: mat.cls, med: a, mot: q ? q.mot : null, till: langd >= 3 ? b : null,
      rastPos: [mat.lat, mat.lon], acc: mat.acc, matt: langd, inv, status: inv ? 'Inventering' : null };
    mat = null; Ark.LS.set('matning', null); renderMat();
    newDraft(o);
    try { $('addCam').click(); } catch (e) {}
  }
  $('mkPunkt').onclick = () => matSpara(false);
  $('mkInv').onclick = () => matSpara(true);
  $('mkFortsatt').onclick = () => { if (!mat) return; delete mat.stopp; Ark.LS.set('matning', mat); renderMat(); toast('Mätningen fortsätter – Stopp här vid slutet', 2500); };
  $('mkAvbryt').onclick = () => matAvbryt();

  // Knapparna till höger ligger alltid ovanför det som syns längst ner (raden, vägkortet eller mätningen)
  function justeraFabs() {
    const el = !$('vagkort').classList.contains('hidden') ? $('vagkort') : mat ? (mat.stopp ? $('matKlar') : $('matPanel')) : document.body.classList.contains('route-active') && !$('routeDrive').classList.contains('hidden') ? $('routeDrive').querySelector('.drive-bottom') : document.querySelector('.bar');
    const r = el.getBoundingClientRect();
    if (r.height) document.documentElement.style.setProperty('--nedre', Math.max(0, Math.round(window.innerHeight - r.top)) + 'px');
  }
  window.addEventListener('resize', justeraFabs);
  renderMat();

  // ---------- Telefonen: som en app (version 34) ----------
  // Bara telefoner, datorn är som förut. Android: rutan "Gör BAS till en app" med Installera (webbläsarens egen
  // installation), och tills appen är installerad går den i helskärm vid första trycket. iPhone: rutan visar hur man
  // lägger appen på hemskärmen (Safari kan inte helskärm). Öppnad från hemskärmen syns ingen ruta.
  {
    const ua = navigator.userAgent || '';
    const iOS = /iPhone|iPad|iPod/i.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
    const MOBIL = !!((navigator.userAgentData && navigator.userAgentData.mobile) || /Android|iPhone|iPad|iPod|Mobile/i.test(ua) || iOS);
    const fristaende = () => matchMedia('(display-mode: standalone), (display-mode: fullscreen)').matches || navigator.standalone === true;
    window.BAS_APP = { MOBIL, iOS };
    if (MOBIL && !fristaende()) {
      let erbjud = null;
      const kort = $('appKort');
      const visaKort = () => {
        if (fristaende() || sessionStorage.getItem('appKortSenare')) return;
        const steg = $('akSteg');
        if (erbjud) { steg.classList.add('hidden'); $('akLista').classList.remove('hidden'); $('akInstallera').textContent = 'Installera'; }
        else {
          $('akLista').classList.add('hidden'); steg.classList.remove('hidden');
          steg.innerHTML = iOS ? '<li>Tryck på <b>Dela</b> (rutan med pilen) längst ner i Safari.</li><li>Välj <b>Lägg till på hemskärmen</b> → <b>Lägg till</b>.</li><li>Öppna <b>BAS</b> från hemskärmen. Om appen där ber om en koppling, klistra in din personliga länk under Inställningar ⚙.</li>'
            : '<li>Tryck på menyn <b>⋮</b> uppe till höger i webbläsaren.</li><li>Välj <b>Installera app</b> eller <b>Lägg till på startskärmen</b>.</li><li>Öppna <b>BAS</b> från hemskärmen.</li>';
          $('akInstallera').textContent = 'Jag förstår';
        }
        $('akSub').textContent = iOS ? 'iPhone: lägg den på hemskärmen' : 'Bara på telefonen';
        kort.classList.remove('hidden');
      };
      window.addEventListener('beforeinstallprompt', ev => { ev.preventDefault(); erbjud = ev; if (!kort.classList.contains('hidden')) visaKort(); });
      window.addEventListener('appinstalled', () => { kort.classList.add('hidden'); erbjud = null; toast('Klart – öppna BAS från hemskärmen', 5000); });
      $('akInstallera').onclick = async () => {
        if (!erbjud) { kort.classList.add('hidden'); sessionStorage.setItem('appKortSenare', '1'); return; }
        try { await erbjud.prompt(); const val = await erbjud.userChoice; if (val && val.outcome === 'accepted') kort.classList.add('hidden'); } catch (e) {}
        erbjud = null;
      };
      $('akSenare').onclick = () => { kort.classList.add('hidden'); sessionStorage.setItem('appKortSenare', '1'); };
      // visas en stund efter start, när inget annat är öppet
      setTimeout(function forsok() {
        if (!$('sheetSettings').classList.contains('hidden') || !$('sheetEntry').classList.contains('hidden')) return setTimeout(forsok, 4000);
        visaKort();
      }, 1800);
      // Android: helskärm vid första trycket (inte på kameraknappen eller rutan), och igen om man lämnat helskärmen
      const de = document.documentElement;
      if (!iOS && (de.requestFullscreen || de.webkitRequestFullscreen)) {
        const iHel = () => !!(document.fullscreenElement || document.webkitFullscreenElement);
        document.addEventListener('click', ev => {
          if (iHel() || fristaende() || !kort.classList.contains('hidden')) return;
          if (ev.target.closest && ev.target.closest('label[for], input[type=file], #appKort, #btnHel, a[target]')) return;
          try { const r = de.requestFullscreen ? de.requestFullscreen({ navigationUI: 'hide' }) : de.webkitRequestFullscreen(); if (r && r.catch) r.catch(() => {}); } catch (e) {}
        }, true);
      }
    }
  }

  // ---------- Fortsätt där man var (version 35) ----------
  // Android kan stänga appen i bakgrunden när man byter till en annan app en stund. Därför sparas var man är när appen
  // göms – kartläget, ett påbörjat formulär (med bilder och text), en öppen punkt eller väg i listan – och tas upp igen
  // när appen startar inom 30 minuter.
  {
    let dbp = null;
    const db = () => dbp || (dbp = new Promise((res, rej) => {
      const r = indexedDB.open('basostra-lage', 1);
      r.onupgradeneeded = () => r.result.createObjectStore('lage');
      r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
    }));
    const tx = async (mode, fn) => { const d = await db(); return new Promise((res, rej) => { const t = d.transaction('lage', mode), q = fn(t.objectStore('lage')); t.oncomplete = () => res(q && q.result); t.onerror = () => rej(t.error); }); };
    const oppen = id => !$(id).classList.contains('hidden');
    function nu() {
      const c = map.getCenter(), o = { t: Date.now(), c: [c.lat, c.lng], z: map.getZoom(), follow };
      if (draft && oppen('sheetEntry')) {
        try { readForm(); } catch (e) {}
        const { photos, ...rest } = draft;
        o.draft = JSON.parse(JSON.stringify(rest)); o.photos = (photos || []).slice();
      } else if (pt && pt.p && pt.p.id && oppen('sheetPoint')) o.punkt = pt.p.id;
      else if (oppen('sheetList')) o.lista = { vag: !$('listStep2').classList.contains('hidden') ? pickRoad : null };
      return o;
    }
    const spara = () => { try { tx('readwrite', s => s.put(nu(), 'senast')).catch(() => {}); } catch (e) {} };
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') spara(); });
    window.addEventListener('pagehide', spara);
    window.BAS_LAGE = { spara, las: () => tx('readonly', s => s.get('senast')) };
    // vid start: inom 30 minuter tillbaka dit man var
    (async () => {
      let o = null;
      try { o = await tx('readonly', s => s.get('senast')); await tx('readwrite', s => s.delete('senast')); } catch (e) { return; }
      if (!o || !(Date.now() - o.t < 30 * 60e3)) return;
      if (!o.draft && new URLSearchParams(location.hash.slice(1)).has('inventering')) return;
      if (o.c && !o.follow) { pauseFollow(true); map.setView(o.c, o.z || 14); }
      if (o.draft) {
        const d = { ...o.draft, photos: o.photos || [], sel: Math.min(o.draft.sel || 0, Math.max(0, (o.photos || []).length - 1)) };
        showEntry(d); toast('Fortsätter med punkten du höll på med', 3500);
      } else if (o.punkt && Ark.conn()) {
        try { const l = await Ark.lista(); const p = l.find(x => x.id === o.punkt); if (p) openPoint(p); } catch (e) {}
      } else if (o.lista && Ark.conn()) {
        $('btnList').click();
        if (o.lista.vag) { for (let i = 0; i < 40 && !listCache; i++) await new Promise(r => setTimeout(r, 150)); if (listCache) openPick(o.lista.vag); }
      }
    })();
  }

  $('setRoadInfo').onclick = () => RoadInfo.open();
  $('setRegister').onclick = $('wrEntry').onclick = () => WorkRegister.open();
  const closeLayers=()=>$('sheetPunkter').querySelector('[data-close]').click();
  const layerDraft=(lat,lon,text,road)=>newDraft({...roadInfoAt(lat,lon,road,100),rastPos:[lat,lon],franKartan:true,text,status:null,inv:false});
  LocalLayers.mount(map,routePlanner,$('bdLayers'),closeLayers,layerDraft);
  var planUI=BasPlan.mount(map,routePlanner,$('planLayers'),()=>DOVAL,layerDraft,closeLayers);
  $('setPlan').onclick=planUI.open;
  $('setSlope').onclick=()=>BasSlope.configure();
  BasSlope.init(()=>{
    $('gvInvQueue').dataset.rendered='';
    invRefresh();
    const r=invRoad&&Engine.findRoad(invRoad);
    if(invLage&&r)BasSlope.auto(invRoad,vbInventeringsArbeten(r));
  },()=>{
    if(!invLage)return;
    if($('sheetGv').classList.contains('hidden'))invRitaKarta();
    else if(vbMap&&$('sheetGv').classList.contains('vb-pa'))vbKartaRita();
  });
  $('moreWinter').onclick=()=>{$('sheetMore').classList.add('hidden');BasWinter.open(DOVAL)};
  let bdRefresh;
  RoadInfo.init(name => {
    if (roadSpeedHit?.name === name) showRoadSpeed(roadSpeedHit);
    clearTimeout(bdRefresh);
    bdRefresh = setTimeout(() => {
      if (['klass','slitlager'].includes(LAGER.vagar)) { byggdVagar = null; applyRoads(); }
      else updateLabels();
    },400);
  });
  WorkRegister.init(() => {
    invWork.actions = [...new Set(invWork.actions.map(x => WorkRegister.lookup(x)).filter(x => x?.active).map(x=>x.name))];
    delete $('gvInvActions').dataset.selection;
    renderGvInvWork(); renderInvLager(); applyInvLager();
    if (draft && !$('sheetEntry').classList.contains('hidden')) { renderChoices(); renderKonto(); }
  });

  // Appen startar från telefonens sparade kopia. När en ny version har hämtats i bakgrunden visas "Ladda om".
  if ('serviceWorker' in navigator) {
    const hadeVersion = !!navigator.serviceWorker.controller;
    navigator.serviceWorker.addEventListener('controllerchange', () => { if (hadeVersion) $('nyVersion').classList.remove('hidden'); });
    $('nyVersionBtn').onclick = () => location.reload();
    $('nyVersionX').onclick = () => $('nyVersion').classList.add('hidden');
    if (location.protocol === 'https:') navigator.serviceWorker.register('sw.js').then(reg => {
      // Leta direkt efter en publicerad version när appen öppnas, även om den stått öppen kortare än 10 minuter.
      reg.update().catch(() => {});
      // en hemskärmsapp startas sällan om – leta efter ny version när den kommer fram igen (högst var 10:e minut)
      let senast = Date.now();
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible' && Date.now() - senast > 600000) { senast = Date.now(); reg.update().catch(() => {}); }
      });
    }).catch(() => {});
  }
  try { if (navigator.storage && navigator.storage.persist) navigator.storage.persist(); } catch {}
})();
