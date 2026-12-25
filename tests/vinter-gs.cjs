/* Kör: node tests/vinter-gs.cjs  – testar Vinter.gs med påhittade data i en Node-kopia av Apps Script */
'use strict';
const assert = require('node:assert/strict'), vm = require('node:vm'), fs = require('node:fs');
const path = require('node:path'), SITE = path.join(__dirname, '..'), GS = path.join(SITE, 'apps-script', 'Vinter.gs');
let SIMNU = 0, filer = {}, cache = {}, triggers = [], smhiAnrop = 0, trvAnrop = [], trvUtanInclude = false;
const fmtTid = (d, f) => {
  const p = Object.fromEntries(new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Stockholm', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23' }).formatToParts(d).map(x => [x.type, x.value]));
  return f === 'yyyy-MM-dd HH' ? `${p.year}-${p.month}-${p.day} ${p.hour}` : f === 'yyyy-MM-dd' ? `${p.year}-${p.month}-${p.day}` : f === 'H' ? String(+p.hour) : (() => { throw Error('format ' + f); })();
};
// Påhittat "facit": luft och vägyta per station och timme. Dygn 2 kallt med snö.
const t0 = Date.parse('2026-12-20T05:00:00Z');   // kl. 06 svensk tid
const STN = [['1701', 'Alfa', 59.50, 13.30, 0], ['1702', 'Beta', 59.60, 13.70, -1], ['1703', 'Gamma', 60.00, 13.70, -2], ['1704', 'Delta', 59.70, 14.10, 0.5], ['1705', 'Epsilon', 59.40, 13.90, 1], ['1706', 'Zeta', 60.20, 13.50, -1.5]];
const hod = t => +fmtTid(new Date(t), 'H');
const facit = (st, t) => {
  const h = (t - t0) / 36e5, kall = h >= 24 && h < 48, natt = hod(t) < 7 || hod(t) >= 18;
  const air = (kall ? -4 : 2) + st[4] + (natt ? -1 : 1), yta = air + (natt ? -1.2 : 0.6);
  const snö = kall && h >= 30 && h < 42;
  return { air, yta, dew: air - 1.5, rain: snö ? 'snow' : 'no', snö };
};
const ctx = {
  console, Date: class extends Date { static now() { return SIMNU; } }, Math, JSON, Intl,
  Logger: { log: () => {} },
  Utilities: { formatDate: (d, tz, f) => fmtTid(d, f) },
  LockService: { getScriptLock: () => ({ tryLock: () => true, releaseLock() {} }) },
  CacheService: { getScriptCache: () => ({ get: k => cache[k] ?? null, put: (k, v) => { cache[k] = v; }, remove: k => { delete cache[k]; } }) },
  ScriptApp: { getProjectTriggers: () => triggers, deleteTrigger: t => { triggers = triggers.filter(x => x !== t); },
    newTrigger: fn => ({ timeBased: () => ({ everyHours: () => ({ create: () => { triggers.push({ getHandlerFunction: () => fn }); } }) }) }) },
  SpreadsheetApp: { getActive: () => ({ getId: () => 'ark1' }) },
  DriveApp: { getFileById: () => ({ getParents: () => ({ next: () => ({
    getFilesByName: n => { let done = !(n in filer); return { hasNext: () => !done, next: () => { done = true; return fil(n); } }; },
    createFile: (n, c) => { filer[n] = c; return fil(n); } }) }) }) },
  PropertiesService: { getScriptProperties: () => ({ getProperty: k => k === 'TRAFIKVERKET_APIKEY' ? 'testnyckel' : null }) },
  UrlFetchApp: { fetch: (url, r) => {
    trvAnrop.push(r.payload);
    if (/INCLUDE/.test(r.payload) && trvUtanInclude) return { getResponseCode: () => 400, getContentText: () => '{}' };
    const wm = [['1701', 'Alfa', 59.5, 13.3], ['1401', 'Åmål', 59.05, 12.70], ['1801', 'Karlskoga', 59.33, 14.52], ['2001', 'Ludvika', 60.15, 15.19], ['0101', 'Stockholm', 59.33, 18.06], ['1402', 'Borttagen', 58.9, 12.5, true]]
      .map(([Id, Name, la, lo, Deleted]) => ({ Id, Name, Deleted, Geometry: { WGS84: `POINT (${lo} ${la})` }, Observation: { Sample: new Date(SIMNU).toISOString(), Surface: { Temperature: { Value: -1 } }, Air: { Temperature: { Value: -2 }, Dewpoint: { Value: -3 } }, Weather: { Precipitation: 'snow' } } }));
    return { getResponseCode: () => 200, getContentText: () => JSON.stringify({ RESPONSE: { RESULT: [{ WeatherMeasurepoint: wm }] } }) };
  }, fetchAll: reqs => reqs.map(r => {
    smhiAnrop++;
    const m = r.url.match(/lon\/([0-9.]+)\/lat\/([0-9.]+)/), st = STN.find(s => Math.abs(s[3] - +m[1]) < 1e-3 && Math.abs(s[2] - +m[2]) < 1e-3);
    const start = Math.floor(SIMNU / 36e5) * 36e5, ts = [];
    for (let i = 0; i < 130; i++) { const t = start + i * 36e5, f = facit(st, t);
      ts.push({ time: new Date(t).toISOString().replace('.000Z', 'Z'), data: { air_temperature: f.air + 0.3, relative_humidity: 85, probability_of_precipitation: f.snö ? 90 : 5,
        precipitation_amount_mean: f.snö ? 0.5 : 0, precipitation_amount_max: f.snö ? 1 : 0, precipitation_frozen_part: f.snö ? 95 : -9, predominant_precipitation_type_at_surface: f.snö ? 5 : 0 } }); }
    return { getResponseCode: () => 200, getContentText: () => JSON.stringify({ timeSeries: ts }) };
  }) },
};
function fil(n) { return { getBlob: () => ({ getDataAsString: () => filer[n] }), setContent: c => { filer[n] = c; } }; }
vm.createContext(ctx);
// Kod.gs i miniatyr: bara vinterrapportens funktion, som i Codex Kod.gs 15
vm.runInContext(`function basVinter82_(){ return { ok: true, at: new Date(SIMNU).toISOString(), errors: [], frost: [], roads: [], events: [], stations: STN.map(s => { const f = facit(s, SIMNU - 6e5);
  return { id: s[0], name: s[1], ll: [s[2], s[3]], time: new Date(SIMNU - 6e5).toISOString(), t: f.yta, air: f.air, dew: f.dew, rain: f.rain }; }) }; }`, Object.defineProperties(ctx, { STN: { value: STN }, facit: { value: facit }, SIMNU: { get: () => SIMNU } }));
vm.runInContext(fs.readFileSync(GS, 'utf8'), ctx);

// 1. Skalet: basVinter82_ ger fältet prognos, och originalet är kvar
SIMNU = t0;
let d = vm.runInContext('basVinter82_()', ctx);
assert.ok(d.ok && Array.isArray(d.stations) && d.prognos && d.prognos.kalib && Array.isArray(d.prognos.verif), 'prognos i svaret');
assert.equal(vm.runInContext('typeof BAS_VINTER_ORIG', ctx), 'function');
// Grannstationer: utanför Värmland, inom rutan, inte borttagna. Cachas: andra anropet frågar inte Trafikverket igen.
assert.equal(JSON.stringify(d.grannar.map(w => w.id)), '["1401","1801","2001"]');
assert.equal(JSON.stringify(d.grannar[0]), JSON.stringify({ id: '1401', name: 'Åmål', ll: [59.05, 12.7], time: new Date(t0).toISOString(), t: -1, air: -2, dew: -3, rain: 'snow', granne: true }));
assert.equal(trvAnrop.length, 1); assert.match(trvAnrop[0], /<INCLUDE>Observation\.Surface\.Temperature\.Value<\/INCLUDE>/);
vm.runInContext('basVinter82_()', ctx); assert.equal(trvAnrop.length, 1, 'grannar från cachen');
// Godtas inte fälturvalet frågar den en gång till utan urval
delete cache.basWXG2; trvUtanInclude = true;
d = vm.runInContext('basVinter82_()', ctx);
assert.equal(d.grannar.length, 3); assert.equal(trvAnrop.length, 3); assert.doesNotMatch(trvAnrop[2], /INCLUDE/);
trvUtanInclude = false;
console.log('OK: Vinter.gs · grannstationer för På väg in (urval, cache, reserv utan fälturval)');

// 2. Installera: en timtrigger, första körningen sparar mätningar och dagens prognos (kl. 06)
SIMNU = t0;
const ut = vm.runInContext(`vinterInstallera()`, ctx);
assert.equal(triggers.length, 1);
assert.match(ut, /6 mätningar sparade\. Prognos sparad för 6 av 6/);
vm.runInContext('vinterInstallera()', ctx);
assert.equal(triggers.length, 1, 'ingen dubbel trigger');

// 3. Sex dygn med timkörningar
for (let h = 1; h <= 6 * 24; h++) { SIMNU = t0 + h * 36e5; vm.runInContext(`vinterTimme(${SIMNU})`, ctx); }
const s = JSON.parse(filer['BAS vinterprognos (data).json']);
assert.equal(Object.keys(s.fc).length, 7, 'en prognos per dygn: ' + Object.keys(s.fc));
assert.equal(smhiAnrop, 7 * 6, 'SMHI anropas bara en gång per dygn och station');
assert.ok(Object.keys(s.obs['1701']).length >= 140, 'timmätningar sparade');

// 4. Kalibrering: nattetimmar ger yta 1,2 under luft, dagtimmar 0,6 över
const sam = vm.runInContext(`vinterSammanfatta_(vinterLas_(), ${SIMNU})`, ctx);
assert.equal(sam.kalib['1701'][3], -1.2);
assert.equal(sam.kalib['1701'][12], 0.6);

// 5. Kontrollen: prognoserna för de kalla dygnen träffar
const v = sam.verif;
assert.equal(v.length, 5);
assert.ok(v[0].n >= 24 && v[1].n >= 24, 'kontrollerade stationsdygn: ' + v.map(x => x.n));
assert.ok(v[0].traff >= 80 && v[1].traff >= 80, 'träffsäkerhet: ' + v.map(x => x.traff));
assert.ok(v[0].fel != null && v[0].fel < 1.5, 'medelfel lägsta vägyta: ' + v[0].fel);
assert.ok(v[0].halka > 0, 'halkdygn i facit');

// 6. Samma beräkning som i appen (vinter.js) för samma indata
global.window = global;
for (const name of ['sweref', 'granser', 'roads', 'do', 'engine', 'bas-data', 'vinter']) require(SITE + '/' + name + '.js');
SIMNU = t0 + 30 * 36e5;
const j = JSON.parse(ctx.UrlFetchApp.fetchAll([{ url: 'x/lon/13.30000/lat/59.50000/' }])[0].getContentText());
const w = { id: '1701', name: 'Alfa', ll: [59.5, 13.3], t: -6, air: -5, time: new Date(SIMNU).toISOString() };
const kal = sam.kalib['1701'];
const server = vm.runInContext(`vinterDygn_(${JSON.stringify(w)}, ${JSON.stringify(j)}, ${SIMNU}, ${JSON.stringify(kal)})`, ctx);
const klient = BasWinter.dygn(w, j, SIMNU, kal);
for (const [dk, p, est] of server) {
  const c = klient.get(dk); assert.ok(c, 'dygn ' + dk);
  assert.ok(Math.abs(c.p - p) < 0.006, `p ${dk}: app ${c.p} server ${p}`);
  assert.ok(Math.abs(c.estMin - est) < 0.06, `vägyta ${dk}: app ${c.estMin} server ${est}`);
}
// 7. Appen visar säkerheten i procent när kontrollen finns
const html = BasWinter.dygnHtml([w], new Map([['1701', j]]), SIMNU, { ...sam, verif: v.map(x => ({ ...x, n: 40 })) });
assert.match(html, /Säkerhet \d+ %/);
assert.match(BasWinter.dygnHtml([w], new Map([['1701', j]]), SIMNU, null), /när Vinter\.gs är installerad/);
// 8. Avinstallera tar bort triggern
vm.runInContext('vinterAvinstallera()', ctx);
assert.equal(triggers.length, 0);
console.log('OK: Vinter.gs · skal, installation, timjobb, kalibrering, kontroll, samma beräkning som appen', JSON.stringify(v.map(x => [x.lead, x.n, x.traff, x.fel])));
