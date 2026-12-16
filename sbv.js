// Kontogrupper ur Standardbeskrivning för Basunderhåll Väg (SBV), används för lagerträdet Arbete.
// Nivå 1 = huvudgrupp (83 Avvattning), nivå 2 = grupp (83.17 Trummor), nivå 3 = kontot som det står i arket.
(function (g) {
  'use strict';
  const HUVUD = {
    80: 'Allmänt', 81: 'Vinterväghållning', 82: 'Vägyta', 83: 'Avvattning', 84: 'Sidoområde och skiljeremsor',
    85: 'Sidoanläggning', 86: 'Vägutrustning', 87: 'Tillståndsberedning m.m.', 88: 'Särskilda arbeten', 89: 'Övriga konton'
  };
  const GRUPP = {
    '81.11': 'Vinterorganisation', '81.12': 'Vinterväghållningsåtgärder', '81.15': 'Snödikning', '81.16': 'Istining', '81.17': 'Snöstör', '81.18': 'Vinterkritisk sträcka',
    '82.1': 'Framkomlighet', '82.2': 'Hinderfrihet', '82.3': 'Omledning av trafik', '82.4': 'Sten- och blockrensning', '82.51': 'Friktion',
    '82.52': 'Beläggningsåtgärder', '82.54': 'Brunnsbetäckningar och brunnslock', '82.55': 'Försegling', '82.56': 'Stödremsa', '82.57': 'Kantstöd',
    '82.61': 'Jämnhet och bundenhet', '82.62': 'Grusvägsåtgärder', '82.7': 'Särskild skötselbeskrivning',
    '83.11': 'Förberedande arbeten', '83.12': 'Vattensamlingar på vägytan', '83.13': 'Kantskärning', '83.14': 'Dikesrensning', '83.15': 'Brunnar',
    '83.16': 'Dräneringar och ledningar', '83.17': 'Trummor', '83.18': 'Vägdagvatten och grundvattenskydd', '83.19': 'Särskild skötselbeskrivning',
    '84.11': 'Fri sikt', '84.12': 'Fri höjd', '84.13': 'Grönytor och andra markytor', '84.14': 'Alléer och solitära träd', '84.15': 'Röjning/slåtter',
    '84.16': 'Slänt', '84.17': 'Rent vägområde', '84.18': 'Väganknutna kulturminnen', '84.19': 'Faunapassager', '84.20': 'Stödkonstruktioner',
    '85.11': 'Sidoanläggningar', '85.21': 'Sidoanläggningar med skötselbeskrivning',
    '86.11': 'Vägräcken och räckesändar', '86.14': 'Övriga stängsel', '86.16': 'Vägmärken', '86.18': 'Kant- och markeringsstolpar',
    '86.20': 'Bullerskydd', '86.21': 'Kalibreringssträckor',
    '87.11': 'Tillståndsberedning och kontroll', '87.12': 'Trafikolyckor och skadegörelse', '87.13': 'Otillåtna skyltar och reklam', '87.14': 'Övriga otillåtna anordningar',
    '88.1': 'Inventeringar och åtgärdsförslag'
  };
  const GRUPPER = Object.keys(GRUPP).sort((a, b) => b.length - a.length);
  // Var i trädet ett konto hamnar: [huvud, grupp, blad] som { k, namn }
  function plats(konto) {
    const t = String(konto || '').trim();
    if (!t) return [{ k: 'utan', namn: 'Utan konto' }, null, { k: 'utan', namn: 'Utan konto' }];
    const m = /^(\d{2})(?:\.(\d+))?/.exec(t);
    if (!m || !HUVUD[m[1]]) return [{ k: 'ovr', namn: 'Övrigt' }, null, { k: t, namn: t }];
    const kod = m[0], h = { k: m[1], namn: `${m[1]} ${HUVUD[m[1]]}` };
    const gk = GRUPPER.find(x => kod === x || kod.startsWith(x) && x.includes('.'));
    return [h, gk ? { k: gk, namn: `${gk} ${GRUPP[gk]}` } : null, { k: t, namn: t }];
  }
  g.SBV = { plats, HUVUD, GRUPP };
})(window);
