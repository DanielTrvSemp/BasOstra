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
assert.match(html, /Läget nu och framåt/);
assert.match(html, /1 hög/);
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
