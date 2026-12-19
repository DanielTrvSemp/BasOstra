// Trafikverkets egna vägbilder (PMSv4, vägytemätningen): ett foto per 20 m i riktning MED.
// Här finns de senaste mätdatumen per väg i Värmland (nyast först), hämtade från pmsv4.trafikverket.se 2026-12-19.
// Själva bilderna hämtas direkt från PMSv4 när de visas och sparas inte. Grusvägar saknar foton.
// Nyckel: vägnummer.undernummer, t.ex. 63.0. Löpande längd i PMSv4 är samma som appens MED.
(function (g) {
  'use strict';
  const RAW = '260921 260827 260820 260627 260621 260620 260619 260618 260617 250629 250626 250625 250624 250622 250621 250620 250619 250618 250617 250616 250615 250614 240829 240825 240819 240818 240817 240816 240815 240814 240812 240811 240804 230729 230728 230721 230720 230715 230714 230710 230709 230708 230629 230628 230627 230626 230625 230624 230623 230622 230621 230620 230618 230617 230616 230615 230614 230612 230611 230610 230609 220909 220908 220907 220906 220905 220904 220903 220901 220831 211021 211020 211019 211010 211007 210909 210908 210907 210905 210904 210903 210902 210901 210831 210830 210829 210828 210827 210826 210617 210616 200817 200815 200814 200813 190910 190805 180917 180916 180915 180914 180912 180907 180906 180905 180830 180829 180828 180827 180826 180825 180818 180817 180816 180815 180802 180801 180731 180730 180729 180728 180727 180726 170926 170613 160629 160628 160627 160622 160621 160620 160619 160618 160617#16.0:060l0r1m1u2e,18.0:04070l0q0u1o,26.0:04050k0l0u0v,45.0:0406080l0r0u,61.0:070l0t1n1x2d,62.0:06070l0t1m1n,63.0:0405070k0v1n,172.0:0004070j0l0n,175.0:080j0s0u1n1w,177.0:050k0o1n1w2d,204.0:030w1s2m3b3o,236.0:060k0p1n1r2e,237.0:020l0p1n1r2h,238.0:070q1p2j2y3o,239.0:060l0p1u2k2u,240.0:040q0v1t2l2m,241.0:040g0p1n1v2e,245.0:050k0m0v1n1s,246.0:04090q1m1q2f,500.0:0i1b2b2p3p,502.0:0i1b2b2p3p,503.0:0i1b2b2p3p,505.0:0i1b2b2p3p,505.1:0i1b2b2p3p,506.0:0i1b2b2p3p,509.0:0i1b2b2p3p,512.0:0i1b2b2p3p,518.0:0h1b2b2p3p,521.0:0i1b2b2p3p,524.0:0h1a242z3p,525.0:0h1a242z3p,528.0:0h1a242z3p,529.0:0h1a242z3p,530.0:0e17242z3o,531.0:0h18242z3o,532.0:0e17242z3o,533.0:0h1d26353o,534.0:0h1d26353o,535.0:0h1d26353o,536.0:0h1d26353o,537.0:1d353o,540.0:0h1d26353o,541.0:0e1a26353o,542.0:0e1d26353o,545.0:0h1824333o,546.0:0d1a26353p,546.1:0d1a26353p,547.0:0e1a26353n,548.0:0e1j24363n,549.0:0d1k24363n,550.0:0d1k24363n,551.0:0e1a21353n,554.0:060d0p1j1r26,557.0:060d0p1j1r26,571.0:0h1j283e3k,578.0:0e1i273e3k,580.0:0a1i273e3k,581.0:0e1a243n,586.0:0h1i2i3c3i,587.0:0h1h2i3b3k,588.0:0h1i2i3c3i,593.0:0h1a242z3n,597.0:0h1h2i3b3i,598.0:0h1h2i3b3i,600.0:0h1h2i3b3i,601.0:0h1h2i3b3k,602.0:0h1i2i3b3k,603.0:010h0u1i1s2i,604.0:0h1h2i3c3k,605.0:0h1h2i2n3c3g,607.0:0h1h2h3c3k,608.0:0h1h2i3c3k,610.0:0g1i2a2q3m,611.0:0i1b1y2b2p3n,611.1:0i1b2b2p3n,615.0:0i1b2b2q3n,619.0:0i1b2b2p3n,620.0:0g1i2a2q3m,622.0:0g1h2a2q3m,623.0:0g1j1y2a2q3m,624.0:1j2q,625.0:1j1y2q,627.0:0i1b2b2q3n,628.0:0g1h1y2a2q3m,629.0:1y,630.0:1y,631.0:0g1i1y2a303m,632.0:0i1b2b2q3n,633.0:0g1i2a303m,634.0:0g1j2a303m,635.0:1y,637.0:0g1j2b2t3m,641.0:0h1b2b2z3o,641.1:0h1b2b2p3n,642.0:0e1a242z3o,643.0:0e1a242x3o,644.0:0e1a242s3o,645.0:0e1k232t3l,646.0:1k1y2t,647.0:0e1k232t3l,648.0:0h1k232t3l,650.0:0g1j2a313m,651.0:0f1l2a313m,653.0:0f1j2a313m,654.0:0f1j2a313m,655.0:0g1h2a2q3m,663.0:1a33,664.0:040e0p1k1r24,666.0:0e1j24353l,668.0:0e1k24353l,669.0:040e0p1a1r24,671.0:0e1k1z24353l,672.0:0e1h24353l,673.0:20,675.0:0e1h1z24353l,676.0:1h2z,677.0:0f1h232z3m,680.0:0f1423303m,681.0:1z,683.0:1z233a3l,684.0:0d14233a3l,686.0:0d1k233a3l,689.0:0d1k223a3l,693.0:0d1l223a3l,694.0:1a3a,695.0:0e1a243a3l,697.0:0d1l223a3l,699.0:0d1j243d3l,701.0:0e1a243a3l,702.0:0e1j243d3m,703.0:0d1j263d3l,704.0:0g1j253a3l,706.0:0d1j253a3l,707.0:0g1j253a3l,710.0:0913253a3l,711.0:0d10253a3l,712.0:0d142g3a3l,713.0:0d10253a3l,714.0:0b13253a3l,715.0:0d1k252o3a3f,716.0:0l1f2g3a3l,717.0:0l13253a3l,718.0:0910253a3l,720.0:010f0p1j1r27,722.0:0c1j263e3m,723.0:060k0p1j1r25,725.0:0l13253e3l,728.0:0a19273e3k,733.0:0f10273e3k,734.0:0f19273e3h,735.0:0f10273e3h,739.0:0e1j283e3i,741.0:0e1j283d3i,742.0:0a1d273e3i,743.0:0a1d273e3i,744.0:0e1j283d3i,745.0:1j3d,746.0:0e1j283d3i,747.0:091d273e3h,752.0:0a19273e3h,754.0:0h1i283d3i,756.0:1d3d3h,758.0:1c3d,759.0:0h1i283d3i,760.0:0h1i273d3i,761.0:0h1i2h3d3i,762.0:0h1i273d3i,763.0:0h1i283d3i,767.0:0h1i273d3i,768.0:0k1h2h3b3i,769.0:0a1d283d3h,770.0:0a1f2h383i,772.0:1h38,774.0:0k1f2h383i,777.0:0k1f2h323i,781.0:0k1f2h323i,790.0:0d1425343h,791.0:0d1l25343h,792.0:0d1425343h,793.0:0f1l25343h,795.0:0f1f25343h,796.0:0f1f25343h,800.0:091f27373h,801.0:060g0l0t0z1m,802.0:091027373h,809.0:0f172c383h,812.0:0f1d273d3h,813.0:091d273d3h,814.0:090z27383h,815.0:090z27383h,817.0:0f172c383h,818.0:091721383h,819.0:091721383h,822.0:09172c383h,824.0:0f162c393h,825.0:091d283d3h,826.0:1c39,827.0:0k1f2d383h,829.0:0a172c2v3h,832.0:0a1e2d383h,834.0:0k1e2d383h,835.0:0k1e2d32,842.0:09122d393h,843.0:09122d393h,847.0:1e2w,849.0:0k102d323h,851.0:0k1e2d2w3h,852.0:0k1e2d2w3h,858.0:0g1h2a303m,859.0:0g152a313m,861.0:0g1h2a303m,862.0:0g1h2a313m,863.0:0f1h1y2a303m,864.0:0f1h1z2a313m,865.0:0g1h2a313m,866.0:0g1i1y2a313m,867.0:0g1i1y2a313m,868.0:1y,869.0:0g1l2e313m,870.0:0g1i1z29303l,871.0:0g1i1z29303l,873.0:0f1i2a303i,874.0:0f1h23313m,876.0:0f1423303i,877.0:0f142a303i,878.0:0f141z2a303i,881.0:0d1425343i,882.0:0f1l252u3i,885.0:0f1l292u3i,888.0:0g1e2e2u3i,890.0:0g142e373i,892.0:0b142e373i,894.0:0b1g2g343k,895.0:0b1g2g373k,896.0:0b142g373k,898.0:090z2d3k,900.0:090z2d373k,901.0:0g1e2e373h,903.0:1737,906.0:09172c343h,907.0:09102e373k,908.0:040l0p1e1v2g,909.0:090y2d373k,910.0:090y2d373k,911.0:0b16373k,912.0:0l162g373k,915.0:0f162e393j,916.0:090x2d393j,917.0:0f112d393j,918.0:1139,921.0:09102d393j,924.0:09162e393j,926.0:09112d393j,927.0:0f112d393j,929.0:1639,930.0:09162e393j,931.0:0f162e393j,932.0:09162e393j,933.0:0f12393j,939.0:2v,946.0:0g1e2e2v3n,947.0:0g162f2v3n,948.0:0l1c2f343n,949.0:0g162e2v3n,950.0:0g162f2v3n,952.0:0l162g2o343f,954.0:0l1g2f343n,956.0:0l1c2f343n,957.0:0f1c2f2r3n,957.1:0f1c2f2r3n,958.0:0f1c2f2r3n,960.0:0l1g2f343n,962.0:0f1c2f2r3n,963.0:0f1c2f2r3n,964.0:0l1g2f343n,966.0:3n,967.0:0l1g2f2r3n,970.0:0l1g2f2r3n';
  const [d, r] = RAW.split('#');
  const DAT = d.split(' ').map(x => `20${x.slice(0, 2)}-${x.slice(2, 4)}-${x.slice(4, 6)}`);
  const VAGAR = {};
  r.split(',').forEach(e => { const [k, v] = e.split(':'); VAGAR[k] = v.match(/../g).map(i => DAT[parseInt(i, 36)]); });
  const BAS = 'https://pmsv4.trafikverket.se/';
  const nyckel = R => R ? `${R.n}.${R.u || 0}` : '';
  const datum = R => VAGAR[nyckel(R)] || [];
  const seg = ll => Math.max(0, Math.floor((+ll || 0) / 20) * 20);
  const url = (R, ll, dat, stor) => `${BAS}internal/api/image?&lankod=17&vagnummer=${R.n}&vagundernummer=${R.u || 0}&riktning=1&korfalt=10&lopandeLangd=${seg(ll)}&periodDatum=${dat}&imageSize=${stor ? 2 : 1}`;
  const lank = (R, ll) => `${BAS}analysera?lankod=17&vagnummer=${R.n}&vagundernummer=${R.u || 0}&riktning=1&korfalt=K1&lopandelangdstart=0&lopandelangdslut=${R.lm}&lopandelangdpos=${Math.max(0, Math.round(+ll || 0))}`;
  // Ett foto: provar mätdatumen i tur och ordning (PMS svarar tomt när bilden saknas ett visst datum).
  // Datumet som fungerade senast på vägen provas först, så att stegen längs vägen går fort.
  const senast = {};
  function ladda(R, ll) {
    const lista = datum(R), k = nyckel(R), s = seg(ll);
    const ord = senast[k] && lista.includes(senast[k]) ? [senast[k]].concat(lista.filter(x => x !== senast[k])) : lista;
    return new Promise(res => {
      let i = 0;
      const prova = () => {
        if (i >= ord.length) return res(null);
        const dat = ord[i++], img = new Image();
        let klar = false;
        const fel = () => { if (klar) return; klar = true; clearTimeout(t); prova(); };
        const t = setTimeout(fel, 9000);
        img.onload = () => { if (klar) return; klar = true; clearTimeout(t); senast[k] = dat; res({ src: img.src, datum: dat, seg: s }); };
        img.onerror = fel;
        img.src = url(R, s, dat, true);
      };
      prova();
    });
  }
  // Nästa och förra fotot hämtas i förväg, så att stegen känns direkt
  function forhamta(R, ll) {
    const k = nyckel(R), dat = senast[k]; if (!dat) return;
    [20, -20, 40].forEach(dl => { const x = seg(ll) + dl; if (x >= 0 && (!R.lm || x <= R.lm)) { const im = new Image(); im.src = url(R, x, dat, true); } });
  }
  g.Vagbild = { finns: R => datum(R).length > 0, datum, url, lank, ladda, forhamta, seg, hamtad: '2026-12-19' };
})(window);
