// En privat körning per lokal BAS-profil. Bara koordinater lämnar enheten för vägvalet.
(function (g) {
  'use strict';
  const HOME = { name: 'P-hus Duvan', lat: 59.378547, lon: 13.50085, home: true, town: 'Karlstad' };
  const TTL = 12 * 60 * 60 * 1000;
  const valid = p => p && Number.isFinite(p.lat) && Number.isFinite(p.lon) && Math.abs(p.lat) <= 90 && Math.abs(p.lon) <= 180;
  const minutes = value => Math.min(1440, Math.max(0, Math.round(Number(value) || 0)));
  const total = (seconds, count, perStop) => Math.round(seconds / 60) + count * minutes(perStop);
  const duration = m => m >= 60 ? Math.floor(m / 60) + ' h' + (m % 60 ? ' ' + m % 60 + ' min' : '') : m + ' min';
  const coords = stops => stops.map(p => p.lon.toFixed(6) + ',' + p.lat.toFixed(6)).join(';');
  const path = plan => [HOME, ...plan.stops, ...(plan.returnHome ? [HOME] : [])];
  const empty = () => ({ stops: [], index: 0, active: false, manual: false, returnHome: true, minutes: 10, expiresAt: 0, trip: null });
  function town(p, distance) {
    let best = Infinity, label = '';
    for (const [name, lat, lon] of g.ORTER || []) {
      const d = distance(p.lat, p.lon, lat, lon);
      if (d < best) { best = d; label = name; }
    }
    return label ? (best > 2000 ? 'Nära ' : '') + label : 'Okänd ort';
  }

  // OSRM:s kompakta polyline med fem decimaler håller även en lång tur liten i telefonen.
  function decode(line) {
    if (typeof line !== 'string') throw Error('geometry');
    let i = 0, lat = 0, lon = 0;
    const points = [];
    function delta() {
      let v = 0;
      for (let shift = 0; shift < 30; shift += 5) {
        const c = line.charCodeAt(i++) - 63;
        if (!(c >= 0 && c <= 63)) throw Error('polyline');
        v |= (c & 31) << shift;
        if (c < 32) return v & 1 ? ~(v >> 1) : v >> 1;
      }
      throw Error('polyline');
    }
    while (i < line.length) {
      lat += delta(); lon += delta();
      if (Math.abs(lat) > 9000000 || Math.abs(lon) > 18000000) throw Error('coordinate');
      points.push([lat / 1e5, lon / 1e5]);
    }
    if (points.length < 2) throw Error('empty');
    return points;
  }

  function restore(saved, now, legacy = false) {
    const plan = empty();
    if (!saved || saved.done || !Array.isArray(saved.stops)) return plan;
    const expiry = legacy ? now + TTL : saved.expiresAt;
    if (!Number.isFinite(expiry) || expiry <= now || expiry > now + TTL) return plan;
    plan.stops = saved.stops.filter(s => valid(s) && !s.home).map(s => ({
      lat: s.lat, lon: s.lon, name: String(s.name || 'Egen plats'), id: String(s.id || '')
    }));
    if (!plan.stops.length) return plan;
    plan.expiresAt = expiry;
    plan.returnHome = saved.returnHome !== false;
    plan.active = !!saved.active;
    plan.manual = !!saved.manual || plan.active || legacy;
    plan.minutes = minutes(saved.minutes ?? 10);
    if (plan.active && Number.isInteger(saved.index)) plan.index = Math.min(plan.stops.length - (plan.returnHome ? 0 : 1), Math.max(0, saved.index));
    const t = saved.trip;
    if (t && t.key === coords(path(plan)) && Number.isFinite(t.seconds) && t.seconds >= 0 && Number.isFinite(t.metres) && t.metres >= 0) {
      try { decode(t.line); plan.trip = t; } catch { /* hämta om skadad geometri */ }
    }
    return plan;
  }

  // En begäran i taget, avbryt när användaren ändrar listan.
  let nextCall = 0;
  async function request(url, signal) {
    const delay = Math.max(0, nextCall - Date.now());
    if (delay) await new Promise(resolve => setTimeout(resolve, delay));
    if (signal.aborted) throw Error('cancelled');
    nextCall = Date.now() + 1050;
    const controller = new AbortController();
    const abort = () => controller.abort();
    signal.addEventListener('abort', abort);
    const timer = setTimeout(abort, 12000);
    try {
      const host = String(g.BAS_ROUTER_URL || 'https://router.project-osrm.org').replace(/\/+$/, '');
      const res = await fetch(host + url, { signal: controller.signal });
      if (!res.ok) throw Error('network');
      const data = await res.json();
      if (data.code !== 'Ok') throw Error('osrm');
      return data;
    } finally { clearTimeout(timer); signal.removeEventListener('abort', abort); }
  }
  async function calculate(plan, signal, get = request) {
    let stops = plan.stops.slice(), unsorted = false;
    if (!plan.manual && !plan.active && stops.length > 1) {
      try {
        const data = await get('/table/v1/driving/' + coords([HOME, ...stops]) + '?annotations=duration', signal);
        const order = data.durations?.length === stops.length + 1 && g.RouteOrder.solve(data.durations, plan.returnHome);
        if (!order) throw Error('matrix');
        stops = order.map(i => stops[i - 1]);
      } catch {
        if (signal.aborted) throw Error('cancelled');
        unsorted = true; // visa körvägen även om bara ruttjänsten fungerar
      }
    }
    if (signal.aborted) throw Error('cancelled');
    const key = coords(path({ ...plan, stops }));
    const response = await get('/route/v1/driving/' + key + '?overview=full&geometries=polyline&steps=false', signal);
    const r = response.routes?.[0];
    if (!r || !Number.isFinite(r.duration) || r.duration < 0 || !Number.isFinite(r.distance) || r.distance < 0) throw Error('no route');
    const points = decode(r.geometry);
    return { stops, points, trip: { key, seconds: r.duration, metres: r.distance, line: r.geometry, unsorted } };
  }

  function mount({ map, $, esc, distance, gps, follow, refreshPoints, ownPlace, toast, ask }) {
    const panel = $('sheetRoute'), list = $('routeStops'), container = map.getContainer();
    const layer = L.layerGroup().addTo(map);
    const keyOf = () => 'fieldRoute79:' + JSON.stringify([Ark.conn()?.ark || '', Ark.namn() || '']);
    let key = '', plan = empty(), shown = false, saved = true, points = null;
    let overview = false, pending = false, problem = '', timer, expiryTimer, controller, drag, hold, wasFollowing;
    const target = () => plan.stops[plan.index] || (plan.returnHome ? HOME : null);
    const count = () => plan.stops.length + Number(plan.returnHome);
    const current = () => plan.active ? target() : null;
    const picking = () => shown && !plan.active;
    const place = s => s.town || town(s, distance);
    const remove = k => { try { localStorage.removeItem('bas_' + k); } catch { Ark.LS.set(k, null); } };
    function cancel() {
      clearTimeout(timer);
      controller?.abort();
      controller = null;
      pending = false;
    }
    function persist() {
      clearTimeout(expiryTimer);
      if (!plan.stops.length) { remove(key); saved = true; plan.expiresAt = 0; return; }
      if (!plan.expiresAt) plan.expiresAt = Date.now() + TTL;
      if (plan.expiresAt <= Date.now()) return reset(true);
      saved = Ark.LS.set(key, plan) || Ark.LS.set(key, { ...plan, trip: null });
      expiryTimer = setTimeout(sync, plan.expiresAt - Date.now() + 1);
    }
    function sync() {
      const now = Date.now(), next = keyOf();
      if (next === key) {
        if (plan.expiresAt && plan.expiresAt <= now) reset(true);
        return;
      }
      cancel(); clearTimeout(expiryTimer);
      // Rensa även utgångna körningar för andra användare av samma webbläsare.
      try {
        for (const k of Object.keys(localStorage)) {
          if (k.startsWith('bas_fieldRoute79:') && !(Ark.LS.get(k.slice(4), null)?.expiresAt > now)) remove(k.slice(4));
        }
      } catch { /* privat läge */ }
      key = next;
      const stored = Ark.LS.get(key, null), old = Ark.LS.get('fieldRoute', null);
      plan = restore(stored || old, now, !stored && !!old);
      points = plan.trip ? decode(plan.trip.line) : null;
      problem = '';
      // Läsa från en annan flik ska inte skapa en ny skrivning.
      if (stored && plan.stops.length) {
        saved = true;
        expiryTimer = setTimeout(sync, plan.expiresAt - now + 1);
      } else persist();
      if (old && saved) remove('fieldRoute');
      render();
      if ((plan.active || shown) && !points && plan.stops.length) schedule();
    }
    function reset(expired = false) {
      cancel(); cancelHold(); drag = null;
      const active = plan.active;
      plan = empty(); points = null; problem = '';
      persist();
      if (active || expired) close();
      else render();
      if (expired) toast('Rutten togs bort efter 12 timmar');
    }
    function schedule() {
      cancel();
      if (!plan.stops.length) return;
      if (!navigator.onLine) { problem = 'Offline. Väntar på nät för körväg och körtid.'; summary(); return; }
      pending = true; problem = ''; summary();
      timer = setTimeout(async () => {
        const job = controller = new AbortController();
        try {
          const result = await calculate(plan, job.signal);
          if (job.signal.aborted) return;
          if (drag) return schedule();
          plan.stops = result.stops; plan.trip = result.trip; points = result.points;
          persist();
        } catch {
          if (job.signal.aborted) return;
          problem = 'Körväg saknas. Kontrollera stoppen eller försök igen.';
        }
        if (job.signal.aborted) return;
        pending = false;
        render();
        if (shown && overview && points) fit();
      }, 400);
    }
    function changed() {
      cancel(); points = null; plan.trip = null; problem = '';
      if (plan.stops.length < 2) plan.manual = false;
      overview = true;
      persist(); render(); schedule();
    }
    function add(lat, lon, name, id = '') {
      if (!picking() || !valid({ lat, lon })) return;
      if (plan.stops.some(s => id && s.id === String(id) || !id && !s.id && distance(s.lat, s.lon, lat, lon) < 1)) return toast('Platsen finns redan i fältlistan');
      const s = { name: name || 'Egen plats', lat, lon, id: String(id || '') };
      plan.stops.push(s);
      changed();
      list.scrollTop = list.scrollHeight;
      if (panel.classList.contains('fr-fold')) toast('Tillagd · ' + place(s));
    }
    function summary() {
      const n = plan.stops.length, t = plan.trip;
      const time = t ? duration(total(t.seconds, n, plan.minutes)) : '';
      $('routeCount').textContent = n + ' stopp' + (time ? ' · ' + time : '');
      $('routeTotal').textContent = 'Totalt ' + (time || '–');
      $('routeKm').textContent = t ? (t.metres / 1000).toFixed(1).replace('.', ',') + ' km' : '';
      $('routeDetails').textContent = n ? 'Körning ' + (t ? duration(Math.round(t.seconds / 60)) : '–') + ' · På plats ' + duration(n * plan.minutes) : 'Lägg till ett stopp för att se körtiden.';
      $('routeStatus').classList.toggle('bas-loading', pending);
      $('routeStatus').textContent = pending ? (plan.manual || n < 2 ? 'Hämtar körväg …' : 'Jämför körtider och hämtar körväg …')
        : problem || (t?.unsorted && !plan.manual ? 'Kunde inte optimera. Visar vald ordning.' : '');
      $('routeAuto').textContent = problem || t?.unsorted ? 'Försök igen' : plan.manual ? 'Optimera' : 'Automatisk ordning';
      $('routeAuto').disabled = pending && !plan.manual || (!problem && !t?.unsorted && !plan.manual);
      $('routeAuto').classList.toggle('hidden', (plan.active && !problem) || (n < 2 && !problem));
      $('routeStart').disabled = !plan.active && (!n || pending);
      $('routeStart').textContent = plan.active ? 'Till körningen' : !t && problem ? 'Kör utan körtid' : 'Skapa rutt';
      $('routeLocal').textContent = !saved ? 'Kunde inte spara på enheten. Håll appen öppen.' :
        plan.active ? 'Sparad här till kl. ' + new Date(plan.expiresAt).toLocaleTimeString('sv-SE', { hour: '2-digit', minute: '2-digit' }) + ' eller tills du avslutar.' : 'Sparas på enheten i 12 h eller tills du avslutar.';
    }
    function render() {
      document.body.classList.toggle('route-active', plan.active);
      document.body.classList.toggle('fr-open', shown);
      panel.classList.toggle('hidden', !shown);
      $('routeDrive').classList.toggle('hidden', !plan.active || shown);
      $('routeHelp').textContent = plan.active ? 'Pågående körning · Tryck på ett stopp för att se platsen.' :
        'Tryck på en punkt eller håll inne på kartan för en egen plats.';
      $('routeAddGps').classList.toggle('hidden', plan.active);
      $('routeFit').disabled = !plan.stops.length;
      $('routeReturnHome').checked = plan.returnHome;
      $('routeReturnHome').disabled = plan.active;
      if (document.activeElement !== $('routeMinutes')) $('routeMinutes').value = plan.minutes;
      $('routeClear').textContent = plan.active ? 'Avsluta rutt' : 'Rensa';
      $('routeClear').setAttribute('aria-label', plan.active ? 'Avsluta rutt' : 'Rensa alla stopp');
      $('routeClear').classList.toggle('hidden', !plan.stops.length);
      const scroll = list.scrollTop;
      list.innerHTML = plan.stops.map((s, i) => `<li data-index="${i}" class="${plan.active && i === plan.index ? 'fr-current' : ''}">
        <button class="fr-focus" title="${esc(s.name)}"><span>${i < plan.index ? '✓' : i + 1}</span><span><b>${esc(s.name)}</b><small>${esc(place(s))}</small></span></button>
        ${plan.active ? '' : `<button class="fr-del" aria-label="Ta bort stopp ${i + 1}">×</button>
        <button class="fr-grip" title="Dra eller använd pil upp och ned" aria-label="Flytta stopp ${i + 1} med piltangenterna" ${plan.stops.length < 2 ? 'disabled' : ''}><svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M2 5h16M2 10h16M2 15h16"/></svg></button>`}
      </li>`).join('');
      list.scrollTop = scroll;
      summary(); draw(); drive();
    }
    function draw() {
      layer.clearLayers();
      if (!plan.stops.length || (!shown && !plan.active)) return;
      if (points) {
        const opt = { interactive: false, lineCap: 'round', lineJoin: 'round' };
        L.polyline(points, { ...opt, color: '#fff', weight: 10, opacity: .94 }).addTo(layer);
        L.polyline(points, { ...opt, color: '#008746', weight: 6, opacity: .98 }).addTo(layer);
      }
      [HOME, ...plan.stops].forEach((s, i) => {
        const sel = s === current();
        L.marker([s.lat, s.lon], { zIndexOffset: 1500, interactive: false, keyboard: false,
          icon: L.divIcon({ className: 'fr-pin' + (sel ? ' fr-next' : '') + (i ? '' : ' fr-home'),
            html: `<span>${i || 'P'}</span>`, iconSize: [30, 30], iconAnchor: [15, 15] })
        }).addTo(layer);
      });
    }
    function fit(stop) {
      if (!plan.stops.length) return;
      if (stop) overview = false;
      const rect = panel.getBoundingClientRect(), size = map.getSize();
      const bottom = shown && rect.right > size.x * .82;
      const tl = [shown && !bottom ? Math.ceil(rect.right + 26) : 32, shown ? 38 : 115];
      const br = [38, bottom ? Math.ceil(size.y - rect.top + 28) : shown ? 40 : 172];
      const bounds = L.latLngBounds((stop ? [stop] : path(plan)).map(s => [s.lat, s.lon]));
      if (!stop && points) bounds.extend(L.latLngBounds(points));
      map.fitBounds(bounds, { paddingTopLeft: tl, paddingBottomRight: br, maxZoom: stop ? 16 : 14, animate: false });
    }

    function drive() {
      const stop = current();
      if (!stop) return;
      $('routeDriveStep').textContent = stop.home ? 'Hemresa' : `Nästa stopp · ${plan.index + 1} av ${plan.stops.length}`;
      const name = $('routeDriveName');
      name.textContent = stop.name;
      const label = place(stop);
      name.setAttribute('data-town', label);
      name.title = stop.name + ' · ' + label;
      $('routeDriveNext').textContent = plan.index === count() - 1 ? '✓  Klar' : '✓  Klart, nästa';
      $('routeNavigate').href = `https://www.google.com/maps/dir/?api=1&destination=${stop.lat.toFixed(6)},${stop.lon.toFixed(6)}&travelmode=driving`;
      const fix = gps();
      if (!fix) {
        $('routeDriveDistance').textContent = 'Väntar på GPS';
        return;
      }
      const d = distance(fix.lat, fix.lon, stop.lat, stop.lon);
      const k = Math.PI / 180, a = fix.lat * k, b = stop.lat * k, delta = (stop.lon - fix.lon) * k;
      const bearing = Math.atan2(Math.sin(delta) * Math.cos(b), Math.cos(a) * Math.sin(b) - Math.sin(a) * Math.cos(b) * Math.cos(delta)) / k;
      $('routeDriveArrow').querySelector('svg').style.transform = 'rotate(' + Math.round(bearing - (fix.heading || 0)) + 'deg)';
      $('routeDriveDistance').textContent = d < 1000 ? Math.round(d) + ' m' : (d / 1000).toFixed(1).replace('.', ',') + ' km';
      $('routeDriveDistance').title = 'Fågelvägen till nästa stopp';
    }

    function open() {
      sync();
      if (shown) return;
      shown = true;
      panel.classList.remove('fr-fold');
      $('routeFold').setAttribute('aria-expanded', 'true');
      wasFollowing = follow(false);
      render(); refreshPoints();
      if (plan.stops.length) {
        fit();
        if (!plan.trip && !pending) schedule();
        if (plan.active) list.querySelector('.fr-current')?.scrollIntoView({ block: 'nearest' });
      }
    }
    function close() {
      const wasOpen = shown;
      shown = false; cancelHold(); drag = null;
      render();
      if (wasOpen) {
        refreshPoints();
        if (wasFollowing || plan.active) follow(true);
      }
    }
    $('routeClose').onclick = close;
    $('routeDriveList').onclick = open;
    $('routeFold').onclick = () => {
      const folded = panel.classList.toggle('fr-fold');
      $('routeFold').setAttribute('aria-expanded', String(!folded));
    };
    $('routeFit').onclick = () => fit();
    $('routeAddGps').onclick = () => {
      const p = gps();
      if (p) add(p.lat, p.lon, 'Min position');
      else toast('Väntar på GPS-position …');
    };
    $('routeMinutes').oninput = ev => {
      plan.minutes = minutes(ev.target.value);
      persist(); summary();
    };
    $('routeMinutes').onchange = ev => { ev.target.value = plan.minutes; };
    $('routeReturnHome').onchange = ev => {
      if (!picking()) return;
      plan.returnHome = ev.target.checked;
      changed();
    };
    $('routeAuto').onclick = () => {
      if (plan.active && problem) return schedule();
      if (!picking()) return;
      if (!problem) plan.manual = false;
      changed();
    };
    $('routeStart').onclick = () => {
      if (plan.active) return close();
      if (!plan.stops.length || pending) return;
      plan.active = true; plan.index = 0; plan.manual = true;
      plan.expiresAt = Date.now() + TTL;
      persist(); close();
      if (!gps()) fit();
      if (!saved) toast('Rutten kunde inte sparas på enheten.');
    };
    $('routeDriveNext').onclick = () => {
      if (!plan.active) return;
      if (plan.index + 1 >= count()) { reset(); toast('Rutten är klar'); return; }
      plan.index++; persist(); render();
    };
    $('routeDriveStop').onclick = $('routeClear').onclick = async () => {
      const previous = plan;
      if (await ask((plan.active ? 'Avsluta rutten' : 'Rensa fältlistan') + ' och ta bort alla stopp? Punkterna finns kvar på kartan.') && previous === plan) reset();
    };
    list.onclick = ev => {
      const row = ev.target.closest('li');
      if (!row) return;
      const i = Number(row.dataset.index);
      if (ev.target.closest('.fr-focus')) fit(plan.stops[i]);
      if (picking() && ev.target.closest('.fr-del')) {
        plan.stops.splice(i, 1);
        changed();
      }
    };
    function move(from, to) {
      if (!picking() || from === to || to < 0 || to >= plan.stops.length) return;
      plan.stops.splice(to, 0, ...plan.stops.splice(from, 1));
      plan.manual = true; changed();
      list.children[to]?.querySelector('.fr-grip')?.focus({ preventScroll: true });
    }
    list.onkeydown = ev => {
      if (!ev.target.closest('.fr-grip') || !['ArrowUp', 'ArrowDown'].includes(ev.key)) return;
      ev.preventDefault();
      const from = Number(ev.target.closest('li').dataset.index);
      const to = from + (ev.key === 'ArrowUp' ? -1 : 1);
      move(from, to);
      list.children[to]?.scrollIntoView({ block: 'nearest' });
    };
    // Pekaren fångas av listan. Då kan raden byta plats även under fingret.
    list.onpointerdown = ev => {
      if (!picking() || !ev.isPrimary || ev.button !== 0 || !ev.target.closest('.fr-grip') || plan.stops.length < 2) return;
      ev.preventDefault();
      const row = ev.target.closest('li');
      list.setPointerCapture(ev.pointerId);
      drag = { id: ev.pointerId, row, from: Number(row.dataset.index), y: ev.clientY };
      row.classList.add('fr-moving');
      requestAnimationFrame(dragFrame);
    };
    list.onpointermove = ev => { if (drag?.id === ev.pointerId) drag.y = ev.clientY; };
    function dragFrame() {
      if (!drag) return;
      const { row, y } = drag, rect = list.getBoundingClientRect();
      if (y < rect.top + 22) list.scrollTop -= 5;
      if (y > rect.bottom - 22) list.scrollTop += 5;
      const before = [...list.children].find(el => {
        if (el === row) return false;
        const b = el.getBoundingClientRect();
        return y < (b.top + b.bottom) / 2;
      }) || null;
      if (row.nextElementSibling !== before) list.insertBefore(row, before);
      requestAnimationFrame(dragFrame);
    }
    list.onpointerup = list.onpointercancel = list.onlostpointercapture = ev => {
      if (drag?.id !== ev.pointerId) return;
      const { row, from } = drag;
      drag = null;
      row.classList.remove('fr-moving');
      if (ev.type === 'pointerup') move(from, [...list.children].indexOf(row));
      else render();
    };
    function cancelHold() { if (hold) clearTimeout(hold.timer); hold = null; }
    container.addEventListener('pointerdown', ev => {
      cancelHold();
      if (!picking() || !ev.isPrimary || ev.button !== 0 ||
          ev.target.closest('.leaflet-marker-icon, .leaflet-control, .leaflet-popup, .leaflet-interactive, button, a, input')) return;
      const { lat, lng } = map.mouseEventToLatLng(ev);
      hold = { id: ev.pointerId, x: ev.clientX, y: ev.clientY, timer: setTimeout(() => {
        hold = null;
        if (picking()) add(lat, lng, ownPlace(lat, lng));
      }, 550) };
    }, true);
    g.addEventListener('pointermove', ev => {
      if (hold && (ev.pointerId !== hold.id || Math.hypot(ev.clientX - hold.x, ev.clientY - hold.y) > 9)) cancelHold();
    }, true);
    for (const type of ['pointerup', 'pointercancel', 'blur']) g.addEventListener(type, cancelHold, true);
    map.on('dragstart zoomstart', () => { cancelHold(); overview = false; });
    container.addEventListener('contextmenu', ev => { if (picking()) ev.preventDefault(); }, true);
    document.addEventListener('visibilitychange', () => {
      cancelHold();
      if (!document.hidden) sync();
    });
    g.addEventListener('pageshow', sync);
    g.addEventListener('storage', ev => {
      if (ev.key === 'bas_' + key || ev.key == null || keyOf() !== key) {
        key = ''; sync();
      }
    });
    g.addEventListener('online', () => {
      if (plan.stops.length && !pending && (!plan.trip || (plan.trip.unsorted && !plan.manual))) schedule();
    });
    sync();
    return { open, picking, add, sync, current, drive };
  }
  g.FieldRoute = { mount, calculate, restore, town, total, decode };
})(window);
