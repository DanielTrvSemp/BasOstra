// Gatuvy: Googles Street View inne i appen.
// Fullständig gatuvy (Maps JavaScript API) med en ruta som visar väg och sektion (MED) där bilden är tagen,
// och som uppdateras när man klickar sig fram. Får nyckeln inte använda Maps JavaScript API visas den enkla
// inbäddningen (Maps Embed API) i stället, utan sektionsruta.
// Googles villkor: gatubilderna får visas men inte sparas, och från adressöket används bara latitud och longitud.
(function (g) {
  'use strict';
  const nyckel = () => String(Ark.LS.get('gatuvy', '') || '').trim();
  const fmtM = v => Render.fmtM(v);
  const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  let laddning = null, nekad = false;
  const vidNekad = new Set();
  // Google anropar gm_authFailure när nyckeln inte får användas till Maps JavaScript API
  g.gm_authFailure = () => { nekad = true; vidNekad.forEach(f => { try { f(); } catch (e) {} }); };

  function ladda() {
    if (nekad) return Promise.reject(Object.assign(new Error('Maps JavaScript API är inte påslaget för nyckeln'), { nekad: true }));
    if (g.google && g.google.maps && g.google.maps.importLibrary) return Promise.resolve(g.google.maps);
    if (laddning) return laddning;
    const key = nyckel();
    if (!key) return Promise.reject(Object.assign(new Error('Ingen nyckel'), { ingenNyckel: true }));
    laddning = new Promise((res, rej) => {
      g.__basGoogle = () => res(g.google.maps);
      const s = document.createElement('script');
      s.src = 'https://maps.googleapis.com/maps/api/js?key=' + encodeURIComponent(key) + '&v=weekly&language=sv&region=SE&loading=async&callback=__basGoogle';
      s.async = true;
      s.onerror = () => { laddning = null; s.remove(); rej(new Error('Kunde inte nå Google')); };
      document.head.appendChild(s);
      setTimeout(() => { if (!(g.google && g.google.maps && g.google.maps.importLibrary)) { laddning = null; rej(new Error('Google svarar inte')); } }, 15000);
    });
    return laddning;
  }

  // Väg och sektion där gatubilden är tagen. Vägen man kom från går före, så att korsningar inte byter väg.
  function sektion(lat, lon, vag) {
    const [E, N] = Sweref.toSweref(lat, lon);
    const R = vag && Engine.findRoad(vag);
    if (R) { const q = Engine.nearestOn(R, E, N); if (q && q.d <= 60) return q; }
    return Engine.locate(E, N, { prevName: R ? R.name : null, maxD: 100 }).hit || null;
  }
  // Åt vilket håll man tittar jämfört med vägens MED-riktning
  const vinkel = (h, b) => ((h - b) % 360 + 540) % 360 - 180;
  const sidaAv = (h, b) => { const d = vinkel(h, b); return d > 25 && d < 155 ? 'Hö' : d < -25 && d > -155 ? 'Vä' : null; };
  const riktning = (h, b) => { const d = vinkel(h, b); return Math.abs(d) <= 25 ? 'tittar i MED-riktning' : Math.abs(d) >= 155 ? 'tittar mot MOT' : d > 0 ? 'tittar åt höger' : 'tittar åt vänster'; };

  const ejPaslagen = '<p class="gv-not"><b>Gatuvyn är inte påslagen än.</b><br>Arket behöver Kod.gs version 9 och en Google-nyckel i Apps Script – se installationsguiden.</p>';

  // Sparad vy: bara panorama-ID och kamerans riktning sparas (får sparas enligt Googles villkor), aldrig bilden
  const fovAv = z => Math.max(10, Math.min(100, Math.round(180 / Math.pow(2, z == null ? 0.6 : z))));
  const zoomAv = f => Math.max(0, Math.log2(180 / Math.max(10, Math.min(100, f || 80))));
  function lank(i) {
    if (!i || !i.pano) return '';
    return `https://www.google.com/maps/@?api=1&map_action=pano&pano=${encodeURIComponent(i.pano)}&heading=${Math.round(((i.heading || 0) + 360) % 360)}&pitch=${Math.round(i.pitch || 0)}&fov=${fovAv(i.zoom)}`;
  }
  function las(url) {
    try {
      const u = new URL(String(url || '')), q = u.searchParams;
      if (!/google\./.test(u.hostname) || !q.get('pano')) return null;
      const fov = +q.get('fov') || 80;
      return { pano: q.get('pano'), heading: +q.get('heading') || 0, pitch: +q.get('pitch') || 0, fov, zoom: zoomAv(fov) };
    } catch (e) { return null; }
  }
  function inbaddad(box, o) {
    const plats = o.pano ? `pano=${encodeURIComponent(o.pano)}` : `location=${o.lat.toFixed(6)},${o.lon.toFixed(6)}`;
    const u = 'https://www.google.com/maps/embed/v1/streetview?key=' + encodeURIComponent(nyckel()) +
      `&${plats}&heading=${Math.round(((o.heading || 0) + 360) % 360)}&pitch=${Math.round(o.pitch ?? -4)}&fov=${o.fov || fovAv(o.zoom)}&language=sv&region=SE`;
    box.innerHTML = `<div class="gv-ram"><span class="gv-laddar" data-loading role="status">Hämtar gatubild från Google …</span><iframe allowfullscreen referrerpolicy="no-referrer-when-downgrade" title="Gatuvy"></iframe></div>`;
    const frame = box.querySelector('iframe'), status = box.querySelector('.gv-laddar');
    const timer = setTimeout(() => {
      status.removeAttribute('data-loading'); status.textContent = 'Google svarar inte just nu.';
    }, 15000);
    frame.addEventListener('load', () => { clearTimeout(timer); status.remove(); }, { once: true });
    frame.src = u;
  }

  // Visar gatuvyn i box. o = { lat, lon, heading, vag, onInfo(info, notis) }
  // info = { lat, lon, heading, hit (väg och sektion), sida } – uppdateras när man rör sig.
  // Returnerar { stang(), info(), enkel } där enkel = inbäddningen utan sektionsruta.
  async function visa(box, o) {
    const k = { enkel: false, stang() {}, info: () => null };
    if (!nyckel()) { box.innerHTML = ejPaslagen; return k; }
    if (o.inbaddad) { k.enkel = true; inbaddad(box, o); k.stang = () => { box.innerHTML = ''; }; return k; }   // gratis visning av en sparad vy
    let stangd = false, pano = null, senast = null, ram = 0, sokt = false, hopp = null;
    const tillEnkel = () => {
      if (stangd) return;
      if (pano) try { g.google.maps.event.clearInstanceListeners(pano); } catch (e) {}
      pano = null; k.enkel = true; senast = null; inbaddad(box, o);
      o.onInfo && o.onInfo(null, 'Gatuvy utan sektionsruta – Maps JavaScript API är inte påslaget för nyckeln.');
    };
    k.stang = () => {
      stangd = true; vidNekad.delete(tillEnkel); cancelAnimationFrame(ram);
      if (pano) try { g.google.maps.event.clearInstanceListeners(pano); pano.setVisible(false); } catch (e) {}
      box.innerHTML = '';
    };
    k.info = () => senast;
    k.gaaTill = (lat, lon, heading) => {
      if (!pano || stangd) return false;
      pano.setPosition({ lat, lng: lon });
      if (Number.isFinite(heading)) pano.setPov({ heading, pitch: -4 });
      return true;
    };
    if (nekad) { tillEnkel(); return k; }
    box.innerHTML = '<div class="gv-ram"><span class="gv-laddar" data-loading role="status">Hämtar gatubild från Google …</span><div class="gv-pano"></div><div class="gv-sek hidden"></div></div>';
    vidNekad.add(tillEnkel);
    try {
      const maps = await ladda();
      const { StreetViewPanorama } = await maps.importLibrary('streetView');
      if (stangd) return k;
      const div = box.querySelector('.gv-pano'), sek = box.querySelector('.gv-sek'), laddar = box.querySelector('.gv-laddar');
      div.style.visibility = 'hidden';
      pano = new StreetViewPanorama(div, {
        ...(o.pano ? { pano: o.pano } : { position: { lat: o.lat, lng: o.lon } }), pov: { heading: o.heading || 0, pitch: o.pitch ?? -4 }, zoom: o.zoom ?? 0.6,
        addressControl: false, fullscreenControl: false, motionTracking: false, motionTrackingControl: false,
        showRoadLabels: false, enableCloseButton: false, linksControl: true, clickToGo: true, panControl: false, zoomControl: true
      });
      const upd = () => {
        ram = 0;
        if (pano && typeof pano.getStatus === 'function' && pano.getStatus() !== 'OK') return;   // ingen bild här (än)
        const p = pano && pano.getPosition(); if (!p) return;
        div.style.visibility = ''; laddar.classList.add('hidden'); laddar.removeAttribute('data-loading');
        const pov = pano.getPov() || {}, lat = p.lat(), lon = p.lng(), h = pov.heading || 0;
        const hit = sektion(lat, lon, o.vag);
        senast = { lat, lon, heading: h, pitch: pov.pitch || 0, zoom: typeof pano.getZoom === 'function' ? pano.getZoom() : 0.6,
          pano: typeof pano.getPano === 'function' ? pano.getPano() : null, hit, sida: hit ? sidaAv(h, hit.bearing) : null };
        if (hopp && senast.pano === hopp.pano) senast.hopp = hopp.m;
        sek.classList.remove('hidden');
        sek.innerHTML = hit
          ? `<span class="shield sm ${hit.cls}">${esc(hit.name)}</span><span class="gv-sek-t"><b>${fmtM(hit.med)}</b><small>${hit.d > 25 ? Math.round(hit.d) + ' m från vägen · ' : ''}${riktning(h, hit.bearing)}</small></span>`
          : '<span class="gv-sek-t"><b>Ingen statlig väg här</b><small>närmare än 100 m</small></span>';
        o.onInfo && o.onInfo(senast);
      };
      const snart = () => { if (!ram) ram = requestAnimationFrame(upd); };
      pano.addListener('position_changed', snart);
      pano.addListener('pov_changed', snart);
      pano.addListener('zoom_changed', snart);
      pano.addListener('status_changed', async () => {
        const ok = pano && pano.getStatus() === 'OK';
        div.style.visibility = ok ? '' : 'hidden';
        if (ok) { laddar.classList.add('hidden'); laddar.removeAttribute('data-loading'); snart(); return; }
        laddar.classList.remove('hidden');
        sek.classList.add('hidden'); senast = null;
        // Ingen gatubild inom 50 m (vanligt på mindre vägar): hoppa till närmaste inom 400 m
        if (!sokt && !o.pano) {
          sokt = true; laddar.setAttribute('data-loading', ''); laddar.textContent = 'Letar efter närmaste gatubild …'; o.onInfo && o.onInfo(null, 'Letar efter närmaste gatubild …');
          const n = await narmaste(maps, o.lat, o.lon, 400);
          if (stangd || !pano || pano.getStatus() === 'OK') return;
          if (n) { hopp = n; pano.setPano(n.pano); return; }
        }
        laddar.removeAttribute('data-loading');
        laddar.textContent = `Google har ingen gatubild inom ${sokt ? 400 : 50} m härifrån.`;
        o.onInfo && o.onInfo(null, 'Ingen gatubild här – Google har inte fotograferat den här delen av vägen. Prova en bit bort.');
      });
      snart();
    } catch (e) {
      console.warn('gatuvy', e);
      if (!stangd) tillEnkel();
    }
    return k;
  }

  // Närmaste gatubild inom radie m: { pano, m } eller null
  async function narmaste(maps, lat, lon, radie) {
    try {
      const { StreetViewService } = await maps.importLibrary('streetView');
      const r = await new StreetViewService().getPanorama({ location: { lat, lng: lon }, radius: radie, preference: 'nearest', sources: ['outdoor'] });
      const d = r && r.data && r.data.location; if (!d || !d.pano) return null;
      const ll = d.latLng, la = ll ? ll.lat() : lat, lo = ll ? ll.lng() : lon;
      const m = Math.round(Math.hypot((la - lat) * 111320, (lo - lon) * 111320 * Math.cos(lat * Math.PI / 180)));
      return { pano: d.pano, m };
    } catch (e) { return null; }
  }
  // Googles bounds prioriterar bara området. Kontrollera träffarna mot samma länsgräns som på kartan.
  function adressPosition(text, results) {
    const positions = [];
    const norm = n => String(n || '').replace(/\s/g, '').toLowerCase();
    const post = norm(text.match(/\b\d{3}\s?\d{2}\b/g)?.at(-1)), utanPost = text.replace(/\b\d{3}\s?\d{2}\b/g, '');
    // "4 B" är ett husnummer, men i "4 i Karlstad" hör i:et inte till numret.
    const nr = utanPost.match(/\d+(?:[a-zåäö]|\s+(?!i\s)[a-zåäö])?(?=$|[\s,])/i), nummer = nr?.[0];
    // Gatunamn jämförs utan prickar och med vanliga förkortningar: "N. Järnvägsg." = "Norra Järnvägsgatan".
    const kort = { n: 'norra', s: 'sodra', o: 'ostra', v: 'vastra', sankt: 'st', sankta: 'sta' };
    const gatunamn = s => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').split(/[\s,]+/)
      .map(o => o.replace(/[^a-z0-9]/g, '')).filter(Boolean)
      .map((o, i, alla) => i < alla.length - 1 && kort[o] || o.replace(/(gatan|gata)$/, 'g').replace(/(vagen|vag)$/, 'v')).join('');
    const gata = nr ? gatunamn(utanPost.slice(0, nr.index)) : '';
    for (const x of results) {
      const geo = x.geometry;
      if (!geo?.location || x.partial_match || !['ROOFTOP', 'RANGE_INTERPOLATED'].includes(geo.location_type)) continue;
      if (!x.types?.some(t => ['street_address', 'premise', 'subpremise', 'establishment', 'point_of_interest'].includes(t))) continue;
      const del = typ => x.address_components?.find(c => c.types.includes(typ))?.long_name;
      if (nummer && norm(del('street_number')) !== norm(nummer)) continue;
      // Saknas postnummer eller gata i svaret går de inte att jämföra. Finns de får de inte säga emot det skrivna.
      const svarspost = norm(del('postal_code'));
      if (post && svarspost && post !== svarspost) continue;
      const svarsgata = gatunamn(del('route'));
      if (gata && svarsgata && !gata.includes(svarsgata) && !svarsgata.includes(gata)) continue;
      const lat = geo.location.lat(), lon = geo.location.lng();
      if (!g.Engine.iVarmland(lat, lon) || positions.some(p => p.lat === lat && p.lon === lon)) continue;
      positions.push({ lat, lon, exakt: geo.location_type === 'ROOFTOP' });
    }
    if (positions.length > 1) throw new Error('Flera möjliga adresser i Värmland. Lägg till ort eller postnummer.');
    return positions[0] || null;
  }
  // Spara eller visa aldrig Googles adresstext.
  async function adress(text) {
    const maps = await ladda();
    const { Geocoder } = await maps.importLibrary('geocoding');
    try {
      const r = await new Geocoder().geocode({ address: text, componentRestrictions: { country: 'SE' }, bounds: { south: 58.75, west: 11.6, north: 61.6, east: 14.6 } });
      return adressPosition(text, r?.results || []);
    } catch (e) {
      if (e && e.code === 'ZERO_RESULTS') return null;
      if (e && e.code === 'REQUEST_DENIED') throw new Error('Adressök är inte påslaget: Geocoding API behöver aktiveras och bockas i på nyckeln');
      throw e;
    }
  }

  g.Gatuvy = { visa, adress, ladda, sektion, sidaAv, nyckel, lank, las, get nekad() { return nekad; } };
})(window);
