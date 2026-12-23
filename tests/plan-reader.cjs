/* Kör: node tests/plan-reader.cjs  (endast syntetiska data) */
'use strict';
const assert = require('node:assert/strict');
const zlib = require('node:zlib');
global.window = {};
global.fetch = () => assert.fail('nätet får inte användas');
require('../plan-reader.js');
const { read, LIMITS } = window.PlanReader;

function zip(files, { store = false, patch } = {}) {
  const parts = [], central = []; let at = 0;
  for (const [name, data] of Object.entries(files)) {
    const raw = Buffer.from(data), n = Buffer.from(name);
    const e = { flags: 0, method: store ? 0 : 8, crc: zlib.crc32(raw), size: raw.length, body: store ? raw : zlib.deflateRawSync(raw) };
    if (patch) patch(e, name);
    const l = Buffer.alloc(30), c = Buffer.alloc(46);
    l.writeUInt32LE(0x04034b50); l.writeUInt16LE(e.method, 8); l.writeUInt16LE(n.length, 26);
    c.writeUInt32LE(0x02014b50); c.writeUInt16LE(e.flags, 8); c.writeUInt16LE(e.method, 10); c.writeUInt32LE(e.crc, 16);
    c.writeUInt32LE(e.body.length, 20); c.writeUInt32LE(e.size, 24); c.writeUInt16LE(n.length, 28); c.writeUInt32LE(at, 42);
    parts.push(l, n, e.body); central.push(c, n); at += 30 + n.length + e.body.length;
  }
  const cd = Buffer.concat(central), end = Buffer.alloc(22), count = Object.keys(files).length;
  end.writeUInt32LE(0x06054b50); end.writeUInt16LE(count, 8); end.writeUInt16LE(count, 10); end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(at, 16);
  return Buffer.concat([...parts, cd, end]);
}
const R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships', M = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const rels = list => `<?xml version="1.0"?><Relationships>${list.map(([id, type, target, ext]) =>
  `<Relationship Id="${id}" Type="${R}/${type}" Target="${target}"${ext ? ' TargetMode="External"' : ''}/>`).join('')}</Relationships>`;
/* sheets: [{ name, data, after, links: [[id, url]] }] */
function book(sheets, { shared = '', styles = '', extra = {} } = {}) {
  const files = {
    '_rels/.rels': rels([['rId1', 'officeDocument', 'xl/workbook.xml']]),
    'xl/workbook.xml': `<workbook xmlns="${M}" xmlns:r="${R}"><sheets>${sheets.map((s, i) => `<sheet name="${s.name}" sheetId="${i + 1}" r:id="s${i}"/>`).join('')}</sheets></workbook>`,
    'xl/_rels/workbook.xml.rels': rels([...sheets.map((s, i) => ['s' + i, s.type || 'worksheet', `worksheets/sheet${i + 1}.xml`]), ['a', 'sharedStrings', '/xl/sharedStrings.xml'], ['b', 'styles', 'styles.xml']]),
    'xl/sharedStrings.xml': `<sst xmlns="${M}">${shared}</sst>`, 'xl/styles.xml': `<styleSheet xmlns="${M}">${styles}</styleSheet>`
  };
  sheets.forEach((s, i) => {
    files[`xl/worksheets/sheet${i + 1}.xml`] = `<worksheet xmlns="${M}" xmlns:r="${R}"><sheetData>${s.data}</sheetData>${s.after || ''}</worksheet>`;
    if (s.links) files[`xl/worksheets/_rels/sheet${i + 1}.xml.rels`] = rels(s.links.map(([id, url]) => [id, 'hyperlink', url, true]));
  });
  return { ...files, ...extra };
}
const load = data => read(new Blob([data]));
const one = async (data, more = {}, opt) => (await load(zip(book([{ name: 'Blad', data, ...more }], opt))))[0].rows;
const inline = (ref, t) => `<c r="${ref}" t="inlineStr"><is><t>${t}</t></is></c>`;

const tests = {
  async 'hela strukturen: dold rad, delad text, tal och länk (deflate och STORE)'() {
    const files = book([{
      name: 'Plan &amp; Väg', data: '<row r="1"/><row r="6" hidden="1"><c r="A6" s="1"><v>26</v></c><c r="B6" t="s"><v>0</v></c><c r="C6" s="1"/><c r="O6" t="s"><v>1</v></c></row>',
      after: '<autoFilter ref="A1:O9"/><hyperlinks><hyperlink ref="O6" r:id="rId9"/></hyperlinks>', links: [['rId9', 'https://example.org/a?b=1&amp;c=2']]
    }], { shared: '<si><t>Ort</t></si><si><t>Karta</t></si>', styles: '<cellXfs><xf numFmtId="0"/><xf numFmtId="2"/></cellXfs>' });
    for (const store of [false, true]) assert.deepEqual(await load(zip(files, { store })), [{
      name: 'Plan & Väg', rows: [{ row: 6, hidden: true, cells: { A: '26.00', B: 'Ort', O: 'Karta' }, links: { O: 'https://example.org/a?b=1&c=2' } }]
    }]);
  },
  async 'namnrymdsprefix på alla element och annat prefix för relationer'() {
    const files = book([{ name: 'x', data: '' }], { extra: {
      'xl/workbook.xml': `<x:workbook xmlns:x="${M}" xmlns:rel="${R}"><x:sheets><x:sheet name='P' sheetId='1' rel:id='s0'/></x:sheets></x:workbook>`,
      'xl/sharedStrings.xml': `<x:sst xmlns:x="${M}"><x:si><x:r><x:rPr><x:b/></x:rPr><x:t xml:space="preserve">Rik </x:t></x:r><x:r><x:t>text</x:t></x:r></x:si></x:sst>`,
      'xl/worksheets/sheet1.xml': `<x:worksheet xmlns:x="${M}" xmlns:rel="${R}"><x:sheetData><x:row r="2"><x:c r="AB2" t="s"><x:v>0</x:v></x:c></x:row></x:sheetData><x:hyperlinks><x:hyperlink ref="AB2" rel:id="k"/></x:hyperlinks></x:worksheet>`,
      'xl/worksheets/_rels/sheet1.xml.rels': `<p:Relationships xmlns:p="p"><p:Relationship Id="k" Type="${R}/hyperlink" Target="http://example.org/" TargetMode="External"/></p:Relationships>`
    } });
    assert.deepEqual(await load(zip(files)), [{ name: 'P', rows: [{ row: 2, hidden: false, cells: { AB: 'Rik text' }, links: { AB: 'http://example.org/' } }] }]);
  },
  async 'textvarianter: entiteter, CDATA, fonetik, styrtecken och inline rich text'() {
    const rows = await one(`<row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c><c r="C1" t="inlineStr"><is><r><t>Å</t></r><r><t>ä &#246;&#x2F;</t></r></is></c>${inline('D1', '26.00')}</row>`,
      {}, { shared: '<si><t>a&lt;b &amp;amp; <![CDATA[<c>]]></t><rPh sb="0" eb="1"><t>FEL</t></rPh></si><si><t>rad_x000D_\nrad _x005F_x000D_</t></si>' });
    assert.deepEqual(rows[0].cells, { A: 'a<b &amp; <c>', B: 'rad\nrad _x000D_', C: 'Åä ö/', D: '26.00' });
  },
  async 'tal och format, bool, fel, datum och formel med sparat värde'() {
    const v = (ref, x, a = '') => `<c r="${ref}"1 ${a}><v>${x}</v></c>`.replace('"1 ', '" ');
    const rows = await one(`<row r="1">${v('A1', '26.100000000000001')}${v('B1', '1.5E3')}${v('C1', '26.125', 's="1"')}${v('D1', '7', 's="2"')}${v('E1', '-3.5', 's="1"')}${v('F1', '1', 't="b"')}${v('G1', '#N/A', 't="e"')}${v('H1', '2026-12-23', 't="d"')}<c r="I1" t="str"><f>HYPERLINK("https://example.org")</f><v>svar</v></c><c r="J1"><f>1+1</f></c>${v('K1', '0')}</row>`,
      {}, { styles: '<numFmts><numFmt numFmtId="170" formatCode="000"/></numFmts><cellStyleXfs><xf numFmtId="2"/></cellStyleXfs><cellXfs><xf numFmtId="0"/><xf numFmtId="2"/><xf numFmtId="170"/></cellXfs>' });
    assert.deepEqual(rows[0], { row: 1, hidden: false, links: {}, cells: { A: '26.1', B: '1500', C: '26.125', D: '007', E: '-3.50', F: 'TRUE', G: '#N/A', H: '2026-12-23', I: 'svar', K: '0' } });
  },
  async 'rad- och cellnummer kan saknas, tomma rader utelämnas'() {
    const rows = await one('<row><c><v>1</v></c><c><v>2</v></c></row><row/><row r="5"><c r="C5"><v>3</v></c><c><v>4</v></c></row><row ht="0"><c><v>5</v></c></row>');
    assert.deepEqual(rows.map(r => [r.row, r.hidden, r.cells]), [[1, false, { A: '1', B: '2' }], [5, false, { C: '3', D: '4' }], [6, true, { A: '5' }]]);
  },
  async 'länkar hör till rätt flik, områden, fragment och tomma celler'() {
    const sheet = (name, url) => ({ name, data: `<row r="1">${inline('A1', 'x')}</row><row r="2" hidden="true"/><row r="3">${inline('B3', 'y')}</row>`, links: [['r', url]],
      after: '<hyperlinks><hyperlink ref="A1:B3" r:id="r" location="del"/><hyperlink ref="C2" r:id="r"/><hyperlink ref="D1" location="Blad!A1"/><hyperlink ref="E1" r:id="saknas"/></hyperlinks>' });
    const [a, b] = await load(zip(book([sheet('A', 'https://example.org/1'), sheet('B', 'https://example.org/2#x')])));
    assert.deepEqual(a.rows.map(r => [r.row, r.hidden, r.links]), [[1, false, { A: 'https://example.org/1#del' }], [2, true, { C: 'https://example.org/1' }], [3, false, { B: 'https://example.org/1#del' }]]);
    assert.equal(b.rows[0].links.A, 'https://example.org/2#x');
  },
  async 'osäkra länkar tas bort'() {
    for (const url of ['javascript:alert(1)', 'java&#10;script:alert(1)', 'file:///C:/x', 'data:text/html,x', '../fil.xlsx']) {
      const rows = await one(`<row r="1">${inline('A1', 'x')}</row>`, { links: [['r', url]], after: '<hyperlinks><hyperlink ref="A1" r:id="r"/></hyperlinks>' });
      assert.deepEqual(rows[0].links, {}, url);
    }
  },
  async 'tomt blad är med, diagramblad är inte det'() {
    assert.deepEqual(await load(zip(book([{ name: 'Tom', data: '' }, { name: 'Diagram', type: 'chartsheet', data: '' }]))), [{ name: 'Tom', rows: [] }]);
  },
  async 'fel fil och skadat innehåll ger svenska fel'() {
    const base = book([{ name: 'A', data: `<row r="1">${inline('A1', 'x')}</row>` }]), sheet = 'xl/worksheets/sheet1.xml';
    const without = k => { const f = { ...base }; delete f[k]; return f; };
    const cases = [
      [null, /Välj en Excel-fil/], [new Blob([]), /tom/], ['hej', /Filtypen stöds inte/], [Buffer.from('d0cf11e0a1b11ae1', 'hex'), /lösenordsskyddad eller i gammalt/],
      [zip({ 'a.txt': 'x' }), /inte en Excel-arbetsbok/], [zip(base).subarray(0, -40), /skadad/], [zip(without(sheet)), /Bladet A saknas/],
      [zip(base, { patch: e => { e.crc = (e.crc ^ 1) >>> 0; } }), /skadad/], [zip(base, { patch: e => { e.flags = 1; } }), /lösenord/],
      [zip(base, { patch: e => { e.method = 12; } }), /komprimering/], [zip(base, { patch: e => { e.body = Buffer.from([255, 255]); } }), /kunde inte läsas/],
      [zip({ ...base, [sheet]: '<worksheet><sheetData>' }), /skadad/], [zip({ ...base, [sheet]: '<!DOCTYPE x [<!ENTITY a "b">]><worksheet/>' }), /skadad/],
      [zip({ ...base, [sheet]: '<worksheet><sheetData><row r="1"><c r="A1" t="s"><v>9</v></c></row></sheetData></worksheet>' }), /skadad/],
      [zip({ ...base, [sheet]: '<worksheet><sheetData><row r="1048577"/></sheetData></worksheet>' }), /skadad/]
    ];
    for (const [data, re] of cases) await assert.rejects(data && !(data instanceof Blob) ? load(data) : read(data), re);
  },
  async 'gränser för storlek, uppackning, delar, celler och länkar'() {
    const base = book([{ name: 'A', data: '' }]), sheet = 'xl/worksheets/sheet1.xml';
    await assert.rejects(read({ size: LIMITS.file + 1, arrayBuffer() { assert.fail('ska inte läsas'); } }), /för stor/);
    await assert.rejects(load(zip(base, { patch: e => { e.size = LIMITS.unpacked + 1; } })), /för stor när den packas upp/);
    await assert.rejects(load(zip({ ...base, [sheet]: ' '.repeat(5e6) }, { patch: (e, n) => { if (n === sheet) e.size = 100; } })), /skadad/);
    await assert.rejects(load(zip(Object.fromEntries(Array.from({ length: LIMITS.entries + 1 }, (_, i) => [i, ''])))), /för många delar/);
    await assert.rejects(one(('<row>' + '<c/>'.repeat(10000) + '</row>').repeat(LIMITS.cells / 10000 + 1)), /för många celler/);
    await assert.rejects(one('<row r="1048576"/>', { links: [['r', 'https://example.org']], after: `<hyperlinks>${'<hyperlink ref="A1:XFD1048576" r:id="r"/>'.repeat(3)}</hyperlinks>` }), /för många länkar/);
  },
  async 'stort blad och slumpmässigt skadade filer'() {
    const rows = await one(Array.from({ length: 50000 }, (_, i) => `<row r="${i + 1}"><c r="A${i + 1}"><v>${i}</v></c>${inline('B' + (i + 1), 'x')}</row>`).join(''));
    assert.equal(rows.length, 50000); assert.equal(rows[49999].cells.A, '49999');
    const ok = zip(book([{ name: 'A', data: `<row r="1">${inline('A1', 'x')}</row>` }]), { store: true });
    let seed = 7;
    const rnd = n => { seed = (Math.imul(seed, 1103515245) + 12345) >>> 0; return Math.floor(seed / 4294967296 * n); };
    for (let i = 0; i < 1000; i++) {
      const bad = Buffer.from(ok);
      for (let k = 0; k < 3; k++) bad[rnd(bad.length)] = rnd(256);
      try { await load(bad); } catch (e) { assert.match(e.message, /skadad|stöds inte|inte stöds|lösenord|för stor|för många|inte en Excel|saknas/); }
    }
  }
};

(async () => {
  for (const [name, run] of Object.entries(tests)) {
    try { await run(); console.log('OK  ' + name); }
    catch (e) { console.error('FEL ' + name + '\n', e); process.exitCode = 1; }
  }
})();
