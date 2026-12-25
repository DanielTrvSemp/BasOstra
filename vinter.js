// En rapport på begäran. Ingen bakgrundshämtning eller automatisk åtgärdsrekommendation.
(function(g) {
  'use strict';
  const {esc,fmt,dialog}=BasData;
  const colors=['#647483','#155a88','#ac5e00','#ab2836'];
  const labels=['Okänt','Ingen träff','Förhöjd','Hög'];
  const time=t=>!Number.isFinite(Date.parse(t))?'Tid saknas':new Date(t).toLocaleString('sv-SE',{timeZone:'Europe/Stockholm',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit'});
  const valid=(n,min=-60,max=65)=>Number.isFinite(n)&&n>=min&&n<=max;
  function risk(w,now=Date.now()){
    const age=now-Date.parse(w.time);
    if(!(age>=-120000&&age<=1800000))return [0,'Gammal eller saknad mättid'];
    const p=String(w.rain??'').toLowerCase().replace(/[\s_-]/g,''),t=w.t;
    if(/^freezing(rain|drizzle)$/.test(p))return [3,'Underkyld nederbörd'];
    if(!valid(t))return [0,'Vägyta saknas'];
    const wet=['rain','drizzle','sleet','snow','rainandsnow','mixed','rainandsnowmixed'].includes(p);
    if(t<=0&&wet)return [3,'Nederbörd på kall vägyta'];
    if(t<0&&valid(w.dew)&&t<=w.dew)return [3,'Vägytan under 0 °C och vid daggpunkten: frost'];
    if(t<=1&&wet)return [2,'Nederbörd nära fryspunkten'];
    if(t<=1&&valid(w.dew)&&t-w.dew<=1)return [2,'Nära frostutfällning'];
    if(!valid(w.dew)||!['no','none','snow'].includes(p)&&!wet)return [0,'Ofullständiga mätvärden'];
    return [1,'Inget av de kontrollerade villkoren uppfylls'];
  }
  function overview(ws) {
    const ring=g.DO_GRANSER?.lan;
    if(!ring?.length||!ws.length)return '';
    const p=([y,x])=>[x*0.51,-y], pts=[...ring,...ws.map(w=>w.ll)].map(p);
    const xs=pts.map(t=>t[0]),ys=pts.map(t=>t[1]),x0=Math.min(...xs),y0=Math.min(...ys);
    const s=Math.min(330/(Math.max(...xs)-x0),350/(Math.max(...ys)-y0));
    const at=ll=>{const [x,y]=p(ll);return [(x-x0)*s+22,(y-y0)*s+19]};
    return `<svg class="wx-map" viewBox="0 0 375 390" role="img" aria-label="Mätstationer i Värmland"><path d="M${ring.map(ll=>at(ll).join(',')).join(' L')}Z" fill="#e1ece9" stroke="#9ebcb6"/>${ws.map(w=>{const [x,y]=at(w.ll);return `<g transform="translate(${x} ${y})"><title>${esc(w.name)} · ${esc(w.reason)}</title><circle r="6" fill="${colors[w.level]}" stroke="white" stroke-width="1.5"/>${ws.length<=15?`<text y="-8" font-size="10" text-anchor="middle">${esc(w.id)}</text>`:''}</g>`}).join('')}</svg>`;
  }
  const arr=x=>Array.isArray(x)?x.join(' · '):x||'';
  const doFor=w=>w.ll&&Engine.doNear(...Sweref.toSweref(...w.ll))?.name;
  const table=(head,rows)=>`<div class="wx-table"><table><thead><tr>${head.map(h=>`<th>${h}</th>`).join('')}</tr></thead><tbody>${rows.map(r=>`<tr>${r.map(v=>`<td>${v}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
  const temp=t=>valid(t)?fmt(Math.round(t*10)/10,'°'):'–';
  function forecastRows(j,now){
    return (j.timeSeries||j.timeseries||[]).filter(r=>Date.parse(r.time)>=now&&Date.parse(r.time)<=now+86400000)
      .filter((_,i)=>i%3===0).map(r=>[time(r.time),temp(r.data?.air_temperature),valid(r.data?.wind_speed,0,100)?fmt(r.data.wind_speed,' m/s'):'–']);
  }
  // ---------- Läget nu och framåt (Claude) ----------
  // SMHI:s punktprognos för luft och nederbörd vid varje VViS-station. Vägytan framåt uppskattas som mätt vägyta
  // plus SMHI:s ändring i lufttemperatur. Trafikverket har ingen öppen prognos för vägytan, så det är en uppskattning.
  const SMHI_PARAM='air_temperature,wind_speed,relative_humidity,precipitation_amount_mean,precipitation_amount_max,probability_of_precipitation,precipitation_frozen_part,predominant_precipitation_type_at_surface';
  const PTYP={1:'Regn',3:'Underkylt regn',5:'Snö',6:'Blötsnö',7:'Snöblandat regn',8:'Iskorn',9:'Kornsnö',10:'Hagel',11:'Duggregn',12:'Underkylt duggregn'};
  const fcCache=new Map();
  function fcFetch(w){
    const [y,x]=w.ll, k=y.toFixed(2)+','+x.toFixed(2), hit=fcCache.get(k);
    if(hit&&Date.now()-hit.at<1200000)return hit.p;
    const p=fetch(`https://opendata-download-metfcst.smhi.se/api/category/snow1g/version/1/geotype/point/lon/${x.toFixed(5)}/lat/${y.toFixed(5)}/data.json?timeseries=84&parameters=${SMHI_PARAM}`,{signal:AbortSignal.timeout(14000)})
      .then(r=>{if(!r.ok)throw Error('SMHI '+r.status);return r.json()});
    fcCache.set(k,{at:Date.now(),p});
    p.catch(()=>fcCache.delete(k));
    return p;
  }
  async function fcAll(ws,onDone){
    const res=new Map(),queue=[...ws];
    const work=async()=>{while(queue.length){const w=queue.shift();try{res.set(w.id,await fcFetch(w))}catch{res.set(w.id,null)}}};
    await Promise.all(Array.from({length:Math.min(6,ws.length)},work));
    onDone(res);
  }
  const num=v=>Number.isFinite(v)&&v!==9999?v:null;
  function dewPoint(t,rh){
    if(num(t)==null||!(rh>0&&rh<=100))return null;
    const a=17.62,b=243.12,g2=Math.log(rh/100)+a*t/(b+t);
    return b*g2/(a-g2);
  }
  // Högsta indikation för en station i tidsfönstret (from, to] enligt samma regler som för mätningen nu
  function riskAhead(w,j,from,to){
    const rows=(j?.timeSeries||j?.timeseries||[]).filter(r=>{const t=Date.parse(r.time);return t>from&&t<=to});
    if(!rows.length)return {level:0,reason:'Prognos saknas',est:null,typ:null};
    const surf=num(w.t)!=null&&valid(w.t)&&num(w.air)!=null&&valid(w.air);
    let best={level:-1},estMin=null,estMax=null,typ=null,mm=0;
    for(const r of rows){
      const d=r.data||{},air=num(d.air_temperature);
      if(air==null)continue;
      const est=Math.max(-40,Math.min(40,surf?w.t+(air-w.air):air)),dew=dewPoint(air,num(d.relative_humidity));
      estMin=estMin==null?est:Math.min(estMin,est);estMax=estMax==null?est:Math.max(estMax,est);
      const code=num(d.predominant_precipitation_type_at_surface),p=num(d.precipitation_amount_mean)||0,wet=p>=0.1&&code!==0;
      if(wet){mm+=p;if(!typ||code===3||code===12)typ=PTYP[code]||'Nederbörd'}
      let x;
      if(wet&&(code===3||code===12))x=[3,'Underkyld nederbörd väntas'];
      else if(wet&&est<=0)x=[3,'Nederbörd på kall vägyta'];
      else if(dew!=null&&est<0&&est<=dew)x=[3,'Frost på vägytan möjlig'];
      else if(wet&&est<=1)x=[2,'Nederbörd nära fryspunkten'];
      else if(dew!=null&&est<=1&&est-dew<=1)x=[2,'Nära frostutfällning'];
      else x=[1,'Inget av villkoren väntas'];
      if(x[0]>best.level)best={level:x[0],reason:x[1],time:r.time};
    }
    if(best.level<0)return {level:0,reason:'Prognos saknas',est:null,typ:null};
    return {...best,est:[estMin,estMax],typ,mm,basis:surf?'vägyta':'luft'};
  }
  const span=(a,b)=>a==null?'–':Math.abs(a-b)<0.05?temp(a):`${temp(a)} till ${temp(b)}`;
  function framKort(rubrik,tid,poster,nu){
    const ok=poster.filter(x=>x.level>0),max=ok.reduce((m,x)=>Math.max(m,x.level),0);
    const c=[3,2,1].map(i=>ok.filter(x=>x.level===i).length);
    const ests=ok.flatMap(x=>x.est||[]).filter(v=>v!=null);
    const blot=poster.filter(x=>x.typ),typer=[...new Set(blot.map(x=>x.typ))];
    // Rubriken är högsta nivån. Siffrorna under är antal stationer per nivå, ingen skala.
    const head=!ok.length?'Okänt':['','Ingen träff','Förhöjd risk','Hög risk'][max];
    const sub=!ok.length?(nu?'Inga färska mätningar':'Prognos saknas'):`${c[3-max]} av ${poster.length} stationer`;
    const neder=!ok.length?'–':blot.length?`${typer.slice(0,2).map((x,i)=>i?x.toLowerCase():x).join(', ')} vid ${blot.length} st`:'Ingen';
    return `<div class="wx-kort" style="--wx:${colors[max]}"><div class="wx-kort-h"><b>${rubrik}</b><small>${tid}</small></div>
      <div class="wx-kort-risk" style="color:${colors[max]}">${head}</div><small class="wx-kort-sub">${sub}</small>
      <dl><dt>${nu?'Vägyta':'Vägyta ca'}</dt><dd>${ests.length?span(Math.min(...ests),Math.max(...ests)):'–'}</dd><dt>Nederbörd</dt><dd>${esc(neder)}</dd></dl></div>`;
  }
  function framHtml(ws,fc,now){
    const nu=ws.map(w=>({level:w.level,reason:w.reason,est:valid(w.t)?[w.t,w.t]:null,typ:w.level>0&&!['no','none',''].includes(String(w.rain??'').toLowerCase())&&w.rain?(({rain:'Regn',snow:'Snö',drizzle:'Duggregn',sleet:'Snöblandat',freezingRain:'Underkylt regn',freezingDrizzle:'Underkylt duggregn'})[w.rain]||'Nederbörd'):null}));
    const hh=t=>new Date(t).toLocaleTimeString('sv-SE',{timeZone:'Europe/Stockholm',hour:'2-digit',minute:'2-digit'});
    const step=[[now,now+3*3600000],[now+3*3600000,now+6*3600000]];
    const ahead=fc?step.map(([a,b])=>ws.map(w=>riskAhead(w,fc.get(w.id),a,b))):null;
    const kort=framKort('Nu',`kl. ${hh(now)}`,nu,true)+(ahead?framKort('+3 tim',`till ${hh(step[0][1])}`,ahead[0])+framKort('+6 tim',`till ${hh(step[1][1])}`,ahead[1]):
      [['+3 tim',step[0][1]],['+6 tim',step[1][1]]].map(([r,t])=>`<div class="wx-kort wx-vantar"><div class="wx-kort-h"><b>${r}</b><small>till ${hh(t)}</small></div><small>Hämtar SMHI:s prognos …</small></div>`).join(''));
    // Att uppmärksamma: stationer med hög eller förhöjd indikation nu eller framåt
    const lista=[];
    ws.forEach((w,i)=>{
      const steg=[[w.level,w.reason,'nu']].concat(ahead?ahead.map((a,k)=>[a[i].level,a[i].reason,k?'om 3–6 tim':'närmaste 3 tim']):[]);
      const top=steg.filter(x=>x[0]>=2).sort((a,b)=>b[0]-a[0])[0];
      if(top)lista.push({w,level:top[0],text:`${labels[top[0]]} ${top[2]} · ${top[1].replace(/^./,m=>m.toLowerCase())}`,forst:steg.indexOf(top)});
    });
    lista.sort((a,b)=>b.level-a.level||a.forst-b.forst||String(a.w.name).localeCompare(String(b.w.name),'sv'));
    const fel=fc&&ws.filter(w=>!fc.get(w.id)).length;
    return `<h3>Läget nu och framåt</h3><div class="wx-fram">${kort}</div>
      ${lista.length?`<div class="wx-uppm"><b>Att uppmärksamma</b>${lista.slice(0,6).map(x=>`<div><i style="background:${colors[x.level]}"></i><span><b>${esc(x.w.name)}</b> · ${esc(x.text)}</span></div>`).join('')}${lista.length>6?`<small>och ${lista.length-6} till i tabellen nedan</small>`:''}</div>`:''}
      ${fel?`<small class="bp-bad">SMHI:s prognos saknas för ${fel} av ${ws.length} stationer.</small>`:''}
      <small>Vad hög och förhöjd risk innebär står sist i rapporten. +3 och +6 tim är beräknade, eftersom Trafikverket inte har någon öppen prognos för vägytan.</small>`;
  }
  // ---------- Kommande 5 dygn med sannolikhet (Claude, steg 1) ----------
  // Sannolikheten räknas per timme: P(vägyta ≤ 0 °C) från en normalfördelning runt den uppskattade vägytan,
  // gånger SMHI:s sannolikhet för nederbörd, eller sannolikheten för frost. Spridningen växer med tiden
  // (antagande tills BAS har mätt sina egna fel i steg 2). Dygnets sannolikhet = högsta timmen, områdets = högsta stationen.
  const SIGMA=h=>Math.min(4,1.2+0.03*Math.max(0,h));
  function phi(z){const t=1/(1+0.2316419*Math.abs(z)),d=0.3989423*Math.exp(-z*z/2),q=d*t*(0.3193815+t*(-0.3565638+t*(1.781478+t*(-1.821256+t*1.330274))));return z>0?1-q:q}
  const dagKey=t=>new Date(t).toLocaleDateString('sv-SE',{timeZone:'Europe/Stockholm'});
  const timmeSv=t=>+new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Stockholm',hour:'2-digit',hourCycle:'h23'}).format(new Date(t));
  // kal = stationens inlärda skillnad vägyta–luft per timme på dygnet (från Vinter.gs), annars 0
  function dygn(w,j,now,kal){
    const rows=(j?.timeSeries||j?.timeseries||[]).map(r=>({t:Date.parse(r.time),d:r.data||{}})).filter(r=>Number.isFinite(r.t)).sort((a,b)=>a.t-b.t);
    const surf=num(w.t)!=null&&valid(w.t)&&num(w.air)!=null&&valid(w.air),off0=surf?w.t-w.air:0;
    const out=new Map();let prev=null;
    for(const r of rows){
      const dt=prev==null?1:Math.max(1,Math.min(6,(r.t-prev)/3600000));prev=r.t;
      if(r.t<=now)continue;
      const d=r.d,air=num(d.air_temperature);if(air==null)continue;
      const h=(r.t-now)/3600000,kk=Math.exp(-h/12),hod=timmeSv(r.t),est=air+off0*kk+(1-kk)*(kal&&kal[hod]!=null?kal[hod]:0),sd=SIGMA(h);
      const code=num(d.predominant_precipitation_type_at_surface),pop=Math.max(0,Math.min(1,(num(d.probability_of_precipitation)??0)/100));
      const rate=num(d.precipitation_amount_mean)||0,frozen=Math.max(0,Math.min(1,(num(d.precipitation_frozen_part)??-9)/100));
      const dew=dewPoint(air,num(d.relative_humidity));
      const pCold=phi((0-est)/sd),pFz=code===3||code===12?pop:0,pWet=pop*pCold;
      // Frost: vägytan under 0 °C och under daggpunkten. Felet i skillnaden yta–daggpunkt är mindre än i själva temperaturen.
      const pFrost=dew!=null?phi((0-est)/sd)*phi((dew-est)/Math.min(2,0.8+0.01*h))*(1-pop):0;
      const p=Math.max(pFz,pWet,pFrost);
      const k=dagKey(r.t),x=out.get(k)||{p:0,orsak:'',estMin:null,estMax:null,mm:0,snoCm:0,popMax:0,typ:null,timmar:0};
      if(p>x.p){x.p=p;x.orsak=pFz>=pWet&&pFz>=pFrost?'underkyld nederbörd':pWet>=pFrost?'nederbörd på kall vägyta':'frost'}
      x.estMin=x.estMin==null?est:Math.min(x.estMin,est);x.estMax=x.estMax==null?est:Math.max(x.estMax,est);
      const mm=rate*dt;x.mm+=mm;x.snoCm+=mm*(code===5||code===6||code===7||code===8||code===9?Math.max(frozen,code===5?0.9:0.5):frozen);
      x.popMax=Math.max(x.popMax,pop);if(rate>=0.1&&code&&(!x.typ||code===3||code===12))x.typ=PTYP[code]||'Nederbörd';
      x.timmar+=dt;out.set(k,x);
    }
    return out;
  }
  const NIV=[[0.6,3,'Trolig halka'],[0.3,2,'Möjlig halka'],[0,1,'Liten risk']];
  function dygnHtml(ws,fc,now,prog){return dygnData(ws,fc,now,prog).html}
  function dygnData(ws,fc,now,prog){
    if(!fc)return {rader:[],kontroll:[],html:`<h3>Kommande 5 dygn</h3><small>Hämtar SMHI:s prognos …</small>`};
    const kalib=prog?.kalib||{},verif=Array.isArray(prog?.verif)?prog.verif:[];
    const per=ws.map(w=>({w,m:dygn(w,fc.get(w.id),now,kalib[w.id])})).filter(x=>x.m.size);
    if(!per.length)return {rader:[],kontroll:[],html:`<h3>Kommande 5 dygn</h3><small>SMHI:s prognos saknas för stationerna i urvalet.</small>`};
    let dagar=[...new Set(per.flatMap(x=>[...x.m.keys()]))].sort();
    const idag=dagKey(now);
    if(dagar[0]===idag&&(per[0].m.get(idag)?.timmar||0)<6)dagar=dagar.slice(1);
    dagar=dagar.slice(0,5);
    const namn=k=>{const diff=Math.round((Date.parse(k)-Date.parse(idag))/864e5);if(diff===0)return 'Idag';if(diff===1)return 'I morgon';
      return new Date(k+'T12:00:00Z').toLocaleDateString('sv-SE',{weekday:'long',timeZone:'UTC'}).replace(/^./,m=>m.toUpperCase())};
    const pct=p=>Math.round(p*100);
    const rader=dagar.map(k=>{
      const st=per.map(x=>({w:x.w,d:x.m.get(k)})).filter(x=>x.d);
      if(!st.length)return '';
      const max=st.reduce((a,b)=>b.d.p>a.d.p?b:a),p=max.d.p,niv=NIV.find(n=>p>=n[0]);
      const ests=st.flatMap(x=>[x.d.estMin,x.d.estMax]).filter(v=>v!=null);
      const sno=Math.max(...st.map(x=>x.d.snoCm)),regn=Math.max(...st.map(x=>x.d.mm-x.d.snoCm)),popMax=Math.max(...st.map(x=>x.d.popMax));
      const hal=st.filter(x=>x.d.p>=0.5).length;
      const lead=Math.round((Date.parse(k)-Date.parse(idag))/864e5),v=verif.find(x=>x.lead===lead);
      const sak=v&&v.n>=20&&v.traff!=null?`Säkerhet ${v.traff} %`:p>=0.85||p<=0.15?'Säker':p>=0.7||p<=0.3?'Ganska säker':'Osäker';
      const neder=sno>=0.5?`Snö ca ${fmt(Math.max(1,Math.round(sno)))} cm`:regn>=0.5?`Regn ca ${fmt(Math.round(regn))} mm`:popMax>=0.3?'Lite nederbörd möjlig':'Uppehåll';
      const snoR=Math.round(sno),tips=snoR>=3?'Snöfall · bra dag att kontrollera plogning':p>=0.6?'Trolig halka · bra dag att kontrollera halkbekämpning':p>=0.3?'Möjlig halka · håll koll':'Lugnt';
      return {k,html:`<div class="wx-dag" style="--wx:${colors[niv[1]]}"><div class="wx-dag-n"><b>${esc(namn(k))}</b><small>${esc(String(+k.slice(8))+'/'+String(+k.slice(5,7)))}</small></div>
        <div class="wx-dag-p" style="color:${colors[niv[1]]}"><b>${pct(p)} %</b><small>${niv[2]}</small></div>
        <div class="wx-dag-i"><span>${esc(neder)} · vägyta ca ${span(Math.min(...ests),Math.max(...ests))}</span><small>${hal?`${hal} av ${st.length} stationer över 50 %`:`Högst vid ${esc(max.w.name)}`}${p>=0.3?' · '+esc(max.d.orsak):''} · ${sak}</small><small class="wx-dag-t">${esc(tips)}</small></div></div>`,
        p,sno:snoR,namn:namn(k),niv:niv[1]};
    }).filter(Boolean);
    const kontroll=rader.filter(r=>r.sno>=3||r.p>=0.6).sort((a,b)=>b.p-a.p);
    return {rader,kontroll,html:`<h3>Kommande 5 dygn</h3>${kontroll.length?`<div class="wx-uppm"><b>Förslag på kontrolldagar</b>${kontroll.map(r=>`<div><i style="background:${colors[r.p>=0.6?3:2]}"></i><span><b>${esc(r.namn)}</b> · ${r.sno>=3?`snö ca ${fmt(r.sno)} cm`:`halka ${pct(r.p)} %`}</span></div>`).join('')}</div>`:''}
      <div class="wx-dagar">${rader.map(r=>r.html).join('')}</div>
      <small>Procenten och kontrolldagarna förklaras sist i rapporten.</small>
      <small>${kontrollText(verif,prog)}</small>`};
  }
  // ---------- Sammanfattning överst: det en projektledare vill veta först ----------
  function sammanfattning(ws,fc,now,prog){
    const n=ws.length,hog=ws.filter(w=>w.level===3).length,forh=ws.filter(w=>w.level===2).length;
    const nu=hog?`hög risk på ${hog} av ${n} stationer`:forh?`förhöjd risk på ${forh} av ${n} stationer`:ws.some(w=>w.level===1)?'ingen station har hög eller förhöjd risk':'mätningar saknas';
    const rad=[`<b>Nu:</b> ${nu}.`];
    if(!fc)rad.push('<b>Kommande dygn:</b> hämtar SMHI:s prognos …');
    else{
      const d=dygnData(ws,fc,now,prog),lista=a=>a.length>1?a.slice(0,-1).join(', ')+' och '+a[a.length-1]:a[0];
      const trolig=d.rader.filter(r=>r.p>=0.6).map(r=>r.namn.toLowerCase());
      rad.push(trolig.length?`<b>Trolig halka:</b> ${esc(lista(trolig))}.`:`<b>Kommande 5 dygn:</b> ingen trolig halka.`);
      if(d.kontroll.length)rad.push(`<b>Kontrolldagar:</b> ${esc(lista(d.kontroll.map(r=>`${r.namn.toLowerCase()} (${r.sno>=3?`snö ca ${r.sno} cm`:`halka ${Math.round(r.p*100)} %`})`)))}.`);
    }
    return `<div class="wx-sum">${rad.map(r=>`<div>${r}</div>`).join('')}</div>`;
  }
  function kontrollText(verif,prog){
    const ok=verif.filter(v=>v.n>=20&&v.traff!=null);
    if(!prog)return 'Säkerhet i procent visas när Vinter.gs är installerad och har jämfört BAS prognoser med VViS i några dygn.';
    if(!ok.length)return `BAS sparar sina prognoser sedan ${prog.sedan?esc(prog.sedan):'i dag'} och jämför dem med VViS. Säkerheten i procent visas när minst 20 stationsdygn per prognosdygn är kontrollerade.`;
    const fel=ok.find(v=>v.lead===1)||ok[0];
    return `Säkerhet = andelen stationsdygn där BAS bedömning (över eller under 50 %) stämde med VViS de senaste 14 dygnen: ${ok.map(v=>`${v.lead===0?'idag':v.lead===1?'i morgon':'dygn '+(v.lead+1)} ${v.traff} % (${v.n})`).join(', ')}. Lägsta vägytan har i snitt slagit fel med ${fmt(fel.fel)} °C ${fel.lead===1?'för i morgon':'för dygn '+(fel.lead+1)}.`;
  }
  // ---------- Så bedöms halkrisken (förklaring för läsaren) ----------
  function forklaring(){
    const niva=(i,rubrik,rader)=>`<div class="wx-niva" style="--wx:${colors[i]}"><b style="color:${colors[i]}">${rubrik}</b><ul>${rader.map(r=>`<li>${r}</li>`).join('')}</ul></div>`;
    return `<h3>Så bedöms halkrisken</h3>
      <p class="wx-forkl-ingress">BAS jämför vägytans temperatur med nederbörd och daggpunkt. Det räcker att ett av villkoren gäller.</p>
      ${niva(3,'Hög risk',['Underkylt regn eller duggregn, vilken temperatur vägytan än har.','Regn, duggregn, snöblandat eller snö, och vägytan är 0 °C eller kallare.','Vägytan är under 0 °C och lika kall som daggpunkten eller kallare. Då bildas frost eller rimfrost på vägen.'])}
      ${niva(2,'Förhöjd risk',['Nederbörd, och vägytan är mellan 0 och +1 °C.','Vägytan är högst +1 °C och högst 1 grad varmare än daggpunkten. Det är nära att frost bildas.'])}
      ${niva(1,'Ingen träff',['Inget av villkoren ovan gäller. Det betyder inte att vägen är halkfri: is, snömodd och kvarliggande väta syns inte i mätningen.'])}
      ${niva(0,'Okänt',['Mätningen är äldre än 30 minuter, eller vägyta eller daggpunkt saknas.'])}
      <dl class="wx-ord">
        <dt>Siffrorna i rutorna</dt><dd>Varje station bedöms för sig. Rubriken är den högsta nivån någon station har, och under står hur många stationer som har den nivån. ”Hög risk, 8 av 10 stationer” betyder att 8 stationer uppfyller villkoren för hög risk. Det är inget medelvärde och ingen skala.</dd>
        <dt>Daggpunkt</dt><dd>Den temperatur där luftens fukt fälls ut. Är vägytan kallare än daggpunkten blir den fuktig, och under 0 °C blir fukten frost.</dd>
        <dt>Nu</dt><dd>Senaste mätningen från Trafikverkets VViS-stationer, högst 30 minuter gammal.</dd>
        <dt>+3 och +6 tim</dt><dd>Samma regler, men på en beräknad vägyta: mätt vägyta plus SMHI:s ändring i lufttemperatur, och SMHI:s prognos för nederbörd (minst 0,1 mm per timme) och fukt.</dd>
        <dt>Procent per dygn</dt><dd>Sannolikheten att villkoren för hög risk inträffar någon gång under dygnet, vid den station där risken är störst. Från 60 % står det Trolig halka, 30–59 % Möjlig halka och under 30 % Liten risk. Osäkerheten i den beräknade vägytan räknas in: cirka ±1,5 °C de första timmarna och upp till ±4 °C dygn 5.</dd>
        <dt>Säkerhet</dt><dd>Andelen dygn de senaste 14 dygnen där BAS bedömning (över eller under 50 %) stämde med vad VViS sedan mätte.</dd>
        <dt>Kontrolldag</dt><dd>Ett dygn med trolig halka (minst 60 %) eller minst 3 cm snö. Snö räknas som 1 cm per mm nederbörd.</dd>
      </dl>
      <small>Saltning och vägens friktion ingår inte. Bedömningen är ett stöd för planering och ersätter inte kontroll på plats.</small>`;
  }
  function framStil(){
    if(document.getElementById('wx-fram-css'))return;
    const st=document.createElement('style');st.id='wx-fram-css';
    st.textContent=`.wx-fram{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px;margin:0 0 10px}
.wx-kort{border:1px solid #dfe7ea;border-top:5px solid var(--wx,#647483);border-radius:12px;padding:9px 10px;background:#fff;min-width:0}
.wx-kort-h{display:flex;flex-direction:column;gap:1px;text-transform:uppercase;font-size:12px;letter-spacing:.03em}
.wx-kort-h small{text-transform:none;letter-spacing:0;color:#5b6b78}
.wx-kort-risk{font-size:19px;font-weight:700;margin:6px 0 0;line-height:1.15}
.wx-kort-sub{display:block;color:#5b6b78;font-size:12px;min-height:15px}
.wx-kort dl{margin:8px 0 0;display:grid;grid-template-columns:1fr;gap:1px;font-size:13px}
.wx-kort dt{color:#5b6b78;font-size:11px;text-transform:uppercase;letter-spacing:.03em;margin-top:4px}
.wx-kort dd{margin:0;font-weight:600;font-variant-numeric:tabular-nums;overflow-wrap:anywhere}
.wx-vantar{opacity:.7;border-top-color:#c7d2da}
.wx-sum{background:#123452;color:#fff;border-radius:14px;padding:12px 14px;margin:8px 0 12px;font-size:15px;line-height:1.45}
.wx-sum b{color:#cfe3f3}
@media print{.wx-print .wx-sum{background:#123452!important;color:#fff!important;break-inside:avoid}}
.wx-forkl-ingress{margin:0 0 8px;font-size:14px}
.wx-niva{border-left:5px solid var(--wx);background:#f7fafb;border-radius:10px;padding:8px 12px;margin:0 0 6px}
.wx-niva b{font-size:15px}.wx-niva ul{margin:4px 0 0;padding-left:18px;font-size:14px}.wx-niva li{margin:2px 0}
.wx-ord{margin:10px 0 6px;font-size:14px}.wx-ord dt{font-weight:700;margin-top:8px}.wx-ord dd{margin:2px 0 0}
.wx-uppm{background:#f4f8f9;border-radius:12px;padding:10px 12px;margin:0 0 8px;font-size:14px}
.wx-uppm>b{display:block;margin-bottom:6px}
.wx-uppm div{display:flex;gap:8px;align-items:flex-start;padding:3px 0}
.wx-uppm i{flex:none;width:10px;height:10px;border-radius:50%;margin-top:5px}
.wx-dagar{display:grid;gap:6px;margin:0 0 8px}
.wx-dag{display:grid;grid-template-columns:1fr auto;gap:4px 10px;align-items:center;border:1px solid #dfe7ea;border-left:5px solid var(--wx,#647483);border-radius:12px;padding:9px 12px;background:#fff}
.wx-dag-n b{font-size:16px}.wx-dag-n small{color:#5b6b78;font-size:13px;margin-left:6px}
.wx-dag-p{display:flex;align-items:baseline;gap:7px;justify-content:flex-end}
.wx-dag-p b{font-size:22px;line-height:1.05;font-variant-numeric:tabular-nums}.wx-dag-p small{font-size:12px;font-weight:600}
.wx-dag-i{grid-column:1/-1}.wx-dag-i span{display:block;font-size:14px;font-weight:600}.wx-dag-i small{display:block;color:#5b6b78;font-size:12px}
.wx-dag-t{color:#123452!important;margin-top:2px}
@media (min-width:700px){.wx-dag{grid-template-columns:150px 150px 1fr}.wx-dag-p{justify-content:flex-start}.wx-dag-i{grid-column:auto}}
@media (max-width:360px){.wx-fram{grid-template-columns:1fr}}
@media print{.wx-print .wx-niva,.wx-print .wx-ord dd{break-inside:avoid}.wx-print .wx-dag{break-inside:avoid}.wx-print .wx-fram{grid-template-columns:repeat(3,1fr)}.wx-print .wx-kort,.wx-print .wx-uppm{break-inside:avoid}.wx-print .wx-kort-risk{font-size:14pt}}`;
    document.head.append(st);
  }
  async function forecast(w,target){
    if(!w)return;
    target.textContent='Hämtar SMHI:s luftprognos …';
    try{
      const j=await fcFetch(w),rows=forecastRows(j,Date.now());
      if(!rows.length||rows.every(r=>r[1]==='–'))throw Error();
      target.innerHTML=`<small>SMHI · prognos vid ${esc(w.name)} · referenstid ${time(j.referenceTime)}. Avser luft, inte vägyta.</small>`+table(['Tid','Luft','Vind'],rows);
    }catch{target.textContent='SMHI:s punktprognos kunde inte hämtas.'}
  }
  function open(area){
    const d=dialog('Vinterrapport','Värmland · på begäran',`<div class="bd-scroll">
      <div class="bp-actions wx-tools"><label>Stationer<select><option value="alla">Hela Värmland</option>${Engine.DO_LIST().map(n=>`<option>${esc(n)}</option>`).join('')}</select></label>
      <button data-load>Hämta igen</button><button class="bd-go" data-print disabled>Skriv ut / PDF</button></div>
      <div role="status"></div><article></article></div>`);
    d.classList.add('bp-dialog','wx-dialog');
    const $=s=>d.querySelector(s),select=$('select'),out=$('article'),status=$('[role=status]'),print=$('[data-print]');
    select.value=area||'alla';
    let j,drawNr=0;
    framStil();
    function draw(){
      if(!j)return;
      const area=select.value,all=area==='alla',now=Date.now();
      const ws=j.stations.filter(w=>all||doFor(w)===area).map(w=>{
        const [level,reason]=risk(w,now);return {...w,level,reason};
      }).sort((a,b)=>b.level-a.level||String(a.name).localeCompare(String(b.name),'sv'));
      const allaKameror=ws.filter(w=>/^https:\/\/api\.trafikinfo\.trafikverket\.se\//.test(w.photo));
      const riskKameror=allaKameror.filter(w=>w.level>=2),cameras=(riskKameror.length?riskKameror:allaKameror).slice(0,6);
      const badge=i=>`<b style="color:${colors[i]}">${labels[i]}</b>`;
      const title=all?'Värmlands län':esc(area)+' Värmland';
      const nearby=j.frost.filter(f=>Engine.iVarmland(...f.ll));
      const iOmr=x=>all||!x.ll||doFor(x)===area;
      const lines=(items,road)=>items.filter(iOmr).map(x=>`<div class="wx-line"><b>${esc(arr(x.road))} ${esc(x.name)}</b> · ${esc(arr(x.text))} ${esc(arr(x.info))}<small>${road?'Uppdaterad':'Start'} ${time(x.time)}${x.end?' · slut '+time(x.end):''}</small></div>`).join('')||'<p>Inga uppgifter.</p>';
      const var_=all?'länet':'driftområdet';
      out.innerHTML=`<h2>${title} · vinterläge</h2><small>Hämtat ${time(j.at)} · svensk tid · Trafikverket och SMHI</small>
        ${j.errors.length?`<p class="bp-bad">Underlag saknas från ${esc(j.errors.join(', '))}</p>`:''}
        <section data-sum>${sammanfattning(ws,null,now,j.prognos)}</section>
        <section data-fram>${framHtml(ws,null,now)}</section>
        <section data-dygn>${dygnHtml(ws,null,now,j.prognos)}</section>
        <section class="wx-grid">${overview(ws)}<div><h3>Var stationerna ligger</h3>
        ${[3,2,1,0].map(i=>`<p>${badge(i)} · ${ws.filter(w=>w.level===i).length}</p>`).join('')}
        <small>${all?'':'Stationer vars närmaste väg ligger i driftområdet. '}${ws.length} VViS-stationer.</small></div></section>
        <section><h3>Kameror${riskKameror.length?' vid stationer med risk':''} · ${cameras.length} av ${allaKameror.length}</h3><div class="wx-photos">${cameras.map(w=>`<figure><figcaption>${esc(w.name)} · ${badge(w.level)}<small>Bildtid ${time(w.photoTime)} ${!(now-Date.parse(w.photoTime)<1800000)?'· kontrollera ålder':''}</small></figcaption><a target="_blank" rel="noopener noreferrer" href="${esc(w.photo)}"><img alt="Öppna kameran" referrerpolicy="no-referrer" src="${esc(w.photo)}"></a></figure>`).join('')}</div>${!cameras.length?'Inga kameror i urvalet.':''}</section>
        <section><h3>Rapporterat väglag · ${var_}</h3>${lines(j.roads,true)}</section>
        <section><h3>Trafikhändelser och planerade arbeten · ${var_}</h3>${lines(j.events,false)}</section>
        <section><h3>Mätningar per station · °C</h3>${ws.length?table(['Station','Mätt','Vägyta','Luft','Dagg','Nederbörd','Risk'],ws.map(w=>[
          esc(w.id+' '+w.name),time(w.time),temp(w.t),temp(w.air),temp(w.dew),esc(({no:'Ingen',rain:'Regn',snow:'Snö',drizzle:'Duggregn',sleet:'Snöblandat',freezingRain:'Underkylt regn',freezingDrizzle:'Underkylt duggregn'})[w.rain]||w.rain||'–'),badge(w.level)+`<small>${esc(w.reason)}</small>`])):'Inga mätstationer i urvalet.'}</section>
        <section><h3>Tjälmätare · Värmlands län</h3><small>Uppmätt marktemperatur per djup. Ingen beräkning av tjälgräns.</small>
        ${nearby.map(f=>`<div class="wx-line"><b>${esc(f.name)}</b> · ${time(f.time)}<div class="wx-depth">${f.profile.filter(([z])=>Number.isFinite(z)).map(([z,v])=>`<span>${fmt(z)} cm<b style="color:${valid(v)&&v<0?'#0068a9':'#654520'}">${temp(v)}</b></span>`).join('')}</div></div>`).join('')||'Inga mätare med koordinater i länet.'}</section>
        <section class="wx-forkl">${forklaring()}</section>
        <small>Underlag från Trafikverket (VViS, väglag, trafikhändelser) och SMHI (prognos). Kontrollera mättiderna. Rapporten är ett ögonblicksfoto.</small>`;
      const nr=++drawNr,fram=$('[data-fram]'),dyg=$('[data-dygn]'),sum=$('[data-sum]');
      if(ws.length)fcAll(ws,fc=>{if(nr!==drawNr||!fram.isConnected)return;fram.innerHTML=framHtml(ws,fc,now);dyg.innerHTML=dygnHtml(ws,fc,now,j.prognos);sum.innerHTML=sammanfattning(ws,fc,now,j.prognos)});
      print.disabled=false;
    }
    select.onchange=draw;
    const load=$('[data-load]');
    load.onclick=async()=>{
      load.disabled=print.disabled=true;out.innerHTML='';j=null;status.textContent='Hämtar vinterläget från Trafikverket …';
      try{
        const data=await Ark.get('vinter');
        if(!Array.isArray(data.stations))throw Error('Vinterrapport saknas på ansluten server.');
        if(!d.open)return;
        j=data;status.textContent='';draw();
      }catch(e){status.textContent=e.message+' Prova att hämta igen.'}finally{load.disabled=false}
    };
    print.onclick=()=>{
      if(Date.now()-Date.parse(j.at)>600000){status.textContent='Hämta rapporten på nytt före utskrift.';return}
      const copy=out.cloneNode(true);copy.className='wx-print';
      copy.querySelectorAll('label').forEach(l=>l.remove());
      document.body.append(copy);document.body.classList.add('wx-printing');
      const cleanup=()=>{copy.remove();document.body.classList.remove('wx-printing')};
      window.addEventListener('afterprint',cleanup,{once:true});d.addEventListener('close',cleanup,{once:true});window.print();
    };
    load.click();
  }
  g.BasWinter={open,risk,forecastRows,riskAhead,dewPoint,framHtml,dygn,dygnHtml,dygnData,sammanfattning,phi,timmeSv,forklaring};
})(window);
