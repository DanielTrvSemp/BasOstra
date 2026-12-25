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
assert.match(html, /data-kap="2"><span>2</);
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
  assert.match(html, /Kommande 5 dygn/);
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
  for (const ord of ['Hög risk', 'Förhöjd risk', 'Ingen träff', 'Okänt', 'Daggpunkt', 'Procent per dygn', 'Kontrolldag', '0 °C eller kallare', 'Säkerhet'])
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
  const { vindDO, uppstroms, pavagHtml, riktning } = BasWinter;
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
  let html = pavagHtml(ws, andra, new Map([['a', fc], ['b', fc]]), start, 'Östra');
  assert.match(html, /data-kap="3"><span>3</); assert.match(html, /På väg in/);
  assert.match(html, /Vädret kommer från <b>väster|Vädret kommer från <b>sydväst/);
  assert.match(html, /Åmål/); assert.doesNotMatch(html, /Örebro/);
  assert.match(html, /Kan nå Östra om ca \d+–\d+ tim/);
  assert.match(html, /opendata-download-radar\.smhi\.se/);
  assert.match(pavagHtml(ws, andra, null, start, 'Östra'), /Hämtar SMHI/);
  // I sammanfattningen
  html = BasWinter.sammanfattning(ws, new Map([['a', fc], ['b', fc]]), start, null, andra, 'Östra');
  assert.match(html, /På väg in från (väster|sydväst):<\/b> snö och hög risk vid Åmål och Grums, kan nå Östra om ca/);
  // Lugnt i vindriktningen
  html = BasWinter.sammanfattning(ws, new Map([['a', fc], ['b', fc]]), start, null, andra.map(w => ({ ...w, level: 1 })), 'Östra');
  assert.match(html, /På väg in:<\/b> lugnt i vindriktningen/);
  // Stationsnamn tolkas inte som HTML
  html = pavagHtml(ws, [{ ...andra[0], name: '<img src=x>' }], new Map([['a', fc]]), start, 'Östra');
  assert.doesNotMatch(html, /<img src=x>/);
  console.log('OK: vinterrapport · på väg in (vind, stationer uppströms, radar)');
}
