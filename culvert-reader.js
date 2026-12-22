/* Läser vägtrummor ur en lokal fil: ESRI Shape i ZIP (Lastkajen), ren .shp eller GeoJSON.
   await CulvertReader.read(file) -> [{ lat, lon, endLat, endLon, id, name }]
   Punkter får endLat/endLon = null. Arrayens .skipped = antal objekt som inte kunde användas.
   Fel kastas som Error med svensk text. Kräver sweref.js för SWEREF 99 TM. */
(function () {
  'use strict';
  const MB = 1048576;
  const LIMITS = Object.freeze({ file: 100 * MB, unpacked: 250 * MB, entries: 2000, objects: 200000 });
  const CRC = new Uint32Array(256).map((_, i) => { for (let k = 0; k < 8; k++) i = i & 1 ? (i >>> 1) ^ 0xEDB88320 : i >>> 1; return i; });
  const ID_KEYS = [/^trumm.*id(e.*)?$/, /^objektid/, /^(globalid|uuid|guid)$/, /^id$/];
  const NAME_KEYS = [/^trumm.*namn$/, /^(namn|name)$/, /^beteckning$/];

  class CulvertError extends Error {}
  const fail = text => { throw new CulvertError(text); };
  const view = u8 => new DataView(u8.buffer, u8.byteOffset, u8.byteLength);

  function decode(u8) {
    try { return new TextDecoder('utf-8', { fatal: true }).decode(u8); }
    catch { return new TextDecoder('windows-1252').decode(u8); }
  }

  /* ---------- ZIP ---------- */
  function zipEntries(u8) {
    const d = view(u8);
    let p = u8.length - 22;
    const stop = Math.max(0, p - 65535);
    while (p >= stop && !(d.getUint32(p, true) === 0x06054b50 && p + 22 + d.getUint16(p + 20, true) <= u8.length)) p--;
    if (p < stop) fail('ZIP-filen är skadad eller ofullständig.');
    const count = d.getUint16(p + 10, true);
    let at = d.getUint32(p + 16, true);
    if (count === 0xffff || at === 0xffffffff) fail('ZIP64-filer stöds inte. Packa om filen som vanlig ZIP.');
    if (count > LIMITS.entries) fail('ZIP-filen innehåller för många filer.');
    const out = [];
    for (let i = 0; i < count; i++) {
      if (d.getUint32(at, true) !== 0x02014b50) fail('ZIP-filens innehållsförteckning är skadad.');
      const n = d.getUint16(at + 28, true);
      const name = decode(u8.subarray(at + 46, at + 46 + n)).replace(/\\/g, '/');
      if (!/(^|\/)(__MACOSX\/|\._)/.test(name)) out.push({
        name, key: name.toLowerCase(), flags: d.getUint16(at + 8, true), method: d.getUint16(at + 10, true), crc: d.getUint32(at + 16, true),
        packed: d.getUint32(at + 20, true), size: d.getUint32(at + 24, true), at: d.getUint32(at + 42, true)
      });
      at += 46 + n + d.getUint16(at + 30, true) + d.getUint16(at + 32, true);
    }
    return out;
  }

  async function unpack(u8, e, budget) {
    if (e.flags & 1) fail('ZIP-filen är lösenordsskyddad.');
    if (e.method !== 0 && e.method !== 8) fail('ZIP-filen använder en komprimering som inte stöds.');
    if ((budget.left -= e.size) < 0) fail('Filen blir för stor när den packas upp.');
    const d = view(u8);
    if (d.getUint32(e.at, true) !== 0x04034b50) fail('ZIP-filen är skadad.');
    const from = e.at + 30 + d.getUint16(e.at + 26, true) + d.getUint16(e.at + 28, true);
    const raw = u8.subarray(from, from + e.packed);
    let out = raw;
    if (raw.length !== e.packed) fail('ZIP-filen är ofullständig.');
    if (e.method === 8) {
      if (typeof DecompressionStream === 'undefined') fail('Webbläsaren kan inte packa upp ZIP. Uppdatera den eller packa upp filen och välj .shp.');
      let reader;
      try { reader = new Blob([raw]).stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader(); }
      catch { fail('Webbläsaren kan inte packa upp ZIP. Uppdatera den eller packa upp filen och välj .shp.'); }
      out = new Uint8Array(e.size);
      let n = 0;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        // Lita inte på den angivna storleken: avbryt så fort mer data än utlovat kommer.
        if (n + value.length > e.size) { reader.cancel().catch(() => {}); fail('ZIP-filen är skadad: fel uppackad storlek.'); }
        out.set(value, n); n += value.length;
      }
      if (n !== e.size) fail('ZIP-filen är skadad: fel uppackad storlek.');
    } else if (e.size !== e.packed) fail('ZIP-filen är skadad: fel uppackad storlek.');
    let c = 0xffffffff;
    for (let i = 0; i < out.length; i++) c = CRC[(c ^ out[i]) & 255] ^ (c >>> 8);
    if (((c ^ 0xffffffff) >>> 0) !== e.crc) fail('ZIP-filen är skadad: kontrollsumman stämmer inte.');
    return out;
  }

  async function readZip(u8, add) {
    const entries = zipEntries(u8), budget = { left: LIMITS.unpacked };
    let layers = entries.filter(e => e.key.endsWith('.shp'));
    if (!layers.length) fail('ZIP-filen innehåller ingen Shape-fil (.shp).');
    if (layers.length > 1) layers = layers.filter(e => /trumm/.test(e.key.split('/').pop()));
    if (!layers.length) fail('ZIP-filen har flera lager men inget heter trumma. Exportera bara vägtrummor.');
    for (const shp of layers) {
      const side = async ext => {
        const e = entries.find(x => x.key === shp.key.slice(0, -3) + ext);
        return e ? unpack(u8, e, budget) : null;
      };
      const prj = await side('prj'), dbf = await side('dbf');
      add(readShp(await unpack(u8, shp, budget), dbf && readDbf(dbf)), prj && prjCrs(decode(prj)));
    }
  }

  /* ---------- Shape ---------- */
  function readDbf(u8) {
    const d = view(u8), rows = d.getUint32(4, true), head = d.getUint16(8, true), len = d.getUint16(10, true), fields = [];
    for (let p = 32, at = 1; p + 32 <= head && u8[p] !== 13; p += 32) {
      fields.push({ name: decode(u8.subarray(p, p + 11)).split('\0')[0], at, len: u8[p + 16] });
      at += u8[p + 16];
    }
    const idF = find(fields.map(f => f.name), ID_KEYS), nameF = find(fields.map(f => f.name), NAME_KEYS);
    const used = fields.filter(f => idF.includes(f.name) || nameF.includes(f.name));
    return i => {
      const at = head + i * len, row = {};
      if (i >= rows || at + len > u8.length) return row;
      if (u8[at] === 42) return null;   // raderad post
      for (const f of used) row[f.name] = decode(u8.subarray(at + f.at, at + f.at + f.len)).replace(/\0/g, '').trim();
      return row;
    };
  }

  function readShp(u8, row) {
    const d = view(u8), out = [];
    if (u8.length < 100 || d.getInt32(0) !== 9994) fail('Shape-filen (.shp) är skadad.');
    const kind = d.getInt32(32, true) % 10, end = d.getInt32(24) * 2;
    if (kind !== 1 && kind !== 3) fail('Shape-filen måste innehålla punkter eller linjer.');
    if (end < 100 || end > u8.length) fail('Shape-filen (.shp) är ofullständig.');
    for (let p = 100, i = 0; p < end; i++) {
      if (i >= LIMITS.objects) fail('Filen innehåller för många objekt. Välj ett mindre område.');
      const len = d.getInt32(p + 4) * 2, q = p + 8;
      if (len < 4 || q + len > end) fail('Shape-filen (.shp) är skadad.');
      p = q + len;
      const type = d.getInt32(q, true), props = row ? row(i) : {};
      if (!props) continue;
      const xy = o => [d.getFloat64(o, true), d.getFloat64(o + 8, true)];
      const lines = [];
      if (type % 10 !== kind) { /* tom geometri räknas som överhoppad */ }
      else if (kind === 1) {
        if (len < 20) fail('Shape-filen (.shp) är skadad.');
        lines.push([xy(q + 4)]);
      } else {
        if (len < 44) fail('Shape-filen (.shp) är skadad.');
        const parts = d.getInt32(q + 36, true), points = d.getInt32(q + 40, true), base = q + 44 + parts * 4;
        if (parts < 0 || points < 0 || 44 + parts * 4 + points * 16 > len) fail('Shape-filen (.shp) är skadad.');
        for (let k = 0; k < parts; k++) {
          const a = d.getInt32(q + 44 + k * 4, true), b = k + 1 < parts ? d.getInt32(q + 48 + k * 4, true) : points;
          if (a < 0 || b > points || b < a) fail('Shape-filen (.shp) är skadad.');
          if (b - a > 1) lines.push([xy(base + a * 16), xy(base + (b - 1) * 16)]);
        }
      }
      out.push({ lines, props });
    }
    return out;
  }

  function prjCrs(text) {
    const m = /^\s*(PROJ|GEO)\w*\s*\[\s*"([^"]*)"/i.exec(text.replace(/^\uFEFF/, ''));
    if (!m) return null;
    if (/^PROJ/i.test(m[1]) ? /SWEREF[ _]?99[ _]?TM/i.test(m[2]) : /WGS|SWEREF|ETRS/i.test(m[2])) return /^PROJ/i.test(m[1]) ? 'tm' : 'wgs';
    return fail(`Koordinatsystemet ${m[2]} stöds inte. Använd SWEREF 99 TM eller WGS84.`);
  }

  /* ---------- GeoJSON ---------- */
  function readGeoJson(text, add) {
    let g;
    try { g = JSON.parse(text.replace(/^\uFEFF/, '')); } catch { fail('GeoJSON-filen är skadad.'); }
    const list = g.type === 'FeatureCollection' ? g.features : [g.type === 'Feature' ? g : { geometry: g }];
    if (!Array.isArray(list)) fail('GeoJSON-filen saknar objekt.');
    if (list.length > LIMITS.objects) fail('Filen innehåller för många objekt. Välj ett mindre område.');
    const name = String(g.crs?.properties?.name || '');
    const crs = !name ? null : /3006$/.test(name) ? 'tm' : /(4326|4619|4258|CRS84)$/.test(name) ? 'wgs'
      : fail(`Koordinatsystemet ${name} stöds inte. Använd SWEREF 99 TM eller WGS84.`);
    add(list.map(f => {
      const c = f?.geometry?.coordinates, props = { ...f?.properties }, type = f?.geometry?.type;
      const line = !Array.isArray(c) ? null : type === 'Point' ? [c] : type === 'LineString' && c.length > 1 ? [c[0], c[c.length - 1]] : null;
      return { lines: line && line.every(Array.isArray) ? [line] : [], props, id: f?.id };
    }), crs);
  }

  /* ---------- Gemensamt ---------- */
  function find(keys, patterns) {
    return patterns.flatMap(re => keys.filter(k => re.test(k.toLowerCase().replace(/[^a-z0-9åäö]/g, ''))));
  }
  function pick(props, patterns) {
    for (const k of find(Object.keys(props), patterns)) {
      const v = props[k], s = typeof v === 'string' || typeof v === 'number' ? String(v).trim() : '';
      if (s && !/^\*+$/.test(s)) return s.slice(0, 200);
    }
    return '';
  }
  const isTm = ([x, y]) => x > 250000 && x < 950000 && y > 6000000 && y < 7800000;
  const isDeg = ([x, y]) => Math.abs(x) <= 180 && Math.abs(y) <= 90;

  function convert(items, crs, out, seen) {
    const all = items.flatMap(it => it.lines);
    if (!crs) crs = all.some(l => l.some(isTm)) ? 'tm' : all.some(l => l.some(isDeg)) ? 'wgs' : null;
    if (!crs && all.length) fail('Okänt koordinatsystem. Använd SWEREF 99 TM eller WGS84.');
    if (crs === 'tm' && !window.Sweref) fail('Koordinatomräkningen (Sweref) är inte laddad.');
    const ll = p => {
      const [lat, lon] = crs === 'tm' ? window.Sweref.toWgs(p[0], p[1]) : [p[1], p[0]];
      return Number.isFinite(lat) && Number.isFinite(lon) && lat > 54 && lat < 70 && lon > 9 && lon < 26 ? [lat, lon] : null;
    };
    for (const it of items) {
      const good = it.lines.map(l => l.map(ll)).filter(l => l.every(Boolean));
      if (!good.length) out.skipped++;
      for (const [a, b] of good) {
        if (out.length >= LIMITS.objects) fail('Filen innehåller för många objekt. Välj ett mindre område.');
        // Utan eget id används läget, så att samma trumma får samma id vid nästa import.
        const base = pick({ id: it.id }, [/^id$/]) || pick(it.props, ID_KEYS) || `${a[0].toFixed(6)},${a[1].toFixed(6)}`;
        let id = base, n = seen.get(base) || 1;
        while (seen.has(id)) id = `${base}-${++n}`;
        seen.set(base, n); seen.set(id, seen.get(id) || 1);
        out.push({ lat: a[0], lon: a[1], endLat: b ? b[0] : null, endLon: b ? b[1] : null, id, name: pick(it.props, NAME_KEYS) || 'Vägtrumma' });
      }
    }
  }

  async function read(file) {
    try {
      if (!file || typeof file.arrayBuffer !== 'function') fail('Välj en fil med vägtrummor.');
      if (!file.size) fail('Filen är tom.');
      if (file.size > LIMITS.file) fail(`Filen är för stor (högst ${LIMITS.file / MB} MB).`);
      const u8 = new Uint8Array(await file.arrayBuffer()), out = [], seen = new Map();
      Object.defineProperty(out, 'skipped', { value: 0, writable: true });
      const add = (items, crs) => convert(items, crs, out, seen);
      const magic = u8.length >= 4 ? view(u8).getUint32(0) : 0;
      if (magic === 0x504b0304 || magic === 0x504b0506) await readZip(u8, add);
      else if (magic === 9994) add(readShp(u8, null), null);
      else if (/^\uFEFF?\s*\{/.test(new TextDecoder('utf-8', { ignoreBOM: true }).decode(u8.subarray(0, 1024)))) readGeoJson(decode(u8), add);
      else fail('Filtypen stöds inte. Välj Shape i ZIP, .shp eller GeoJSON.');
      if (!out.length) fail('Inga vägtrummor med giltigt läge i Sverige hittades i filen.');
      return out;
    } catch (e) {
      if (e instanceof CulvertError) throw e;
      throw new CulvertError('Filen är skadad eller kunde inte läsas.', { cause: e });
    }
  }

  window.CulvertReader = { read, LIMITS };
})();
