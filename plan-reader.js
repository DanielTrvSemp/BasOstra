/* Läser en lokal Excel-fil (.xlsx).
   await PlanReader.read(file) -> [{ name, rows: [{ row, hidden, cells: { A: '26.00' }, links: { O: 'https://...' } }] }]
   Alla cellvärden är text. Tomma celler och rader utelämnas; dolda och filtrerade rader är med (hidden: true).
   Formler körs aldrig, det värde Excel sparade används. Länkar läses bara (http/https) och följs aldrig.
   Fel kastas som Error med svensk text. */
(function () {
  'use strict';
  const MB = 1048576;
  const LIMITS = Object.freeze({ file: 50 * MB, unpacked: 200 * MB, entries: 5000, cells: 2000000, linkCells: 2000000 });
  const MAX_ROW = 1048576, MAX_COL = 16384;
  const CRC = new Uint32Array(256).map((_, i) => { for (let k = 0; k < 8; k++) i = i & 1 ? (i >>> 1) ^ 0xEDB88320 : i >>> 1; return i; });

  class PlanError extends Error {}
  const fail = text => { throw new PlanError(text); };
  const broken = () => fail('Excel-filen är skadad.');
  const view = u8 => new DataView(u8.buffer, u8.byteOffset, u8.byteLength);

  /* ---------- ZIP ---------- */
  function zipEntries(u8) {
    const d = view(u8), out = new Map();
    let p = u8.length - 22;
    const stop = Math.max(0, p - 65535);
    while (p >= stop && !(d.getUint32(p, true) === 0x06054b50 && p + 22 + d.getUint16(p + 20, true) <= u8.length)) p--;
    if (p < stop) fail('Excel-filen är skadad eller ofullständig.');
    const count = d.getUint16(p + 10, true);
    let at = d.getUint32(p + 16, true);
    if (count === 0xffff || at === 0xffffffff) fail('Excel-filen är sparad som ZIP64, vilket inte stöds.');
    if (count > LIMITS.entries) fail('Excel-filen innehåller för många delar.');
    for (let i = 0; i < count; i++) {
      if (d.getUint32(at, true) !== 0x02014b50) broken();
      const n = d.getUint16(at + 28, true), key = new TextDecoder().decode(u8.subarray(at + 46, at + 46 + n)).replace(/\\/g, '/').toLowerCase();
      if (!out.has(key)) out.set(key, {
        flags: d.getUint16(at + 8, true), method: d.getUint16(at + 10, true), crc: d.getUint32(at + 16, true),
        packed: d.getUint32(at + 20, true), size: d.getUint32(at + 24, true), at: d.getUint32(at + 42, true)
      });
      at += 46 + n + d.getUint16(at + 30, true) + d.getUint16(at + 32, true);
    }
    return out;
  }

  async function unpack(u8, e, budget) {
    if (e.flags & 1) fail('Excel-filen är lösenordsskyddad.');
    if (e.method !== 0 && e.method !== 8) fail('Excel-filen använder en komprimering som inte stöds.');
    if ((budget.left -= e.size) < 0) fail('Excel-filen blir för stor när den packas upp.');
    const d = view(u8);
    if (d.getUint32(e.at, true) !== 0x04034b50) broken();
    const from = e.at + 30 + d.getUint16(e.at + 26, true) + d.getUint16(e.at + 28, true), raw = u8.subarray(from, from + e.packed);
    if (raw.length !== e.packed || (e.method === 0 && e.size !== e.packed)) broken();
    let out = raw;
    if (e.method === 8) {
      let stream;
      try { stream = new DecompressionStream('deflate-raw'); } catch { fail('Webbläsaren kan inte packa upp Excel-filer. Uppdatera den.'); }
      const reader = new Blob([raw]).stream().pipeThrough(stream).getReader();
      out = new Uint8Array(e.size);
      let n = 0;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        // Lita inte på den angivna storleken: avbryt så fort mer data än utlovat kommer.
        if (n + value.length > e.size) { reader.cancel().catch(() => {}); broken(); }
        out.set(value, n); n += value.length;
      }
      if (n !== e.size) broken();
    }
    let c = 0xffffffff;
    for (let i = 0; i < out.length; i++) c = CRC[(c ^ out[i]) & 255] ^ (c >>> 8);
    if (((c ^ 0xffffffff) >>> 0) !== e.crc) broken();
    return out;
  }

  /* ---------- XML ---------- */
  const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
  const unescape = s => !s.includes('&') ? s : s.replace(/&(?:#x([0-9a-f]{1,6})|#(\d{1,7})|(amp|lt|gt|quot|apos));/gi, (all, hex, dec, name) => {
    if (name) return ENTITIES[name] ?? all;
    const n = hex ? parseInt(hex, 16) : Number(dec);
    return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : all;
  });
  const local = s => s.slice(s.indexOf(':') + 1);

  function attributes(raw) {
    const out = Object.create(null);
    if (raw.length > 100000) broken();
    for (const m of raw.matchAll(/([^\s=]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) {
      // Prefixet på r:id varierar mellan program; ":id" betyder valfritt prefix.
      const key = m[1].endsWith(':id') ? ':id' : m[1];
      if (!key.startsWith('xmlns')) out[key] = unescape(m[2] ?? m[3]);
    }
    return out;
  }

  // Händelsestyrd läsning på lokala namn, så att valfritt namnrymdsprefix fungerar. DTD avvisas.
  function parse(bytes, { open, close, text }) {
    const s = new TextDecoder(bytes[0] === 0xff && bytes[1] === 0xfe ? 'utf-16le' : bytes[0] === 0xfe && bytes[1] === 0xff ? 'utf-16be' : 'utf-8').decode(bytes);
    const stack = [];
    const until = (mark, from) => { const i = s.indexOf(mark, from); return i < 0 ? broken() : i; };
    for (let p = 0; p < s.length;) {
      const lt = s.indexOf('<', p), end = lt < 0 ? s.length : lt;
      if (end > p && text && stack.length) text(unescape(s.slice(p, end)), stack[stack.length - 1]);
      if (lt < 0) break;
      if (s.startsWith('<!--', lt)) { p = until('-->', lt + 4) + 3; continue; }
      if (s.startsWith('<?', lt)) { p = until('?>', lt) + 2; continue; }
      if (s.startsWith('<![CDATA[', lt)) {
        p = until(']]>', lt) + 3;
        if (text && stack.length) text(s.slice(lt + 9, p - 3), stack[stack.length - 1]);
        continue;
      }
      if (s[lt + 1] === '!') broken();
      let gt = lt + 1;
      for (let c; (c = s[gt]) !== '>'; gt++) {
        if (c === undefined) broken();
        if (c === '"' || c === "'") gt = until(c, gt + 1);
      }
      p = gt + 1;
      if (s[lt + 1] === '/') {
        const name = local(s.slice(lt + 2, gt).trim());
        if (stack.pop() !== name) broken();
        close?.(name);
        continue;
      }
      const empty = s[gt - 1] === '/', body = s.slice(lt + 1, empty ? gt - 1 : gt), cut = body.search(/\s/);
      const name = local(cut < 0 ? body : body.slice(0, cut));
      stack.push(name);
      if (stack.length > 200) broken();
      open?.(name, () => attributes(cut < 0 ? '' : body.slice(cut)));
      if (empty) { stack.pop(); close?.(name); }
    }
    if (stack.length) broken();
  }

  /* ---------- Excel ---------- */
  // _x000D_ är Excels sätt att skriva styrtecken.
  const clean = s => s.replace(/_x([0-9a-f]{4})_/gi, (_, h) => String.fromCharCode(parseInt(h, 16))).replace(/\r\n?/g, '\n');
  const flag = v => v === '1' || v === 'true';

  function cellRef(ref) {
    const m = /^\$?([A-Z]{1,3})\$?([1-9]\d{0,6})$/i.exec(ref || '');
    if (!m) return broken();
    const col = [...m[1].toUpperCase()].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0), row = Number(m[2]);
    return col > MAX_COL || row > MAX_ROW ? broken() : { col, row };
  }
  function letters(col) {
    let s = '';
    for (; col > 0; col = Math.floor((col - 1) / 26)) s = String.fromCharCode(65 + (col - 1) % 26) + s;
    return s;
  }

  function resolve(base, target) {
    const parts = target.startsWith('/') ? [] : base.split('/').slice(0, -1);
    for (const x of target.split('/')) if (x === '..') parts.pop(); else if (x && x !== '.') parts.push(x);
    return parts.join('/').toLowerCase();
  }

  function readShared(bytes) {
    const out = [];
    let s = '', phonetic = 0;
    parse(bytes, {
      open(n) { if (n === 'si') s = ''; else if (n === 'rPh') phonetic++; },
      text(t, top) { if (top === 't' && !phonetic) s += t; },
      close(n) { if (n === 'si') out.push(clean(s)); else if (n === 'rPh') phonetic--; }
    });
    return out;
  }

  // Talformat av typen 0.00 eller 000 per cellstil, så att 26 visas som "26.00".
  function readStyles(bytes) {
    const codes = new Map([['1', '0'], ['2', '0.00']]), out = [];
    let inXfs = false;
    parse(bytes, {
      open(n, attr) {
        if (n === 'cellXfs') inXfs = true;
        else if (n === 'numFmt') { const a = attr(); codes.set(a.numFmtId, a.formatCode || ''); }
        else if (n === 'xf' && inXfs) {
          const m = /^(0+)(?:\.(0+))?$/.exec((codes.get(attr().numFmtId) || '').split(';')[0].replace(/_./g, ''));
          out.push(m && { whole: m[1].length, decimals: Math.min(m[2]?.length || 0, 15) });
        }
      },
      close(n) { if (n === 'cellXfs') inXfs = false; }
    });
    return out;
  }

  function number(v, format) {
    const n = Number(v);
    if (!v.trim() || !Number.isFinite(n)) return v.trim();
    const plain = String(Number(n.toPrecision(15)));   // som Excel: 15 siffror
    // Formatera bara när inga decimaler går förlorade.
    if (!format || Math.abs(n) >= 1e15 || Number(n.toFixed(format.decimals)) !== Number(plain)) return plain;
    const [whole, decimals] = Math.abs(n).toFixed(format.decimals).split('.');
    return (n < 0 ? '-' : '') + whole.padStart(format.whole, '0') + (decimals ? '.' + decimals : '');
  }

  function webLink(target, location) {
    let url;
    try { url = new URL(target); } catch { return null; }
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
    const s = /[\s\u0000-\u001f]/.test(target) ? url.href : target;
    return location && !s.includes('#') ? `${s}#${location}` : s;
  }

  function readSheet(bytes, rels, shared, styles, budget) {
    const rows = new Map(), links = [];
    let inData = false, row = null, lastRow = 0, lastCol = 0, cell = null, phonetic = 0;
    const rowAt = r => { if (!rows.has(r)) rows.set(r, { row: r, hidden: false, cells: {}, links: {} }); return rows.get(r); };
    parse(bytes, {
      open(n, attr) {
        if (n === 'sheetData') inData = true;
        else if (n === 'hyperlink') links.push(attr());
        else if (!inData) return;
        else if (n === 'row') {
          const a = attr(), r = a.r === undefined ? lastRow + 1 : Number(a.r);
          if (!Number.isInteger(r) || r < 1 || r > MAX_ROW) broken();
          row = rowAt(lastRow = r); lastCol = 0;
          if (flag(a.hidden) || (a.ht !== undefined && Number(a.ht) === 0)) row.hidden = true;
        } else if (n === 'c' && row) {
          const a = attr(), col = a.r === undefined ? lastCol + 1 : cellRef(a.r).col;
          if (col > MAX_COL) broken();
          if (--budget.cells < 0) fail('Excel-filen innehåller för många celler.');
          cell = { col: lastCol = col, type: a.t || 'n', style: a.s, v: '', inline: '' };
        } else if (n === 'rPh') phonetic++;
      },
      text(t, top) {
        if (!cell) return;
        if (top === 'v') cell.v += t;
        else if (top === 't' && !phonetic) cell.inline += t;
      },
      close(n) {
        if (n === 'sheetData') inData = false;
        else if (n === 'rPh' && phonetic) phonetic--;
        else if (n === 'row') row = null;
        else if (n === 'c' && cell) {
          const { type, v } = cell;
          let s;
          if (type === 's') s = v.trim() ? shared[Number(v)] ?? broken() : '';
          else if (type === 'inlineStr') s = clean(cell.inline);
          else if (type === 'str') s = clean(v);
          else if (type === 'b') s = v.trim() ? (flag(v.trim()) ? 'TRUE' : 'FALSE') : '';
          else if (type === 'n') s = number(v, styles[Number(cell.style || 0)]);
          else s = v.trim();   // felvärden (#N/A) och ISO-datum
          if (s !== '' && row) row.cells[letters(cell.col)] = s;
          cell = null;
        }
      }
    });
    let last = 0;
    for (const r of rows.keys()) last = Math.max(last, r);
    for (const l of links) {
      const url = rels.get(l[':id'])?.external && webLink(rels.get(l[':id']).target, l.location);
      if (!url) continue;
      const [from, to = from] = String(l.ref || '').split(':').map(cellRef);
      rowAt(from.row).links[letters(from.col)] = url;
      // I ett område får alla ifyllda celler länken.
      for (let r = from.row; r <= Math.min(to.row, last); r++) {
        if (--budget.linkCells < 0) fail('Excel-filen innehåller för många länkar.');
        const x = rows.get(r);
        if (x && (from.col !== to.col || from.row !== to.row)) for (const k of Object.keys(x.cells)) {
          if (--budget.linkCells < 0) fail('Excel-filen innehåller för många länkar.');
          const c = cellRef(k + '1').col;
          if (c >= from.col && c <= to.col) x.links[k] = url;
        }
      }
    }
    return [...rows.values()].filter(r => Object.keys(r.cells).length || Object.keys(r.links).length).sort((a, b) => a.row - b.row);
  }

  async function readBook(u8) {
    const entries = zipEntries(u8), budget = { left: LIMITS.unpacked, cells: LIMITS.cells, linkCells: LIMITS.linkCells };
    const part = async path => entries.has(path) ? unpack(u8, entries.get(path), budget) : null;
    const relations = async path => {
      const out = new Map(), bytes = await part(path.replace(/([^/]*)$/, '_rels/$1.rels'));
      if (bytes) parse(bytes, {
        open(n, attr) {
          if (n !== 'Relationship') return;
          const a = attr(), external = a.TargetMode === 'External', target = a.Target || '';
          out.set(a.Id, { external, target, type: (a.Type || '').split('/').pop(), path: external ? '' : resolve(path, target) });
        }
      });
      return out;
    };
    const ofType = (rels, type) => [...rels.values()].find(r => r.type === type && !r.external)?.path;

    const book = ofType(await relations(''), 'officeDocument') || 'xl/workbook.xml', bytes = await part(book);
    if (!bytes) fail('Filen är inte en Excel-arbetsbok (.xlsx).');
    const rels = await relations(book), sheets = [];
    parse(bytes, { open(n, attr) { if (n === 'sheet') sheets.push(attr()); } });
    if (!sheets.length) fail('Excel-filen har inga blad eller är i ett format som inte stöds.');
    const strings = await part(ofType(rels, 'sharedStrings')), styles = await part(ofType(rels, 'styles'));
    const shared = strings ? readShared(strings) : [], formats = styles ? readStyles(styles) : [];
    const out = [];
    for (const s of sheets) {
      const rel = rels.get(s[':id']);
      if (!rel) broken();
      if (rel.type !== 'worksheet') continue;   // diagramblad har inga celler
      const data = await part(rel.path);
      if (!data) fail(`Bladet ${s.name || ''} saknas i Excel-filen.`);
      out.push({ name: s.name || '', rows: readSheet(data, await relations(rel.path), shared, formats, budget) });
    }
    return out;
  }

  async function read(file) {
    try {
      if (!file || typeof file.arrayBuffer !== 'function') fail('Välj en Excel-fil (.xlsx).');
      if (!file.size) fail('Filen är tom.');
      if (file.size > LIMITS.file) fail(`Filen är för stor (högst ${LIMITS.file / MB} MB).`);
      const u8 = new Uint8Array(await file.arrayBuffer()), magic = u8.length >= 4 ? view(u8).getUint32(0) : 0;
      if (magic === 0xd0cf11e0) fail('Filen är lösenordsskyddad eller i gammalt Excel-format. Spara den som vanlig .xlsx.');
      if (magic !== 0x504b0304) fail('Filtypen stöds inte. Välj en Excel-fil (.xlsx).');
      return await readBook(u8);
    } catch (e) {
      if (e instanceof PlanError) throw e;
      throw new PlanError('Filen är skadad eller kunde inte läsas.', { cause: e });
    }
  }

  window.PlanReader = { read, LIMITS };
})();
