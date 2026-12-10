(function () {
  'use strict';
  const $ = id => document.getElementById(id);
  const fmtM = Render.fmtM;
  const COLORS = { e: '#1a7f3c', r: '#1d5fb4', l: '#c2410c' };
  const KRIT_COLOR = { 'röd': '#d7261e', 'gul': '#f2b705', 'grön': '#2e9e44' };

  Engine.load(window.ROADS);

  let toastT;
  function toast(msg, ms) { const t = $('toast'); t.textContent = msg; t.classList.remove('hidden'); clearTimeout(toastT); toastT = setTimeout(() => t.classList.add('hidden'), ms || 2800); }
  function busy(on, text) { $('busy').classList.toggle('hidden', !on); if (text) $('busyText').textContent = text; }
  function setShield(el, hit) { el.className = 'shield ' + (hit ? hit.cls : 'none'); el.textContent = hit ? hit.name : '–'; }
  document.querySelectorAll('[data-close]').forEach(b => b.onclick = () => b.closest('.sheet').classList.add('hidden'));
  const pinSvg = c => `<svg width="30" height="40" viewBox="0 0 30 40"><path d="M15 39 C15 39 3 22 3 14 A12 12 0 0 1 27 14 C27 22 15 39 15 39Z" fill="${c}" stroke="#fff" stroke-width="2.5"/><circle cx="15" cy="14" r="4.5" fill="#fff"/></svg>`;
  const PIN = L.divIcon({ className: '', iconSize: [30, 40], iconAnchor: [15, 38], popupAnchor: [0, -34], html: pinSvg('#d7261e') });

  // ---------- Karta ----------
  const map = L.map('map', { zoomControl: false, preferCanvas: true }).setView([59.78, 14.05], 9);
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 19, attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> · vägdata Trafikverket PMSv4'
  }).addTo(map);
  const canvasR = L.canvas({ padding: 0.3 });
  let showRoads = Ark.LS.get('roads', true);
  const roadLayer = L.layerGroup(), labelLayer = L.layerGroup().addTo(map), hiLayer = L.layerGroup().addTo(map);
  const pointsLayer = L.layerGroup(); let showPoints = false;
  let roadsBuilt = false;
  function buildRoads() {
    if (roadsBuilt) return; roadsBuilt = true;
    for (const r of Engine.roads) L.polyline(Engine.latlngs(r), { renderer: canvasR, color: COLORS[r.cls], weight: r.cls === 'l' ? 3 : 4, opacity: 0.55, interactive: false }).addTo(roadLayer);
  }
  function applyRoads() {
    $('btnLayers').classList.toggle('on', showRoads);
    if (showRoads) { buildRoads(); roadLayer.addTo(map); } else map.removeLayer(roadLayer);
    updateLabels();
  }
  function updateLabels() {
    labelLayer.clearLayers();
    const z = map.getZoom(); if (!showRoads || z < 9) return;
    const b = map.getBounds().pad(0.05), used = [];
    const step = z >= 13 ? 1 : z === 12 ? 2 : z === 11 ? 4 : z === 10 ? 8 : 16;
    const order = Engine.roads.slice().sort((a, c) => (a.cls === 'l') - (c.cls === 'l'));
    for (const r of order) {
      if (r.cls === 'l' && z < 11) continue;
      Engine.labelPoints(r).forEach((p, i) => {
        if (i % step || !b.contains(p)) return;
        const q = map.latLngToContainerPoint(p);
        if (used.some(u => Math.abs(u.x - q.x) < 56 && Math.abs(u.y - q.y) < 26)) return;
        used.push(q);
        L.marker(p, { interactive: false, keyboard: false, icon: L.divIcon({ className: 'lbl-shield', iconSize: [0, 0], html: `<span class="shield sm ${r.cls}">${r.name}</span>` }) }).addTo(labelLayer);
      });
    }
  }
  map.on('moveend zoomend', updateLabels);
  $('btnLayers').onclick = () => { showRoads = !showRoads; Ark.LS.set('roads', showRoads); applyRoads(); };
  applyRoads();

  // Punkter från arket på kartan (position räknas fram från väg + MED)
  const STAT_COLOR = { 'O': '#2f6fb0', '1': '#2e9e44', '2': '#f2b705', '3': '#d7261e' };
  async function loadPoints() {
    pointsLayer.clearLayers();
    if (!Ark.conn()) { openSettings('Koppla appen till listan först.'); return false; }
    try {
      const list = await Ark.lista();
      let shown = 0, noPos = 0;
      for (const p of list) {
        const st = (p.status || '').trim(), k = st[0];
        if (k === '4' || k === '5') continue;
        const r = p.vag && Engine.findRoad(p.vag), med = parseInt(String(p.med || '').replace(/\D/g, ''), 10);
        const pt = r && !isNaN(med) ? Engine.pointAt(r, med, 'med') : null;
        if (!pt) { noPos++; continue; }
        const [lat, lon] = Sweref.toWgs(pt.E, pt.N);
        const img = p.bilder ? `<br><a href="https://drive.google.com/file/d/${encodeURIComponent(p.bilder.split(/[,\s]+/)[0])}/view" target="_blank" rel="noopener">Visa bild</a>` : '';
        const gm = `https://www.google.com/maps/dir/?api=1&destination=${lat.toFixed(6)},${lon.toFixed(6)}`;
        L.marker([lat, lon], { icon: L.divIcon({ className: '', iconSize: [30, 40], iconAnchor: [15, 38], popupAnchor: [0, -34], html: pinSvg(STAT_COLOR[k] || '#777') }) })
          .bindPopup(`<b>Väg ${esc(p.vag)} · MED ${fmtM(med)}</b>${p.till ? ' – ' + esc(p.till) : ''}<br>${esc(p.vad)}<br><span class="muted">${esc(st)} · ${esc(p.id)}</span>${img}<br><a href="${gm}" target="_blank" rel="noopener">Navigera hit</a>`)
          .addTo(pointsLayer);
        shown++;
      }
      toast(`${shown} öppna punkter visas` + (noPos ? ` (${noPos} saknar väg/MED)` : ''), 3500);
      return true;
    } catch (e) { toast('Kunde inte hämta listan: ' + e.message, 4000); return false; }
  }
  const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  $('btnPoints').onclick = async () => {
    showPoints = !showPoints;
    if (showPoints && !(await loadPoints())) showPoints = false;
    $('btnPoints').classList.toggle('on', showPoints);
    showPoints ? pointsLayer.addTo(map) : map.removeLayer(pointsLayer);
  };

  // ---------- GPS ----------
  let fix = null, follow = true, curName = null, lastMed = null, dirText = '', dirHist = [];
  const meIcon = deg => L.divIcon({ className: 'me', iconSize: [26, 26], iconAnchor: [13, 13], html:
    deg == null ? '<svg viewBox="0 0 26 26"><circle cx="13" cy="13" r="8" fill="#1d5fb4" stroke="#fff" stroke-width="3"/></svg>'
      : `<svg viewBox="0 0 26 26" style="transform:rotate(${deg}deg)"><path d="M13 2 L22 23 L13 18 L4 23 Z" fill="#1d5fb4" stroke="#fff" stroke-width="2.2" stroke-linejoin="round"/></svg>` });
  const me = L.marker([0, 0], { icon: meIcon(null), interactive: false, zIndexOffset: 1000 });
  const accC = L.circle([0, 0], { radius: 1, color: '#1d5fb4', weight: 1, fillOpacity: 0.08, interactive: false });
  let hiRoadName = null, firstFix = true;

  function onFix(p) {
    const c = p.coords;
    const [E, N] = Sweref.toSweref(c.latitude, c.longitude);
    const heading = (c.speed != null && c.speed > 1.5 && c.heading != null && !isNaN(c.heading)) ? c.heading : null;
    const res = Engine.locate(E, N, { prevName: curName, heading });
    fix = { lat: c.latitude, lon: c.longitude, E, N, acc: c.accuracy, heading, t: Date.now(), res };
    const ll = [c.latitude, c.longitude];
    me.setLatLng(ll).setIcon(meIcon(heading)); accC.setLatLng(ll).setRadius(c.accuracy || 1);
    if (!map.hasLayer(me)) { me.addTo(map); accC.addTo(map); }
    if (follow) { if (firstFix) map.setView(ll, 15); else map.panTo(ll, { animate: true, duration: 0.5 }); }
    firstFix = false;
    updateHud(res);
  }
  function updateHud(res) {
    const hit = res.hit;
    setShield($('hudShield'), hit);
    $('hud').classList.toggle('far', !hit);
    if (hit) {
      if (hit.name !== curName) { curName = hit.name; lastMed = null; dirHist = []; dirText = ''; }
      if (lastMed != null) {
        const d = hit.med - lastMed;
        if (Math.abs(d) >= 4) { dirHist.push(Math.sign(d)); if (dirHist.length > 3) dirHist.shift(); lastMed = hit.med; }
        const s = dirHist.reduce((a, b) => a + b, 0);
        if (dirHist.length >= 2 && Math.abs(s) >= 2) dirText = s > 0 ? '▲ kör MED' : '▼ kör MOT';
      } else lastMed = hit.med;
      $('hudMed').textContent = fmtM(hit.med);
      $('hudMot').innerHTML = 'MOT <b>' + fmtM(hit.mot) + '</b>';
      $('hudDir').textContent = dirText;
      const parts = [`${Math.round(hit.d)} m från vägen`, `GPS ±${Math.round(fix.acc)} m`];
      if (hit.also && hit.also.length) parts.unshift('Även väg ' + hit.also.join(', '));
      $('hudInfo').textContent = parts.join(' · ');
      highlight(hit.road);
    } else {
      curName = null;
      $('hudMed').textContent = '–'; $('hudMot').textContent = 'MOT –'; $('hudDir').textContent = '';
      const n = Engine.nearestAny(fix.E, fix.N);
      $('hudInfo').textContent = 'Ingen statlig väg inom 75 m' + (n ? ` · närmast väg ${n.name} (${n.d < 1000 ? Math.round(n.d) + ' m' : (n.d / 1000).toFixed(1) + ' km'})` : '');
      highlight(null);
    }
  }
  function highlight(r) {
    const name = r ? r.name : null;
    if (name === hiRoadName) return; hiRoadName = name; hiLayer.clearLayers();
    if (r) L.polyline(Engine.latlngs(r), { color: '#ffd400', weight: 9, opacity: 0.55, interactive: false }).addTo(hiLayer);
  }
  function onErr(e) { $('hudInfo').textContent = e.code === 1 ? 'Platsåtkomst nekad – tillåt plats för sidan i webbläsarens inställningar' : 'Söker GPS …'; }
  if ('geolocation' in navigator) navigator.geolocation.watchPosition(onFix, onErr, { enableHighAccuracy: true, maximumAge: 2000, timeout: 20000 });
  else $('hudInfo').textContent = 'GPS saknas i den här webbläsaren';

  map.on('dragstart', () => { follow = false; $('btnFollow').classList.remove('on'); });
  $('btnFollow').onclick = () => { follow = true; $('btnFollow').classList.add('on'); if (fix) map.setView([fix.lat, fix.lon], Math.max(map.getZoom(), 14)); };

  let wake = null;
  async function keepAwake() { try { if ('wakeLock' in navigator && document.visibilityState === 'visible') wake = await navigator.wakeLock.request('screen'); } catch {} }
  document.addEventListener('visibilitychange', () => { keepAwake(); if (document.visibilityState === 'visible') trySync(); });
  keepAwake();

  // ---------- Ny punkt ----------
  let draft = null, entryMap = null, entryMarker = null, fixAtTap = null;
  const snapFix = () => { fixAtTap = fix && Date.now() - fix.t < 30000 ? { ...fix } : null; };
  document.querySelector('label[for=camInput]').addEventListener('click', snapFix);
  document.querySelector('label[for=libInput]').addEventListener('click', snapFix);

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
  function roadInfoAt(lat, lon, prevName) {
    const [E, N] = Sweref.toSweref(lat, lon);
    const r = Engine.locate(E, N, { prevName, maxD: 100 }).hit;
    return { lat, lon, E, N, road: r ? r.name : null, cls: r ? r.cls : null, med: r ? r.med : null, mot: r ? r.mot : null, dist: r ? r.d : null, also: r ? r.also : [] };
  }

  async function onPhoto(ev) {
    const fromAlbum = ev.target.id === 'libInput';
    const file = ev.target.files && ev.target.files[0]; ev.target.value = '';
    if (!file) return;
    busy(true, 'Hämtar position …');
    try {
      const photo = await downscale(file, 2000);
      let f = fixAtTap || (fix && Date.now() - fix.t < 30000 ? fix : null) || await freshFix();
      let manual = false;
      if (!f) { const c = map.getCenter(); f = { lat: c.lat, lon: c.lng, acc: null }; manual = true; }
      draft = { uid: crypto.randomUUID(), created: Date.now(), acc: f.acc, text: '', photo, status: null, sida: null, konto: '', ...roadInfoAt(f.lat, f.lon, curName) };
      showEntry(draft);
      if (manual) toast('Ingen GPS-position – placera nålen på kartan', 4000);
      else if (fromAlbum) toast('Bild från album: kontrollera att nålen står där bilden togs', 4500);
    } catch (e) { console.error(e); toast('Kunde inte läsa bilden'); }
    busy(false);
  }
  $('camInput').onchange = onPhoto; $('libInput').onchange = onPhoto;

  function fillEntryRoad(e) {
    setShield($('entryShield'), e.road ? { name: e.road, cls: e.cls } : null);
    $('entryMed').textContent = e.road ? 'MED ' + fmtM(e.med) : 'Ingen statlig väg inom 100 m';
    $('entryMot').textContent = e.road ? `MOT ${fmtM(e.mot)} · ${Math.round(e.dist)} m från vägen` + (e.also && e.also.length ? ' · även ' + e.also.join(', ') : '') : 'Dra nålen till vägen';
  }
  function renderChoices() {
    document.querySelectorAll('#statBox button').forEach(b => {
      b.classList.toggle('sel', b.dataset.s === draft.status);
      b.onclick = () => { draft.status = b.dataset.s; renderChoices(); };
    });
    document.querySelectorAll('#sideBox button').forEach(b => {
      b.classList.toggle('sel', b.dataset.v === draft.sida);
      b.onclick = () => { draft.sida = draft.sida === b.dataset.v ? null : b.dataset.v; renderChoices(); };
    });
  }
  function fillKonton() {
    const k = Ark.LS.get('konton', []) || [];
    $('kontoList').innerHTML = k.map(v => `<option value="${esc(v)}">`).join('');
  }
  let imgUrl = null;
  function showEntry(e) {
    if (imgUrl) URL.revokeObjectURL(imgUrl);
    imgUrl = URL.createObjectURL(e.photo); $('entryImg').src = imgUrl;
    $('entryText').value = ''; $('entryKonto').value = '';
    fillEntryRoad(e); renderChoices(); fillKonton();
    $('sheetEntry').classList.remove('hidden');
    $('sheetEntry').querySelector('.sheet-body').scrollTop = 0;
    setTimeout(() => {
      if (!entryMap) {
        entryMap = L.map('entryMap', { zoomControl: false, attributionControl: false });
        L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19 }).addTo(entryMap);
        entryMarker = L.marker([0, 0], { draggable: true, icon: PIN }).addTo(entryMap);
        entryMarker.on('dragend', () => { const p = entryMarker.getLatLng(); Object.assign(draft, roadInfoAt(p.lat, p.lng, draft.road)); fillEntryRoad(draft); });
        entryMap.on('click', ev => { entryMarker.setLatLng(ev.latlng); entryMarker.fire('dragend'); });
      }
      entryMap.invalidateSize(); entryMap.setView([e.lat, e.lon], 16); entryMarker.setLatLng([e.lat, e.lon]);
    }, 50);
  }

  const KRIT = { 'O': 'obs', '1': 'grön', '2': 'gul', '3': 'röd' };
  $('entrySave').onclick = async () => {
    if (!draft) return;
    if (!draft.status) return toast('Välj status');
    draft.text = $('entryText').value.trim();
    draft.konto = $('entryKonto').value.trim();
    busy(true, 'Sparar …');
    try {
      const wmData = { ...draft, kritisk: KRIT[draft.status[0]], kategori: draft.status.replace(/ behöver åtgärdas omgående/, ''), sidaTxt: draft.sida };
      draft.wm = await Render.watermark(draft.photo, wmData);
      const q = { ...draft }; delete q.photo;
      await Ark.queue.put(q);
      $('sheetEntry').classList.add('hidden');
      busy(false);
      await trySync(true);
    } catch (err) { console.error(err); busy(false); toast('Kunde inte spara: ' + err.message, 5000); }
  };

  // ---------- Synk ----------
  async function updateBadge() {
    const n = await Ark.queue.count();
    $('qBadge').textContent = n + ' i kö'; $('qBadge').classList.toggle('hidden', !n);
    return n;
  }
  async function trySync(afterSave) {
    let n = await updateBadge();
    if (!n) return;
    if (!Ark.conn()) { if (afterSave) { toast('Sparad i telefonen. Koppla appen till listan så skickas den.', 4000); openSettings('Koppla appen till listan så skickas punkterna.'); } return; }
    if (!navigator.onLine) { if (afterSave) toast('Sparad – skickas till listan när du har täckning', 3500); return; }
    const r = await Ark.sync();
    n = await updateBadge();
    if (afterSave) {
      if (!n && r.lastId) toast(`Inlagd i listan som ${r.lastId} ✓`, 3000);
      else if (r.lastError) toast('Sparad i telefonen. Listan svarade: ' + r.lastError, 5000);
      else toast('Sparad – skickas när täckningen är bättre', 3000);
    }
  }
  window.addEventListener('online', () => trySync());
  setInterval(() => trySync(), 60000);
  updateBadge().then(n => n && setTimeout(() => trySync(), 2500));

  // ---------- Listan och inställningar ----------
  $('btnList').onclick = () => {
    const c = Ark.conn();
    if (!c) return openSettings('Koppla appen till listan först.');
    window.open(c.arkUrl, '_blank', 'noopener');
  };
  function openSettings(msg) {
    const c = Ark.conn();
    $('setName').value = Ark.namn();
    $('setCode').value = '';
    $('connInfo').innerHTML = (msg ? `<p class="warnmsg">${esc(msg)}</p>` : '') +
      (c ? `<p>✓ Kopplad till <b>${esc(c.ark)}</b></p>` : '<p>Inte kopplad till någon lista än.</p>');
    $('sheetSettings').classList.remove('hidden');
  }
  $('btnSettings').onclick = () => openSettings();
  $('setSave').onclick = async () => {
    const name = $('setName').value.trim();
    if (!name) return toast('Skriv ditt namn');
    Ark.setNamn(name);
    const code = $('setCode').value.trim();
    if (code) {
      busy(true, 'Kopplar …');
      try { const c = await Ark.connect(code); toast(`Kopplad till ${c.ark} ✓`); }
      catch (e) { busy(false); return toast('Kunde inte koppla: ' + e.message, 5000); }
      busy(false);
    }
    $('sheetSettings').classList.add('hidden');
    trySync();
  };
  // Kopplingslänk: …/#koppla=…
  (async () => {
    if (!/koppla=/.test(location.hash)) return;
    const code = location.hash; history.replaceState(null, '', location.pathname);
    busy(true, 'Kopplar till listan …');
    try {
      const c = await Ark.connect(code); busy(false);
      if (!Ark.namn()) openSettings(`Kopplad till ${c.ark}. Skriv ditt namn så syns det i listan.`);
      else toast(`Kopplad till ${c.ark} ✓`);
    } catch (e) { busy(false); toast('Kopplingen misslyckades: ' + e.message, 5000); }
  })();
  if (Ark.conn()) Ark.loadKonton().catch(() => {});

  // ---------- Sök ----------
  const searchLayer = L.layerGroup().addTo(map);
  $('btnSearch').onclick = () => { $('sheetSearch').classList.remove('hidden'); setTimeout(() => $('searchRoad').focus(), 100); };
  $('searchForm').onsubmit = ev => {
    ev.preventDefault();
    const r = Engine.findRoad($('searchRoad').value), out = $('searchResult');
    if (!r) { out.textContent = 'Hittar ingen statlig väg med det numret i Värmland.'; return; }
    searchLayer.clearLayers(); follow = false; $('btnFollow').classList.remove('on');
    const llTxt = $('searchLL').value.replace(/[^\d]/g, '');
    if (!llTxt) {
      const pl = L.polyline(Engine.latlngs(r), { color: '#ffd400', weight: 9, opacity: 0.7 }).addTo(searchLayer);
      map.fitBounds(pl.getBounds(), { padding: [40, 120] }); $('sheetSearch').classList.add('hidden'); return;
    }
    const dir = $('searchDir').value, p = Engine.pointAt(r, +llTxt, dir);
    if (!p) { out.textContent = `Väg ${r.name} är ${fmtM(dir === 'mot' ? r.lt : r.lm)} lång i ${dir.toUpperCase()}.`; return; }
    const [lat, lon] = Sweref.toWgs(p.E, p.N);
    const gm = `https://www.google.com/maps/dir/?api=1&destination=${lat.toFixed(6)},${lon.toFixed(6)}`;
    L.marker([lat, lon], { icon: PIN }).addTo(searchLayer).bindPopup(`<b>Väg ${r.name}</b><br>MED ${fmtM(p.med)}<br>MOT ${fmtM(p.mot)}<br><a href="${gm}" target="_blank" rel="noopener">Navigera hit i Google Maps</a>`).openPopup();
    map.setView([lat, lon], 15); $('sheetSearch').classList.add('hidden');
  };

  if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => {});
  try { if (navigator.storage && navigator.storage.persist) navigator.storage.persist(); } catch {}
})();
