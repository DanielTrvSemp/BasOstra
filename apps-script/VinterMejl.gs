/**
 * Valfri modul för morgonmejl. Kräver Vinter.gs och separat godkännande av utskick.
 * vinterInstallera skapar sändlistan och schemalägger utskick.
 * vinterProvMejl skickar ett mejl till första aktiva mottagaren.
 */

function vinterInstallera() {
  const sl = vinterSandlista_(true);
  const ut = vinterAktiveraHistorik();
  const nasta = vinterPlanera_(Date.now());
  const msg = 'Vinterrapportens mejlmodul installerad. ' + ut +
    ' Sändlistan: ' + sl.mottagare.length + ' aktiva mottagare (' + sl.url + '). Nästa mejl: ' + (nasta ? vinterTid_(nasta, 'yyyy-MM-dd HH:mm') : 'inget planerat') + '.';
  Logger.log(msg);
  return msg;
}
// Skickar rapporten nu till den första aktiva mottagaren på sändlistan
function vinterProvMejl() {
  const ut = vinterSkicka_(Date.now(), { prov: true });
  Logger.log(ut);
  return ut;
}

// ---------- Morgonmejlet ----------
function vinterMorgon() {
  const nu = Date.now();
  let ut = '';
  try {
    const inst = vinterSandlista_(true).inst;
    ut = inst.dagar.indexOf(vinterVeckodag_(vinterTid_(nu, 'yyyy-MM-dd'))) >= 0 ? vinterSkicka_(nu, {}) : 'Inget utskick i dag.';
  } catch (e) { ut = 'Fel: ' + (e && e.message || e); }
  finally { vinterPlanera_(nu); }
  Logger.log(ut);
  return ut;
}
// Ny engångstrigger till nästa utskick (inställd tid och veckodag)
function vinterPlanera_(nu) {
  ScriptApp.getProjectTriggers().filter(t => t.getHandlerFunction() === 'vinterMorgon').forEach(t => ScriptApp.deleteTrigger(t));
  let inst; try { inst = vinterSandlista_(false).inst; } catch (e) { inst = vinterInst_({}); }
  const idag = vinterTid_(nu, 'yyyy-MM-dd');
  for (let i = 0; i < 9; i++) {
    const dag = vinterDagPlus_(idag, i), t = vinterLokalTid_(dag, inst.kl[0], inst.kl[1]);
    if (t > nu + 60000 && inst.dagar.indexOf(vinterVeckodag_(dag)) >= 0) { ScriptApp.newTrigger('vinterMorgon').timeBased().at(new Date(t)).create(); return t; }
  }
  return null;
}
function vinterSkicka_(nu, opt) {
  opt = opt || {};
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(30000)) return 'Upptagen, försök igen om en stund.';
  try {
    const sl = vinterSandlista_(true);
    const mott = opt.prov ? sl.mottagare.slice(0, 1) : sl.mottagare;
    if (!mott.length) return 'Ingen aktiv mottagare på sändlistan (' + sl.url + ').';
    const data = basVinter82_();
    if (!data || !data.ok || !Array.isArray(data.stations)) return 'Vinterdata saknas: ' + (data && data.error || 'basVinter82_ svarade inte');
    const s = vinterLas_(), kalib = vinterKalib_(s, nu), verif = vinterKontroll_(s, nu), natt = vinterNatten_(s, nu, sl.inst);
    let varn; try { varn = vinterVarningar_(); } catch (e) { varn = { varmland: [], namn: [], fel: String(e && e.message || e) }; }
    const perDo = {};
    mott.forEach(m => { (perDo[m.do] = perDo[m.do] || []).push(m); });
    const skickat = [];
    Object.keys(perDo).forEach(omr => {
      const r = vinterRapport_(omr, data, s, nu, sl.inst, natt, kalib, verif, varn);
      perDo[omr].forEach(m => {
        MailApp.sendEmail({ to: m.epost, subject: r.amne + (opt.prov ? ' (prov)' : ''), htmlBody: r.html, inlineImages: r.bilder, name: 'BAS Vinterrapport' });
        skickat.push(m.epost + ' (' + omr + ')');
      });
    });
    return 'Skickat till ' + skickat.length + ': ' + skickat.join(', ');
  } finally { lock.releaseLock(); }
}

// Allt som behövs för ett driftområdes mejl
function vinterRapport_(omr, data, s, nu, inst, natt, kalib, verif, varn) {
  const idag = vinterTid_(nu, 'yyyy-MM-dd');
  const ws = data.stations.filter(w => w && w.id && vinterDo_(w.ll) === omr).map(w => {
    const ung = nu - Date.parse(w.time);
    return { w, niva: ung >= -120000 && ung <= 1800000 ? vinterNiva_(w.t, w.dew, vinterTyp_(w.rain)) : 0 };
  }).sort((a, b) => b.niva - a.niva || String(a.w.name).localeCompare(String(b.w.name)));
  const namn = {}; ws.forEach(x => { namn[x.w.id] = x.w.name; });
  const ns = vinterNattSamman_(natt, ws.map(x => x.w.id), namn);
  // Prognos: färsk SMHI-hämtning för driftområdets stationer
  const st = ws.map(x => x.w).filter(w => Array.isArray(w.ll)), fc = st.length ? vinterSmhi_(st) : [], dagar = {};
  st.forEach((w, i) => {
    if (!fc[i]) return;
    vinterDygn_(w, fc[i], nu, kalib[w.id]).forEach(x => {
      const a = dagar[x[0]] = dagar[x[0]] || { dk: x[0], p: 0, sno: 0, regn: 0, emin: null, emax: null, ors: '', hal: 0, n: 0, pop: 0, tim: 0, max: '' };
      a.n++; if (x[1] > a.p || !a.max) { a.p = Math.max(a.p, x[1]); a.ors = x[6]; a.max = w.name; }
      if (x[1] >= 0.5) a.hal++;
      a.sno = Math.max(a.sno, x[3] || 0); a.regn = Math.max(a.regn, (x[5] || 0) - (x[3] || 0)); a.pop = Math.max(a.pop, x[8] || 0); a.tim = Math.max(a.tim, x[7] || 0);
      if (x[2] != null) a.emin = a.emin == null ? x[2] : Math.min(a.emin, x[2]);
      if (x[4] != null) a.emax = a.emax == null ? x[4] : Math.max(a.emax, x[4]);
    });
  });
  let prog = Object.keys(dagar).sort().map(k => dagar[k]);
  if (prog[0] && prog[0].dk === idag && prog[0].tim < 6) prog = prog.slice(1);
  prog = prog.slice(0, 5);
  // Kamerabilder: natt och nu, stationerna med högst risk först
  const kam = ws.filter(x => /^https:\/\/api\.trafikinfo\.trafikverket\.se\//.test(x.w.photo || '')), bilder = {};
  const nuRes = kam.length ? UrlFetchApp.fetchAll(kam.map(x => ({ url: x.w.photo, muteHttpExceptions: true }))) : [];
  const par = kam.map((x, i) => {
    const b = s.bilder && s.bilder[x.w.id], p = { w: x.w, niva: x.niva, natt: null, nu: null };
    if (b && b.dag === idag) try { bilder['natt' + x.w.id] = DriveApp.getFileById(b.fil).getBlob().setName('natt' + x.w.id + '.jpg'); p.natt = { cid: 'natt' + x.w.id, tid: b.tid }; } catch (e) {}
    const r = nuRes[i];
    if (r && r.getResponseCode() === 200) { bilder['nu' + x.w.id] = r.getBlob().setName('nu' + x.w.id + '.jpg'); p.nu = { cid: 'nu' + x.w.id, tid: x.w.photoTime }; }
    return p;
  });
  const o = { omr, nu, idag, inst, ws, natt, ns, prog, verif, varn, par, namn };
  const hog = ws.filter(x => x.niva === 3).length, forh = ws.filter(x => x.niva === 2).length;
  const kortNu = hog ? 'hög risk nu' : forh ? 'förhöjd risk nu' : 'ingen hög risk nu';
  const trolig = prog.filter(d => d.p >= 0.6).map(d => vinterDagNamn_(d.dk, idag).toLowerCase());
  const amne = 'Vinterrapport ' + omr + ' · ' + vinterDatumKort_(idag) + ' · ' + kortNu + (trolig.length ? ' · trolig halka ' + vinterLista_(trolig.slice(0, 2)) : '');
  return { amne, html: vinterMejlHtml_(o), bilder };
}

// ---------- Mejlets HTML (enkla tabeller och inline-stil, så att det ser likadant ut i Outlook och Gmail) ----------
function vinterMejlHtml_(o) {
  const E = vinterEsc_, F = 'font-family:Segoe UI,Roboto,Helvetica,Arial,sans-serif;', NAVY = '#123452', GRA = '#5b6b78', LINJE = '#dfe7ea';
  const T = v => vinterTal_(v) ? (Math.round(v * 10) / 10).toString().replace('.', ',').replace('-', '−') + '°' : '–';
  const kl = t => vinterTid_(Date.parse(t) || t, 'HH.mm');
  const kap = (nr, titel, lead) => '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:26px 0 10px"><tr><td width="36" valign="top"><div style="' + F + 'width:26px;height:26px;border-radius:13px;background:' + NAVY + ';color:#fff;font-size:13px;font-weight:700;line-height:26px;text-align:center">' + nr + '</div></td><td><div style="' + F + 'font-size:18px;font-weight:700;color:' + NAVY + ';line-height:1.25">' + titel + '</div>' + (lead ? '<div style="' + F + 'font-size:13px;color:' + GRA + '">' + lead + '</div>' : '') + '</td></tr></table>';
  const p = (t, extra) => '<p style="' + F + 'font-size:14px;line-height:1.5;color:#1d2b36;margin:0 0 8px;' + (extra || '') + '">' + t + '</p>';
  const liten = t => '<p style="' + F + 'font-size:12px;line-height:1.45;color:' + GRA + ';margin:6px 0 0">' + t + '</p>';
  const chip = n => '<span style="' + F + 'font-size:12px;font-weight:700;color:' + VINTER_FARG[n] + '">' + VINTER_NIVA[n] + '</span>';
  const knapp = (url, txt) => '<a href="' + E(url) + '" style="' + F + 'display:inline-block;background:' + NAVY + ';color:#fff;text-decoration:none;font-size:14px;font-weight:600;padding:10px 16px;border-radius:8px">' + txt + '</a>';
  const n = o.ws.length, hog = o.ws.filter(x => x.niva === 3).length, forh = o.ws.filter(x => x.niva === 2).length;
  const NIVTXT = d => d.p >= 0.6 ? ['Trolig halka', 3] : d.p >= 0.3 ? ['Möjlig halka', 2] : ['Liten risk', 1];
  const kontroll = o.prog.filter(d => Math.round(d.sno) >= 3 || d.p >= 0.6).sort((a, b) => b.p - a.p);
  const vNamn = o.varn.namn.filter(x => x.niva >= 1);
  // 1 Sammanfattning
  const sum = [];
  if (vNamn.length) sum.push('<b style="color:#ffd27a">Oväder med namn:</b> ' + E(vNamn.map(x => x.namn + (x.varmland ? ' (berör Värmland)' : '')).join(', ')) + '.');
  if (o.varn.varmland.length) sum.push('<b style="color:#cfe3f3">SMHI varnar:</b> ' + E(vinterLista_(o.varn.varmland.slice(0, 3).map(v => v.nivaSv.toLowerCase() + ' varning för ' + v.typ.toLowerCase()))) + '.');
  sum.push('<b style="color:#cfe3f3">Natten:</b> ' + E(o.ns ? (o.ns.hog ? 'hög risk någon gång under natten vid ' + o.ns.hog + ' av ' + o.ns.n + ' stationer. Första kl. ' + o.ns.forst + ', flest samtidigt ' + o.ns.maxN + ' av ' + o.ns.n + ' kl. ' + o.ns.maxH : 'ingen station hade hög risk under natten') + '. Lägsta vägyta ' + T(o.ns.min) + ' (' + o.ns.minNamn + ' kl. ' + o.ns.minH + '). ' + o.ns.neder.charAt(0).toUpperCase() + o.ns.neder.slice(1) : 'inga sparade mätningar ännu') + '.');
  sum.push('<b style="color:#cfe3f3">Nu:</b> ' + E(hog ? 'hög risk på ' + hog + ' av ' + n + ' stationer' : forh ? 'förhöjd risk på ' + forh + ' av ' + n + ' stationer' : n ? 'ingen station har hög eller förhöjd risk' : 'inga stationer') + '.');
  const trolig = o.prog.filter(d => d.p >= 0.6).map(d => vinterDagNamn_(d.dk, o.idag).toLowerCase());
  sum.push('<b style="color:#cfe3f3">Prognos:</b> ' + E(trolig.length ? 'trolig halka ' + vinterLista_(trolig) : 'ingen trolig halka kommande 5 dygn') + '.');
  if (kontroll.length) sum.push('<b style="color:#cfe3f3">Kontrolldagar:</b> ' + E(vinterLista_(kontroll.map(d => vinterDagNamn_(d.dk, o.idag).toLowerCase() + ' (' + (Math.round(d.sno) >= 3 ? 'snö ca ' + Math.round(d.sno) + ' cm' : 'halka ' + Math.round(d.p * 100) + ' %') + ')'))) + '.');
  let h = '<div style="background:#eef3f5;padding:18px 10px"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:640px;margin:0 auto;background:#fff;border-radius:14px"><tr><td style="padding:22px 22px 26px">';
  h += '<div style="' + F + 'font-size:12px;letter-spacing:.06em;text-transform:uppercase;color:' + GRA + '">BAS · Vinterrapport</div>';
  h += '<div style="' + F + 'font-size:24px;font-weight:700;color:' + NAVY + ';margin:2px 0 0">' + E(o.omr) + ' Värmland</div>';
  h += '<div style="' + F + 'font-size:13px;color:' + GRA + ';margin:2px 0 0">' + E(vinterDatumLang_(o.idag)) + ' · kl. ' + kl(o.nu) + '</div>';
  h += kap(1, 'Sammanfattning', 'Det viktigaste, på en minut.');
  h += '<div style="' + F + 'background:' + NAVY + ';color:#fff;border-radius:12px;padding:12px 14px;font-size:14px;line-height:1.55">' + sum.map(x => '<div>' + x + '</div>').join('') + '</div>';
  // 2 Natten
  h += kap(2, 'Natten', 'Kl. ' + String(o.inst.natt[0]).padStart(2, '0') + '–' + String(o.inst.natt[1]).padStart(2, '0') + (o.natt.pagar ? ', pågår' : '') + '. Färg = risk timme för timme, prick = nederbörd.');
  const nRader = o.ws.filter(x => o.natt.st[x.w.id]);
  if (nRader.length) {
    const hh = o.natt.h, cell = 'width:16px;height:18px;padding:0;border:1px solid #fff;';
    let t = '<table role="presentation" cellpadding="0" cellspacing="0" style="border-collapse:collapse;' + F + 'font-size:11px"><tr><td></td>' + hh.map((x, i) => '<td style="' + cell + 'color:' + GRA + ';text-align:center">' + (i % 2 ? '' : x) + '</td>').join('') + '</tr>';
    nRader.forEach(x => {
      t += '<tr><td style="' + F + 'font-size:12px;color:#1d2b36;padding:0 8px 0 0;white-space:nowrap">' + E(x.w.name) + '</td>' + o.natt.st[x.w.id].map(v => {
        const niv = v ? vinterNiva_(v[0], v[1], v[2]) : 0, bg = v ? VINTER_FARG[niv] : '#e8edf0';
        return '<td style="' + cell + 'background:' + bg + ';text-align:center;color:#fff;font-size:10px">' + (v && v[2] ? '●' : '') + '</td>';
      }).join('') + '</tr>';
    });
    const ns = vinterNattSamman_(o.natt, nRader.map(x => x.w.id), o.namn);
    t += '<tr><td style="' + F + 'font-size:11px;font-weight:700;color:#ab2836;padding:3px 8px 0 0;white-space:nowrap">Hög risk, antal</td>' + ns.perTim.map(c => '<td style="' + F + 'font-size:10px;font-weight:700;text-align:center;padding-top:3px;color:' + (c ? '#ab2836' : '#b7c4cb') + '">' + c + '</td>').join('') + '</tr>';
    t += '</table>';
    h += '<div style="overflow-x:auto">' + t + '</div>';
    const def = [[VINTER_FARG[3], 'Hög risk', 'Ett halkvillkor är uppfyllt: nederbörd på vägyta 0 °C eller kallare, underkyld nederbörd eller frost.'],
      [VINTER_FARG[2], 'Förhöjd risk', 'Nära gränsen: nederbörd på vägyta 0 till +1 °C, eller vägytan högst 1 grad över daggpunkten.'],
      [VINTER_FARG[1], 'Låg risk', 'Inget halkvillkor uppfyllt. Betyder inte halkfritt, till exempel kan is eller snömodd ligga kvar.'],
      ['#e8edf0', 'Grå', 'Mätning saknas den timmen.'], [null, 'Prick', 'Det föll nederbörd den timmen.']];
    h += '<table role="presentation" cellpadding="0" cellspacing="0" style="margin:8px 0 0">' + def.map(d => '<tr><td valign="top" style="padding:2px 6px 2px 0"><span style="display:inline-block;width:11px;height:11px;border-radius:2px;background:' + (d[0] || '#fff') + ';' + (d[0] ? '' : 'border:1px solid #b7c4cb') + '"></span></td><td valign="top" style="' + F + 'font-size:12px;font-weight:700;padding:1px 8px 2px 0;white-space:nowrap">' + d[1] + '</td><td style="' + F + 'font-size:12px;color:' + GRA + ';padding:1px 0 2px">' + d[2] + '</td></tr>').join('') + '</table>';
  } else h += p('Natten har inga sparade mätningar ännu. Vinter.gs sparar varje timme från installationen.');
  // 3 Nu
  h += kap(3, 'Läget nu', 'Senaste mätningen vid driftområdets VViS-stationer.');
  if (o.ws.length) {
    const th = 'style="' + F + 'font-size:11px;text-transform:uppercase;letter-spacing:.04em;color:' + GRA + ';text-align:left;padding:4px 6px;border-bottom:1px solid ' + LINJE + '"';
    h += '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse"><tr><th ' + th + '>Station</th><th ' + th + '>Vägyta</th><th ' + th + '>Dagg</th><th ' + th + '>Nederbörd</th><th ' + th + '>Risk</th></tr>';
    o.ws.forEach(x => { const td = 'style="' + F + 'font-size:13px;padding:6px;border-bottom:1px solid ' + LINJE + '"'; h += '<tr><td ' + td + '>' + E(x.w.name) + '</td><td ' + td + '>' + T(x.w.t) + '</td><td ' + td + '>' + T(x.w.dew) + '</td><td ' + td + '>' + E(vinterTypText_(vinterTyp_(x.w.rain))) + '</td><td ' + td + '>' + chip(x.niva) + '</td></tr>'; });
    h += '</table>';
  } else h += p('Inga VViS-stationer i driftområdet.');
  // 4 Prognos
  h += kap(4, 'Prognos kommande 5 dygn', 'Sannolikhet för halka per dygn, och förslag på kontrolldagar.');
  o.varn.varmland.forEach(v => {
    const f = { YELLOW: ['#fff6d6', '#8a6a00'], ORANGE: ['#ffe6cc', '#9a4b00'], RED: ['#ffd9d9', '#a01818'] }[v.niva] || ['#eef3f5', NAVY];
    h += '<div style="' + F + 'background:' + f[0] + ';color:' + f[1] + ';border-radius:10px;padding:9px 12px;margin:0 0 8px;font-size:13px"><b>' + E(v.nivaSv + ' varning · ' + v.typ) + '</b> · ' + E(v.omrade) + (v.fran ? ' · ' + E(vinterTid_(Date.parse(v.fran), 'd/M HH.mm') + (v.till ? '–' + vinterTid_(Date.parse(v.till), 'd/M HH.mm') : '')) : '') + (v.text ? '<div style="margin-top:3px;color:#1d2b36">' + E(v.text) + '</div>' : '') + '</div>';
  });
  if (o.prog.length) {
    o.prog.forEach(d => {
      const niv = NIVTXT(d), lead = Math.round((Date.parse(d.dk) - Date.parse(o.idag)) / 864e5), v = (o.verif || []).filter(x => x.lead === lead)[0];
      const sak = v && v.n >= 20 && v.traff != null ? 'Säkerhet ' + v.traff + ' %' : d.p >= 0.85 || d.p <= 0.15 ? 'Säker' : d.p >= 0.7 || d.p <= 0.3 ? 'Ganska säker' : 'Osäker';
      const sno = Math.round(d.sno), ned = d.sno >= 0.5 ? 'Snö ca ' + Math.max(1, sno) + ' cm' : d.regn >= 0.5 ? 'Regn ca ' + Math.round(d.regn) + ' mm' : d.pop >= 0.3 ? 'Lite nederbörd möjlig' : 'Uppehåll';
      h += '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border:1px solid ' + LINJE + ';border-left:5px solid ' + VINTER_FARG[niv[1]] + ';border-radius:10px;margin:0 0 6px"><tr><td style="' + F + 'padding:8px 12px" valign="top"><div style="font-size:15px;font-weight:700;color:#1d2b36">' + E(vinterDagNamn_(d.dk, o.idag)) + ' <span style="font-weight:400;font-size:12px;color:' + GRA + '">' + (+d.dk.slice(8)) + '/' + (+d.dk.slice(5, 7)) + '</span></div><div style="font-size:13px;color:#1d2b36;margin-top:2px">' + E(ned) + ' · vägyta ca ' + T(d.emin) + (d.emax != null && Math.abs(d.emax - d.emin) >= 0.05 ? ' till ' + T(d.emax) : '') + '</div><div style="font-size:12px;color:' + GRA + '">' + (d.hal ? d.hal + ' av ' + d.n + ' stationer över 50 %' : 'Högst vid ' + E(d.max)) + (d.p >= 0.3 && d.ors ? ' · ' + E(vinterOrsak_(d.ors)) : '') + ' · ' + sak + '</div></td><td width="110" align="right" valign="top" style="' + F + 'padding:8px 12px"><div style="font-size:22px;font-weight:700;color:' + VINTER_FARG[niv[1]] + '">' + Math.round(d.p * 100) + ' %</div><div style="font-size:11px;font-weight:600;color:' + VINTER_FARG[niv[1]] + '">' + niv[0] + '</div></td></tr></table>';
    });
  } else h += p('SMHI:s prognos kunde inte hämtas.');
  h += '<div style="margin:12px 0 0">' + knapp(o.inst.bas, 'Öppna hela rapporten med prognoskartan') + '</div>';
  h += liten('Prognoskartan över Skandinavien, väglag, trafikhändelser och förklaringen av nivåerna finns i rapporten i BAS.');
  // 5 Kamerabilder natt och nu, två stationer per rad
  if (o.par.length) {
    h += kap(5, 'Kamerabilder natt och nu', 'Har vägen plogats och halkbekämpats sedan natten?');
    const bild = (x, b, txt) => b ? '<img src="cid:' + b.cid + '" width="140" style="display:block;width:100%;max-width:150px;height:auto;border-radius:6px" alt="' + E(x.w.name + ' ' + txt) + '"><div style="' + F + 'font-size:10px;color:' + GRA + ';margin:2px 0 0">' + txt + ' ' + kl(b.tid) + '</div>' : '<div style="' + F + 'background:#f2f5f6;border-radius:6px;padding:22px 4px;text-align:center;font-size:11px;color:' + GRA + '">' + txt + ': ingen bild</div>';
    h += '<table role="presentation" width="100%" cellpadding="0" cellspacing="0">';
    for (let i = 0; i < o.par.length; i += 2) {
      h += '<tr>' + [o.par[i], o.par[i + 1]].map(x => x ? '<td width="50%" valign="top" style="padding:0 6px 12px 0"><div style="' + F + 'font-size:12px;margin:0 0 4px"><b>' + E(x.w.name) + '</b> · ' + chip(x.niva) + '</div><table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td width="50%" valign="top" style="padding-right:3px">' + bild(x, x.natt, 'Natten') + '</td><td width="50%" valign="top" style="padding-left:3px">' + bild(x, x.nu, 'Nu') + '</td></tr></table></td>' : '<td width="50%"></td>').join('') + '</tr>';
    }
    h += '</table>';
    if (!o.par.some(x => x.natt)) h += liten('Nattbilden sparas kl. ' + String(o.inst.bildKl).padStart(2, '0') + ' och finns från första natten efter installationen.');
  }
  // Sidfot
  h += '<div style="border-top:1px solid ' + LINJE + ';margin:22px 0 0;padding:12px 0 0">' + liten('Underlag: Trafikverket (VViS, kameror) och SMHI (prognos och varningar). Bedömningen är ett stöd för planering och ersätter inte kontroll på plats.') +
    liten('Hur siffrorna räknas fram och hur mycket man kan lita på dem står i kapitel 7 i rapporten i BAS.') +
    liten('Du får mejlet eftersom du står på sändlistan i arket ”' + E(VINTER_SAND.namn) + '”. Utskick ' + E(vinterDagarText_(o.inst.dagar)) + ' kl. ' + String(o.inst.kl[0]).padStart(2, '0') + '.' + String(o.inst.kl[1]).padStart(2, '0') + '.') + '</div>';
  h += '</td></tr></table></div>';
  return h;
}

