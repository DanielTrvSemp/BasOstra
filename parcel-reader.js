/* Läser fastighetsindelning (Lantmäteriet, vektor) ur en lokal .gpkg eller .geojson.
   await ParcelReader.read(file) -> [{ name, lines: [[[lat, lon], ...], ...] }]
   Polygoner ger en linje per ring. name = fastighetsbeteckning eller ''.
   Arrayens .skipped = antal objekt som inte kunde användas. Fel kastas med svensk text.
   Endast fastighetslagrens geometri och beteckning avkodas; övriga tabeller och fält lämnas orörda.
   SQL i filen körs aldrig, den används bara för att hitta kolumnernas ordning. Kräver sweref.js. */
(function () {
  'use strict';
  const MB = 1048576;
  const LIMITS = Object.freeze({ gpkg: 1024 * MB, geojson: 100 * MB, row: 32 * MB, objects: 300000, points: 3000000 });
  const CHUNK = MB, CACHED = 32;   // sidor läses i bitar så att hela filen inte behöver ligga i minnet
  const LAYER = /^(registerenhet|fastighet|granslinje|grans(er)?$)/;
  const OTHER = /text|punkt|rattighet|servitut|agare|lagfart|person|adress|taxering/;

  class ParcelError extends Error {}
  const fail = text => { throw new ParcelError(text); };
  const view = u8 => new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  const norm = s => String(s).toLowerCase().replace(/[åä]/g, 'a').replace(/ö/g, 'o').replace(/[^a-z0-9]/g, '');
  const wantedLayer = s => LAYER.test(norm(s)) && !OTHER.test(norm(s));

  /* ---------- Beteckning ---------- */
  const NAME_KEYS = [/^(fastighets|register|registerenhets)beteckning$/, /^beteckning$/];
  const AREA = [/^kommunnamn$/, /^registeromrade(namn)?$/, /^kommun$/], TRAKT = [/^trakt(namn)?$/];
  const BLOCKENHET = [/^blockenhet$/], BLOCK = [/^block$/], ENHET = [/^enhet$/];
  const USED = [...NAME_KEYS, ...AREA, ...TRAKT, ...BLOCKENHET, ...BLOCK, ...ENHET];

  function designation(props) {
    const keys = Object.keys(props);
    const get = patterns => {
      for (const re of patterns) for (const k of keys) {
        const v = props[k];
        if (re.test(norm(k)) && (typeof v === 'string' || typeof v === 'number') && String(v).trim()) return String(v).trim().slice(0, 200);
      }
      return '';
    };
    const full = get(NAME_KEYS), trakt = get(TRAKT);
    if (full || !trakt) return full;
    let unit = get(BLOCKENHET);
    if (!unit) { const block = get(BLOCK), enhet = get(ENHET); unit = block && enhet ? `${block}:${enhet}` : enhet; }
    const area = get(AREA);
    // Block "*" betyder att blocknummer saknas: "Kvarnen 3".
    return [/^\d+$/.test(area) ? '' : area, trakt, unit.replace(/^\*:?/, '')].filter(Boolean).join(' ');
  }

  /* ---------- Koordinater och resultat ---------- */
  function crsOf(code) {
    const c = Number(code);
    if (c === 3006 || c === 5845) return 'tm';
    if (c === 4326 || c === 4619 || c === 4258) return 'wgs';
    return !code || c <= 0 ? null : fail(`Koordinatsystemet EPSG:${code} stöds inte. Använd SWEREF 99 TM eller WGS84.`);
  }

  function collector() {
    const out = [];
    let points = 0;
    Object.defineProperty(out, 'skipped', { value: 0, writable: true });
    // Returnerar en add(lines, name) per lager; lines = [[[x, y], ...], ...] eller null.
    const layer = crs => (raw, name) => {
      const lines = raw ? raw.filter(l => l.length > 1) : [];
      if (!lines.length) { out.skipped++; return; }
      if (!crs) {
        const [x, y] = lines[0][0];
        crs = x > 250000 && x < 950000 && y > 6000000 && y < 7800000 ? 'tm' : Math.abs(x) <= 180 && Math.abs(y) <= 90 ? 'wgs'
          : fail('Okänt koordinatsystem. Använd SWEREF 99 TM eller WGS84.');
      }
      if (crs === 'tm' && !window.Sweref) fail('Koordinatomräkningen (Sweref) är inte laddad.');
      if (out.length >= LIMITS.objects || (points += lines.reduce((n, l) => n + l.length, 0)) > LIMITS.points) {
        fail('Filen innehåller för många gränser. Välj ett mindre område.');
      }
      const done = [];
      for (const l of lines) {
        const line = [];
        for (const p of l) {
          const [lat, lon] = crs === 'tm' ? window.Sweref.toWgs(p[0], p[1]) : [p[1], p[0]];
          if (!(lat > 54 && lat < 70 && lon > 9 && lon < 26)) { out.skipped++; return; }
          line.push([Math.round(lat * 1e7) / 1e7, Math.round(lon * 1e7) / 1e7]);   // ca 1 cm
        }
        done.push(line);
      }
      out.push({ name, lines: done });
    };
    return { out, layer };
  }

  /* ---------- GeoJSON ---------- */
  function geoLines(g, depth = 0) {
    const c = g?.coordinates, isPoint = p => Array.isArray(p) && Number.isFinite(p[0]) && Number.isFinite(p[1]);
    const lines = g?.type === 'LineString' ? [c] : g?.type === 'Polygon' || g?.type === 'MultiLineString' ? c
      : g?.type === 'MultiPolygon' && Array.isArray(c) && c.every(Array.isArray) ? c.flat()
        : g?.type === 'GeometryCollection' && Array.isArray(g.geometries) && depth < 4 ? g.geometries.flatMap(x => geoLines(x, depth + 1) || []) : null;
    return Array.isArray(lines) && lines.every(l => Array.isArray(l) && l.every(isPoint)) ? lines : null;
  }

  function readGeoJson(text, layer) {
    let g;
    try { g = JSON.parse(text.replace(/^\uFEFF/, '')); } catch { fail('GeoJSON-filen är skadad.'); }
    const list = g.type === 'FeatureCollection' ? g.features : [g.type === 'Feature' ? g : { geometry: g }];
    if (!Array.isArray(list)) fail('GeoJSON-filen saknar objekt.');
    if (typeof g.name === 'string' && OTHER.test(norm(g.name))) fail('Filen innehåller inte fastighetsytor eller gränslinjer.');
    const crs = String(g.crs?.properties?.name || ''), code = /CRS84$/.test(crs) ? 4326 : /(\d+)$/.exec(crs)?.[1];
    if (crs && !code) fail('GeoJSON-filens koordinatsystem stöds inte. Använd SWEREF 99 TM eller WGS84.');
    const add = layer(crsOf(code));
    for (const f of list) add(geoLines(f?.geometry), designation(f?.properties || {}));
  }

  /* ---------- SQLite (endast läsning av tabeller) ---------- */
  function varint(u8, at) {
    let v = 0;
    for (let i = 0; i < 9; i++) {
      const b = u8[at + i];
      if (b === undefined) throw new RangeError('varint');
      if (i === 8) return [v * 256 + b, at + 9];
      v = v * 128 + (b & 127);
      if (b < 128) return [v, at + i + 1];
    }
  }

  async function openDb(file) {
    const head = new Uint8Array(await file.slice(0, 100).arrayBuffer()), h = view(head);
    const size = h.getUint16(16) === 1 ? 65536 : h.getUint16(16), usable = size - head[20];
    if (size < 512 || size & (size - 1) || usable < 480) fail('GeoPackage-filen är skadad.');
    const text = new TextDecoder(['utf-8', 'utf-8', 'utf-16le', 'utf-16be'][h.getUint32(56)] || 'utf-8');
    const pages = Math.floor(file.size / size), cache = new Map();
    let budget = file.size * 2;   // rader kan aldrig rymma mer än filen; stoppar korslänkade sidor

    async function page(n) {
      if (n < 1 || n > pages) fail('GeoPackage-filen är skadad eller ofullständig.');
      const at = (n - 1) * size, key = Math.floor(at / CHUNK);
      let c = cache.get(key);
      if (c) cache.delete(key);
      else {
        c = new Uint8Array(await file.slice(key * CHUNK, (key + 1) * CHUNK).arrayBuffer());
        if (cache.size >= CACHED) cache.delete(cache.keys().next().value);
      }
      cache.set(key, c);
      return c.subarray(at % CHUNK, at % CHUNK + usable);
    }

    async function payload(p, at, len) {
      if (len > LIMITS.row) fail('GeoPackage-filen innehåller ett för stort objekt.');
      if ((budget -= len) < 0) fail('GeoPackage-filen är skadad.');
      const max = usable - 35, min = Math.floor((usable - 12) * 32 / 255) - 23, k = min + (len - min) % (usable - 4);
      const local = len <= max ? len : k <= max ? k : min;
      if (at + local > p.length) fail('GeoPackage-filen är skadad.');
      if (local === len) return p.subarray(at, at + len);
      const out = new Uint8Array(len);
      out.set(p.subarray(at, at + local));
      let next = view(p).getUint32(at + local);
      for (let n = local; n < len;) {
        const o = await page(next), part = o.subarray(4, 4 + Math.min(len - n, usable - 4));
        out.set(part, n); n += part.length;
        next = view(o).getUint32(0);
      }
      return out;
    }

    // Avkodar bara de efterfrågade kolumnerna.
    function record(u8, rowid, cols) {
      const d = view(u8), row = { rowid };
      let [end, at] = varint(u8, 0), body = end;
      for (let i = 0; at < end; i++) {
        let type;
        [type, at] = varint(u8, at);
        const len = type >= 12 ? Math.floor((type - 12) / 2) : [0, 1, 2, 3, 4, 6, 8, 8, 0, 0, 0, 0][type];
        if (body + len > u8.length) fail('GeoPackage-filen är skadad.');
        if (cols.has(i)) {
          let v = null;
          if (type >= 12) { v = u8.subarray(body, body + len); if (type % 2) v = text.decode(v); }
          else if (type === 7) v = d.getFloat64(body);
          else if (type >= 8) v = type - 8;
          else if (type) { v = d.getInt8(body); for (let k = 1; k < len; k++) v = v * 256 + u8[body + k]; }
          row[cols.get(i)] = v;
        }
        body += len;
      }
      return row;
    }

    async function scan(root, cols, onRow) {
      const seen = new Set();
      const walk = async (n, depth) => {
        if (seen.has(n) || depth > 30) fail('GeoPackage-filen är skadad.');
        seen.add(n);
        const p = await page(n), d = view(p), h = n === 1 ? 100 : 0, type = p[h], cells = d.getUint16(h + 3);
        if (type !== 13 && type !== 5) fail('GeoPackage-filen är skadad eller har en tabelltyp som inte stöds.');
        for (let i = 0; i < cells; i++) {
          const at = d.getUint16(h + (type === 13 ? 8 : 12) + i * 2);
          if (type === 5) { await walk(d.getUint32(at), depth + 1); continue; }
          const [len, a] = varint(p, at), [rowid, b] = varint(p, a);
          onRow(record(await payload(p, b, len), rowid, cols));
        }
        if (type === 5) await walk(d.getUint32(h + 8), depth + 1);
      };
      await walk(root, 0);
    }

    const tables = new Map();
    await scan(1, new Map([[0, 'type'], [1, 'name'], [3, 'root'], [4, 'sql']]), r => {
      if (r.type === 'table' && r.root > 0) tables.set(String(r.name).toLowerCase(), r);
    });
    return {
      // want(kolumnnamn) avgör vilka kolumner som läses
      async rows(name, want, onRow) {
        const t = tables.get(String(name).toLowerCase());
        if (!t) return false;
        await scan(t.root, new Map(columns(String(t.sql)).map((c, i) => [i, c]).filter(([, c]) => want(c))), onRow);
        return true;
      }
    };
  }

  // Kolumnnamn i lagrad ordning ur CREATE TABLE.
  function columns(sql) {
    const out = [], token = /--[^\n]*|\/\*[^]*?\*\/|"(?:[^"]|"")*"|`(?:[^`]|``)*`|\[[^\]]*\]|'(?:[^']|'')*'|[(),]|[^\s(),"'`[]+/g;
    let depth = 0, first = false;
    for (const [t] of sql.matchAll(token)) {
      if (/^(--|\/\*)/.test(t)) continue;
      if (t === '(') { if (++depth === 1) first = true; continue; }
      if (t === ')') { if (--depth === 0) break; continue; }
      if (t === ',') { if (depth === 1) first = true; continue; }
      if (depth !== 1 || !first) continue;
      first = false;
      if (/^(constraint|primary|unique|check|foreign)$/i.test(t)) break;   // tabellvillkor kommer alltid sist
      const q = t[0];
      out.push((q === '[' ? t.slice(1, -1) : /["`']/.test(q) ? t.slice(1, -1).replaceAll(q + q, q) : t).toLowerCase());
    }
    return out;
  }

  /* ---------- GeoPackage ---------- */
  // GeoPackageBinary -> linjer, eller null för tom geometri, punkter och kurvor.
  function gpkgLines(u8) {
    if (!(u8 instanceof Uint8Array) || u8.length < 13 || u8[0] !== 0x47 || u8[1] !== 0x50) return null;
    const flags = u8[3], envelope = [0, 32, 48, 48, 64][(flags >> 1) & 7];
    if (envelope === undefined || flags & 0x30) return null;
    const d = view(u8), lines = [];
    let at = 8 + envelope;
    const geometry = depth => {
      const le = u8[at] === 1, raw = d.getUint32(at + 1, le), iso = raw & 0x1fffffff, type = iso % 1000, dim = Math.floor(iso / 1000);
      at += raw & 0x20000000 ? 9 : 5;
      const stride = 16 + (raw & 0x80000000 || dim === 1 || dim === 3 ? 8 : 0) + (raw & 0x40000000 || dim === 2 || dim === 3 ? 8 : 0);
      const count = min => {
        const n = d.getUint32(at, le); at += 4;
        if (n * min > u8.length - at) throw new RangeError('antal');
        return n;
      };
      const line = () => {
        const n = count(stride), l = new Array(n);
        for (let i = 0; i < n; i++, at += stride) l[i] = [d.getFloat64(at, le), d.getFloat64(at + 8, le)];
        lines.push(l);
      };
      if (type === 1) at += stride;
      else if (type === 2) line();
      else if (type === 3) for (let n = count(4); n > 0; n--) line();
      else if (type >= 4 && type <= 7 && depth < 4) { for (let n = count(5); n > 0; n--) if (!geometry(depth + 1)) return false; }
      else return false;
      return true;
    };
    return geometry(0) ? lines : null;
  }

  async function readGpkg(file, layer) {
    const db = await openDb(file), layers = [], codes = new Map();
    const has = await db.rows('gpkg_geometry_columns', c => /^(table_name|column_name|geometry_type_name|srs_id)$/.test(c), r => layers.push(r));
    if (!has) fail('Filen är inte en giltig GeoPackage.');
    await db.rows('gpkg_spatial_ref_sys', c => c === 'srs_id' || c === 'organization_coordsys_id',
      r => codes.set(r.srs_id ?? r.rowid, r.organization_coordsys_id));
    const use = layers.filter(l => wantedLayer(l.table_name) && !/POINT/i.test(l.geometry_type_name));
    if (!use.length) fail('Filen innehåller inget lager med fastighetsytor eller gränslinjer.');
    for (const l of use) {
      const geom = String(l.column_name).toLowerCase(), add = layer(crsOf(codes.get(l.srs_id) ?? l.srs_id));
      const found = await db.rows(l.table_name, c => c === geom || USED.some(re => re.test(norm(c))), r => {
        const g = r[geom];
        delete r[geom];
        add(gpkgLines(g), designation(r));
      });
      if (!found) fail('GeoPackage-filen är skadad: ett lager saknas.');
    }
  }

  async function read(file) {
    try {
      if (!file || typeof file.slice !== 'function') fail('Välj en fil med fastighetsindelning.');
      if (!file.size) fail('Filen är tom.');
      const { out, layer } = collector();
      const start = new TextDecoder('utf-8', { ignoreBOM: true }).decode(await file.slice(0, 1024).arrayBuffer());
      const limit = max => { if (file.size > max) fail(`Filen är för stor (högst ${max / MB} MB). Välj ett mindre område.`); };
      if (start.startsWith('SQLite format 3\0')) { limit(LIMITS.gpkg); await readGpkg(file, layer); }
      else if (/^\uFEFF?\s*\{/.test(start)) { limit(LIMITS.geojson); readGeoJson(new TextDecoder().decode(await file.arrayBuffer()), layer); }
      else if (start.startsWith('PK')) fail('Packa upp ZIP-filen först och välj .gpkg eller .geojson.');
      else fail('Filtypen stöds inte. Välj .gpkg eller .geojson.');
      if (!out.length) fail('Inga fastighetsgränser med giltigt läge i Sverige hittades i filen.');
      return out;
    } catch (e) {
      if (e instanceof ParcelError) throw e;
      throw new ParcelError('Filen är skadad eller kunde inte läsas.', { cause: e });
    }
  }

  window.ParcelReader = { read, LIMITS };
})();
