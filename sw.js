// Offline-stöd: appen och vägdatan sparas i telefonen, kartrutor sparas när de visas.
const VERSION = 'bas-ostra-ark-v8328';
const TILES = 'bas-ostra-tiles';
const MAX_TILES = 6000;
const SHELL = ['./', 'index.html', 'app.css', 'bas-data.css', 'bas-data.js', 'work-register.js', 'culvert-reader.js', 'parcel-reader.js', 'local-layers.js', 'plan-reader.js', 'plan.js', 'vinter.js', 'slant.js', 'app.js', 'route-order.js', 'field-route.js', 'sheet.js', 'report.js', 'jspdf.umd.min.js', 'engine.js', 'render.js', 'status.js', 'sbv.js', 'xlsx.js', 'gatuvy.js', 'pmsfoto.js', 'sweref.js', 'roads.js', 'do.js',
  'leaflet.js', 'leaflet.css', 'manifest.webmanifest', 'bas-icon.svg', 'icon-192.png', 'icon-512.png', 'icon-180.png', 'ingen-bild.jpg', 'granser.js', 'vagdata.js', 'korsningar.js', 'orter.js',
  'maplibre-gl.js', 'maplibre-gl.css', 'leaflet-maplibre-gl.js', 'map-camera.js', 'bakgrund.json', 'vinter-karta.json'];
const STIL = 'bas-ostra-kartstil';   // OpenFreeMaps TileJSON och ikoner: nätet först, sparad kopia utan täckning
// Ny version: hämta alla appfiler förbi webbläsarens HTTP-cache, så att versionen blir hel och färsk.
self.addEventListener('install', e => e.waitUntil(caches.open(VERSION)
  .then(c => c.addAll(SHELL.map(u => new Request(u, { cache: 'reload' })))).then(() => self.skipWaiting())));
self.addEventListener('activate', e => e.waitUntil(caches.keys()
  .then(ks => Promise.all(ks.filter(k => /^bas-ostra-ark-v\d+$/.test(k) && k !== VERSION).map(k => caches.delete(k)))).then(() => self.clients.claim())));
let trimming = false;
async function trimTiles() {
  if (trimming) return; trimming = true;
  try { const c = await caches.open(TILES), keys = await c.keys(); for (let i = 0; i < keys.length - MAX_TILES; i++) await c.delete(keys[i]); }
  finally { trimming = false; }
}
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  const osm = url.hostname === 'tile.openstreetmap.org', ofm = url.hostname === 'tiles.openfreemap.org';
  if (ofm && !/\.(pbf|mvt)$|\/natural_earth\//.test(url.pathname)) {
    e.respondWith(caches.open(STIL).then(c => fetch(e.request.url, { mode: 'cors', credentials: 'omit', cache: 'no-cache' })
      .then(res => { if (res.ok) c.put(e.request.url, res.clone()); return res; })
      .catch(() => c.match(e.request.url).then(r => r || Response.error()))));
    return;
  }
  if (osm || ofm) {
    e.respondWith(caches.open(TILES).then(async c => {
      const hit = await c.match(e.request.url); if (hit) return hit;
      try {
        const res = await fetch(e.request.url, { mode: 'cors', credentials: 'omit' });
        if (res.ok) { c.put(e.request.url, res.clone()); trimTiles(); }
        return res;
      } catch (err) { return fetch(e.request).catch(() => Response.error()); }
    }));
    return;
  }
  // Appens egna filer: telefonens sparade kopia först, så att appen startar direkt även med dålig täckning.
  // Varje publicering byter VERSION, då hämtas allt på nytt och appen visar "Ladda om".
  if (url.origin === location.origin && e.request.method === 'GET') {
    e.respondWith(caches.open(VERSION).then(async c => {
      const hit = await c.match(e.request, { ignoreSearch: true }); if (hit) return hit;
      try {
        const res = await fetch(e.request, { cache: 'no-cache' });
        if (res.ok) c.put(e.request, res.clone());
        return res;
      } catch (err) { return (e.request.mode === 'navigate' && await c.match('index.html')) || Response.error(); }
    }));
  }
});
