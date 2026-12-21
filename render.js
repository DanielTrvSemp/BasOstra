// Ritar översiktskarta, vattenstämpel och PDF-rapport
(function (g) {
  // PDF-verktyget (360 kB) laddas först när en rapport skapas, så att appen startar snabbare.
  // Filen ligger i telefonens cache via sw.js och fungerar därför även utan täckning.
  let pdfLaddning = null;
  g.laddaPdf = () => g.jspdf ? Promise.resolve(g.jspdf) : pdfLaddning || (pdfLaddning = new Promise((res, rej) => {
    const s = document.createElement('script'); s.src = 'jspdf.umd.min.js';
    s.onload = () => g.jspdf ? res(g.jspdf) : rej(new Error('PDF-verktyget saknas'));
    s.onerror = () => { pdfLaddning = null; s.remove(); rej(new Error('Kunde inte ladda PDF-verktyget')); };
    document.head.appendChild(s);
  }));
  const TILE = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
  const COLORS = { e: '#1a7f3c', r: '#1d5fb4', l: '#ffffff' };

  const fmtM = v => v == null ? '–' : Math.round(v).toLocaleString('sv-SE').replace(/ /g, ' ') + ' m';
  const pad = n => String(n).padStart(2, '0');
  const fmtTime = ts => { const d = new Date(ts); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`; };

  function lon2x(lon, z) { return (lon + 180) / 360 * 256 * 2 ** z; }
  function lat2y(lat, z) { const s = Math.sin(lat * Math.PI / 180); return (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * 256 * 2 ** z; }

  function loadTile(z, x, y) {
    const url = TILE.replace('{z}', z).replace('{x}', x).replace('{y}', y);
    return new Promise(res => {
      const img = new Image(); img.crossOrigin = 'anonymous';
      const to = setTimeout(() => res(null), 5000);
      img.onload = () => { clearTimeout(to); res(img); };
      img.onerror = () => { clearTimeout(to); res(null); };
      img.src = url;
    });
  }

  function shield(ctx, x, y, text, cls, scale) {
    scale = scale || 1;
    ctx.save();
    ctx.font = `bold ${Math.round(13 * scale)}px -apple-system, Helvetica, Arial, sans-serif`;
    const w = ctx.measureText(text).width + 10 * scale, h = 18 * scale;
    ctx.fillStyle = COLORS[cls];
    ctx.strokeStyle = cls === 'l' ? '#222' : '#fff';
    ctx.lineWidth = 1.5 * scale;
    roundRect(ctx, x - w / 2, y - h / 2, w, h, 3 * scale); ctx.fill(); ctx.stroke();
    ctx.fillStyle = cls === 'l' ? '#111' : '#fff';
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(text, x, y + 0.5 * scale);
    ctx.restore();
  }
  function roundRect(ctx, x, y, w, h, r) {
    ctx.beginPath(); ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
  }

  function pin(ctx, x, y, label, s) {
    s = s || 1;
    ctx.save();
    ctx.fillStyle = '#d7261e'; ctx.strokeStyle = '#fff'; ctx.lineWidth = 2 * s;
    ctx.beginPath(); ctx.arc(x, y - 16 * s, 9 * s, Math.PI, 0); ctx.lineTo(x, y); ctx.closePath(); ctx.fill(); ctx.stroke();
    ctx.fillStyle = '#fff';
    if (label) { ctx.font = `bold ${Math.round(10 * s)}px Helvetica, Arial`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(label, x, y - 16 * s); }
    else { ctx.beginPath(); ctx.arc(x, y - 16 * s, 3.2 * s, 0, 7); ctx.fill(); }
    ctx.restore();
  }

  function ritaSpar(ctx, pts, side, color, s, dotted, lane = 0) {
    if (pts.length < 2) return;
    const offsets = side === 'Båda' ? [-1, 1] : side === 'Vä' ? [-1] : side === 'Hö' ? [1] : [0];
    const paths = offsets.map(sign => pts.map((p, i) => {
      const a = pts[Math.max(0, i - 1)], b = pts[Math.min(pts.length - 1, i + 1)];
      const dx = b[0] - a[0], dy = b[1] - a[1], len = Math.hypot(dx, dy) || 1, d = sign * 9 * (1 + Math.max(0, lane)) * s;
      return [p[0] - dy / len * d, p[1] + dx / len * d];
    }));
    ctx.save(); ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    for (const [col, width, dash] of [['#fff', 7 * s, []], [color, 4 * s, dotted ? [0.1, 10 * s] : []]]) {
      ctx.strokeStyle = col; ctx.lineWidth = width; ctx.setLineDash(dash);
      for (const path of paths) {
        ctx.beginPath(); path.forEach((p, i) => i ? ctx.lineTo(...p) : ctx.moveTo(...p)); ctx.stroke();
      }
    }
    ctx.restore();
  }

  // points: [{lat, lon, label}], returnerar canvas
  async function mapCanvas(points, w, h, opts) {
    opts = opts || {};
    const s = opts.scale || 1;
    const routes = Array.isArray(opts.routes) ? opts.routes.filter(r => r && Array.isArray(r.path) && r.path.length > 1) : [];
    const routePoints = (opts.route || []).concat(routes.flatMap(r => r.path));
    const extent = points.concat(routePoints.map(ll => ({ lat: ll[0], lon: ll[1] })));
    const cv = document.createElement('canvas'); cv.width = w; cv.height = h;
    const ctx = cv.getContext('2d');
    let z = opts.zoom || 13;
    if (extent.length > 1) {
      const lats = extent.map(p => p.lat), lons = extent.map(p => p.lon);
      for (z = 15; z > 5; z--) {
        const dx = lon2x(Math.max(...lons), z) - lon2x(Math.min(...lons), z);
        const dy = lat2y(Math.min(...lats), z) - lat2y(Math.max(...lats), z);
        if (dx < w / s * 0.8 && dy < h / s * 0.75) break;
      }
    }
    const zt = z; // tile zoom; s = pixel scale
    const clat = extent.length > 1 ? (Math.max(...extent.map(p => p.lat)) + Math.min(...extent.map(p => p.lat))) / 2 : points[0].lat;
    const clon = extent.length > 1 ? (Math.max(...extent.map(p => p.lon)) + Math.min(...extent.map(p => p.lon))) / 2 : points[0].lon;
    const cx = lon2x(clon, zt), cy = lat2y(clat, zt);
    const toPx = (lat, lon) => [(lon2x(lon, zt) - cx) * s + w / 2, (lat2y(lat, zt) - cy) * s + h / 2];

    ctx.fillStyle = '#eef1ea'; ctx.fillRect(0, 0, w, h);
    const tx0 = Math.floor((cx - w / 2 / s) / 256), tx1 = Math.floor((cx + w / 2 / s) / 256);
    const ty0 = Math.floor((cy - h / 2 / s) / 256), ty1 = Math.floor((cy + h / 2 / s) / 256);
    const jobs = [];
    for (let tx = tx0; tx <= tx1; tx++) for (let ty = ty0; ty <= ty1; ty++) jobs.push(loadTile(zt, tx, ty).then(img => ({ img, tx, ty })));
    let okTiles = 0;
    for (const { img, tx, ty } of await Promise.all(jobs)) {
      if (!img) continue; okTiles++;
      ctx.drawImage(img, (tx * 256 - cx) * s + w / 2, (ty * 256 - cy) * s + h / 2, 256 * s, 256 * s);
    }

    // statliga vägar ovanpå
    const sw = Sweref.toSweref(clat, clon);
    const rad = Math.max(w, h) / s * 156543 * Math.cos(clat * Math.PI / 180) / 2 ** zt;
    const near = Engine.candidates(sw[0], sw[1], Math.min(rad, 60000));
    if (!okTiles) {
      ctx.lineCap = 'round'; ctx.lineJoin = 'round';
      for (const c of near) {
        const ll = Engine.latlngs(c.road);
        ctx.strokeStyle = c.cls === 'l' ? '#777' : COLORS[c.cls]; ctx.lineWidth = (c.cls === 'l' ? 2 : 3.5) * s;
        ctx.beginPath(); ll.forEach((p, i) => { const q = toPx(p[0], p[1]); i ? ctx.lineTo(q[0], q[1]) : ctx.moveTo(q[0], q[1]); }); ctx.stroke();
      }
    }
    const used = [];
    for (const c of near) {
      if (zt < 11 && c.cls === 'l') continue;
      for (const p of Engine.labelPoints(c.road)) {
        const q = toPx(p[0], p[1]);
        if (q[0] < 15 || q[1] < 12 || q[0] > w - 15 || q[1] > h - 12) continue;
        if (used.some(u => Math.hypot(u[0] - q[0], u[1] - q[1]) < 70 * s)) continue;
        used.push(q); shield(ctx, q[0], q[1], c.name, c.cls, s);
      }
    }
    if (routes.length) {
      for (const route of routes) ritaSpar(ctx, route.path.map(ll => toPx(ll[0], ll[1])), route.side, route.color || '#2e9e44', s, false, route.lane || 0);
    } else if (opts.route && opts.route.length > 1) {
      ritaSpar(ctx, opts.route.map(ll => toPx(ll[0], ll[1])), opts.side, '#2e9e44', s, false);
    }
    for (const p of points) { const q = toPx(p.lat, p.lon); pin(ctx, q[0], q[1], p.label, s * (opts.pinScale || 1.2)); }
    ctx.font = `${Math.round(9 * s)}px Helvetica, Arial`; ctx.fillStyle = 'rgba(255,255,255,.8)';
    const attr = okTiles ? '© OpenStreetMap · vägdata Trafikverket' : 'Vägdata Trafikverket (bakgrundskarta saknas offline)';
    const aw = ctx.measureText(attr).width + 6 * s; ctx.fillRect(w - aw, h - 13 * s, aw, 13 * s);
    ctx.fillStyle = '#333'; ctx.textAlign = 'right'; ctx.textBaseline = 'bottom'; ctx.fillText(attr, w - 3 * s, h - 2 * s);
    ctx.strokeStyle = '#999'; ctx.lineWidth = 1; ctx.strokeRect(0.5, 0.5, w - 1, h - 1);
    return cv;
  }

  function wrap(ctx, text, maxW, maxLines) {
    const words = text.split(/\s+/).filter(Boolean), lines = []; let cur = '';
    for (const wd of words) {
      const t = cur ? cur + ' ' + wd : wd;
      if (ctx.measureText(t).width > maxW && cur) { lines.push(cur); cur = wd; } else cur = t;
    }
    if (cur) lines.push(cur);
    if (lines.length > maxLines) { lines.length = maxLines; lines[maxLines - 1] += ' …'; }
    return lines;
  }

  // Vattenstämplad bild: väg + MED i stor text, tid, koordinater, text, liten karta i hörnet
  async function watermark(photoBlob, e) {
    const bmp = await new Promise((resolve, reject) => {
      const url = URL.createObjectURL(photoBlob), img = new Image();
      img.onload = () => { URL.revokeObjectURL(url); resolve(img); };
      img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('Bilden kunde inte läsas')); };
      img.src = url;
    });
    const maxSide = 1600, k = Math.min(1, maxSide / Math.max(bmp.width, bmp.height)); // 1600 px räcker för skärm och rapport
    const W = Math.round(bmp.width * k), H = Math.round(bmp.height * k);
    const cv = document.createElement('canvas'); cv.width = W; cv.height = H;
    const ctx = cv.getContext('2d');
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, W, H);
    ctx.drawImage(bmp, 0, 0, W, H);
    const u = Math.max(W, H) / 1000; // enhet
    const big = Math.round(46 * u), small = Math.round(24 * u);
    ctx.font = `${small}px Helvetica, Arial`;
    const textLines = e.text ? wrap(ctx, e.text, W - 40 * u, 2) : [];
    const bandH = big + small * (3.3 + textLines.length * 1.3) + 50 * u;
    const grd = ctx.createLinearGradient(0, H - bandH - 30 * u, 0, H);
    grd.addColorStop(0, 'rgba(0,0,0,0)'); grd.addColorStop(0.25, 'rgba(0,0,0,.55)'); grd.addColorStop(1, 'rgba(0,0,0,.75)');
    ctx.fillStyle = grd; ctx.fillRect(0, H - bandH - 30 * u, W, bandH + 30 * u);
    let y = H - bandH + big;
    const x = 20 * u;
    ctx.fillStyle = '#fff'; ctx.shadowColor = 'rgba(0,0,0,.6)'; ctx.shadowBlur = 4 * u;
    ctx.font = `bold ${big}px Helvetica, Arial`;
    const medTxt = e.till != null && e.till !== '' ? `${fmtM(e.med).replace(' m', '')}–${fmtM(+e.till)}` : fmtM(e.med);
    const main = e.road ? `Väg ${e.road}   MED ${medTxt}${e.sidaTxt ? '   ' + e.sidaTxt : ''}` : 'Ingen statlig väg i närheten';
    ctx.fillText(main, x, y);
    y += small * 1.5;
    ctx.font = `${small}px Helvetica, Arial`;
    let x2 = x;
    if (e.kritisk) {
      const KC = { 'röd': '#e0261e', 'gul': '#f5c000', 'grön': '#2fb34a', 'obs': '#2f6fb0' };
      ctx.save(); ctx.shadowBlur = 0; ctx.fillStyle = KC[e.kritisk] || (/^#/.test(e.kritisk) ? e.kritisk : '#999'); ctx.strokeStyle = '#fff'; ctx.lineWidth = 2 * u;
      ctx.beginPath(); ctx.arc(x2 + small * 0.45, y - small * 0.35, small * 0.45, 0, 7); ctx.fill(); ctx.stroke(); ctx.restore();
      x2 += small * 1.2;
    }
    const sub = [e.kategori, fmtTime(e.created), e.mot != null ? `MOT ${fmtM(e.mot)}` : null, e.bildNr || null].filter(Boolean).join('   ·   ');
    ctx.fillText(sub, x2, y);
    y += small * 1.3;
    ctx.fillText(`N ${Math.round(e.N)}  E ${Math.round(e.E)} (SWEREF 99 TM)` + (e.do ? `   ·   DO ${e.do}` : ''), x, y);
    for (const l of textLines) { y += small * 1.3; ctx.fillText(l, x, y); }
    ctx.shadowBlur = 0;
    // karta i övre högra hörnet
    try {
      const mw = Math.round(Math.min(W, H) * 0.32), mh = Math.round(mw * 0.8);
      const m = await mapCanvas([{ lat: e.lat, lon: e.lon }], mw, mh, { zoom: 12, scale: mw / 260 });
      ctx.fillStyle = '#fff'; ctx.fillRect(W - mw - 24 * u, 20 * u, mw + 8 * u, mh + 8 * u);
      ctx.drawImage(m, W - mw - 20 * u, 24 * u);
    } catch (err) { console.warn(err); }
    return new Promise(res => cv.toBlob(res, 'image/jpeg', 0.8));
  }

  const blobToDataURL = b => new Promise(res => { const r = new FileReader(); r.onload = () => res(r.result); r.readAsDataURL(b); });

  async function pdf(entries, meta) {
    const { jsPDF } = await g.laddaPdf();
    const doc = new jsPDF({ unit: 'mm', format: 'a4' });
    const PW = 210, M = 14;
    const header = (title) => {
      doc.setFillColor(29, 95, 180); doc.rect(0, 0, PW, 16, 'F');
      doc.setTextColor(255); doc.setFont('helvetica', 'bold'); doc.setFontSize(12);
      doc.text(title, M, 10.5);
      doc.setFont('helvetica', 'normal'); doc.setFontSize(9);
      doc.text(meta.area || 'Östra Värmland', PW - M, 10.5, { align: 'right' });
      doc.setTextColor(30);
    };
    // Försättsblad
    header(meta.title);
    doc.setFontSize(10);
    doc.text(`Skapad ${fmtTime(Date.now())}${meta.name ? '  ·  ' + meta.name : ''}  ·  ${entries.length} ${entries.length === 1 ? 'punkt' : 'punkter'}`, M, 24);
    const pts = entries.filter(e => e.lat).map((e, i) => ({ lat: e.lat, lon: e.lon, label: e.id ? String(e.id) : String(i + 1) }));
    const ov = await mapCanvas(pts, 1400, 950, { scale: 2, pinScale: 1.1 });
    doc.addImage(ov.toDataURL('image/jpeg', 0.85), 'JPEG', M, 28, PW - 2 * M, (PW - 2 * M) * 950 / 1400);
    let y = 28 + (PW - 2 * M) * 950 / 1400 + 8;
    doc.setFont('helvetica', 'bold'); doc.setFontSize(9);
    const cols = [M, M + 14, M + 30, M + 52, M + 82, M + 104];
    ['Nr', 'Väg', 'MED', 'Kategori', 'Status', 'Notering'].forEach((t, i) => doc.text(t, cols[i], y));
    doc.setFont('helvetica', 'normal'); y += 5;
    entries.forEach((e, i) => {
      if (y > 285) { doc.addPage(); header(meta.title); y = 26; }
      const d = (e.text || '').replace(/\s+/g, ' ');
      const KC = { 'röd': [224, 38, 30], 'gul': [245, 192, 0], 'grön': [47, 179, 74] };
      if (KC[e.kritisk]) { doc.setFillColor(...KC[e.kritisk]); doc.circle(cols[0] + 1.2, y - 1.2, 1.3, 'F'); }
      doc.text(e.id ? '#' + e.id : String(i + 1), cols[0] + 3.5, y); doc.text(e.road || '–', cols[1], y);
      doc.text(fmtM(e.med), cols[2], y); doc.text(doc.splitTextToSize(e.kategori || '–', 28)[0], cols[3], y);
      doc.text(e.status || '–', cols[4], y);
      doc.text(doc.splitTextToSize(d || '–', PW - M - cols[5])[0], cols[5], y);
      y += 5.5;
    });
    // En sida per punkt
    for (let i = 0; i < entries.length; i++) {
      const e = entries[i];
      doc.addPage(); header(`${meta.title} – ${e.id ? 'punkt #' + e.id : 'punkt ' + (i + 1)} (${i + 1} av ${entries.length})`);
      const img = e.wm || e.photo;
      let yy = 22;
      if (img) {
        const bmp = await createImageBitmap(img);
        const maxW = PW - 2 * M, maxH = 125;
        let iw = maxW, ih = iw * bmp.height / bmp.width;
        if (ih > maxH) { ih = maxH; iw = ih * bmp.width / bmp.height; }
        doc.addImage(await blobToDataURL(img), 'JPEG', (PW - iw) / 2, 22, iw, ih);
        yy = 22 + ih + 7;
      } else { doc.setFontSize(10); doc.setTextColor(130); doc.text('(ingen bild)', M, 28); doc.setTextColor(20); yy = 34; }
      if (!e.lat) { doc.text('Saknar position', M, yy + 5); continue; }
      const mapW = 88, mapH = 74;
      const mc = await mapCanvas([{ lat: e.lat, lon: e.lon }], 880, 660, { zoom: 13, scale: 2 });
      doc.addImage(mc.toDataURL('image/jpeg', 0.85), 'JPEG', M, yy, mapW, mapH);
      const tx = M + mapW + 6; let ty = yy + 4;
      doc.setFont('helvetica', 'bold'); doc.setFontSize(16);
      doc.text(e.road ? `Väg ${e.road}` : 'Ingen statlig väg', tx, ty + 2); ty += 10;
      doc.setFontSize(10);
      const rows = [
        ['MED', fmtM(e.med)], ['MOT', fmtM(e.mot)],
        ['Tid', fmtTime(e.created)],
        ['SWEREF 99 TM', `N ${Math.round(e.N)}  E ${Math.round(e.E)}`],
        ['WGS84', `${e.lat.toFixed(6)}, ${e.lon.toFixed(6)}`],
        ['Avstånd till väg', e.road ? `${Math.round(e.dist)} m` : '–'],
        ['GPS-noggrannhet', e.acc ? `±${Math.round(e.acc)} m` : '–']
      ];
      if (e.also && e.also.length) rows.splice(2, 0, ['Även vägnr', e.also.join(', ')]);
      if (e.kategori) rows.unshift(['Kategori', e.kategori]);
      if (e.kritisk) rows.unshift(['Kritiskt', e.kritisk[0].toUpperCase() + e.kritisk.slice(1)]);
      if (e.status) rows.push(['Status', e.status]);
      if (e.ersattning) rows.push(['Ersättning', e.ersattning]);
      if (e.rapportor) rows.push(['Rapportör', e.rapportor]);
      for (const [k, v] of rows) {
        doc.setFont('helvetica', 'normal'); doc.setTextColor(110); doc.text(k, tx, ty);
        doc.setTextColor(20); doc.setFont('helvetica', 'bold'); doc.text(doc.splitTextToSize(String(v), PW - M - tx - 34)[0], tx + 34, ty); ty += rows.length > 9 ? 5.3 : 6.5;
      }
      doc.setFont('helvetica', 'normal');
      yy = Math.max(yy + mapH, ty) + 8;
      doc.setFont('helvetica', 'bold'); doc.text('Notering', M, yy); yy += 5.5;
      doc.setFont('helvetica', 'normal'); doc.setFontSize(11);
      const tl = doc.splitTextToSize(e.text || '–', PW - 2 * M); doc.text(tl, M, yy); yy += tl.length * 5 + 4;
      if (e.entr_kommentar) {
        doc.setFont('helvetica', 'bold'); doc.setFontSize(10); doc.text('Entreprenörens kommentar', M, yy); yy += 5.5;
        doc.setFont('helvetica', 'normal'); doc.setFontSize(11); doc.text(doc.splitTextToSize(e.entr_kommentar, PW - 2 * M), M, yy);
      }
    }
    const n = doc.getNumberOfPages();
    for (let p = 1; p <= n; p++) { doc.setPage(p); doc.setFontSize(8); doc.setTextColor(130); doc.text(`Sida ${p} av ${n}  ·  Löpande längd enligt PMSv4-data (Trafikverket)`, PW / 2, 292, { align: 'center' }); }
    return doc.output('blob');
  }

  g.Render = { ritaSpar, mapCanvas, watermark, pdf, fmtM, fmtTime, shield };
})(window);
