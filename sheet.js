// Koppling till Google-arket via Apps Script + offline-kö i telefonen
(function (g) {
  'use strict';
  const LS = {
    get(k, d) { try { const v = localStorage.getItem('bas_' + k); return v == null ? d : JSON.parse(v); } catch { return d; } },
    set(k, v) { try { localStorage.setItem('bas_' + k, JSON.stringify(v)); return true; } catch { return false; } }
  };

  // ---------- Kö (IndexedDB) ----------
  let dbp;
  function idb() {
    return dbp || (dbp = new Promise((res, rej) => {
      const r = indexedDB.open('basostra-ark', 1);
      r.onupgradeneeded = () => r.result.createObjectStore('queue', { keyPath: 'uid' });
      r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
    }));
  }
  async function qtx(mode, fn) {
    const db = await idb();
    return new Promise((res, rej) => {
      const t = db.transaction('queue', mode), req = fn(t.objectStore('queue'));
      t.oncomplete = () => res(req && req.result); t.onerror = () => rej(t.error);
    });
  }
  // Bara små fält i minnet. Bilderna läses från IndexedDB när de faktiskt ska skickas.
  const pending = new Map(), localPrefix = 'lokal-kö-';
  const provisional = id => String(id).startsWith(localPrefix);
  const localId = uid => localPrefix + uid;
  const resolveId = id => provisional(id) ? LS.get('arkId:' + id, null) || id : id;
  let lastCreated = 0;
  function remember(q) {
    lastCreated = Math.max(lastCreated, +q.created || 0);
    if (q.typ !== 'andra' && q.status !== 'Inventering') return;
    const { wms, wm, tumme, photos, ...small } = q;
    pending.set(q.uid, small);
  }
  function applyRow(byId, q, id, waiting) {
    const key = String(id), old = byId.get(key);
    if (q.typ === 'andra' && !old) return;
    const row = q.typ === 'andra' ? { ...old, ...q.falt } : {
      ...q, ...old, vag: q.road, vad: q.text || '', id
    };
    if (!waiting && q.typ !== 'andra') delete row.invRanges;
    if (q.falt && ('vad' in q.falt || 'med' in q.falt || 'till' in q.falt)) delete row.invRanges;
    if (waiting) row.localState = q.lastError ? 'Synk väntar · försöker igen' : 'Sparad lokalt · i kö';
    else delete row.localState;
    byId.set(key, row);
  }
  const inOrder = (a, b) => (a.created || 0) - (b.created || 0);
  function project(rows) {
    if (!pending.size) return rows;
    const byId = new Map(rows.filter(p => p.id).map(p => [String(p.id), p]));
    for (const q of [...pending.values()].sort(inOrder)) {
      applyRow(byId, q, resolveId(q.typ === 'andra' ? q.id : localId(q.uid)), true);
    }
    return [...byId.values(), ...rows.filter(p => !p.id)];
  }
  async function putBatch(entries) {
    for (const q of entries) {
      // Ett snabbt kryss måste skickas efter den nyss skapade raden, även samma millisekund.
      if (!q.lastError) q.created = lastCreated = Math.max(+q.created || Date.now(), lastCreated + 1);
    }
    await qtx('readwrite', s => { for (const q of entries) s.put(q); });
    entries.forEach(remember);
  }
  const queue = {
    all: () => qtx('readonly', s => s.getAll()),
    put: e => putBatch([e]), putBatch,
    del: async uid => { await qtx('readwrite', s => s.delete(uid)); pending.delete(uid); },
    count: () => qtx('readonly', s => s.count()),
    restore: async () => { const rows = await queue.all(); pending.clear(); rows.forEach(remember); return rows; }
  };

  // ---------- Koppling ----------
  const conn = () => LS.get('conn', null); // { url, key, ark, arkUrl }
  // Klarar även länkar som e-post eller Teams har ändrat: Outlooks "säkra länkar" (hela adressen %-kodad),
  // radbrytningar mitt i länken och = som blivit %3D.
  function parseCode(text) {
    let t = String(text || '');
    for (let i = 0; i < 3 && /%[0-9A-Fa-f]{2}/.test(t); i++) { try { t = decodeURIComponent(t); } catch (e) { t = t.replace(/%3D/gi, '='); break; } }
    const avkoda = code => {
      code = code.replace(/=+$/, '');
      try {
        const s = atob(code.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((code.length + 3) % 4));
        const [url, key] = decodeURIComponent(escape(s)).split('|');
        if (/^https:\/\/script\.google(usercontent)?\.com\/\S+\/exec$/.test(url) && key) return { url, key };
      } catch {}
      return null;
    };
    const RE = /koppla=([A-Za-z0-9_\-+/=]+)/;
    for (const v of [t.trim(), t.replace(/\s+/g, '')]) {   // först som den är, sedan utan radbrytningar
      const m = RE.exec(v), c = avkoda(m ? m[1] : v);
      if (c) return c;
    }
    return null;
  }
  async function get(action, c, extra) {
    c = c || conn(); if (!c) throw new Error('Inte kopplad');
    let r, j;
    const controller = new AbortController(), timer = setTimeout(() => controller.abort(), 30000);
    try { r = await fetch(`${c.url}?action=${action}&key=${encodeURIComponent(c.key)}${extra || ''}`, { redirect: 'follow', signal: controller.signal }); }
    catch (e) { throw Object.assign(new Error('Får ingen kontakt med arket (' + e.message + ').'), { natet: true }); }
    finally { clearTimeout(timer); }
    try { j = await r.json(); } catch (e) { throw Object.assign(new Error('Arket svarade inte med data.'), { natet: true }); }
    LS.set('skriptv', j.v || 0);
    if (!j.ok) throw new Error(j.fel || 'Fel från arket');
    return j;
  }
  // NVDB/PMS is routed through Apps Script; the Trafikverket API key stays server-side.
  const vagUnderlagCache = new Map(), vagUnderlagPagar = new Map();
  async function vagunderlag(road, med) {
    const vag = String(road || '').trim(), sek = Math.round(Number(med));
    if (!vag || !Number.isFinite(sek) || sek < 0) throw new Error('Väg eller MED-sektion saknas');
    const key = `${vag.toUpperCase()}|${sek}`, cached = vagUnderlagCache.get(key);
    if (cached && Date.now() - cached.at < 5 * 60 * 1000) return cached.data;
    if (vagUnderlagPagar.has(key)) return vagUnderlagPagar.get(key);
    const req = get('vagunderlag', null, `&vag=${encodeURIComponent(vag)}&med=${encodeURIComponent(sek)}`)
      .then(data => { vagUnderlagCache.set(key, { at: Date.now(), data }); return data; })
      .finally(() => vagUnderlagPagar.delete(key));
    vagUnderlagPagar.set(key, req);
    return req;
  }
  async function connect(text) {
    const c = parseCode(text);
    if (!c) throw new Error(/koppla/i.test(text || '') ? 'Länken är ofullständig. Kopiera hela länken igen (den är lång) eller be om en ny.' : 'Länken känns inte igen');
    const j = await get('ping', c);
    const saved = { ...c, ark: j.ark, arkUrl: j.url, personlig: !!j.namn };
    LS.set('conn', saved);
    if (j.namn) LS.set('namn', j.namn);
    loadKonton(true).catch(() => {});
    return saved;
  }
  async function loadKonton(force) {
    const cached = LS.get('konton', null);
    if (cached && !force) return cached;
    const j = await get('konton');
    LS.set('konton', j.konton); LS.set('topp', j.topp || []);
    if (j.rast) LS.set('rast', j.rast);              // rastplatser (Kod.gs version 9)
    if (j.v >= 9) LS.set('gatuvy', j.gatuvy || ''); // nyckel till gatuvyn (skriptegenskapen GATUVY)
    if (g.onKonton) try { g.onKonton(); } catch (e) {}
    return j.konton;
  }
  // Sparar platsen där man står som rastplats i fliken Rastplatser (Kod.gs version 9)
  async function nyRastplats(o) {
    const c = conn(); if (!c) throw new Error('Inte kopplad');
    if ((LS.get('skriptv', 0) || 0) < 9) throw new Error('Arket behöver Kod.gs version 9');
    const r = await fetch(c.url, { method: 'POST', body: JSON.stringify({ key: c.key, action: 'rastplats', av: LS.get('namn', ''), ...o }), headers: { 'Content-Type': 'text/plain;charset=utf-8' }, redirect: 'follow' });
    const j = await r.json();
    if (!j.ok) throw new Error(j.fel || 'Arket tog inte emot rastplatsen');
    LS.set('rast', j.rast || []); return j.rast || [];
  }
  // Dela samtidiga läsningar. Ett svar från före en kvittens får inte återställa en borttagen sträcka.
  let reading = null, revision = 0;
  function lista() {
    if (reading) return reading;
    const version = revision;
    const request = get('lista').then(j => {
      if (version !== revision) return lista();
      if (j.flikar) LS.set('flikar', j.flikar);
      const punkter = (j.punkter || []).filter(p => ['vag', 'vad', 'med', 'till', 'konto', 'bilder'].some(k => String(p[k] ?? '').trim()));
      LS.set('listaCache', { t: Date.now(), punkter });
      return punkter;
    }).finally(() => { if (reading === request) reading = null; });
    reading = request;
    return request;
  }
  const BEHOV = 7; // lägsta skriptversion som appen behöver
  // Varför fungerar inte listan? Svarar arket alls, och i så fall med rätt skriptversion?
  async function diagnos() {
    try { const j = await get('ping'); return (j.v || 0) < BEHOV ? { gammal: true, v: j.v || 0 } : { ok: true, v: j.v }; }
    catch (e) { return { natet: true, fel: e.message }; }
  }
  // Små bilder (miniatyrer) sparas i telefonen, så att listan och kartan visar dem direkt nästa gång.
  const TUMCACHE = 'bas-ostra-tummar', TUM_MAX = 1500;
  const tumNyckel = id => location.origin + '/__tumme/' + encodeURIComponent(id);
  async function tummarSparade(ids) {
    const out = {};
    try { const c = await caches.open(TUMCACHE); await Promise.all(ids.map(async id => { const r = await c.match(tumNyckel(id)); if (r) out[id] = await r.text(); })); } catch (e) {}
    return out;
  }
  async function tummar(ids) {
    const out = await tummarSparade(ids), saknas = ids.filter(id => !out[id]);
    if (!saknas.length) return out;
    const j = await get('tummar', null, '&ids=' + encodeURIComponent(saknas.join(',')));
    Object.assign(out, j.data || {});
    try {
      const c = await caches.open(TUMCACHE);
      await Promise.all(Object.entries(j.data || {}).map(([id, b]) => c.put(tumNyckel(id), new Response(b))));
      const k = await c.keys(); for (let i = 0; i < k.length - TUM_MAX; i++) await c.delete(k[i]);
    } catch (e) {}
    return out;
  }
  // Bilder i full storlek: hämtas via skriptet (långsamt) och sparas sedan i telefonen,
  // så att samma bild visas direkt nästa gång – även utan täckning. De 200 senaste sparas.
  const BILDCACHE = 'bas-ostra-bilder', BILD_MAX = 200;
  const bildNyckel = id => location.origin + '/__bild/' + encodeURIComponent(id);
  const pagaende = new Map();
  async function bild(id) {
    try { const c = await caches.open(BILDCACHE), hit = await c.match(bildNyckel(id)); if (hit) return await hit.blob(); } catch (e) {}
    if (pagaende.has(id)) return pagaende.get(id);
    const p = (async () => {
      const j = await get('bild', null, '&id=' + encodeURIComponent(id));
      const bin = atob(j.data), u8 = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
      const blob = new Blob([u8], { type: 'image/jpeg' });
      try {
        const c = await caches.open(BILDCACHE);
        await c.put(bildNyckel(id), new Response(blob, { headers: { 'Content-Type': 'image/jpeg' } }));
        const k = await c.keys(); for (let i = 0; i < k.length - BILD_MAX; i++) await c.delete(k[i]);
      } catch (e) {}
      return blob;
    })();
    pagaende.set(id, p); p.finally(() => pagaende.delete(id)).catch(() => {});
    return p;
  }

  async function harBild(id) { try { return !!(await (await caches.open(BILDCACHE)).match(bildNyckel(id))); } catch (e) { return false; } }
  // Hämtar stora bilder i förväg i bakgrunden (två åt gången), t.ex. för punkterna på vägen man öppnat i listan.
  // Inte på långsamt nät eller om telefonen sparar data.
  const forKo = []; let forIgang = 0;
  function forhamta(ids) {
    const n = navigator.connection;
    if (n && (n.saveData || /2g/.test(n.effectiveType || ''))) return;
    ids.filter(Boolean).forEach(id => { if (!forKo.includes(id)) forKo.push(id); });
    while (forIgang < 2 && forKo.length) {
      forIgang++;
      (async () => {
        try { while (forKo.length) { const id = forKo.shift(); if (!(await harBild(id))) await bild(id).catch(() => {}); } }
        finally { forIgang--; }
      })();
    }
  }

  // ---------- Skicka ----------
  const toB64 = blob => new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result).split(',')[1]); r.onerror = rej; r.readAsDataURL(blob); });
  async function post(p) {
    const c = conn(); if (!c) throw new Error('Inte kopplad');
    const body = p.typ === 'andra' ? {
      key: c.key, uid: p.uid, action: 'andra', id: p.id, falt: p.falt, av: LS.get('namn', ''),
      bilder: await Promise.all((p.wms || []).map(toB64)), tumme: p.tumme ? await toB64(p.tumme) : null
    } : {
      key: c.key, uid: p.uid, tid: p.created, vag: p.road, med: p.med, till: p.till ?? null, sida: p.sida || null, do: p.do || null,
      konto: p.konto || null, status: p.status, vad: p.text || '', av: LS.get('namn', ''), lat: p.lat, lon: p.lon,
      forslag: p.forslag || null, gatuvy: p.gatuvy || null, prio: p.prio || null,
      bilder: await Promise.all((p.wms || (p.wm ? [p.wm] : [])).map(toB64)),
      tumme: p.tumme ? await toB64(p.tumme) : null
    };
    if (p.typ !== 'andra') body.bild = body.bilder[0] || null; // äldre Kod.gs (version 1) läser bara en bild
    const controller = new AbortController(), timer = setTimeout(() => controller.abort(), 60000);
    try {
      const r = await fetch(c.url, { method: 'POST', body: JSON.stringify(body), headers: { 'Content-Type': 'text/plain;charset=utf-8' }, redirect: 'follow', signal: controller.signal });
      if (!r.ok) throw new Error(`Arket svarade med HTTP ${r.status}`);
      const j = await r.json();
      if (!j.ok) throw new Error(j.fel || 'Arket tog inte emot punkten');
      return j;
    } catch (e) {
      if (e && e.name === 'AbortError') throw new Error('Tidsgränsen för synkronisering gick ut. Punkten ligger kvar i kön.');
      throw e;
    } finally { clearTimeout(timer); }
  }
  // En synk åt gången. Samtidiga anrop delar samma pågående jobb.
  let syncPromise = null;
  function sync() {
    if (syncPromise) return syncPromise;
    if (!conn() || !navigator.onLine) return Promise.resolve({ sent: 0 });
    const run = async () => {
      let sent = 0, failed = 0, lastId = null, lastError = null;
      for (const q of (await queue.all()).sort(inOrder)) {
        try {
          const edit = q.typ === 'andra', target = edit ? resolveId(q.id) : null;
          if (edit && provisional(target)) throw new Error('Väntar på ID från arket');
          if (q.invRemove || q.invShelf) {
            const rows = await lista();
            const p = rows.find(x => String(x.id) === String(target));
            const fields = q.invShelf ? g.Ark.checkShelf(p, q.invShelf) : g.Ark.checkRemoval(p, q.invRemove);
            if (!fields) {
              await queue.del(q.uid);
              g.dispatchEvent(new CustomEvent('ark-sent', { detail: { id: target, uid: q.uid, rows } }));
              g.dispatchEvent(new CustomEvent('ark-changed'));
              continue;
            }
            q.falt = fields;
            remember(q);
          }
          const j = await post(edit ? { ...q, id: target } : q);
          const id = edit ? target : j.id;
          const local = !edit && q.status === 'Inventering' ? localId(q.uid) : null;
          if (local && (!id || !LS.set('arkId:' + local, id))) throw new Error('Kunde inte spara kvittensen för inventeringen');
          ++revision; reading = null;
          let punkter;
          if (pending.has(q.uid)) {
            const saved = LS.get('listaCache', {}) || {};
            const byId = new Map((saved.punkter || []).filter(p => p.id).map(p => [String(p.id), p]));
            applyRow(byId, pending.get(q.uid), id, false);
            punkter = [...byId.values(), ...(saved.punkter || []).filter(p => !p.id)];
            LS.set('listaCache', { t: saved.t || 0, punkter });
          }
          await queue.del(q.uid);
          sent++; lastId = id;
          g.dispatchEvent(new CustomEvent('ark-sent', { detail: { id, local, uid: q.uid, rows: punkter } }));
        }
        catch (e) { failed++; lastError = e.message; q.lastError = e.message; await queue.put(q); break; }
      }
      return { sent, failed, lastId, lastError };
    };
    syncPromise = (navigator.locks ? navigator.locks.request('bas-ark-sync', run) : run())
      .finally(() => { syncPromise = null; });
    return syncPromise;
  }

  g.Ark = { LS, queue, project, localId, resolveId, provisional, conn, connect, parseCode, loadKonton, nyRastplats, lista, tummar, tummarSparade, diagnos, BEHOV, get, vagunderlag, bild, harBild, forhamta, sync, namn: () => LS.get('namn', ''), setNamn: n => LS.set('namn', n) };
})(window);
