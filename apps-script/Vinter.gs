/**
 * BAS Värmland · Vinter.gs · version 2 (Claude, 2026-12-25)
 *
 * Självkalibrering och kontroll av vinterrapportens prognos för kommande 5 dygn.
 * Egen fil i samma Apps Script-projekt som Kod.gs. Den ändrar ingen funktion i Kod.gs.
 *
 * Så fungerar den
 * - vinterTimme() körs varje timme (timtrigger). Den sparar VViS-mätningarna för Värmland
 *   och en gång per dygn (fran kl. 06) BAS egen 5-dygnsprognos per station.
 * - Ur mätningarna lärs varje stations vanliga skillnad mellan vägyta och luft, timme för timme.
 * - Prognoserna jämförs med utfallet. Det ger säkerheten i procent per prognosdygn.
 * - Resultatet läggs till i vinterrapportens svar som fältet "prognos". Det sker genom att
 *   basVinter82_ (vinterrapporten i Kod.gs) får ett skal här nedan. Finns inte basVinter82_
 *   händer ingenting.
 * - Data sparas i en fil i samma Drive-mapp som arket: "BAS vinterprognos (data).json".
 * - Version 2: vinterrapporten får också VViS-stationer i grannlänen (fältet "grannar"), så att
 *   kapitlet "På väg in" kan visa vädret i den riktning det kommer ifrån. Läser samma
 *   Trafikverket-nyckel som Kod.gs (TRAFIKVERKET_APIKEY), ändrar den inte.
 *
 * Installera: Lägg till filen (+ → Skript → Vinter), klistra in, Spara, kör vinterInstallera.
 * Ta bort: kör vinterAvinstallera. Filen i Drive finns kvar tills den tas bort för hand.
 */

const VINTER = { fil: 'BAS vinterprognos (data).json', dagar: 16, kontrollDagar: 14, prognosTimme: 6, cache: 'basWXP1', version: 2 };
const VINTER_GRANNAR = { cache: 'basWXG2', sek: 600, lat: [57.9, 62.1], lon: [10.9, 16.4] };
const VINTER_SMHI = 'air_temperature,wind_speed,relative_humidity,precipitation_amount_mean,precipitation_amount_max,probability_of_precipitation,precipitation_frozen_part,predominant_precipitation_type_at_surface';

// ---------- Skal runt vinterrapporten (ingen ändring i Kod.gs) ----------
var BAS_VINTER_ORIG = typeof basVinter82_ === 'function' ? basVinter82_ : null;
if (BAS_VINTER_ORIG) {
  basVinter82_ = function () {
    const d = BAS_VINTER_ORIG.apply(this, arguments);
    if (d && d.ok) {
      try { d.prognos = basVinterPrognos_(); } catch (e) { d.prognosFel = String(e && e.message || e); }
      try { d.grannar = vinterGrannar_(); } catch (e) { d.grannar = []; d.grannarFel = String(e && e.message || e); }
    }
    return d;
  };
}

// ---------- Grannstationer för "På väg in" ----------
// VViS-stationer utanför Värmland inom ca 150 km från länsgränsen (Västra Götaland, Örebro, Dalarna m.fl.).
// Bara de fält som rapporten använder, cachat 10 minuter.
function vinterGrannar_() {
  const cache = CacheService.getScriptCache(), hit = cache.get(VINTER_GRANNAR.cache);
  if (hit) return JSON.parse(hit);
  const key = PropertiesService.getScriptProperties().getProperty('TRAFIKVERKET_APIKEY');
  if (!key) return [];
  const falt = ['Id', 'Name', 'Deleted', 'Geometry.WGS84', 'Observation.Sample', 'Observation.Surface.Temperature.Value', 'Observation.Air.Temperature.Value', 'Observation.Air.Dewpoint.Value', 'Observation.Weather.Precipitation'];
  const fraga = med => ({ url: 'https://api.trafikinfo.trafikverket.se/v2/data.json', method: 'post', contentType: 'application/xml', muteHttpExceptions: true,
    payload: '<REQUEST><LOGIN authenticationkey="' + key + '"/><QUERY objecttype="WeatherMeasurepoint" schemaversion="2" limit="2000"><FILTER></FILTER>' + (med ? falt.map(f => '<INCLUDE>' + f + '</INCLUDE>').join('') : '') + '</QUERY></REQUEST>' });
  const las = r => { try { if (r.getResponseCode() !== 200) return null; const a = JSON.parse(r.getContentText()).RESPONSE.RESULT[0].WeatherMeasurepoint; return Array.isArray(a) ? a : null; } catch (e) { return null; } };
  const f = fraga(true);
  let alla = las(UrlFetchApp.fetch(f.url, f));
  if (!alla) { const g = fraga(false); alla = las(UrlFetchApp.fetch(g.url, g)); }   // om urvalet av fält inte godtas
  if (!alla) throw Error('Trafikverket svarade inte för grannstationerna');
  const loc = x => { const m = String(x.Geometry && x.Geometry.WGS84 || '').match(/([0-9.]+)\s+([0-9.]+)/); return m ? [+m[2], +m[1]] : null; };
  const G = VINTER_GRANNAR, ut = [];
  alla.forEach(w => {
    if (!w || w.Deleted || /^17/.test(String(w.Id))) return;
    const ll = loc(w); if (!ll || ll[0] < G.lat[0] || ll[0] > G.lat[1] || ll[1] < G.lon[0] || ll[1] > G.lon[1]) return;
    const o = w.Observation || {}, a = o.Air || {}, v = x => x && typeof x.Value === 'number' ? x.Value : null;
    ut.push({ id: String(w.Id), name: w.Name, ll: ll, time: o.Sample, t: v(o.Surface && o.Surface.Temperature), air: v(a.Temperature), dew: v(a.Dewpoint), rain: o.Weather && o.Weather.Precipitation, granne: true });
  });
  const json = JSON.stringify(ut);
  if (json.length < 90000) try { cache.put(G.cache, json, G.sek); } catch (e) {}
  return ut;
}

// ---------- Installation ----------
function vinterInstallera() {
  vinterAvinstallera();
  ScriptApp.newTrigger('vinterTimme').timeBased().everyHours(1).create();
  const ut = vinterTimme();
  const krok = BAS_VINTER_ORIG ? 'vinterrapporten får prognosdata' : 'basVinter82_ saknas – vinterrapporten får ingen prognosdata';
  Logger.log('Vinter.gs version ' + VINTER.version + ' installerad. Timtrigger skapad, ' + krok + '. ' + ut);
  return ut;
}
function vinterAvinstallera() {
  ScriptApp.getProjectTriggers().filter(t => t.getHandlerFunction() === 'vinterTimme').forEach(t => ScriptApp.deleteTrigger(t));
  CacheService.getScriptCache().remove(VINTER.cache);
}
// Visar läget i loggen: antal stationer, mätningar, prognoser och kontrollen per prognosdygn
function vinterProv() {
  const s = vinterLas_(), sam = vinterSammanfatta_(s, Date.now());
  const msg = { stationer: Object.keys(s.obs).length, timmar: Object.values(s.obs).reduce((n, o) => n + Object.keys(o).length, 0),
    prognoser: Object.keys(s.fc).sort(), kalibrerade: Object.values(sam.kalib).filter(k => k.some(v => v != null)).length, kontroll: sam.verif };
  try { const g = vinterGrannar_(); msg.grannar = g.length; msg.grannarLan = [...new Set(g.map(w => w.id.slice(0, 2)))].sort(); } catch (e) { msg.grannarFel = String(e && e.message || e); }
  Logger.log(JSON.stringify(msg));
  return msg;
}

// ---------- Timjobbet ----------
function vinterTimme(arg) {
  const nu = typeof arg === 'number' ? arg : Date.now();
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) return 'Upptagen, försöker nästa timme.';
  try {
    const orig = BAS_VINTER_ORIG || (typeof basVinter82_ === 'function' ? basVinter82_ : null);
    if (!orig) return 'basVinter82_ saknas i Kod.gs.';
    const data = orig();
    if (!data || !data.ok || !Array.isArray(data.stations)) return 'Vinterdata saknas: ' + (data && data.error || 'okänt fel');
    const s = vinterLas_();
    let nyaObs = 0;
    for (const w of data.stations) {
      if (!w || !w.id) continue;
      s.st[w.id] = { n: w.name || '', ll: w.ll || null };
      const t = Date.parse(w.time);
      if (!(nu - t >= -120000 && nu - t <= 2400000) || !vinterTal_(w.t)) continue;
      const k = vinterTid_(t, 'yyyy-MM-dd HH');
      (s.obs[w.id] = s.obs[w.id] || {})[k] = [vinterR_(w.t), vinterR_(w.air), vinterR_(w.dew), vinterVat_(w.rain)];
      nyaObs++;
    }
    // Rensa gamla mätningar och prognoser
    const grans = vinterTid_(nu - VINTER.dagar * 864e5, 'yyyy-MM-dd');
    for (const id of Object.keys(s.obs)) for (const k of Object.keys(s.obs[id])) if (k.slice(0, 10) < grans) delete s.obs[id][k];
    for (const k of Object.keys(s.fc)) if (k < grans) delete s.fc[k];
    // En prognos per dygn, fran kl. 06 svensk tid
    const idag = vinterTid_(nu, 'yyyy-MM-dd');
    let progn = '';
    if (!s.fc[idag] && +vinterTid_(nu, 'H') >= VINTER.prognosTimme) {
      const kalib = vinterKalib_(s, nu), st = data.stations.filter(w => w && w.id && Array.isArray(w.ll));
      const svar = vinterSmhi_(st);
      const d = {};
      st.forEach((w, i) => { if (svar[i]) d[w.id] = vinterDygn_(w, svar[i], nu, kalib[w.id]); });
      s.fc[idag] = { at: new Date(nu).toISOString(), d };
      progn = ' Prognos sparad för ' + Object.keys(d).length + ' av ' + st.length + ' stationer.';
    }
    s.uppdaterad = new Date(nu).toISOString();
    vinterSpara_(s);
    CacheService.getScriptCache().put(VINTER.cache, JSON.stringify(vinterSammanfatta_(s, nu)), 3600);
    return nyaObs + ' mätningar sparade.' + progn;
  } finally { lock.releaseLock(); }
}

// Det som vinterrapporten får: skillnad yta–luft per station och timme, och kontrollen per prognosdygn
function basVinterPrognos_() {
  const c = CacheService.getScriptCache(), hit = c.get(VINTER.cache);
  if (hit) return JSON.parse(hit);
  const sam = vinterSammanfatta_(vinterLas_(), Date.now());
  try { c.put(VINTER.cache, JSON.stringify(sam), 3600); } catch (e) {}
  return sam;
}

// ---------- Kalibrering och kontroll ----------
function vinterKalib_(s, nu) {
  const fran = vinterTid_(nu - VINTER.kontrollDagar * 864e5, 'yyyy-MM-dd'), ut = {};
  for (const id of Object.keys(s.obs)) {
    const sum = new Array(24).fill(0), n = new Array(24).fill(0);
    for (const [k, o] of Object.entries(s.obs[id])) {
      if (k.slice(0, 10) < fran || o[1] == null || o[0] == null) continue;
      const h = +k.slice(11, 13); sum[h] += o[0] - o[1]; n[h]++;
    }
    ut[id] = sum.map((v, h) => n[h] >= 3 ? Math.round(Math.max(-8, Math.min(8, v / n[h])) * 10) / 10 : null);
  }
  return ut;
}
function vinterHalka_(o) {
  const [t, , dew, wet] = o;
  return wet === 2 || (wet === 1 && t <= 0) || (t < 0 && dew != null && t <= dew);
}
function vinterKontroll_(s, nu) {
  const idag = vinterTid_(nu, 'yyyy-MM-dd'), fran = vinterTid_(nu - VINTER.kontrollDagar * 864e5, 'yyyy-MM-dd');
  const acc = [0, 1, 2, 3, 4].map(lead => ({ lead, n: 0, traff: 0, fel: 0, brier: 0, halka: 0 }));
  // Utfallet per station och dygn. För dagens prognos (dygn 0) räknas bara timmarna efter att prognosen gjordes.
  const utfall = (id, dk, franTimme) => {
    const obs = s.obs[id] || {}; let min = Infinity, halka = false, timmar = 0;
    for (let h = 0; h < 24; h++) {
      const k = dk + ' ' + (h < 10 ? '0' : '') + h, o = obs[k];
      if (!o || k < franTimme) continue;
      min = Math.min(min, o[0]); halka = halka || vinterHalka_(o); timmar++;
    }
    return { min, halka, timmar, krav: franTimme > dk + ' 00' ? Math.max(6, (24 - +franTimme.slice(11, 13)) - 4) : 16 };
  };
  for (const [utf, f] of Object.entries(s.fc)) {
    if (utf < fran) continue;
    const start = f.at ? vinterTid_(Date.parse(f.at), 'yyyy-MM-dd HH') : utf + ' 00';
    for (const [id, rader] of Object.entries(f.d || {})) for (const [dk, p, estMin] of rader) {
      if (dk >= idag) continue;
      const lead = Math.round((Date.parse(dk) - Date.parse(utf)) / 864e5);
      if (!(lead >= 0 && lead <= 4)) continue;
      const x = utfall(id, dk, lead === 0 ? start : dk + ' 00');
      if (x.timmar < x.krav) continue;
      const a = acc[lead], obs = x.halka ? 1 : 0;
      a.n++; a.traff += (p >= 0.5) === x.halka ? 1 : 0; a.brier += (p - obs) * (p - obs); a.halka += obs;
      if (estMin != null) a.fel += Math.abs(estMin - x.min);
    }
  }
  return acc.map(a => ({ lead: a.lead, n: a.n, traff: a.n ? Math.round(100 * a.traff / a.n) : null,
    fel: a.n ? Math.round(10 * a.fel / a.n) / 10 : null, brier: a.n ? Math.round(1000 * a.brier / a.n) / 1000 : null, halka: a.halka }));
}
function vinterSammanfatta_(s, nu) {
  return { v: VINTER.version, at: s.uppdaterad || null, kalib: vinterKalib_(s, nu), verif: vinterKontroll_(s, nu),
    dygn: Object.keys(s.fc).length, sedan: Object.keys(s.fc).sort()[0] || null };
}

// ---------- Samma beräkning som i appens vinter.js (dygn) ----------
function vinterPhi_(z) { const t = 1 / (1 + 0.2316419 * Math.abs(z)), d = 0.3989423 * Math.exp(-z * z / 2), q = d * t * (0.3193815 + t * (-0.3565638 + t * (1.781478 + t * (-1.821256 + t * 1.330274)))); return z > 0 ? 1 - q : q; }
function vinterSigma_(h) { return Math.min(4, 1.2 + 0.03 * Math.max(0, h)); }
function vinterDagg_(t, rh) { if (!vinterTal_(t) || !(rh > 0 && rh <= 100)) return null; const a = 17.62, b = 243.12, g = Math.log(rh / 100) + a * t / (b + t); return b * g / (a - g); }
function vinterDygn_(w, j, nu, kal) {
  const num = v => typeof v === 'number' && isFinite(v) && v !== 9999 ? v : null;
  const rows = (j.timeSeries || j.timeseries || []).map(r => ({ t: Date.parse(r.time), d: r.data || {} })).filter(r => isFinite(r.t)).sort((a, b) => a.t - b.t);
  const yta = vinterTal_(w.t) && vinterTal_(w.air), off0 = yta ? w.t - w.air : 0, ut = {};
  for (const r of rows) {
    if (r.t <= nu) continue;
    const d = r.d, air = num(d.air_temperature); if (air == null) continue;
    const h = (r.t - nu) / 3600000, k = Math.exp(-h / 12), hod = +vinterTid_(r.t, 'H');
    const est = air + off0 * k + (1 - k) * (kal && kal[hod] != null ? kal[hod] : 0), sd = vinterSigma_(h);
    const code = num(d.predominant_precipitation_type_at_surface), pop = Math.max(0, Math.min(1, (num(d.probability_of_precipitation) || 0) / 100));
    const dew = vinterDagg_(air, num(d.relative_humidity));
    const pCold = vinterPhi_((0 - est) / sd), pFz = code === 3 || code === 12 ? pop : 0, pWet = pop * pCold;
    const pFrost = dew != null ? vinterPhi_((0 - est) / sd) * vinterPhi_((dew - est) / Math.min(2, 0.8 + 0.01 * h)) * (1 - pop) : 0;
    const p = Math.max(pFz, pWet, pFrost), dk = vinterTid_(r.t, 'yyyy-MM-dd'), x = ut[dk] || (ut[dk] = [dk, 0, null]);
    x[1] = Math.max(x[1], p); x[2] = x[2] == null ? est : Math.min(x[2], est);
  }
  return Object.values(ut).sort((a, b) => a[0] < b[0] ? -1 : 1).slice(0, 6).map(x => [x[0], Math.round(x[1] * 100) / 100, x[2] == null ? null : vinterR_(x[2])]);
}

// ---------- Hjälpfunktioner ----------
function vinterSmhi_(st) {
  const req = st.map(w => ({ url: 'https://opendata-download-metfcst.smhi.se/api/category/snow1g/version/1/geotype/point/lon/' + w.ll[1].toFixed(5) + '/lat/' + w.ll[0].toFixed(5) + '/data.json?timeseries=130&parameters=' + VINTER_SMHI, muteHttpExceptions: true }));
  const ut = [];
  for (let i = 0; i < req.length; i += 20) {
    let res; try { res = UrlFetchApp.fetchAll(req.slice(i, i + 20)); } catch (e) { res = []; }
    for (let k = 0; k < Math.min(20, req.length - i); k++) {
      try { const r = res[k]; ut[i + k] = r && r.getResponseCode() === 200 ? JSON.parse(r.getContentText()) : null; } catch (e) { ut[i + k] = null; }
    }
  }
  return ut;
}
function vinterFil_() {
  const ark = SpreadsheetApp.getActive(), mapp = DriveApp.getFileById(ark.getId()).getParents().next();
  const it = mapp.getFilesByName(VINTER.fil);
  return it.hasNext() ? it.next() : mapp.createFile(VINTER.fil, JSON.stringify({ v: VINTER.version, st: {}, obs: {}, fc: {} }), 'application/json');
}
function vinterLas_() {
  try { const s = JSON.parse(vinterFil_().getBlob().getDataAsString()); s.st = s.st || {}; s.obs = s.obs || {}; s.fc = s.fc || {}; return s; }
  catch (e) { return { v: VINTER.version, st: {}, obs: {}, fc: {} }; }
}
function vinterSpara_(s) { s.v = VINTER.version; vinterFil_().setContent(JSON.stringify(s)); }
function vinterTid_(t, f) { return Utilities.formatDate(new Date(t), 'Europe/Stockholm', f); }
function vinterTal_(v) { return typeof v === 'number' && isFinite(v) && v >= -60 && v <= 65; }
function vinterR_(v) { return vinterTal_(v) ? Math.round(v * 10) / 10 : null; }
function vinterVat_(r) {
  const p = String(r == null ? '' : r).toLowerCase().replace(/[\s_-]/g, '');
  if (/^freezing(rain|drizzle)$/.test(p)) return 2;
  return ['', 'no', 'none'].includes(p) ? 0 : 1;
}
