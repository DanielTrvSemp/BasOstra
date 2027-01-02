// BAS • delade dialoger och lokalt kartunderlag, separat från punktkön.
(function (g) {
  'use strict';
  const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[c]);
  const fmt = (v, suffix = '') => v == null || v === '' || !Number.isFinite(+v) ? '–' :
    (+v).toLocaleString('sv-SE', { maximumFractionDigits: 2 }) + suffix;
  const date = v => v && Number.isFinite(Date.parse(v)) ? new Date(v).toLocaleDateString('sv-SE') : '–';
  let db;
  async function local(key, value) {
    const write = arguments.length === 2;
    const conn = await (db ||= new Promise((resolve, reject) => {
      const req = indexedDB.open('bas-map-data', 1);
      req.onupgradeneeded = () => req.result.createObjectStore('items');
      req.onerror = () => reject(req.error);
      req.onsuccess = () => resolve(req.result);
    }));
    return new Promise((resolve, reject) => {
      const tx = conn.transaction('items', write ? 'readwrite' : 'readonly'), items = tx.objectStore('items');
      const req = !write ? items.get(key) : value == null ? items.delete(key) : items.put(value, key);
      tx.oncomplete = () => resolve(req.result);
      tx.onabort = tx.onerror = () => reject(tx.error);
    });
  }
  function dialog(title, subtitle, html) {
    const d = document.createElement('dialog');
    d.className = 'bas-dialog';
    d.setAttribute('aria-label', title);
    d.innerHTML = `<div class="bd-inner"><header><div><small>${esc(subtitle)}</small><h2>${esc(title)}</h2></div><button class="bd-close">Klar</button></header>${html}</div>`;
    d.querySelector('.bd-close').onclick = () => d.close();
    d.onclick = e => { if (e.target === d && !d.locked) d.close(); };
    d.oncancel = e => { if (d.locked) e.preventDefault(); };
    d.onclose = () => d.remove();
    document.body.appendChild(d);
    d.showModal();
    return d;
  }
  function heightError(msg) {
    if(/Markhöjd Direkt behöver behörighet/i.test(msg))return 'BAS saknar inloggningsuppgifter för Lantmäteriets Markhöjd Direkt. Administratören behöver ställa in LM_USER och LM_PASSWORD i Apps Script.';
    if(/HTTP (401|403)/.test(msg))return 'Lantmäteriet nekade åtkomst. Kontrollera API-kontots behörighet till Markhöjd Direkt på Geotorget.';
    return msg;
  }
  g.BasData = { esc, fmt, date, local, dialog, heightError };

  const records = new Map(), pending = new Map(), failed = new Map();
  const DAY = 86400000;
  let changed = () => {};
  function section(rows, m) {
    if (!rows || !rows.length || m == null) return;
    let lo = 0, hi = rows.length;
    while (lo < hi) {
      const i = (lo + hi) >>> 1;
      if (rows[i][0] <= m) lo = i + 1;
      else hi = i;
    }
    const r = rows[lo - 1];
    if (r && (m < r[1] || (lo === rows.length && m === r[1]))) return r;
  }
  function facts(name, m) {
    const r = section(records.get(name)?.segments, m), v = {};
    if (!r) return v;
    for (const [k,i] of [['a',2],['h',3],['width',4],['year',5],['heavy',6],['k',9],['s',10]]) {
      if (r[i] != null && r[i] !== '' && Number.isFinite(+r[i]) && +r[i] >= (k === 'a' || k === 'heavy' ? 0 : 1)) v[k] = +r[i];
    }
    if (v.k > 5) delete v.k;
    if (v.s > 2) delete v.s;
    if (r[7]) v.b = r[7];
    if (r[8]) v.owner = r[8];
    return v;
  }
  function runs(r, key, legacy) {
    const rows = records.get(r.name)?.segments;
    if (!rows?.length) return null;
    const cuts = new Set([0, r.lm]), out = [];
    for (const row of rows) { cuts.add(row[0]); cuts.add(row[1]); }
    for (const row of legacy) cuts.add(row[0]);
    const sorted = Array.from(cuts).filter(m => m >= 0 && m <= r.lm).sort((a,b) => a-b);
    let j = 0, old = null;
    for (let i=0; i<sorted.length-1; i++) {
      const a = sorted[i], b = sorted[i+1];
      while (j < legacy.length && legacy[j][0] <= a) old = legacy[j++][1];
      const v = facts(r.name, (a+b)/2)[key] ?? old;
      if (v == null) continue;
      const prev = out[out.length-1];
      if (prev && prev[1] === a && prev[2] === v) prev[1] = b;
      else out.push([a,b,v]);
    }
    return out;
  }
  function keep(name, data) {
    if (!data || +data.county !== 17 || !Array.isArray(data.segments)) return false;
    const rows = data.segments.filter(r => Array.isArray(r) && Number.isFinite(r[0]) && Number.isFinite(r[1]) && r[0] < r[1]);
    if (!rows.length) return false;
    rows.sort((a,b) => a[0]-b[0] || String(a[11] || '').localeCompare(String(b[11] || '')));
    records.set(name, { ...data, segments: rows });
    changed(name);
    return true;
  }
  function ensure(name, force = false) {
    if (pending.has(name)) return pending.get(name);
    const key = 'road:17:' + name;
    const job = (async () => {
      if (!records.has(name)) keep(name, await local(key).catch(() => null));
      const saved = records.get(name);
      if (!force && saved && Date.now() - Date.parse(saved.fetchedAt) < DAY) return saved;
      if (navigator.onLine === false || !Ark.conn() || (!force && Date.now() - failed.get(name) < 60000)) return saved;
      try {
        const d = await Ark.get('vagsektioner', null, '&vag=' + encodeURIComponent(name));
        if (!keep(name, d)) throw Error('Saknar sektioner');
        await local(key, records.get(name)).catch(() => {});
        failed.delete(name);
      } catch { failed.set(name, Date.now()); }
      return records.get(name);
    })().finally(() => pending.delete(name));
    pending.set(name, job);
    return job;
  }
  async function detail(name, med) {
    const key = 'pms:17:' + name + ':' + Math.round(med);
    let j;
    try {
      if (!Ark.conn() || navigator.onLine === false) throw Error('Anslut till arket och internet för att hämta aktuella värden.');
      j = await Ark.vagunderlag(name, med);
      if ([j.nvdb,j.belaggning,j.mat20,j.mat100].some(x => x?.ok && x.data)) local(key,j).catch(() => {});
    } catch (e) {
      j = await local(key).catch(() => null);
      if (!j) throw e;
      j = { ...j, cached: true };
    }
    return j;
  }
  function showData(j) {
    const n = (v,unit='') => fmt(v,unit);
    function block(part, label, rows) {
      const d = part?.ok && part.data;
      if (!d) return `<section><b>${label}</b><small>${part?.ok ? 'Uppgift saknas på sektionen' : 'Kunde inte hämta uppgiften'}</small></section>`;
      return `<section><b>${label}</b><dl>${rows(d).map(([k,v]) => `<div><dt>${k}</dt><dd>${esc(v ?? '–')}</dd></div>`).join('')}</dl></section>`;
    }
    return block(j.nvdb,'Vägegenskaper · NVDB via PMS',d => [
      ['Hastighet',n(d.SpeedLimit,' km/h')],['Vägbredd',n(d.RoadWidth,' m')],
      ['ÅDT',n(d.AADT)],['Mätår',d.AADTMeasurementYear],['Tung trafik, ÅDT',n(d.AADTHeavyVehicles)],
      ['Bärighet',d.BearingCapacity?.Code],['Väghållare',d.RoadOwner?.Value],['Underhållsklass',d.Vagunderhallsklass?.Value],
      ['Vägtyp',d.RoadCategory?.Value || d.RoadType?.Value],['Slitlager',({1:'Belagd',2:'Grus'})[d.WearLayer] || d.WearLayer?.Value],
      ['Ändrad',date(d.ModifiedTime)]
    ]) + block(j.belaggning,'Beläggning', d => [['Typ',d.PavementType?.Value || d.PavementType],['Datum',date(d.PavementDate)],['Entreprenör',d.Contractor]])
      + block(j.mat20,'Mätning · 20 m',d => [['Mätt',date(d.MeasurementDate)],['Max spårdjup',n(d.RutDepthMax17,' mm')],['IRI vänster',n(d.IRILeft,' mm/m')],['IRI höger',n(d.IRIRight,' mm/m')]])
      + block(j.mat100,'Mätning · 100 m',d => [['Mätt',date(d.MeasurementDate)],['Max spårdjup',n(d.RutDepthMax17AverageValue,' mm')],['IRI höger',n(d.IRIRightAverageValue,' mm/m')],['MPD',n(d.MPDMacrotextureAverageValue,' mm')]])
      + `<small>${j.cached ? 'Sparad kopia' : 'Trafikverket'} · hämtat ${date(j.fetchedAt)} · <a target="_blank" rel="noopener" href="https://pmsv4.trafikverket.se/">Öppna PMSv4 ↗</a></small>`;
  }
  function crossSection(r, med) {
    const at = v => Engine.pointAt(r, Math.max(0, Math.min(v, r.lm)), 'med');
    const p = at(med), u = at(med-4), v = at(med+4);
    if (!p || !u || !v || Math.hypot(u.N-v.N,u.E-v.E) < .1) throw Error('Vägriktning saknas här. Prova några meter längre fram.');
    const angle = Math.atan2(u.E-v.E, v.N-u.N);
    return { e:p.E, n:p.N, a:angle * 180/Math.PI, points:Array.from({length:51},(_,i) =>
      [p.E + (i-25)*Math.cos(angle), p.N + (i-25)*Math.sin(angle)]) };
  }
  function sampleXYZ(str, points) {
    const heights = points.map(() => null), best = points.map(() => .76);
    const [e0,n0] = points[25];
    for (const line of str.split(/\r?\n/)) {
      const parts = line.trim().split(/[\s;]+/);
      if (parts.length !== 3) continue;
      const [e,n,z] = parts.map(x => Number(x.replace(',','.')));
      if (![e,n,z].every(Number.isFinite) || Math.abs(e-e0)>26 || Math.abs(n-n0)>26 || z < -20 || z > 2200) continue;
      for (let i=0;i<points.length;i++) {
        const dist = Math.hypot(points[i][0]-e,points[i][1]-n);
        if (dist < best[i]) { best[i] = dist; heights[i] = z; }
      }
    }
    return heights;
  }
  function profileRoad(width, x, top, bottom) {
    const edge = Number.isFinite(width) && width > 0 ? width / 2 : null;
    const shown = edge != null && edge <= 25;
    const left = x(-Math.min(edge ?? 0,25)), right = x(Math.min(edge ?? 0,25));
    const shade = edge == null ? '' : `<rect class="sl-road-surface" x="${left}" y="${top}" width="${right-left}" height="${bottom-top}" fill="#eceeea"/>`;
    const marks = `<path class="sl-road-center" d="M${x(0)} ${top}V${bottom}" stroke="#315979" stroke-width="1.5"/>`
      + (shown ? `<path class="sl-road-edge" d="M${left} ${top}V${bottom} M${right} ${top}V${bottom}" stroke="#8b5918" stroke-width="1.5" stroke-dasharray="4 3"/>` : '');
    const note = edge == null ? 'Registrerad vägbredd saknas för sektionen.'
      : `Registrerad vägbredd ${fmt(width,' m')} (NVDB via PMSv4). ${shown ? `Streckat vid uppskattade vägkanter, ${fmt(edge,' m')} från vägmitt.` : 'De uppskattade vägkanterna ligger utanför profilen.'}`;
    return { shade, marks, note };
  }
  const profileControl = '<label>Avstånd från vägmitt <input data-profile-position type="range" min="0" max="50" value="25" step="1"></label><output data-profile-output aria-live="polite"></output>';
  function bindProfileCursor(box, h, extra, position = 25) {
    const svg = box.querySelector('[data-profile]'), slider = box.querySelector('[data-profile-position]');
    const cursor = svg.querySelector('[data-profile-cursor]'), output = box.querySelector('[data-profile-output]');
    const [left,right,top,bottom] = svg.dataset.profile.split(' ').map(Number);
    slider.value = position;
    slider.oninput = () => {
      const i = +slider.value, x = left + i * (right-left)/50;
      cursor.setAttribute('d', i === 25 ? '' : `M${x} ${top}V${bottom}`);
      const side = i === 25 ? 'Vägmitt' : Math.abs(i-25)+' m '+(i<25?'vänster':'höger');
      output.textContent = side + ' · Höjd ' + (Number.isFinite(h[i]) ? fmt(h[i],' m') : 'saknas') + (extra ? extra(i) : '');
    };
    svg.onclick = ev => {
      const matrix = svg.getScreenCTM();
      if (!matrix) return;
      const point = svg.createSVGPoint();
      point.x = ev.clientX; point.y = ev.clientY;
      const {x} = point.matrixTransform(matrix.inverse());
      slider.value = Math.max(0,Math.min(50,Math.round((x-left)*50/(right-left))));
      slider.oninput();
    };
    slider.oninput();
  }
  function chart(h, label, width) {
    const valid = h.filter(Number.isFinite);
    if (h.length !== 51 || valid.length < 2) throw Error('För få höjdpunkter nära sektionen. Kontrollera område och koordinatsystem.');
    const low = Math.floor(Math.min(...valid)), high = Math.max(low+1,Math.ceil(Math.max(...valid)));
    const x = d => 220 + d*7, y = z => 155 - (z-low)/(high-low)*135;
    const road = profileRoad(width,x,12,158);
    const dots = h.map((z,i) => Number.isFinite(z) ? `<circle cx="${x(i-25)}" cy="${y(z)}" r="2" fill="#12653f"/>` : '').join('');
    const path = h.map((z,i) => Number.isFinite(z) ? (Number.isFinite(h[i-1])?'L':'M') + x(i-25)+' '+y(z) : '').join(' ');
    return `<section><b>Markprofil · 50 m tvärs vägen</b><small>${esc(label)} · ${valid.length} av 51 höjder · meter</small>
      <svg viewBox="0 0 420 187" data-profile="45 395 12 158" role="img" aria-label="Höjd i meter från vänster till höger i MED-riktningen">
      ${road.shade}
      ${[low,(low+high)/2,high].map(v=>`<path d="M45 ${y(v)}H395" stroke="#d8e1de"/><text x="40" y="${y(v)+4}" text-anchor="end">${fmt(v)}</text>`).join('')}
      ${road.marks}<path d="${path}" fill="none" stroke="#12653f" stroke-width="2"/>${dots}<path data-profile-cursor stroke="#1764ac" stroke-width="2"/>
      <text x="45" y="177">Vä 25 m</text><text x="220" y="177" text-anchor="middle">Vägmitt</text><text x="395" y="177" text-anchor="end">Hö 25 m</text></svg>
      ${profileControl}
      <small class="sl-edge-note">${road.note}</small><small>Vänster och höger i MED-riktningen. Höjdskalan anpassas. Kontrollera slänten i fält.</small></section>`;
  }
  function drawProfile(box, h, label, width, position = 25) {
    box.innerHTML = chart(h,label,width);
    bindProfileCursor(box,h,i => {
      const j = i>45 ? i-5 : i+5, span = h.slice(Math.min(i,j), Math.max(i,j)+1);
      const slope = span.every(Number.isFinite) ? fmt(100*(h[j]-h[i])/(j-i),' %') : '–';
      return ' · Lutning åt höger ('+ (Math.min(i,j)-25)+' till '+ (Math.max(i,j)-25)+' m) '+slope;
    },position);
  }
  function profile(box, r, m) {
    const c = crossSection(r,m);
    box.innerHTML = `<div class="bd-height" data-loading aria-live="polite">Hämtar markhöjd …</div>
      <section><b>Lokalt höjdunderlag</b><small>Välj XYZ i SWEREF 99 TM med öst, nord och höjd i meter, en punkt per rad. Använd ett utsnitt med högst 1 m rutnät. Filen stannar på enheten.</small>
      <label class="bd-upload">Välj XYZ<input type="file" accept=".xyz,.txt,.csv"></label></section>`;
    const out = box.querySelector('.bd-height'), file = box.querySelector('input[type=file]');
    let seq = 0, shown, width = facts(r.name,m).width;
    function draw(h, label, position) {
      out.removeAttribute('data-loading');
      drawProfile(out,h,label,width,position);
      shown = { h, label };
    }
    ensure(r.name).then(() => {
      const current = facts(r.name,m).width;
      if (width === current) return;
      width = current;
      if (shown && out.isConnected) draw(shown.h,shown.label,out.querySelector('input').value);
    });
    file.onchange = async () => {
      const f = file.files[0]; if (!f) return;
      const nr = ++seq;
      shown = null; out.setAttribute('data-loading', ''); out.textContent = 'Läser höjdunderlag …';
      try {
        if (f.size > 12*1024*1024) throw Error('Välj ett mindre utsnitt, högst 12 MB.');
        const h = sampleXYZ(await f.text(),c.points);
        if (nr===seq) draw(h,f.name);
      } catch(e) { if (nr===seq) out.textContent = e.message; }
      finally { if (nr===seq) out.removeAttribute('data-loading'); }
      file.value = '';
    };
    const q = '&e='+c.e.toFixed(2)+'&n='+c.n.toFixed(2)+'&a='+c.a.toFixed(6);
    (async () => {
      let v;
      try {
        if (!Ark.conn() || navigator.onLine === false) throw Error('Anslut till arket eller välj en lokal fil.');
        v = await Ark.get('markprofil',null,q);
        if (seq) return;
        if (!Array.isArray(v.heights)) throw Error('Markhöjd saknas för den här sektionen.');
        draw(v.heights,'Lantmäteriet · Markhöjd Direkt');
        local('terrain'+q,v).catch(()=>{});
      } catch (e) {
        v = await local('terrain'+q).catch(()=>null);
        if (seq) return;
        if (v?.heights) draw(v.heights,'Sparad markprofil · '+date(v.fetchedAt));
        else { out.removeAttribute('data-loading'); out.textContent = heightError(e.message); }
      }
    })();
  }

  function open(r, m, start = 'road') {
    const d = dialog('Vägdata','BAS · Värmlands län',`<div class="bd-select">
      <label>Väg<input list="bd-names" value="${esc(r?.name)}" placeholder="t.ex. 236" autocomplete="off"></label>
      <datalist id="bd-names">${Engine.roads.map(x => '<option value="'+esc(x.name)+'"></option>').join('')}</datalist>
      <label>MED (m)<input inputmode="numeric" value="${m == null ? '' : Math.round(m)}" placeholder="0"></label>
      <button class="bd-go">Visa</button></div>
      <div class="bd-tabs"><button data-tab="road">PMS · NVDB</button><button data-tab="height">Mark &amp; slänt</button></div>
      <div class="bd-scroll" aria-live="polite"></div>`);
    const [road,meter] = d.querySelectorAll('.bd-select input'), out = d.querySelector('.bd-scroll');
    let seq = 0, tab = start;
    async function run(next = tab) {
      const nr = ++seq;
      tab = next;
      for (const b of d.querySelectorAll('[data-tab]')) b.setAttribute('aria-pressed',String(tab===b.dataset.tab));
      const R = Engine.findRoad(road.value), s = meter.value.replace(/\s+/g,''), med = Number(s);
      if (!R || !/^\d*$/.test(s) || med < 0 || med > R.lm) {
        out.textContent = R ? 'Ange en sektion mellan 0 och '+fmt(R.lm,' m')+'.' : 'Ange ett statligt vägnummer i Värmland.';
        return;
      }
      meter.value = med;
      road.value = R.name;
      out.scrollTop = 0;
      out.innerHTML = `<div class="bd-meta">Väg ${esc(R.name)} · MED ${fmt(med,' m')}</div><div class="bd-detail"></div>`;
      const body = out.querySelector('.bd-detail');
      if (tab==='height') {
        try { profile(body,R,med); } catch (e) { body.textContent = e.message; }
        return;
      }
      const foot = document.createElement('small');
      out.appendChild(foot);
      body.setAttribute('data-loading', ''); body.textContent = 'Hämtar egenskaper och mätningar …';
      ensure(R.name).then(v => {
        if (nr!==seq || !v) return;
        foot.textContent = fmt(v.segments.length) + ' delsträckor på väg '+R.name+' · hämtat '+date(v.fetchedAt);
      });
      try {
        const j = await detail(R.name,med);
        if (nr===seq) body.innerHTML = showData(j);
      } catch (e) {
        if (nr!==seq) return;
        body.textContent = 'Hämtar sparad vägdata …';
        const data = await ensure(R.name);
        if (nr!==seq) return;
        body.textContent = e.message;
        const row = section(data?.segments,med);
        if (row) {
          const info = document.createElement('section');
          info.textContent = 'Senast hämtade vägdata · '+[fmt(row[3],' km/h'),fmt(row[4],' m'),'ÅDT '+fmt(row[2]),row[7]].filter(Boolean).join(' · ');
          body.appendChild(info);
        }
      } finally { body.removeAttribute('data-loading'); }
    }
    for (const b of d.querySelectorAll('[data-tab]')) b.onclick = () => run(b.dataset.tab);
    d.querySelector('.bd-go').onclick = () => run();
    for (const field of [road,meter]) {
      field.onkeydown = e => { if (e.key==='Enter') { field.blur(); run(); } };
      field.oninput = () => { ++seq; out.textContent = 'Tryck Visa för den nya sektionen.'; };
    }
    if (r) run(); else { out.textContent = 'Välj väg och sektion eller tryck på en väg på kartan.'; road.focus(); }
  }
  async function init(fn) {
    changed = fn;
    const roads = Engine.roads;
    const missing = roads.filter(r => !g.VAGDATA?.[r.n+(r.u?'.'+r.u:'')]?.a?.length);
    // Läs endast de vägposter som redan har hämtats. Hämta luckorna en väg i taget.
    try {
      const db = await new Promise((resolve,reject) => {
        const req = indexedDB.open('bas-map-data',1);
        req.onupgradeneeded = () => req.result.createObjectStore('items');
        req.onerror = () => reject(req.error);
        req.onsuccess = () => resolve(req.result);
      });
      const req = db.transaction('items').objectStore('items').openCursor(IDBKeyRange.bound('road:17:','road:17:\uffff'));
      req.onsuccess = () => {
        const c = req.result;
        if (c) { const name = c.key.slice(8); if (!records.has(name)) keep(name,c.value); c.continue(); }
        else db.close();
      };
    } catch {}
    if (missing.length > 12) return;
    for (const r of missing) {
      if (!Ark.conn() || navigator.onLine === false || document.hidden) break;
      await ensure(r.name);
      await new Promise(done => setTimeout(done,1500));
    }
  }
  g.RoadInfo = { init, ensure, facts, runs, detail, open, section, crossSection, sampleXYZ, profileRoad, profileControl, bindProfileCursor, chart, showData };
})(window);
