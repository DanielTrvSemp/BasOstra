// Liten Excel-skrivare (.xlsx) utan bibliotek: ett eller flera blad, fet rubrikrad, tal som tal och länkar som klickbara.
// Filen packas som zip utan komprimering (godkänt i Office Open XML) så att det inte behövs något zip-bibliotek.
(function (g) {
  'use strict';
  const enc = new TextEncoder();
  const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
  const crc32 = b => { let c = 0xFFFFFFFF; for (let i = 0; i < b.length; i++) c = CRC[(c ^ b[i]) & 255] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; };
  function zip(filer) {   // filer: [[namn, text]]
    const delar = [], central = []; let off = 0;
    const u16 = v => [v & 255, (v >>> 8) & 255], u32 = v => [v & 255, (v >>> 8) & 255, (v >>> 16) & 255, (v >>> 24) & 255];
    for (const [namn, text] of filer) {
      const n = enc.encode(namn), d = enc.encode(text), c = crc32(d);
      const lok = new Uint8Array([...u32(0x04034b50), ...u16(20), ...u16(0x0800), ...u16(0), ...u16(0), ...u16(0x21), ...u32(c), ...u32(d.length), ...u32(d.length), ...u16(n.length), ...u16(0)]);
      delar.push(lok, n, d);
      central.push(new Uint8Array([...u32(0x02014b50), ...u16(20), ...u16(20), ...u16(0x0800), ...u16(0), ...u16(0), ...u16(0x21), ...u32(c), ...u32(d.length), ...u32(d.length), ...u16(n.length), ...u16(0), ...u16(0), ...u16(0), ...u16(0), ...u32(0), ...u32(off)]), n);
      off += lok.length + n.length + d.length;
    }
    const cl = central.reduce((a, b) => a + b.length, 0);
    const slut = new Uint8Array([...u32(0x06054b50), ...u16(0), ...u16(0), ...u16(filer.length), ...u16(filer.length), ...u32(cl), ...u32(off), ...u16(0)]);
    return new Blob([...delar, ...central, slut], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
  }
  const x = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '');
  const kol = i => { let s = ''; i++; while (i) { const m = (i - 1) % 26; s = String.fromCharCode(65 + m) + s; i = Math.floor((i - 1) / 26); } return s; };
  // stil 0 = vanlig, 1 = rubrik (vit fet text på lila), 2 = länk, 3 = fet (summarad)
  const STIL = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">'
    + '<fonts count="4"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font><font><u/><sz val="11"/><color rgb="FF1D5FB4"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts>'
    + '<fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF7C3AED"/><bgColor indexed="64"/></patternFill></fill></fills>'
    + '<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>'
    + '<cellXfs count="4"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"/><xf numFmtId="0" fontId="2" fillId="0" borderId="0" xfId="0" applyFont="1"/><xf numFmtId="0" fontId="3" fillId="0" borderId="0" xfId="0" applyFont="1"/></cellXfs></styleSheet>';
  // Ett blad: rader = [[värde, …]] (första raden = rubriker), bredder = [tecken, …], fetaRader = radnummer (0-baserade) i fet stil
  function bladXml(rader, bredder, fetaRader) {
    const lankar = [], fet = new Set(fetaRader || []);
    const rows = rader.map((r, ri) => `<row r="${ri + 1}">` + r.map((v, ci) => {
      const ref = kol(ci) + (ri + 1), st = ri === 0 ? ' s="1"' : fet.has(ri) ? ' s="3"' : '';
      if (v == null || v === '') return `<c r="${ref}"${st}/>`;
      if (typeof v === 'number' && isFinite(v)) return `<c r="${ref}"${st}><v>${v}</v></c>`;
      const lank = ri > 0 && /^https?:\/\//.test(v);
      if (lank) lankar.push([ref, v]);
      return `<c r="${ref}" t="inlineStr"${lank ? ' s="2"' : st}><is><t xml:space="preserve">${x(v)}</t></is></c>`;
    }).join('') + '</row>').join('');
    const cols = bredder ? '<cols>' + bredder.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join('') + '</cols>' : '';
    const sistaKol = kol(Math.max((rader[0] || []).length, 1) - 1), sistaRad = Math.max(rader.length, 1);
    return {
      sistaKol, sistaRad,
      xml: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">`
        + `<sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>${cols}<sheetData>${rows}</sheetData>`
        + `<autoFilter ref="A1:${sistaKol}${sistaRad}"/>` + (lankar.length ? '<hyperlinks>' + lankar.map(([ref], i) => `<hyperlink ref="${ref}" r:id="rId${i + 1}"/>`).join('') + '</hyperlinks>' : '') + '</worksheet>',
      rels: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
        + lankar.map(([, url], i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" Target="${x(url)}" TargetMode="External"/>`).join('') + '</Relationships>'
    };
  }
  // bok([{ namn, rader, bredder, feta }, …]) – eller bok(namn, rader, bredder) för ett blad
  function bok(blad, rader, bredder) {
    if (!Array.isArray(blad)) blad = [{ namn: blad, rader, bredder }];
    const delar = blad.map((b, i) => ({ ...bladXml(b.rader, b.bredder, b.feta), namn: x(String(b.namn || 'Blad' + (i + 1)).replace(/[\\/?*[\]:]/g, ' ').slice(0, 31)) }));
    const filer = [
      ['[Content_Types].xml', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>'
        + delar.map((d, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')
        + '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>'],
      ['_rels/.rels', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>'],
      ['xl/workbook.xml', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>'
        + delar.map((d, i) => `<sheet name="${d.namn}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('') + '</sheets><definedNames>'
        + delar.map((d, i) => `<definedName name="_xlnm._FilterDatabase" localSheetId="${i}" hidden="1">'${d.namn.replace(/'/g, "''")}'!$A$1:$${d.sistaKol}$${d.sistaRad}</definedName>`).join('') + '</definedNames></workbook>'],
      ['xl/_rels/workbook.xml.rels', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
        + delar.map((d, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')
        + `<Relationship Id="rId${delar.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`],
      ['xl/styles.xml', STIL]
    ];
    delar.forEach((d, i) => { filer.push([`xl/worksheets/_rels/sheet${i + 1}.xml.rels`, d.rels], [`xl/worksheets/sheet${i + 1}.xml`, d.xml]); });
    return zip(filer);
  }
  g.Xlsx = { bok };
})(window);
