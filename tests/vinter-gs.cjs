/* Kör: node tests/vinter-gs.cjs  – testar Vinter.gs med påhittade data i en Node-kopia av Apps Script */
'use strict';
const assert = require('node:assert/strict'), vm = require('node:vm'), fs = require('node:fs');
const path = require('node:path'), SITE = path.join(__dirname, '..'), GS = path.join(SITE, 'apps-script', 'Vinter.gs');
let SIMNU = 0, filer = {}, cache = {}, triggers = [], smhiAnrop = 0, trvAnrop = [], trvUtanInclude = false, mejl = [], egenskaper = {}, bildAnrop = 0, varnAnrop = 0;
const delar = d => Object.fromEntries(new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Stockholm', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZoneName: 'longOffset' }).formatToParts(d).map(x => [x.type, x.value]));
const fmtTid = (d, f) => {
  const p = delar(d), off = (p.timeZoneName.match(/([+-]\d{2}):?(\d{2})/) || [0, '+00', '00']);
  const map = { 'yyyy-MM-dd HH': `${p.year}-${p.month}-${p.day} ${p.hour}`, 'yyyy-MM-dd': `${p.year}-${p.month}-${p.day}`, H: String(+p.hour), HH: p.hour, HHmm: p.hour + p.minute,
    'HH.mm': p.hour + '.' + p.minute, 'yyyy-MM-dd HH:mm': `${p.year}-${p.month}-${p.day} ${p.hour}:${p.minute}`, Z: off[1] + off[2], 'd/M HH.mm': `${+p.day}/${+p.month} ${p.hour}.${p.minute}` };
  if (!(f in map)) throw Error('format ' + f);
  return map[f];
};
// Påhittat "facit": luft och vägyta per station och timme. Dygn 2 kallt med snö.
const t0 = Date.parse('2026-12-20T05:00:00Z');   // söndag kl. 06 svensk tid
const STN = [['1701', 'Alfa', 59.50, 13.30, 0], ['1702', 'Beta', 59.60, 13.70, -1], ['1703', 'Gamma', 60.00, 13.70, -2], ['1704', 'Delta <b>', 59.70, 14.10, 0.5], ['1705', 'Epsilon', 59.40, 13.90, 1], ['1706', 'Zeta', 60.20, 13.50, -1.5]];
const hod = t => +fmtTid(new Date(t), 'H');
const facit = (st, t) => {
  const h = (t - t0) / 36e5, kall = h >= 24 && h < 48, natt = hod(t) < 7 || hod(t) >= 18;
  const air = (kall ? -4 : 2) + st[4] + (natt ? -1 : 1), yta = air + (natt ? -1.2 : 0.6);
  const snö = kall && h >= 30 && h < 42;
  return { air, yta, dew: air - 1.5, rain: snö ? 'snow' : 'no', snö };
};
// Enkla kopior av Google-tjänsterna
const blob = (bytes, typ) => { let namn = 'blob'; const b = { getBytes: () => bytes, getContentType: () => typ, getDataAsString: () => Buffer.from(bytes).toString(), setName: n => { namn = n; return b; }, getName: () => namn }; return b; };
const drive = {}, mappar = {};
let filNr = 0;
function nyFil(namn, b, mapp, skapad) { const id = 'f' + (++filNr), f = { id, namn, b, mapp, skapad: skapad || SIMNU, trash: false,
  getId: () => id, getName: () => namn, getBlob: () => f.b, getDateCreated: () => new Date(f.skapad), setTrashed: v => { f.trash = v; }, moveTo: m => { f.mapp = m.namn; } }; drive[id] = f; return f; }
function mapp(namn) {
  if (mappar[namn]) return mappar[namn];
  const m = mappar[namn] = { namn,
    getFilesByName: n => { if (namn === 'Vintermappen' && n in filer) { let k = false; return { hasNext: () => !k, next: () => { k = true; return fil(n); } }; } const l = Object.values(drive).filter(f => f.mapp === namn && f.namn === n && !f.trash); return { hasNext: () => l.length > 0, next: () => l.shift() }; },
    getFiles: () => { const l = Object.values(drive).filter(f => f.mapp === namn && !f.trash); return { hasNext: () => l.length > 0, next: () => l.shift() }; },
    getFoldersByName: n => { const l = mappar[n] ? [mappar[n]] : []; return { hasNext: () => l.length > 0, next: () => l.shift() }; },
    createFolder: n => mapp(n),
    createFile: (a, c) => typeof a === 'string' ? (filer[a] = c, fil(a)) : nyFil(a.getName(), a, namn) };
  return m;
}
const huvud = mapp('Vintermappen');
function fil(n) { return { getBlob: () => ({ getDataAsString: () => filer[n] }), setContent: c => { filer[n] = c; } }; }
// Kalkylark
const ark = {};
function nyttArk(namn) {
  const id = 'ss' + (Object.keys(ark).length + 1), flikar = [];
  const flik = n => { const data = []; const sh = { n, data,
    getName: () => sh.n, setName: x => { sh.n = x; return sh; }, getLastRow: () => data.length, setFrozenRows() {}, setColumnWidth() {},
    getRange: (r, c, nr, nc) => {
      if (typeof r === 'string') return { setDataValidation() {}, insertCheckboxes() {} };
      nr = nr || 1; nc = nc || 1;
      const rng = { setValues: v => { v.forEach((rad, i) => { data[r - 1 + i] = data[r - 1 + i] || []; rad.forEach((x, k) => { data[r - 1 + i][c - 1 + k] = x; }); }); return rng; },
        getValues: () => Array.from({ length: nr }, (_, i) => Array.from({ length: nc }, (_, k) => (data[r - 1 + i] || [])[c - 1 + k] ?? '')),
        getDisplayValues: () => rng.getValues().map(x => x.map(String)), setFontWeight: () => rng, setNumberFormat: () => rng };
      return rng;
    } }; return sh; };
  flikar.push(flik('Blad1'));
  const ss = { id, namn, getId: () => id, getUrl: () => 'https://docs.google.com/spreadsheets/d/' + id, getSheets: () => flikar, getSheetByName: n => flikar.find(f => f.n === n) || null,
    insertSheet: (n, i) => { const f = flik(n); if (i === 0) flikar.unshift(f); else flikar.push(f); return f; } };
  ark[id] = ss; nyFil(namn, null, null).id; drive['f' + filNr].ssId = id; drive['f' + filNr].getId = () => id; drive[id] = drive['f' + filNr];
  return ss;
}
const SMHI_VARN = [
  { event: { sv: 'Halka', code: 'BLACK_ICE' }, descriptions: [], warningAreas: [{ warningLevel: { sv: 'Gul', code: 'YELLOW' }, areaName: { sv: 'Värmlands län' }, affectedAreas: [{ sv: 'Värmlands län' }], approximateStart: '2026-12-26T12:00:00Z', approximateEnd: '2026-12-27T04:00:00Z',
    eventDescription: { sv: 'Halka' }, descriptions: [{ title: { code: 'INCIDENT' }, text: { sv: 'Snöblandat regn på kall vägbana. Ovädret Björn drar in.' } }] }] },
  { event: { sv: 'Risk för vattenbrist', code: 'WATER_SHORTAGE' }, descriptions: [], warningAreas: [{ warningLevel: { sv: 'Meddelande', code: 'MESSAGE' }, areaName: { sv: 'Värmlands län' }, affectedAreas: [{ sv: 'Värmlands län' }], descriptions: [] }] },
  { event: { sv: 'Vind', code: 'WIND' }, descriptions: [], warningAreas: [{ warningLevel: { sv: 'Orange', code: 'ORANGE' }, areaName: { sv: 'Skagerrak' }, affectedAreas: [], descriptions: [{ title: { code: 'INCIDENT' }, text: { sv: 'Stormen Björn ger stormbyar.' } }] }] }];
const ctx = {
  console, Date: class extends Date { static now() { return SIMNU; } }, Math, JSON, Intl, Buffer,
  Logger: { log: () => {} },
  Utilities: { formatDate: (d, tz, f) => fmtTid(d, f), base64Encode: b => Buffer.from(b).toString('base64') },
  LockService: { getScriptLock: () => ({ tryLock: () => true, releaseLock() {} }) },
  CacheService: { getScriptCache: () => ({ get: k => cache[k] ?? null, put: (k, v) => { cache[k] = v; }, remove: k => { delete cache[k]; } }) },
  ScriptApp: { getProjectTriggers: () => triggers, deleteTrigger: t => { triggers = triggers.filter(x => x !== t); },
    newTrigger: fn => ({ timeBased: () => ({ everyHours: () => ({ create: () => { triggers.push({ getHandlerFunction: () => fn }); } }),
      at: d => ({ create: () => { triggers.push({ getHandlerFunction: () => fn, at: +d }); } }) }) }) },
  SpreadsheetApp: { getActive: () => ({ getId: () => 'ark1' }), openById: id => { if (!ark[id]) throw Error('finns inte'); return ark[id]; }, create: n => nyttArk(n),
    newDataValidation: () => ({ requireValueInList: () => ({ build: () => ({}) }) }) },
  DriveApp: { getFileById: id => id === 'ark1' ? { getParents: () => ({ next: () => huvud }) } : drive[id] || (() => { throw Error('ingen fil ' + id); })() },
  PropertiesService: { getScriptProperties: () => ({ getProperty: k => k === 'TRAFIKVERKET_APIKEY' ? 'testnyckel' : egenskaper[k] ?? null, setProperty: (k, v) => { egenskaper[k] = v; } }) },
  MailApp: { sendEmail: o => { mejl.push(o); } },
  UrlFetchApp: { fetch: (url, r) => {
    if (/warnings/.test(url)) { varnAnrop++; return { getResponseCode: () => 200, getContentText: () => JSON.stringify(SMHI_VARN) }; }
    trvAnrop.push(r.payload);
    if (/INCLUDE/.test(r.payload) && trvUtanInclude) return { getResponseCode: () => 400, getContentText: () => '{}' };
    const wm = [['1701', 'Alfa', 59.5, 13.3], ['1401', 'Åmål', 59.05, 12.70], ['1801', 'Karlskoga', 59.33, 14.52], ['2001', 'Ludvika', 60.15, 15.19], ['0101', 'Stockholm', 59.33, 18.06], ['1402', 'Borttagen', 58.9, 12.5, true]]
      .map(([Id, Name, la, lo, Deleted]) => ({ Id, Name, Deleted, Geometry: { WGS84: `POINT (${lo} ${la})` }, Observation: { Sample: new Date(SIMNU).toISOString(), Surface: { Temperature: { Value: -1 } }, Air: { Temperature: { Value: -2 }, Dewpoint: { Value: -3 } }, Weather: { Precipitation: 'snow' } } }));
    return { getResponseCode: () => 200, getContentText: () => JSON.stringify({ RESPONSE: { RESULT: [{ WeatherMeasurepoint: wm }] } }) };
  }, fetchAll: reqs => reqs.map(r => {
    if (/Images/.test(r.url)) { bildAnrop++; return { getResponseCode: () => 200, getHeaders: () => ({ 'Content-Type': 'image/jpeg' }), getBlob: () => blob([0xff, 0xd8, bildAnrop % 250, 0xff, 0xd9], 'image/jpeg') }; }
    smhiAnrop++;
    const m = r.url.match(/lon\/([0-9.]+)\/lat\/([0-9.]+)/), st = STN.find(s => Math.abs(s[3] - +m[1]) < 1e-3 && Math.abs(s[2] - +m[2]) < 1e-3);
    const start = Math.floor(SIMNU / 36e5) * 36e5, ts = [];
    // Som SMHI: timvis de första 55 timmarna, sedan 6-timmarssteg med mängden för hela steget
    for (let t = start; t < start + 130 * 36e5; t += (t - start < 55 * 36e5 ? 36e5 : 6 * 36e5)) { const steg = t - start < 55 * 36e5 ? 1 : 6, f = facit(st, t);
      ts.push({ time: new Date(t).toISOString().replace('.000Z', 'Z'), data: { air_temperature: f.air + 0.3, relative_humidity: 85, probability_of_precipitation: f.snö ? 90 : 5,
        precipitation_amount_mean: f.snö ? 0.5 * steg : 0, precipitation_amount_max: f.snö ? 1 : 0, precipitation_frozen_part: f.snö ? 95 : -9, predominant_precipitation_type_at_surface: f.snö ? 5 : 0 } }); }
    return { getResponseCode: () => 200, getContentText: () => JSON.stringify({ timeSeries: ts }) };
  }) },
};
vm.createContext(ctx);
// Kod.gs i miniatyr: bara vinterrapportens funktion, som i Codex Kod.gs 15
vm.runInContext(`function basVinter82_(){ return { ok: true, at: new Date(SIMNU).toISOString(), errors: [], frost: [], roads: [], events: [], stations: STN.map(s => { const f = facit(s, SIMNU - 6e5);
  return { id: s[0], name: s[1], ll: [s[2], s[3]], time: new Date(SIMNU - 6e5).toISOString(), t: f.yta, air: f.air, dew: f.dew, rain: f.rain,
    photo: 'https://api.trafikinfo.trafikverket.se/v2/Images/RoadConditionCamera_' + s[0] + '.Jpeg', photoTime: new Date(SIMNU - 3e5).toISOString() }; }) }; }`,
  Object.defineProperties(ctx, { STN: { value: STN }, facit: { value: facit }, SIMNU: { get: () => SIMNU } }));
vm.runInContext(fs.readFileSync(GS, 'utf8'), ctx);
const kor = s => vm.runInContext(s, ctx), J = x => JSON.parse(JSON.stringify(x));

// 1. Kod.gs hämtar rapporten på begäran genom sin uttryckliga vinterrutt.
vm.runInContext("function doGet(e) { if (e.parameter.action === 'vinter') return basVinterRapport_(); }", ctx);
assert.equal(kor('typeof vinterProvMejl'), 'undefined');
SIMNU = t0;
let d = kor('doGet({parameter:{action:"vinter"}})');
assert.ok(d.ok && Array.isArray(d.stations) && d.prognos && d.prognos.kalib && Array.isArray(d.prognos.verif), 'prognos i svaret');
assert.equal(kor('basVinter82_().prognos'), undefined);
assert.deepEqual(Object.keys(d.natten.st), []);
assert.deepEqual(Object.keys(d.timmar.st), []);
assert.deepEqual(Object.keys(filer), []);
assert.deepEqual(Object.keys(egenskaper), []);
assert.equal(triggers.length, 0);
assert.equal(mejl.length, 0);
// Grannstationer: utanför Värmland, inom rutan, inte borttagna. Cachas: andra anropet frågar inte Trafikverket igen.
assert.equal(JSON.stringify(d.grannar.map(w => w.id)), '["1401","1801","2001"]');
assert.equal(JSON.stringify(d.grannar[0]), JSON.stringify({ id: '1401', name: 'Åmål', ll: [59.05, 12.7], time: new Date(t0).toISOString(), t: -1, air: -2, dew: -3, rain: 'snow', granne: true }));
assert.equal(trvAnrop.length, 1); assert.match(trvAnrop[0], /<INCLUDE>Observation\.Surface\.Temperature\.Value<\/INCLUDE>/);
kor('basVinterRapport_()'); assert.equal(trvAnrop.length, 1, 'grannar från cachen');
delete cache.basWXG2; trvUtanInclude = true;
d = kor('basVinterRapport_()');
assert.equal(d.grannar.length, 3); assert.equal(trvAnrop.length, 3); assert.doesNotMatch(trvAnrop[2], /INCLUDE/);
trvUtanInclude = false;
console.log('OK: Vinter.gs · grannstationer (urval, cache, reserv utan fälturval)');

// 2. Driftområde per station: samma som appens vägmotor
global.window = global;
for (const name of ['sweref', 'granser', 'roads', 'do', 'engine', 'bas-data', 'vinter']) require(SITE + '/' + name + '.js');
Engine.load(ROADS);
for (const s of STN) assert.equal(kor(`vinterDo_([${s[2]}, ${s[3]}])`), Engine.doNear(...Sweref.toSweref(s[2], s[3])).name, 'DO för ' + s[1]);
for (const [la, lo] of [[59.71, 14.17], [60.03, 13.69], [59.65, 12.59], [60.13, 13.0], [59.38, 13.50], [59.31, 14.11]]) assert.equal(kor(`vinterDo_([${la}, ${lo}])`), Engine.doNear(...Sweref.toSweref(la, lo)).name);
assert.equal(kor('vinterDo_([58.0, 11.0])'), null);
for (const [la, lo] of [[59.5, 13.3], [61, 12.5], [59.1, 14.6]]) { const a = kor(`vinterSweref_(${la}, ${lo})`), b = Sweref.toSweref(la, lo); assert.ok(Math.abs(a[0] - b[0]) < 0.01 && Math.abs(a[1] - b[1]) < 0.01); }
console.log('OK: Vinter.gs · driftområde per station som i appen');

// 3. Inställningar och sändlistans tolkning
assert.deepEqual(J(kor('vinterDagar_("mån–fre")')), [1, 2, 3, 4, 5]);
assert.deepEqual(J(kor('vinterDagar_("alla dagar")')), [1, 2, 3, 4, 5, 6, 7]);
assert.deepEqual(J(kor('vinterDagar_("mån, ons, fre")')), [1, 3, 5]);
assert.deepEqual(J(kor('vinterDagar_("fre-mån")')), [1, 5, 6, 7]);
let inst = J(kor('vinterInst_({})'));
assert.deepEqual(inst.kl, [8, 0]); assert.deepEqual(inst.natt, [18, 7]); assert.equal(inst.bildKl, 4);
inst = J(kor('vinterInst_({"Skicka kl":"7.30","Natten":"22-06","Nattbild kl":"05:00","BAS (länk)":"javascript:alert(1)"})'));
assert.deepEqual(inst.kl, [7, 30]); assert.deepEqual(inst.natt, [22, 6]); assert.equal(inst.bildKl, 5); assert.match(inst.bas, /^https:\/\/danieltrvsemp/);
assert.equal(kor('vinterDoNamn_("östra värmland")'), 'Östra'); assert.equal(kor('vinterDoNamn_("Sydöstra")'), 'Sydöstra'); assert.equal(kor('vinterDoNamn_("Mitt")'), null);
console.log('OK: Vinter.gs · inställningar, veckodagar och driftområdesnamn');

// 4. Historiken kan startas på egen hand och skapar en timtrigger.
SIMNU = t0;
let ut = kor('vinterAktiveraHistorik()');
assert.match(ut, /6 mätningar sparade\. Prognos sparad för 6 av 6/);
kor('vinterAktiveraHistorik()');
assert.deepEqual(triggers.map(t => t.getHandlerFunction()), ['vinterTimme']);
assert.equal(egenskaper.VINTER_ARK_ID, 'ark1');
const getActive = ctx.SpreadsheetApp.getActive;
ctx.SpreadsheetApp.getActive = () => null;
assert.equal(kor('vinterLas_().v'), 5, 'historiken kan läsas i webbkörning utan aktivt ark');
ctx.SpreadsheetApp.getActive = getActive;
assert.equal(Object.keys(ark).length, 0);
assert.equal(mejl.length, 0);

// Valfri mejlmodul: sändlista med flikar, mejltrigger nästa vardag kl. 08.
vm.runInContext(fs.readFileSync(path.join(path.dirname(GS), 'VinterMejl.gs'), 'utf8'), ctx);
ut = kor('vinterInstallera()');
assert.equal(triggers.filter(t => t.getHandlerFunction() === 'vinterTimme').length, 1);
assert.match(ut, /6 mätningar sparade/);
assert.match(ut, /Sändlistan: 0 aktiva mottagare/);
const ss = Object.values(ark)[0];
assert.equal(ss.namn, 'BAS vinterrapport – sändlista');
assert.deepEqual(ss.getSheetByName('Sändlista').data[0], ['Namn', 'Driftområde', 'E-post', 'Aktiv']);
assert.deepEqual(ss.getSheetByName('Inställningar').data.slice(1).map(r => r[0]), ['Skicka kl', 'Dagar', 'Natten', 'Nattbild kl', 'BAS (länk)']);
let morgon = triggers.filter(t => t.getHandlerFunction() === 'vinterMorgon');
assert.equal(morgon.length, 1); assert.equal(new Date(morgon[0].at).toISOString(), '2026-12-21T07:00:00.000Z', 'söndag → måndag kl. 08 svensk tid');
kor('vinterInstallera()');
assert.equal(triggers.length, 2, 'inga dubbla triggrar');
// Mottagare: Daniel i Östra, en inaktiv och en utan giltig adress
ss.getSheetByName('Sändlista').data.push(['Daniel Semprevivo', 'Östra Värmland', 'daniel@exempel.se', true], ['Vilande', 'Östra', 'v@exempel.se', false], ['Fel', 'Norra', 'ingen-adress', true]);
delete cache.basWXS3;
const sl = J(kor('vinterSandlista_(false)'));
assert.deepEqual(sl.mottagare, [{ namn: 'Daniel Semprevivo', do: 'Östra', epost: 'daniel@exempel.se', aktiv: true }]);
console.log('OK: Vinter.gs · installation, sändlista och planerat utskick');

// 5. Sex dygn med timkörningar: mätningar, prognoser och nattbilder kl. 04 för Östra
const annanFil = nyFil('annan-fil.jpg', null, 'BAS vinterrapport – nattbilder', t0);
for (let h = 1; h <= 6 * 24; h++) { SIMNU = t0 + h * 36e5; kor(`vinterTimme(${SIMNU})`); }
const s = JSON.parse(filer['BAS vinterprognos (data).json']);
assert.equal(Object.keys(s.fc).length, 7, 'en prognos per dygn: ' + Object.keys(s.fc));
assert.equal(smhiAnrop, 7 * 6, 'SMHI anropas bara en gång per dygn och station');
assert.ok(Object.keys(s.obs['1701']).length >= 140, 'timmätningar sparade');
assert.equal(s.obs['1703']['2026-12-21 13'][4], 's', 'nederbördstyp sparad');
assert.deepEqual(Object.keys(s.bilder).sort(), ['1703', '1704', '1705'], 'nattbilder bara för Östra');
assert.equal(s.bilder['1703'].dag, '2026-12-26');
const bilder = Object.values(drive).filter(f => f.mapp === 'BAS vinterrapport – nattbilder' && f.namn.startsWith('BAS-vinter-'));
const kvar = bilder.filter(f => !f.trash).length, bort = bilder.filter(f => f.trash).length;
assert.equal(kvar, 3 * 3 + 0, 'tre dygn sparas: ' + kvar); assert.equal(bort, 3 * 3, 'äldre raderade: ' + bort);
assert.equal(annanFil.trash, false);
console.log('OK: Vinter.gs · timjobb, nederbördstyp och nattbilder (3 dygn)');

// 6. Kalibrering och kontroll
const sam = kor(`vinterSammanfatta_(vinterLas_(), ${SIMNU})`);
assert.equal(sam.kalib['1701'][3], -1.2);
assert.equal(sam.kalib['1701'][12], 0.6);
const v = sam.verif;
assert.equal(v.length, 5);
assert.ok(v[0].n >= 24 && v[1].n >= 24, 'kontrollerade stationsdygn: ' + v.map(x => x.n));
assert.ok(v[0].traff >= 80 && v[1].traff >= 80, 'träffsäkerhet: ' + v.map(x => x.traff));
assert.ok(v[0].fel != null && v[0].fel < 1.5, 'medelfel lägsta vägyta: ' + v[0].fel);
assert.ok(v[0].halka > 0, 'halkdygn i facit');

// 7. Natten: kl. 18–07, timme för timme
SIMNU = Date.parse('2026-12-22T07:00:00Z');   // tisdag kl. 08
let n = J(kor(`vinterNatten_(vinterLas_(), ${SIMNU}, vinterInst_({}))`));
assert.deepEqual(n.h, ['18', '19', '20', '21', '22', '23', '00', '01', '02', '03', '04', '05', '06']);
assert.equal(n.pagar, false); assert.equal(n.fran, '2026-12-21T17:00:00.000Z');
assert.equal(n.st['1703'].length, 13); assert.equal(n.st['1703'][0][2], 's', 'snö kl. 18');
const ns = J(kor(`vinterNattSamman_(${JSON.stringify(n)}, ['1703','1704','1705'], {1703:'Gamma',1704:'Delta',1705:'Epsilon'})`));
assert.equal(ns.n, 3); assert.equal(ns.hog, 3); assert.equal(ns.forst, '18'); assert.equal(ns.perTim.length, 13); assert.ok(ns.maxN >= 1 && ns.maxN <= 3); assert.match(ns.neder, /^snö kl\. 18–/);
n = J(kor(`vinterNatten_(vinterLas_(), ${Date.parse('2026-12-21T23:30:00Z')}, vinterInst_({}))`));
assert.equal(n.pagar, true); assert.equal(n.h.length, 7, 'pågående natt fram till nu');
assert.equal(kor('vinterNiva_(-1, -3, "")'), 1); assert.equal(kor('vinterNiva_(-3, -2, "")'), 3); assert.equal(kor('vinterNiva_(0.5, -3, "s")'), 2); assert.equal(kor('vinterNiva_(5, 0, "k")'), 3); assert.equal(kor('vinterNiva_(2, null, "")'), 0);
console.log('OK: Vinter.gs · natten och samma regler som appen');

// 8. Skalet ger natten, nattbilderna och inställningarna, utan e-postadresser
SIMNU = t0 + 6 * 24 * 36e5 + 36e5;   // lördag kl. 07
d = kor('basVinterRapport_()');
assert.ok(d.natten && d.natten.h.length === 13, 'natten i svaret');
assert.deepEqual(Object.keys(d.nattbilder).sort(), ['1703', '1704', '1705']);
assert.match(d.nattbilder['1703'].src, /^data:image\/jpeg;base64,/);
assert.deepEqual(J(d.installningar), { natt: [18, 7], bildKl: 4, bildDo: ['Östra'] });
assert.doesNotMatch(JSON.stringify(d), /exempel\.se/);
console.log('OK: Vinter.gs · natten, nattbilder och inställningar i vinterrapporten');

// 9. Varningar och oväder med namn
let vr = J(kor(`vinterVarnLas_(${JSON.stringify(SMHI_VARN)})`));
assert.equal(vr.varmland.length, 1); assert.equal(vr.varmland[0].typ, 'Halka'); assert.equal(vr.varmland[0].niva, 'YELLOW');
assert.deepEqual(vr.namn, [{ namn: 'Björn', varmland: true, niva: 2, typ: 'Halka' }]);
console.log('OK: Vinter.gs · SMHI:s varningar och namngivna oväder');

// 10. Provmejlet: en mottagare, rätt driftområde, kapitlen, bilder natt och nu, inget oskyddat HTML
SIMNU = Date.parse('2026-12-26T07:00:00Z');   // lördag kl. 08
ut = kor('vinterProvMejl()');
assert.match(ut, /Skickat till 1: daniel@exempel\.se \(Östra\)/);
let m = mejl[0];
assert.equal(m.to, 'daniel@exempel.se'); assert.match(m.subject, /^Vinterrapport Östra · lör 26 dec · .*\(prov\)$/);
for (const k of ['1</div>', 'Sammanfattning', 'Natten', 'Läget nu', 'Prognos kommande 5 dygn', 'Kamerabilder natt och nu', 'Öppna hela rapporten']) assert.ok(m.htmlBody.includes(k), 'saknar ' + k);
assert.deepEqual(Object.keys(m.inlineImages).sort(), ['natt1703', 'natt1704', 'natt1705', 'nu1703', 'nu1704', 'nu1705']);
assert.match(m.htmlBody, /cid:natt1703/); assert.match(m.htmlBody, /Delta &lt;b&gt;/); assert.doesNotMatch(m.htmlBody, /Delta <b>/);
assert.match(m.htmlBody, /Gul varning · Halka/); assert.match(m.htmlBody, /Hög risk, antal/); assert.match(m.htmlBody, /Låg risk<\/td><td[^>]*>Inget halkvillkor uppfyllt/); assert.match(m.htmlBody, /Oväder med namn:<\/b> Björn \(berör Värmland\)/);
assert.doesNotMatch(m.htmlBody, /körlogg|entreprenör/i);
mejl = [];
// Morgonjobbet: på lördag inget utskick, nästa trigger måndag kl. 08
mejl = [];
assert.equal(kor('vinterMorgon()'), 'Inget utskick i dag.');
assert.equal(mejl.length, 0);
morgon = triggers.filter(t => t.getHandlerFunction() === 'vinterMorgon');
assert.equal(morgon.length, 1); assert.equal(new Date(morgon[0].at).toISOString(), '2026-12-28T07:00:00.000Z');
// Måndag kl. 08: skickar och planerar tisdag
SIMNU = Date.parse('2026-12-28T07:00:20Z');
assert.match(kor('vinterMorgon()'), /Skickat till 1/);
assert.equal(mejl.length, 1); assert.doesNotMatch(mejl[0].subject, /prov/);
assert.equal(new Date(triggers.find(t => t.getHandlerFunction() === 'vinterMorgon').at).toISOString(), '2026-12-29T07:00:00.000Z');
// Sommartid: kl. 08 svensk tid är 06 UTC
assert.equal(new Date(kor(`vinterLokalTid_('2027-06-14', 8, 0)`)).toISOString(), '2027-06-14T06:00:00.000Z');
assert.equal(new Date(kor(`vinterLokalTid_('2027-03-29', 8, 0)`)).toISOString(), '2027-03-29T06:00:00.000Z');
console.log('OK: Vinter.gs · provmejl, morgonutskick mån–fre kl. 08 och nästa utskick');

// 11. Samma beräkning som i appen (vinter.js) för samma indata, även med 6-timmarssteg
SIMNU = t0 + 30 * 36e5;
const j = JSON.parse(ctx.UrlFetchApp.fetchAll([{ url: 'x/lon/13.30000/lat/59.50000/' }])[0].getContentText());
const w = { id: '1701', name: 'Alfa', ll: [59.5, 13.3], t: -6, air: -5, time: new Date(SIMNU).toISOString() };
const kal = sam.kalib['1701'];
const server = kor(`vinterDygn_(${JSON.stringify(w)}, ${JSON.stringify(j)}, ${SIMNU}, ${JSON.stringify(kal)})`);
const klient = BasWinter.dygn(w, j, SIMNU, kal);
for (const [dk, p, est, sno, , mm] of server) {
  const c = klient.get(dk); assert.ok(c, 'dygn ' + dk);
  assert.ok(Math.abs(c.p - p) < 0.006, `p ${dk}: app ${c.p} server ${p}`);
  assert.ok(Math.abs(c.estMin - est) < 0.06, `vägyta ${dk}: app ${c.estMin} server ${est}`);
  assert.ok(Math.abs(c.snoCm - sno) < 0.06 && Math.abs(c.mm - mm) < 0.06, `snö ${dk}: app ${c.snoCm} server ${sno}`);
}
// 12. Appen visar säkerheten i procent när kontrollen finns
const html = BasWinter.dygnHtml([w], new Map([['1701', j]]), SIMNU, { ...sam, verif: v.map(x => ({ ...x, n: 40 })) });
assert.match(html, /Säkerhet \d+ %/);
assert.match(BasWinter.dygnHtml([w], new Map([['1701', j]]), SIMNU, null), /när Vinter\.gs är installerad/);
const forecast = new Map([['1701', j]]);
assert.match(BasWinter.dygnHtml([w], forecast, SIMNU, { ...sam, sedan: null, dygn: 0, at: null, verif: [] }), /Sparad prognoshistorik saknas/);
assert.match(BasWinter.dygnHtml([w], forecast, SIMNU, { ...sam, sedan: '2026-12-20', verif: [] }), /har sparade prognoser sedan 2026-12-20/);
// 13. Avinstallera tar bort båda triggrarna
kor('vinterAvinstallera()');
assert.equal(triggers.length, 0);
console.log('OK: Vinter.gs · skal, kalibrering, kontroll, samma beräkning som appen', JSON.stringify(v.map(x => [x.lead, x.n, x.traff, x.fel])));

// Timraderna läses från befintlig historik, även utanför nattens fönster.
{
  const namn = 'BAS vinterprognos (data).json';
  const gammal = filer[namn];
  const gammalNu = SIMNU;
  const timme = 36e5;
  filer[namn] = JSON.stringify({ obs: { 1701: {
    '2027-10-30 16': [-1, -2, -3, 2],
    '2027-10-31 02': [-2, -2, -3, 0],
    '2027-10-31 11': [-1, -1, -2, 1, 's'],
  } } });
  try {
    SIMNU = Date.parse('2027-10-31T10:15:00Z');
    const { fran, till, st } = ctx.vinterTimmarCache_(SIMNU);
    assert.equal(fran, Date.parse('2027-10-30T14:00:00Z'));
    assert.equal(till, Date.parse('2027-10-31T10:00:00Z'));
    const rad = st['1701'];
    assert.equal(rad.length, 21);
    assert.equal(JSON.stringify(rad[0]), '[-1,-3,"u"]');
    assert.equal(rad[1], 0);
    assert.equal(rad[10], 0);
    assert.equal(rad[11], 0);
    assert.equal(JSON.stringify(rad[20]), '[-1,-2,"s"]');
    ctx.vinterTimme();
    assert.notEqual(ctx.vinterTimmarCache_(SIMNU).st['1701'][20][2], 's', 'timjobbet gör att nästa svar får den nya mätningen');
    assert.equal(ctx.vinterTimmarCache_(SIMNU + timme).till, till + timme);
  } finally {
    filer[namn] = gammal;
    SIMNU = gammalNu;
  }
  console.log('OK: Vinter.gs · sparade timvärden, äldre poster, cache och vintertid');
}

// Ett ärende som försvinner ur realtidsflödet ligger kvar under samma säsong.
{
  const bas = ctx.basVinter82_, gammalNu = SIMNU;
  const filNamn = 'BAS vinterprognos (data).json', gammalFil = filer[filNamn];
  const sparat = JSON.parse(gammalFil);
  delete sparat.trafik;
  filer[filNamn] = JSON.stringify(sparat);
  const dag = 864e5;
  const data = (id,age,text) => ({ id, road:'63', text, time:new Date(SIMNU-age*dag).toISOString() });
  SIMNU=Date.parse('2027-01-02T10:00:00Z');
  const borta=data('a',2,'Olycka på grund av halka'),kvar=data('b',1,'Snödrev'),gammal={...data('c',8,'Blixthalka'),time:'2026-12-14T23:00:00Z'};
  const fore={...gammal,id:'d',time:'2026-12-14T22:59:59Z'},framtid=data('e',-1,'Planerat arbete');
  const events=[borta,kvar,gammal,fore,framtid];
  ctx.basVinter82_=()=>({...bas(),events:[...events]});
  try {
    ctx.vinterTimme();
    let d=ctx.basVinterRapport_().trafikhistorik;
    assert.equal(JSON.stringify(d.events.map(x=>x.id)),'["a","b","c"]');
    assert.equal(d.sedan,new Date(SIMNU).toISOString());
    events.splice(0,events.length,{...kvar,text:'Uppdatering. Snödrev kvar.'});
    SIMNU+=36e5;
    ctx.vinterTimme();
    d=ctx.basVinterRapport_().trafikhistorik;
    assert.equal(d.events.length,3);
    assert.equal(d.events.find(x=>x.id==='b').text,'Uppdatering. Snödrev kvar.');
    SIMNU=Date.parse('2027-03-31T21:59:59Z');
    ctx.vinterTimme();
    assert.equal(ctx.basVinterRapport_().trafikhistorik.events.length,3);
    SIMNU+=1000;
    events.push(data('f',0,'Halka'));
    ctx.vinterTimme();
    assert.equal(ctx.basVinterRapport_().trafikhistorik.events.length,0);
    assert.equal(JSON.parse(filer[filNamn]).trafik.events.length,3,'vintern finns kvar i arkivet över sommaren');
    SIMNU=Date.parse('2027-12-14T23:00:00Z');
    events.push(data('g',0,'Halka'));
    ctx.vinterTimme();
    d=ctx.basVinterRapport_().trafikhistorik;
    assert.equal(JSON.stringify(d.events.map(x=>x.id)),'["g"]');
    assert.equal(d.sedan,new Date(SIMNU).toISOString());
  } finally {
    ctx.basVinter82_=bas;
    SIMNU=gammalNu;
    filer[filNamn]=gammalFil;
  }
  console.log('OK: Vinter.gs · trafikärenden behålls mellan svar, uppdateras och gallras');
}
