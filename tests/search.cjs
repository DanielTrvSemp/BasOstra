// Regressionstester för sökrutan (väg och adress). Kör: node tests/search.cjs
// Funktionerna läses ur app.js, engine.js och gatuvy.js. Bara karta, sidelement och Google är ersatta.
// Inga nätanrop. FEL ger felkod 1. OBS är beteenden att ta ställning till och fäller inte testet.
const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm'), assert = require('node:assert/strict');
const src = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8').replace(/\r/g, '');
const noop = () => {};

global.window = global;
Object.defineProperty(global, 'navigator', { value: { onLine: true }, configurable: true, writable: true });
global.localStorage = { getItem: () => null, setItem: noop };
global.fetch = () => { throw Error('Testet försökte göra ett nätanrop'); };
for (const f of ['sweref.js', 'granser.js', 'roads.js', 'do.js', 'engine.js', 'status.js', 'orter.js', 'render.js']) vm.runInThisContext(src(f), { filename: f });
Engine.load(ROADS);

// Google-svaret ersätts, men Gatuvy.adress och adressPosition är de riktiga.
let google = [], googleFel = null, googleFraga = null;
global.testLadda = async () => ({ importLibrary: async () => ({ Geocoder: class {
  async geocode(q) { googleFraga = q; if (googleFel) throw googleFel; return { results: google }; }
} }) });
const gv = src('gatuvy.js'), exportRad = '  g.Gatuvy = {';
assert.equal(gv.split(exportRad).length, 2, 'Hittar inte exporten i gatuvy.js');
vm.runInThisContext(gv.replace(exportRad, '  ladda = g.testLadda; g.testPosition = adressPosition;\n' + exportRad), { filename: 'gatuvy.js' });

const app = src('app.js');
function funktion(namn) {
  const i = app.search(new RegExp(`^  (async )?function ${namn}\\(`, 'm'));
  assert.ok(i >= 0, `Hittar inte ${namn} i app.js`);
  return app.slice(i, app.indexOf('\n  }', i) + 4);
}
function konstant(namn) {
  const rad = app.split('\n').find(l => l.startsWith(`  const ${namn} =`));
  assert.ok(rad, `Hittar inte ${namn} i app.js`);
  return rad;
}
function konstantRad(namn) {   // funktion på en rad
  const rad = app.split('\n').find(l => l.startsWith(`  function ${namn}(`));
  assert.ok(rad, `Hittar inte ${namn} i app.js`);
  return rad;
}
const element = new Map();
const $ = id => {
  if (!element.has(id)) {
    const klasser = new Set();
    element.set(id, { value: '', textContent: '', innerHTML: '', parentElement: { scrollTop: 0 }, querySelectorAll: () => [],
      classList: { add: k => klasser.add(k), remove: k => klasser.delete(k), contains: k => klasser.has(k) } });
  }
  return element.get(id);
};
const vy = {};
const map = { stop: noop, getZoom: () => 10, setView: ll => { vy.punkt = ll; }, fitBounds: b => { vy.linje = b; } };
const lager = { addTo: () => lager, bindPopup: () => lager, openPopup: () => lager };
const L = { polyline: ll => ({ addTo() { return this; }, getBounds: () => ll }), marker: ll => { vy.nal = ll; return lager; } };
const nod = () => ({ append: noop, insertAdjacentHTML: noop });
const idPunkter = [{ id: 'TEST-1', vag: '236', med: 100, status: 'Inventering' }];
const stubbar = {
  gpsCamera: { expand: noop }, renderFollow: noop,
  $, map, L, searchLayer: { clearLayers: noop }, document: { activeElement: null, createElement: nod },
  Ark: { project: x => x, LS: { get: (k, d) => d, set: noop } }, fix: null, pfLista: [], listCache: null, toast: t => { vy.toast = t; },
  invLocalPoints: () => idPunkter, invNrRakna: noop, invNr: new Map(idPunkter.map(p => [p, 1])), invPunktArbeten: () => [], invShowPoint: p => { vy.id = p; return true; }, openPoint: noop, sekTxt: p => p.med,
  visaVagkort: p => { vy.kort = p; }, stangVagkort: noop, hamtaNyckel: async () => true, roadInfoAt: () => ({}), gvKnapp: nod, PIN: null, popPan: () => ({}), esc: String,
};
const enterStart = app.indexOf("  $('sokForm').onsubmit = "), enterSlut = app.indexOf('\n  };', enterStart);
assert.ok(enterStart > 0 && enterSlut > 0, 'Hittar inte sokForm.onsubmit i app.js');
const kod = ['medOf', 'fmtM', 'sokSenaste', 'sokFran', 'avstTxt', 'punktLL', 'sokLista'].map(konstant).join('\n')
  + '\nlet addressRequest = 0, follow = true, sokGrupper = [], sokT = 0;\n' + konstantRad('sokSpara') + '\n'
  + ['pauseFollow', 'sokTolka', 'sokRita', 'sokVisaVag', 'sokHelaVagen', 'sokAdress'].map(funktion).join('\n') + '\n' + app.slice(enterStart, enterSlut + 5);
const { sokTolka, sokAdress } = new Function(...Object.keys(stubbar), `'use strict';\n${kod}\nreturn { sokTolka, sokAdress };`)(...Object.values(stubbar));

let ok = 0, fel = 0, obs = 0;
async function test(namn, fn) {
  try { const info = await fn(); ok++; console.log(`OK   ${namn}${info ? ' – ' + info : ''}`); }
  catch (e) { fel++; console.log(`FEL  ${namn}\n     ${String(e.message).split('\n').join('\n     ')}`); }
}
function notera(namn, villkor) { if (villkor) { obs++; console.log(`OBS  ${namn}`); } }
const rader = s => sokTolka(s).flatMap(g => g[1]);
const forsta = s => rader(s).find(r => r.act);
const siffror = s => String(s).replace(/(\d)\s(?=\d)/g, '$1');   // "18 208 m" -> "18208 m"
// Kör den riktiga hanteraren för Enter i sökrutan.
function enter(s) {
  Object.assign(vy, { punkt: null, linje: null, kort: null, toast: null, id: null });
  $('sheetSearch').classList.remove('hidden'); $('sokText').value = s;
  $('sokForm').onsubmit({ preventDefault: noop });
}
const samla = (lista, fn) => {
  const brister = [];
  for (const x of lista) { try { fn(x); } catch (e) { brister.push(`${x.name || x}: ${e.message.split('\n')[0]}`); } }
  assert.ok(!brister.length, `${brister.length} av ${lista.length}: ${brister.slice(0, 15).join('; ')}`);
};
const inne = ll => Engine.iVarmland(...ll);
const vagar = Engine.roads;
const traff = (o = {}) => ({
  types: o.types || ['street_address'], partial_match: o.partial,
  // null = delen saknas i svaret
  address_components: [['street_number', o.nr ?? '4'], ['route', o.gata === undefined ? 'Järnvägsgatan' : o.gata], ['postal_code', o.post === undefined ? '652 25' : o.post]]
    .filter(([, v]) => v !== null).map(([typ, v]) => ({ types: [typ], long_name: v })),
  geometry: { location_type: o.typ || 'ROOFTOP', location: { lat: () => o.lat ?? 59.379, lng: () => o.lon ?? 13.502 } },
});

(async () => {
  // ---------- Vägar ----------
  await test('Varje väg i roads.js har ett eget namn och hittas av findRoad', () => {
    assert.equal(vagar.length, ROADS.roads.length);
    samla(vagar, R => assert.equal(Engine.findRoad(R.name), R, 'findRoad ger en annan väg'));
    return `${vagar.length} vägar`;
  });
  for (const [form, skriv] of [['nummer', n => n], ['"väg N"', n => 'väg ' + n], ['"N Värmland"', n => n + ' Värmland']]) {
    await test(`Sök alla vägar som ${form}: rätt väg och något att trycka på`, () => samla(vagar, R => {
      const vagrader = rader(skriv(R.name)).filter(r => r.vag);
      assert.ok(vagrader.length, 'ingen vägträff');
      assert.ok(vagrader.every(r => r.vag === R), 'fel väg');
      assert.ok(forsta(skriv(R.name)), 'inget går att trycka på');
    }));
  }
  await test('Alla vägar: Enter visar en plats på rätt väg, och "Visa hela vägen" ritar hela linjen', () => samla(vagar, R => {
    enter(R.name);
    if (vy.punkt) { assert.equal(vy.kort.road, R); assert.ok(inne(vy.punkt), 'visar en plats utanför länet'); }
    else assert.equal(vy.linje, Engine.latlngs(R));
    rader(R.name).find(r => r.titel === 'Visa hela vägen').act();
    assert.equal(vy.linje, Engine.latlngs(R));
  }));
  await test('Alla vägar: mittpunkten går att räkna fram', () => samla(vagar, R => assert.ok(Engine.pointAt(R, Math.round(R.lm / 2), 'med'), 'pointAt ger null')));
  await test('Alla vägar utom 503, 676 och 718: första och sista sektionen är exakta och omärkta', () => samla(vagar.filter(R => !['503', '676', '718'].includes(R.name)), R => {
    for (const m of [0, Math.floor(R.lm)]) {
      enter(`${R.name} ${m}`); assert.ok(vy.kort, `MED ${m} saknas`);
      assert.equal(vy.kort.road, R); assert.equal(vy.kort.med, m); assert.equal(vy.toast, null);
    }
  }));
  await test('Alla vägar: sektion bortom väglängden ger ingen träff, inte ens en meter för långt', () => samla(vagar, R => {
    for (const extra of [1, 1000]) { enter(`${R.name} ${Math.floor(R.lm) + extra}`); assert.equal(vy.kort, null); assert.equal(vy.linje, null); }
  }));
  await test('Alla vägar: MED och MOT inne på vägen ger samma läge som vägmotorn', () => samla(vagar, R => {
    for (const dir of R.hasMot ? ['med', 'mot'] : ['med']) for (let i = 1; i < 20; i++) {
      const m = Math.round((dir === 'mot' ? R.lt : R.lm) * i / 20); if (R.name === '503' && dir === 'mot' && m < 959) continue;
      const vantat = Engine.pointAt(R, m, dir); if (!vantat) continue;
      enter(`${R.name} ${m} ${dir}`);
      assert.ok(vy.kort, `${dir} ${m} saknas`); assert.deepEqual([vy.kort.E, vy.kort.N, vy.kort.med], [vantat.E, vantat.N, vantat.med]); assert.equal(vy.toast, null);
    }
  }));
  for (const [vag, sokt, finns] of [['676', 0, 1], ['718', 6111, 6110]]) await test(`Väg ${vag} MED ${sokt}: närmaste sektion MED ${finns}, tydligt märkt`, () => {
    const R = Engine.findRoad(vag), [r] = rader(`${vag} ${sokt}`);
    assert.equal(Engine.pointAt(R, sokt, 'med'), null, 'källdatan har ändrats');
    assert.match(siffror(r.titel), new RegExp(`^Närmaste sektion: MED ${finns} m$`)); assert.match(siffror(r.sub), new RegExp(`^MED ${sokt} m saknas i vägdatan`));
    enter(`${vag} ${sokt}`);
    assert.equal(vy.kort.med, finns, 'MED är förfalskat'); assert.equal(vy.kort.road, R);
    const q = Engine.pointAt(R, finns, 'med'); assert.deepEqual([vy.kort.E, vy.kort.N], [q.E, q.N]);
    assert.match(siffror(vy.toast), new RegExp(`MED ${sokt} m saknas .* MED ${finns} m`));
    enter(`${vag} ${finns}`); assert.equal(vy.toast, null, 'en exakt sektion ska inte märkas');
  });
  await test('Väg 503: MED efter 18208 ger förklaring, giltigt intervall och ingen position', () => {
    const R = Engine.findRoad('503');
    for (const m of [18209, 18500, 19167]) {
      const r = rader(`503 ${m}`);
      assert.equal(r.length, 2); assert.equal(r[0].act, null); assert.match(siffror(r[0].titel), new RegExp(`MED ${m} m saknar säkert läge`));
      assert.match(siffror(r[0].sub), /MED 0 m – 18208 m$/);
      assert.equal(r[1].titel, 'Visa hela vägen'); assert.equal(r[1].separat, true);
      enter(`503 ${m}`);
      assert.deepEqual([vy.punkt, vy.kort, vy.linje, vy.toast], [null, null, null, null], 'Enter får inte markera något');
      assert.ok(!$('sheetSearch').classList.contains('hidden'), 'förklaringen ska ligga kvar'); assert.match(siffror($('sokRes').innerHTML), /18208 m/);
      r[1].act(); assert.equal(vy.linje, Engine.latlngs(R)); assert.deepEqual([vy.punkt, vy.kort], [null, null], 'översikten får inte markera en sektion');
    }
    enter('503 18208'); assert.equal(vy.kort.med, 18208); assert.equal(vy.toast, null);
  });
  await test('Väg 503: MOT i den trasiga delen visar aldrig ett falskt MED', () => {
    for (const m of [0, 500, 958]) {
      const r = rader(`503 ${m} mot`); assert.equal(r[0].act, null); assert.match(siffror(r[0].sub), /MOT 959 m – 19167 m$/);
      enter(`503 ${m} mot`); assert.equal(vy.kort, null); assert.equal(vy.linje, null);
    }
    enter('503 959 mot'); assert.equal(vy.kort.mot, 959); assert.equal(vy.kort.med, 18208);
  });
  await test('ID-sökning fungerar som tidigare, med och utan väg', () => {
    for (const s of ['ID 1', '236 ID 1', 'väg 236 ID 1', 'ID 01 väg 236']) { enter(s); assert.equal(vy.id, idPunkter[0], s); }
    enter('26 ID 1'); assert.equal(vy.id, null); enter('ID 2'); assert.equal(vy.id, null);
    assert.ok(sokTolka('236').some(g => g[0] === 'Inventering'));
  });
  const grans = vagar.filter(R => rader(R.name).some(r => /vid länsgränsen/.test(r.titel)));
  await test('Väg 594', () => {
    const R = Engine.findRoad('594'), r = rader('594'), andel = Engine.latlngs(R).filter(inne).length;
    assert.equal(R.name, '594'); assert.ok(grans.includes(R), 'räknas inte som gränsfall');
    assert.match(r[0].titel, /vid länsgränsen/); assert.equal(r[0].act, null);
    assert.equal(forsta('594').titel, 'Visa hela vägen');
    enter('594'); assert.equal(vy.linje, Engine.latlngs(R)); assert.equal(vy.kort, null);
    return `${Math.round(R.lm)} m, ${andel} av ${R.x.length} brytpunkter innanför länsgränsen`;
  });
  console.log(`     Gränsfall enligt sökningen: ${grans.map(R => R.name).join(', ') || 'inga'}`);
  await test('Vägar som inte finns ger ingen träff', () => {
    for (const s of ['9999', 'väg 9999', 'E26', 'E594']) { assert.match(rader(s)[0].titel, /saknas/, s); assert.equal(forsta(s), undefined, s); }
  });

  // ---------- Adress: tolkning av texten ----------
  const adresser = ['Järnvägsgatan 4, Karlstad', 'Järnvägsgatan 4, 652 25 Karlstad', 'Järnvägsgatan 4, 65225 Karlstad', 'Järnvägsgatan 4B, 652 25 Karlstad', 'Järnvägsgatan 4, 652 25 Karlstad, Värmland'];
  await test('Husnummer och postnummer tolkas som adress, inte som väg 652', () => samla(adresser, s => {
    assert.equal(sokTolka(s)[0][0], 'Adress'); assert.ok(!rader(s).some(r => r.vag)); assert.match(forsta(s).titel, /^Sök adressen/);
  }));

  // ---------- Adress: urval bland Googles svar ----------
  const pos = (s, ...svar) => testPosition(s, svar);
  await test('Rätt husnummer godkänns med och utan postnummer', () => samla(adresser, s => assert.ok(pos(s, traff({ nr: /4B/.test(s) ? '4B' : '4' }))?.exakt, 'godkänd träff avvisas')));
  await test('Husnummer med bokstav: "4 B" och "4b" motsvarar 4B', () => samla(['Järnvägsgatan 4 B, Karlstad', 'Järnvägsgatan 4b Karlstad'], s => {
    assert.ok(pos(s, traff({ nr: '4B' }))); assert.equal(pos(s, traff({ nr: '4' })), null);
  }));
  await test('"4 i Karlstad" ger husnummer 4, men "4 B i Karlstad" och "4i" behåller bokstaven', () => {
    assert.ok(pos('Järnvägsgatan 4 i Karlstad', traff())); assert.equal(pos('Järnvägsgatan 4 i Karlstad', traff({ nr: '44' })), null);
    assert.ok(pos('Järnvägsgatan 4 B i Karlstad', traff({ nr: '4B' }))); assert.equal(pos('Järnvägsgatan 4 B i Karlstad', traff()), null);
    for (const s of ['Järnvägsgatan 4i Karlstad', 'Järnvägsgatan 4 I, Karlstad']) { assert.ok(pos(s, traff({ nr: '4I' })), s); assert.equal(pos(s, traff()), null, s); }
  });
  await test('Motsägande postnummer avvisas, saknat postnummer godtas', () => {
    for (const s of ['Järnvägsgatan 4, 652 25 Karlstad', 'Järnvägsgatan 4, 65225 Karlstad', '652 25 Karlstad, Järnvägsgatan 4']) {
      assert.equal(pos(s, traff({ post: '681 30' })), null, s); assert.ok(pos(s, traff({ post: '65225' })), s); assert.ok(pos(s, traff({ post: null })), s);
    }
    assert.ok(pos('Järnvägsgatan 4, Karlstad', traff({ post: '681 30' })), 'inget postnummer skrivet');
    assert.ok(pos('Järnvägsgatan 4, 652 25', traff({ lat: 59.7, post: '681 30' }), traff()).lat === 59.379, 'postnumret ska skilja två orter åt');
  });
  await test('Tydligt fel gatunamn avvisas, saknat gatunamn godtas', () => {
    for (const [s, gata] of [['Påhittadgatan 4, Karlstad', 'Järnvägsgatan'], ['Östra Kyrkogatan 4', 'Västra Kyrkogatan'], ['Storgatan 4', 'Storvägen']]) assert.equal(pos(s, traff({ gata })), null, s);
    assert.ok(pos('Ransberg 4, Sunne', traff({ gata: null })));
  });
  await test('Vanliga skrivsätt av rätt gata godtas', () => samla([
    ['järnvägsgatan 4', 'Järnvägsgatan'], ['Jarnvagsgatan 4', 'Järnvägsgatan'], ['Järnvägsg. 4', 'Järnvägsgatan'], ['Karlstad, Järnvägsgatan 4', 'Järnvägsgatan'],
    ['N. Kyrkogatan 4', 'Norra Kyrkogatan'], ['Ö Kyrkogatan 4', 'Östra Kyrkogatan'], ['Kyrkogatan 4', 'Norra Kyrkogatan'], ['Sankt Olofsgatan 4', 'S:t Olofsgatan'], ['Byväg 4', 'Byvägen'],
  ], ([s, gata]) => assert.ok(pos(s, traff({ gata })), `${s} / ${gata}`)));
  await test('Fel husnummer, delträff, osäkert läge, fel typ och träff utanför länet avvisas', () => {
    const s = 'Järnvägsgatan 4, 652 25 Karlstad';
    for (const [namn, o] of Object.entries({ nummer: { nr: '44' }, delträff: { partial: true }, läge: { typ: 'APPROXIMATE' }, typ: { types: ['route'] }, Stockholm: { lat: 59.33, lon: 18.07 } }))
      assert.equal(pos(s, traff(o)), null, namn);
    assert.equal(pos(s), null);
    assert.equal(pos('Järnvägsgatan 652, 652 25 Karlstad', traff()), null, 'husnummer lika med postnumrets början');
  });
  await test('Två olika platser ger felmeddelande, samma plats två gånger ger en träff', () => {
    assert.throws(() => pos('Järnvägsgatan 4', traff(), traff({ lat: 59.38 })), /Flera möjliga/);
    assert.ok(pos('Järnvägsgatan 4', traff(), traff()));
  });

  // ---------- Adress: hela vägen från sökrutan ----------
  const sok = async s => { vy.nal = null; $('sheetSearch').classList.remove('hidden'); $('searchResult').textContent = ''; $('sokText').value = s; await sokAdress(s); return $('searchResult').textContent; };
  await test('Giltig adress sätter en nål och stänger sökrutan', async () => {
    google = [traff()]; googleFel = null;
    assert.equal(await sok('Järnvägsgatan 4, 652 25 Karlstad'), '');
    assert.deepEqual(vy.nal, [59.379, 13.502]); assert.ok($('sheetSearch').classList.contains('hidden'));
    assert.equal(googleFraga.address, 'Järnvägsgatan 4, 652 25 Karlstad'); assert.equal(googleFraga.componentRestrictions.country, 'SE');
  });
  await test('Felaktig adress ger ett tydligt meddelande och ingen nål', async () => {
    for (const [svar, e] of [[[], null], [[], Object.assign(Error('x'), { code: 'ZERO_RESULTS' })], [[traff({ partial: true, nr: '1' })], null], [[traff({ nr: '999' })], null], [[traff({ nr: '999', gata: 'Påhittadgatan', post: '681 30' })], null]]) {
      google = svar; googleFel = e;
      assert.match(await sok('Påhittadgatan 999, 652 25 Karlstad'), /Ingen säker adress/); assert.equal(vy.nal, null);
    }
    googleFel = null;
  });
  await test('Utan täckning görs inget Google-anrop', async () => {
    navigator.onLine = false; googleFraga = null;
    try { assert.match(await sok('Järnvägsgatan 4, Karlstad'), /behöver täckning/); assert.equal(googleFraga, null); } finally { navigator.onLine = true; }
  });

  // ---------- Beteenden att ta ställning till ----------
  notera('Bara postnumret "652 25" tolkas som väg 652, sektion 25.', rader('652 25').some(r => r.vag?.name === '652'));
  await test('Enbart femsiffrigt postnummer visar en ledtråd utan att flytta kartan', () => {
    assert.match(rader('65225')[0].titel, /gata, husnummer och ort/);
    assert.equal(forsta('65225'), undefined);
  });

  console.log(`\n${ok} OK, ${fel} FEL, ${obs} OBS`);
  if (fel) process.exitCode = 1;
})().catch(e => { console.error(e); process.exitCode = 1; });
