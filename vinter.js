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
  const SMHI_PARAM='air_temperature,wind_speed,wind_from_direction,relative_humidity,precipitation_amount_mean,precipitation_amount_max,probability_of_precipitation,precipitation_frozen_part,predominant_precipitation_type_at_surface';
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
    return `${kapitel(2,'Läget nu och närmaste timmarna','Mätt just nu, och beräknat 3 och 6 timmar framåt.')}<div class="wx-fram">${kort}</div>
      ${lista.length?`<div class="wx-uppm"><b>Att uppmärksamma</b>${lista.slice(0,6).map(x=>`<div><i style="background:${colors[x.level]}"></i><span><b>${esc(x.w.name)}</b> · ${esc(x.text)}</span></div>`).join('')}${lista.length>6?`<small>och ${lista.length-6} till i tabellen nedan</small>`:''}</div>`:''}
      ${fel?`<small class="bp-bad">SMHI:s prognos saknas för ${fel} av ${ws.length} stationer.</small>`:''}
      <small>Vad hög och förhöjd risk innebär står i kapitel 8. +3 och +6 tim är beräknade, eftersom Trafikverket inte har någon öppen prognos för vägytan.</small>`;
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
    if(!fc)return {rader:[],kontroll:[],html:`${kapitel(4,'Kommande 5 dygn','Sannolikhet för halka per dygn, och förslag på kontrolldagar.')}<small>Hämtar SMHI:s prognos …</small>`};
    const kalib=prog?.kalib||{},verif=Array.isArray(prog?.verif)?prog.verif:[];
    const per=ws.map(w=>({w,m:dygn(w,fc.get(w.id),now,kalib[w.id])})).filter(x=>x.m.size);
    if(!per.length)return {rader:[],kontroll:[],html:`${kapitel(4,'Kommande 5 dygn','Sannolikhet för halka per dygn, och förslag på kontrolldagar.')}<small>SMHI:s prognos saknas för stationerna i urvalet.</small>`};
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
    return {rader,kontroll,html:`${kapitel(4,'Kommande 5 dygn','Sannolikhet för halka per dygn, och förslag på kontrolldagar.')}${kontroll.length?`<div class="wx-uppm"><b>Förslag på kontrolldagar</b>${kontroll.map(r=>`<div><i style="background:${colors[r.p>=0.6?3:2]}"></i><span><b>${esc(r.namn)}</b> · ${r.sno>=3?`snö ca ${fmt(r.sno)} cm`:`halka ${pct(r.p)} %`}</span></div>`).join('')}</div>`:''}
      <div class="wx-dagar">${rader.map(r=>r.html).join('')}</div>
      <small>Procenten och kontrolldagarna förklaras i kapitel 8.</small>
      <small>${kontrollText(verif,prog)}</small>`};
  }
  // ---------- Sammanfattning överst: det en projektledare vill veta först ----------
  function sammanfattning(ws,fc,now,prog,andra=[],omr='driftområdet'){
    const n=ws.length,hog=ws.filter(w=>w.level===3).length,forh=ws.filter(w=>w.level===2).length;
    const nu=hog?`hög risk på ${hog} av ${n} stationer`:forh?`förhöjd risk på ${forh} av ${n} stationer`:ws.some(w=>w.level===1)?'ingen station har hög eller förhöjd risk':'mätningar saknas';
    const rad=[`<b>Nu:</b> ${nu}.`];
    if(!fc)rad.push('<b>Kommande dygn:</b> hämtar SMHI:s prognos …');
    else{
      const d=dygnData(ws,fc,now,prog),lista=a=>a.length>1?a.slice(0,-1).join(', ')+' och '+a[a.length-1]:a[0];
      const trolig=d.rader.filter(r=>r.p>=0.6).map(r=>r.namn.toLowerCase());
      rad.push(trolig.length?`<b>Trolig halka:</b> ${esc(lista(trolig))}.`:`<b>Kommande 5 dygn:</b> ingen trolig halka.`);
      const pv=pavagRad(ws,andra,fc,now,omr);if(pv)rad.push(pv);
      if(d.kontroll.length)rad.push(`<b>Kontrolldagar:</b> ${esc(lista(d.kontroll.map(r=>`${r.namn.toLowerCase()} (${r.sno>=3?`snö ca ${r.sno} cm`:`halka ${Math.round(r.p*100)} %`})`)))}.`);
    }
    return `${kapitel(1,'Sammanfattning','Det viktigaste, på en minut.')}<div class="wx-sum">${rad.map(r=>`<div>${r}</div>`).join('')}</div>`;
  }
  function kontrollText(verif,prog){
    const ok=verif.filter(v=>v.n>=20&&v.traff!=null);
    if(!prog)return 'Säkerhet i procent visas när Vinter.gs är installerad och har jämfört BAS prognoser med VViS i några dygn.';
    if(!ok.length)return `BAS sparar sina prognoser sedan ${prog.sedan?esc(prog.sedan):'i dag'} och jämför dem med VViS. Säkerheten i procent visas när minst 20 stationsdygn per prognosdygn är kontrollerade.`;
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
  function karta(ws,upp,now,omr){
    const alla=[...ws.filter(w=>w.ll).map(w=>sw(w.ll)),...upp.lista.map(x=>sw(x.w.ll))];
    if(!alla.length)return '';
    // Utsnitt runt stationerna, liggande format (4:3) så att kartan blir lugn på både mobil och A4
    const m=35000;let E0=Math.min(...alla.map(p=>p[0]))-m,E1=Math.max(...alla.map(p=>p[0]))+m,N0=Math.min(...alla.map(p=>p[1]))-m,N1=Math.max(...alla.map(p=>p[1]))+m;
    if((E1-E0)/(N1-N0)<4/3){const d=((N1-N0)*4/3-(E1-E0))/2;E0-=d;E1+=d}else{const d=((E1-E0)*3/4-(N1-N0))/2;N0-=d;N1+=d}
    const W=E1-E0,H=N1-N0,r=W/150,P=ll=>{const [E,N]=sw(ll);return [E,-N]};
    const ring=(g.DO_GRANSER?.lan||[]).map(P),inre=(g.DO_GRANSER?.inre||[]).map(l=>l.map(P)),etik=g.DO_GRANSER?.etiketter||[];
    const path=pts=>pts.length?'M'+pts.map(p=>p[0].toFixed(0)+','+p[1].toFixed(0)).join(' L'):'';
    const txt=(x,y,t,st,f='#123452')=>`<text x="${x.toFixed(0)}" y="${y.toFixed(0)}" font-size="${(r*st).toFixed(0)}" text-anchor="middle" fill="${f}" stroke="#fff" stroke-width="${(r*0.9).toFixed(0)}" stroke-linejoin="round" paint-order="stroke">${esc(t)}</text>`;
    // Vindpil i hörnet: pekar dit vädret är på väg
    let pil='';
    if(upp.vind){const a=(upp.vind.fran+180)*Math.PI/180,R=r*5.2,cx=E1-R-r*2.2,cy=-N1+R+r*2.2,sx=Math.sin(a),sy=-Math.cos(a),qx=-sy,qy=sx,L=R*0.62;
      const p=(k,q)=>`${(cx+sx*L*k+qx*R*q).toFixed(0)},${(cy+sy*L*k+qy*R*q).toFixed(0)}`;
      pil=`<g><circle cx="${cx.toFixed(0)}" cy="${cy.toFixed(0)}" r="${R.toFixed(0)}" fill="#fff" fill-opacity="0.92" stroke="#cfdbe0" stroke-width="${(r*0.25).toFixed(0)}"/>
        <path d="M${p(-1,0)} L${p(0.25,0)}" stroke="#123452" stroke-width="${(r*0.9).toFixed(0)}" stroke-linecap="round"/><path d="M${p(1,0)} L${p(0.1,0.32)} L${p(0.1,-0.32)} Z" fill="#123452"/>
        ${txt(cx,cy+R+r*3.2,'Vind',2.6,'#5b6b78')}</g>`}
    return `<svg class="wx-karta" viewBox="${E0.toFixed(0)} ${(-N1).toFixed(0)} ${W.toFixed(0)} ${H.toFixed(0)}" role="img" aria-label="Karta med radar och stationer">
      <rect x="${E0.toFixed(0)}" y="${(-N1).toFixed(0)}" width="${W.toFixed(0)}" height="${H.toFixed(0)}" fill="#f6f8f9"/>
      <image href="${RADAR.url}?t=${Math.floor(now/300000)}" x="${RADAR.e0}" y="${-RADAR.n0}" width="${(RADAR.w*RADAR.px).toFixed(0)}" height="${(RADAR.h*RADAR.px).toFixed(0)}" opacity="0.55" preserveAspectRatio="none"/>
      ${inre.map(l=>`<path d="${path(l)}" fill="none" stroke="#9fb3bc" stroke-width="${(r*0.25).toFixed(0)}" stroke-dasharray="${(r*1.2).toFixed(0)} ${(r*0.8).toFixed(0)}"/>`).join('')}
      <path d="${path(ring)}Z" fill="none" stroke="#6f8a97" stroke-width="${(r*0.4).toFixed(0)}"/>
      ${etik.map(e=>{const [X,Y]=P([e.lat,e.lon]);return e.namn===omr?txt(X,Y,e.namn.toUpperCase(),3.8,'#123452'):txt(X,Y,e.namn,3,'#8197a2')}).join('')}
      ${ws.filter(w=>w.ll).map(w=>{const [X,Y]=P(w.ll);return `<circle cx="${X.toFixed(0)}" cy="${Y.toFixed(0)}" r="${(r*1.25).toFixed(0)}" fill="${colors[w.level]}" stroke="#fff" stroke-width="${(r*0.45).toFixed(0)}"/>`}).join('')}
      ${upp.lista.map(x=>{const [X,Y]=P(x.w.ll);return `<circle cx="${X.toFixed(0)}" cy="${Y.toFixed(0)}" r="${(r*1.5).toFixed(0)}" fill="#fff" stroke="${colors[x.w.level]}" stroke-width="${(r*0.75).toFixed(0)}"/>${txt(X,Y-r*2.8,x.w.name,3.4)}`}).join('')}
      ${pil}
    </svg>`;
  }
  function pavagHtml(ws,andra,fc,now,omr){
    if(!fc)return kapitel(3,'På väg in','Vad som händer i vindriktningen just nu.')+'<small>Hämtar SMHI:s prognos för vinden …</small>';
    const upp=uppstroms(ws,andra,vindDO(ws,fc,now));
    const head=kapitel(3,'På väg in','Vad som händer i vindriktningen just nu, och om det kan nå '+omr+'.');
    if(!upp.vind)return head+'<p>Vindriktningen saknas i SMHI:s prognos.</p>';
    const fran=riktning(upp.vind.fran),lugnt=!upp.vind||upp.vind.fart<3;
    const rad=upp.lista.map(x=>{const t=tim(x.narmast,upp.vind.fart),w=x.w;
      return `<div class="wx-upp" style="--wx:${colors[w.level]}"><div><b>${esc(w.name)}</b><small>${Math.round(x.km)} km ${riktning(x.mot)} om ${esc(omr)}</small></div>
        <div class="wx-upp-l"><b style="color:${colors[w.level]}">${w.level===3?'Hög risk':w.level===2?'Förhöjd risk':w.level===1?'Ingen träff':'Okänt'}</b><small>${esc(nedTxt(w))} · vägyta ${temp(w.t)}</small><small>${!t?'Rör sig långsamt':w.level>=2?'Kan nå '+esc(omr)+' '+t:'Ca '+t.replace(/^om ca /,'').replace(/^inom /,'')+' bort'}</small></div></div>`}).join('');
    return head+`<p class="wx-lead">Vädret kommer från <b>${fran}</b>${lugnt?' och rör sig långsamt':`, ca ${Math.round(upp.vind.fart*3.6/5)*5} km/h`}. ${upp.lista.length?'Stationerna nedan ligger i den riktningen.':'Det finns inga VViS-stationer i den riktningen inom 180 km.'}</p>
      <figure class="wx-kartfig"><div class="wx-kartram">${karta(ws,upp,now,omr)}</div><figcaption><span><i style="background:${colors[3]}"></i>Stationer i ${esc(omr)}</span><span><i class="ring"></i>Stationer uppströms</span><span><i class="radar"></i>Nederbörd just nu (SMHI:s radar)</span></figcaption></figure>
      ${rad?`<div class="wx-upplista">${rad}</div>`:''}
      <small>Tiden är grov: avståndet delat med vindens fart några hundra meter upp. Norska stationer finns inte i Trafikverkets data. Lokala snöbyar, till exempel från Vänern, fångas inte.</small>`;
  }
  function pavagRad(ws,andra,fc,now,omr){
    if(!fc)return '';
    const upp=uppstroms(ws,andra,vindDO(ws,fc,now));
    if(!upp.vind)return '';
    const fran=riktning(upp.vind.fran),risk=upp.lista.filter(x=>x.w.level>=2);
    if(!risk.length)return `<b>På väg in:</b> lugnt i vindriktningen (${fran}).`;
    const x=risk[0],t=tim(x.narmast,upp.vind.fart);
    return `<b>På väg in från ${fran}:</b> ${esc(nedTxt(x.w))} och ${x.w.level===3?'hög':'förhöjd'} risk vid ${esc(risk.slice(0,2).map(r=>r.w.name).join(' och '))}${t?', kan nå '+esc(omr)+' '+t:''}.`;
  }
  // Kapitelrubrik: nummer, titel och en rad om vad kapitlet svarar på
  const kapitel=(nr,titel,lead)=>`<div class="wx-kap" data-kap="${nr}"><span>${nr}</span><div><h3>${titel}</h3>${lead?`<small>${lead}</small>`:''}</div></div>`;

  // ---------- Så bedöms halkrisken (förklaring för läsaren) ----------
  function forklaring(){
    const niva=(i,rubrik,rader)=>`<div class="wx-niva" style="--wx:${colors[i]}"><b style="color:${colors[i]}">${rubrik}</b><ul>${rader.map(r=>`<li>${r}</li>`).join('')}</ul></div>`;
    return `${kapitel(8,'Så bedöms halkrisken','Villkoren och gränserna bakom nivåerna, och vad orden i rapporten betyder.')}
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
        <dt>På väg in</dt><dd>VViS-stationer 20–180 km bort i den riktning vädret kommer ifrån, även i grannlänen. Riktningen och farten kommer från SMHI:s vindprognos. Tiden är avståndet delat med farten och är grov. Färgen i kartan är SMHI:s radar, som visar var det faller nederbörd just nu.</dd>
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
.wx-kap{display:flex;gap:12px;align-items:flex-start;margin:4px 0 12px}
.wx-kap>span{flex:none;width:28px;height:28px;border-radius:50%;background:#123452;color:#fff;font-weight:700;display:grid;place-items:center;font-size:14px;margin-top:1px}
.wx-kap h3{margin:0!important;font-size:19px;line-height:1.25;border:0!important;padding:0!important}.wx-kap small{display:block;color:#5b6b78;font-size:13px;margin-top:2px}
.wx-lead{margin:0 0 10px;font-size:15px}
.wx-inneh{display:flex;flex-wrap:wrap;gap:6px;margin:12px 0 16px}
.wx-inneh button{all:unset;cursor:pointer;display:inline-flex;align-items:center;gap:6px;font-size:13px;color:#123452;background:#eef3f5;border-radius:999px;padding:5px 11px 5px 5px}
.wx-inneh button:hover{background:#dfe9ee}.wx-inneh button span{width:20px;height:20px;border-radius:50%;background:#123452;color:#fff;font-size:11px;font-weight:700;display:grid;place-items:center}
section[data-sum],section[data-fram],section[data-pavag],section[data-dygn],.wx-dialog article>section{margin-top:22px}
.wx-kap{scroll-margin-top:8px}
.wx-h4{font-size:15px;margin:14px 0 4px}
.wx-kartfig{margin:0 0 10px}.wx-kartram{border-radius:12px;border:1px solid #dfe7ea;overflow:hidden;background:#f6f8f9}.wx-karta{width:100%;height:auto;aspect-ratio:4/3;display:block}
.wx-kartfig figcaption{display:flex;flex-wrap:wrap;gap:4px 14px;font-size:12px;color:#5b6b78;margin-top:6px}
.wx-kartfig i{display:inline-block;width:10px;height:10px;border-radius:50%;margin-right:5px;vertical-align:-1px}.wx-kartfig i.ring{background:#fff;border:2px solid #123452;width:8px;height:8px}.wx-kartfig i.radar{border-radius:3px;background:linear-gradient(90deg,#80d4ff,#80d880,#fff38a)}
.wx-upplista{display:grid;gap:6px;margin:0 0 8px}
.wx-upp{display:grid;grid-template-columns:1fr 1.3fr;gap:10px;border:1px solid #dfe7ea;border-left:5px solid var(--wx);border-radius:12px;padding:9px 12px;background:#fff}
.wx-upp b{font-size:15px}.wx-upp small{display:block;color:#5b6b78;font-size:12px}.wx-upp-l b{font-size:14px}
@media print{.wx-print .wx-inneh button{background:none;padding:0 8px 0 0}.wx-print .wx-kap,.wx-print .wx-h4,.wx-print .wx-ord dt{break-after:avoid}.wx-print .wx-forkl{break-before:page}.wx-print section[data-pavag]{break-before:page}.wx-print .wx-line{break-inside:avoid}.wx-print .wx-upp,.wx-print .wx-kartfig{break-inside:avoid}.wx-print .wx-kartram{width:150mm;margin:0 auto}}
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
    out.addEventListener('click',e=>{const b=e.target.closest('[data-till]');if(b)out.querySelector(`[data-kap="${b.dataset.till}"]`)?.scrollIntoView({behavior:'smooth',block:'start'})});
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
      const var_=all?'länet':'driftområdet',omr=all?'länet':area;
      const egna=new Set(ws.map(w=>w.id));
      const andra=[...j.stations.filter(w=>!egna.has(w.id)),...(Array.isArray(j.grannar)?j.grannar:[])].map(w=>({...w,level:risk(w,now)[0]}));
      const inneh=[[1,'Sammanfattning'],[2,'Läget nu'],[3,'På väg in'],[4,'Kommande 5 dygn'],[5,'Kameror'],[6,'Väglag'],[7,'Underlag'],[8,'Så bedöms risken']];
      out.innerHTML=`<h2>${title} · vinterläge</h2><small>Hämtat ${time(j.at)} · svensk tid · Trafikverket och SMHI</small>
        <nav class="wx-inneh" aria-label="Kapitel">${inneh.map(([n,t])=>`<button type="button" data-till="${n}"><span>${n}</span>${t}</button>`).join('')}</nav>
        ${j.errors.length?`<p class="bp-bad">Underlag saknas från ${esc(j.errors.join(', '))}</p>`:''}
        <section data-sum>${sammanfattning(ws,null,now,j.prognos,andra,omr)}</section>
        <section data-fram>${framHtml(ws,null,now)}</section>
        <section data-pavag>${pavagHtml(ws,andra,null,now,omr)}</section>
        <section data-dygn>${dygnHtml(ws,null,now,j.prognos)}</section>
        <section>${kapitel(5,'Kameror','Bilder från '+(riskKameror.length?'stationerna med risk':'driftområdets stationer')+`, ${cameras.length} av ${allaKameror.length}.`)}<div class="wx-photos">${cameras.map(w=>`<figure><figcaption>${esc(w.name)} · ${badge(w.level)}<small>Bildtid ${time(w.photoTime)} ${!(now-Date.parse(w.photoTime)<1800000)?'· kontrollera ålder':''}</small></figcaption><a target="_blank" rel="noopener noreferrer" href="${esc(w.photo)}"><img alt="Öppna kameran" referrerpolicy="no-referrer" src="${esc(w.photo)}"></a></figure>`).join('')}</div>${!cameras.length?'Inga kameror i urvalet.':''}</section>
        <section>${kapitel(6,'Väglag och trafikhändelser','Det som Trafikverket har rapporterat i '+var_+'.')}<h4 class="wx-h4">Väglag</h4>${lines(j.roads,true)}<h4 class="wx-h4">Trafikhändelser och planerade arbeten</h4>${lines(j.events,false)}</section>
        <section>${kapitel(7,'Underlag','Mätningarna per station och tjälen, för den som vill granska.')}<h4 class="wx-h4">Mätningar per station · °C</h4>${ws.length?table(['Station','Mätt','Vägyta','Luft','Dagg','Nederbörd','Risk'],ws.map(w=>[
          esc(w.id+' '+w.name),time(w.time),temp(w.t),temp(w.air),temp(w.dew),esc(({no:'Ingen',rain:'Regn',snow:'Snö',drizzle:'Duggregn',sleet:'Snöblandat',freezingRain:'Underkylt regn',freezingDrizzle:'Underkylt duggregn'})[w.rain]||w.rain||'–'),badge(w.level)+`<small>${esc(w.reason)}</small>`])):'Inga mätstationer i urvalet.'}
        <h4 class="wx-h4">Tjälmätare · Värmlands län</h4><small>Uppmätt marktemperatur per djup. Ingen beräkning av tjälgräns.</small>
        ${nearby.map(f=>`<div class="wx-line"><b>${esc(f.name)}</b> · ${time(f.time)}<div class="wx-depth">${f.profile.filter(([z])=>Number.isFinite(z)).map(([z,v])=>`<span>${fmt(z)} cm<b style="color:${valid(v)&&v<0?'#0068a9':'#654520'}">${temp(v)}</b></span>`).join('')}</div></div>`).join('')||'Inga mätare med koordinater i länet.'}</section>
        <section class="wx-forkl">${forklaring()}</section>
        <small>Underlag från Trafikverket (VViS, kameror, väglag, trafikhändelser) och SMHI (prognos och radar). Kontrollera mättiderna. Rapporten är ett ögonblicksfoto.</small>`;
      const nr=++drawNr,fram=$('[data-fram]'),dyg=$('[data-dygn]'),sum=$('[data-sum]'),pv=$('[data-pavag]');
      if(ws.length)fcAll(ws,fc=>{if(nr!==drawNr||!fram.isConnected)return;fram.innerHTML=framHtml(ws,fc,now);pv.innerHTML=pavagHtml(ws,andra,fc,now,omr);dyg.innerHTML=dygnHtml(ws,fc,now,j.prognos);sum.innerHTML=sammanfattning(ws,fc,now,j.prognos,andra,omr)});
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
  g.BasWinter={open,risk,forecastRows,riskAhead,dewPoint,framHtml,dygn,dygnHtml,dygnData,sammanfattning,phi,timmeSv,forklaring,vindDO,uppstroms,pavagHtml,riktning};
})(window);
