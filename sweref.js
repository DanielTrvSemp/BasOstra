// SWEREF 99 TM <-> WGS84 (Gauss-Krüger enligt Lantmäteriets formler)
(function (g) {
  const a = 6378137.0, f = 1 / 298.257222101;
  const lon0 = 15.0 * Math.PI / 180, k0 = 0.9996, FN = 0, FE = 500000;
  const e2 = f * (2 - f), n = f / (2 - f), ah = a / (1 + n) * (1 + n * n / 4 + n ** 4 / 64);
  const A = e2, B = (5 * e2 * e2 - e2 ** 3) / 6, C = (104 * e2 ** 3 - 45 * e2 ** 4) / 120, D = (1237 * e2 ** 4) / 1260;
  const b1 = n / 2 - 2 * n * n / 3 + 5 * n ** 3 / 16 + 41 * n ** 4 / 180;
  const b2 = 13 * n * n / 48 - 3 * n ** 3 / 5 + 557 * n ** 4 / 1440;
  const b3 = 61 * n ** 3 / 240 - 103 * n ** 4 / 140;
  const b4 = 49561 * n ** 4 / 161280;
  const d1 = n / 2 - 2 * n * n / 3 + 37 * n ** 3 / 96 - n ** 4 / 360;
  const d2 = n * n / 48 + n ** 3 / 15 - 437 * n ** 4 / 1440;
  const d3 = 17 * n ** 3 / 480 - 37 * n ** 4 / 840;
  const d4 = 4397 * n ** 4 / 161280;
  const As = e2 + e2 * e2 + e2 ** 3 + e2 ** 4;
  const Bs = -(7 * e2 * e2 + 17 * e2 ** 3 + 30 * e2 ** 4) / 6;
  const Cs = (224 * e2 ** 3 + 889 * e2 ** 4) / 120;
  const Ds = -(4279 * e2 ** 4) / 1260;
  function toSweref(lat, lon) {
    const phi = lat * Math.PI / 180, lam = lon * Math.PI / 180;
    const s = Math.sin(phi), s2 = s * s;
    const phiS = phi - s * Math.cos(phi) * (A + B * s2 + C * s2 * s2 + D * s2 ** 3);
    const dl = lam - lon0;
    const xi = Math.atan(Math.tan(phiS) / Math.cos(dl));
    const eta = Math.atanh(Math.cos(phiS) * Math.sin(dl));
    const N = k0 * ah * (xi + b1 * Math.sin(2 * xi) * Math.cosh(2 * eta) + b2 * Math.sin(4 * xi) * Math.cosh(4 * eta) + b3 * Math.sin(6 * xi) * Math.cosh(6 * eta) + b4 * Math.sin(8 * xi) * Math.cosh(8 * eta)) + FN;
    const E = k0 * ah * (eta + b1 * Math.cos(2 * xi) * Math.sinh(2 * eta) + b2 * Math.cos(4 * xi) * Math.sinh(4 * eta) + b3 * Math.cos(6 * xi) * Math.sinh(6 * eta) + b4 * Math.cos(8 * xi) * Math.sinh(8 * eta)) + FE;
    return [E, N];
  }
  function toWgs(E, N) {
    const xi = (N - FN) / (k0 * ah), eta = (E - FE) / (k0 * ah);
    const xiP = xi - d1 * Math.sin(2 * xi) * Math.cosh(2 * eta) - d2 * Math.sin(4 * xi) * Math.cosh(4 * eta) - d3 * Math.sin(6 * xi) * Math.cosh(6 * eta) - d4 * Math.sin(8 * xi) * Math.cosh(8 * eta);
    const etaP = eta - d1 * Math.cos(2 * xi) * Math.sinh(2 * eta) - d2 * Math.cos(4 * xi) * Math.sinh(4 * eta) - d3 * Math.cos(6 * xi) * Math.sinh(6 * eta) - d4 * Math.cos(8 * xi) * Math.sinh(8 * eta);
    const phiS = Math.asin(Math.sin(xiP) / Math.cosh(etaP));
    const dl = Math.atan(Math.sinh(etaP) / Math.cos(xiP));
    const s = Math.sin(phiS), s2 = s * s;
    const phi = phiS + s * Math.cos(phiS) * (As + Bs * s2 + Cs * s2 * s2 + Ds * s2 ** 3);
    return [phi * 180 / Math.PI, (lon0 + dl) * 180 / Math.PI];
  }
  g.Sweref = { toSweref, toWgs };
})(typeof window !== 'undefined' ? window : globalThis);
