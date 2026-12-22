/* Kör: node tests/route-order.cjs  (endast syntetiska data) */
'use strict';
const assert = require('node:assert/strict');
global.window = {};
require('../route-order.js');
const solve = window.RouteOrder.solve;

let seed = 42;
const rnd = () => {
  seed = (seed + 0x6D2B79F5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const matrix = (n, fn) => Array.from({ length: n + 1 }, (_, i) =>
  Array.from({ length: n + 1 }, (_, j) => (i === j ? 0 : fn(i, j))));
const randomMatrix = (n, blocked = 0, max = 3000) =>
  matrix(n, () => (rnd() < blocked ? null : Math.round(rnd() * max * 10) / 10));
const identity = n => Array.from({ length: n }, (_, i) => i + 1);
const shuffled = n => {
  const a = identity(n);
  for (let i = n - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
};
function cost(m, order, home) {
  let at = 0, sum = 0;
  for (const s of home ? [...order, 0] : order) {
    if (m[at][s] === null) return Infinity;
    sum += m[at][s];
    at = s;
  }
  return sum;
}
function brute(m, home) {
  let best = Infinity;
  const go = (order, rest) => {
    if (!rest.length) { best = Math.min(best, cost(m, order, home)); return; }
    rest.forEach((s, i) => go([...order, s], rest.filter((_, k) => k !== i)));
  };
  go([], identity(m.length - 1));
  return best;
}
// Oberoende facit för 13-14 stopp: framåtriktad DP.
function optimum(m, home) {
  const n = m.length - 1, d = (i, j) => (m[i][j] === null ? Infinity : m[i][j]);
  const dp = Array.from({ length: 1 << n }, () => new Float64Array(n).fill(Infinity));
  for (let i = 0; i < n; i++) dp[1 << i][i] = d(0, i + 1);
  for (let s = 1; s < 1 << n; s++) for (let i = 0; i < n; i++) {
    if (dp[s][i] === Infinity) continue;
    for (let j = 0; j < n; j++) if (!(s & (1 << j))) {
      const t = s | (1 << j);
      dp[t][j] = Math.min(dp[t][j], dp[s][i] + d(i + 1, j + 1));
    }
  }
  return Math.min(...Array.from(dp[(1 << n) - 1], (c, i) => c + (home ? d(i + 1, 0) : 0)));
}
const near = (a, b) => assert.ok(a === b || Math.abs(a - b) < 1e-5, `${a} != ${b}`);
function checkOrder(m, order, home) {
  assert.ok(Array.isArray(order), 'ingen ordning');
  assert.deepEqual([...order].sort((a, b) => a - b), identity(m.length - 1));
  assert.ok(cost(m, order, home) < Infinity, 'okörbart ben');
  assert.ok(cost(m, order, home) <= cost(m, identity(m.length - 1), home) + 1e-6, 'sämre än inmatad');
}
function test(name, fn) {
  const start = performance.now(), info = fn();
  console.log(`OK  ${name}${info ? ' - ' + info : ''} (${Math.round(performance.now() - start)} ms)`);
}

test('ogiltig indata ger null', () => {
  for (const bad of [undefined, null, {}, 'x', [], [1], [[0, 1]], [[0, 1], [1]], [[0, 1], null],
    [[0, -1], [1, 0]], [[0, NaN], [1, 0]], [[0, Infinity], [1, 0]], [[0, '5'], [1, 0]],
    [[0, undefined], [1, 0]]]) assert.equal(solve(bad, false), null);
});

test('inga stopp, ett stopp, hemresa', () => {
  assert.deepEqual(solve([[0]], true), []);
  assert.deepEqual(solve([[0, 5], [null, 0]], false), [1]);
  assert.equal(solve([[0, 5], [null, 0]], true), null);
  assert.equal(solve([[0, null], [5, 0]], false), null);
  // Enkel väg vill sluta i 2, men hemvägen från 2 är dyr.
  const m = [[0, 10, 20], [10, 0, 5], [500, 5, 0]];
  assert.deepEqual(solve(m, false), [1, 2]);
  assert.deepEqual(solve(m, true), [2, 1]);
});

test('brute force 1-7 stopp, med och utan null', () => {
  let count = 0, impossible = 0;
  for (let n = 1; n <= 7; n++) for (let k = 0; k < 60; k++) for (const home of [false, true]) {
    const m = randomMatrix(n, [0, 0.2, 0.5][k % 3], k % 2 ? 3000 : 1);
    const best = brute(m, home), order = solve(m, home);
    count++;
    if (best === Infinity) { impossible++; assert.equal(order, null); continue; }
    checkOrder(m, order, home);
    near(cost(m, order, home), best);
  }
  assert.ok(impossible > 0);
  return `${count} fall, ${impossible} okörbara`;
});

test('lika kostnad behåller inmatad ordning', () => {
  for (const n of [2, 5, 12, 13, 30]) for (const home of [false, true]) {
    assert.deepEqual(solve(matrix(n, () => 60), home), identity(n));
    assert.deepEqual(solve(matrix(n, () => 0), home), identity(n));
  }
  // 0.1+0.2+0.3 och 0.3+0.2+0.1 skiljer sig bara i avrundning.
  const m = matrix(3, () => 9);
  m[0][1] = 0.1; m[1][2] = 0.2; m[2][3] = 0.3;
  m[0][3] = 0.3; m[3][2] = 0.2; m[2][1] = 0.1;
  assert.deepEqual(solve(m, false), [1, 2, 3]);
});

test('8-12 stopp exakt mot oberoende DP', () => {
  for (let n = 8; n <= 12; n++) for (let k = 0; k < 4; k++) {
    const m = randomMatrix(n, k > 1 ? 0.4 : 0), home = k % 2 === 1;
    const best = optimum(m, home), order = solve(m, home);
    if (best === Infinity) { assert.equal(order, null); continue; }
    checkOrder(m, order, home);
    near(cost(m, order, home), best);
  }
});

test('heuristik 13-14 stopp mot optimum', () => {
  let hits = 0, worst = 0, count = 0;
  for (const n of [13, 14]) for (let k = 0; k < 8; k++) {
    const m = randomMatrix(n, k % 4 === 3 ? 0.3 : 0), home = k % 2 === 1;
    const best = optimum(m, home), order = solve(m, home);
    checkOrder(m, order, home);
    const gap = cost(m, order, home) / best - 1;
    count++;
    if (gap < 1e-9) hits++;
    worst = Math.max(worst, gap);
  }
  assert.ok(worst < 0.05, `gap ${worst}`);
  return `${hits}/${count} optimala, största gap ${(worst * 100).toFixed(2)} %`;
});

test('heuristik 20-150 stopp', () => {
  const info = [];
  for (const n of [20, 50, 100, 150]) for (const home of [false, true]) {
    // Punkter i planet med riktningsberoende påslag, som ett vägnät.
    const pts = Array.from({ length: n + 1 }, () => [rnd() * 3600, rnd() * 3600]);
    const m = matrix(n, (i, j) =>
      Math.hypot(pts[i][0] - pts[j][0], pts[i][1] - pts[j][1]) * (1 + rnd() * 0.3));
    const start = performance.now(), order = solve(m, home), ms = performance.now() - start;
    checkOrder(m, order, home);
    assert.deepEqual(solve(m, home), order, 'inte deterministisk');
    assert.ok(ms < 3000, `${ms} ms`);
    info.push(`${n}: ${Math.round(ms)} ms`);
  }
  return info.join(', ');
});

test('heuristik med null: hittar väg fast inmatad ordning är okörbar', () => {
  for (const n of [13, 25, 40]) for (const home of [false, true]) {
    const hidden = shuffled(n), m = randomMatrix(n, 0.5);
    m[0][1] = null; // spärrar inmatad ordning
    if (hidden[0] === 1) hidden.reverse();
    [0, ...hidden].forEach((s, i, a) => { m[s][i < n ? a[i + 1] : 0] = 100; });
    checkOrder(m, solve(m, home), home);
  }
});

test('heuristik: inmatad enda körbara ordning behålls, onåbart stopp ger null', () => {
  for (const home of [false, true]) {
    const chain = matrix(20, (i, j) => (j === i + 1 || (i === 20 && j === 0) ? 50 : null));
    assert.deepEqual(solve(chain, home), identity(20));
    const m = randomMatrix(20);
    m.forEach((row, i) => { if (i !== 7) row[7] = null; });
    assert.equal(solve(m, home), null);
  }
});

test('indata ändras inte', () => {
  for (const n of [6, 16]) {
    const m = randomMatrix(n, 0.1), copy = structuredClone(m);
    solve(m, true);
    assert.deepEqual(m, copy);
  }
});

console.log('Alla tester klara.');
