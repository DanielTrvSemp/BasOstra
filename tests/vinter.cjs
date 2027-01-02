/* Kör: node tests/vinter.cjs  (endast påhittade data) – Läget nu och framåt i vinterrapporten */
'use strict';
const assert = require('node:assert/strict');
global.window = global;
for (const name of ['sweref', 'granser', 'roads', 'do', 'engine', 'bas-data', 'vinter']) require('../' + name + '.js');
const { riskAhead, dewPoint, framHtml } = BasWinter;

const now = Date.parse('2026-12-25T10:40:00Z');
const h = n => new Date(now + n * 3600000).toISOString().replace(/:\d\d\.\d+Z$/, ':00Z');
const serie = (fn, n = 8) => ({ timeSeries: Array.from({ length: n }, (_, i) => ({ time: h(i + 1), data: fn(i + 1) })) });
const torr = t => ({ air_temperature: t, relative_humidity: 70, precipitation_amount_mean: 0, precipitation_frozen_part: -9, predominant_precipitation_type_at_surface: 0 });
const w = { id: '1', name: 'Test', ll: [59.6, 13.5], time: new Date(now).toISOString(), t: -1, air: -2, dew: -5, rain: 'no' };

// Daggpunkt enligt Magnus: 0 °C och 100 % ger 0 °C, lägre fukt ger lägre daggpunkt
assert.ok(Math.abs(dewPoint(0, 100)) < 0.01);
assert.ok(dewPoint(5, 60) < -2 && dewPoint(5, 60) > -3);
assert.equal(dewPoint(5, 0), null);

// Torrt och kallt: ingen träff, vägytan följer luftens ändring (mätt −1, luft −2 → +1 ger 0)
let r = riskAhead(w, serie(() => torr(-1)), now, now + 3 * 3600000);
assert.equal(r.level, 1);
assert.equal(r.est[0], 0);
assert.equal(r.typ, null);

// Snö på kall vägyta inom tre timmar ger hög
r = riskAhead(w, serie(i => i === 2 ? { ...torr(-3), precipitation_amount_mean: 0.6, predominant_precipitation_type_at_surface: 5, precipitation_frozen_part: 95 } : torr(-3)), now, now + 3 * 3600000);
assert.equal(r.level, 3);
assert.equal(r.typ, 'Snö');
assert.match(r.reason, /kall vägyta/);

// Regn när vägytan beräknas till +0,5 ger förhöjd
r = riskAhead({ ...w, t: 0.5, air: 1 }, serie(() => ({ ...torr(1), precipitation_amount_mean: 0.3, predominant_precipitation_type_at_surface: 1 })), now, now + 3 * 3600000);
assert.equal(r.level, 2);

// Underkylt regn ger alltid hög
r = riskAhead({ ...w, t: 3, air: 3 }, serie(() => ({ ...torr(3), precipitation_amount_mean: 0.2, predominant_precipitation_type_at_surface: 3 })), now, now + 3 * 3600000);
assert.equal(r.level, 3);
assert.equal(r.typ, 'Underkylt regn');

// Fuktig luft och vägyta under daggpunkten utan nederbörd: frost möjlig (vägyta −3, daggpunkt ca −2,2)
r = riskAhead({ ...w, t: -3, air: -2 }, serie(() => ({ ...torr(-2), relative_humidity: 99 })), now, now + 3 * 3600000);
assert.equal(r.level, 3);
assert.match(r.reason, /Frost/);
// Samma luft men vägytan varmare än daggpunkten: ingen frost
assert.equal(riskAhead(w, serie(() => ({ ...torr(-2), relative_humidity: 99 })), now, now + 3 * 3600000).level, 1);

// Fönstret räknar bara timmarna efter starten: snö timme 5 syns i 3–6 tim men inte i närmaste 3 tim
const sen = serie(i => i === 5 ? { ...torr(-3), precipitation_amount_mean: 1, predominant_precipitation_type_at_surface: 5 } : torr(-3));
assert.equal(riskAhead(w, sen, now, now + 3 * 3600000).level, 1);
assert.equal(riskAhead(w, sen, now + 3 * 3600000, now + 6 * 3600000).level, 3);

// Utan vägyta används luften, och SMHI:s saknade värden (9999) hoppas över
r = riskAhead({ ...w, t: null }, serie(i => i === 1 ? { air_temperature: 9999 } : torr(4)), now, now + 3 * 3600000);
assert.equal(r.basis, 'luft');
assert.equal(r.est[0], 4);

// Ingen prognos: okänt
assert.equal(riskAhead(w, null, now, now + 3 * 3600000).level, 0);
assert.equal(riskAhead(w, { timeSeries: [] }, now, now + 3 * 3600000).reason, 'Prognos saknas');

// Rutorna: medan prognosen hämtas, och när den har kommit
const ws = [{ ...w, level: 3, reason: 'Underkyld nederbörd', rain: 'freezingRain' }, { ...w, id: '2', name: 'Två', level: 1, reason: 'Inget' }];
let html = framHtml(ws, null, now);
assert.match(html, /Läget nu och närmaste timmarna/);
assert.match(html, /Hög risk/); assert.match(html, /1 av 2 stationer/);
assert.match(html, /Hämtar SMHI/);
assert.match(html, /Att uppmärksamma/);
assert.match(html, /Underkylt regn vid 1 st/);
const fc = new Map([['1', sen], ['2', null]]);
html = framHtml(ws, fc, now);
assert.doesNotMatch(html, /Hämtar SMHI/);
assert.match(html, /\+6 tim/);
assert.match(html, /saknas för 1 av 2/);
assert.match(html, /<b>Test<\/b> · Hög nu/);
// Inget från användaren eller stationsnamn tolkas som HTML
html = framHtml([{ ...ws[0], name: '<img src=x onerror=alert(1)>' }], null, now);
assert.doesNotMatch(html, /<img src=x/);

console.log('OK: vinterrapport · läget nu och framåt (daggpunkt, fönster, regler, rutor)');

// ---- Kommande 5 dygn ----
{
  const { dygn, dygnHtml, phi } = BasWinter;
  assert.ok(Math.abs(phi(0) - 0.5) < 1e-6 && phi(3) > 0.998 && phi(-3) < 0.002);
  // Timvis 48 tim, sedan var 3:e timme till 6 dygn. Dygn 2 (i morgon, svensk tid) får snö på kall väg.
  const start = Date.parse('2026-12-25T11:00:00Z'), rows = [];
  for (let h = 0; h < 144; h += h < 48 ? 1 : 3) rows.push({ time: new Date(start + h * 3600000).toISOString().replace('.000Z', 'Z'), h });
  const mk = fn => ({ timeSeries: rows.map(r => ({ time: r.time, data: fn(r.h) })) });
  const imorgon = h => h >= 14 && h < 36;   // 26 dec svensk tid ungefär
  const j = mk(h => ({ air_temperature: imorgon(h) ? -4 : 3, relative_humidity: 80, probability_of_precipitation: imorgon(h) ? 90 : 5,
    precipitation_amount_mean: imorgon(h) ? 0.5 : 0, precipitation_frozen_part: imorgon(h) ? 95 : -9, predominant_precipitation_type_at_surface: imorgon(h) ? 5 : 0 }));
  const st = { id: 'a', name: 'Alfa', ll: [59.6, 13.5], t: 2, air: 3, time: new Date(start).toISOString() };
  const m = dygn(st, j, start);
  const d26 = m.get('2026-12-26'), d28 = m.get('2026-12-28');
  assert.ok(d26.p > 0.8, 'snö på kall väg ger hög sannolikhet: ' + d26.p);
  assert.ok(d28.p < 0.1, 'plusgrader och uppehåll ger låg sannolikhet: ' + d28.p);
  assert.ok(d26.snoCm > 8 && d26.snoCm < 12, 'snö i cm: ' + d26.snoCm);   // 0,5 mm/h i ca 22 tim × 0,95
  assert.equal(d26.typ, 'Snö');
  // Osäkerheten växer: samma läge (luft −0,5, regn 60 %) ger mer utjämnad sannolikhet längre fram
  const nära = mk(h => ({ air_temperature: -0.5, relative_humidity: 80, probability_of_precipitation: 60, precipitation_amount_mean: 0.3, predominant_precipitation_type_at_surface: 1, precipitation_frozen_part: 0 }));
  const md = dygn({ ...st, t: -0.5, air: -0.5 }, nära, start);
  const ps = [...md.values()].map(x => x.p);
  assert.ok(ps[1] > ps[4], 'sannolikheten närmar sig 50 % med tiden: ' + ps.map(p => p.toFixed(2)));
  // Rutorna: fem dygn, kontrolldag föreslås, inget som HTML från stationsnamn
  const html = dygnHtml([{ ...st, name: '<b>x</b>' }], new Map([['a', j]]), start);
  assert.equal((html.match(/class="wx-dag"/g) || []).length, 5);
  assert.match(html, /Förslag på kontrolldagar/);
  assert.match(html, /I morgon/);
  assert.match(html, /Snö ca 1\d cm|Snö ca \d cm/);
  assert.doesNotMatch(html, /<b>x<\/b>/);
  assert.match(dygnHtml([st], null, start), /Hämtar/);
  console.log('OK: vinterrapport · kommande 5 dygn (sannolikhet, snö, kontrolldagar)');
}

// ---- Samma regler överallt, och förklaringen ----
{
  const now = Date.now(), w = { time: new Date(now).toISOString(), t: -0.5, dew: -3 };
  const lv = p => BasWinter.risk({ ...w, ...p }, now)[0];
  assert.equal(lv({ rain: 'snow' }), 3, 'snö på vägyta under 0 °C ger hög');
  assert.equal(lv({ rain: 'snow', t: 0.5 }), 2, 'snö på vägyta 0–1 °C ger förhöjd');
  assert.equal(lv({ rain: 'rain', t: 0 }), 3, 'regn vid exakt 0 °C ger hög');
  assert.equal(lv({ rain: 'no', t: -0.5, dew: -0.4 }), 3, 'frost: vägyta under daggpunkten');
  const f = BasWinter.forklaring();
  for (const ord of ['Hög risk', 'Förhöjd risk', 'Låg risk', 'Okänt', 'Daggpunkt', 'Procent per dygn', 'Kontrolldag', '0 °C eller kallare', 'Säkerhet', 'Underlaget', 'σ(h)', 'Hur mycket kan man lita på det?', 'Lågtryckets bana', 'Det som inte ingår'])
    assert.ok(f.includes(ord), 'förklaringen saknar ' + ord);
  console.log('OK: vinterrapport · samma halkregler i Nu och prognos, förklaringen finns');
}

// ---- Sammanfattningen överst ----
{
  const start = Date.parse('2026-12-25T11:00:00Z'), rows = [];
  for (let h = 0; h < 144; h += h < 48 ? 1 : 3) rows.push({ time: new Date(start + h * 3600000).toISOString().replace('.000Z', 'Z'), h });
  const snö = h => h >= 14 && h < 36;
  const j = { timeSeries: rows.map(r => ({ time: r.time, data: { air_temperature: snö(r.h) ? -4 : 3, relative_humidity: 80, probability_of_precipitation: snö(r.h) ? 90 : 5, precipitation_amount_mean: snö(r.h) ? 0.5 : 0, precipitation_frozen_part: snö(r.h) ? 95 : -9, predominant_precipitation_type_at_surface: snö(r.h) ? 5 : 0 } })) };
  const ws = [{ id: 'a', name: 'A', ll: [59.6, 13.5], t: -1, air: 0, time: new Date(start).toISOString(), level: 3 }, { id: 'b', name: 'B', ll: [59.7, 13.6], t: 1, air: 2, time: new Date(start).toISOString(), level: 1 }];
  let html = BasWinter.sammanfattning(ws, null, start, null);
  assert.match(html, /Nu:<\/b> hög risk på 1 av 2 stationer/);
  assert.match(html, /hämtar SMHI/);
  html = BasWinter.sammanfattning(ws, new Map([['a', j], ['b', j]]), start, null);
  assert.match(html, /Trolig halka:<\/b> i morgon\./);
  assert.match(html, /Kontrolldagar:<\/b> i morgon \(snö ca \d+ cm\)\./);
  console.log('OK: vinterrapport · sammanfattning överst');
}

// ---- På väg in: stationer i vindriktningen ----
{
  const { vindDO, uppstroms, narmastHtml, riktning } = BasWinter;
  assert.equal(riktning(0), 'norr'); assert.equal(riktning(225), 'sydväst'); assert.equal(riktning(350), 'norr');
  const start = Date.parse('2026-12-25T11:00:00Z'), iso = t => new Date(t).toISOString().replace('.000Z', 'Z');
  // SMHI: vind från sydväst (225°) 8 m/s → efter vridning 245°, fart 12,8 m/s
  const fc = { timeSeries: [0, 1, 2, 3].map(h => ({ time: iso(start + h * 3600000), data: { wind_speed: 8, wind_from_direction: 225, air_temperature: -2 } })) };
  const ws = [{ id: 'a', name: 'Filipstad', ll: [59.71, 14.17], level: 1 }, { id: 'b', name: 'Storfors', ll: [59.53, 14.27], level: 1 }];
  const v = vindDO(ws, new Map([['a', fc], ['b', fc]]), start);
  assert.ok(Math.abs(v.fran - 245) < 0.5 && Math.abs(v.fart - 12.8) < 0.01, JSON.stringify(v));
  const t0 = iso(start);
  const andra = [
    { id: 'x', name: 'Åmål', ll: [59.05, 12.70], level: 3, rain: 'snow', t: -1, time: t0 },       // sydväst, ca 100 km
    { id: 'y', name: 'Grums', ll: [59.35, 13.10], level: 2, rain: 'drizzle', t: 0.5, time: t0 },   // västsydväst, ca 60 km
    { id: 'z', name: 'Örebro', ll: [59.27, 15.21], level: 3, rain: 'snow', t: -2, time: t0 },      // öster: fel håll
    { id: 'n', name: 'Nära', ll: [59.63, 14.10], level: 3, rain: 'snow', t: -2, time: t0 },        // för nära
    { id: 'a', name: 'Filipstad', ll: [59.71, 14.17], level: 1 }                                    // egen station räknas inte
  ];
  const u = uppstroms(ws, andra, v);
  assert.deepEqual(u.lista.map(x => x.w.id), ['x', 'y'], 'hög risk först, bara stationer i vindriktningen');
  assert.ok(u.lista[0].km > 80 && u.lista[0].km < 130, 'avstånd ' + u.lista[0].km);
  let html = narmastHtml(ws, andra, new Map([['a', fc], ['b', fc]]), start, 'Östra');
  assert.match(html, /Närmast i vindriktningen/);
  assert.match(html, /Vädret kommer från <b>väster|Vädret kommer från <b>sydväst/);
  assert.match(html, /Åmål/); assert.doesNotMatch(html, /Örebro/);
  assert.match(html, /Kan nå Östra om ca \d+–\d+ tim/);
  assert.equal(narmastHtml(ws, andra, null, start, 'Östra'), '');
  // I sammanfattningen
  html = BasWinter.sammanfattning(ws, new Map([['a', fc], ['b', fc]]), start, null, andra, 'Östra');
  assert.match(html, /På väg in från (väster|sydväst):<\/b> snö och hög risk vid Åmål och Grums, kan nå Östra om ca/);
  // Lugnt i vindriktningen
  html = BasWinter.sammanfattning(ws, new Map([['a', fc], ['b', fc]]), start, null, andra.map(w => ({ ...w, level: 1 })), 'Östra');
  assert.match(html, /På väg in:<\/b> lugnt i vindriktningen/);
  // Stationsnamn tolkas inte som HTML
  html = narmastHtml(ws, [{ ...andra[0], name: '<img src=x>' }], new Map([['a', fc]]), start, 'Östra');
  assert.doesNotMatch(html, /<img src=x>/);
  console.log('OK: vinterrapport · närmast i vindriktningen (vind, stationer uppströms)');
}

// ---- Natten, kamerabilder natt och nu ----
{
  const B = BasWinter, fran = Date.parse('2026-12-27T17:00:00Z');
  assert.equal(B.nivaTimme([-1, -3, '']), 1); assert.equal(B.nivaTimme([-3, -2, '']), 3); assert.equal(B.nivaTimme([0.5, -3, 's']), 2); assert.equal(B.nivaTimme([4, 0, 'u']), 3); assert.equal(B.nivaTimme(0), 0); assert.equal(B.nivaTimme([2, null, '']), 0);
  const h = ['18', '19', '20', '21', '22', '23', '00', '01', '02', '03', '04', '05', '06'];
  const rad = (start, typ, t) => h.map((_, i) => [i >= start ? t : 2, -6, i >= start ? typ : '']);
  const natt = { fran: new Date(fran).toISOString(), till: new Date(fran + 13 * 36e5).toISOString(), pagar: false, h, st: { a: rad(5, 's', -1.5), b: rad(8, 's', -0.4), c: h.map(() => [3, -4, '']) } };
  const ws = [{ id: 'a', name: 'Filipstad', ll: [59.71, 14.17], level: 3, photo: 'https://api.trafikinfo.trafikverket.se/v2/Images/RoadConditionCamera_1.Jpeg', photoTime: new Date(fran + 14 * 36e5).toISOString() },
    { id: 'b', name: 'Hagfors <i>', ll: [60.03, 13.69], level: 2, photo: 'https://api.trafikinfo.trafikverket.se/v2/Images/RoadConditionCamera_2.Jpeg', photoTime: new Date(fran + 14 * 36e5).toISOString() },
    { id: 'c', name: 'Storfors', ll: [59.53, 14.27], level: 1 }];
  const ns = B.nattSamman(natt, ws);
  assert.deepEqual({ n: ns.n, hog: ns.hog, forst: ns.forst, min: ns.min, minNamn: ns.minNamn }, { n: 3, hog: 2, forst: '23', min: -1.5, minNamn: 'Filipstad' });
  assert.equal(ns.neder, 'snö kl. 23–07');
  let html = B.nattHtml(ws, natt, fran + 14 * 36e5, { natt: [18, 7], bildKl: 4 });
  assert.match(html, /Hög risk någon gång under natten vid 2 av 3 stationer\. Första kl\. 23, flest samtidigt 2 av 3 kl\. 02\. Lägsta vägyta −1,5° \(Filipstad kl\. 23\)\. Snö kl\. 23–07\./);
  assert.match(html, /Hög risk, antal<\/span>(<span class="wx-natt-c noll">0<\/span>){5}<span class="wx-natt-c">1<\/span>/, 'antal per timme under rutorna');
  assert.match(html, /<dt>.*Låg risk<\/dt><dd>Inget halkvillkor uppfyllt/);
  assert.equal((html.match(/<i style="background:[^"]*" title=/g) || []).length, 3 * 13, 'en ruta per station och timme');
  const radar = B.radarNattHtml(ws, natt, fran + 14 * 36e5);
  assert.match(radar, /radar_2612272100\.png/, 'radar kl. 22 svensk tid = 21 UTC');
  assert.match(radar, /radar_2612280300\.png/); assert.doesNotMatch(html, /Hagfors <i>/);
  assert.match(B.radarNattHtml(ws, null, fran + 14 * 36e5), /radar_2612272100\.png/, 'radarn är tillgänglig utan VViS-historik');
  assert.match(B.nattHtml(ws, null, fran, null), /Vinter\.gs version 3/);
  assert.equal(B.radarUrl(Date.parse('2026-12-25T03:02:10Z')), 'https://opendata-download-radar.smhi.se/api/version/latest/area/sweden/product/comp/2026/12/25/radar_2612250300.png');
  // Sammanfattningen tar med natten
  html = B.sammanfattning(ws, null, fran + 14 * 36e5, null, [], 'Östra', { natten: natt });
  assert.match(html, /<b>Natten:<\/b> hög risk någon gång under natten vid 2 av 3 stationer\. Första kl\. 23, flest samtidigt 2 av 3 kl\. 02\./);
  // Kamerabilder: nattbild bara som data-URL, nu från Trafikverket
  html = B.kameraPar(ws, { a: { tid: new Date(fran + 11 * 36e5).toISOString(), src: 'data:image/jpeg;base64,AAAA' }, b: { tid: 'x', src: 'javascript:alert(1)' } }, fran + 14 * 36e5, { bildKl: 4, bildDo: ['Östra'] });
  assert.match(html, /src="data:image\/jpeg;base64,AAAA"/);
  assert.doesNotMatch(html, /javascript:/); assert.match(html, /Natten: ingen bild/);
  assert.match(html, /Storfors/); assert.match(html, /Senaste bild: ingen bild/);
  assert.equal((html.match(/RoadConditionCamera_/g) || []).length, 4, 'bild nu och länk per kamera');
  assert.match(B.kameraPar(ws, {}, fran, null), /Vinter\.gs version 3/);
  console.log('OK: vinterrapport · natten timme för timme, radar under natten, kamerabilder natt och nu');
}

// ---- SMHI:s varningar och oväder med namn ----
{
  const B = BasWinter;
  const lista = [{ event: { sv: 'Halka' }, warningAreas: [{ warningLevel: { sv: 'Gul', code: 'YELLOW' }, areaName: { sv: 'Värmlands län' }, affectedAreas: [{ sv: 'Värmlands län' }], approximateStart: '2026-12-26T12:00:00Z',
      descriptions: [{ title: { code: 'INCIDENT' }, text: { sv: 'Snöovädret Cecilia ger <b>halka</b>.' } }] }] },
    { event: { sv: 'Vattenbrist' }, warningAreas: [{ warningLevel: { sv: 'Meddelande', code: 'MESSAGE' }, areaName: { sv: 'Värmlands län' }, affectedAreas: [{ sv: 'Värmlands län' }] }] },
    { event: { sv: 'Vind' }, warningAreas: [{ warningLevel: { sv: 'Orange', code: 'ORANGE' }, areaName: { sv: 'Skagerrak' }, descriptions: [{ title: { code: 'INCIDENT' }, text: { sv: 'Stormen Anna.' } }] }] }];
  const v = B.varnLas(lista);
  assert.equal(v.varmland.length, 1); assert.equal(v.varmland[0].typ, 'Halka');
  assert.deepEqual(v.namn.map(x => [x.namn, x.varmland, x.niva]), [['Cecilia', true, 1], ['Anna', false, 2]]);
  const html = B.varnHtml(v);
  assert.match(html, /Oväder med namn: Cecilia/); assert.match(html, /Gul varning · Halka/); assert.doesNotMatch(html, /<b>halka<\/b>/);
  assert.match(B.sammanfattning([], null, Date.now(), null, [], 'Östra', { varn: v }), /Oväder med namn:<\/b> Cecilia \(berör Värmland\), Anna\.[\s\S]*SMHI varnar:<\/b> gul varning för halka/);
  console.log('OK: vinterrapport · SMHI:s varningar och namngivna oväder');
}

// ---- Prognoskartan: tider, färger, isobarer, tryckcentra och lågtryckets bana ----
{
  const B = BasWinter, now = Date.parse('2026-12-25T16:20:00Z'), t = B.skandTider(now);
  assert.equal(t[0].id, '20261225T170000Z'); assert.equal(t[1].id, '20261225T180000Z'); assert.equal(t[2].id, '20261226T000000Z');
  assert.ok(t[t.length - 1].t <= now + 120 * 36e5 && t.length === 21, 'tidpunkter: ' + t.length);
  assert.equal(B.precipFarg(0.05, 0), null); assert.equal(B.precipFarg(0.5, 95), '#8eaaf7'); assert.equal(B.precipFarg(4, 0), '#1f7020'); assert.equal(B.precipFarg(0.2, 50), '#b8ece5'); assert.equal(B.precipFarg(0.2, -9), '#c9ebb8');
  // Påhittat rutnät 40 × 40 med 50 km mellan punkterna och ett lågtryck som flyttar sig österut
  const nx = 40, ny = 40, xy = []; for (let r = 0; r < ny; r++) for (let c = 0; c < nx; c++) xy.push([c * 50, -(r * 50)]);
  const grid = { nx, ny, xy }, falt = cx => xy.map(([x, y]) => 1012 - 30 * Math.exp(-((x - cx) ** 2 + (y + 1000) ** 2) / (2 * 300 ** 2)));
  const iso = B.isobarer(grid, falt(600));
  assert.ok(iso.length > 1000 && /^M[\d.,-]+L/.test(iso), 'isobarer ritas');
  const c = B.tryckCentra(grid, falt(600), null).filter(x => x.typ === 'L');
  assert.equal(c.length, 1); assert.ok(Math.abs(c[0].x - 600) <= 50 && Math.abs(c[0].y + 1000) <= 50 && c[0].p <= 983, JSON.stringify(c));
  const ramar = [0, 1, 2, 3, 4].map(k => ({ t: now + k * 6 * 36e5, centra: B.tryckCentra(grid, falt(400 + k * 250), null) }));
  const b = B.banor(ramar);
  assert.equal(b.length, 1); assert.equal(b[0].p.length, 5); assert.ok(b[0].p[4].x > b[0].p[0].x, 'banan går österut');
  const karta = { r: [0, 2000, 0, 2000], land: [[0, 0, 500, 0, 0, 500]], grans: [] };
  const svg = B.skandSvg(2, ramar.map(f => ({ ...f, iso: 'M0,0L1,1', bild: 'data:image/png;base64,AA' })), grid, karta, b, 'Östra');
  assert.match(svg, /<polyline points=/); assert.match(svg, />L<\/text>/); assert.match(svg, /data:image\/png;base64,AA/);
  console.log('OK: vinterrapport · prognoskartan (tider, nederbördsfärger, isobarer, lågtryck och bana)');
}

// ---- Kartans orter, utsnitt och banor som följer tiden ----
{
  const B = BasWinter, now = Date.parse('2026-12-28T07:00:00Z');
  const nx = 40, ny = 40, xy = []; for (let r = 0; r < ny; r++) for (let c = 0; c < nx; c++) xy.push([-700 + c * 60, -(5800 + r * 55)]);
  const grid = { nx, ny, xy }, falt = cx => xy.map(([x, y]) => 1012 - 30 * Math.exp(-((x - cx) ** 2 + (y + 6700) ** 2) / (2 * 300 ** 2)));
  const ramar = Array.from({ length: 12 }, (_, k) => ({ t: now + k * 6 * 36e5, centra: B.tryckCentra(grid, falt(-300 + k * 120), null), iso: '', bild: null }));
  const b = B.banor(ramar);
  const karta = JSON.parse(require('node:fs').readFileSync(require('node:path').join(__dirname, '..', 'vinter-karta.json'), 'utf8'));
  let svg = B.skandSvg(0, ramar, grid, karta, b, 'Östra');
  for (const ort of ['Oslo', 'Stockholm', 'Göteborg', 'Karlstad']) assert.match(svg, new RegExp('>' + ort + '<'));
  assert.doesNotMatch(svg, />Arvika</, 'lokala orter bara i närbilden');
  svg = B.skandSvg(0, ramar, grid, karta, b, 'Östra', { vy: [120, 680, 6370, 6910], ws: [{ id: 'a', ll: [59.71, 14.17], level: 3 }] });
  for (const ort of ['Arvika', 'Charlottenberg', 'Karlstad', 'Hagfors']) assert.match(svg, new RegExp('>' + ort + '<'));
  assert.match(svg, /fill="#ab2836" stroke="#fff"/, 'stationer i närbilden');
  assert.match(svg, />ÖSTRA</, 'driftområdets namn i närbilden');
  // Banan: streckad framåt med etiketter som "tis 13", heldragen bakåt, bara när lågtrycket finns
  svg = B.skandSvg(4, ramar, grid, karta, b, 'Östra');
  assert.match(svg, /stroke-dasharray/); assert.match(svg, />(mån|tis|ons|tor|fre) 1[34]</); assert.match(svg, /opacity="\.45"/);
  const sen = ramar.map(f => ({ ...f, centra: [] }));
  assert.doesNotMatch(B.skandSvg(11, [...ramar.slice(0, 11), { ...ramar[11], centra: [] }], grid, karta, b.map(ch => ({ p: ch.p.filter(p => p.k < 6) })), 'Östra'), /<polyline/, 'ingen bana när lågtrycket är borta');
  // Saknas lågtrycket i en bild läggs det mellan bilderna före och efter
  const lucka = ramar.map((f, i) => i === 5 ? { ...f, centra: [] } : f), bl = B.banor(lucka);
  assert.equal(bl.length, 1); assert.ok(!bl[0].p.some(p => p.k === 5));
  assert.match(B.skandSvg(5, lucka, grid, karta, bl, 'Östra'), />L<\/text>/, 'lågtrycket syns även i bilden där det saknades');
  console.log('OK: vinterrapport · kartans orter, Värmland med omnejd och banor som följer tiden');
}

// ---- +3/+6: båda nederbördstyperna i fönstret ----
{
  const now = Date.parse('2026-12-28T07:00:00Z'), w = { id: 'a', name: 'A', t: -1, air: -0.5, time: new Date(now).toISOString() };
  const j = { timeSeries: [1, 2, 3].map(h => ({ time: new Date(now + h * 36e5).toISOString(), data: { air_temperature: -0.5, relative_humidity: 90, probability_of_precipitation: 90, precipitation_amount_mean: 0.4, predominant_precipitation_type_at_surface: h < 3 ? 11 : 5 } })) };
  assert.equal(BasWinter.riskAhead(w, j, now, now + 3 * 36e5).typ, 'Duggregn, sedan snö');
  j.timeSeries[1].data.predominant_precipitation_type_at_surface = 12;
  assert.equal(BasWinter.riskAhead(w, j, now, now + 3 * 36e5).typ, 'Underkylt duggregn');
  console.log('OK: vinterrapport · +3/+6 visar nederbördens typer i ordning');
}

// ---- Tidslinjen: mätt/prognos, mätluckor, äldre serversvar och sommartid ----
{
  const { timlinjeData, timlinjeHtml, sammanfattning } = BasWinter;
  const nu = Date.parse('2027-01-02T10:15:00Z');
  const fran = Date.parse('2027-01-01T15:00:00Z');
  const station = { ...w, t: -2, air: -1, dew: -1, rain: 'snow', time: new Date(nu).toISOString() };
  const hist = { fran, st: { 1: [[-5, -5, ''], 0, [-5, -4, 's']] } };
  const natt = { fran: new Date(fran + 36e5).toISOString(), st: { 1: [[-3, -2, 'u']] } };
  const forecast = new Map([['1', { timeSeries: [
    { time: '2027-01-02T10:00:00Z', data: torr(50) },
    { time: '2027-01-02T11:00:00Z', data: { ...torr(-1), relative_humidity: 98, precipitation_amount_mean: 0.4, predominant_precipitation_type_at_surface: 5 } },
    { time: '2027-01-02T13:00:00Z', data: { ...torr(0), precipitation_amount_mean: 9999 } },
  ] }]]);
  const d = timlinjeData([station], hist, natt, forecast, nu);
  const rad = d.rader[0].rad;
  assert.equal(d.tider.length, 44);
  assert.equal(d.tider[0], fran);
  assert.equal(d.tider.at(-1), Date.parse('2027-01-03T10:00:00Z'));
  assert.equal(d.bryt, 20);
  assert.equal(rad[1], null);
  assert.deepEqual(rad[2], [-5, -4, 's']);
  assert.deepEqual(rad[d.bryt - 1], [-2, -1, 's']);
  assert.equal(rad[d.bryt][2], 's');
  assert.equal(rad[d.bryt + 1], null);
  assert.equal(rad[d.bryt + 2][2], null);
  const html = timlinjeHtml(d, false), fram = timlinjeHtml(d, true);
  assert.equal((html.match(/fill="#fbdde1"/g) || []).length, 2);
  assert.equal((fram.match(/fill="#fbdde1"/g) || []).length, 1);
  assert.doesNotMatch(html, / · Prognos/);
  assert.doesNotMatch(fram, / · Mätning/);
  assert.match(html, /stroke-dasharray="4 3"/);
  assert.match(html, /uppgift saknas/);
  assert.deepEqual(timlinjeData([station], null, natt, null, nu).rader[0].rad[1], [-3, -2, 'u']);
  assert.equal(timlinjeData([{ ...station, time: '2027-01-02T09:00:00Z' }], hist, natt, forecast, nu).rader[0].rad[d.bryt][0], null);
  assert.match(sammanfattning([station], new Map(), nu), /prognosunderlag saknas/);

  for (const [datum,antal,repetitioner] of [['2027-03-28',44,0],['2027-10-31',45,2]]) {
    const dst = timlinjeData([], null, null, null, Date.parse(datum+'T10:00:00Z'));
    assert.equal(dst.tider.length, antal);
    assert.equal(dst.kl.slice(0,dst.bryt).filter(h => h === 2).length, repetitioner);
    assert.equal(dst.kl[0], 16);
    assert.equal(dst.tider.length-dst.bryt, 24);
  }
  console.log('OK: vinterrapport · tidslinjens gränser, luckor, bakåtkompatibilitet och tidsomställning');
}

// ---- Vägförslag kan jämföras och går att följa tillbaka till underlaget ----
{
  Engine.load(ROADS);
  const { friktionsval, stationVag, dygnHtml } = BasWinter;
  const nu=Date.parse('2027-01-02T10:15:00Z'),time=new Date(nu-36e5).toISOString();
  const trafik=[{road:'Väg 63',id:'a',time,text:'Olycka på halt väglag'},{road:['63'],id:'a',time,text:'Olycka',info:['Kollision på grund av halka']},
    {road:'Väg 63',id:'b',time,text:'Hinder'},{road:'Väg 63',id:'c',time,text:'Vägarbete. Halt väglag.'},
    {road:'62',id:'d',time:'2026-12-14T23:00:00Z',text:'Snödrev'},{road:'62',id:'e',time:'2026-12-14T22:59:59Z',text:'Halka'},
    {road:'62',id:'f',time:'2027-01-03T10:00:00Z',text:'Blixthalka'},
    {road:'62',id:'g',time,name:'Fordonsstopp',text:'Lastbil har fastnat på grund av snömodd.'},
    {road:'62',id:'h',time,text:'Singelolycka. Ingen halka.'},{road:'63',id:'i',time,text:'Risk för isbildning på vägbanan.'}];
  const timmar={bryt:2,rader:[{w:{id:'s',name:'Test',level:2},rad:[null,null,[-2,-1,'s']]}]};
  const vagar=new Map([['s',{name:'63'}]]);
  const v=friktionsval(timmar,vagar,trafik,'alla',nu);
  assert.deepEqual(v.map(r=>[r.vag,r.level,r.antal,r.poang]),[['63',3,2,8],['62',0,2,2]]);
  assert.deepEqual(v[0].kategorier,{'Vinterrelaterad olycka':1,'Halka och is':1});
  assert.deepEqual(v[1].kategorier,{'Snö och snödrev':1,'Vinterrelaterat fordonsstopp':1});
  assert.equal(friktionsval(timmar,vagar,trafik,'alla',Date.parse('2027-03-31T21:59:59Z'))[0].antal,2);
  const sommar=friktionsval(timmar,vagar,trafik,'alla',Date.parse('2027-03-31T22:00:00Z'));
  assert.deepEqual(sommar.map(r=>[r.vag,r.antal,r.poang]),[['63',0,6]],'riskprioriteringen fungerar året runt');
  assert.equal(friktionsval(timmar,vagar,trafik,'alla',Date.parse('2027-12-15T10:00:00Z'))[0].antal,0,'föregående säsong räknas inte');
  assert.equal(friktionsval(timmar,vagar,[...trafik,{...trafik[0],text:'Olycka, ingen halka'}],'alla',nu)[0].antal,1,'senaste status styr klassningen');
  assert.equal(v[0].kalla,'Prognos kommande dygn');
  assert.equal(v[1].kalla,'');
  assert.equal(friktionsval({bryt:0,rader:[]},new Map(),trafik,'Östra',nu).length,0,'lokala ärenden kräver platsunderlag');
  assert.equal(stationVag({ll:[0,0]},'alla'),null);
  const station={id:'w',name:'Test',t:1,air:1};
  const fc=new Map([['w',{timeSeries:Array.from({length:24},(_,i)=>({time:new Date(nu+(i+1)*36e5).toISOString(),data:{...torr(2),cloud_area_fraction:1,wind_speed:3,wind_speed_of_gust:7}}))}]]);
  const html=dygnHtml([station],fc,nu,null);
  assert.match(html,/Mestadels klart/);assert.match(html,/Vind upp till 3 m\/s · byar 7 m\/s/);
  console.log('OK: vinterrapport · prioritering, dubbletter, lokalt urval och vädersymboler');
}
