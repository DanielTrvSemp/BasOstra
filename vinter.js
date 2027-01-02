// En rapport på begäran. Ingen bakgrundshämtning eller automatisk åtgärdsrekommendation.
(function(g) {
  'use strict';
  const {esc,fmt,dialog}=BasData;
  const colors=['#647483','#155a88','#ac5e00','#ab2836'];
  const labels=['Okänt','Låg','Förhöjd','Hög'];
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
    ws=ws.filter(w=>Array.isArray(w.ll)&&w.ll.every(Number.isFinite));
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
  const SMHI_PARAM='air_temperature,wind_speed,wind_speed_of_gust,wind_from_direction,cloud_area_fraction,relative_humidity,precipitation_amount_mean,precipitation_amount_max,probability_of_precipitation,precipitation_frozen_part,predominant_precipitation_type_at_surface';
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
    let best={level:-1},estMin=null,estMax=null,typer=[],mm=0;
    for(const r of rows){
      const d=r.data||{},air=num(d.air_temperature);
      if(air==null)continue;
      const est=Math.max(-40,Math.min(40,surf?w.t+(air-w.air):air)),dew=dewPoint(air,num(d.relative_humidity));
      estMin=estMin==null?est:Math.min(estMin,est);estMax=estMax==null?est:Math.max(estMax,est);
      const code=num(d.predominant_precipitation_type_at_surface),p=num(d.precipitation_amount_mean)||0,wet=p>=0.1&&code!==0;
      if(wet){mm+=p;const t=PTYP[code]||'Nederbörd';if(!typer.includes(t))typer.push(t)}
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
    // Typen i fönstret: underkyld först, annars i den ordning den kommer (”Duggregn, sedan snö”)
    const fz=typer.find(t=>/^Underkyl/.test(t)),typ=fz||(typer.length?typer.slice(0,2).map((t,i)=>i?t.toLowerCase():t).join(', sedan '):null);
    return {...best,est:[estMin,estMax],typ,mm,basis:surf?'vägyta':'luft'};
  }
  const span=(a,b)=>a==null?'–':Math.abs(a-b)<0.05?temp(a):`${temp(a)} till ${temp(b)}`;
  function framKort(rubrik,tid,poster,nu){
    const ok=poster.filter(x=>x.level>0),max=ok.reduce((m,x)=>Math.max(m,x.level),0);
    const c=[3,2,1].map(i=>ok.filter(x=>x.level===i).length);
    const ests=ok.flatMap(x=>x.est||[]).filter(v=>v!=null);
    const blot=poster.filter(x=>x.typ),typer=[...new Set(blot.map(x=>x.typ))];
    // Rubriken är högsta nivån. Siffrorna under är antal stationer per nivå, ingen skala.
    const head=!ok.length?'Okänt':['','Låg risk','Förhöjd risk','Hög risk'][max];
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
    const ahead=fc||!ws.length?step.map(([a,b])=>ws.map(w=>riskAhead(w,fc.get(w.id),a,b))):null;
    const kort=framKort('Nu',`kl. ${hh(now)}`,nu,true)+(ahead?framKort('+3 tim',`till ${hh(step[0][1])}`,ahead[0])+framKort('+6 tim',`till ${hh(step[1][1])}`,ahead[1]):
      [['+3 tim',step[0][1]],['+6 tim',step[1][1]]].map(([r,t])=>`<div class="wx-kort wx-vantar"><div class="wx-kort-h"><b>${r}</b><small>till ${hh(t)}</small></div><small class="bas-loading">Hämtar SMHI:s prognos …</small></div>`).join(''));
    // Att uppmärksamma: stationer med hög eller förhöjd indikation nu eller framåt
    const lista=[];
    ws.forEach((w,i)=>{
      const steg=[[w.level,w.reason,'nu']].concat(ahead?ahead.map((a,k)=>[a[i].level,a[i].reason,k?'om 3–6 tim':'närmaste 3 tim']):[]);
      const top=steg.filter(x=>x[0]>=2).sort((a,b)=>b[0]-a[0])[0];
      if(top)lista.push({w,level:top[0],text:`${labels[top[0]]} ${top[2]} · ${top[1].replace(/^./,m=>m.toLowerCase())}`,forst:steg.indexOf(top)});
    });
    lista.sort((a,b)=>b.level-a.level||a.forst-b.forst||String(a.w.name).localeCompare(String(b.w.name),'sv'));
    const fel=fc&&ws.filter(w=>!fc.get(w.id)).length;
    return `<h4 class="wx-h4">Läget nu och närmaste timmarna</h4><div class="wx-kalla"><span>${tillit('matt')} VViS, ${mattTid(ws)}</span><span>${tillit('berakn')} SMHI${refTid(fc)?' från '+tidKl(refTid(fc)):''}</span></div><div class="wx-fram">${kort}</div>
      ${lista.length?`<div class="wx-uppm"><b>Att uppmärksamma</b>${lista.slice(0,6).map(x=>`<div><i style="background:${colors[x.level]}"></i><span><b>${esc(x.w.name)}</b> · ${esc(x.text)}</span></div>`).join('')}${lista.length>6?`<small>och ${lista.length-6} till i tabellen nedan</small>`:''}</div>`:''}
      ${fel?`<small class="bp-bad">SMHI:s prognos saknas för ${fel} av ${ws.length} stationer.</small>`:''}
      <small>Risknivåerna beskrivs under Så räknas det fram. +3 och +6 tim bygger på uppskattad vägyta.</small>`;
  }
  // ---------- Kommande 5 dygn med sannolikhet (Claude, steg 1) ----------
  // Sannolikheten räknas per timme: P(vägyta ≤ 0 °C) från en normalfördelning runt den uppskattade vägytan,
  // gånger SMHI:s sannolikhet för nederbörd, eller sannolikheten för frost. Spridningen växer med tiden
  // (antagande tills BAS har mätt sina egna fel i steg 2). Dygnets sannolikhet = högsta timmen, områdets = högsta stationen.
  const SIGMA=h=>Math.min(4,1.2+0.03*Math.max(0,h));
  function phi(z){const t=1/(1+0.2316419*Math.abs(z)),d=0.3989423*Math.exp(-z*z/2),q=d*t*(0.3193815+t*(-0.3565638+t*(1.781478+t*(-1.821256+t*1.330274))));return z>0?1-q:q}
  const svDatum=new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Stockholm',year:'numeric',month:'2-digit',day:'2-digit'});
  const dagKey=t=>svDatum.format(t);
  const timmeSv=t=>+new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Stockholm',hour:'2-digit',hourCycle:'h23'}).format(new Date(t));
  function skattadYta(air,off,kalib,h){
    const kvar=Math.exp(-h/12);
    return air+off*kvar+(1-kvar)*(kalib??0);
  }
  // kal = stationens inlärda skillnad vägyta–luft per timme på dygnet (från Vinter.gs), annars 0
  function dygn(w,j,now,kal){
    const rows=(j?.timeSeries||j?.timeseries||[]).map(r=>({t:Date.parse(r.time),d:r.data||{}})).filter(r=>Number.isFinite(r.t)).sort((a,b)=>a.t-b.t);
    const surf=num(w.t)!=null&&valid(w.t)&&num(w.air)!=null&&valid(w.air),off0=surf?w.t-w.air:0;
    const out=new Map();let prev=null;
    for(const r of rows){
      const dt=prev==null?1:Math.max(1,Math.min(6,(r.t-prev)/3600000));prev=r.t;
      if(r.t<=now)continue;
      const d=r.d,air=num(d.air_temperature);if(air==null)continue;
      const h=(r.t-now)/3600000,hod=timmeSv(r.t),est=skattadYta(air,off0,kal?.[hod],h),sd=SIGMA(h);
      const code=num(d.predominant_precipitation_type_at_surface),pop=Math.max(0,Math.min(1,(num(d.probability_of_precipitation)??0)/100));
      // SMHI:s precipitation_amount_mean är mängden under tidssteget (1, 3 eller 6 timmar), inte per timme
      const rate=num(d.precipitation_amount_mean)||0,frozen=Math.max(0,Math.min(1,(num(d.precipitation_frozen_part)??-9)/100));
      const dew=dewPoint(air,num(d.relative_humidity));
      const pCold=phi((0-est)/sd),pFz=code===3||code===12?pop:0,pWet=pop*pCold;
      // Frost: vägytan under 0 °C och under daggpunkten. Felet i skillnaden yta–daggpunkt är mindre än i själva temperaturen.
      const pFrost=dew!=null?phi((0-est)/sd)*phi((dew-est)/Math.min(2,0.8+0.01*h))*(1-pop):0;
      const p=Math.max(pFz,pWet,pFrost);
      const k=dagKey(r.t),x=out.get(k)||{p:0,orsak:'',estMin:null,estMax:null,mm:0,snoCm:0,popMax:0,typ:null,timmar:0,molnSum:0,molnTim:0,vind:null,by:null};
      if(p>x.p){x.p=p;x.orsak=pFz>=pWet&&pFz>=pFrost?'underkyld nederbörd':pWet>=pFrost?'nederbörd på kall vägyta':'frost'}
      x.estMin=x.estMin==null?est:Math.min(x.estMin,est);x.estMax=x.estMax==null?est:Math.max(x.estMax,est);
      const mm=rate;x.mm+=mm;x.snoCm+=mm*(code===5||code===6||code===7||code===8||code===9?Math.max(frozen,code===5?0.9:0.5):frozen);
      x.popMax=Math.max(x.popMax,pop);if(rate>=0.1&&code&&(!x.typ||code===3||code===12))x.typ=PTYP[code]||'Nederbörd';
      if(hod>=8&&hod<=17&&valid(d.cloud_area_fraction,0,8)){x.molnSum+=d.cloud_area_fraction*dt;x.molnTim+=dt}
      if(valid(d.wind_speed,0,100))x.vind=Math.max(x.vind??0,d.wind_speed);
      if(valid(d.wind_speed_of_gust,0,120))x.by=Math.max(x.by??0,d.wind_speed_of_gust);
      x.timmar+=dt;out.set(k,x);
    }
    return out;
  }
  const NIV=[[0.6,3,'Trolig halka'],[0.3,2,'Möjlig halka'],[0,1,'Liten risk']];
  function dygnHtml(ws,fc,now,prog){return dygnData(ws,fc,now,prog).html}
  function dygnData(ws,fc,now,prog){
    if(!ws.length)return {rader:[],kontroll:[],html:'<small>Inga stationer i urvalet.</small>'};
    if(!fc)return {rader:[],kontroll:[],html:'<small class="bas-loading" role="status">Hämtar SMHI:s prognos …</small>'};
    const kalib=prog?.kalib||{},verif=Array.isArray(prog?.verif)?prog.verif:[];
    const per=ws.map(w=>({w,m:dygn(w,fc.get(w.id),now,kalib[w.id])})).filter(x=>x.m.size);
    if(!per.length)return {rader:[],kontroll:[],html:`<small>SMHI:s prognos saknas för stationerna i urvalet.</small>`};
    let dagar=[...new Set(per.flatMap(x=>[...x.m.keys()]))].sort();
    const idag=dagKey(now);
    if(dagar[0]===idag&&!per.some(x=>(x.m.get(idag)?.timmar||0)>=6))dagar=dagar.slice(1);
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
      const molnTim=st.reduce((s,x)=>s+x.d.molnTim,0),moln=molnTim?st.reduce((s,x)=>s+x.d.molnSum,0)/molnTim:null;
      const [symbol,vader]=sno>=0.5?['🌨','Snö']:regn>=0.5?['🌧','Regn']:moln==null?['','']:moln<=2?['☀','Mestadels klart']:moln<=5?['🌤','Växlande molnighet']:['☁','Mestadels mulet'];
      const vind=Math.max(-1,...st.map(x=>x.d.vind??-1)),by=Math.max(-1,...st.map(x=>x.d.by??-1));
      return {k,html:`<div class="wx-dag" style="--wx:${colors[niv[1]]}"><div class="wx-dag-n"><b>${esc(namn(k))}</b><small>${esc(String(+k.slice(8))+'/'+String(+k.slice(5,7)))}</small></div>
        ${vader?`<div class="wx-dag-weather"><span aria-hidden="true">${symbol}</span>${vader}</div>`:''}
        <div class="wx-dag-i"><span>${esc(neder)} · vägyta ca ${span(Math.min(...ests),Math.max(...ests))}</span>${vind>=0?`<small>Vind upp till ${Math.round(vind)} m/s${by>=0?` · byar ${Math.round(by)} m/s`:''}</small>`:''}</div>
        <div class="wx-dag-p" style="color:${colors[niv[1]]}"><b>${pct(p)} %</b><small>${niv[2]}</small></div>
        <div class="wx-dag-i"><small>${hal?`${hal} av ${st.length} stationer över 50 %`:`Högst vid ${esc(max.w.name)}`}${p>=0.3?' · '+esc(max.d.orsak):''} · ${sak}</small><small class="wx-dag-t">${esc(tips)}</small></div></div>`,
        p,sno:snoR,namn:namn(k),niv:niv[1]};
    }).filter(Boolean);
    const kontroll=rader.filter(r=>r.sno>=3||r.p>=0.6).sort((a,b)=>b.p-a.p);
    return {rader,kontroll,html:`${kontroll.length?`<div class="wx-uppm"><b>Förslag på kontrolldagar</b>${kontroll.map(r=>`<div><i style="background:${colors[r.p>=0.6?3:2]}"></i><span><b>${esc(r.namn)}</b> · ${r.sno>=3?`snö ca ${fmt(r.sno)} cm`:`halka ${pct(r.p)} %`}</span></div>`).join('')}</div>`:''}
      <div class="wx-dagar">${rader.map(r=>r.html).join('')}</div>
      <small>Procenten och kontrolldagarna förklaras under Så räknas det fram.</small>
      <small>${kontrollText(verif,prog)}</small>`};
  }
  // ---------- Sammanfattning överst: det en projektledare vill veta först ----------
  function sammanfattning(ws,fc,now,prog,andra=[],omr='driftområdet',extra={}){
    const n=ws.length,hog=ws.filter(w=>w.level===3).length,forh=ws.filter(w=>w.level===2).length;
    const nu=hog?`hög risk på ${hog} av ${n} stationer`:forh?`förhöjd risk på ${forh} av ${n} stationer`:ws.some(w=>w.level===1)?'ingen station har hög eller förhöjd risk':'mätningar saknas';
    const rad=[];
    const varn=extra.varn,namn=(varn?.namn||[]).filter(x=>x.niva>=1);
    if(namn.length)rad.push(`<b class="wx-sum-varn">Oväder med namn:</b> ${esc(namn.map(x=>x.namn+(x.varmland?' (berör Värmland)':'')).join(', '))}.`);
    if(varn?.varmland?.length){const l=varn.varmland.slice(0,3).map(v=>v.nivaSv.toLowerCase()+' varning för '+v.typ.toLowerCase());rad.push(`<b>SMHI varnar:</b> ${esc(l.length>1?l.slice(0,-1).join(', ')+' och '+l[l.length-1]:l[0])}.`)}
    if(extra.natten)rad.push(`<b>Natten:</b> ${esc(nattRad(nattSamman(extra.natten,ws)))}.`);
    rad.push(`<b>Nu:</b> ${nu}.`);
    const kontroll=ws.filter(w=>w.level>=2).slice(0,4);
    if(kontroll.length)rad.push(`<b>Kontrollera kameror:</b> ${kontroll.map(w=>{
      const vag=extra.roadFor?.get(w.id)?.name;
      return (vag?'väg '+esc(vag)+' vid ':'')+esc(w.name)+(w.reason?` (${esc(w.reason.toLowerCase())})`:'');
    }).join(' · ')}.`);
    if(!n)rad.push('<b>Kommande dygn:</b> inga stationer i urvalet.');
    else if(!fc)rad.push('<b>Kommande dygn:</b> hämtar SMHI:s prognos …');
    else{
      const d=dygnData(ws,fc,now,prog),lista=a=>a.length>1?a.slice(0,-1).join(', ')+' och '+a[a.length-1]:a[0];
      const trolig=d.rader.filter(r=>r.p>=0.6).map(r=>r.namn.toLowerCase());
      rad.push(trolig.length?`<b>Trolig halka:</b> ${esc(lista(trolig))}.`:`<b>Prognos 5 dygn:</b> ${d.rader.length?'ingen trolig halka i tillgänglig prognos':'prognosunderlag saknas'}.`);
      const pv=pavagRad(ws,andra,fc,now,omr);if(pv)rad.push(pv);
      if(d.kontroll.length)rad.push(`<b>Kontrolldagar:</b> ${esc(lista(d.kontroll.map(r=>`${r.namn.toLowerCase()} (${r.sno>=3?`snö ca ${r.sno} cm`:`halka ${Math.round(r.p*100)} %`})`)))}.`);
    }
    return `${kapitel(1,'Följ upp idag','')}<div class="wx-sum">${rad.map(r=>`<div>${r}</div>`).join('')}</div>`;
  }
  function kontrollText(verif,prog){
    const ok=verif.filter(v=>v.n>=20&&v.traff!=null);
    if(!prog)return 'Säkerhet i procent visas när Vinter.gs är installerad och har jämfört BAS prognoser med VViS i några dygn.';
    if(!ok.length&&!prog.sedan)return 'Sparad prognoshistorik saknas. Träffsäkerhet i procent visas när minst 20 stationsdygn per prognosdygn har jämförts med VViS.';
    if(!ok.length)return `BAS har sparade prognoser sedan ${esc(prog.sedan)}. Träffsäkerhet i procent visas när minst 20 stationsdygn per prognosdygn har jämförts med VViS.`;
    const fel=ok.find(v=>v.lead===1)||ok[0];
    return `Säkerhet = andelen stationsdygn där BAS bedömning (över eller under 50 %) stämde med VViS de senaste 14 dygnen: ${ok.map(v=>`${v.lead===0?'idag':v.lead===1?'i morgon':'dygn '+(v.lead+1)} ${v.traff} % (${v.n})`).join(', ')}. Lägsta vägytan har i snitt slagit fel med ${fmt(fel.fel)} °C ${fel.lead===1?'för i morgon':'för dygn '+(fel.lead+1)}.`;
  }
  // ---------- På väg in: stationer uppströms och radar (Claude) ----------
  // Vädret flyttar sig ungefär med vinden några hundra meter upp. Den vinden vrider oftast lite medsols och blåser
  // fortare än vid marken, så SMHI:s markvind vrids 20° och räknas upp 1,6 gånger. Tiderna är grova.
  const RADAR={url:'https://opendata-download-radar.smhi.se/api/version/latest/area/sweden/product/comp/latest.png',e0:126648.404,n0:7771252.876,px:2014.9581657,w:471,h:887};
  const RIKT=['norr','nordost','öster','sydost','söder','sydväst','väster','nordväst'];
  const riktning=deg=>RIKT[Math.round(((deg%360)+360)%360/45)%8];
  const sw=ll=>Sweref.toSweref(ll[0],ll[1]);
  function vindDO(ws,fc,now){
    let x=0,y=0,n=0;
    for(const w of ws){
      const rows=(fc?.get(w.id)?.timeSeries||[]).filter(r=>{const t=Date.parse(r.time);return t>now-3600000&&t<=now+3*3600000});
      for(const r of rows){const d=r.data||{},v=num(d.wind_speed),dir=num(d.wind_from_direction);if(v==null||dir==null)continue;const a=dir*Math.PI/180;x+=v*Math.sin(a);y+=v*Math.cos(a);n++}
    }
    if(!n)return null;
    const v=Math.hypot(x,y)/n,fran=(Math.atan2(x,y)*180/Math.PI+360)%360;
    return {fran:(fran+20)%360,mark:fran,fart:v*1.6};
  }
  function uppstroms(ws,andra,vind){
    if(!vind||!ws.length)return {vind,lista:[]};
    const pts=ws.filter(w=>w.ll).map(w=>sw(w.ll));if(!pts.length)return {vind,lista:[]};
    const cE=pts.reduce((a,p)=>a+p[0],0)/pts.length,cN=pts.reduce((a,p)=>a+p[1],0)/pts.length,egna=new Set(ws.map(w=>w.id));
    const lista=andra.filter(w=>w&&w.ll&&!egna.has(w.id)).map(w=>{
      const [E,N]=sw(w.ll),dE=E-cE,dN=N-cN,km=Math.hypot(dE,dN)/1000,mot=(Math.atan2(dE,dN)*180/Math.PI+360)%360;
      const avvik=Math.abs(((mot-vind.fran+540)%360)-180),narmast=Math.min(...pts.map(p=>Math.hypot(E-p[0],N-p[1])))/1000;
      return {w,km,narmast,mot,avvik};
    }).filter(x=>x.km>=20&&x.km<=180&&x.avvik<=40).sort((a,b)=>b.w.level-a.w.level||a.narmast-b.narmast);
    return {vind,lista:lista.slice(0,4)};
  }
  const tim=(km,fart)=>{if(!(fart>=3))return null;const h=km*1000/fart/3600,a=Math.max(0,Math.floor(h*0.7)),b=Math.max(1,Math.ceil(h*1.4));return b>12?null:a<1?(b<=1?'inom en timme':`inom ${b} tim`):`om ca ${a}–${b} tim`};
  const nedTxt=w=>(({no:'uppehåll',none:'uppehåll',rain:'regn',snow:'snö',drizzle:'duggregn',sleet:'snöblandat',freezingRain:'underkylt regn',freezingDrizzle:'underkylt duggregn'})[w.rain])||'okänd nederbörd';
  function pavagRad(ws,andra,fc,now,omr){
    if(!fc)return '';
    const upp=uppstroms(ws,andra,vindDO(ws,fc,now));
    if(!upp.vind)return '';
    const fran=riktning(upp.vind.fran),risk=upp.lista.filter(x=>x.w.level>=2);
    if(!risk.length)return `<b>På väg in:</b> lugnt i vindriktningen (${fran}).`;
    const x=risk[0],t=tim(x.narmast,upp.vind.fart);
    return `<b>På väg in från ${fran}:</b> ${esc(nedTxt(x.w))} och ${x.w.level===3?'hög':'förhöjd'} risk vid ${esc(risk.slice(0,2).map(r=>r.w.name).join(' och '))}${t?', kan nå '+esc(omr)+' '+t:''}.`;
  }
  // ---------- Natten (Claude) ----------
  // Data från Vinter.gs (fältet natten): per station och timme [vägyta, daggpunkt, nederbördstyp].
  const NTYP={s:'snö',r:'regn',d:'duggregn',b:'snöblandat',u:'underkylt regn',k:'underkylt duggregn'};
  const WX_HOUR=36e5;
  const HOUR_RAIN={no:'',none:'',snow:'s',rain:'r',drizzle:'d',sleet:'b',rainandsnow:'b',mixed:'b',rainandsnowmixed:'b',freezingrain:'u',freezingdrizzle:'k'};
  const HOUR_FC_RAIN={1:'r',3:'u',5:'s',6:'s',7:'b',8:'s',9:'s',11:'d',12:'k'};
  function timlinjeData(ws,hist,natt,fc,now,prog){
    const idag=Date.parse(dagKey(now));
    const lokal=(dag,h)=>{
      const utc=idag+dag*24*WX_HOUR+h*WX_HOUR;
      return utc+(h-timmeSv(utc))*WX_HOUR;
    };
    const fran=lokal(-1,16),till=Math.floor(now/WX_HOUR)*WX_HOUR+24*WX_HOUR,tider=[];
    for(let t=fran;t<=till;t+=WX_HOUR)tider.push(t);
    const bryt=tider.findIndex(t=>t>now),kl=tider.map(timmeSv);
    const bas=hist?.fran,basNatt=Date.parse(natt?.fran);
    const rader=ws.map(w=>{
      const matt=Date.parse(w.time),farsk=now-matt>=0&&now-matt<=1800000;
      const forecast=fc?.get(w.id),punkter=forecast?.timeSeries||forecast?.timeseries||[];
      const prognos=new Map(punkter.filter(p=>Date.parse(p.time)>now).map(p=>[Date.parse(p.time),p.data||{}]));
      const rad=tider.map((t,i)=>{
        if(i<bryt){
          const typ=HOUR_RAIN[String(w.rain??'').toLowerCase().replace(/[\s_-]/g,'')];
          if(farsk&&matt>=t&&matt<t+WX_HOUR&&(valid(w.t)||valid(w.dew)))return [w.t,w.dew,typ];
          if(Number.isFinite(bas))return hist.st?.[w.id]?.[(t-bas)/WX_HOUR]||null;
          // Nattens äldre format använder lokal timme, som kan upprepas vid omställningen.
          if(kl[i]===kl[i-1]||kl[i]===kl[i+1])return null;
          return natt?.st?.[w.id]?.[(t-basNatt)/WX_HOUR]||null;
        }
        const d=prognos.get(t);
        if(!d)return null;
        const air=d.air_temperature,diff=farsk&&valid(w.t)&&valid(w.air)?w.t-w.air:null;
        const yta=valid(air)&&diff!=null?skattadYta(air,diff,prog?.kalib?.[w.id]?.[kl[i]],(t-now)/WX_HOUR):null;
        const dagg=valid(air)?dewPoint(air,d.relative_humidity):null;
        const code=d.predominant_precipitation_type_at_surface;
        const typ=num(d.precipitation_amount_mean)>=0.1&&code!==0?(HOUR_FC_RAIN[code]||'•'):null;
        return valid(yta)||valid(dagg)||typ?[yta,dagg,typ]:null;
      });
      return {w,rad};
    });
    const v=rader.flatMap(({rad})=>rad.flatMap(p=>p?p.slice(0,2).filter(x=>valid(x)):[]));
    const lo=Math.min(-2,Math.floor(Math.min(0,...v))),hi=Math.max(2,Math.ceil(Math.max(0,...v)));
    return {tider,kl,bryt,rader,lo,hi};
  }
  function timlinjeHtml(data,framat,roadFor){
    const {bryt,lo,hi}=data;
    const del=a=>framat?a.slice(bryt):a.slice(0,bryt);
    const tider=del(data.tider),kl=del(data.kl),rader=data.rader;
    if(!rader.length)return '<p>Inga stationer i urvalet.</p>';
    const steg=24,W=tider.length*steg,x=i=>(i+.5)*steg,y=n=>(3+25*(hi-n)/(hi-lo)).toFixed(2);
    const procent=i=>100*i/tider.length+'%';
    const position=(i,txt,cls='')=>`<span class="${cls}" style="left:${procent(i)}">${txt}</span>`;
    const timeLabel=kl.map((h,i)=>i===0||i===kl.length-1||h%2===0?position(i+.5,h===0?dagKey(tider[i]).slice(5):String(h).padStart(2,'0'),h===0?'wx-hours-date':''):'').join('');
    const glas=rader.map(({w,rad:helRad})=>{
      const rad=del(helRad),vag=roadFor?.get(w.id)?.name;
      const serie=(col,farg,dash)=>{
        let path='',fore=null;
        const prickar=rad.map((p,i)=>{
          if(!p||!valid(p[col])){fore=null;return ''}
          const cy=y(p[col]);
          path+=`${fore===i-1?'L':'M'}${x(i)} ${cy} `;fore=i;
          return `<circle cx="${x(i)}" cy="${cy}" r="1.3" fill="${farg}"/>`;
        }).join('');
        return `<path d="${path}" fill="none" stroke="${farg}" stroke-width="1.7" ${dash?'stroke-dasharray="4 3"':''}/>${prickar}`;
      };
      const bak=rad.map((p,i)=>{
        const under=p&&valid(p[0])&&valid(p[1])&&p[0]<p[1];
        const fill=under?'#fbdde1':p?(p[2]?'#cde3f7':framat?'#edf4fb':'#f2f7fc'):'#fff';
        return `<rect x="${i*steg}" width="${steg}" height="43" fill="${fill}"/><path d="M${i*steg} 0v43" stroke="#dce6ef" stroke-width=".6"/>`;
      }).join('');
      const tips=rad.map((p,i)=>{
        const neder=p?.[2],txt=p?[valid(p[0])?'vägyta '+temp(p[0]):'',valid(p[1])?'daggpunkt '+temp(p[1]):'',neder?(NTYP[neder]||'nederbörd'):''].filter(Boolean).join(' · '):'uppgift saknas';
        return `${neder?`<text x="${x(i)}" y="39" text-anchor="middle" fill="#14679a" font-size="10" font-weight="700">${esc(neder.toUpperCase())}</text>`:''}<rect x="${i*steg}" width="${steg}" height="43" fill="transparent"><title>${esc(time(new Date(tider[i]).toISOString()))} · ${framat?'Prognos':'Mätning'} · ${esc(txt)}</title></rect>`;
      }).join('');
      const ytor=rad.filter(p=>p&&valid(p[0])).map(p=>p[0]),senast=rad.findLast(p=>p&&valid(p[0]));
      const temperatur=framat?(ytor.length?`Min ${temp(Math.min(...ytor))}`:''):(senast?`Senast ${temp(senast[0])} · dagg ${temp(senast[1])}`:'');
      return `<div class="wx-hours-row"><div class="wx-hours-name"${w.level>=2?' data-uppfolj':''}><b>${esc(w.name)}</b><span>${vag?'Väg '+esc(vag):esc(w.id)}</span>${temperatur?`<span class="wx-hours-temp">${temperatur}</span>`:''}</div><svg viewBox="0 0 ${W} 43" preserveAspectRatio="none" role="img" aria-label="${esc(w.name)} · vägyta, daggpunkt och nederbörd">${bak}<path d="M0 ${y(0)}H${W}" stroke="#a9bacb" stroke-width=".7"/>${serie(0,'#1a2e4a',false)}${serie(1,'#176ea7',true)}${tips}</svg></div>`;
    }).join('');
    return `<div class="wx-hours-tools"><div class="wx-hours-legend"><span class="yta">Vägyta</span><span class="dagg">Daggpunkt</span><span class="under">Yta kallare än daggpunkt</span><span class="neder">Nederbörd</span><span class="saknas">Uppgift saknas</span></div>${framat?'':'<button type="button" data-wx-now>Visa senaste</button>'}</div>
      <div class="wx-hours-scroll" tabindex="0" role="region" aria-label="${framat?'Prognos':'Mätningar'} per station. Rulla i sidled för fler timmar.">
        <div class="wx-hours-grid" style="--wx-hours-width:${W}px">
          <div class="wx-hours-row wx-hours-axis"><div class="wx-hours-name">Station · °C</div><div class="wx-hours-axis-plot">
            <div class="wx-hours-period"><b>${framat?'Prognos · SMHI och BAS':'Mätt · VViS'}</b></div>
            <div class="wx-hours-labels">${timeLabel}</div>
          </div></div>${glas}
        </div></div>
      <small>Gemensam skala ${temp(lo)} till ${temp(hi)}. Tunn linje vid 0°. Nederbörd: S snö, B snöblandat, R regn, D duggregn, U underkylt regn, K underkylt duggregn, • övrig typ.</small>`;
  }
  function nivaTimme(v){
    if(!v)return 0;
    const [t,dew,typ]=v;
    if(typ==='u'||typ==='k')return 3;
    if(!valid(t))return 0;
    const wet=!!typ&&'rsdb'.includes(typ),d=valid(dew)?dew:null;
    if(t<=0&&wet)return 3;
    if(t<0&&d!=null&&t<=d)return 3;
    if(t<=1&&wet)return 2;
    if(t<=1&&d!=null&&t-d<=1)return 2;
    if(d==null&&!wet)return 0;
    return 1;
  }
  function nattSamman(natt,ws){
    const rader=ws.map(w=>({w,r:natt?.st?.[w.id]})).filter(x=>x.r);
    if(!rader.length)return null;
    let forst=-1,hog=0,min=null,minW=null,minH=null;const neder={},perTim=natt.h.map(()=>0);
    for(const x of rader){
      let harHog=false;
      x.r.forEach((v,i)=>{
        if(!v)return;
        const n=nivaTimme(v);
        if(n===3){harHog=true;perTim[i]++;if(forst<0||i<forst)forst=i}
        if(valid(v[0])&&(min==null||v[0]<min)){min=v[0];minW=x.w;minH=natt.h[i]}
        if(v[2])(neder[v[2]]=neder[v[2]]||new Set()).add(i);
      });
      if(harHog)hog++;
    }
    const typ=Object.keys(neder).sort((a,b)=>neder[b].size-neder[a].size)[0];
    let ned='uppehåll';
    if(typ){const t=[...neder[typ]].sort((a,b)=>a-b);ned=`${NTYP[typ]} kl. ${natt.h[t[0]]}–${String((+natt.h[t[t.length-1]]+1)%24).padStart(2,'0')}`}
    const maxN=Math.max(0,...perTim),maxI=perTim.indexOf(maxN);
    return {n:rader.length,hog,forst:forst>=0?natt.h[forst]:null,maxN,maxH:maxN?natt.h[maxI]:null,perTim,min,minNamn:minW?.name,minH,neder:ned};
  }
  // ”Någon gång under natten” och ”flest samtidigt” är olika saker, därför står båda
  const nattRad=ns=>!ns?'inga sparade mätningar ännu':`${ns.hog?`hög risk någon gång under natten vid ${ns.hog} av ${ns.n} stationer. Första kl. ${ns.forst}, flest samtidigt ${ns.maxN} av ${ns.n} kl. ${ns.maxH}`:'ingen station hade hög risk under natten'}. Lägsta vägyta ${temp(ns.min)} (${ns.minNamn} kl. ${ns.minH}). ${ns.neder.replace(/^./,m=>m.toUpperCase())}`;
  // Vad färgerna betyder, samma överallt i rapporten
  const nivaDef=()=>`<dl class="wx-def">
    <div><dt><i style="background:${colors[3]}"></i>Hög risk</dt><dd>Ett halkvillkor är uppfyllt: nederbörd på vägyta 0 °C eller kallare, underkyld nederbörd eller frost.</dd></div>
    <div><dt><i style="background:${colors[2]}"></i>Förhöjd risk</dt><dd>Nära gränsen: nederbörd på vägyta 0 till +1 °C, eller vägytan högst 1 grad över daggpunkten.</dd></div>
    <div><dt><i style="background:${colors[1]}"></i>Låg risk</dt><dd>Inget halkvillkor uppfyllt. Betyder inte halkfritt, till exempel kan is eller snömodd ligga kvar.</dd></div>
    <div><dt><i style="background:#e8edf0"></i>Grå</dt><dd>Mätning saknas den timmen.</dd></div>
    <div><dt><i class="prick"></i>Prick</dt><dd>Det föll nederbörd den timmen.</dd></div></dl>`;
  const RADAR_ARKIV='https://opendata-download-radar.smhi.se/api/version/latest/area/sweden/product/comp';
  function radarUrl(t){
    const d=new Date(Math.floor(t/300000)*300000),p=n=>String(n).padStart(2,'0'),Y=d.getUTCFullYear(),M=p(d.getUTCMonth()+1),D=p(d.getUTCDate());
    return `${RADAR_ARKIV}/${Y}/${M}/${D}/radar_${String(Y).slice(2)}${M}${D}${p(d.getUTCHours())}${p(d.getUTCMinutes())}.png`;
  }
  // Liten karta över Värmland med radarbilden från en viss tid och stationerna i den timmens färg
  function radarMini(ws,url,rubrik,niva){
    const ring=(g.DO_GRANSER?.lan||[]).map(ll=>sw(ll));
    if(!ring.length)return '';
    const m=18000,E0=Math.min(...ring.map(p=>p[0]))-m,E1=Math.max(...ring.map(p=>p[0]))+m,N0=Math.min(...ring.map(p=>p[1]))-m,N1=Math.max(...ring.map(p=>p[1]))+m,W=E1-E0,H=N1-N0,r=W/60;
    return `<figure class="wx-radarmini"><svg viewBox="${E0.toFixed(0)} ${(-N1).toFixed(0)} ${W.toFixed(0)} ${H.toFixed(0)}" role="img" aria-label="Radar ${esc(rubrik)}">
      <rect x="${E0.toFixed(0)}" y="${(-N1).toFixed(0)}" width="${W.toFixed(0)}" height="${H.toFixed(0)}" fill="#f6f8f9"/>
      <image href="${esc(url)}" x="${RADAR.e0}" y="${-RADAR.n0}" width="${(RADAR.w*RADAR.px).toFixed(0)}" height="${(RADAR.h*RADAR.px).toFixed(0)}" opacity="0.6" preserveAspectRatio="none"/>
      <path d="M${ring.map(p=>p[0].toFixed(0)+','+(-p[1]).toFixed(0)).join(' L')}Z" fill="none" stroke="#6f8a97" stroke-width="${(r*0.35).toFixed(0)}"/>
      ${ws.filter(w=>w.ll).map(w=>{const [E,N]=sw(w.ll),n=niva(w);return `<circle cx="${E.toFixed(0)}" cy="${(-N).toFixed(0)}" r="${(r*0.9).toFixed(0)}" fill="${colors[n]}" stroke="#fff" stroke-width="${(r*0.3).toFixed(0)}"/>`}).join('')}
    </svg><figcaption>${esc(rubrik)}</figcaption></figure>`;
  }
  function nattHtml(ws,natt,now,inst){
    const kl=inst?.natt||[18,7],p2=n=>String(n).padStart(2,'0');
    const head=`<p class="wx-lead">VViS kl. ${p2(kl[0])}–${p2(kl[1])}${natt?.pagar?' · natten pågår':''}</p>`;
    if(!natt)return head+'<p class="wx-lead">Nattens mätningar kräver Vinter.gs version 3 eller senare och aktiv timinsamling.</p>';
    const ns=nattSamman(natt,ws),rader=ws.filter(w=>natt.st?.[w.id]);
    if(!rader.length)return head+'<p class="wx-lead">Inga sparade mätningar för natten. BAS sparar en mätning per timme när timinsamlingen är aktiv.</p>';
    const grid=`<div class="wx-natt" style="--n:${natt.h.length}"><span></span>${natt.h.map((h,i)=>`<span class="wx-natt-h">${i%2?'':h}</span>`).join('')}
      ${rader.map(w=>`<span class="wx-natt-namn">${esc(w.name)}</span>${natt.st[w.id].map((v,i)=>{const n=nivaTimme(v);return `<i style="background:${v?colors[n]:'#e8edf0'}" title="${esc(w.name)} kl. ${natt.h[i]} · ${v?labels[n]+' risk · vägyta '+temp(v[0])+(v[2]?' · '+NTYP[v[2]]:''):'mätning saknas'}">${v&&v[2]?'<b></b>':''}</i>`}).join('')}`).join('')}
      <span class="wx-natt-namn wx-natt-sum">Hög risk, antal</span>${ns.perTim.map(c=>`<span class="wx-natt-c${c?'':' noll'}">${c}</span>`).join('')}</div>`;
    return head+`<p class="wx-lead">${esc(nattRad(ns).replace(/^./,m=>m.toUpperCase()))}.</p>${grid}${nivaDef()}`;
  }
  function radarNattHtml(ws,natt,now){
    let fran=Date.parse(natt?.fran);
    if(!Number.isFinite(fran)){
      const start=Date.parse(dagKey(now))+18*WX_HOUR-(timmeSv(now)<18?24*WX_HOUR:0);
      fran=start+(18-timmeSv(start))*WX_HOUR;
    }
    const timmar=Array.from({length:24},(_,i)=>fran+i*WX_HOUR);
    const nattbilder=[22,1,4].map(kl=>timmar.find(t=>timmeSv(t)===kl)).filter(t=>t<=now).sort((a,b)=>a-b);
    const bilder=nattbilder.map(t=>radarMini(ws,radarUrl(t),`kl. ${tidKl(t)}`,w=>nivaTimme(natt?.st?.[w.id]?.[(t-fran)/WX_HOUR])));
    bilder.push(radarMini(ws,RADAR.url+'?t='+Math.floor(now/300000),'Senaste radar',w=>w.level));
    return `<div class="wx-radarrad">${bilder.join('')}</div><small>Radar från SMHI. Prickarna visar BAS bedömda halkrisk vid stationerna vid respektive tid.</small>`;
  }
  // ---------- Kamerabilder natt och nu ----------
  function kameraPar(ws,bilder,now,inst,natt,roadFor){
    if(!ws.length)return '<p>Inga stationer i urvalet.</p>';
    const bild=(src,tid,txt)=>src?`<div><img alt="${txt}" referrerpolicy="no-referrer" loading="lazy" src="${esc(src)}"><small>${txt} · ${time(tid)}</small></div>`:`<div class="wx-ingen"><span>${txt}: ingen bild</span></div>`;
    const par=ws.map(w=>{
      const b=bilder?.[w.id],sparad=b&&/^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(b.src)?b:null;
      const aktuell=/^https:\/\/api\.trafikinfo\.trafikverket\.se\//.test(w.photo)?w.photo:null;
      const efterMidnatt=(natt?.st?.[w.id]||[]).filter((_,i)=>+natt.h[i]<7);
      let frost=0,langst=0;
      efterMidnatt.forEach(p=>{frost=p&&valid(p[0])&&p[0]<0&&valid(p[1])&&p[0]<p[1]?frost+1:0;langst=Math.max(langst,frost)});
      const nattutfall=efterMidnatt.some(p=>p?.[2])||langst>=3;
      return {w,sparad,aktuell,niva:w.level>=2?2:nattutfall?1:0};
    }).sort((a,b)=>b.niva-a.niva||Number(!!(b.sparad||b.aktuell))-Number(!!(a.sparad||a.aktuell))||a.w.name.localeCompare(b.w.name,'sv'));
    const grid=poster=>`<div class="wx-par">${poster.map(({w,sparad,aktuell,niva})=>{
      const vag=roadFor?.get(w.id)?.name,mark=niva===2?'Följ upp'+(w.reason?' · '+w.reason:''):niva===1?'Nederbörd eller frostrisk i natt':'';
      return `<figure data-kameraniva="${niva}"><figcaption><b>${esc(w.name)}</b>${vag?' · väg '+esc(vag):''}${mark?`<small>${esc(mark)}</small>`:''}</figcaption><div class="wx-par-b">${bild(sparad?.src,sparad?.tid,'Natten')}${aktuell?`<a href="${esc(aktuell)}" target="_blank" rel="noopener noreferrer">${bild(aktuell,w.photoTime,'Senaste bild')}</a>`:bild(null,null,'Senaste bild')}</div></figure>`;
    }).join('')}</div>`;
    return `<small>Orange ram visar stationer att följa upp. Blå ram visar nederbörd eller minst tre timmar med frostrisk efter midnatt. Markeringarna bygger på VViS.</small>${grid(par.slice(0,6))}${par.length>6?`<details class="wx-ovr"><summary>Visa övriga stationer · ${par.length-6}</summary>${grid(par.slice(6))}</details>`:''}
      ${par.some(x=>x.sparad)?'':`<small>${inst?`Ingen sparad nattbild i urvalet. Timinsamlingen sparar kl. ${String(inst.bildKl).padStart(2,'0')} för ${esc((inst.bildDo||['Östra']).join(', '))}.`:'Nattbilder kräver Vinter.gs version 3 eller senare och aktiv timinsamling.'}</small>`}`;
  }
  function stationVag(w,area){
    if(!Array.isArray(w.ll)||w.ll.length!==2||!w.ll.every(Number.isFinite))return null;
    const [narmast,andra]=Engine.candidates(...sw(w.ll),150);
    // Undvik att lägga en mätning på fel väg nära exempelvis en trafikplats.
    if(!narmast||andra&&andra.d-narmast.d<20)return null;
    if(area!=='alla'&&Engine.doAt(narmast.road,narmast.med)?.name!==area)return null;
    return narmast;
  }
  // BAS rapportperiod. Samma datum används vid insamling i Vinter.gs.
  function trafikPeriod(now){
    const dag=dagKey(now),ar=+dag.slice(0,4),datum=dag.slice(5);
    if(datum>'03-31'&&datum<'12-15')return null;
    return {fran:`${datum>='12-15'?ar:ar-1}-12-15`,till:dag};
  }
  const vinterarenden=['Halka och is','Snö och snödrev','Vinterrelaterad olycka','Vinterrelaterat fordonsstopp'];
  function vinterarende(x){
    const text=[arr(x.name),arr(x.text),arr(x.info)].join(' ').normalize('NFC').toLowerCase();
    const beskrivning=text.replace(/\b(?:ingen|inget|utan) (?:risk för )?(?:halka|vinterväglag|snö|isbildning|snödrev)(?!\p{L})/gu,'');
    const ord=beskrivning.match(/\p{L}+/gu)||[];
    if(ord.some(o=>/^(?:planera[dt]$|vägarbet|beläggningsarbet)/.test(o)))return null;
    const halka=ord.some(o=>/^(?:(?:glas|blixt|frost|is)?halkan?|halk(?:risk|olyck)\p{L}*|blankis|svartis|isbildning(?:en)?|isfläck(?:ar|arna)?|isbelag[dt]a?|isig[at]?)$/u.test(o))||
      /(?:underkylt regn|underkyld nederbörd|hal vägbana|vägen är hal|halt väglag|(?:is|frost) på (?:väg|kör)bana)/.test(beskrivning);
    const sno=ord.some(o=>/^(?:snö(?:n|fall(?:et)?|drev(?:et)?|modd(?:en)?|storm(?:en)?|rök(?:en)?|blandat)?|drivsnö|snötäckt[a]?|vinterväglag(?:et)?)$/.test(o));
    if(!halka&&!sno)return null;
    if(ord.some(o=>/^(?:olyck|trafikolyck|halkolyck|kollision|avåkning|dikeskörning|voltning|krock)/.test(o))||/kört av (?:vägen|vägbanan)/.test(text))return vinterarenden[2];
    if(ord.some(o=>/^(?:fordonsstopp|lastbilsstopp|fastkörd)/.test(o))||/(?:fastnat|står still|kommer inte (?:upp|fram)|stillastående fordon|stopp i (?:uppförs)?backe)/.test(text))return vinterarenden[3];
    return halka?vinterarenden[0]:vinterarenden[1];
  }
  function friktionsval(timmar,roadFor,events,area,now){
    const period=trafikPeriod(now);
    const perVag=new Map();
    const hamta=vag=>{
      if(!perVag.has(vag))perVag.set(vag,{vag,level:0,kalla:'',plats:'',prio:0,arenden:new Map()});
      return perVag.get(vag);
    };
    for(const {w,rad} of timmar.rader){
      const vag=roadFor.get(w.id);
      if(!vag)continue;
      const nu=w.level||0;
      const matt=Math.max(0,...rad.slice(Math.max(0,timmar.bryt-6),timmar.bryt).map(nivaTimme));
      const prognos=Math.max(0,...rad.slice(timmar.bryt).map(nivaTimme));
      const level=Math.max(nu,matt,prognos),prio=level===nu?3:level===matt?2:1;
      const r=hamta(vag.name);
      if(level>r.level||level===r.level&&prio>r.prio){
        r.level=level;r.prio=prio;r.plats=w.name;
        r.kalla=level===0?'':prio===3?'VViS nu':prio===2?'VViS senaste 6 timmarna':'Prognos kommande dygn';
      }
    }
    for(const x of period?events:[]){
      if(!x)continue;
      const start=Date.parse(x.time),text=arr(x.text),namn=arr(x.name),info=arr(x.info);
      if(!Number.isFinite(start)||start>now||dagKey(start)<period.fran)continue;
      const kategori=vinterarende(x);
      const nummer=(Array.isArray(x.road)?x.road:[x.road]).flatMap(v=>String(v??'').split(/[,;·/]/))
        .map(v=>v.trim().match(/^(?:(?:väg|länsväg|riksväg)\s*)?(E?\s*\d{1,4}(?:\.\d+)?)$/i)?.[1]).filter(Boolean);
      for(const nr of nummer){
        const vag=Engine.findRoad(nr.replace(/\s/g,''));
        if(!vag)continue;
        if(area!=='alla'){
          const ll=Array.isArray(x.ll)&&x.ll.length===2&&x.ll.every(Number.isFinite)?x.ll:null;
          if(!ll)continue;
          const plats=Engine.nearestOn(vag,...sw(ll));
          if(!plats||plats.d>500||Engine.doAt(vag,plats.med)?.name!==area)continue;
        }
        hamta(vag.name).arenden.set(x.id?String(x.id):JSON.stringify([start,namn,text,info,x.ll]),kategori);
      }
    }
    return [...perVag.values()].map(({arenden,...r})=>{
      const kategorier={};let antal=0;
      for(const k of arenden.values())if(k){kategorier[k]=(kategorier[k]||0)+1;antal++}
      return {...r,antal,kategorier,poang:Math.max(0,r.level-1)*3+Math.min(3,antal)};
    })
      .filter(r=>r.poang>0).sort((a,b)=>b.poang-a.poang||b.level-a.level||b.antal-a.antal||b.prio-a.prio||a.vag.localeCompare(b.vag,'sv',{numeric:true})).slice(0,5);
  }
  function friktionHtml(timmar,roadFor,j,area,now,fc){
    const period=trafikPeriod(now),arkiv=j.trafikhistorik;
    const fordra=friktionsval(timmar,roadFor,[...(Array.isArray(arkiv?.events)?arkiv.events:[]),...j.events],area,now);
    const kalla=period?(arkiv?.sedan?`Sparade observationer från ${time(arkiv.sedan)} och Trafikverkets aktuella flöde. Tidigare avslutade ärenden kan saknas.`:'Trafikverkets aktuella flöde. Avslutade ärenden kan saknas.'):'Trafikärenden vägs in under BAS rapportperiod 15 december–31 mars.';
    const inledning=`<p class="wx-lead">BAS föreslår upp till fem vägar för kontrollmätning. Halkrisk vid en station gäller platsen kring stationen.</p>${!fc&&timmar.rader.length?'<small class="bas-loading" role="status">Väntar på prognosen för att väga in kommande dygn …</small>':''}`;
    const resultat=fordra.length?`<ol class="wx-friktion">${fordra.map(x=>`<li><div><b>Väg ${esc(x.vag)}</b>${x.plats?`<small>Vid ${esc(x.plats)}</small>`:''}</div><div><b style="color:${colors[x.level]}">${['Halkrisk okänd','Låg risk','Förhöjd risk','Hög risk'][x.level]}</b>${x.kalla?`<small>${x.kalla}</small>`:''}</div>${period?`<span>${x.antal} ${x.antal===1?'ärende':'ärenden'}</span>`:''}${x.antal?`<small class="wx-friktion-typer">${vinterarenden.filter(k=>x.kategorier[k]).map(k=>`${k} ${x.kategorier[k]}`).join(' · ')}</small>`:''}</li>`).join('')}</ol>`:'<p>Underlaget ger inga vägförslag i urvalet.</p>';
    return `${inledning}${resultat}<small>Hög risk ger 6 poäng, förhöjd 3. ${period?`Ett ärende med uppgift om vinterväglag ger 1 poäng, max 3 per väg. BAS rapportperiod är 15 december–31 mars. Hittills i vinter räknas ärenden med start från ${period.fran} till ${period.till}. `:''}${kalla}</small>
      <small>Friktionsvärde fastställs vid mätning. <a href="https://bransch.trafikverket.se/for-dig-i-branschen/vag/underhall-vag/amnesomraden-underhall-vag/vintervaghallning2/friktionsmatning-av-vintervaglag/" target="_blank" rel="noopener noreferrer">Trafikverkets mätmetod</a></small>`;
  }
  // ---------- SMHI:s varningar och oväder med namn (samma tolkning som Vinter.gs) ----------
  function varnLas(lista){
    const varmland=[],namn={},RANG={MESSAGE:0,YELLOW:1,ORANGE:2,RED:3};
    for(const v of Array.isArray(lista)?lista:[]){
      const typ=v?.event?.sv||'Varning';
      for(const a of v?.warningAreas||[]){
        const kod=a.warningLevel?.code||'MESSAGE',iV=(a.affectedAreas||[]).some(x=>/värmland/i.test(x?.sv||''))||/värmland/i.test(a.areaName?.sv||'');
        const texter=[a.eventDescription?.sv,...[...(a.descriptions||[]),...(v.descriptions||[])].map(d=>d?.text?.sv)].filter(Boolean);
        const re=/(?:^|[^A-Za-zÅÄÖåäö])(?:[Ss]tormen|[Oo]vädret|[Ss]növädret|[Ss]nöovädret|[Ss]nöstormen)\s+([A-ZÅÄÖ][a-zåäö]{2,})/g;
        for(const t of texter){let m;re.lastIndex=0;while((m=re.exec(t))){const x=namn[m[1]]||(namn[m[1]]={namn:m[1],varmland:false,niva:0,typ});x.varmland||=iV;x.niva=Math.max(x.niva,RANG[kod]||0)}}
        if(!iV||!RANG[kod])continue;
        const besk=(a.descriptions||[]).find(d=>d?.title?.code==='INCIDENT');
        varmland.push({typ,niva:kod,nivaSv:a.warningLevel.sv,omrade:a.areaName?.sv||'Värmland',fran:a.approximateStart||null,till:a.approximateEnd||null,text:besk?.text?.sv||''});
      }
    }
    varmland.sort((a,b)=>(RANG[b.niva]-RANG[a.niva])||String(a.fran).localeCompare(String(b.fran)));
    return {varmland,namn:Object.values(namn)};
  }
  let varnP=null,varnAt=0;
  function varnFetch(){
    if(varnP&&Date.now()-varnAt<600000)return varnP;
    varnAt=Date.now();
    varnP=fetch('https://opendata-download-warnings.smhi.se/ibww/api/version/1/warning.json',{signal:AbortSignal.timeout(12000)}).then(r=>{if(!r.ok)throw Error('SMHI '+r.status);return r.json()}).then(varnLas);
    varnP.catch(()=>{varnP=null});
    return varnP;
  }
  function varnHtml(varn){
    if(!varn)return '';
    const F={YELLOW:'#fff4cc',ORANGE:'#ffe2c4',RED:'#ffd6d6'},T={YELLOW:'#7a5c00',ORANGE:'#8f4300',RED:'#9a1414'};
    const namn=varn.namn.filter(x=>x.niva>=1);
    return `${namn.map(x=>`<div class="wx-varn" style="background:#123452;color:#fff"><b>Oväder med namn: ${esc(x.namn)}</b><small>${x.varmland?'Berör Värmland enligt SMHI':'Enligt SMHI:s varningar, inte i Värmland just nu'} · ${esc(x.typ)}</small></div>`).join('')}
      ${varn.varmland.map(v=>`<div class="wx-varn" style="background:${F[v.niva]||'#eef3f5'};color:${T[v.niva]||'#123452'}"><b>${esc(v.nivaSv)} varning · ${esc(v.typ)}</b><small>${esc(v.omrade)}${v.fran?' · '+time(v.fran)+(v.till?'–'+time(v.till):''):''}</small>${v.text?`<span>${esc(v.text)}</span>`:''}</div>`).join('')}`;
  }
  // ---------- Prognoskarta över Skandinavien (SMHI:s modell, hela kartfält) ----------
  const SNOW='https://opendata-download-metfcst.smhi.se/api/category/snow1g/version/1',DS=15;
  let gridP=null,kustP=null;const faltCache=new Map();
  function snowGrid(){
    return gridP||=fetch(`${SNOW}/geotype/multipoint.json?downsample=${DS}`,{signal:AbortSignal.timeout(20000)}).then(r=>{if(!r.ok)throw Error('SMHI '+r.status);return r.json()}).then(gj=>{
      const c=gj.coordinates;let nx=1;while(nx<c.length&&c[nx][0]>c[nx-1][0])nx++;
      const ny=Math.floor(c.length/nx),xy=c.map(([lo,la])=>{const [E,N]=Sweref.toSweref(la,lo);return [E/1000,-N/1000]});
      return {nx,ny,xy};
    }).catch(e=>{gridP=null;throw e});
  }
  const kust=()=>kustP||=fetch('vinter-karta.json').then(r=>{if(!r.ok)throw Error('Kustlinjen saknas');return r.json()}).catch(e=>{kustP=null;throw e});
  function snowFalt(tid,par){
    const k=tid+par,hit=faltCache.get(k);if(hit)return hit;
    const p=fetch(`${SNOW}/geotype/multipoint/time/${tid}/parameter/${par}/data.json?with-geo=false&downsample=${DS}`,{signal:AbortSignal.timeout(20000)}).then(r=>{if(!r.ok)throw Error('SMHI '+r.status);return r.json()})
      .then(j=>{const t=j.timeSeries?.[0]||{};return {time:t.time,start:t.intervalParametersStartTime,ref:j.referenceTime||j.createdTime||null,v:(t.data?.[par]||[]).map(x=>x===9999?null:x)}});
    faltCache.set(k,p);p.catch(()=>faltCache.delete(k));
    return p;
  }
  // Tidpunkter: nästa hela timme, sedan var 6:e timme (UTC 00, 06, 12, 18) i 5 dygn
  function skandTider(now){
    const iso=t=>new Date(t).toISOString().replace(/[-:]/g,'').replace(/\.\d+Z$/,'Z'),forst=Math.ceil(now/3600000)*3600000,ut=[forst];
    for(let t=Math.ceil((forst+1)/21600000)*21600000;t<=now+120*3600000;t+=21600000)ut.push(t);
    return ut.map(t=>({t,id:iso(t)}));
  }
  // Nederbördens färg: snö blå, blandat turkos, regn grön. Starkare färg vid mer nederbörd (mm per timme).
  const PFARG={sno:['#bcd0ff','#8eaaf7','#5f82ea','#3d5ed2','#2a3ea8'],bland:['#b8ece5','#7fd6ca','#3fb4a5','#1c8f82','#0d6f64'],regn:['#c9ebb8','#94d47f','#5cb64d','#34932f','#1f7020']};
  function precipFarg(rate,fz){
    if(!(rate>=0.1))return null;
    const i=rate>=3?4:rate>=1.5?3:rate>=0.7?2:rate>=0.3?1:0,fr=fz==null||fz<0?0:fz;
    return PFARG[fr>=70?'sno':fr>=30?'bland':'regn'][i];
  }
  // Isobarer med marching squares i rutnätets index, omräknade till kartans km-koordinater
  function isobarer(grid,v,steg=4){
    const {nx,ny,xy}=grid,ok=v.filter(x=>x!=null);if(!ok.length)return '';
    const lo=Math.ceil(Math.min(...ok)/steg)*steg,hi=Math.max(...ok),pt=(r,c)=>{const r0=Math.floor(r),c0=Math.floor(c),fr=r-r0,fc=c-c0,i=r0*nx+c0;
      const a=xy[i],b=xy[i+(fc?1:0)],d=xy[i+(fr?nx:0)],e=xy[i+(fc?1:0)+(fr?nx:0)];
      return [(a[0]*(1-fc)+b[0]*fc)*(1-fr)+(d[0]*(1-fc)+e[0]*fc)*fr,(a[1]*(1-fc)+b[1]*fc)*(1-fr)+(d[1]*(1-fc)+e[1]*fc)*fr]};
    let d='';
    for(let L=lo;L<=hi;L+=steg){
      for(let r=0;r<ny-1;r++)for(let c=0;c<nx-1;c++){
        const q=[v[r*nx+c],v[r*nx+c+1],v[(r+1)*nx+c+1],v[(r+1)*nx+c]];
        if(q.some(x=>x==null))continue;
        const k=(q[0]>=L?8:0)|(q[1]>=L?4:0)|(q[2]>=L?2:0)|(q[3]>=L?1:0);
        if(k===0||k===15)continue;
        const f=(a,b)=>(L-a)/(b-a);
        const E={t:()=>pt(r,c+f(q[0],q[1])),h:()=>pt(r+f(q[1],q[2]),c+1),b:()=>pt(r+1,c+f(q[3],q[2])),v:()=>pt(r+f(q[0],q[3]),c)};
        const S={1:['v','b'],2:['b','h'],3:['v','h'],4:['t','h'],5:['v','t','b','h'],6:['t','b'],7:['v','t'],8:['v','t'],9:['t','b'],10:['v','b','t','h'],11:['t','h'],12:['v','h'],13:['b','h'],14:['v','b']}[k];
        for(let i=0;i<S.length;i+=2){const a=E[S[i]](),b=E[S[i+1]]();d+=`M${a[0].toFixed(1)},${a[1].toFixed(1)}L${b[0].toFixed(1)},${b[1].toFixed(1)}`}
      }
    }
    return d;
  }
  // Lågtryck och högtryck: lokalt minimum/maximum i ett utjämnat tryckfält
  function tryckCentra(grid,v,rekt){
    const {nx,ny,xy}=grid,s=new Array(v.length).fill(null);
    for(let r=1;r<ny-1;r++)for(let c=1;c<nx-1;c++){let sum=0,n=0;for(let a=-1;a<=1;a++)for(let b=-1;b<=1;b++){const x=v[(r+a)*nx+c+b];if(x!=null){sum+=x;n++}}s[r*nx+c]=n?sum/n:null}
    // Extremvärde inom 4 rutor (ca 150 km), djupet mäts mot en ring 7 rutor ut (ca 250 km)
    const ut=[],R=4,Q=7;
    for(let r=Q;r<ny-Q;r++)for(let c=Q;c<nx-Q;c++){
      const x=s[r*nx+c];if(x==null)continue;
      let min=true,max=true;
      for(let a=-R;a<=R&&(min||max);a++)for(let b=-R;b<=R;b++){if(!a&&!b)continue;const y=s[(r+a)*nx+c+b];if(y==null)continue;if(y<=x)min=false;if(y>=x)max=false}
      if(!min&&!max)continue;
      let ring=0,rn=0;
      for(let a=-Q;a<=Q;a++)for(let b=-Q;b<=Q;b++){if(Math.max(Math.abs(a),Math.abs(b))!==Q)continue;const y=s[(r+a)*nx+c+b];if(y!=null){ring+=y;rn++}}
      const [X,Y]=xy[r*nx+c];
      if(rekt&&(X<rekt[0]-300||X>rekt[1]+300||-Y<rekt[2]-300||-Y>rekt[3]+300))continue;
      if(min&&x<1012&&rn&&ring/rn-x>=1.5)ut.push({typ:'L',x:X,y:Y,p:Math.round(v[r*nx+c])});
      else if(max&&x>1020&&rn&&x-ring/rn>=1)ut.push({typ:'H',x:X,y:Y,p:Math.round(v[r*nx+c])});
    }
    return ut;
  }
  // Lågtryckens banor: närmaste lågtryck i nästa tidssteg, högst ca 110 km/h
  function banor(ramar){
    const kedjor=[];
    ramar.forEach((f,k)=>{
      const lows=(f.centra||[]).filter(x=>x.typ==='L'),tagna=new Set(),klara=new Set(),par=[];
      // Ett lågtryck får saknas i ett tidssteg utan att banan bryts
      kedjor.filter(ch=>ch.p[ch.p.length-1].k>=k-2).forEach(ch=>{const s=ch.p[ch.p.length-1],max=Math.max(250,110*(f.t-s.t)/3600000);
        lows.forEach((l,i)=>{const d=Math.hypot(l.x-s.x,l.y-s.y);if(d<=max)par.push({ch,i,d})})});
      par.sort((a,b)=>a.d-b.d).forEach(({ch,i})=>{if(tagna.has(i)||klara.has(ch))return;tagna.add(i);klara.add(ch);ch.p.push({...lows[i],k,t:f.t})});
      lows.forEach((l,i)=>{if(!tagna.has(i))kedjor.push({p:[{...l,k,t:f.t}]})});
    });
    return kedjor.filter(ch=>ch.p.length>=3);
  }
  const veckodag=t=>new Date(t).toLocaleDateString('sv-SE',{weekday:'short',timeZone:'Europe/Stockholm'}).replace('.','');
  // Orter för att hitta på kartan. 1 = syns i hela Skandinavien, 2 = bara i Värmland med omnejd.
  const ORTER=[['Oslo',59.91,10.75,1],['Göteborg',57.71,11.97,1],['Stockholm',59.33,18.07,1],['Bergen',60.39,5.32,1],['Trondheim',63.43,10.40,1],['Köpenhamn',55.68,12.57,1],
    ['Helsingfors',60.17,24.94,1],['Östersund',63.18,14.64,1],['Umeå',63.83,20.26,1],['Luleå',65.58,22.15,1],['Stavanger',58.97,5.73,1],['Tallinn',59.44,24.75,1],['Karlstad',59.38,13.50,1],
    ['Hagfors',60.03,13.69,2],['Filipstad',59.71,14.17,2],['Arvika',59.65,12.59,2],['Charlottenberg',59.88,12.29,2],['Torsby',60.13,13.00,2],['Kristinehamn',59.31,14.11,2],
    ['Säffle',59.13,12.93,2],['Sunne',59.84,13.14,2],['Kongsvinger',60.19,12.00,2],['Åmål',59.05,12.70,2],['Örebro',59.27,15.21,2],['Falun',60.61,15.63,2],['Malung',60.69,13.72,2],
    ['Lillehammer',61.12,10.47,2],['Hamar',60.79,11.07,2],['Trollhättan',58.28,12.29,2],['Karlskoga',59.33,14.52,2]];
  // Utsnitt i km (SWEREF99TM): hela kartan eller Värmland med omnejd
  function skandVy(karta,vy){
    if(vy!=='nara')return karta.r;
    const ring=(g.DO_GRANSER?.lan||[]).map(ll=>sw(ll));
    const cx=ring.length?ring.reduce((a,p)=>a+p[0],0)/ring.length/1000:400,cy=ring.length?ring.reduce((a,p)=>a+p[1],0)/ring.length/1000:6640;
    return [cx-280,cx+280,cy-270,cy+270];
  }
  const klTxt=t=>`${veckodag(t)} ${String(timmeSv(t)).padStart(2,'0')}`;
  function skandSvg(k,ramar,grid,karta,valda,omr,opt={}){
    const [e0,e1,n0,n1]=opt.vy||karta.r,W=e1-e0,H=n1-n0,u=W/100,f=ramar[k],nara=W<1200,R=karta.r;
    const dec=a=>{const p=[];let x=0,y=0;for(let i=0;i<a.length;i+=2){x+=a[i];y+=a[i+1];p.push([x,-y])}return p};
    const land=karta.land.map(a=>'M'+dec(a).map(p=>p.join(',')).join('L')+'Z').join('');
    const grans=karta.grans.map(a=>'M'+dec(a).map(p=>p.join(',')).join('L')).join('');
    const km=ll=>{const [E,N]=sw(ll);return [E/1000,-N/1000]};
    const lan=(g.DO_GRANSER?.lan||[]).map(ll=>km(ll).map(v=>v.toFixed(1)).join(',')).join('L');
    const inre=nara?(g.DO_GRANSER?.inre||[]).map(l=>'M'+l.map(ll=>km(ll).map(v=>v.toFixed(1)).join(',')).join('L')).join(''):'';
    const T=(x,y,t,fs,o={})=>`<text x="${x.toFixed(1)}" y="${y.toFixed(1)}" font-size="${fs.toFixed(1)}" text-anchor="${o.a||'start'}" font-weight="${o.w||500}" fill="${o.f||'#33464f'}" stroke="#fff" stroke-width="${(fs*0.22).toFixed(1)}" stroke-linejoin="round" paint-order="stroke">${esc(t)}</text>`;
    // Orter: punkt och namn, utan att namnen krockar
    const lagda=[],krock=b=>lagda.some(c=>b[0]<c[2]&&b[2]>c[0]&&b[1]<c[3]&&b[3]>c[1]);
    let doNamn='';
    if(nara){const e=(g.DO_GRANSER?.etiketter||[]).find(x=>x.namn===omr);if(e){const [x,y]=km([e.lat,e.lon]),fs=2.1*u,bw=fs*0.6*omr.length;lagda.push([x-bw/2,y-fs*0.8,x+bw/2,y+fs*0.3]);doNamn=T(x,y,omr.toUpperCase(),fs,{a:'middle',w:800,f:'#123452'})}}
    // Lågtryckens banor: bara de som finns vid den här tiden. Heldragen hittills, streckad framåt.
    // Saknas lågtrycket i just den här bilden (det syns inte varje gång) läggs det mitt emellan bilderna före och efter
    const extraL=[];
    const bana=valda.filter(ch=>ch.p[0].k<=k&&ch.p[ch.p.length-1].k>=k).map(ch=>{
      let i=0;ch.p.forEach((p,j)=>{if(p.k<=k)i=j});
      let nu=ch.p[i];
      if(nu.k<k&&ch.p[i+1]){const a=ch.p[i],b=ch.p[i+1],q=(f.t-a.t)/(b.t-a.t);nu={x:a.x+(b.x-a.x)*q,y:a.y+(b.y-a.y)*q,p:Math.round(a.p+(b.p-a.p)*q),k,t:f.t};extraL.push(nu)}
      const pts=a=>a.map(p=>`${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' '),fram=[nu,...ch.p.slice(i+1)],hit=[...ch.p.slice(0,i+1),...(nu===ch.p[i]?[]:[nu])];
      const sist=ch.p[ch.p.length-1],fore=ch.p[ch.p.length-2],ang=Math.atan2(sist.y-fore.y,sist.x-fore.x)*180/Math.PI;
      const etik=fram.slice(1).filter(p=>{const h=timmeSv(p.t);return h>=12&&h<15});
      const lbl=p=>{const t=klTxt(p.t),fs=2.5*u,bw=fs*0.55*t.length,vanster=p.x+0.9*u+bw>e1,x0=vanster?p.x-0.9*u-bw:p.x+0.9*u;lagda.push([x0,p.y-1.1*u-fs*0.8,x0+bw,p.y-1.1*u+fs*0.25]);return T(vanster?p.x-0.9*u:p.x+0.9*u,p.y-1.1*u,t,fs,{w:700,f:'#123452',a:vanster?'end':'start'})};
      return (hit.length>1?`<polyline points="${pts(hit)}" fill="none" stroke="#123452" stroke-width="${(0.3*u).toFixed(1)}" stroke-linecap="round" opacity=".45"/>`:'')+
        (fram.length>1?`<polyline points="${pts(fram)}" fill="none" stroke="#123452" stroke-width="${(0.36*u).toFixed(1)}" stroke-dasharray="${(1*u).toFixed(1)} ${(0.65*u).toFixed(1)}" stroke-linecap="round" opacity=".85"/>
          ${fram.slice(1).map(p=>`<circle cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="${(0.42*u).toFixed(1)}" fill="#123452" stroke="#fff" stroke-width="${(0.15*u).toFixed(1)}"/>`).join('')}
          <path d="M0,${(-0.9*u).toFixed(1)} L${(1.8*u).toFixed(1)},0 L0,${(0.9*u).toFixed(1)} Z" fill="#123452" transform="translate(${sist.x.toFixed(1)},${sist.y.toFixed(1)}) rotate(${ang.toFixed(0)}) translate(${(0.6*u).toFixed(1)},0)"/>
          ${etik.map(lbl).join('')}`:'');
    }).join('');
    const centra=[...(f.centra||[]),...extraL.filter(e=>!(f.centra||[]).some(c=>c.typ==='L'&&Math.hypot(c.x-e.x,c.y-e.y)<300)).map(e=>({typ:'L',x:e.x,y:e.y,p:e.p}))].map(c=>{lagda.push([c.x-2.5*u,c.y-2.5*u,c.x+2.5*u,c.y+4.2*u]);return `<g transform="translate(${c.x.toFixed(1)},${c.y.toFixed(1)})">${T(0,1.6*u,c.typ,(c.typ==='L'?5:4)*u,{a:'middle',w:800,f:c.typ==='L'?'#ab2836':'#155a88'})}${T(0,3.9*u,String(c.p),2.1*u,{a:'middle',w:600,f:'#123452'})}</g>`}).join('');
    const orter=ORTER.filter(o=>o[3]===1||nara).map(([n,la,lo,niv])=>{
      const [x,y]=km([la,lo]);if(x<e0||x>e1||-y<n0||-y>n1)return '';
      const fs=(niv===1?2.2:1.85)*u,bw=fs*0.52*n.length,d=0.7*u;
      // Namnet till höger, vänster, över eller under punkten, där det inte krockar med ett annat namn
      const lagen=[[x+d,y+fs*0.32,'start',[x+d,y-fs*0.75,x+d+bw,y+fs*0.3]],[x-d,y+fs*0.32,'end',[x-d-bw,y-fs*0.75,x-d,y+fs*0.3]],
        [x,y-d-fs*0.15,'middle',[x-bw/2,y-d-fs*1.1,x+bw/2,y-d]],[x,y+d+fs*0.85,'middle',[x-bw/2,y+d,x+bw/2,y+d+fs*1.05]]];
      const l=lagen.find(q=>!krock(q[3]))||(niv===1?lagen[0]:null);if(!l)return '';
      lagda.push(l[3]);
      return `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${(0.38*u).toFixed(1)}" fill="#33464f"/>`+T(l[0],l[1],n,fs,{a:l[2]});
    }).join('');
    const stn=nara?(opt.ws||[]).filter(w=>w.ll).map(w=>{const [x,y]=km(w.ll);return `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${(0.42*u).toFixed(1)}" fill="${colors[w.level]}" stroke="#fff" stroke-width="${(0.14*u).toFixed(1)}"/>`}).join(''):'';
    return `<svg class="wx-skand-svg" viewBox="${e0.toFixed(1)} ${(-n1).toFixed(1)} ${W.toFixed(1)} ${H.toFixed(1)}" role="img" aria-label="Prognoskarta ${esc(skandEtikett(f.t))}">
      <rect x="${e0.toFixed(1)}" y="${(-n1).toFixed(1)}" width="${W.toFixed(1)}" height="${H.toFixed(1)}" fill="#eef4f8"/>
      <path d="${land}" fill="#fbfcfc" stroke="#9fb0b8" stroke-width="${(0.07*u).toFixed(2)}" stroke-linejoin="round"/>
      <path d="${grans}" fill="none" stroke="#c3ced3" stroke-width="${(0.06*u).toFixed(2)}" stroke-dasharray="${(0.25*u).toFixed(1)} ${(0.2*u).toFixed(1)}"/>
      ${f.bild?`<image href="${f.bild}" x="${R[0]}" y="${-R[3]}" width="${R[1]-R[0]}" height="${R[3]-R[2]}" preserveAspectRatio="none" opacity=".85"/>`:''}
      ${f.iso?`<path d="${f.iso}" fill="none" stroke="#56707d" stroke-width="${(0.065*u).toFixed(2)}" opacity=".7"/>`:''}
      ${inre?`<path d="${inre}" fill="none" stroke="#8aa3ae" stroke-width="${(0.09*u).toFixed(2)}" stroke-dasharray="${(0.5*u).toFixed(1)} ${(0.35*u).toFixed(1)}"/>`:''}
      ${lan?`<path d="M${lan}Z" fill="none" stroke="#123452" stroke-width="${(0.15*u).toFixed(2)}"/>`:''}
      ${stn}${orter}
      ${doNamn}
      ${bana}${centra}
    </svg>`;
  }
  const skandEtikett=t=>new Date(t).toLocaleString('sv-SE',{weekday:'long',day:'numeric',month:'numeric',hour:'2-digit',minute:'2-digit',timeZone:'Europe/Stockholm'}).replace(/^./,m=>m.toUpperCase());
  // Nederbördens rasterbild för en tidpunkt (canvas → data-URL)
  function precipBild(grid,karta,pr,fz,start,tid){
    if(typeof document==='undefined'||!document.createElement('canvas').getContext)return null;
    const [e0,e1,n0,n1]=karta.r,W=480,H=Math.round(480*(n1-n0)/(e1-e0)),h=Math.max(1,(Date.parse(tid)-Date.parse(start))/3600000)||1;
    const c=document.createElement('canvas');c.width=W;c.height=H;const x=c.getContext('2d');if(!x)return null;
    const s=W/(e1-e0)*36*1.25;
    grid.xy.forEach(([X,Y],i)=>{const col=precipFarg((pr[i]??0)/h,fz[i]);if(!col)return;x.fillStyle=col;x.fillRect((X-e0)/(e1-e0)*W-s/2,(Y+n1)/(n1-n0)*H-s/2,s,s)});
    const ut=document.createElement('canvas');ut.width=W;ut.height=H;const y=ut.getContext('2d');
    if('filter' in y)y.filter='blur(4px)';y.drawImage(c,0,0);
    return ut.toDataURL('image/png');
  }
  // Bygger kartan i ett element: laddar rutnät, kustlinje och fälten, och kopplar reglaget
  function skandKarta(el,ws,now,omr,onRef){
    const tider=skandTider(now);let karta,grid,ramar=tider.map(x=>({...x})),k=0,spel=null,valda=[],vy='sk';
    el.innerHTML='<small class="bas-loading" role="status">Hämtar SMHI:s prognoskarta …</small>';
    const rita=()=>{
      const svg=el.querySelector('.wx-skand-karta'),lbl=el.querySelector('[data-tid]');if(!svg)return;
      svg.innerHTML=skandSvg(k,ramar,grid,karta,valda,omr,{vy:skandVy(karta,vy),ws});lbl.textContent=skandEtikett(ramar[k].t);
      el.querySelector('input').value=k;
      el.querySelectorAll('[data-vy]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.vy===vy)));
    };
    const klar=f=>f.bild!==undefined;
    return Promise.all([snowGrid(),kust()]).then(async([gr,ka])=>{
      grid=gr;karta=ka;
      const hamta=async f=>{
        const [p,pr,fz]=await Promise.all(['air_pressure_at_mean_sea_level','precipitation_amount_mean','precipitation_frozen_part'].map(par=>snowFalt(f.id,par)));
        f.iso=isobarer(grid,p.v);f.centra=tryckCentra(grid,p.v,karta.r);f.bild=precipBild(grid,karta,pr.v,fz.v,pr.start,pr.time);f.ref=p.ref;
      };
      await hamta(ramar[0]);
      if(!el.isConnected)return;
      if(onRef)onRef(ramar[0].ref||false);
      el.innerHTML=`<div class="wx-skand"><div class="wx-skand-vy" role="group" aria-label="Utsnitt"><button type="button" data-vy="sk">Skandinavien</button><button type="button" data-vy="nara">Värmland med omnejd</button></div>
        <div class="wx-skand-karta"></div>
        <div class="wx-skand-styr"><button type="button" data-spela aria-label="Spela upp">▶</button><input type="range" min="0" max="${ramar.length-1}" value="0" aria-label="Tid"><span data-tid></span></div>
        <div class="wx-legend"><span><i style="background:${PFARG.sno[2]}"></i>Snö</span><span><i style="background:${PFARG.bland[2]}"></i>Snöblandat</span><span><i style="background:${PFARG.regn[2]}"></i>Regn</span><span><i class="linje"></i>Lufttryck var 4 hPa</span><span><b style="color:#ab2836">L</b> lågtryck · <b style="color:#155a88">H</b> högtryck</span><span><i class="bana-hit"></i>Lågtryckets väg hittills</span><span><i class="bana"></i>Beräknad fortsättning, ”tis 13” = där det väntas vara tisdag kl. 13</span></div></div>
        <small class="bas-loading" data-wx-frames role="status">Förbereder fler prognostider och utskrift …</small>
        <div class="wx-skand-print"></div>`;
      rita();
      const inp=el.querySelector('input'),btn=el.querySelector('[data-spela]');
      el.querySelectorAll('[data-vy]').forEach(b=>{b.onclick=()=>{vy=b.dataset.vy;rita()}});
      inp.oninput=()=>{k=+inp.value;if(klar(ramar[k]))rita()};
      btn.onclick=()=>{if(spel){clearInterval(spel);spel=null;btn.textContent='▶';return}
        btn.textContent='❚❚';spel=setInterval(()=>{if(!el.isConnected){clearInterval(spel);return}let n=(k+1)%ramar.length;if(!klar(ramar[n]))return;k=n;rita()},700)};
      const ko=ramar.slice(1);
      await Promise.all(Array.from({length:4},async()=>{while(ko.length){const f=ko.shift();try{await hamta(f)}catch{f.bild=null;f.iso='';f.centra=[]}}}));
      if(!el.isConnected)return;
      // Banor för lågtryck som passerar inom ca 1 500 km från Värmland, de tre djupaste
      const vk=sw([59.7,13.3]).map((v,i)=>i?-v/1000:v/1000);
      valda=banor(ramar).filter(ch=>ch.p.some(p=>Math.hypot(p.x-vk[0],p.y-vk[1])<1500)).sort((a,b)=>Math.min(...a.p.map(p=>p.p))-Math.min(...b.p.map(p=>p.p))).slice(0,3);
      rita();
      // Utskrift: nu och kl. 13 dygn 2, 3 och 5 i hela Skandinavien, och Värmland med omnejd nu och i morgon kl. 13
      const kl13=d=>{const mal=dagKey(now+d*864e5);let b=-1;ramar.forEach((f,i)=>{if(dagKey(f.t)===mal&&(b<0||Math.abs(timmeSv(f.t)-13)<Math.abs(timmeSv(ramar[b].t)-13)))b=i});return b};
      const sk=[0,kl13(1),kl13(2),kl13(4)].filter(i=>i>=0),na=[0,kl13(1)].filter(i=>i>=0);
      const fig=(i,v,txt)=>`<figure>${skandSvg(i,ramar,grid,karta,valda,omr,{vy:skandVy(karta,v),ws})}<figcaption>${esc(txt+skandEtikett(ramar[i].t))}</figcaption></figure>`;
      el.querySelector('.wx-skand-print').innerHTML=[...new Set(sk)].map(i=>fig(i,'sk','')).join('')+[...new Set(na)].map(i=>fig(i,'nara','Värmland med omnejd · ')).join('')+`<div class="wx-legend">${el.querySelector('.wx-skand .wx-legend').innerHTML}</div>`;
      el.querySelector('[data-wx-frames]').remove();
    }).catch(e=>{
      if(!el.isConnected)return;
      el.innerHTML=`<small>Prognoskartan kunde inte hämtas från SMHI (${esc(e.message)}).</small>`;
      onRef(null);
    });
  }
  function kallorHtml(j,ws,natten,bilder,kt){
    const nb=Object.values(bilder||{}).map(b=>b?.tid).filter(Boolean).sort()[0];
    const rad=(a,b)=>`<dt>${a}</dt><dd>${b}</dd>`;
    return rad('Trafikverket','VViS, kameror, väglag och trafikhändelser, hämtat '+time(j.at)+'. Stationerna '+mattTid(ws)+'.')+
      rad('SMHI, prognos per station',kt.punkt?'Referenstid '+time(kt.punkt)+'.':kt.punkt===null?'Prognosunderlag saknas.':'Hämtas …')+
      rad('SMHI, prognoskarta',kt.karta?'Referenstid '+time(kt.karta)+'.':kt.karta===false?'Hämtad. Referenstiden saknas i svaret.':kt.karta===null?'Kunde inte hämtas.':'Hämtas …')+
      rad('SMHI, radar','Senaste bilden och nattens bilder från SMHI:s arkiv. Ny bild var 5:e minut.')+
      rad('SMHI, varningar',kt.varn?'Hämtade '+time(kt.varn)+'.':kt.varn===null?'Kunde inte hämtas.':'Hämtas …')+
      rad('BAS (Vinter.gs)',natten?`Natten ${time(natten.fran)}–${time(natten.till)}${nb?', nattbilder från '+time(nb):''}.`:'Nattdata saknas i serversvaret.');
  }
  // Närmast i vindriktningen: VViS-stationer i den riktning vädret kommer ifrån (de närmaste timmarna)
  function narmastHtml(ws,andra,fc,now,omr){
    if(!fc)return '';
    const upp=uppstroms(ws,andra,vindDO(ws,fc,now));
    if(!upp.vind||!upp.lista.length)return '';
    const rad=upp.lista.map(x=>{const t=tim(x.narmast,upp.vind.fart),w=x.w;
      return `<div class="wx-upp" style="--wx:${colors[w.level]}"><div><b>${esc(w.name)}</b><small>${Math.round(x.km)} km ${riktning(x.mot)} om ${esc(omr)}</small></div>
        <div class="wx-upp-l"><b style="color:${colors[w.level]}">${w.level===3?'Hög risk':w.level===2?'Förhöjd risk':w.level===1?'Låg risk':'Okänt'}</b><small>${esc(nedTxt(w))} · vägyta ${temp(w.t)}</small><small>${!t?'Rör sig långsamt':w.level>=2?'Kan nå '+esc(omr)+' '+t:'Ca '+t.replace(/^om ca /,'').replace(/^inom /,'')+' bort'}</small></div></div>`}).join('');
    return `<h4 class="wx-h4">Närmast i vindriktningen</h4><p class="wx-lead">Vädret kommer från <b>${riktning(upp.vind.fran)}</b>${upp.vind.fart<3?' och rör sig långsamt':`, ca ${Math.round(upp.vind.fart*3.6/5)*5} km/h`}. Så här är det vid stationerna i den riktningen just nu.</p><div class="wx-upplista">${rad}</div>`;
  }
  // Kapitelrubrik: nummer, titel, en rad om vad kapitlet svarar på, och vad siffrorna bygger på
  const TILLIT={matt:'Mätt',rapp:'Rapporterat',myndighet:'SMHI:s bedömning',modell:'Prognosmodell',berakn:'Beräknat',grov:'Grov uppskattning'};
  const tillit=t=>`<span class="wx-tillit wx-t-${t}">${TILLIT[t]}</span>`;
  const kapitel=(nr,titel,lead,kalla)=>`<div class="wx-kap" data-kap="${nr}"><span>${nr}</span><div><h3>${titel}</h3>${lead?`<small>${lead}</small>`:''}${kalla?.length?`<div class="wx-kalla">${kalla.map(([t,txt])=>`<span>${tillit(t)} ${txt}</span>`).join('')}</div>`:''}</div></div>`;
  const tidKl=t=>{const v=typeof t==='number'?t:Date.parse(t);return Number.isFinite(v)?new Date(v).toLocaleTimeString('sv-SE',{timeZone:'Europe/Stockholm',hour:'2-digit',minute:'2-digit'}):'–'};
  const mattTid=ws=>{const t=ws.map(w=>Date.parse(w.time)).filter(Number.isFinite);if(!t.length)return 'mättid saknas';const a=tidKl(Math.min(...t)),b=tidKl(Math.max(...t));return a===b?`mätt ${a}`:`mätt ${a}–${b}`};
  const refTid=fc=>{for(const j of fc?.values?.()||[])if(j?.referenceTime)return j.referenceTime;return null};

  // ---------- Så bedöms halkrisken (förklaring för läsaren) ----------
  // ---------- Så räknas det fram (för den som vill granska) ----------
  function forklaring(){
    const niva=(i,rubrik,rader)=>`<div class="wx-niva" style="--wx:${colors[i]}"><b style="color:${colors[i]}">${rubrik}</b><ul>${rader.map(r=>`<li>${r}</li>`).join('')}</ul></div>`;
    const tab=(head,rows)=>`<div class="wx-table wx-metod-tab"><table><thead><tr>${head.map(h=>`<th>${h}</th>`).join('')}</tr></thead><tbody>${rows.map(r=>`<tr>${r.map(v=>`<td>${v}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
    const del=(nr,rubrik,html)=>`<h4 class="wx-h4 wx-metod-h">${nr}. ${rubrik}</h4>${html}`;
    const f=t=>`<code class="wx-formel">${t}</code>`;
    return `<p class="wx-forkl-ingress">Rapporten skiljer på ${tillit('matt')} från givare, ${tillit('rapp')} från Trafikverket, ${tillit('myndighet')} från SMHI och ${tillit('berakn')} från BAS.</p>
      ${del(1,'Underlaget',tab(['Uppgift','Källa','Hur ofta','Används i'],[
        ['Vägyta, luft, daggpunkt, nederbördstyp','Trafikverket, VViS-stationer (öppna API:t)','Flera gånger i timmen. Äldre än 30 min räknas som okänt.','1, 2, 4, 6, 7'],
        ['Kamerabilder','Trafikverkets väglagskameror','Senaste bilden. När timinsamlingen är aktiv sparar BAS också nattbilder.','3'],
        ['Väglag och trafikhändelser','Trafikverket','Löpande','7, underlag'],
        ['Punktprognos vid varje station','SMHI:s prognosmodell (öppna data)','Flera gånger per dygn. Timvis till ca 55 tim, sedan 3 och 6 tim.','4, 5, 7'],
        ['Prognoskartan','SMHI:s prognosmodell, hela kartfält, var 15:e punkt (ca 36 km mellan punkterna)','Som punktprognosen. Bilder var 6:e timme i 5 dygn.','5'],
        ['Radar','SMHI, sammansatt radarbild för Sverige, 2 km per bildpunkt','Var 5:e minut','6'],
        ['Varningar','SMHI','När SMHI ändrar dem','1']]))}
      ${del(2,'Halkreglerna','<p class="wx-forkl-ingress">Samma regler används för natten, läget nu, +3 och +6 tim och de 5 dygnen. Det räcker att ett villkor gäller.</p>'+
        niva(3,'Hög risk',['Underkylt regn eller duggregn, vilken temperatur vägytan än har.','Regn, duggregn, snöblandat eller snö, och vägytan är 0 °C eller kallare.','Vägytan är under 0 °C och lika kall som daggpunkten eller kallare. Då bildas frost eller rimfrost på vägen.'])+
        niva(2,'Förhöjd risk',['Nederbörd, och vägytan är mellan 0 och +1 °C.','Vägytan är högst +1 °C och högst 1 grad varmare än daggpunkten. Det är nära att frost bildas.'])+
        niva(1,'Låg risk',['Inget av villkoren ovan gäller. Det betyder inte att vägen är halkfri: is, snömodd och kvarliggande väta syns inte i mätningen.'])+
        niva(0,'Okänt',['Mätningen är äldre än 30 minuter, eller vägyta eller daggpunkt saknas.'])+
        `<dl class="wx-ord"><dt>Daggpunkt</dt><dd>Den temperatur där luftens fukt fälls ut. Är vägytan kallare än daggpunkten blir den fuktig, och under 0 °C blir fukten frost.</dd>
        <dt>Siffrorna i rutorna</dt><dd>Varje station bedöms för sig. Rubriken är den högsta nivån någon station har, och under står hur många stationer som har den nivån. ”Hög risk, 8 av 10 stationer” betyder att 8 stationer uppfyller villkoren för hög risk. Det är inget medelvärde och ingen skala.</dd></dl>`)}
      ${del(3,'Natten',`<p>När timinsamlingen är aktiv hämtar BAS VViS en gång i timmen och sparar den senaste mätningen från varje station. En ruta är alltså ett ögonblicksvärde den timmen, inte ett medelvärde. Grå ruta betyder att mätningen saknas. Radarbilderna visar var det föll nederbörd vid just den tiden. Radarn skiljer inte på snö och regn och kan missa lätt snöfall långt från radarn. Sparade nattbilder raderas efter 3 dygn.</p>`)}
      ${del(4,'+3 och +6 timmar',`<p>Trafikverket har ingen öppen prognos för vägytan, så BAS räknar fram den:</p>${f('vägyta(t) ≈ vägyta nu + (SMHI:s luft vid t − luft nu)')}
        <p>Daggpunkten räknas ur SMHI:s lufttemperatur och relativa fuktighet (Magnus formel). Nederbörd räknas när SMHI ger minst 0,1 mm under tidssteget. Saknar stationen vägyta används luftens temperatur. Rubriken i rutan är högsta nivån under hela fönstret (0–3 eller 3–6 timmar framåt).</p>`)}
      ${del(5,'Procent per dygn',`<p>För varje station och prognostimme h:</p>
        ${f('vägyta(h) = luft(h) + skillnad nu · e^(−h/12) + vanlig skillnad · (1 − e^(−h/12))')}
        <p>”Skillnad nu” är vägyta minus luft just nu. ”Vanlig skillnad” är stationens medel för samma klockslag de senaste 14 dygnen, inlärd av Vinter.gs (minst 3 mätningar per klockslag, annars 0). Den uppskattade vägytan antas vara normalfördelad med spridningen</p>
        ${f('σ(h) = 1,2 °C + 0,03 °C per timme, högst 4 °C')}
        ${f('P(kall) = sannolikheten att vägytan är 0 °C eller kallare')}
        ${f('P(halka) = högst av: underkyld nederbörd, P(nederbörd) · P(kall), frost')}
        <p>Frost = P(kall) · P(vägytan under daggpunkten) · (1 − P(nederbörd)), där spridningen för skillnaden vägyta–daggpunkt är mindre (0,8–2 °C). P(nederbörd) är SMHI:s sannolikhet. Dygnets procent är den högsta timmen. Driftområdets procent är stationen med högst procent. Siffran är alltså sannolikheten att halkvillkoren inträffar någon gång under dygnet någonstans i driftområdet, inte hur stor del av vägnätet som blir halt.</p>
        <dl class="wx-ord"><dt>Nivåerna</dt><dd>Från 60 % står det Trolig halka, 30–59 % Möjlig halka och under 30 % Liten risk.</dd>
        <dt>Snö i cm</dt><dd>SMHI:s nederbördsmängd gånger andelen som faller fryst, och 1 mm vatten räknas som 1 cm snö. Verklig nysnö kan bli både lättare och tyngre.</dd>
        <dt>Kontrolldag</dt><dd>Ett dygn med minst 60 % (trolig halka) eller minst 3 cm snö.</dd>
        <dt>Säkerhet</dt><dd>När timinsamlingen är aktiv sparar BAS sin prognos från kl. 06. När dygnet har gått jämförs den med vad VViS mätte: stämde bedömningen (över eller under 50 %) med om halkvillkoren faktiskt inträffade? Säkerheten är andelen träffar de senaste 14 dygnen, per prognosdygn, och visas när minst 20 stationsdygn är kontrollerade. Innan dess står ett ord: Säker (minst 85 % eller högst 15 %), Ganska säker (70–84 % eller 16–30 %) och Osäker däremellan.</dd></dl>`)}
      ${del(6,'Prognoskartan',`<p>Kartan visar SMHI:s prognosmodell för hela Skandinavien: nästa hela timme och sedan var 6:e timme i 5 dygn. Knappen Värmland med omnejd visar samma data närmare.</p>
        <dl class="wx-ord"><dt>Färgen</dt><dd>Nederbörd per timme under tidssteget. Blå när minst 70 % faller som snö, turkos vid 30–70 %, grön annars. Ljusast från 0,1 mm per timme, mörkast över 3 mm per timme.</dd>
        <dt>Linjerna</dt><dd>Lufttryck vid havsytan var 4 hPa. Täta linjer betyder hård vind.</dd>
        <dt>L och H</dt><dd>L är där trycket är lägst inom ca 150 km och minst 1,5 hPa lägre än i en ring ca 250 km ut. H på samma sätt för högtryck. Siffran under är trycket i hPa.</dd>
        <dt>Lågtryckets bana</dt><dd>Samma lågtryck följs från bild till bild om det har flyttat högst 110 km i timmen. Bara banor som passerar inom ca 1 500 km från Värmland visas, och bara när lågtrycket finns på bilden. Heldragen linje är vägen hittills och streckad den beräknade fortsättningen. Etiketten ”tis 13” är där lågtrycket väntas vara tisdag kl. 13.</dd></dl>`)}
      ${del(7,'Närmast i vindriktningen',`<p>Vindriktningen är medelvinden enligt SMHI de närmaste 3 timmarna vid driftområdets stationer, vriden 20° medurs, och farten är gånger 1,6. Det motsvarar ungefär vinden några hundra meter upp, som flyttar vädret. Stationer 20–180 km bort inom ±40° från den riktningen visas, även i grannlänen. Tiden är avståndet delat med farten, visad som ett intervall (0,7–1,4 gånger). Norska stationer finns inte i Trafikverkets data.</p>`)}
      ${del(8,'Hur mycket kan man lita på det?',tab(['Del','Bygger på','Bedömning'],[
        [`Natten, Läget nu, Mätdata`,tillit('matt'),'Gäller platsen där givaren sitter. En station visar inte hela vägsträckan. Svackor, broar och skogspartier kan vara kallare.'],
        [`+3 och +6 tim`,tillit('berakn'),'Vägytan följer luften. Vid klart väder på natten och vid väderomslag kan felet bli flera grader.'],
        [`Kommande 5 dygn`,tillit('berakn'),'Bäst de första två dygnen, en riktning längre fram. Använd säkerheten i procent när den finns.'],
        [`Prognoskartan`,tillit('modell'),'Visar storskaligt väder. Lågtryckens läge och tid blir osäkrare för varje dygn. Lokala snöbyar syns inte.'],
        [`Närmast i vindriktningen`,tillit('grov'),'Tiden kan slå fel med hälften. Bra för att se vad som är på väg, inte när det kommer.'],
        [`Varningar`,tillit('myndighet'),'SMHI:s egen bedömning. Gäller före BAS beräkning.']]))}
      ${del(9,'Det som inte ingår',`<p>Saltning, plogning, friktion, trafik och is från smältvatten som fryser på nytt syns inte i underlaget. Låg risk betyder inte halkfritt. Bedömningen är ett stöd för planering och ersätter inte kontroll på plats.</p>`)}`;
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
.wx-kap{display:flex;gap:12px;align-items:flex-start;margin:4px 0 12px}
.wx-kap>span{flex:none;width:28px;height:28px;border-radius:50%;background:#123452;color:#fff;font-weight:700;display:grid;place-items:center;font-size:14px;margin-top:1px}
.wx-kap h3{margin:0!important;font-size:19px;line-height:1.25;border:0!important;padding:0!important}.wx-kap small{display:block;color:#5b6b78;font-size:13px;margin-top:2px}
.wx-lead{margin:0 0 10px;font-size:15px}
.wx-inneh{display:flex;flex-wrap:wrap;gap:6px;margin:12px 0 16px}
.wx-inneh button{cursor:pointer;font-size:13px;color:#123452;background:#eef3f5;border:0;border-radius:999px;padding:6px 11px}
.wx-inneh button:hover{background:#dfe9ee}
section[data-sum],section[data-fram],section[data-prognos],.wx-dialog article>section{margin-top:22px}
.wx-dialog article>section.wx-nu-mer{margin-top:10px}
.wx-legend{display:flex;flex-wrap:wrap;gap:4px 14px;font-size:12px;color:#5b6b78;margin:6px 0 4px}
.wx-legend i{display:inline-block;width:11px;height:11px;border-radius:3px;margin-right:5px;vertical-align:-1px}
.wx-legend i.prick{background:#fff;border:1px solid #b7c4cb;position:relative}.wx-legend i.prick:after{content:'';position:absolute;left:3px;top:3px;width:3px;height:3px;border-radius:50%;background:#5b6b78}
.wx-legend i.linje{height:0;border-top:2px solid #56707d;border-radius:0;width:16px;vertical-align:3px}.wx-legend i.bana{height:0;border-top:3px dashed #123452;border-radius:0;width:18px;vertical-align:3px}
.wx-natt{display:grid;grid-template-columns:minmax(70px,max-content) repeat(var(--n),minmax(13px,1fr));gap:2px;align-items:center;margin:4px 0 2px;overflow-x:auto}
.wx-natt>i{display:block;height:18px;border-radius:3px;position:relative}.wx-natt>i b{position:absolute;left:50%;top:50%;width:5px;height:5px;margin:-2.5px;border-radius:50%;background:#fff}
.wx-natt-h{font-size:10px;color:#5b6b78;text-align:left;font-variant-numeric:tabular-nums}
.wx-natt-sum{font-weight:700;color:#ab2836;margin-top:3px}.wx-natt-c{font-size:11px;font-weight:700;color:#ab2836;text-align:center;font-variant-numeric:tabular-nums;margin-top:3px}.wx-natt-c.noll{color:#b7c4cb;font-weight:400}
.wx-def{display:grid;gap:3px;margin:8px 0 4px;font-size:13px}.wx-def>div{display:grid;grid-template-columns:118px 1fr;gap:8px;align-items:baseline}
.wx-def dt{font-weight:700;display:flex;align-items:center;gap:6px;margin:0}.wx-def dd{margin:0;color:#33464f}
.wx-def i{flex:none;display:inline-block;width:12px;height:12px;border-radius:3px}.wx-def i.prick{background:#fff;border:1px solid #b7c4cb;position:relative}.wx-def i.prick:after{content:'';position:absolute;left:3px;top:3px;width:4px;height:4px;border-radius:50%;background:#5b6b78}
@media (max-width:420px){.wx-def>div{grid-template-columns:1fr;gap:0}}.wx-natt-namn{font-size:12px;padding-right:8px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.wx-radarrad{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:6px;margin:0 0 6px}
.wx-radarmini{margin:0}.wx-radarmini svg{width:100%;height:auto;aspect-ratio:3/4;display:block;border:1px solid #dfe7ea;border-radius:9px;background:#f6f8f9}.wx-radarmini figcaption{font-size:12px;color:#5b6b78;text-align:center;margin-top:2px}
@media (max-width:520px){.wx-radarrad{grid-template-columns:repeat(2,minmax(0,1fr))}}
.wx-par{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(100%,300px),1fr));gap:12px;margin:4px 0 8px}
.wx-par figure{margin:0}.wx-par figcaption{font-size:13px;margin:0 0 4px}
.wx-par figure figcaption small{display:block;color:#54677a}
.wx-par figure[data-kameraniva="2"] .wx-par-b{outline:2px solid #c36316}
.wx-par figure[data-kameraniva="1"] .wx-par-b{outline:2px solid #3777ad}
.wx-par-b{border-radius:8px}
.wx-par-b a{display:block;color:inherit;text-decoration:none}
.wx-par-b{display:grid;grid-template-columns:1fr 1fr;gap:6px}.wx-par-b img{width:100%;aspect-ratio:4/3;object-fit:cover;border-radius:8px;display:block;background:#e8edf0}.wx-par-b small{display:block;font-size:11px;color:#5b6b78;margin-top:2px}
.wx-ingen{aspect-ratio:4/3;border-radius:8px;background:#f2f5f6;display:grid;place-items:center;font-size:12px;color:#5b6b78;text-align:center;padding:6px}
.wx-varn{border-radius:12px;padding:9px 12px;margin:0 0 8px;font-size:14px}.wx-varn b{display:block}.wx-dialog .wx-varn small,.wx-varn small{display:block;font-size:12px;opacity:.85;color:inherit}.wx-varn span{display:block;font-size:13px;margin-top:3px}
.wx-sum .wx-sum-varn{color:#ffd27a}
.wx-skand{margin:0 0 10px}.wx-skand-karta{border:1px solid #dfe7ea;border-radius:12px;overflow:hidden;background:#eef4f8}
.wx-skand-svg{width:100%;height:auto;display:block;aspect-ratio:2320/2230}
.wx-skand-styr{display:flex;align-items:center;gap:10px;margin:8px 0 2px}.wx-skand-styr button{all:unset;cursor:pointer;flex:none;width:38px;height:38px;border-radius:50%;background:#123452;color:#fff;display:grid;place-items:center;font-size:14px}
.wx-skand-styr input{flex:1;min-width:0;accent-color:#123452}.wx-skand-styr span{flex:none;font-size:13px;font-weight:600;color:#123452;min-width:150px;text-align:right}
.wx-skand-print{display:none}
.wx-skand-vy{display:flex;gap:6px;margin:0 0 6px}.wx-skand-vy button{all:unset;cursor:pointer;font-size:13px;padding:6px 12px;border-radius:999px;background:#eef3f5;color:#123452}.wx-skand-vy button[aria-pressed=true]{background:#123452;color:#fff}
.wx-legend i.bana-hit{height:0;border-top:3px solid #123452;opacity:.5;border-radius:0;width:18px;vertical-align:3px}
.wx-plats{display:block;font-size:13px;color:#5b6b78;margin:0 0 6px}.wx-plats select{margin-left:8px}
.wx-ovr{margin:6px 0 0;font-size:14px}.wx-ovr summary{cursor:pointer;color:#123452;font-weight:600;padding:6px 0}
.wx-kap{scroll-margin-top:8px}
.wx-h4{font-size:15px;margin:14px 0 4px}
.wx-kartfig{margin:0 0 10px}.wx-kartram{border-radius:12px;border:1px solid #dfe7ea;overflow:hidden;background:#f6f8f9}.wx-karta{width:100%;height:auto;aspect-ratio:4/3;display:block}
.wx-kartfig figcaption{display:flex;flex-wrap:wrap;gap:4px 14px;font-size:12px;color:#5b6b78;margin-top:6px}
.wx-kartfig i{display:inline-block;width:10px;height:10px;border-radius:50%;margin-right:5px;vertical-align:-1px}.wx-kartfig i.ring{background:#fff;border:2px solid #123452;width:8px;height:8px}.wx-kartfig i.radar{border-radius:3px;background:linear-gradient(90deg,#80d4ff,#80d880,#fff38a)}
.wx-upplista{display:grid;gap:6px;margin:0 0 8px}
.wx-upp{display:grid;grid-template-columns:1fr 1.3fr;gap:10px;border:1px solid #dfe7ea;border-left:5px solid var(--wx);border-radius:12px;padding:9px 12px;background:#fff}
.wx-upp b{font-size:15px}.wx-upp small{display:block;color:#5b6b78;font-size:12px}.wx-upp-l b{font-size:14px}
@media print{.wx-print .wx-inneh button{background:none;padding:0 8px 0 0}.wx-print .wx-kap,.wx-print .wx-h4,.wx-print .wx-ord dt{break-after:avoid}.wx-print .wx-forkl{break-before:page}.wx-print section[data-prognos]{break-before:page}.wx-print .wx-skand{display:none}.wx-print .wx-skand-print{display:grid;grid-template-columns:1fr 1fr;gap:4mm}.wx-print .wx-skand-print figure{margin:0;break-inside:avoid}.wx-print .wx-skand-print svg{width:100%;height:auto;border:1px solid #dfe7ea;border-radius:6px}.wx-print .wx-skand-print figcaption{font-size:9pt;text-align:center}.wx-print .wx-skand-print .wx-legend{grid-column:1/-1}.wx-print .wx-par{grid-template-columns:1fr 1fr}.wx-print .wx-par figure,.wx-print .wx-natt,.wx-print .wx-radarrad,.wx-print .wx-varn{break-inside:avoid}.wx-print .wx-ovr{display:block}.wx-print .wx-ovr>*{display:block}.wx-print .wx-plats select{display:none}.wx-print .wx-line{break-inside:avoid}.wx-print .wx-upp,.wx-print .wx-kartfig{break-inside:avoid}.wx-print .wx-kartram{width:150mm;margin:0 auto}}
.wx-sum{background:#123452;color:#fff;border-radius:14px;padding:12px 14px;margin:8px 0 12px;font-size:15px;line-height:1.45}
.wx-sum b{color:#cfe3f3}
@media print{.wx-print .wx-sum{background:#123452!important;color:#fff!important;break-inside:avoid}}
.wx-forkl-ingress{margin:0 0 8px;font-size:14px}
.wx-intro{font-size:14px;color:#33464f;margin:8px 0 0;max-width:62ch}
.wx-kalla{display:flex;flex-wrap:wrap;gap:4px 12px;margin-top:5px;font-size:12px;color:#5b6b78}
.wx-tillit{display:inline-block;font-size:11px;font-weight:700;letter-spacing:.02em;border-radius:999px;padding:1px 8px;border:1px solid currentColor;margin-right:2px;white-space:nowrap}
.wx-t-matt{color:#1f6b3a}.wx-t-rapp{color:#3d5a6b}.wx-t-myndighet{color:#7a5c00}.wx-t-modell{color:#155a88}.wx-t-berakn{color:#ac5e00}.wx-t-grov{color:#6b6b6b}
.wx-metod-h{margin-top:18px!important;color:#123452}
.wx-formel{display:block;font:13px/1.5 ui-monospace,Menlo,Consolas,monospace;background:#f2f6f8;border-radius:8px;padding:6px 10px;margin:4px 0 6px;white-space:pre-wrap}
.wx-metod-tab td,.wx-metod-tab th{font-size:13px;vertical-align:top}
.wx-kallor{margin-top:22px}.wx-kallor dl{font-size:13px;margin:0}.wx-kallor dt{font-weight:700;margin-top:6px}.wx-kallor dd{margin:1px 0 0;color:#33464f}
.wx-slut{font-size:13px;color:#5b6b78;border-top:1px solid #dfe7ea;margin:14px 0 0;padding-top:8px}
@media print{.wx-print .wx-metod-tab,.wx-print .wx-formel,.wx-print .wx-kallor{break-inside:avoid}.wx-print .wx-metod-h{break-after:avoid}}
.wx-niva{border-left:5px solid var(--wx);background:#f7fafb;border-radius:10px;padding:8px 12px;margin:0 0 6px}
.wx-niva b{font-size:15px}.wx-niva ul{margin:4px 0 0;padding-left:18px;font-size:14px}.wx-niva li{margin:2px 0}
.wx-ord{margin:10px 0 6px;font-size:14px}.wx-ord dt{font-weight:700;margin-top:8px}.wx-ord dd{margin:2px 0 0}
.wx-uppm{background:#f4f8f9;border-radius:12px;padding:10px 12px;margin:0 0 8px;font-size:14px}
.wx-uppm>b{display:block;margin-bottom:6px}
.wx-uppm div{display:flex;gap:8px;align-items:flex-start;padding:3px 0}
.wx-uppm i{flex:none;width:10px;height:10px;border-radius:50%;margin-top:5px}
.wx-dagar{display:grid;grid-template-columns:repeat(5,minmax(0,1fr));gap:7px;margin:0 0 8px}
.wx-dag{display:flex;flex-direction:column;gap:6px;border:1px solid #dfe7ea;border-top:4px solid var(--wx,#647483);border-radius:10px;padding:9px;background:#f6f9fc}
.wx-dag-weather{font-size:13px;font-weight:600}.wx-dag-weather span{display:block;font-size:23px}
.wx-dag-n b{font-size:16px}.wx-dag-n small{color:#5b6b78;font-size:13px;margin-left:6px}
.wx-dag-p{display:flex;align-items:baseline;flex-wrap:wrap;gap:4px}
.wx-dag-p b{font-size:22px;line-height:1.05;font-variant-numeric:tabular-nums}.wx-dag-p small{font-size:12px;font-weight:600}
.wx-dag-i span{display:block;font-size:13px;font-weight:600}.wx-dag-i small{display:block;color:#5b6b78;font-size:12px}
.wx-dag-t{color:#123452!important;margin-top:2px}
@media (max-width:720px){.wx-dagar{grid-template-columns:repeat(auto-fit,minmax(min(100%,142px),1fr))}}
@media (max-width:360px){.wx-fram{grid-template-columns:1fr}}
@media print{.wx-print .wx-niva,.wx-print .wx-ord dd{break-inside:avoid}.wx-print .wx-dag{break-inside:avoid}.wx-print .wx-fram{grid-template-columns:repeat(3,1fr)}.wx-print .wx-kort,.wx-print .wx-uppm{break-inside:avoid}.wx-print .wx-kort-risk{font-size:14pt}}`;
    document.head.append(st);
  }
  async function forecast(w,target){
    if(!w)return;
    target.innerHTML='<small class="bas-loading" role="status">Hämtar SMHI:s luftprognos …</small>';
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
    out.addEventListener('click',e=>{
      const b=e.target.closest('[data-till]');
      if(b)out.querySelector(`[data-kap="${b.dataset.till}"]`)?.scrollIntoView({block:'start'});
      if(e.target.closest('[data-wx-now]')){
        const scroll=$('[data-tidslinje] .wx-hours-scroll');
        if(scroll)scroll.scrollLeft=scroll.scrollWidth;
      }
    });
    select.value=Engine.DO_LIST().includes(area)?area:'alla';
    let j,drawNr=0;
    framStil();
    function draw(){
      if(!j)return;
      print.disabled=true;
      const area=select.value,all=area==='alla',now=Date.parse(j.at)||Date.now();
      const ws=j.stations.filter(w=>all||doFor(w)===area).map(w=>{
        const [level,reason]=risk(w,now);return {...w,level,reason};
      }).sort((a,b)=>b.level-a.level||String(a.name).localeCompare(String(b.name),'sv'));
      const badge=i=>`<b style="color:${colors[i]}">${labels[i]}</b>`;
      const title=all?'Värmlands län':esc(area)+' Värmland';
      const nearby=j.frost.filter(f=>Array.isArray(f.ll)&&Engine.iVarmland(...f.ll));
      const iOmr=x=>all||!x.ll||doFor(x)===area;
      const line=(x,road)=>`<div class="wx-line"><b>${esc(arr(x.road))} ${esc(x.name)}</b> · ${esc(arr(x.text))} ${esc(arr(x.info))}<small>${road?'Uppdaterad':'Start'} ${time(x.time)}${x.end?' · slut '+time(x.end):''}</small></div>`;
      // Väglag och händelser: driftområdet först, sedan resten av länet (som i den ursprungliga rapporten)
      const lines=(items,road)=>{const egna=items.filter(iOmr),ovr=all?[]:items.filter(x=>!iOmr(x));
        return (egna.map(x=>line(x,road)).join('')||'<p>Inga uppgifter i driftområdet.</p>')+(ovr.length?`<details class="wx-ovr"><summary>Övriga Värmland · ${ovr.length}</summary>${ovr.map(x=>line(x,road)).join('')}</details>`:'')};
      const omr=all?'länet':area;
      const egna=new Set(ws.map(w=>w.id));
      const andra=[...j.stations.filter(w=>!egna.has(w.id)),...(Array.isArray(j.grannar)?j.grannar:[])].map(w=>({...w,level:risk(w,now)[0]}));
      const inst=j.installningar||null,natten=j.natten||null,bilder=j.nattbilder||{};
      const roadFor=new Map(ws.map(w=>[w.id,stationVag(w,area)]));
      const timmar=timlinjeData(ws,j.timmar,natten,null,now,j.prognos);
      const inneh=['Följ upp idag','Sedan igår','Kamerabilder','Prognos kommande dygn','Prognos 5 kommande dagar','Radar under natten','Vägar för friktionsmätning'];
      out.innerHTML=`<div class="wx-report-start"><h2>${title} · vinterläge</h2><small>Hämtat ${time(j.at)} · svensk tid · Trafikverket och SMHI</small>
        <nav class="wx-inneh" aria-label="Kapitel">${inneh.map((t,i)=>`<button type="button" data-till="${i+1}">${t}</button>`).join('')}</nav>
        ${j.errors.length?`<p class="bp-bad">Underlag saknas från ${esc(j.errors.join(', '))}</p>`:''}
        <section><div data-sum>${sammanfattning(ws,null,now,j.prognos,andra,omr,{natten,roadFor})}</div>
          <details class="wx-ovr wx-pdf-hide"><summary>SMHI:s varningar</summary><div data-varn><small class="bas-loading" role="status">Hämtar SMHI:s varningar …</small></div></details></section>
        <section class="wx-hours">${kapitel(2,inneh[1],`Timvärden sedan igår kl. 16 · ${mattTid(ws)}`, [['matt','Trafikverket VViS']])}
          <div data-tidslinje>${timlinjeHtml(timmar,false,roadFor)}</div>
          ${!Number.isFinite(j.timmar?.fran)&&ws.length?'<small>Äldre rapportunderlag. Sparade mätningar visas för de timmar som finns med i svaret.</small>':''}</section></div>
        <section>${kapitel(3,inneh[2],'Nattens bild och senaste tillgängliga bild per station.')}${kameraPar(ws,bilder,now,inst,natten,roadFor)}</section>
        <div class="wx-forecast-pages"><section class="wx-hours">${kapitel(4,inneh[3],'Timme för timme · de närmaste 24 timmarna.', [['berakn','BAS med SMHI:s luftprognos och VViS']])}
          <div data-framtimmar>${ws.length?'<small class="bas-loading" role="status">Hämtar SMHI:s prognos …</small>':'<p>Inga stationer i urvalet.</p>'}</div>
          <details class="wx-ovr wx-pdf-hide"><summary>Detaljer för kommande dygn</summary><div data-fram>${framHtml(ws,null,now)}</div>
          ${ws.length?`<h4 class="wx-h4">Nästa dygn per station · luft och vind</h4><label class="wx-plats">Prognosplats<select data-at>${ws.map((w,i)=>`<option value="${i}">${esc(w.name)}</option>`).join('')}</select></label><div data-forecast></div>`:''}
          <div data-narmast></div></details></section>
        <section data-prognos>${kapitel(5,inneh[4],`Väder och uppskattad halkrisk i ${esc(omr)}.`)}<div data-dygn>${dygnHtml(ws,null,now,j.prognos)}</div>
          <details class="wx-ovr wx-pdf-hide"><summary>Prognoskarta</summary><div data-skand></div></details></section></div>
        <section>${kapitel(6,inneh[5],'Nederbörd över Värmland i natt.')}${radarNattHtml(ws,natten,now)}
          <details class="wx-ovr wx-pdf-hide"><summary>Nattens risk per station och timme</summary>${nattHtml(ws,natten,now,inst)}</details></section>
        <section>${kapitel(7,inneh[6],'Vinterrelaterade trafikärenden och högsta bedömda halkrisk vägs samman.')}
          <div data-friktion>${friktionHtml(timmar,roadFor,j,area,now,null)}</div></section>
        <details class="wx-underlag wx-ovr wx-pdf-hide"><summary>Underlag, mätdata och källor</summary>
        <h4 class="wx-h4">Rapporterat väglag</h4>${lines(j.roads,true)}<h4 class="wx-h4">Trafikhändelser och planerade arbeten</h4>${lines(j.events,false)}
        <div class="wx-grid">${overview(ws)}<div><h4 class="wx-h4">${ws.length} VViS-stationer</h4>
          ${[3,2,1,0].map(i=>`<p>${badge(i)} · ${ws.filter(w=>w.level===i).length}</p>`).join('')}
          <small>${all?'':'Urval efter närmaste väg i driftområdet. '}Punkterna visar lokala indikationer. Låg risk betyder inte halkfritt. Kontrollera väglag och kameror.</small></div></div>
        <h4 class="wx-h4">Mätningar per station · °C</h4>${ws.length?table(['Station','Mätt','Vägyta','Luft','Dagg','Nederbörd','Risk'],ws.map(w=>[
          esc(w.id+' '+w.name),time(w.time),temp(w.t),temp(w.air),temp(w.dew),esc(({no:'Ingen',rain:'Regn',snow:'Snö',drizzle:'Duggregn',sleet:'Snöblandat',freezingRain:'Underkylt regn',freezingDrizzle:'Underkylt duggregn'})[w.rain]||w.rain||'–'),badge(w.level)+`<small>${esc(w.reason)}</small>`])):'Inga mätstationer i urvalet.'}
        <h4 class="wx-h4">Tjälmätare · Värmlands län</h4><small>Uppmätt marktemperatur per djup. Ingen beräkning av tjälgräns.</small>
        ${nearby.map(f=>`<div class="wx-line"><b>${esc(f.name)}</b> · ${time(f.time)}<div class="wx-depth">${f.profile.filter(([z])=>Number.isFinite(z)).map(([z,v])=>`<span>${fmt(z)} cm<b style="color:${valid(v)&&v<0?'#0068a9':'#654520'}">${temp(v)}</b></span>`).join('')}</div></div>`).join('')||'Inga mätare med koordinater i länet.'}
        <details class="wx-ovr wx-forkl"><summary>Så räknas det fram</summary>${forklaring()}</details>
        <section class="wx-kallor"><h4 class="wx-h4">Källor och tider</h4><dl data-kallor>${kallorHtml(j,ws,natten,bilder,{})}</dl></section></details>`;
      const nr=++drawNr,fram=$('[data-fram]'),dyg=$('[data-dygn]'),sum=$('[data-sum]'),narm=$('[data-narmast]'),varnEl=$('[data-varn]'),tidslinje=$('[data-tidslinje]');
      let fcSist=null,varnSist=null,kartklar=false;const kt={punkt:ws.length?undefined:null};
      const printKlar=()=>{if(nr===drawNr&&d.open&&j)print.disabled=!(kartklar&&(fcSist||!ws.length))};
      const kallor=()=>{const el=$('[data-kallor]');if(el)el.innerHTML=kallorHtml(j,ws,natten,bilder,kt)};
      const sumRita=()=>{sum.innerHTML=sammanfattning(ws,fcSist,now,j.prognos,andra,omr,{natten,varn:varnSist,roadFor})};
      if(!ws.length)kallor();
      if(ws.length)fcAll(ws,fc=>{
        if(nr!==drawNr||!d.open||!fram.isConnected)return;
        fcSist=fc;
        const data=timlinjeData(ws,j.timmar,natten,fc,now,j.prognos);
        const scroll=tidslinje.querySelector('.wx-hours-scroll'),vanster=scroll.scrollLeft,fokus=document.activeElement===scroll;
        tidslinje.innerHTML=timlinjeHtml(data,false,roadFor);
        const nyScroll=tidslinje.querySelector('.wx-hours-scroll');
        nyScroll.scrollLeft=vanster;
        if(fokus)nyScroll.focus({preventScroll:true});
        $('[data-framtimmar]').innerHTML=data.rader.some(({rad})=>rad.slice(data.bryt).some(Boolean))?timlinjeHtml(data,true,roadFor):'<small>Prognos saknas för perioden i stationernas underlag.</small>';
        $('[data-friktion]').innerHTML=friktionHtml(data,roadFor,j,area,now,fc);
        fram.innerHTML=framHtml(ws,fc,now);
        dyg.innerHTML=dygnHtml(ws,fc,now,j.prognos);
        narm.innerHTML=narmastHtml(ws,andra,fc,now,omr);
        sumRita();kt.punkt=refTid(fc)||null;kallor();printKlar();
      });
      varnFetch().then(v=>{if(nr!==drawNr||!varnEl.isConnected)return;varnSist=v;varnEl.innerHTML=varnHtml(v);sumRita();kt.varn=new Date().toISOString();kallor()}).catch(()=>{
        if(nr!==drawNr||!varnEl.isConnected)return;
        varnEl.innerHTML='<small>SMHI:s varningar kunde inte hämtas.</small>';
        kt.varn=null;kallor();
      });
      skandKarta($('[data-skand]'),ws,now,omr,ref=>{kt.karta=ref;kallor()}).finally(()=>{
        kartklar=true;printKlar();
      });
      if(ws.length){
        const place=$('[data-at]');
        place.onchange=()=>{const el=document.createElement('div');$('[data-forecast]').replaceChildren(el);forecast(ws[+place.value],el)};
        place.onchange();
      }
    }
    select.onchange=draw;
    const load=$('[data-load]');
    load.onclick=async()=>{
      load.disabled=print.disabled=true;out.innerHTML='';j=null;delete status.dataset.print;
      status.setAttribute('data-loading','');status.textContent='Hämtar vinterläget från Trafikverket …';
      try{
        const data=await Ark.get('vinter');
        if(!Array.isArray(data.stations))throw Error('Vinterrapport saknas på ansluten server.');
        if(!d.open)return;
        const list=key=>Array.isArray(data[key])?data[key]:[];
        j={...data,frost:list('frost'),roads:list('roads'),events:list('events'),errors:list('errors')};
        status.textContent='';draw();
      }catch(e){status.textContent=e.message+' Prova att hämta igen.'}finally{status.removeAttribute('data-loading');load.disabled=false}
    };
    print.onclick=async()=>{
      if(Date.now()-Date.parse(j.at)>600000){status.textContent='Hämta rapporten på nytt före utskrift.';return}
      const nr=drawNr;
      const copy=out.cloneNode(true);copy.className='wx-print';
      copy.querySelectorAll('label').forEach(l=>l.remove());copy.querySelectorAll('details').forEach(x=>{x.open=true});
      const bilder=[...copy.querySelectorAll('img[loading="lazy"]')];
      bilder.forEach(img=>img.loading='eager');
      document.body.append(copy);
      if(bilder.some(img=>!img.complete)){
        print.disabled=true;status.dataset.print=nr;status.setAttribute('data-loading','');status.textContent='Förbereder kamerabilder för PDF …';
        let timer;
        await Promise.race([Promise.allSettled(bilder.map(img=>img.decode())),new Promise(resolve=>{timer=setTimeout(resolve,5000)})]);
        clearTimeout(timer);
        if(status.dataset.print===String(nr)){delete status.dataset.print;status.removeAttribute('data-loading');status.textContent=''}
        if(!d.open||!j||nr!==drawNr){copy.remove();return}
        print.disabled=false;
      }
      document.body.classList.add('wx-printing');
      const cleanup=()=>{copy.remove();document.body.classList.remove('wx-printing')};
      window.addEventListener('afterprint',cleanup,{once:true});d.addEventListener('close',cleanup,{once:true});window.print();
    };
    load.click();
  }
  g.BasWinter={open,risk,forecastRows,riskAhead,dewPoint,framHtml,dygn,dygnHtml,dygnData,sammanfattning,phi,timmeSv,timlinjeData,timlinjeHtml,forklaring,vindDO,uppstroms,narmastHtml,riktning,nivaTimme,nattSamman,nattHtml,kameraPar,radarUrl,radarNattHtml,stationVag,friktionsval,varnLas,varnHtml,skandTider,precipFarg,isobarer,tryckCentra,banor,skandSvg};
})(window);
