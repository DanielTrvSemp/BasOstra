// Koppling till Google-arket via Apps Script + offline-kö i telefonen
(function (g) {
  'use strict';
  const LS = {
    get(k, d) { try { const v = localStorage.getItem('bas_' + k); return v == null ? d : JSON.parse(v); } catch { return d; } },
    set(k, v) { try { localStorage.setItem('bas_' + k, JSON.stringify(v)); } catch {} }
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
  const queue = {
    all: () => qtx('readonly', s => s.getAll()),
    put: e => qtx('readwrite', s => s.put(e)),
    del: uid => qtx('readwrite', s => s.delete(uid)),
    count: () => qtx('readonly', s => s.count())
  };

  // ---------- Koppling ----------
  const conn = () => LS.get('conn', null); // { url, key, ark, arkUrl }
  function parseCode(text) {
    const m = /koppla=([A-Za-z0-9_\-=]+)/.exec(text || '');
    const code = m ? m[1] : (text || '').trim();
    try {
      const s = atob(code.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((code.length + 3) % 4));
      const [url, key] = decodeURIComponent(escape(s)).split('|');
      if (/^https:\/\/script\.google(usercontent)?\.com\//.test(url) && key) return { url, key };
    } catch {}
    return null;
  }
  async function get(action, c) {
    c = c || conn(); if (!c) throw new Error('Inte kopplad');
    const r = await fetch(`${c.url}?action=${action}&key=${encodeURIComponent(c.key)}`, { redirect: 'follow' });
    const j = await r.json();
    if (!j.ok) throw new Error(j.fel || 'Fel från arket');
    return j;
  }
  async function connect(text) {
    const c = parseCode(text);
    if (!c) throw new Error('Länken känns inte igen');
    const j = await get('ping', c);
    const saved = { ...c, ark: j.ark, arkUrl: j.url };
    LS.set('conn', saved);
    loadKonton(true).catch(() => {});
    return saved;
  }
  async function loadKonton(force) {
    const cached = LS.get('konton', null);
    if (cached && !force) return cached;
    const j = await get('konton');
    LS.set('konton', j.konton); return j.konton;
  }
  async function lista() { return (await get('lista')).punkter; }

  // ---------- Skicka ----------
  const toB64 = blob => new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result).split(',')[1]); r.onerror = rej; r.readAsDataURL(blob); });
  async function post(p) {
    const c = conn(); if (!c) throw new Error('Inte kopplad');
    const body = {
      key: c.key, uid: p.uid, tid: p.created, vag: p.road, med: p.med, till: p.till ?? null, sida: p.sida || null,
      konto: p.konto || null, status: p.status, vad: p.text || '', av: LS.get('namn', ''), lat: p.lat, lon: p.lon,
      bild: p.wm ? await toB64(p.wm) : null
    };
    const r = await fetch(c.url, { method: 'POST', body: JSON.stringify(body), headers: { 'Content-Type': 'text/plain;charset=utf-8' }, redirect: 'follow' });
    const j = await r.json();
    if (!j.ok) throw new Error(j.fel || 'Arket tog inte emot punkten');
    return j;
  }
  let syncing = false;
  async function sync() {
    if (syncing || !conn() || !navigator.onLine) return { sent: 0 };
    syncing = true; let sent = 0, failed = 0, lastId = null, lastError = null;
    try {
      for (const q of await queue.all()) {
        try { const j = await post(q); await queue.del(q.uid); sent++; lastId = j.id; }
        catch (e) { failed++; lastError = e.message; q.lastError = e.message; await queue.put(q); }
      }
    } finally { syncing = false; }
    return { sent, failed, lastId, lastError };
  }

  g.Ark = { LS, queue, conn, connect, parseCode, loadKonton, lista, sync, namn: () => LS.get('namn', ''), setNamn: n => LS.set('namn', n) };
})(window);
