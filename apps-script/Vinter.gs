/**
 * BAS Värmland · Vinter.gs · version 3 (Claude, 2026-12-25)
 *
 * Vinterrapportens server-del. Egen fil i samma Apps Script-projekt som Kod.gs. Ändrar ingen funktion i Kod.gs.
 *
 * Det här gör filen
 * - vinterTimme() körs varje timme. Den sparar VViS-mätningarna för Värmland (vägyta, luft, daggpunkt,
 *   nederbörd) och en gång per dygn (från kl. 06) BAS egen 5-dygnsprognos per station.
 * - Ur mätningarna lärs varje stations skillnad mellan vägyta och luft, och prognoserna jämförs med utfallet.
 *   Det ger säkerheten i procent per prognosdygn.
 * - Natten: rapporten får nattens timmar per station (standard kl. 18–07).
 * - Nattbilder: kl. 04 sparas en kamerabild per station i driftområdena på sändlistan, i mappen
 *   "BAS vinterrapport – nattbilder". Bilderna raderas efter 3 dygn. Trafikverket ger bara den senaste bilden,
 *   därför måste nattbilden sparas för att kunna jämföras med bilden nu.
 * - Grannstationer i grannlänen för "Närmast i vindriktningen".
 * - Sändlista: arket "BAS vinterrapport – sändlista" i samma Drive-mapp som arket. Varje aktiv mottagare får
 *   rapporten för sitt driftområde som mejl, standard måndag–fredag kl. 08.00 (flik Inställningar).
 * - Allt läggs till i vinterrapportens svar genom ett skal runt basVinter82_ i Kod.gs.
 *
 * Installera: + → Skript → Vinter, klistra in, Spara, kör vinterInstallera och godkänn behörigheterna.
 *             Gör sedan Ny version på båda implementeringarna.
 * Prova mejlet: kör vinterProvMejl. Det skickar rapporten nu till den första aktiva mottagaren på sändlistan.
 * Ta bort: kör vinterAvinstallera. Filerna i Drive finns kvar tills de tas bort för hand.
 */

const VINTER = { fil: 'BAS vinterprognos (data).json', dagar: 16, kontrollDagar: 14, prognosTimme: 6, cache: 'basWXP1', version: 3 };
const VINTER_GRANNAR = { cache: 'basWXG2', sek: 600, lat: [57.9, 62.1], lon: [10.9, 16.4] };
const VINTER_SMHI = 'air_temperature,wind_speed,relative_humidity,precipitation_amount_mean,precipitation_amount_max,probability_of_precipitation,precipitation_frozen_part,predominant_precipitation_type_at_surface';
const VINTER_SAND = { namn: 'BAS vinterrapport – sändlista', mapp: 'BAS vinterrapport – nattbilder', egenskap: 'VINTER_SANDLISTA', cache: 'basWXS3', bildDygn: 3, natt: 'basWXN3', varn: 'basWXV3' };
const VINTER_STD = [
  ['Skicka kl', '08:00', 'När mejlet skickas, svensk tid.'],
  ['Dagar', 'mån–fre', 'Till exempel mån–fre, alla dagar eller mån, ons, fre.'],
  ['Natten', '18–07', 'Timmarna som räknas som natten i rapporten.'],
  ['Nattbild kl', '04', 'När nattbilden sparas från varje kamera.'],
  ['BAS (länk)', 'https://danieltrvsemp.github.io/BasOstra/', 'Länk till appen i mejlet.']
];
const VINTER_FARG = ['#647483', '#155a88', '#ac5e00', '#ab2836'], VINTER_NIVA = ['Okänt', 'Låg risk', 'Förhöjd risk', 'Hög risk'];

// Driftområde per km-ruta i SWEREF99TM, framräknat ur appens vägmotor (roads.js + do.js). Samma DO som appen visar.
const VINTER_DO = {"E0":310000,"N1":6775000,"C":1000,"nx":164,"ny":267,"DO":["Norra","Västra","Östra","Sydvästra","Sydöstra"],"r":[".,a2w,.1n","a2x,.1n","a2y,.1m","a2y,.1m","a2y,.1m","a2y,.1m","a2y,.1m","a2x,.1n","a2x,.1n","a2w,.1o","a2w,.1o","a2v,.1p","a2u,.1q","a2u,.1q","a2v,.1p","a2w,.1o","a2x,.1n","a2y,.1m",".,a2y,.1l",".2,a2y,.1k",".3,a2x,.1k",".4,a2x,.1j",".5,a2w,.1j",".6,a2w,.1i",".7,a2w,.1h",".8,a2w,.1g",".9,a2w,.1f",".9,a2x,.1e",".8,a2z,.1d",".7,a31,.1c",".6,a33,.1b",".5,a35,.1a",".5,a36,.19",".5,a37,.18",".4,a39,.17",".4,a3a,.16",".5,a3a,.15",".5,a3b,.14",".6,a3b,.13",".7,a3b,.12",".6,a3d,.11",".6,a3e,.10",".5,a3g,.z",".5,a3h,.y",".5,a3i,.x",".5,a3j,.w",".6,a3j,.v",".6,a3k,.u",".7,a3k,.t",".8,a3k,.s",".9,a3k,.r",".a,a3k,.q",".b,a3k,.p",".c,a3k,.o",".c,a3l,.n",".c,a3m,.m",".b,a3o,.l",".b,a3p,.k",".b,a3q,.j",".b,a3r,.i",".b,a3s,.h",".b,a3t,.g",".c,a3t,.f",".d,a3t,.e",".e,a3r,c,.e",".f,a3o,c4,.d",".g,a3m,c6,.c",".h,a30,cs,.b",".i,a2z,ct,.a",".h,a30,cu,.9",".g,a31,cv,.8",".f,a32,cw,.7",".e,a31,cz,.6",".d,a32,c10,.5",".c,a32,c12,.4",".c,a31,c14,.3",".b,a31,c16,.2",".b,a30,c18,.",".b,a2z,c1a",".b,a2z,c1a",".b,a2y,c1b",".b,a2x,c1c",".b,a2x,c1c",".a,a2x,c1d",".9,a2y,c1d",".8,a2y,c1e",".7,a2z,c1e",".6,a31,c1d",".6,a31,c1d",".6,a30,c1e",".6,a30,c1e",".6,a30,c1e",".6,a31,c1d",".6,a33,c1b",".7,a32,c1b",".7,a33,c1a",".8,a32,c1a",".7,be,a2p,c1a",".6,bh,a2o,c19",".5,bj,a12,b,a1l,c18",".4,bl,at,b,a3,b4,a1m,c18",".3,b1m,a1o,c17",".2,b1n,a1o,c17",".,b1o,a1o,c17","b1p,a1o,c17","b1o,a1p,c17","b1o,a1o,c18","b1p,a1n,c18","b1p,a1n,c18","b1q,a1m,c18","b1q,a1n,c17","b1r,a1l,c18","b1r,a1l,c18","b1s,a1k,c18","b1s,a1j,c19","b1s,a1i,c1a","b1t,a1h,c1a","b1u,a1a,c3,a3,c1a","b1v,av,c,ad,c3,a2,c1b","b1x,ar,c3,ac,c1h","b1y,ao,c6,aa,c1i","b1z,al,c8,a9,c1j","b1z,al,c9,a8,c1j","b1z,al,c9,a7,c1k","b1z,am,c8,a2,c,a4,c1k","b20,aj,ce,a,c1m","b21,ai,c21","b21,ai,c21","b21,ai,c21","b21,aj,c20","b21,ai,c21","b22,ag,c22","b22,ag,c22","b22,ag,c22","b23,af,c22","b23,ag,c21","b24,ae,c22","b24,af,c21","b25,ae,c21","b26,ae,c20","b2a,a5,e,a2,e3,c1z","b2b,a3,e8,c1y","b2c,a2,ea,c1w","b2c,a2,ea,c1w","b2f,e9,c1w","dg,b1v,a,b3,ea,c1v","dj,b1r,a4,eb,c1v","dl,b1n,a7,eb,c1u","dm,b1n,a6,ed,c1s","dn,b1o,a4,ee,c8,e3,c1g","dn,b1p,a3,ee,c6,e5,c1g","do,b1o,a,eg,c6,e6,c1f","dp,b1o,eh,c4,e9,c1d","dq,b1n,ej,c,ea,c1d","dp,b1o,eu,c1d","dp,b1o,eu,c1d","do,b1o,ev,c1d","dn,b1o,ev,c1e","dn,b1o,ev,c1e","dn,b1o,ew,c1d","dn,b1o,ew,c1d","dn,b1o,ey,c1b","dn,b1o,ey,c1b","dn,b1p,ex,c1b","dn,b1o,ex,c1c","dn,b1o,ex,c1c","dn,b1p,ex,c1b","do,b1o,ez,c19","dp,b1n,e11,c17","dr,b1k,e13,c16","ds,b1j,e12,c17","dt,b1e,e,b,e14,c17","du,b1d,e17,c16","dw,b2,d2,b17,e18,c15","d12,b15,e3,b,e14,c15","d17,b15,e13,c15","d19,b13,e13,c15","d19,b18,ey,c15","d1a,b16,ez,c15","d1a,b16,ez,c15","d1e,b11,e10,c15","d1g,bz,e10,c15","d1h,ba,d3,bl,e11,c14","d1i,b4,d8,b3,d,bh,eq,d2,e9,c14","d1z,bh,ep,d2,ea,c13","d1z,bg,eq,d,eb,c13","d20,be,e12,c14","d20,bf,ey,b,e2,c14","d20,be,ev,b,e3,b,e2,c14","d25,b,d3,e2,b,ex,b,e7,c13","d28,e19,c,e3,cz","d27,e1e,cz","d27,e1f,c,e2,cv","d27,e1n,cq","d2c,e1j,cp","d2d,e1i,cp","d2f,e1g,cp","d2e,e1h,c9,e2,ce","d2f,e1j,c3,e8,cb","d2f,e1w,c9","d2f,e1y,c7","d2f,e1y,c7","d2f,e25","d2g,e24","d2h,e23","d2i,e22","d2j,e21","d2m,e1y","d2n,e1x","d2n,e1x","d2o,e1w","d2o,e1w","d2o,e1w","d2o,e1w","d2p,e1v","d2p,e1v","d2q,e1u","d2r,e1t","d2s,e1s","d2t,e1r","d2u,e1q","d2v,e1p","d2v,e1p","d2w,e1o","d2x,e1n","d2y,e1m","d30,e1k","d31,e1j","d32,e1i","d33,e1h","d33,e1h","d34,e1g","d35,e1f","d35,e1f","d36,e1e","d36,e1e","d37,e1d","d37,e1d","d38,e1c",".,d37,e1c",".2,d36,e1c",".3,d36,e1b",".4,d36,e1a",".5,d35,e1a",".6,d35,e19",".7,d34,e19",".8,d34,e18",".9,d33,e18",".a,d32,e18",".b,d31,e18",".d,d2z,e18",".g,df,.,d2g,e18",".h,dd,.3,d2f,e18",".i,db,.5,d2e,e18",".k,d8,.7,d2d,e18",".m,d4,.a,d2c,e18",".11,d2b,e18",".12,d2a,e18",".13,d29,e18",".14,d28,e18",".15,d27,e18",".16,d26,.,e17",".1g,d1v,.3,e15,.",".1j,d1r,.5,e13,.2",".1k,d1p,.7,e11,.3",".1l,d1n,.9,ez,.4",".1m,d1l,.b,ex,.5"]};

// ---------- Skal runt vinterrapporten (ingen ändring i Kod.gs) ----------
var BAS_VINTER_ORIG = typeof basVinter82_ === 'function' ? basVinter82_ : null;
if (BAS_VINTER_ORIG) {
  basVinter82_ = function () {
    const d = BAS_VINTER_ORIG.apply(this, arguments);
    if (d && d.ok) {
      const fel = (k, e) => { d.vinterFel = d.vinterFel || {}; d.vinterFel[k] = String(e && e.message || e); };
      try { d.prognos = basVinterPrognos_(); } catch (e) { d.prognosFel = String(e && e.message || e); }
      try { d.grannar = vinterGrannar_(); } catch (e) { d.grannar = []; d.grannarFel = String(e && e.message || e); }
      let sl = null;
      try { sl = vinterSandlista_(false); d.installningar = { natt: sl.inst.natt, bildKl: sl.inst.bildKl, bildDo: vinterBildDo_(sl) }; } catch (e) { fel('sandlista', e); }
      try { d.natten = vinterNattenCache_(Date.now(), sl ? sl.inst : vinterInst_({})); } catch (e) { fel('natten', e); }
      try { d.nattbilder = vinterBildData_(Date.now()); } catch (e) { fel('nattbilder', e); }
    }
    return d;
  };
}

// ---------- Grannstationer ----------
// VViS-stationer utanför Värmland inom ca 150 km från länsgränsen. Bara de fält som rapporten använder, cachat 10 minuter.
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
  const sl = vinterSandlista_(true);
  const ut = vinterTimme();
  const nasta = vinterPlanera_(Date.now());
  const krok = BAS_VINTER_ORIG ? 'vinterrapporten får sina extra fält' : 'basVinter82_ saknas – vinterrapporten får inga extra fält';
  const msg = 'Vinter.gs version ' + VINTER.version + ' installerad. Timtrigger skapad, ' + krok + '. ' + ut +
    ' Sändlistan: ' + sl.mottagare.length + ' aktiva mottagare (' + sl.url + '). Nästa mejl: ' + (nasta ? vinterTid_(nasta, 'yyyy-MM-dd HH:mm') : 'inget planerat') + '.';
  Logger.log(msg);
  return msg;
}
function vinterAvinstallera() {
  ScriptApp.getProjectTriggers().filter(t => ['vinterTimme', 'vinterMorgon'].indexOf(t.getHandlerFunction()) >= 0).forEach(t => ScriptApp.deleteTrigger(t));
  const c = CacheService.getScriptCache();
  [VINTER.cache, VINTER_SAND.cache, VINTER_SAND.natt, VINTER_SAND.varn].forEach(k => c.remove(k));
}
// Visar läget i loggen
function vinterProv() {
  const s = vinterLas_(), sam = vinterSammanfatta_(s, Date.now()), sl = vinterSandlista_(true);
  const msg = { stationer: Object.keys(s.obs).length, timmar: Object.values(s.obs).reduce((n, o) => n + Object.keys(o).length, 0),
    prognoser: Object.keys(s.fc).sort(), kalibrerade: Object.values(sam.kalib).filter(k => k.some(v => v != null)).length, kontroll: sam.verif,
    nattbilder: Object.keys(s.bilder || {}).length, mottagare: sl.mottagare.map(m => m.do + ': ' + m.namn), sandlista: sl.url };
  try { const g = vinterGrannar_(); msg.grannar = g.length; } catch (e) { msg.grannarFel = String(e && e.message || e); }
  Logger.log(JSON.stringify(msg));
  return msg;
}
// Skickar rapporten nu till den första aktiva mottagaren på sändlistan
function vinterProvMejl() {
  const ut = vinterSkicka_(Date.now(), { prov: true });
  Logger.log(ut);
  return ut;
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
      (s.obs[w.id] = s.obs[w.id] || {})[k] = [vinterR_(w.t), vinterR_(w.air), vinterR_(w.dew), vinterVat_(w.rain), vinterTyp_(w.rain)];
      nyaObs++;
    }
    // Rensa gamla mätningar och prognoser
    const grans = vinterTid_(nu - VINTER.dagar * 864e5, 'yyyy-MM-dd');
    for (const id of Object.keys(s.obs)) for (const k of Object.keys(s.obs[id])) if (k.slice(0, 10) < grans) delete s.obs[id][k];
    for (const k of Object.keys(s.fc)) if (k < grans) delete s.fc[k];
    // En prognos per dygn, från kl. 06 svensk tid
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
    // Nattbilder vid inställd timme
    let sl = null, bild = '';
    try { sl = vinterSandlista_(false); } catch (e) { sl = { mottagare: [], inst: vinterInst_({}) }; }
    if (+vinterTid_(nu, 'H') === sl.inst.bildKl && s.bildDag !== idag) {
      try { bild = ' ' + vinterNattbilder_(s, data, nu, vinterBildDo_(sl)); } catch (e) { bild = ' Nattbilder: ' + (e && e.message || e); }
    }
    s.uppdaterad = new Date(nu).toISOString();
    vinterSpara_(s);
    const c = CacheService.getScriptCache();
    c.put(VINTER.cache, JSON.stringify(vinterSammanfatta_(s, nu)), 3600);
    try { c.put(VINTER_SAND.natt, JSON.stringify(vinterNatten_(s, nu, sl.inst)), 3700); } catch (e) {}
    return nyaObs + ' mätningar sparade.' + progn + bild;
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

// ---------- Natten ----------
// Fönstret: från kl. 18 (inställning) kvällen före till kl. 07, eller fram till nu om natten pågår.
function vinterNattFonster_(nu, inst) {
  const fr = inst.natt[0], ti = inst.natt[1], h = +vinterTid_(nu, 'H');
  const dag = vinterTid_(h >= fr ? nu : nu - 864e5, 'yyyy-MM-dd'), dag2 = vinterDagPlus_(dag, 1);
  const fran = vinterLokalTid_(dag, fr, 0), till = Math.min(vinterLokalTid_(ti > fr ? dag : dag2, ti, 0), nu);
  const keys = [];
  for (let t = fran; t < till; t += 36e5) keys.push(vinterTid_(t, 'yyyy-MM-dd HH'));
  return { fran, till, pagar: till >= nu - 6e4, keys };
}
// Per station och timme: [vägyta, daggpunkt, nederbördstyp]. Typ: '' ingen, r regn, s snö, d duggregn, b snöblandat, u underkylt regn, k underkylt duggregn.
function vinterNatten_(s, nu, inst) {
  const f = vinterNattFonster_(nu, inst), st = {};
  for (const id of Object.keys(s.obs)) {
    const o = s.obs[id], rad = f.keys.map(k => { const x = o[k]; return x ? [x[0], x[2], x[4] != null ? x[4] : (x[3] === 2 ? 'u' : x[3] === 1 ? 'r' : '')] : 0; });
    if (rad.some(x => x)) st[id] = rad;
  }
  return { fran: new Date(f.fran).toISOString(), till: new Date(f.till).toISOString(), pagar: f.pagar, h: f.keys.map(k => k.slice(11, 13)), st };
}
function vinterNattenCache_(nu, inst) {
  const c = CacheService.getScriptCache(), hit = c.get(VINTER_SAND.natt);
  if (hit) { const n = JSON.parse(hit), f = vinterNattFonster_(nu, inst); if (Date.parse(n.fran) === f.fran && n.h.length === f.keys.length) return n; }
  const n = vinterNatten_(vinterLas_(), nu, inst);
  try { c.put(VINTER_SAND.natt, JSON.stringify(n), 3700); } catch (e) {}
  return n;
}
// Samma regler som appens risk(): 3 hög, 2 förhöjd, 1 ingen träff, 0 okänt
function vinterNiva_(t, dew, typ) {
  if (typ === 'u' || typ === 'k') return 3;
  if (!vinterTal_(t)) return 0;
  const wet = !!typ && 'rsdb'.indexOf(typ) >= 0, d = vinterTal_(dew) ? dew : null;
  if (t <= 0 && wet) return 3;
  if (t < 0 && d != null && t <= d) return 3;
  if (t <= 1 && wet) return 2;
  if (t <= 1 && d != null && t - d <= 1) return 2;
  if (d == null && !wet) return 0;
  return 1;
}
// Kort sammanfattning av natten för en grupp stationer
function vinterNattSamman_(natt, ids, namn) {
  const rader = ids.map(id => ({ id, r: natt.st[id] })).filter(x => x.r);
  if (!rader.length) return null;
  let forst = -1, hog = 0, min = null, minId = null, minH = null; const neder = {}, perTim = natt.h.map(() => 0);
  rader.forEach(x => {
    let harHog = false;
    x.r.forEach((v, i) => {
      if (!v) return;
      const n = vinterNiva_(v[0], v[1], v[2]);
      if (n === 3) { harHog = true; perTim[i]++; if (forst < 0 || i < forst) forst = i; }
      if (vinterTal_(v[0]) && (min == null || v[0] < min)) { min = v[0]; minId = x.id; minH = natt.h[i]; }
      if (v[2]) (neder[v[2]] = neder[v[2]] || new Set()).add(i);
    });
    if (harHog) hog++;
  });
  const TYP = { s: 'snö', r: 'regn', d: 'duggregn', b: 'snöblandat', u: 'underkylt regn', k: 'underkylt duggregn' };
  const typ = Object.keys(neder).sort((a, b) => neder[b].size - neder[a].size)[0];
  let nedTxt = 'uppehåll';
  if (typ) { const t = [...neder[typ]].sort((a, b) => a - b); nedTxt = TYP[typ] + ' kl. ' + natt.h[t[0]] + '–' + ((+natt.h[t[t.length - 1]] + 1) % 24 + '').padStart(2, '0'); }
  const maxN = Math.max.apply(null, [0].concat(perTim)), maxI = perTim.indexOf(maxN);
  return { n: rader.length, hog, forst: forst >= 0 ? natt.h[forst] : null, maxN, maxH: maxN ? natt.h[maxI] : null, perTim, min, minNamn: namn[minId] || minId, minH, neder: nedTxt };
}

// ---------- Nattbilder ----------
function vinterBildDo_(sl) {
  const dos = [...new Set(sl.mottagare.map(m => m.do))];
  return dos.length ? dos : ['Östra'];
}
function vinterBildMapp_() {
  const ark = SpreadsheetApp.getActive(), mapp = DriveApp.getFileById(ark.getId()).getParents().next(), it = mapp.getFoldersByName(VINTER_SAND.mapp);
  return it.hasNext() ? it.next() : mapp.createFolder(VINTER_SAND.mapp);
}
function vinterNattbilder_(s, data, nu, dos) {
  const idag = vinterTid_(nu, 'yyyy-MM-dd'), mapp = vinterBildMapp_();
  const st = data.stations.filter(w => w && w.id && /^https:\/\/api\.trafikinfo\.trafikverket\.se\//.test(w.photo || '') && dos.indexOf(vinterDo_(w.ll)) >= 0);
  const res = st.length ? UrlFetchApp.fetchAll(st.map(w => ({ url: w.photo, muteHttpExceptions: true }))) : [];
  s.bilder = s.bilder || {};
  let n = 0;
  st.forEach((w, i) => {
    const r = res[i];
    if (!r || r.getResponseCode() !== 200 || !/^image\//.test(String(r.getHeaders()['Content-Type'] || r.getHeaders()['content-type'] || 'image/jpeg'))) return;
    const fil = mapp.createFile(r.getBlob().setName(w.id + ' ' + idag + ' ' + vinterTid_(Date.parse(w.photoTime) || nu, 'HHmm') + '.jpg'));
    s.bilder[w.id] = { dag: idag, fil: fil.getId(), tid: w.photoTime || new Date(nu).toISOString() };
    n++;
  });
  // Radera bilder äldre än 3 dygn (bara filer i nattbildsmappen, som det här skriptet har skapat)
  const grans = nu - VINTER_SAND.bildDygn * 864e5 + 36e5, it = mapp.getFiles();
  let bort = 0;
  while (it.hasNext()) { const f = it.next(); if (f.getDateCreated().getTime() < grans) { f.setTrashed(true); bort++; } }
  for (const id of Object.keys(s.bilder)) if (Date.parse(s.bilder[id].dag) < Date.parse(vinterDagPlus_(idag, -VINTER_SAND.bildDygn))) delete s.bilder[id];
  s.bildDag = idag;
  return 'Nattbilder: ' + n + ' sparade' + (bort ? ', ' + bort + ' gamla raderade' : '') + '.';
}
// Dagens nattbilder som data-URL, för rapporten i appen. Cachas 6 timmar per bild.
function vinterBildData_(nu) {
  const idag = vinterTid_(nu, 'yyyy-MM-dd'), c = CacheService.getScriptCache(), ut = {};
  let s = null;
  const idx = c.get('basWXI3');
  const bilder = idx ? JSON.parse(idx) : ((s = vinterLas_()).bilder || {});
  if (!idx) try { c.put('basWXI3', JSON.stringify(bilder), 900); } catch (e) {}
  for (const id of Object.keys(bilder)) {
    const b = bilder[id];
    if (b.dag !== idag) continue;
    const k = 'basWXB3' + id + b.dag;
    let src = c.get(k);
    if (!src) {
      try { src = 'data:image/jpeg;base64,' + Utilities.base64Encode(DriveApp.getFileById(b.fil).getBlob().getBytes()); } catch (e) { continue; }
      if (src.length < 95000) try { c.put(k, src, 21600); } catch (e) {}
    }
    ut[id] = { tid: b.tid, src };
  }
  return ut;
}

// ---------- Sändlista ----------
function vinterSandArk_(skapa) {
  const p = PropertiesService.getScriptProperties(), id = p.getProperty(VINTER_SAND.egenskap);
  let ss = null;
  if (id) try { ss = SpreadsheetApp.openById(id); } catch (e) { ss = null; }
  if (!ss) {
    const mapp = DriveApp.getFileById(SpreadsheetApp.getActive().getId()).getParents().next(), it = mapp.getFilesByName(VINTER_SAND.namn);
    if (it.hasNext()) ss = SpreadsheetApp.openById(it.next().getId());
    else if (skapa) { ss = SpreadsheetApp.create(VINTER_SAND.namn); DriveApp.getFileById(ss.getId()).moveTo(mapp); }
    if (ss) p.setProperty(VINTER_SAND.egenskap, ss.getId());
  }
  if (ss && skapa) vinterSandStruktur_(ss);
  return ss;
}
// Flikarna Sändlista och Inställningar med rubriker. Lägger bara till det som saknas.
function vinterSandStruktur_(ss) {
  let sh = ss.getSheetByName('Sändlista');
  if (!sh) { sh = ss.getSheets().length === 1 && ss.getSheets()[0].getLastRow() === 0 ? ss.getSheets()[0].setName('Sändlista') : ss.insertSheet('Sändlista', 0); }
  if (sh.getLastRow() === 0) {
    sh.getRange(1, 1, 1, 4).setValues([['Namn', 'Driftområde', 'E-post', 'Aktiv']]).setFontWeight('bold');
    sh.setFrozenRows(1);
    sh.getRange('B2:B200').setDataValidation(SpreadsheetApp.newDataValidation().requireValueInList(VINTER_DO.DO, true).build());
    sh.getRange('D2:D200').insertCheckboxes();
    [180, 130, 260, 70].forEach((w, i) => sh.setColumnWidth(i + 1, w));
  }
  let ish = ss.getSheetByName('Inställningar');
  if (!ish) { ish = ss.insertSheet('Inställningar'); ish.getRange(1, 1, 1, 3).setValues([['Inställning', 'Värde', 'Förklaring']]).setFontWeight('bold'); ish.setFrozenRows(1); [150, 300, 420].forEach((w, i) => ish.setColumnWidth(i + 1, w)); }
  const finns = ish.getLastRow() > 1 ? ish.getRange(2, 1, ish.getLastRow() - 1, 1).getDisplayValues().map(r => r[0]) : [];
  VINTER_STD.filter(r => finns.indexOf(r[0]) < 0).forEach(r => { const rad = ish.getLastRow() + 1; ish.getRange(rad, 2).setNumberFormat('@'); ish.getRange(rad, 1, 1, 3).setValues([r]); });
}
function vinterSandlista_(skapa) {
  const c = CacheService.getScriptCache();
  if (!skapa) { const hit = c.get(VINTER_SAND.cache); if (hit) return JSON.parse(hit); }
  const ss = vinterSandArk_(skapa);
  if (!ss) return { url: null, mottagare: [], inst: vinterInst_({}) };
  const sh = ss.getSheetByName('Sändlista'), ish = ss.getSheetByName('Inställningar');
  const rader = sh && sh.getLastRow() > 1 ? sh.getRange(2, 1, sh.getLastRow() - 1, 4).getValues() : [];
  const mottagare = rader.map(r => ({ namn: String(r[0] || '').trim(), do: vinterDoNamn_(r[1]), epost: String(r[2] || '').trim(), aktiv: r[3] === true || /^(ja|x|1|true)$/i.test(String(r[3]).trim()) }))
    .filter(m => m.aktiv && /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(m.epost) && m.do);
  const iv = {};
  if (ish && ish.getLastRow() > 1) ish.getRange(2, 1, ish.getLastRow() - 1, 2).getDisplayValues().forEach(r => { if (r[0]) iv[String(r[0]).trim()] = String(r[1]).trim(); });
  const ut = { url: ss.getUrl(), mottagare, inst: vinterInst_(iv) };
  try { c.put(VINTER_SAND.cache, JSON.stringify(ut), 600); } catch (e) {}
  return ut;
}
function vinterDoNamn_(v) {
  const s = String(v == null ? '' : v).trim().toLowerCase();
  for (const n of VINTER_DO.DO) { const l = n.toLowerCase(); if (s === l || s.indexOf(l + ' ') === 0) return n; }
  return null;
}
function vinterInst_(iv) {
  const std = {}; VINTER_STD.forEach(r => { std[r[0]] = r[1]; });
  const v = k => (iv[k] != null && String(iv[k]).trim() !== '') ? String(iv[k]).trim() : std[k];
  const kl = String(v('Skicka kl')).match(/(\d{1,2})(?:[:.](\d{2}))?/), nt = String(v('Natten')).match(/(\d{1,2})\D+(\d{1,2})/), bk = String(v('Nattbild kl')).match(/(\d{1,2})/);
  const lank = x => /^https:\/\//.test(x) ? x : '';
  return { kl: kl ? [Math.min(23, +kl[1]), Math.min(59, +(kl[2] || 0))] : [8, 0], dagar: vinterDagar_(v('Dagar')), natt: nt ? [+nt[1] % 24, +nt[2] % 24] : [18, 7],
    bildKl: bk ? +bk[1] % 24 : 4, bas: lank(v('BAS (länk)')) || std['BAS (länk)'] };
}
// "mån–fre", "alla dagar", "mån, ons, fre" → ISO-veckodagar 1–7
function vinterDagar_(txt) {
  const D = ['mån', 'tis', 'ons', 'tor', 'fre', 'lör', 'sön'], s = String(txt || '').toLowerCase();
  if (/alla|varje/.test(s)) return [1, 2, 3, 4, 5, 6, 7];
  const ut = new Set(), del = s.split(/[,;]+/);
  del.forEach(d => {
    const m = d.match(/(mån|tis|ons|tor|fre|lör|sön)\w*\s*[–\-]\s*(mån|tis|ons|tor|fre|lör|sön)/);
    if (m) { let a = D.indexOf(m[1]), b = D.indexOf(m[2]); for (let i = a; ; i = (i + 1) % 7) { ut.add(i + 1); if (i === b) break; } return; }
    const e = d.match(/(mån|tis|ons|tor|fre|lör|sön)/); if (e) ut.add(D.indexOf(e[1]) + 1);
  });
  return ut.size ? [...ut].sort() : [1, 2, 3, 4, 5];
}

// ---------- SMHI:s varningar ----------
function vinterVarningar_() {
  const c = CacheService.getScriptCache(), hit = c.get(VINTER_SAND.varn);
  if (hit) return JSON.parse(hit);
  const r = UrlFetchApp.fetch('https://opendata-download-warnings.smhi.se/ibww/api/version/1/warning.json', { muteHttpExceptions: true });
  if (r.getResponseCode() !== 200) throw Error('SMHI:s varningar svarade ' + r.getResponseCode());
  const ut = vinterVarnLas_(JSON.parse(r.getContentText()));
  try { c.put(VINTER_SAND.varn, JSON.stringify(ut), 900); } catch (e) {}
  return ut;
}
// Samma tolkning som appen: varningar som rör Värmland, och oväder med namn i SMHI:s text
function vinterVarnLas_(lista) {
  const varmland = [], namn = {}, RANG = { MESSAGE: 0, YELLOW: 1, ORANGE: 2, RED: 3 };
  (Array.isArray(lista) ? lista : []).forEach(v => {
    const typ = v && v.event && v.event.sv || 'Varning';
    (v && v.warningAreas || []).forEach(a => {
      const kod = a.warningLevel && a.warningLevel.code || 'MESSAGE';
      const iV = (a.affectedAreas || []).some(x => /värmland/i.test(x && x.sv || '')) || /värmland/i.test(a.areaName && a.areaName.sv || '');
      const texter = [a.eventDescription && a.eventDescription.sv].concat((a.descriptions || []).concat(v.descriptions || []).map(d => d && d.text && d.text.sv)).filter(Boolean);
      const re = /(?:^|[^A-Za-zÅÄÖåäö])(?:[Ss]tormen|[Oo]vädret|[Ss]nöovädret|[Ss]nöstormen)\s+([A-ZÅÄÖ][a-zåäö]{2,})/g;
      texter.forEach(t => { let m; re.lastIndex = 0; while ((m = re.exec(t))) { const x = namn[m[1]] = namn[m[1]] || { namn: m[1], varmland: false, niva: 0, typ }; x.varmland = x.varmland || iV; x.niva = Math.max(x.niva, RANG[kod] || 0); } });
      if (!iV || !RANG[kod]) return;
      const besk = (a.descriptions || []).find(d => d && d.title && d.title.code === 'INCIDENT');
      varmland.push({ typ, niva: kod, nivaSv: a.warningLevel.sv, omrade: a.areaName && a.areaName.sv || 'Värmland', fran: a.approximateStart || null, till: a.approximateEnd || null, text: besk && besk.text && besk.text.sv || '' });
    });
  });
  varmland.sort((a, b) => (RANG[b.niva] - RANG[a.niva]) || String(a.fran).localeCompare(String(b.fran)));
  return { varmland, namn: Object.keys(namn).map(k => namn[k]) };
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
    const orig = BAS_VINTER_ORIG || (typeof basVinter82_ === 'function' ? basVinter82_ : null);
    const data = orig && orig();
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
// SMHI:s precipitation_amount_mean är mängden under tidssteget (1, 3 eller 6 timmar), inte per timme.
function vinterPhi_(z) { const t = 1 / (1 + 0.2316419 * Math.abs(z)), d = 0.3989423 * Math.exp(-z * z / 2), q = d * t * (0.3193815 + t * (-0.3565638 + t * (1.781478 + t * (-1.821256 + t * 1.330274)))); return z > 0 ? 1 - q : q; }
function vinterSigma_(h) { return Math.min(4, 1.2 + 0.03 * Math.max(0, h)); }
function vinterDagg_(t, rh) { if (!vinterTal_(t) || !(rh > 0 && rh <= 100)) return null; const a = 17.62, b = 243.12, g = Math.log(rh / 100) + a * t / (b + t); return b * g / (a - g); }
// Per dygn: [dag, sannolikhet, lägsta vägyta, snö cm, högsta vägyta, nederbörd mm, orsak (u/n/f), timmar, största nederbördsrisk]
function vinterDygn_(w, j, nu, kal) {
  const num = v => typeof v === 'number' && isFinite(v) && v !== 9999 ? v : null;
  const rows = (j.timeSeries || j.timeseries || []).map(r => ({ t: Date.parse(r.time), d: r.data || {} })).filter(r => isFinite(r.t)).sort((a, b) => a.t - b.t);
  const yta = vinterTal_(w.t) && vinterTal_(w.air), off0 = yta ? w.t - w.air : 0, ut = {};
  let prev = null;
  for (const r of rows) {
    const dt = prev == null ? 1 : Math.max(1, Math.min(6, (r.t - prev) / 3600000)); prev = r.t;
    if (r.t <= nu) continue;
    const d = r.d, air = num(d.air_temperature); if (air == null) continue;
    const h = (r.t - nu) / 3600000, k = Math.exp(-h / 12), hod = +vinterTid_(r.t, 'H');
    const est = air + off0 * k + (1 - k) * (kal && kal[hod] != null ? kal[hod] : 0), sd = vinterSigma_(h);
    const code = num(d.predominant_precipitation_type_at_surface), pop = Math.max(0, Math.min(1, (num(d.probability_of_precipitation) || 0) / 100));
    const mm = Math.max(0, num(d.precipitation_amount_mean) || 0), fz = num(d.precipitation_frozen_part), frozen = Math.max(0, Math.min(1, (fz == null ? -9 : fz) / 100));
    const dew = vinterDagg_(air, num(d.relative_humidity));
    const pCold = vinterPhi_((0 - est) / sd), pFz = code === 3 || code === 12 ? pop : 0, pWet = pop * pCold;
    const pFrost = dew != null ? vinterPhi_((0 - est) / sd) * vinterPhi_((dew - est) / Math.min(2, 0.8 + 0.01 * h)) * (1 - pop) : 0;
    const p = Math.max(pFz, pWet, pFrost), dk = vinterTid_(r.t, 'yyyy-MM-dd');
    const x = ut[dk] || (ut[dk] = { dk, p: 0, emin: null, emax: null, sno: 0, mm: 0, ors: '', tim: 0, pop: 0 });
    if (p > x.p) { x.p = p; x.ors = pFz >= pWet && pFz >= pFrost ? 'u' : pWet >= pFrost ? 'n' : 'f'; }
    x.emin = x.emin == null ? est : Math.min(x.emin, est); x.emax = x.emax == null ? est : Math.max(x.emax, est);
    x.mm += mm; x.sno += mm * ([5, 6, 7, 8, 9].indexOf(code) >= 0 ? Math.max(frozen, code === 5 ? 0.9 : 0.5) : frozen);
    x.pop = Math.max(x.pop, pop); x.tim += dt;
  }
  return Object.keys(ut).sort().slice(0, 6).map(k => { const x = ut[k]; return [x.dk, Math.round(x.p * 100) / 100, x.emin == null ? null : vinterR_(x.emin), Math.round(x.sno * 10) / 10, x.emax == null ? null : vinterR_(x.emax), Math.round(x.mm * 10) / 10, x.ors, x.tim, Math.round(x.pop * 100) / 100]; });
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
  try { const s = JSON.parse(vinterFil_().getBlob().getDataAsString()); s.st = s.st || {}; s.obs = s.obs || {}; s.fc = s.fc || {}; s.bilder = s.bilder || {}; return s; }
  catch (e) { return { v: VINTER.version, st: {}, obs: {}, fc: {}, bilder: {} }; }
}
function vinterSpara_(s) { s.v = VINTER.version; vinterFil_().setContent(JSON.stringify(s)); try { CacheService.getScriptCache().put('basWXI3', JSON.stringify(s.bilder || {}), 900); } catch (e) {} }
function vinterTid_(t, f) { return Utilities.formatDate(new Date(t), 'Europe/Stockholm', f); }
function vinterTal_(v) { return typeof v === 'number' && isFinite(v) && v >= -60 && v <= 65; }
function vinterR_(v) { return vinterTal_(v) ? Math.round(v * 10) / 10 : null; }
function vinterVat_(r) {
  const p = String(r == null ? '' : r).toLowerCase().replace(/[\s_-]/g, '');
  if (/^freezing(rain|drizzle)$/.test(p)) return 2;
  return ['', 'no', 'none'].includes(p) ? 0 : 1;
}
function vinterTyp_(r) {
  const p = String(r == null ? '' : r).toLowerCase().replace(/[\s_-]/g, '');
  return ({ rain: 'r', snow: 's', drizzle: 'd', sleet: 'b', rainandsnow: 'b', mixed: 'b', rainandsnowmixed: 'b', freezingrain: 'u', freezingdrizzle: 'k' })[p] || '';
}
function vinterTypText_(t) { return ({ r: 'Regn', s: 'Snö', d: 'Duggregn', b: 'Snöblandat', u: 'Underkylt regn', k: 'Underkylt duggregn' })[t] || 'Ingen'; }
function vinterOrsak_(o) { return ({ u: 'underkyld nederbörd', n: 'nederbörd på kall vägyta', f: 'frost' })[o] || ''; }
function vinterEsc_(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]); }
function vinterLista_(a) { return a.length > 1 ? a.slice(0, -1).join(', ') + ' och ' + a[a.length - 1] : a[0] || ''; }
function vinterDagPlus_(dag, n) { return new Date(Date.parse(dag + 'T12:00:00Z') + n * 864e5).toISOString().slice(0, 10); }
function vinterVeckodag_(dag) { const d = new Date(dag + 'T12:00:00Z').getUTCDay(); return d === 0 ? 7 : d; }
function vinterDagNamn_(dk, idag) {
  const diff = Math.round((Date.parse(dk) - Date.parse(idag)) / 864e5);
  return diff === 0 ? 'Idag' : diff === 1 ? 'I morgon' : ['Måndag', 'Tisdag', 'Onsdag', 'Torsdag', 'Fredag', 'Lördag', 'Söndag'][vinterVeckodag_(dk) - 1];
}
const VINTER_MAN = ['januari', 'februari', 'mars', 'april', 'maj', 'juni', 'juli', 'augusti', 'september', 'oktober', 'november', 'december'];
function vinterDatumLang_(dag) { return ['måndag', 'tisdag', 'onsdag', 'torsdag', 'fredag', 'lördag', 'söndag'][vinterVeckodag_(dag) - 1] + ' ' + (+dag.slice(8)) + ' ' + VINTER_MAN[+dag.slice(5, 7) - 1] + ' ' + dag.slice(0, 4); }
function vinterDatumKort_(dag) { return ['mån', 'tis', 'ons', 'tor', 'fre', 'lör', 'sön'][vinterVeckodag_(dag) - 1] + ' ' + (+dag.slice(8)) + ' ' + VINTER_MAN[+dag.slice(5, 7) - 1].slice(0, 3); }
function vinterDagarText_(d) { const D = ['mån', 'tis', 'ons', 'tor', 'fre', 'lör', 'sön']; if (d.length === 7) return 'alla dagar'; if (d.join() === '1,2,3,4,5') return 'måndag–fredag'; return d.map(x => D[x - 1]).join(', '); }
function vinterLokalTid_(dag, h, m) {
  const p = dag.split('-').map(Number), bas = Date.UTC(p[0], p[1] - 1, p[2], h, m);
  let t = bas - 36e5;
  for (let i = 0; i < 2; i++) t = bas - vinterOffset_(t);
  return t;
}
function vinterOffset_(t) { const z = vinterTid_(t, 'Z'), m = String(z).match(/([+-])(\d{2}):?(\d{2})/); return m ? (m[1] === '-' ? -1 : 1) * (+m[2] * 60 + +m[3]) * 60000 : 0; }
// SWEREF 99 TM från WGS84 (samma formler som appens sweref.js)
function vinterSweref_(lat, lon) {
  const a = 6378137.0, f = 1 / 298.257222101, lon0 = 15 * Math.PI / 180, k0 = 0.9996, e2 = f * (2 - f), n = f / (2 - f), ah = a / (1 + n) * (1 + n * n / 4 + Math.pow(n, 4) / 64);
  const A = e2, B = (5 * e2 * e2 - Math.pow(e2, 3)) / 6, C = (104 * Math.pow(e2, 3) - 45 * Math.pow(e2, 4)) / 120, D = (1237 * Math.pow(e2, 4)) / 1260;
  const b1 = n / 2 - 2 * n * n / 3 + 5 * Math.pow(n, 3) / 16 + 41 * Math.pow(n, 4) / 180, b2 = 13 * n * n / 48 - 3 * Math.pow(n, 3) / 5 + 557 * Math.pow(n, 4) / 1440, b3 = 61 * Math.pow(n, 3) / 240 - 103 * Math.pow(n, 4) / 140, b4 = 49561 * Math.pow(n, 4) / 161280;
  const phi = lat * Math.PI / 180, lam = lon * Math.PI / 180, s = Math.sin(phi), s2 = s * s;
  const phiS = phi - s * Math.cos(phi) * (A + B * s2 + C * s2 * s2 + D * s2 * s2 * s2), dl = lam - lon0;
  const xi = Math.atan(Math.tan(phiS) / Math.cos(dl)), eta = Math.atanh(Math.cos(phiS) * Math.sin(dl));
  const N = k0 * ah * (xi + b1 * Math.sin(2 * xi) * Math.cosh(2 * eta) + b2 * Math.sin(4 * xi) * Math.cosh(4 * eta) + b3 * Math.sin(6 * xi) * Math.cosh(6 * eta) + b4 * Math.sin(8 * xi) * Math.cosh(8 * eta));
  const E = k0 * ah * (eta + b1 * Math.cos(2 * xi) * Math.sinh(2 * eta) + b2 * Math.cos(4 * xi) * Math.sinh(4 * eta) + b3 * Math.cos(6 * xi) * Math.sinh(6 * eta) + b4 * Math.cos(8 * xi) * Math.sinh(8 * eta)) + 500000;
  return [E, N];
}
function vinterDo_(ll) {
  if (!Array.isArray(ll) || !isFinite(ll[0]) || !isFinite(ll[1])) return null;
  const G = VINTER_DO, p = vinterSweref_(ll[0], ll[1]), c = Math.floor((p[0] - G.E0) / G.C), r = Math.floor((G.N1 - p[1]) / G.C);
  if (c < 0 || r < 0 || c >= G.nx || r >= G.ny) return null;
  let x = 0;
  for (const t of G.r[r].split(',')) { const n = t.length > 1 ? parseInt(t.slice(1), 36) : 1; if (c < x + n) return t[0] === '.' ? null : G.DO['abcde'.indexOf(t[0])]; x += n; }
  return null;
}
