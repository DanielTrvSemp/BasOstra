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
        const till = parseInt(String(p.till || '').replace(/\D/g, ''), 10);
        if (!isNaN(till) && till !== med) L.polyline(Engine.segment(r, med, till), { color: STAT_COLOR[k] || '#777', weight: 6, dashArray: '2 10', lineCap: 'round', interactive: false }).addTo(pointsLayer);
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
      if (typeof parked !== 'undefined' && parked && parked.road === hit.name) parts.unshift(`Mäter från ${fmtM(parked.med)}: ${fmtM(Math.abs(hit.med - parked.med))}`);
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
  document.querySelectorAll('label[for=libInput]').forEach(l => l.addEventListener('click', snapFix));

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

  async function readFiles(files) {
    const out = [];
    for (const f of files) { try { out.push(await downscale(f, 2000)); } catch (e) { console.warn(e); } }
    return out;
  }
  async function onPhoto(ev) {
    const fromAlbum = ev.target.id === 'libInput';
    const files = [...(ev.target.files || [])]; ev.target.value = '';
    if (!files.length) return;
    busy(true, 'Hämtar position …');
    try {
      const photos = await readFiles(files);
      if (!photos.length) throw new Error('ingen bild');
      let f = fixAtTap || (fix && Date.now() - fix.t < 30000 ? fix : null) || await freshFix();
      let manual = false;
      if (!f) { const c = map.getCenter(); f = { lat: c.lat, lon: c.lng, acc: null }; manual = true; }
      newDraft({ acc: f.acc, photos, ...roadInfoAt(f.lat, f.lon, curName) });
      if (manual) toast('Ingen GPS-position – placera nålen på kartan', 4000);
      else if (fromAlbum) toast('Bild från album: kontrollera att nålen står där bilden togs', 4500);
    } catch (e) { console.error(e); toast('Kunde inte läsa bilden'); }
    busy(false);
  }
  $('camInput').onchange = onPhoto; $('libInput').onchange = onPhoto;
  function newDraft(o) {
    draft = { uid: crypto.randomUUID(), created: Date.now(), text: '', photos: [], sel: 0, status: null, sida: null, konto: '', till: null, stretch: false, ...o };
    showEntry(draft);
  }

  // ---------- Bilder i formuläret ----------
  async function addPhotos(ev) {
    const files = [...(ev.target.files || [])]; ev.target.value = '';
    if (!files.length || !draft) return;
    busy(true, 'Lägger till bild …');
    const ph = await readFiles(files);
    draft.photos.push(...ph); draft.sel = draft.photos.length - 1;
    busy(false); renderPhotos();
  }
  $('addCam').onchange = addPhotos; $('addLib').onchange = addPhotos;
  const thumbUrls = [];
  function removePhoto(i) { draft.photos.splice(i, 1); draft.sel = Math.max(0, Math.min(draft.sel, draft.photos.length - 1)); renderPhotos(); }
  $('bigDel').onclick = () => { if (draft && draft.photos.length) removePhoto(draft.sel); };
  function renderPhotos() {
    thumbUrls.splice(0).forEach(u => URL.revokeObjectURL(u));
    const ph = draft.photos, strip = $('photoStrip');
    $('bigImgBox').classList.toggle('hidden', !ph.length); $('noImg').classList.toggle('hidden', !!ph.length);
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

  // ---------- Väg, sektion och val ----------
  const num = v => { const t = String(v ?? '').replace(/\D/g, ''); return t ? +t : null; };
  function fillEntryRoad(e) {
    setShield($('entryShield'), e.road ? { name: e.road, cls: e.cls } : null);
    $('entryRoadTxt').textContent = e.road ? `Väg ${e.road}` : 'Ingen statlig väg inom 100 m';
    const t = e.till != null && e.till !== e.med ? e.till : null;
    $('entryMot').textContent = !e.road ? 'Dra nålen till vägen' :
      t != null ? `Sträcka ${fmtM(Math.abs(t - e.med))}` :
      (e.mot != null ? `MOT ${fmtM(e.mot)} · ` : '') + (e.dist != null ? `${Math.round(e.dist)} m från vägen` : '') + (e.also && e.also.length ? ' · även ' + e.also.join(', ') : '');
    if (document.activeElement !== $('entryMed')) $('entryMed').value = e.med != null ? e.med : '';
    if (document.activeElement !== $('entryTill')) $('entryTill').value = t != null ? t : '';
    $('btnMeasure').classList.toggle('hidden', !e.road || !!parked || t != null);
  }
  $('entryMed').addEventListener('input', () => { draft.med = num($('entryMed').value); fillEntryRoad(draft); });
  $('entryTill').addEventListener('input', () => { draft.till = num($('entryTill').value); fillEntryRoad(draft); });
  function renderChoices() {
    document.querySelectorAll('#statBox button').forEach(b => {
      b.classList.toggle('sel', b.dataset.s === draft.status);
      b.onclick = () => { draft.status = b.dataset.s; renderChoices(); };
    });
    document.querySelectorAll('#sideBox button').forEach(b => {
      b.classList.toggle('sel', b.dataset.v === draft.sida);
      b.onclick = () => { draft.sida = draft.sida === b.dataset.v ? null : b.dataset.v; renderChoices(); };
    });
    renderKonto();
  }
  const kontoKort = k => { const m = /^([\d.]+)\s*(?:\((?:OR|R)\))?\s*(.*)$/.exec(k || ''); return m ? { kod: m[1], namn: m[2] || m[1] } : { kod: '', namn: k }; };
  function fillKonton() {
    const k = Ark.LS.get('konton', []) || [];
    $('entryKonto').innerHTML = '<option value="">Annat konto … (inget valt)</option>' + k.map(v => `<option value="${esc(v)}">${esc(v)}</option>`).join('');
  }
  function renderKonto() {
    const alla = Ark.LS.get('konton', []) || [];
    let topp = (Ark.LS.get('topp', []) || []).filter(v => alla.includes(v));
    if (topp.length < 6) topp = topp.concat(alla.filter(v => !topp.includes(v)).slice(0, 6 - topp.length));
    $('kontoQuick').innerHTML = topp.map(v => { const k = kontoKort(v); return `<button data-k="${esc(v)}" class="${draft.konto === v ? 'sel' : ''}">${esc(k.namn.length > 34 ? k.namn.slice(0, 32) + '…' : k.namn)}<small>${esc(k.kod)}</small></button>`; }).join('');
    $('kontoQuick').querySelectorAll('button').forEach(b => b.onclick = () => { draft.konto = draft.konto === b.dataset.k ? '' : b.dataset.k; renderKonto(); });
    $('entryKonto').value = draft.konto || '';
  }
  $('entryKonto').onchange = () => { draft.konto = $('entryKonto').value; renderKonto(); };

  function readForm() {
    if (!draft) return;
    draft.text = $('entryText').value.trim();
    draft.med = num($('entryMed').value) ?? draft.med;
    draft.till = num($('entryTill').value);
    if (draft.till != null && draft.med != null && draft.till < draft.med) { const t = draft.till; draft.till = draft.med; draft.med = t; }
    if (draft.till === draft.med) draft.till = null;
  }
  function showEntry(e) {
    draft = e;
    $('entryTitle').textContent = e.till != null || e.stretch ? 'Ny sträcka' : 'Ny punkt';
    $('entryText').value = e.text || '';
    $('pinHint').textContent = e.stretch ? 'Nålen visar sträckans början.' : 'Dra i nålen om bilden är tagen en bit från platsen.';
    fillKonton(); renderPhotos(); fillEntryRoad(e); renderChoices();
    $('sheetEntry').classList.remove('hidden');
    $('sheetEntry').querySelector('.sheet-body').scrollTop = 0;
    setTimeout(() => {
      if (!entryMap) {
        entryMap = L.map('entryMap', { zoomControl: false, attributionControl: false });
        L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19 }).addTo(entryMap);
        entryMarker = L.marker([0, 0], { draggable: true, icon: PIN }).addTo(entryMap);
        entryMarker.on('dragend', () => {
          if (draft.stretch) return;
          const p = entryMarker.getLatLng(); Object.assign(draft, roadInfoAt(p.lat, p.lng, draft.road)); fillEntryRoad(draft);
        });
        entryMap.on('click', ev => { if (draft.stretch) return; entryMarker.setLatLng(ev.latlng); entryMarker.fire('dragend'); });
      }
      entryMap.invalidateSize(); entryMap.setView([e.lat, e.lon], 16); entryMarker.setLatLng([e.lat, e.lon]);
      if (entryMarker.dragging) entryMarker.dragging[draft.stretch ? 'disable' : 'enable']();
    }, 50);
  }

  const KRIT = { 'O': 'obs', '1': 'grön', '2': 'gul', '3': 'röd' };
  async function thumbOf(blob) {
    const bmp = await createImageBitmap(blob); const k = Math.min(1, 480 / Math.max(bmp.width, bmp.height));
    const cv = document.createElement('canvas'); cv.width = Math.round(bmp.width * k); cv.height = Math.round(bmp.height * k);
    cv.getContext('2d').drawImage(bmp, 0, 0, cv.width, cv.height);
    return new Promise(res => cv.toBlob(res, 'image/jpeg', 0.75));
  }
  $('entrySave').onclick = async () => {
    if (!draft) return;
    readForm();
    if (!draft.status) return toast('Välj status');
    busy(true, 'Sparar …');
    try {
      const wmData = { ...draft, kritisk: KRIT[draft.status[0]], kategori: draft.status.replace(/ behöver åtgärdas omgående/, ''), sidaTxt: draft.sida };
      const wms = [];
      for (const [i, ph] of draft.photos.entries()) {
        if (draft.photos.length > 1) $('busyText').textContent = `Stämplar bild ${i + 1} av ${draft.photos.length} …`;
        wms.push(await Render.watermark(ph, { ...wmData, bildNr: draft.photos.length > 1 ? `Bild ${i + 1}/${draft.photos.length}` : '' }));
      }
      const q = { ...draft, wms, tumme: wms.length ? await thumbOf(wms[0]) : null }; delete q.photos;
      await Ark.queue.put(q);
      $('sheetEntry').classList.add('hidden'); draft = null;
      busy(false);
      await trySync(true);
    } catch (err) { console.error(err); busy(false); toast('Kunde inte spara: ' + err.message, 5000); }
  };

  // ---------- Mät sträcka / slutsektion ----------
  // "parked" är en punkt som väntar på sin slutsektion medan man kör. Andra punkter kan tas under tiden.
  let parked = null;
  function renderStretch() {
    $('btnStretch').classList.toggle('active', !!parked);
    $('btnStretch').textContent = parked ? '■ Slut här' : 'Mät sträcka';
    $('hud').classList.toggle('stretch', !!parked);
    $('hudCancel').classList.toggle('hidden', !parked);
  }
  function startMeasure(d) {
    parked = d; renderStretch();
    toast(`Mäter från väg ${d.road} ${fmtM(d.med)}. Kör till slutet och tryck ■ Slut här. Du kan ta andra punkter under tiden.`, 5000);
  }
  $('btnMeasure').onclick = () => {
    readForm();
    if (!draft.road || draft.med == null) return toast('Punkten saknar väg');
    const d = draft; d.stretch = true; draft = null;
    $('sheetEntry').classList.add('hidden');
    startMeasure(d);
  };
  $('hudCancel').onclick = () => {
    if (!parked) return;
    const hasData = parked.photos.length || parked.text || parked.status;
    if (hasData && !confirm('Avbryta mätningen? Punkten öppnas så att du kan spara den utan slutsektion.')) return;
    const d = parked; parked = null; renderStretch();
    if (hasData) showEntry(d);
  };
  $('btnStretch').onclick = () => {
    const hit = fix && Date.now() - fix.t < 30000 && fix.res && fix.res.hit;
    if (!parked) {
      if (!hit) return toast('Stå på en statlig väg för att börja mäta', 3500);
      if (draft && !$('sheetEntry').classList.contains('hidden')) return;
      return startMeasure({ uid: crypto.randomUUID(), created: Date.now(), text: '', photos: [], sel: 0, status: null, sida: null, konto: '', till: null, stretch: true,
        road: hit.name, cls: hit.cls, med: hit.med, mot: hit.mot, dist: 0, also: hit.also, lat: fix.lat, lon: fix.lon, E: fix.E, N: fix.N, acc: fix.acc });
    }
    const d = parked;
    if (!hit || hit.name !== d.road) {
      if (!confirm(`Du står inte på väg ${d.road}. Avsluta ändå? Då skriver du slutsektionen själv.`)) return;
      parked = null; renderStretch(); return showEntry(d);
    }
    parked = null; renderStretch();
    d.till = hit.med;
    if (d.till < d.med) { const t = d.med; d.med = d.till; d.till = t; }
    d.mot = null;
    showEntry(d);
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
  let listCache = null;
  $('btnList').onclick = async () => {
    const c = Ark.conn();
    if (!c) return openSettings('Koppla appen till listan först.');
    $('sheetList').classList.remove('hidden');
    $('repRoad').innerHTML = '<option value="">Hämtar vägar …</option>';
    try {
      listCache = await Ark.lista();
      const cnt = {};
      listCache.forEach(p => { if (p.vag) cnt[p.vag] = (cnt[p.vag] || 0) + 1; });
      const roads = Object.keys(cnt).sort((a, b) => (parseFloat(a.replace(/^E/, '')) || 0) - (parseFloat(b.replace(/^E/, '')) || 0));
      $('repRoad').innerHTML = roads.length ? roads.map(r => `<option value="${esc(r)}">Väg ${esc(r)} (${cnt[r]} ${cnt[r] === 1 ? 'punkt' : 'punkter'})</option>`).join('') : '<option value="">Inga punkter med vägnummer än</option>';
      if (curName && cnt[curName]) $('repRoad').value = curName;
    } catch (e) { $('repRoad').innerHTML = '<option value="">Kunde inte hämta listan</option>'; toast(e.message, 4000); }
  };
  $('openSheet').onclick = () => { const c = Ark.conn(); if (c) window.open(c.arkUrl, '_blank', 'noopener'); };
  $('btnReport').onclick = async () => {
    const road = $('repRoad').value; if (!road || !listCache) return toast('Välj en väg');
    busy(true, 'Skapar rapport …');
    try {
      const blob = await Report.make(road, listCache, { onlyOpen: $('repOpen').checked, progress: t => $('busyText').textContent = t });
      busy(false);
      const d = new Date(), stamp = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
      await deliver(blob, `Rapport väg ${road} ${stamp}.pdf`);
    } catch (e) { console.error(e); busy(false); toast('Rapporten misslyckades: ' + e.message, 5000); }
  };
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
      (c ? `<p>✓ Kopplad till <b>${esc(c.ark)}</b></p>` : '<p>Inte kopplad till någon lista än.</p>');
    $('sheetSettings').classList.remove('hidden');
  }
  $('btnSettings').onclick = () => openSettings();
  $('setSave').onclick = async () => {
    const code = $('setCode').value.trim();
    const name = $('setName').value.trim();
    if (!name && !code) return toast('Skriv ditt namn');
    if (name && !$('setName').disabled) Ark.setNamn(name);
    if (code) {
      busy(true, 'Kopplar …');
      try { const c = await Ark.connect(code); toast(`Kopplad till ${c.ark}${c.personlig ? ' som ' + Ark.namn() : ''} ✓`); if (!Ark.namn()) { busy(false); return openSettings('Kopplad. Skriv ditt namn så syns det i listan.'); } }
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
      else toast(`Kopplad till ${c.ark} som ${Ark.namn()} ✓`);
    } catch (e) { busy(false); toast('Kopplingen misslyckades: ' + e.message, 5000); }
  })();
  if (Ark.conn()) Ark.loadKonton(true).catch(() => {});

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
