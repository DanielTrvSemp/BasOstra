/* Bästa stoppordning från en asymmetrisk restidsmatris (sekunder).
   Index 0 = fast start, 1..n = stopp. null i matrisen = okörbart.
   RouteOrder.solve(durations, returnHome) -> [matrisindex 1..n] eller null. */
(function () {
  'use strict';

  var EXACT_MAX = 12;
  var EPS = 1e-6;          // mindre skillnader än så räknas som lika kostnad
  var WORK_LIMIT = 2e7;    // antal prövade drag; fast tak ger samma svar varje gång

  function valid(m) {
    if (!Array.isArray(m) || !m.length) return false;
    return m.every(function (row) {
      if (!Array.isArray(row) || row.length !== m.length) return false;
      for (var j = 0; j < row.length; j++) {
        var v = row[j];
        if (v !== null && !(typeof v === 'number' && isFinite(v) && v >= 0)) return false;
      }
      return true;
    });
  }

  // Platt matris med en extra slutnod n+1: hemresan, eller gratis om ingen hemresa.
  function flatten(m, returnHome, blocked) {
    var size = m.length + 1, w = new Float64Array(size * size).fill(blocked);
    for (var i = 0; i < m.length; i++) {
      for (var j = 0; j < m.length; j++) if (m[i][j] !== null) w[i * size + j] = m[i][j];
      w[i * size + size - 1] = !returnHome ? 0 : m[i][0] === null ? blocked : m[i][0];
    }
    return w;
  }

  // tour = [0, stopp..., n+1]
  function tourCost(w, size, tour) {
    var sum = 0;
    for (var i = 1; i < tour.length; i++) sum += w[tour[i - 1] * size + tour[i]];
    return sum;
  }

  // Held-Karp: best[mask, last] = billigaste resten när mask är besökt och vi står i last.
  function exact(w, n) {
    var size = n + 2, full = (1 << n) - 1;
    var best = new Float64Array((full + 1) * n).fill(Infinity);
    var next = new Int8Array((full + 1) * n).fill(-1);
    var mask, last, j, c;
    for (last = 0; last < n; last++) best[full * n + last] = w[(last + 1) * size + n + 1];
    for (mask = full - 1; mask > 0; mask--) {
      for (last = 0; last < n; last++) {
        if (!(mask & (1 << last))) continue;
        for (j = 0; j < n; j++) {
          if (mask & (1 << j)) continue;
          c = w[(last + 1) * size + j + 1] + best[(mask | (1 << j)) * n + j];
          if (c < best[mask * n + last]) {
            best[mask * n + last] = c;
            next[mask * n + last] = j;
          }
        }
      }
    }
    var first = -1, min = Infinity;
    for (j = 0; j < n; j++) {
      c = w[j + 1] + best[(1 << j) * n + j];
      if (c < min) { min = c; first = j; }
    }
    if (first < 0) return null;
    var tour = [0];
    for (mask = 0, j = first; j >= 0;) {
      tour.push(j + 1);
      mask |= 1 << j;
      j = next[mask * n + j];
    }
    tour.push(n + 1);
    return tour;
  }

  function nearest(w, n) {
    var size = n + 2, tour = [0], used = new Uint8Array(size), at = 0;
    while (tour.length <= n) {
      var pick = 0;
      for (var j = 1; j <= n; j++) {
        if (!used[j] && (!pick || w[at * size + j] < w[at * size + pick])) pick = j;
      }
      used[pick] = 1;
      tour.push(pick);
      at = pick;
    }
    tour.push(n + 1);
    return tour;
  }

  // Vänder delsträckor. Riktningen påverkar kostnaden, så även de inre benen räknas om.
  function reversePass(w, n, t, work) {
    var size = n + 2, improved = false;
    for (var i = 1; i < n; i++) {
      var inner = 0;
      for (var j = i + 1; j <= n; j++) {
        if (--work.left < 0) return false;
        inner += w[t[j] * size + t[j - 1]] - w[t[j - 1] * size + t[j]];
        var delta = inner +
          w[t[i - 1] * size + t[j]] + w[t[i] * size + t[j + 1]] -
          w[t[i - 1] * size + t[i]] - w[t[j] * size + t[j + 1]];
        if (delta < -EPS) {
          for (var a = i, b = j; a < b; a++, b--) { var x = t[a]; t[a] = t[b]; t[b] = x; }
          improved = true;
          inner = 0;
          j = i;
        }
      }
    }
    return improved;
  }

  // Flyttar 1-3 stopp i följd till bästa plats, med eller utan vändning.
  function movePass(w, n, t, work) {
    var size = n + 2, improved = false;
    for (var len = 1; len <= 3; len++) {
      for (var i = 1; i + len - 1 <= n; i++) {
        var j = i + len - 1, a = t[i], b = t[j], turn = 0, k;
        for (k = i + 1; k <= j; k++) {
          turn += w[t[k] * size + t[k - 1]] - w[t[k - 1] * size + t[k]];
        }
        var base = w[t[i - 1] * size + t[j + 1]] -
          w[t[i - 1] * size + a] - w[b * size + t[j + 1]];
        var bestDelta = -EPS, at = -1, flip = false;
        for (k = 0; k <= n; k++) {
          if (k >= i - 1 && k <= j) continue;
          if (--work.left < 0) return false;
          var p = t[k], q = t[k + 1], open = base - w[p * size + q];
          var straight = open + w[p * size + a] + w[b * size + q];
          var turned = open + w[p * size + b] + w[a * size + q] + turn;
          if (straight < bestDelta) { bestDelta = straight; at = k; flip = false; }
          if (turned < bestDelta) { bestDelta = turned; at = k; flip = true; }
        }
        if (at < 0) continue;
        var seg = t.splice(i, len);
        if (flip) seg.reverse();
        t.splice.apply(t, [at > j ? at - len + 1 : at + 1, 0].concat(seg));
        improved = true;
      }
    }
    return improved;
  }

  function improve(w, n, t, work) {
    var again = true;
    while (again && work.left > 0) {
      again = movePass(w, n, t, work);
      again = reversePass(w, n, t, work) || again;
    }
    return t;
  }

  function heuristic(w, n, input) {
    var size = n + 2, work = { left: WORK_LIMIT }, seed = 123456789;
    function rnd(k) {
      seed ^= seed << 13; seed ^= seed >>> 17; seed ^= seed << 5;
      return (seed >>> 0) % k;
    }
    var best = improve(w, n, input.slice(), work), bestCost = tourCost(w, size, best);
    var other = improve(w, n, nearest(w, n), work), cost = tourCost(w, size, other);
    if (cost < bestCost - EPS) { best = other; bestCost = cost; }
    var span = Math.min(30, Math.floor(n / 2));
    while (work.left > 0) {
      // Byt plats på två intilliggande delsträckor och förbättra igen.
      var l1 = 1 + rnd(span), l2 = 1 + rnd(span), a = 1 + rnd(n - l1 - l2 + 1);
      var t = best.slice(0, a).concat(
        best.slice(a + l1, a + l1 + l2), best.slice(a, a + l1), best.slice(a + l1 + l2));
      improve(w, n, t, work);
      cost = tourCost(w, size, t);
      if (cost < bestCost - EPS) { best = t; bestCost = cost; }
    }
    return best;
  }

  function solve(durations, returnHome) {
    if (!valid(durations)) return null;
    var n = durations.length - 1, size = n + 2, input = [], i, j;
    if (!n) return [];
    for (i = 0; i <= n + 1; i++) input.push(i);

    var w = flatten(durations, returnHome, Infinity), tour;
    if (n <= EXACT_MAX) {
      tour = exact(w, n);
    } else {
      // Okörbara ben får ett straff större än hela den dyraste körbara rutten.
      var max = 0;
      for (i = 0; i <= n; i++) for (j = 0; j <= n; j++) max = Math.max(max, durations[i][j] || 0);
      tour = heuristic(flatten(durations, returnHome, max * (n + 2) + 1), n, input);
    }

    var inputCost = tourCost(w, size, input);
    var cost = tour ? tourCost(w, size, tour) : Infinity;
    if (inputCost < Infinity && !(cost < inputCost - EPS)) tour = input;
    else if (cost === Infinity) return null;
    return tour.slice(1, -1);
  }

  window.RouteOrder = { solve: solve };
})();
