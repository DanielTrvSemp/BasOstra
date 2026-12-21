// Rapport per vägnummer (eller dagsrapport över flera vägar): karta med alla punkter, lista och bildsidor
(function (g) {
  'use strict';
  const TILE = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
  const statColor = s => Status.farg(s);
  const statShort = s => Status.norm(s);
  const num = v => { const t = String(v ?? '').replace(/\D/g, ''); return t ? +t : null; };
  const fmt = v => v == null ? '' : Math.round(v).toLocaleString('sv-SE').replace(/ /g, ' ');
  const kontoKort = k => { const m = /^([\d.]+)\s*(?:\((?:OR|R)\))?\s*(.*)$/.exec(k || ''); return m ? `${m[1]} ${m[2]}`.trim() : (k || ''); };
  const hex = c => [parseInt(c.slice(1, 3), 16), parseInt(c.slice(3, 5), 16), parseInt(c.slice(5, 7), 16)];
  // Inventering (version 36): arbetet (Nysättning räcke …) och den kritiska nivån kommer färdiga från appen
  const arbTxt = p => p.arbete || (p.konto ? kontoKort(p.konto) : 'Utan arbete');
  const kritTxt = p => p.kritisk ? p.kritisk.n : '–';

  const lon2x = (lon, z) => (lon + 180) / 360 * 256 * 2 ** z;
  const lat2y = (lat, z) => { const s = Math.sin(lat * Math.PI / 180); return (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * 256 * 2 ** z; };
  function loadTile(z, x, y) {
    return new Promise(res => {
      const img = new Image(); img.crossOrigin = 'anonymous';
      const to = setTimeout(() => res(null), 6000);
      img.onload = () => { clearTimeout(to); res(img); }; img.onerror = () => { clearTimeout(to); res(null); };
      img.src = TILE.replace('{z}', z).replace('{x}', x).replace('{y}', y);
    });
  }

  // ---------- Kartan på försättsbladet ----------
  async function mapImage(road, items, W, H) {
    const mains = Array.isArray(road) ? road : [road]; // dagsrapport: alla vägar med punkter
    const s = 2; // pixeltäthet
    const side = 0.21 * W, inner = W - 2 * side - 40; // plats för etiketter på sidorna
    const cv = document.createElement('canvas'); cv.width = W; cv.height = H;
    const ctx = cv.getContext('2d');
    // allt som ska synas
    const geo = [];
    items.forEach(it => { geo.push(it.pos); if (it.seg) it.seg.forEach(p => geo.push(p)); });
    if (geo.length === 1) { const p = geo[0]; geo.push([p[0] + 0.01, p[1] + 0.02], [p[0] - 0.01, p[1] - 0.02]); }
    const lats = geo.map(p => p[0]), lons = geo.map(p => p[1]);
    let z;
    for (z = 16; z > 6; z--) {
      const dx = (lon2x(Math.max(...lons), z) - lon2x(Math.min(...lons), z)) * s;
      const dy = (lat2y(Math.min(...lats), z) - lat2y(Math.max(...lats), z)) * s;
      if (dx < inner * 0.92 && dy < H * 0.82) break;
    }
    const cx = (lon2x(Math.max(...lons), z) + lon2x(Math.min(...lons), z)) / 2;
    const cy = (lat2y(Math.max(...lats), z) + lat2y(Math.min(...lats), z)) / 2;
    const px = (lat, lon) => [(lon2x(lon, z) - cx) * s + W / 2, (lat2y(lat, z) - cy) * s + H / 2];

    ctx.fillStyle = '#eef1ea'; ctx.fillRect(0, 0, W, H);
    const tx0 = Math.floor((cx - W / 2 / s) / 256), tx1 = Math.floor((cx + W / 2 / s) / 256);
    const ty0 = Math.floor((cy - H / 2 / s) / 256), ty1 = Math.floor((cy + H / 2 / s) / 256);
    const jobs = [];
    for (let tx = tx0; tx <= tx1; tx++) for (let ty = ty0; ty <= ty1; ty++) jobs.push(loadTile(z, tx, ty).then(img => ({ img, tx, ty })));
    let tiles = 0;
    for (const t of await Promise.all(jobs)) if (t.img) { tiles++; ctx.drawImage(t.img, (t.tx * 256 - cx) * s + W / 2, (t.ty * 256 - cy) * s + H / 2, 256 * s, 256 * s); }
    if (tiles) { ctx.fillStyle = 'rgba(255,255,255,.25)'; ctx.fillRect(0, 0, W, H); }

    // statliga vägar runt omkring (tunt) och den aktuella vägen (tydligt)
    const [cLat, cLon] = [(Math.max(...lats) + Math.min(...lats)) / 2, (Math.max(...lons) + Math.min(...lons)) / 2];
    const sw = Sweref.toSweref(cLat, cLon);
    const radius = Math.max(W, H) / s * 156543 * Math.cos(cLat * Math.PI / 180) / 2 ** z;
    const near = Engine.candidates(sw[0], sw[1], Math.min(radius, 80000));
    const line = (ll, color, w, dash) => {
      ctx.save(); ctx.strokeStyle = color; ctx.lineWidth = w; ctx.lineCap = 'round'; ctx.lineJoin = 'round'; if (dash) ctx.setLineDash(dash);
      ctx.beginPath(); ll.forEach((p, i) => { const q = px(p[0], p[1]); i ? ctx.lineTo(q[0], q[1]) : ctx.moveTo(q[0], q[1]); }); ctx.stroke(); ctx.restore();
    };
    if (!tiles) for (const c of near) if (!mains.includes(c.road)) line(Engine.latlngs(c.road), '#b9bfb5', 2 * s);
    for (const r of mains) line(Engine.latlngs(r), 'rgba(29,95,180,.22)', 12 * s);
    for (const r of mains) line(Engine.latlngs(r), '#1d5fb4', 2.5 * s);
    // sträckor (prickade) och punkter
    for (const it of items) if (it.seg) {
      const seg = it.med > it.till ? it.seg.slice().reverse() : it.seg;
        Render.ritaSpar(ctx, seg.map(p => px(p[0], p[1])), it.sida, statColor(it.status), s, true);
const e = it.seg[it.seg.length - 1], q = px(e[0], e[1]);
      ctx.save(); ctx.fillStyle = statColor(it.status); ctx.strokeStyle = '#fff'; ctx.lineWidth = 2 * s;
      ctx.beginPath(); ctx.rect(q[0] - 6 * s, q[1] - 6 * s, 12 * s, 12 * s); ctx.fill(); ctx.stroke(); ctx.restore();
    }
    // vägskyltar
    const used = [];
    for (const c of near) {
      const isMain = mains.includes(c.road);
      if (!isMain && c.cls === 'l' && z < 11) continue;
      for (const p of Engine.labelPoints(c.road)) {
        const q = px(p[0], p[1]);
        if (q[0] < side + 20 || q[0] > W - side - 20 || q[1] < 20 || q[1] > H - 20) continue;
        if (used.some(u => Math.hypot(u[0] - q[0], u[1] - q[1]) < (isMain ? 160 : 110) * s / 2)) continue;
        used.push(q); Render.shield(ctx, q[0], q[1], c.name, c.cls, s * (isMain ? 1.15 : 0.9));
      }
    }
    for (const it of items) {
      const [x, y] = px(it.pos[0], it.pos[1]);
      ctx.save(); ctx.fillStyle = statColor(it.status); ctx.strokeStyle = '#fff'; ctx.lineWidth = 2.5 * s;
      ctx.beginPath(); ctx.arc(x, y, 11 * s, 0, 7); ctx.fill(); ctx.stroke();
      ctx.fillStyle = '#fff';
      ctx.font = `bold ${11 * s}px Helvetica, Arial`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(String(it.nr), x, y + 0.5 * s);
      ctx.restore();
      it.px = [x, y];
    }

    // etiketter med pilar
    const boxW = side - 10, fs = 10.5 * s, lh = fs * 1.25;
    const prep = it => {
      ctx.font = `bold ${fs}px Helvetica, Arial`;
      const head = `${it.inv ? 'ID ' + it.nr : it.nr + '.'}  ${it.konto ? kontoKort(it.konto) : (it.vad || '–')}`;
      const l1 = wrap(ctx, head, boxW - 16 * s, 2);
      ctx.font = `${fs * 0.9}px Helvetica, Arial`;
      const sek = it.till != null ? `${fmt(it.med)}–${fmt(it.till)}` : fmt(it.med);
      const l2 = [`${it.vagLbl ? 'Väg ' + it.vagLbl + ' · ' : 'Sektion '}${sek}${it.sida ? ' · ' + it.sida : ''}`];
      return { l1, l2, h: (l1.length + l2.length) * lh + 10 * s };
    };
    for (const sideName of ['L', 'R']) {
      const list = items.filter(it => (it.px[0] < W / 2) === (sideName === 'L')).sort((a, b) => a.px[1] - b.px[1]);
      list.forEach(it => it.lab = prep(it));
      const total = list.reduce((a, it) => a + it.lab.h + 8 * s, 0);
      let scale = total > H - 20 ? (H - 20) / total : 1;
      // placera nära punktens höjd men utan överlapp
      let y = 10;
      list.forEach(it => { const want = it.px[1] - it.lab.h / 2; it.ly = Math.max(y, Math.min(want, H - 10 - it.lab.h)); y = it.ly + it.lab.h * scale + 8 * s; });
      for (let i = list.length - 2; i >= 0; i--) if (list[i].ly + list[i].lab.h + 8 * s > list[i + 1].ly) list[i].ly = Math.max(10, list[i + 1].ly - list[i].lab.h - 8 * s);
      for (const it of list) {
        const bx = sideName === 'L' ? 12 : W - 12 - boxW, by = it.ly;
        const ax = sideName === 'L' ? bx + boxW : bx, ay = by + it.lab.h / 2;
        // pil
        ctx.save(); ctx.strokeStyle = '#333'; ctx.fillStyle = '#333'; ctx.lineWidth = 1.6 * s;
        const [tx, ty] = it.px, ang = Math.atan2(ty - ay, tx - ax), r = 13 * s;
        const ex = tx - Math.cos(ang) * r, ey = ty - Math.sin(ang) * r;
        ctx.beginPath(); ctx.moveTo(ax, ay); ctx.lineTo(ex, ey); ctx.stroke();
        ctx.beginPath(); ctx.moveTo(ex, ey); ctx.lineTo(ex - Math.cos(ang - 0.4) * 9 * s, ey - Math.sin(ang - 0.4) * 9 * s);
        ctx.lineTo(ex - Math.cos(ang + 0.4) * 9 * s, ey - Math.sin(ang + 0.4) * 9 * s); ctx.closePath(); ctx.fill(); ctx.restore();
        // ruta
        ctx.save(); ctx.fillStyle = 'rgba(255,255,255,.96)'; ctx.strokeStyle = '#c9ced6'; ctx.lineWidth = 1.2 * s;
        roundRect(ctx, bx, by, boxW, it.lab.h, 6 * s); ctx.fill(); ctx.stroke();
        ctx.fillStyle = statColor(it.status); ctx.fillRect(bx, by + 3 * s, 5 * s, it.lab.h - 6 * s);
        let yy = by + 5 * s + fs;
        ctx.fillStyle = '#111'; ctx.font = `bold ${fs}px Helvetica, Arial`;
        it.lab.l1.forEach(t => { ctx.fillText(t, bx + 12 * s, yy); yy += lh; });
        ctx.fillStyle = '#555'; ctx.font = `${fs * 0.9}px Helvetica, Arial`;
        it.lab.l2.forEach(t => { ctx.fillText(t, bx + 12 * s, yy); yy += lh; });
        ctx.restore();
      }
    }
    ctx.font = `${9 * s}px Helvetica, Arial`; ctx.fillStyle = 'rgba(255,255,255,.85)';
    const attr = tiles ? '© OpenStreetMap · vägdata Trafikverket PMSv4' : 'Vägdata Trafikverket PMSv4';
    const aw = ctx.measureText(attr).width + 8 * s; ctx.fillRect(W - aw, H - 14 * s, aw, 14 * s);
    ctx.fillStyle = '#333'; ctx.textAlign = 'right'; ctx.fillText(attr, W - 4 * s, H - 4 * s);
    return cv;
  }
  function roundRect(ctx, x, y, w, h, r) { ctx.beginPath(); ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r); ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath(); }
  function wrap(ctx, text, maxW, maxLines) {
    const words = String(text).split(/\s+/).filter(Boolean), lines = []; let cur = '';
    for (const w of words) { const t = cur ? cur + ' ' + w : w; if (ctx.measureText(t).width > maxW && cur) { lines.push(cur); cur = w; } else cur = t; }
    if (cur) lines.push(cur);
    if (lines.length > maxLines) { lines.length = maxLines; lines[maxLines - 1] = lines[maxLines - 1].replace(/\s*\S*$/, '') + ' …'; }
    return lines;
  }
  const blobToDataURL = b => new Promise(res => { const r = new FileReader(); r.onload = () => res(r.result); r.readAsDataURL(b); });
  async function shrink(blob, max, q) {
    const bmp = await createImageBitmap(blob); const k = Math.min(1, max / Math.max(bmp.width, bmp.height));
    const cv = document.createElement('canvas'); cv.width = Math.round(bmp.width * k); cv.height = Math.round(bmp.height * k);
    cv.getContext('2d').drawImage(bmp, 0, 0, cv.width, cv.height);
    return { url: cv.toDataURL('image/jpeg', q || 0.82), w: cv.width, h: cv.height };
  }

  // ---------- PDF ----------
  function sidnummer(doc) {
    const pages = doc.getNumberOfPages();
    for (let i = 1; i <= pages; i++) { doc.setPage(i); doc.setFontSize(7.5); doc.setTextColor(130); doc.text(`Sida ${i} av ${pages} · Sektion = löpande längd MED enligt PMSv4-data`, 297 / 2, 210 - 3, { align: 'center' }); }
  }
  // opts.dag = 'ÅÅÅÅ-MM-DD' ger en dagsrapport: alla punkter i rows, sorterade per väg och sektion
  const vagNr = v => parseFloat(String(v || '').replace(/^E/i, '')) || 1e9;
  async function make(roadName, rows, opts) {
    opts = opts || {};
    const progress = opts.progress || (() => {});
    const dag = opts.dag || null;
    const road = dag ? null : Engine.findRoad(roadName);
    if (!dag && !road) throw new Error(`Väg ${roadName} finns inte i vägdatan`);
    let list = dag ? rows.slice() : rows.filter(p => String(p.vag).trim() === String(roadName).trim());
    if (opts.onlyOpen) list = list.filter(p => !Status.stangd(p.status));
    const inv = !!opts.inv;
    const sekOrd = (a, b) => (a.med ?? 1e9) - (b.med ?? 1e9) || (a.till ?? 0) - (b.till ?? 0);
    list = list.map(p => ({ ...p, med: num(p.med), till: num(p.till), R: Engine.findRoad(p.vag) }))
      .sort(inv ? (a, b) => (a.nr || 0) - (b.nr || 0) : dag ? (a, b) => vagNr(a.vag) - vagNr(b.vag) || String(a.vag).localeCompare(String(b.vag), 'sv') || sekOrd(a, b) : sekOrd);
    if (!list.length) throw new Error(dag ? 'Inga punkter den dagen' : 'Inga punkter att visa för väg ' + roadName);
    list.forEach((p, i) => {
      p.nr = inv ? (p.nr || i + 1) : i + 1; p.inv = inv;
      if (dag) p.vagLbl = String(p.vag || '–');
      const R = p.R, pt = R && p.med != null ? Engine.pointAt(R, Math.min(p.med, R.lm), 'med') : null;
      p.pos = pt ? Sweref.toWgs(pt.E, pt.N) : null;
      if (p.pos && p.till != null && p.till !== p.med) {
        p.seg = Engine.segment(R, p.med, p.till);
      }
    });
    const onMap = list.filter(p => p.pos);

    // bilder
    const ids = []; list.forEach(p => (p.bilder ? String(p.bilder).split(/[,\s]+/).filter(Boolean) : []).forEach(id => ids.push([p, id])));
    let done = 0;
    for (const p of list) p.imgs = [];
    const queue = ids.slice();
    async function worker() {
      while (queue.length) {
        const [p, id] = queue.shift();
        try { const b = await Ark.bild(id); p.imgs.push({ id, big: await shrink(b, 1600, 0.82), small: await shrink(b, 360, 0.7) }); } catch (e) { console.warn('bild', id, e); }
        progress(`Hämtar bilder (${++done} av ${ids.length}) …`);
      }
    }
    if (ids.length) { progress(`Hämtar bilder (0 av ${ids.length}) …`); await Promise.all([worker(), worker(), worker()]); }

    progress('Ritar kartan …');
    const { jsPDF } = await laddaPdf();
    const doc = opts.doc || new jsPDF({ unit: 'mm', format: 'a4', orientation: 'landscape' });
    if (opts.doc) doc.addPage();   // samlad rapport: varje väg börjar på en ny sida
    const PW = 297, PH = 210, M = 10;
    const today = new Date().toISOString().slice(0, 10);
    const doCnt = {}; list.forEach(p => { if (p.do) doCnt[p.do] = (doCnt[p.do] || 0) + 1; });
    const doName = opts.doNamn || Object.keys(doCnt).sort((a, b) => doCnt[b] - doCnt[a])[0] || 'Östra';
    const titel = (inv ? 'Inventering ' : '') + (dag ? `Dagsrapport ${dag}` : `${inv ? 'väg' : 'Väg'} ${/\//.test(roadName) ? String(roadName).trim() : road.name}`); // 62/Ransäter = rastplats
    const vagar = [...new Set(list.map(p => String(p.vag || '–')))];
    const header = t => {
      doc.setFillColor(29, 95, 180); doc.rect(0, 0, PW, 13, 'F');
      doc.setTextColor(255); doc.setFont('helvetica', 'bold'); doc.setFontSize(12); doc.text(t, M, 8.7);
      doc.setFont('helvetica', 'normal'); doc.setFontSize(9); doc.text(`${inv ? (Object.keys(doCnt).length > 1 ? Object.keys(doCnt).join(', ') : doName) : doName} Värmland · ${today}`, PW - M, 8.7, { align: 'right' });
      doc.setTextColor(20);
    };

    if (inv) {
      // sida 1: sammanställning per typ (konto) och sida
      header(`${titel} – sammanställning`);
      const sum = {}, tot = { n: 0, m: 0 };
      list.forEach(p => {
        const k = arbTxt(p), sd = p.sida || '–';
        const o = sum[k] = sum[k] || { n: 0, m: 0, sidor: {} };
        const l = p.till != null && p.med != null ? Math.abs(p.till - p.med) : 0;
        o.n++; o.m += l; tot.n++; tot.m += l;
        const so = o.sidor[sd] = o.sidor[sd] || { n: 0, m: 0 }; so.n++; so.m += l;
      });
      doc.setFontSize(10);
      doc.text(`${list.length} ID på väg ${road.name}, sektion ${fmt(Math.min(...list.map(p => p.med ?? 1e9)))}–${fmt(Math.max(...list.map(p => p.till ?? p.med ?? 0)))}. ID 1 har lägst MED.`, M, 21);
      let yy = 28;
      const k1 = M, k2 = M + 120, k3 = M + 160, k4 = M + 200;
      doc.setFillColor(233, 237, 243); doc.rect(M, yy, 230, 7, 'F'); doc.setFont('helvetica', 'bold'); doc.setFontSize(9);
      doc.text('Arbete', k1 + 1.5, yy + 4.8); doc.text('Sida', k2, yy + 4.8); doc.text('Antal ID', k3, yy + 4.8); doc.text('Meter', k4, yy + 4.8);
      doc.setFont('helvetica', 'normal'); yy += 7;
      for (const [k, o] of Object.entries(sum).sort((a, b) => a[0].localeCompare(b[0], 'sv'))) {
        const sidor = Object.entries(o.sidor).sort();
        for (const [i, [sd, so]] of sidor.entries()) {
          if (yy > PH - 20) { doc.addPage(); header(`${titel} – sammanställning (forts.)`); yy = 20; }
          doc.setFont('helvetica', i ? 'normal' : 'bold'); doc.text(i ? '' : doc.splitTextToSize(k, 115)[0], k1 + 1.5, yy + 5);
          doc.setFont('helvetica', 'normal'); doc.text(sd, k2, yy + 5); doc.text(String(so.n), k3, yy + 5); doc.text(so.m ? fmt(so.m) + ' m' : '–', k4, yy + 5);
          yy += 7; doc.setDrawColor(230); doc.line(M, yy, M + 230, yy);
        }
      }
      doc.setFont('helvetica', 'bold'); doc.text('Totalt', k1 + 1.5, yy + 5.5); doc.text(String(tot.n), k3, yy + 5.5); doc.text(tot.m ? fmt(tot.m) + ' m' : '–', k4, yy + 5.5);
      doc.setFont('helvetica', 'normal'); doc.setFontSize(8.5); doc.setTextColor(90);
      doc.text('Meter = Till sektion minus Sektion MED för ID som är sträckor.', M, yy + 13); doc.setTextColor(20);
      doc.addPage();
    }
    // sida 1: karta
    header(inv ? `${titel} – karta med ID` : dag ? `${titel} – ${doName} Värmland` : `${titel} – åtgärdslista`);
    const cnt = {}; list.forEach(p => { const k = statShort(p.status) || '–'; cnt[k] = (cnt[k] || 0) + 1; });
    doc.setFontSize(10);
    doc.text(`${list.length} ${list.length === 1 ? 'punkt' : 'punkter'}${opts.onlyOpen ? ' (öppna)' : ''}${dag ? (opts.andrade ? ' inlagda eller ändrade' : ' inlagda') + ` · ${vagar.length === 1 ? 'väg' : 'vägar'} ${vagar.join(', ')}` : ''} · ` + Object.entries(cnt).map(([k, v]) => `${k}: ${v}`).join(' · '), M, 19, { maxWidth: PW - 2 * M });
    if (onMap.length) {
      let mc;
      try { mc = await mapImage(dag ? [...new Set(onMap.map(p => p.R))] : road, onMap, 2340, 1300); }
      catch (err) { console.warn('Rapportkarta', err); }
      const mw = PW - 2 * M, mh = mw * 1300 / 2340;
      if (mc) doc.addImage(mc.toDataURL('image/jpeg', 0.85), 'JPEG', M, 22, mw, mh);
      else doc.text('Kartbilden kunde inte skapas. Se listan för sektionerna.', M, 30);
      // teckenförklaring
      let lx = M, ly = 22 + mh + 6;
      doc.setFontSize(8.5);
      Status.namn.filter(t => list.some(p => Status.norm(p.status) === t)).forEach(t => {
        doc.setFillColor(...hex(Status.farg(t))); doc.circle(lx + 1.6, ly - 1.2, 1.6, 'F'); doc.setTextColor(60); doc.text(t, lx + 4.5, ly); lx += doc.getTextWidth(t) + 11;
      });
      doc.setDrawColor(80); doc.setLineDashPattern([0.4, 1.4], 0); doc.setLineWidth(0.8); doc.line(lx, ly - 1.2, lx + 9, ly - 1.2); doc.setLineDashPattern([], 0);
      doc.text('Prickad linje = sträcka (fyrkant = slut)', lx + 11, ly);
      const miss = list.length - onMap.length;
      if (miss) doc.text(`${miss} punkt(er) saknar sektion och syns bara i listan.`, PW - M, ly, { align: 'right' });
      doc.setTextColor(20);
    }

    // lista
    progress('Skapar listan …');
    const cols = (inv
      ? [['nr', 'ID', 12], ['sida', 'Sida', 11], ['med', 'Från', 18], ['till', 'Till', 18], ['langd', 'Längd', 16], ['krit', 'Kritiskt', 20], ['arb', 'Arbete', 42], ['vad', 'Vad', 115], ['bild', 'Bild', 25]]
      : dag
      ? [['nr', 'Nr', 10], ['vag', 'Väg', 24], ['med', 'Sektion', 19], ['till', 'Till', 15], ['sida', 'Sida', 10], ['vad', 'Vad', 60], ['konto', 'Arbete / Konto', 50], ['status', 'Status', 32], ['inlagd', 'Inlagd', 31], ['bild', 'Bild', 25]]
      : [['nr', 'Nr', 10], ['med', 'Sektion', 22], ['till', 'Till', 16], ['sida', 'Sida', 10], ['vad', 'Vad', 70], ['konto', 'Arbete / Konto', 58], ['status', 'Status', 34], ['inlagd', 'Inlagd', 32], ['bild', 'Bild', 25]])
      .map(([k, t, w]) => ({ k, t, w }));
    const bredd = k => cols.find(c => c.k === k).w;
    const drawHead = y => {
      doc.setFillColor(233, 237, 243); doc.rect(M, y, PW - 2 * M, 7, 'F');
      doc.setFont('helvetica', 'bold'); doc.setFontSize(8.5); let x = M + 1.5;
      cols.forEach(c => { doc.text(c.t, x, y + 4.8); x += c.w; }); doc.setFont('helvetica', 'normal');
      return y + 7;
    };
    doc.addPage(); header(inv ? `${titel} – alla ID` : dag ? `${titel} – lista per väg` : `${titel} – lista i stigande sektion`);
    let y = drawHead(17);
    for (const p of list) {
      doc.setFontSize(8.5);
      const cell = {
        vag: doc.splitTextToSize(p.vagLbl || '', (dag ? bredd('vag') : 20) - 2),
        vad: doc.splitTextToSize(p.vad || '–', bredd('vad') - 3), konto: inv ? [] : doc.splitTextToSize(p.konto || '–', bredd('konto') - 3),
        inlagd: inv ? [] : doc.splitTextToSize([p.inlagd, p.av].filter(Boolean).join(' · '), bredd('inlagd') - 3),
        forslag: [], arb: inv ? doc.splitTextToSize(arbTxt(p), bredd('arb') - 3) : []
      };
      if (inv) cell.vad = doc.splitTextToSize([p.vad, p.fri].filter(Boolean).join(' · ') || '–', bredd('vad') - 3);
      const thumb = p.imgs && p.imgs[0];
      const rh = Math.max(9, Math.max(cell.vad.length, inv ? cell.arb.length : cell.konto.length, cell.inlagd.length, cell.forslag.length, dag ? cell.vag.length : 1) * 3.8 + 4, thumb ? 18 : 0);
      if (y + rh > PH - 12) { doc.addPage(); header(`${titel} – lista (forts.)`); y = drawHead(17); }
      doc.setDrawColor(225); doc.setLineWidth(0.2); doc.line(M, y + rh, PW - M, y + rh);
      let x = M + 1.5; const ty = y + 4.8;
      for (const c of cols) {
        if (c.k === 'nr') { doc.setFont('helvetica', 'bold'); doc.text(String(p.nr), x, ty); doc.setFont('helvetica', 'normal'); }
        else if (c.k === 'vag') { doc.setFont('helvetica', 'bold'); doc.text(cell.vag, x, ty); doc.setFont('helvetica', 'normal'); }
        else if (c.k === 'med') doc.text(fmt(p.med) || '–', x, ty);
        else if (c.k === 'till') doc.text(p.till != null ? fmt(p.till) : '', x, ty);
        else if (c.k === 'sida') doc.text(p.sida || '', x, ty);
        else if (c.k === 'vad' || c.k === 'konto' || c.k === 'inlagd' || c.k === 'forslag' || c.k === 'arb') doc.text(cell[c.k], x, ty);
        else if (c.k === 'krit') {
          if (p.kritisk) { doc.setFillColor(...hex(p.kritisk.f)); doc.roundedRect(x - 0.5, y + 1.5, c.w - 4, 5.5, 1, 1, 'F'); doc.setTextColor(p.kritisk.f === '#e3b100' ? 40 : 255); doc.setFont('helvetica', 'bold'); doc.setFontSize(7.5); doc.text(p.kritisk.n, x + 0.8, y + 5.2); doc.setFont('helvetica', 'normal'); doc.setTextColor(20); doc.setFontSize(8.5); }
          else doc.text('–', x, ty);
        }
        else if (c.k === 'langd') doc.text(p.till != null && p.med != null ? fmt(Math.abs(p.till - p.med)) + ' m' : '', x, ty);
        else if (c.k === 'status') {
          doc.setFillColor(...hex(statColor(p.status))); doc.roundedRect(x - 0.5, y + 1.5, c.w - 3, 5.5, 1, 1, 'F');
          doc.setTextColor(255); doc.setFontSize(7.5);
          doc.text(doc.splitTextToSize(statShort(p.status) || '–', c.w - 4)[0], x + 0.8, y + 5.2); doc.setTextColor(20); doc.setFontSize(8.5);
        } else if (c.k === 'bild' && thumb) { const h = 16, w = Math.min(c.w - 3, h * thumb.small.w / thumb.small.h); doc.addImage(thumb.small.url, 'JPEG', x, y + 1, w, h); }
        x += c.w;
      }
      if (p.imgs && p.imgs.length > 1) { doc.setFontSize(7); doc.setTextColor(110); doc.text(`+${p.imgs.length - 1}`, PW - M - 1, y + rh - 1.5, { align: 'right' }); doc.setTextColor(20); }
      y += rh;
    }

    // bildsidor
    const withImgs = inv ? list : list.filter(p => p.imgs && p.imgs.length);
    for (const p of withImgs) {
      progress(`Lägger in bilder (${inv ? 'ID' : 'punkt'} ${p.nr}) …`);
      doc.addPage(); header(`${titel} – ${inv ? 'ID' : 'punkt'} ${p.nr}${dag ? ' · väg ' + p.vagLbl : ''}`);
      doc.setFontSize(12); doc.setFont('helvetica', 'bold');
      doc.text(`${inv ? 'ID ' + p.nr : p.nr + '.'}  ${dag ? 'Väg ' + p.vagLbl + '  ' : ''}Sektion ${p.till != null ? fmt(p.med) + '–' + fmt(p.till) : fmt(p.med)}${p.sida ? '  ' + p.sida : ''}${inv && p.till != null && p.med != null ? '  (' + fmt(Math.abs(p.till - p.med)) + ' m)' : ''}   ${inv ? arbTxt(p) : p.konto ? kontoKort(p.konto) : ''}`, M, 21);
      doc.setFont('helvetica', 'normal'); doc.setFontSize(9.5);
      doc.text(doc.splitTextToSize(`${p.vad || ''}   ·   ${statShort(p.status)}   ·   ${[p.inlagd, p.av].filter(Boolean).join(' ')}   ·   ${p.id || ''}`, PW - 2 * M)[0], M, 27);
      let top = 31;
      if (inv) {
        doc.setFont('helvetica', 'bold'); doc.text('Kritiskt:', M, 33); doc.setFont('helvetica', 'normal');
        const fl = doc.splitTextToSize(kritTxt(p) + (p.fri ? '   ·   ' + p.fri : ''), PW - 2 * M - 34).slice(0, 3); doc.text(fl, M + 34, 33);
        top = 33 + fl.length * 4.5;
        if (p.gatuvy && /^https:\/\/www\.google\.com\/maps\//.test(p.gatuvy)) {
          doc.setTextColor(29, 95, 180); doc.textWithLink('Öppna den sparade gatuvyn i Google Maps', M, top + 1, { url: p.gatuvy }); doc.setTextColor(20); top += 5;
        }
        top += 2;
        if (!p.imgs.length) { doc.setFontSize(10); doc.setTextColor(120); doc.text('Inga bilder än – lägg till på plats.', M, top + 8); doc.setTextColor(20); continue; }
      }
      const imgs = p.imgs.slice(0, 4), n = imgs.length, aw = PW - 2 * M, ah = PH - top - 8;
      const grid = n === 1 ? [1, 1] : n === 2 ? [2, 1] : [2, 2];
      const cw = (aw - (grid[0] - 1) * 4) / grid[0], ch = (ah - (grid[1] - 1) * 4) / grid[1];
      imgs.forEach((im, i) => {
        const gx = i % grid[0], gy = Math.floor(i / grid[0]);
        let w = cw, h = w * im.big.h / im.big.w; if (h > ch) { h = ch; w = h * im.big.w / im.big.h; }
        doc.addImage(im.big.url, 'JPEG', M + gx * (cw + 4) + (cw - w) / 2, top + gy * (ch + 4) + (ch - h) / 2, w, h);
      });
      if (p.imgs.length > 4) { doc.setFontSize(8); doc.text(`${p.imgs.length - 4} bilder till finns i arket.`, PW - M, PH - 4, { align: 'right' }); }
    }

    if (opts.doc) return null;   // samlad rapport: sidnumren sätts när alla vägar är med
    sidnummer(doc);
    return doc.output('blob');
  }

  // Inventering: en rapport per väg. rows har nr (ID), langd, arbete och kritisk nivå från appen.
  const inventering = (road, rows, opts) => { const r = String(road).split('/')[0].trim(); return make(r, rows.map(p => ({ ...p, vag: r })), { ...(opts || {}), inv: true }); };
  // Samlad inventeringsrapport (version 36): försättsblad med alla valda vägar, sedan varje väg som i en vanlig inventeringsrapport.
  // grupper = [{ road, rows }] i den ordning de ska komma.
  async function inventeringSamlad(grupper, opts) {
    opts = opts || {};
    const progress = opts.progress || (() => {});
    if (!grupper.length) throw new Error('Inga vägar valda');
    if (grupper.length === 1) return inventering(grupper[0].road, grupper[0].rows, opts);
    const { jsPDF } = await laddaPdf();
    const doc = new jsPDF({ unit: 'mm', format: 'a4', orientation: 'landscape' });
    const PW = 297, PH = 210, M = 10, today = new Date().toISOString().slice(0, 10);
    const arbeten = [...new Set(grupper.flatMap(g => g.rows.map(arbTxt)))].sort((a, b) => a.localeCompare(b, 'sv'));
    const huvud = t => {
      doc.setFillColor(29, 95, 180); doc.rect(0, 0, PW, 13, 'F');
      doc.setTextColor(255); doc.setFont('helvetica', 'bold'); doc.setFontSize(12); doc.text(t, M, 8.7);
      doc.setFont('helvetica', 'normal'); doc.setFontSize(9); doc.text(`Värmland · ${today}`, PW - M, 8.7, { align: 'right' }); doc.setTextColor(20);
    };
    huvud('Inventering – samlad rapport');
    const tot = { n: 0, m: 0, a: {} };
    doc.setFontSize(10);
    doc.text(`${grupper.reduce((a, g) => a + g.rows.length, 0)} ID på ${grupper.length} vägar. Meter = Till sektion minus Sektion MED. Varje väg har egna sidor efter den här.`, M, 21);
    const kolB = Math.min(38, (PW - 2 * M - 60) / Math.max(arbeten.length + 1, 1));
    let yy = 28;
    const rubrik = () => {
      doc.setFillColor(233, 237, 243); doc.rect(M, yy, PW - 2 * M, 7, 'F'); doc.setFont('helvetica', 'bold'); doc.setFontSize(8.5);
      doc.text('Väg', M + 1.5, yy + 4.8); doc.text('Antal ID', M + 22, yy + 4.8);
      arbeten.forEach((a, i) => doc.text(doc.splitTextToSize(a, kolB - 2)[0], M + 45 + i * kolB, yy + 4.8));
      doc.text('Totalt', M + 45 + arbeten.length * kolB, yy + 4.8); doc.setFont('helvetica', 'normal'); yy += 7;
    };
    rubrik();
    for (const g of grupper) {
      if (yy > PH - 20) { doc.addPage(); huvud('Inventering – samlad rapport (forts.)'); yy = 20; rubrik(); }
      const per = {}; let m = 0;
      g.rows.forEach(p => { const a = arbTxt(p), l = p.langd || 0; per[a] = (per[a] || 0) + l; m += l; tot.a[a] = (tot.a[a] || 0) + l; });
      tot.n += g.rows.length; tot.m += m;
      doc.setFontSize(9); doc.setFont('helvetica', 'bold'); doc.text(String(g.road), M + 1.5, yy + 5); doc.setFont('helvetica', 'normal');
      doc.text(String(g.rows.length), M + 22, yy + 5);
      arbeten.forEach((a, i) => doc.text(per[a] ? fmt(per[a]) + ' m' : '–', M + 45 + i * kolB, yy + 5));
      doc.text(m ? fmt(m) + ' m' : '–', M + 45 + arbeten.length * kolB, yy + 5);
      yy += 7; doc.setDrawColor(230); doc.line(M, yy, PW - M, yy);
    }
    doc.setFont('helvetica', 'bold'); doc.text('Alla vägar', M + 1.5, yy + 5.5); doc.text(String(tot.n), M + 22, yy + 5.5);
    arbeten.forEach((a, i) => doc.text(tot.a[a] ? fmt(tot.a[a]) + ' m' : '–', M + 45 + i * kolB, yy + 5.5));
    doc.text(tot.m ? fmt(tot.m) + ' m' : '–', M + 45 + arbeten.length * kolB, yy + 5.5); doc.setFont('helvetica', 'normal');
    for (const [i, g] of grupper.entries()) {
      const r = String(g.road).split('/')[0].trim();
      await make(r, g.rows.map(p => ({ ...p, vag: r })), { ...opts, inv: true, doc, progress: t => progress(`Väg ${r} (${i + 1} av ${grupper.length}): ${t}`) });
    }
    sidnummer(doc);
    return doc.output('blob');
  }
  // Excel att mängda i (version 36): en flik, väg för väg (stigande vägnummer) och i varje väg stigande sektion.
  // Startsektion, slutsektion och meter bredvid varandra, sedan summa för vägen och en tom rad före nästa väg.
  function inventeringExcel(grupper) {
    const rub = ['Väg', 'Startsektion (MED)', 'Slutsektion (MED)', 'Meter', 'Arbete', 'Sida', 'Kritiskt', 'Vad', 'ID', 'Driftområde', 'Inlagd', 'Gatuvy', 'Punkt-ID'];
    const rader = [rub], feta = [0];
    const ord = grupper.slice().sort((a, b) => vagNr(a.road) - vagNr(b.road) || String(a.road).localeCompare(String(b.road), 'sv'));
    let alla = 0, allaN = 0;
    for (const g of ord) {
      const r = String(g.road).split('/')[0].trim();
      const l = g.rows.map(p => ({ ...p, med: num(p.med), till: num(p.till) }))
        .sort((a, b) => (a.med ?? 1e9) - (b.med ?? 1e9) || (a.till ?? 0) - (b.till ?? 0));
      let m = 0;
      l.forEach(p => {
        const a = p.till != null && p.med != null ? Math.min(p.med, p.till) : p.med, b = p.till != null && p.med != null ? Math.max(p.med, p.till) : null;
        const lang = b != null ? b - a : null; m += lang || 0;
        rader.push([r, a, b, lang, arbTxt(p), p.sida || '', p.kritisk ? p.kritisk.v : '', [p.vad, p.fri].filter(Boolean).join(' · '), p.nr ?? '', p.do || '', p.inlagd || '', p.gatuvy || '', p.id || '']);
      });
      alla += m; allaN += l.length;
      feta.push(rader.length);
      rader.push([`Summa väg ${r}`, '', '', m || 0, `${l.length} ID`, '', '', '', '', '', '', '', '']);
      rader.push([]);
    }
    feta.push(rader.length);
    rader.push(['Alla vägar', '', '', alla || 0, `${allaN} ID`, '', '', '', '', '', '', '', '']);
    return Xlsx.bok([{ namn: 'Inventering', rader, bredder: [12, 17, 17, 9, 20, 7, 11, 44, 6, 12, 17, 22, 11], feta }]);
  }
  async function reservRapport(rows, cause) {
    console.warn('Ordinarie rapport kunde inte skapas', cause);
    const { jsPDF } = await laddaPdf();
    const doc = new jsPDF({ unit: 'mm', format: 'a4' });
    let y = 18;
    const rubrik = () => {
      doc.setFont('helvetica', 'bold'); doc.setFontSize(14);
      doc.text('BAS - förenklad rapport', 14, y); y += 8;
      doc.setFont('helvetica', 'normal'); doc.setFontSize(9);
      doc.text('Karta och bilder kunde inte inkluderas.', 14, y); y += 9;
    };
    rubrik();
    for (const p of rows) {
      const text = [
        'Väg ' + (p.vag || '-'), 'MED ' + fmt(num(p.med)),
        p.till != null ? 'Till ' + fmt(num(p.till)) : '', p.sida || '',
        p.arbete || p.konto || '', p.vad || '', p.fri || '', p.id || ''
      ].filter(Boolean).join(' - ');
      const lines = doc.splitTextToSize(text, 180);
      for (const line of lines) {
        if (y > 280) { doc.addPage(); y = 18; rubrik(); }
        doc.text(line, 14, y); y += 4.5;
      }
      y += 3;
    }
    return doc.output('blob');
  }
  const sakerMake = async (road, rows, opts) => {
    try { return await make(road, rows, opts); }
    catch (e) { return reservRapport(rows.map(p => ({ ...p, vag: p.vag || road })), e); }
  };
  const sakerInv = async (road, rows, opts) => {
    try { return await inventering(road, rows, opts); }
    catch (e) { return reservRapport(rows.map(p => ({ ...p, vag: p.vag || road })), e); }
  };
  const sakerSamlad = async (groups, opts) => {
    try { return await inventeringSamlad(groups, opts); }
    catch (e) { return reservRapport(groups.flatMap(g => g.rows.map(p => ({ ...p, vag: p.vag || g.road }))), e); }
  };
  g.Report = { make: sakerMake, mapImage, inventering: sakerInv, inventeringSamlad: sakerSamlad, inventeringExcel };
})(window);
