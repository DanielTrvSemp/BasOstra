/* Kör: node tests/culvert-reader.cjs  (endast syntetiska data) */
'use strict';
const assert = require('node:assert/strict');
const zlib = require('node:zlib');
global.window = {};
require('../sweref.js');
require('../culvert-reader.js');
const { read, LIMITS } = window.CulvertReader;

const TM = 'PROJCS["SWEREF99_TM",GEOGCS["GCS_SWEREF99",DATUM["D_SWEREF99"]]]';
const WGS = 'GEOGCS["GCS_WGS_1984",DATUM["D_WGS_1984"]]';
const A = [59.4, 13.5], B = [59.4001, 13.5002];
const tm = p => window.Sweref.toSweref(...p), deg = p => [p[1], p[0]];

// null = tom geometri, [x,y] = punkt, [[[x,y],...],...] = linjedelar
function shp(type, shapes) {
  const recs = shapes.map((s, i) => {
    let b;
    if (!s) b = Buffer.alloc(4);
    else if (type % 10 === 1) {
      b = Buffer.alloc(type === 11 ? 36 : 20); b.writeInt32LE(type); b.writeDoubleLE(s[0], 4); b.writeDoubleLE(s[1], 12);
    } else {
      const pts = s.flat(); let n = 0;
      b = Buffer.alloc(44 + s.length * 4 + pts.length * 16);
      b.writeInt32LE(type); b.writeInt32LE(s.length, 36); b.writeInt32LE(pts.length, 40);
      s.forEach((part, k) => { b.writeInt32LE(n, 44 + k * 4); n += part.length; });
      pts.forEach((p, k) => { const o = 44 + s.length * 4 + k * 16; b.writeDoubleLE(p[0], o); b.writeDoubleLE(p[1], o + 8); });
    }
    const h = Buffer.alloc(8); h.writeInt32BE(i + 1); h.writeInt32BE(b.length / 2, 4);
    return Buffer.concat([h, b]);
  });
  const h = Buffer.alloc(100), body = Buffer.concat(recs);
  h.writeInt32BE(9994); h.writeInt32BE((100 + body.length) / 2, 24); h.writeInt32LE(1000, 28); h.writeInt32LE(type, 32);
  return Buffer.concat([h, body]);
}
function dbf(names, rows, enc = 'utf8', deleted = []) {
  const W = 20, h = Buffer.alloc(33 + names.length * 32);
  h[0] = 3; h.writeUInt32LE(rows.length, 4); h.writeUInt16LE(h.length, 8); h.writeUInt16LE(1 + W * names.length, 10);
  names.forEach((n, i) => { h.write(n + '\0', 32 + i * 32, 'latin1'); h.write('C', 43 + i * 32); h[48 + i * 32] = W; });
  h[h.length - 1] = 13;
  return Buffer.concat([h, ...rows.map((r, i) => {
    const b = Buffer.alloc(1 + W * names.length, ' ');
    if (deleted.includes(i)) b[0] = 42;
    r.forEach((v, k) => Buffer.from(v, enc).copy(b, 1 + k * W));
    return b;
  })]);
}
function zip(files, { store = false, patch } = {}) {
  const local = [], central = []; let at = 0;
  for (const [name, data] of Object.entries(files)) {
    const raw = Buffer.from(data), n = Buffer.from(name);
    const e = { flags: 0, method: store ? 0 : 8, crc: zlib.crc32(raw), size: raw.length, body: store ? raw : zlib.deflateRawSync(raw) };
    if (patch) patch(e, name);
    const l = Buffer.alloc(30), c = Buffer.alloc(46);
    l.writeUInt32LE(0x04034b50); l.writeUInt16LE(e.method, 8); l.writeUInt16LE(n.length, 26);
    c.writeUInt32LE(0x02014b50); c.writeUInt16LE(e.flags, 8); c.writeUInt16LE(e.method, 10); c.writeUInt32LE(e.crc, 16);
    c.writeUInt32LE(e.body.length, 20); c.writeUInt32LE(e.size, 24); c.writeUInt16LE(n.length, 28); c.writeUInt32LE(at, 42);
    local.push(l, n, e.body); central.push(c, n); at += 30 + n.length + e.body.length;
  }
  const cd = Buffer.concat(central), end = Buffer.alloc(22), count = Object.keys(files).length;
  end.writeUInt32LE(0x06054b50); end.writeUInt16LE(count, 8); end.writeUInt16LE(count, 10);
  end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(at, 16);
  return Buffer.concat([...local, cd, end]);
}
const load = data => read(new Blob([data]));
const json = o => load(JSON.stringify(o));
const near = (r, a, b) => {
  assert.ok(Math.abs(r.lat - a[0]) < 1e-6 && Math.abs(r.lon - a[1]) < 1e-6, 'startläge');
  if (b) assert.ok(Math.abs(r.endLat - b[0]) < 1e-6 && Math.abs(r.endLon - b[1]) < 1e-6, 'slutläge');
  else assert.deepEqual([r.endLat, r.endLon], [null, null]);
};
const point = (...p) => shp(1, p);

const tests = {
  async 'ZIP med linjer i SWEREF 99 TM, deflate och STORE'() {
    for (const store of [false, true]) {
      const r = await load(zip({
        'x/Vagtrumma.SHP': shp(3, [[[tm(A), tm([59.40005, 13.5]), tm(B)]]]),
        'x/Vagtrumma.dbf': dbf(['TRUMMA_ID', 'NAMN'], [['T1', 'Bäcken']]), 'x/Vagtrumma.prj': TM
      }, { store }));
      assert.equal(r.length, 1); near(r[0], A, B);
      assert.deepEqual(Object.keys(r[0]), ['lat', 'lon', 'endLat', 'endLon', 'id', 'name']);
      assert.deepEqual([r[0].id, r[0].name], ['T1', 'Bäcken']);
    }
  },
  async 'punkter i WGS84, Z-geometri och DBF i windows-1252'() {
    const r = await load(zip({ 'a.shp': shp(11, [deg(A)]), 'a.dbf': dbf(['ID', 'NAMN'], [['7', 'Åsen']], 'latin1'), 'a.prj': WGS }));
    near(r[0], A); assert.deepEqual([r[0].id, r[0].name], ['7', 'Åsen']);
  },
  async 'ren shp utan prj: koordinatsystem ur värdena, stabilt id'() {
    near((await load(point(tm(A))))[0], A);
    const r = await load(point(deg(A), deg(A)));
    near(r[0], A); assert.deepEqual(r.map(x => x.id), ['59.400000,13.500000', '59.400000,13.500000-2']);
  },
  async 'tomma och raderade poster behåller kopplingen till DBF'() {
    const r = await load(zip({ 'a.shp': point(null, deg(A), deg(B)), 'a.dbf': dbf(['ID'], [['1'], ['2'], ['3']], 'utf8', [1]) }));
    assert.deepEqual(r.map(x => x.id), ['3']); assert.equal(r.skipped, 1);
  },
  async 'flerdelad linje blir en trumma per del med unika id'() {
    const r = await load(zip({ 'a.shp': shp(3, [[[deg(A), deg(B)], [deg(B), deg(A)]]]), 'a.dbf': dbf(['ID'], [['9']]) }));
    assert.deepEqual(r.map(x => x.id), ['9', '9-2']); near(r[1], B, A);
  },
  async 'flera lager: bara trummor läses'() {
    const r = await load(zip({ 'Vagbredd.shp': point(deg(B)), 'Vagtrumma.shp': point(deg(A)), '__MACOSX/._Vagtrumma.shp': 'x' }));
    assert.equal(r.length, 1); near(r[0], A);
    await assert.rejects(load(zip({ 'a.shp': point(deg(A)), 'b.shp': point(deg(A)) })), /flera lager/);
  },
  async 'GeoJSON Point och LineString'() {
    const f = (type, coordinates, properties, id) => ({ type: 'Feature', id, properties, geometry: { type, coordinates } });
    const r = await json({ type: 'FeatureCollection', features: [
      f('Point', deg(A), { namn: 'P' }, 0), f('LineString', [deg(A), deg(B)], { trumma_id: 5 }), f('Polygon', [], null), f('Point', [0, 0], {})] });
    near(r[0], A); near(r[1], A, B);
    assert.deepEqual(r.map(x => [x.id, x.name]), [['0', 'P'], ['5', 'Vägtrumma']]); assert.equal(r.skipped, 2);
    near((await load('\uFEFF' + JSON.stringify({ type: 'Point', coordinates: deg(A) })))[0], A);
    near((await json({ ...f('Point', tm(A), {}), crs: { type: 'name', properties: { name: 'urn:ogc:def:crs:EPSG::3006' } } }))[0], A);
  },
  async 'fel koordinatsystem och läge avvisas'() {
    await assert.rejects(load(zip({ 'a.shp': point([150000, 6600000]), 'a.prj': 'PROJCS["SWEREF99_13_30"]' })), /SWEREF99_13_30 stöds inte/);
    await assert.rejects(load(point([1400000, 6600000])), /Okänt koordinatsystem/);
    await assert.rejects(load(point(A)), /Inga vägtrummor/);
    await assert.rejects(json({ type: 'Point', coordinates: [1, 2], crs: { properties: { name: 'EPSG:3857' } } }), /stöds inte/);
  },
  async 'skadade filer ger svenska fel'() {
    const files = { 'a.shp': point(deg(A)) }, ok = zip(files), s = point(deg(A)), bad = Buffer.from(s);
    bad.writeInt32BE(9999, 104);
    const cases = [
      [null, /Välj en fil/], [new Blob([]), /tom/], ['hej', /stöds inte/], ['{', /GeoJSON-filen är skadad/],
      [ok.subarray(0, -30), /skadad/], [zip({ 'a.txt': 'x' }), /ingen Shape-fil/],
      [zip(files, { patch: e => { e.crc ^= 1; e.crc >>>= 0; } }), /kontrollsumman/],
      [zip(files, { patch: e => { e.flags = 1; } }), /lösenord/], [zip(files, { patch: e => { e.method = 12; } }), /komprimering/],
      [zip(files, { patch: e => { e.body = Buffer.from([255, 255, 255]); } }), /kunde inte läsas/],
      [s.subarray(0, -4), /ofullständig/], [bad, /skadad/], [shp(5, []), /punkter eller linjer/]
    ];
    for (const [data, re] of cases) await assert.rejects(data && !(data instanceof Blob) ? load(data) : read(data), re);
  },
  async 'gränser för storlek, uppackning och antal'() {
    await assert.rejects(read({ size: LIMITS.file + 1, arrayBuffer() { assert.fail('ska inte läsas'); } }), /för stor/);
    await assert.rejects(load(zip({ 'a.shp': point(deg(A)) }, { patch: e => { e.size = LIMITS.unpacked + 1; } })), /för stor när den packas upp/);
    await assert.rejects(load(zip({ 'a.shp': Buffer.alloc(5e6) }, { patch: e => { e.size = 200; } })), /fel uppackad storlek/);
    await assert.rejects(load(zip(Object.fromEntries(Array.from({ length: LIMITS.entries + 1 }, (_, i) => [i + '.txt', ''])))), /för många filer/);
    await assert.rejects(json({ type: 'FeatureCollection', features: Array(LIMITS.objects + 1).fill(0) }), /för många objekt/);
  },
  async 'många trummor med samma id går snabbt'() {
    const n = 50000, r = await json({ type: 'FeatureCollection', features: Array(n).fill({ type: 'Feature', id: 'x', geometry: { type: 'Point', coordinates: deg(A) } }) });
    assert.equal(new Set(r.map(x => x.id)).size, n);
  }
};

(async () => {
  for (const [name, run] of Object.entries(tests)) {
    try { await run(); console.log('OK  ' + name); }
    catch (e) { console.error('FEL ' + name + '\n', e); process.exitCode = 1; }
  }
})();
