/* Kör: node tests/parcel-reader.cjs  (endast syntetiska data; GeoPackage skapas med Nodes inbyggda SQLite) */
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
global.window = {};
require('../sweref.js');
require('../parcel-reader.js');
const { read, LIMITS } = window.ParcelReader;

const square = (lat, lon, d = 0.001) => [[lat, lon], [lat, lon + d], [lat + d, lon + d], [lat, lon]];
const tm = l => l.map(p => window.Sweref.toSweref(...p)), deg = l => l.map(([a, b]) => [b, a]);
const A = square(59.4, 13.5), HOLE = square(59.4002, 13.5005, 0.0001), B = square(59.5, 13.6);

/* WKB: dim 0 = XY, 1 = Z, 2 = M, 3 = ZM */
function wkb(type, body, { le = true, dim = 0 } = {}) {
  const u32 = v => { const b = Buffer.alloc(4); le ? b.writeUInt32LE(v) : b.writeUInt32BE(v); return b; };
  const line = l => Buffer.concat([u32(l.length), ...l.map(p => {
    const b = Buffer.alloc(16 + [0, 8, 8, 16][dim]);
    p.forEach((v, i) => (le ? b.writeDoubleLE(v, i * 8) : b.writeDoubleBE(v, i * 8)));
    return b;
  })]);
  const rings = r => [u32(r.length), ...r.map(line)];
  const sub = t => [u32(body.length), ...body.map(x => wkb(t, x, { le, dim }))];
  const parts = { 1: () => [line([body]).subarray(4)], 2: () => [line(body)], 3: () => rings(body), 5: () => sub(2), 6: () => sub(3), 10: () => rings(body) }[type]();
  return Buffer.concat([Buffer.from([le ? 1 : 0]), u32(type + dim * 1000), ...parts]);
}
function gp(body, { envelope = 1, srs = 3006 } = {}) {
  const h = Buffer.alloc(8 + [0, 32, 48, 48, 64][envelope]);
  h.write('GP'); h[3] = 1 | envelope << 1; h.writeInt32LE(srs, 4);
  return Buffer.concat([h, body]);
}
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'parcel-'));
let serial = 0;
/* layers: { tabell: { type, srs, cols: 'sql', rows: [[...]] } } */
function gpkg(layers, { pragma = '', srs = [[3006, 'EPSG', 3006], [4326, 'EPSG', 4326], [3008, 'EPSG', 3008]], after = '' } = {}) {
  const f = path.join(dir, ++serial + '.gpkg'), db = new DatabaseSync(f);
  db.exec(`${pragma};
    CREATE TABLE gpkg_spatial_ref_sys (srs_name TEXT NOT NULL, srs_id INTEGER NOT NULL PRIMARY KEY, organization TEXT NOT NULL, organization_coordsys_id INTEGER NOT NULL);
    CREATE TABLE gpkg_geometry_columns (table_name TEXT NOT NULL, column_name TEXT NOT NULL, geometry_type_name TEXT NOT NULL, srs_id INTEGER NOT NULL, z TINYINT, m TINYINT,
      CONSTRAINT pk_geom_cols PRIMARY KEY (table_name, column_name)); BEGIN`);
  for (const s of srs) db.prepare('INSERT INTO gpkg_spatial_ref_sys VALUES (?,?,?,?)').run('x', ...s);
  for (const [name, l] of Object.entries(layers)) {
    db.exec(`CREATE TABLE "${name}" (${l.cols})`);
    db.prepare('INSERT INTO gpkg_geometry_columns VALUES (?,?,?,?,0,0)').run(name, l.geom || 'geom', l.type || 'POLYGON', l.srs ?? 3006);
    if (l.rows.length) {
      const st = db.prepare(`INSERT INTO "${name}" VALUES (${l.rows[0].map(() => '?').join()})`);
      for (const r of l.rows) st.run(...r);
    }
  }
  db.exec('COMMIT;' + after); db.close();
  return fs.readFileSync(f);
}
const YTA = 'id INTEGER PRIMARY KEY, geom BLOB, trakt TEXT, block TEXT, enhet INTEGER';
const load = data => read(new Blob([data])), json = o => load(JSON.stringify(o));
const poly = (rings, o) => gp(wkb(3, rings.map(tm), o));
const near = (line, want) => {
  assert.equal(line.length, want.length);
  line.forEach((p, i) => assert.ok(Math.abs(p[0] - want[i][0]) < 2e-7 && Math.abs(p[1] - want[i][1]) < 2e-7, `${p} != ${want[i]}`));
};
const feature = (type, coordinates, properties = {}) => ({ type: 'Feature', properties, geometry: { type, coordinates } });
const collection = (features, more) => ({ type: 'FeatureCollection', features, ...more });

const tests = {
  async 'GeoPackage: yta med hål och beteckning, andra tabeller ignoreras'() {
    const r = await load(gpkg({
      registerenhetsomradesyta: { cols: YTA, rows: [[1, poly([A, HOLE]), 'BERGA', '2', 3], [2, poly([B]), 'KVARNEN', '*', 4]] },
      registerenhetsomradestext: { cols: YTA, rows: [[1, poly([B]), 'FEL', '1', 1]] },
      lagfart: { cols: 'geom BLOB, agare TEXT', rows: [[poly([B]), 'HEMLIG PERSON']] }
    }));
    assert.deepEqual(r.map(x => x.name), ['BERGA 2:3', 'KVARNEN 4']);
    assert.deepEqual(Object.keys(r[0]), ['name', 'lines']);
    assert.equal(r[0].lines.length, 2); near(r[0].lines[0], A); near(r[0].lines[1], HOLE); near(r[1].lines[0], B);
    assert.ok(!JSON.stringify(r).includes('HEMLIG'));
  },
  async 'GeoPackage: multipolygon, gränslinjer, Z/M, big endian och alla envelopes'() {
    const z = l => tm(l).map(p => [...p, 7]), zm = l => tm(l).map(p => [...p, 7, 8]);
    const r = await load(gpkg({
      registerenhet_yta: { type: 'GEOMETRY', cols: 'geom BLOB', rows: [
        [gp(wkb(6, [[tm(A), tm(HOLE)], [tm(B)]], { le: false }), { envelope: 0 })], [gp(wkb(3, [z(A)], { dim: 1 }), { envelope: 2 })], [gp(wkb(3, [zm(B)], { dim: 3 }), { envelope: 4 })]] },
      registerenhetsomradeslinje: { type: 'LINESTRING', cols: 'geom BLOB', rows: [[gp(wkb(2, z(A), { dim: 2 }), { envelope: 3 })], [gp(wkb(5, [tm(A), tm(B)]))]] }
    }));
    assert.deepEqual(r.map(x => x.lines.length), [3, 1, 1, 1, 2]);
    near(r[0].lines[2], B); near(r[1].lines[0], A); near(r[2].lines[0], B); near(r[3].lines[0], A); near(r[4].lines[1], B);
    assert.ok(r.every(x => x.name === ''));
  },
  async 'GeoPackage: overflow, djupt träd, olika sidstorlekar och textkodningar'() {
    const long = Array.from({ length: 5000 }, (_, i) => [59.4 + i * 1e-5, 13.5 + (i % 7) * 1e-4]);
    // Längder kring gränserna för lokal lagring kontrollerar overflow-formeln.
    const rows = Array.from({ length: 700 }, (_, i) => [i + 1, poly([i === 350 ? long : [...A, ...Array(i % 90).fill(A[0])]]), 'Ängsbyn', '1', i]);
    for (const size of [512, 4096, 65536]) for (const enc of ['UTF-8', 'UTF-16le', 'UTF-16be']) {
      const r = await load(gpkg({ registerenhetsomradesyta: { cols: YTA, rows } }, { pragma: `PRAGMA page_size=${size}; PRAGMA encoding='${enc}'` }));
      assert.equal(r.length, 700); assert.equal(r[699].name, 'Ängsbyn 1:699'); near(r[350].lines[0], long);
      r.forEach((x, i) => { assert.equal(x.name, `Ängsbyn 1:${i}`); if (i !== 350) assert.equal(x.lines[0].length, 4 + i % 90); });
    }
  },
  async 'GeoPackage: fil större än en läsbit (1 MB)'() {
    const big = [...A, ...Array(400).fill(A[0])], rows = Array.from({ length: 600 }, (_, i) => [i + 1, poly([big]), 'T', '1', i]);
    const f = gpkg({ registerenhetsomradesyta: { cols: YTA, rows } });
    assert.ok(f.length > 3 * 1048576);
    assert.equal((await load(f)).length, 600);
  },
  async 'GeoPackage: WGS84, udda kolumndefinitioner och tillagd kolumn'() {
    const cols = `"id, (x)" DECIMAL(10,2) DEFAULT (1+(2)), -- kommentar, med komma
      [Fastighetsbeteckning] TEXT CHECK (Fastighetsbeteckning <> ','), /* a, b */ \`Shape\` BLOB, UNIQUE ("id, (x)")`;
    const r = await load(gpkg({ Fastighet_Yta: { geom: 'SHAPE', srs: 4326, cols, rows: [[1, 'Karlstad Berga 1:2', gp(wkb(3, [deg(A)]), { srs: 4326 })]] } },
      { after: 'ALTER TABLE Fastighet_Yta ADD COLUMN trakt TEXT' }));
    assert.equal(r[0].name, 'Karlstad Berga 1:2'); near(r[0].lines[0], A);
  },
  async 'GeoPackage: srs_id slås upp, fel system avvisas'() {
    const l = srs => ({ registerenhetsomradesyta: { srs, cols: YTA, rows: [[1, poly([A]), 'T', '1', 1]] } });
    near((await load(gpkg(l(100001), { srs: [[100001, 'EPSG', 3006]] })))[0].lines[0], A);
    near((await load(gpkg(l(0))))[0].lines[0], A);
    await assert.rejects(load(gpkg(l(3008))), /EPSG:3008 stöds inte/);
  },
  async 'GeoPackage: null, punkt, kurva och skräp hoppas över'() {
    const r = await load(gpkg({ registerenhetsomradesyta: { type: 'GEOMETRY', cols: 'geom BLOB', rows: [
      [null], [gp(wkb(1, tm(A)[0]))], [gp(wkb(10, [tm(A)]))], [Buffer.from('skräp')], [gp(wkb(3, [[[0, 0], [1, 1]]]))], [poly([A])]] } }));
    assert.equal(r.length, 1); assert.equal(r.skipped, 5);
  },
  async 'GeoPackage: skadade filer ger svenska fel och hänger inte'() {
    const ok = gpkg({ registerenhetsomradesyta: { cols: YTA, rows: Array.from({ length: 60 }, (_, i) => [i + 1, poly([[...A, ...Array(100).fill(A[0])]]), 'T', '1', i]) } }, { pragma: 'PRAGMA page_size=1024' });
    await assert.rejects(load(ok.subarray(0, ok.length / 2)), /skadad/);
    await assert.rejects(load(ok.subarray(0, 60)), /ofullständig|kunde inte läsas/);
    let seed = 7;
    const rnd = n => { seed = (Math.imul(seed, 1103515245) + 12345) >>> 0; return Math.floor(seed / 4294967296 * n); };
    const swedish = /skadad|kunde inte|stöds inte|för stort|för många|inte en giltig|inget lager|Inga fastighet|Okänt|Filtypen/;
    for (let i = 0; i < 1500; i++) {
      const bad = Buffer.from(ok);
      for (let k = 0; k < 8; k++) bad[rnd(3) ? rnd(bad.length) : Math.floor(rnd(bad.length) / 1024) * 1024 + rnd(16)] = rnd(256);
      try { await load(bad); } catch (e) { assert.match(e.message, swedish); }
    }
    await assert.rejects(load(gpkg({ vagar: { cols: 'geom BLOB', rows: [] } })), /inget lager/);
    const db = path.join(dir, 'x.db'), d = new DatabaseSync(db); d.exec('CREATE TABLE a (b)'); d.close();
    await assert.rejects(load(fs.readFileSync(db)), /inte en giltig GeoPackage/);
  },
  async 'GeoJSON: polygon, multipolygon, linjer och beteckning'() {
    const r = await json(collection([
      feature('Polygon', [deg(A), deg(HOLE)], { kommunnamn: 'Karlstad', trakt: 'Berga', blockenhet: '1:2', agare: 'HEMLIG' }),
      feature('MultiPolygon', [[deg(A)], [deg(B)]], { fastighetsbeteckning: 'X 1:1' }),
      feature('LineString', deg(A)), feature('MultiLineString', [deg(A), deg(B)], { namn: 'HEMLIG' }),
      feature('Point', [13.5, 59.4]), feature('Polygon', [[['x', 1]]]), null]));
    assert.deepEqual(r.map(x => [x.name, x.lines.length]), [['Karlstad Berga 1:2', 2], ['X 1:1', 2], ['', 1], ['', 2]]);
    near(r[0].lines[1], HOLE); assert.equal(r.skipped, 3); assert.ok(!JSON.stringify(r).includes('HEMLIG'));
  },
  async 'GeoJSON: SWEREF 99 TM, BOM, fel system och fel lager'() {
    const f = [feature('Polygon', [tm(A)])], crs = name => ({ crs: { type: 'name', properties: { name } } });
    near((await json(collection(f, crs('urn:ogc:def:crs:EPSG::3006'))))[0].lines[0], A);
    near((await load('\uFEFF' + JSON.stringify(collection(f))))[0].lines[0], A);
    near((await json(collection([feature('Polygon', [deg(A)])], crs('urn:ogc:def:crs:OGC:1.3:CRS84'))))[0].lines[0], A);
    await assert.rejects(json(collection(f, crs('EPSG:3857'))), /stöds inte/);
    await assert.rejects(json(collection(f, { name: 'rattighet_yta' })), /inte fastighetsytor/);
    await assert.rejects(json(collection([feature('Polygon', [A])])), /Inga fastighetsgränser/);
  },
  async 'fel fil och storleksgränser'() {
    const cases = [[null, /Välj en fil/], [new Blob([]), /tom/], [new Blob(['hej']), /Filtypen stöds inte/], [new Blob(['PK\x03\x04']), /Packa upp/], [new Blob(['{']), /GeoJSON-filen är skadad/]];
    for (const [f, re] of cases) await assert.rejects(read(f), re);
    const huge = (start, size) => ({ size, slice: () => new Blob([start]), arrayBuffer() { assert.fail('ska inte läsas'); } });
    await assert.rejects(read(huge('{', LIMITS.geojson + 1)), /för stor/);
    await assert.rejects(read(huge('SQLite format 3\0', LIMITS.gpkg + 1)), /för stor/);
    const many = feature('LineString', Array(100000).fill([13.5, 59.4]));
    await assert.rejects(json(collection(Array(LIMITS.points / 100000 + 1).fill(many))), /för många gränser/);
  }
};

(async () => {
  try {
    for (const [name, run] of Object.entries(tests)) {
      try { await run(); console.log('OK  ' + name); }
      catch (e) { console.error('FEL ' + name + '\n', e); process.exitCode = 1; }
    }
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
})();
