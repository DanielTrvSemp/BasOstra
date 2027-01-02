// Vägmotor: hittar närmaste statliga väg och räknar löpande längd (MED/MOT)
// Data från PMSv4 (Trafikverket), kalibrerad mot PMSv4 Position.
(function (g) {
  const E_ROADS = new Set([4, 6, 10, 12, 14, 16, 18, 20, 22, 45, 47, 55, 65]);
  const CELL = 400;
  const GPS_MAX_ACCURACY = 30;
  const GPS_MAP_MARGIN = 8;
  const GPS_DEFAULT_HALF_WIDTH = 6;
  const roads = [];
  const grid = new Map();
  const key = (cx, cy) => cx * 1000003 + cy;

  function roadName(r) { return (E_ROADS.has(r.n) ? 'E' : '') + r.n + (r.u ? '.' + r.u : ''); }
  function roadClass(r) { return E_ROADS.has(r.n) ? 'e' : (r.n < 500 ? 'r' : 'l'); }

  function load(R) {
    for (const src of R.roads) {
      const p = src.p, n = p.length / 4;
      const x = new Float64Array(n), y = new Float64Array(n), m = new Float64Array(n), t = new Float64Array(n);
      let a = 0, b = 0, c = 0, d = 0;
      for (let i = 0; i < n; i++) {
        a += p[i * 4]; b += p[i * 4 + 1]; c += p[i * 4 + 2]; d += p[i * 4 + 3];
        x[i] = a; y[i] = b; m[i] = c; t[i] = d;
      }
      const r = { n: src.n, u: src.u, lm: src.lm, lt: src.lt, hasMot: src.lt != null, x, y, m, t, latlngs: null };
      r.name = roadName(r); r.cls = roadClass(r);
      const ri = roads.push(r) - 1;
      for (let i = 0; i < n - 1; i++) {
        const x0 = Math.floor(Math.min(x[i], x[i + 1]) / CELL), x1 = Math.floor(Math.max(x[i], x[i + 1]) / CELL);
        const y0 = Math.floor(Math.min(y[i], y[i + 1]) / CELL), y1 = Math.floor(Math.max(y[i], y[i + 1]) / CELL);
        for (let cx = x0; cx <= x1; cx++) for (let cy = y0; cy <= y1; cy++) {
          const k = key(cx, cy); let arr = grid.get(k);
          if (!arr) grid.set(k, arr = []);
          arr.push(ri, i);
        }
      }
    }
  }

  // Alla vägar inom maxD meter, bästa träff per väg, sorterat på avstånd
  function candidates(E, N, maxD) {
    const best = new Map();
    const r0 = Math.ceil(maxD / CELL), cx0 = Math.floor(E / CELL), cy0 = Math.floor(N / CELL);
    for (let cx = cx0 - r0; cx <= cx0 + r0; cx++) for (let cy = cy0 - r0; cy <= cy0 + r0; cy++) {
      const arr = grid.get(key(cx, cy)); if (!arr) continue;
      for (let j = 0; j < arr.length; j += 2) {
        const ri = arr[j], i = arr[j + 1], r = roads[ri];
        const ax = r.x[i], ay = r.y[i], dx = r.x[i + 1] - ax, dy = r.y[i + 1] - ay;
        const L2 = dx * dx + dy * dy;
        let f = L2 ? ((E - ax) * dx + (N - ay) * dy) / L2 : 0;
        f = Math.max(0, Math.min(1, f));
        const px = ax + f * dx, py = ay + f * dy, d = Math.hypot(E - px, N - py);
        if (d > maxD) continue;
        const cur = best.get(ri);
        if (!cur || d < cur.d) best.set(ri, { ri, i, f, d, px, py });
      }
    }
    return [...best.values()].sort((a, b) => a.d - b.d).map(c => describe(c));
  }

  function describe(c) {
    const r = roads[c.ri], i = c.i, f = c.f;
    const med = r.m[i] + f * (r.m[i + 1] - r.m[i]);
    const mot = r.hasMot ? r.t[i] + f * (r.t[i + 1] - r.t[i]) : null;
    // vägens riktning (MED) i grader från norr
    const bearing = (Math.atan2(r.x[i + 1] - r.x[i], r.y[i + 1] - r.y[i]) * 180 / Math.PI + 360) % 360;
    const px = r.x[i] + f * (r.x[i + 1] - r.x[i]), py = r.y[i] + f * (r.y[i + 1] - r.y[i]);
    return { road: r, name: r.name, cls: r.cls, d: c.d, med: Math.round(med), mot: mot == null ? null : Math.round(mot), E: px, N: py, bearing };
  }

  // Bästa väg med "klibbighet" mot förra vägen så att den inte hoppar i korsningar
  function locate(E, N, opts) {
    opts = opts || {};
    const maxD = opts.maxD || 75;
    const nearby = candidates(E, N, maxD);
    const list = opts.accept ? nearby.filter(opts.accept) : nearby;
    if (!list.length) return { hit: null, list };
    let hit = list[0];
    const prev = opts.prevName && list.find(c => c.name === opts.prevName);
    if (prev && prev.d <= list[0].d + 12) {
      hit = prev; // stanna kvar på samma väg genom korsningar
    } else if (opts.heading != null && list.length > 1) {
      // vid jämna avstånd: välj vägen vars riktning stämmer med färdriktningen
      const diff = c => { const a = Math.abs(((opts.heading - c.bearing) % 180 + 180) % 180); return Math.min(a, 180 - a); };
      const close = list.filter(c => c.d <= list[0].d + 8);
      if (close.length > 1) hit = close.sort((a, b) => diff(a) - diff(b))[0];
    }
    // andra vägnummer på samma sträcka (gästvägar)
    hit.also = list.filter(c => c !== hit && c.d <= hit.d + 4).map(c => c.name);
    return { hit, list };
  }

  function locateGps(E, N, { accuracy, heading, prevName, widthAt } = {}) {
    if (!Number.isFinite(accuracy) || accuracy < 0 || accuracy > GPS_MAX_ACCURACY) {
      return { hit: null, list: [], poorAccuracy: true };
    }
    return locate(E, N, { heading, prevName, accept: ({ name, med, d }) => {
      const width = widthAt?.(name, med);
      const halfWidth = Number.isFinite(width) && width > 0 ? width / 2 : GPS_DEFAULT_HALF_WIDTH;
      // Osäkerhetscirkeln måste nå den uppskattade vägen, med marginal för kartgeometrin.
      return d <= halfWidth + accuracy + GPS_MAP_MARGIN;
    } });
  }

  function trackGps() {
    const windowMs = 4500, maxSpeed = 70;
    let history = [], last = null, lastHeading = null, lastDrive = -Infinity;
    const usable = p => Number.isFinite(p.accuracy) && p.accuracy >= 0 && p.accuracy <= GPS_MAX_ACCURACY;
    return p => {
      const gap = last ? p.t - last.t : 0;
      if (last && gap <= 0) return null;
      const jump = last && Math.hypot(p.E - last.E, p.N - last.N) > Math.max(40, maxSpeed * gap / 1000);
      const continuous = last && gap <= windowMs && !jump;
      if (!continuous) { history = []; lastHeading = null; }
      history = history.filter(q => p.t - q.t <= windowMs);
      let speed = Number.isFinite(p.speed) && p.speed >= 0 && p.speed <= maxSpeed ? p.speed : null;
      const course = Number.isFinite(p.heading) && p.heading >= 0 && p.heading < 360 ? p.heading : null;
      let bearing = null;
      if (usable(p) && (speed == null || course == null)) {
        for (let i = history.length - 1; i >= 0; i--) {
          const q = history[i], dt = (p.t - q.t) / 1000;
          const dx = p.E - q.E, dy = p.N - q.N, distance = Math.hypot(dx, dy);
          const uncertainty = Math.max(3, 1.5 * Math.hypot(p.accuracy, q.accuracy));
          if (dt < (speed == null ? 1.25 : 0.8) || distance <= uncertainty || distance / dt > maxSpeed) continue;
          speed ??= distance / dt;
          bearing = (Math.atan2(dx, dy) * 180 / Math.PI + 360) % 360;
          break;
        }
      }
      const heading = speed > 1.5 ? course ?? bearing ?? lastHeading : null;
      if (heading != null) lastHeading = heading;
      const driving = p.t - lastDrive < 12000;
      if (speed * 3.6 >= 20 || driving && speed * 3.6 >= 9) lastDrive = p.t;
      if (usable(p)) { history.push(p); if (history.length > 20) history.shift(); }
      last = p;
      return { speed, heading, driving: p.t - lastDrive < 12000, duration: continuous ? Math.min(1400, gap * 0.95) : 0 };
    };
  }

  function nearestAny(E, N) {
    for (const r of [200, 600, 2000, 6000]) { const l = candidates(E, N, r); if (l.length) return l[0]; }
    return null;
  }

  // "62/Ransäter" (punkt på rastplats) hör till väg 62
  function findRoad(name) {
    name = String(name).split('/')[0].trim().toUpperCase().replace(/^(VÄG|V|RV|LV|E)\s*/, m => m.trim() === 'E' ? 'E' : '');
    return roads.find(r => r.name.toUpperCase() === name || (r.n + (r.u ? '.' + r.u : '')) === name.replace(/^E/, ''));
  }

  // Punkt på väg vid löpande längd (MED eller MOT)
  function pointAt(r, ll, dir) {
    const arr = dir === 'mot' ? r.t : r.m;
    if (dir === 'mot' && !r.hasMot) return null;
    const n = arr.length; let best = null;
    for (let i = 0; i < n - 1; i++) {
      const a = arr[i], b = arr[i + 1], lo = Math.min(a, b), hi = Math.max(a, b);
      if (ll >= lo && ll <= hi) {
        const f = b === a ? 0 : (ll - a) / (b - a);
        best = describe({ ri: roads.indexOf(r), i, f, d: 0 });
        break;
      }
    }
    return best;
  }

  // Närmaste punkt på en viss väg, hur långt bort den än ligger
  function nearestOn(r, E, N) {
    let best = null;
    for (let i = 0; i < r.x.length - 1; i++) {
      const ax = r.x[i], ay = r.y[i], dx = r.x[i + 1] - ax, dy = r.y[i + 1] - ay, L2 = dx * dx + dy * dy;
      const f = L2 ? Math.max(0, Math.min(1, ((E - ax) * dx + (N - ay) * dy) / L2)) : 0;
      const d = Math.hypot(E - (ax + f * dx), N - (ay + f * dy));
      if (!best || d < best.d) best = { ri: roads.indexOf(r), i, f, d };
    }
    return best && describe(best);
  }

  // Vägens linje mellan två löpande längder (MED), som [lat, lon]
  function segment(r, a, b) {
    if (a > b) { const t = a; a = b; b = t; }
    a = Math.max(0, a); b = Math.min(r.lm, b);
    const out = [], p0 = pointAt(r, a, 'med'), p1 = pointAt(r, b, 'med');
    if (p0) out.push([p0.E, p0.N]);
    for (let i = 0; i < r.m.length; i++) if (r.m[i] > a && r.m[i] < b) out.push([r.x[i], r.y[i]]);
    if (p1) out.push([p1.E, p1.N]);
    return out.map(p => Sweref.toWgs(p[0], p[1]));
  }

  function latlngs(r) {
    if (!r.latlngs) {
      r.latlngs = [];
      for (let i = 0; i < r.x.length; i++) r.latlngs.push(Sweref.toWgs(r.x[i], r.y[i]));
    }
    return r.latlngs;
  }

  // Etikettpositioner längs vägen var 1,5 km
  function labelPoints(r) {
    if (r.labels) return r.labels;
    const out = [], len = r.lm, step = 1500;
    const marks = len < step ? [len / 2] : [];
    for (let s = step / 2; s < len; s += step) marks.push(s);
    const meds = [];
    for (const s of marks) {
      const p = pointAt(r, s, 'med'); if (p) { out.push(Sweref.toWgs(p.E, p.N)); meds.push(s); }
    }
    r.labels = out; r.labelM = meds; return out;
  }
  function labelMeds(r) { labelPoints(r); return r.labelM; }

  // Driftområde (DO) per vägsträcka, framräknat ur Trafikverkets områdeskartor (do.js)
  function doAt(r, med) {
    const D = g.ROAD_DO; if (!D || !r) return null;
    const key = r.n + (r.u ? '.' + r.u : ''), runs = D.roads[key];
    if (!runs || !runs.length) return null;
    let v = runs[0][1], dist = Infinity;
    for (const [m0, i] of runs) { if (med >= m0) v = i; dist = Math.min(dist, Math.abs(med - m0)); }
    // nära en gräns mellan två områden?
    const border = runs.length > 1 && runs.slice(1).some(([m0]) => Math.abs(med - m0) < 800);
    return { name: D.do[v], border };
  }
  // DO för en godtycklig position: närmaste statliga väg som har ett DO
  function doNear(E, N) {
    for (const rad of [150, 600, 2000, 6000]) {
      const l = candidates(E, N, rad).filter(c => g.ROAD_DO && g.ROAD_DO.roads[c.road.n + (c.road.u ? '.' + c.road.u : '')]);
      if (l.length) { const c = l[0]; const d = doAt(c.road, c.med); return d && { ...d, border: d.border || c.d > 300 }; }
    }
    return null;
  }
  const DO_LIST = () => (g.ROAD_DO ? g.ROAD_DO.do : ['Norra', 'Västra', 'Östra', 'Sydvästra', 'Sydöstra']);

  // Samma förenklade länsgräns som på kartan. Används för både väg- och adressök.
  function iVarmland(lat, lon) {
    const ring = g.DO_GRANSER?.lan;
    if (!ring?.length || !Number.isFinite(lat) || !Number.isFinite(lon)) return false;
    let inside = false;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [y, x] = ring[i], [y0, x0] = ring[j];
      if ((y > lat) !== (y0 > lat) && lon < x + (x0 - x) * (lat - y) / (y0 - y)) inside = !inside;
    }
    return inside;
  }

  g.Engine = { load, iVarmland, locate, locateGps, trackGps, candidates, nearestAny, findRoad, pointAt, segment, latlngs, labelPoints, labelMeds, roads, roadName, doAt, doNear, DO_LIST, nearestOn };
})(window);
