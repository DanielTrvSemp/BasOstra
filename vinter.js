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
    return `${kapitel(3,'Läget nu och närmaste timmarna','Mätt just nu, och beräknat 3 och 6 timmar framåt.')}<div class="wx-fram">${kort}</div>
      ${lista.length?`<div class="wx-uppm"><b>Att uppmärksamma</b>${lista.slice(0,6).map(x=>`<div><i style="background:${colors[x.level]}"></i><span><b>${esc(x.w.name)}</b> · ${esc(x.text)}</span></div>`).join('')}${lista.length>6?`<small>och ${lista.length-6} till i tabellen nedan</small>`:''}</div>`:''}
      ${fel?`<small class="bp-bad">SMHI:s prognos saknas för ${fel} av ${ws.length} stationer.</small>`:''}
      <small>Vad hög och förhöjd risk innebär står i kapitel 7. +3 och +6 tim är beräknade, eftersom Trafikverket inte har någon öppen prognos för vägytan.</small>`;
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
      // SMHI:s precipitation_amount_mean är mängden under tidssteget (1, 3 eller 6 timmar), inte per timme
      const rate=num(d.precipitation_amount_mean)||0,frozen=Math.max(0,Math.min(1,(num(d.precipitation_frozen_part)??-9)/100));
      const dew=dewPoint(air,num(d.relative_humidity));
      const pCold=phi((0-est)/sd),pFz=code===3||code===12?pop:0,pWet=pop*pCold;
      // Frost: vägytan under 0 °C och under daggpunkten. Felet i skillnaden yta–daggpunkt är mindre än i själva temperaturen.
      const pFrost=dew!=null?phi((0-est)/sd)*phi((dew-est)/Math.min(2,0.8+0.01*h))*(1-pop):0;
      const p=Math.max(pFz,pWet,pFrost);
      const k=dagKey(r.t),x=out.get(k)||{p:0,orsak:'',estMin:null,estMax:null,mm:0,snoCm:0,popMax:0,typ:null,timmar:0};
      if(p>x.p){x.p=p;x.orsak=pFz>=pWet&&pFz>=pFrost?'underkyld nederbörd':pWet>=pFrost?'nederbörd på kall vägyta':'frost'}
      x.estMin=x.estMin==null?est:Math.min(x.estMin,est);x.estMax=x.estMax==null?est:Math.max(x.estMax,est);
      const mm=rate;x.mm+=mm;x.snoCm+=mm*(code===5||code===6||code===7||code===8||code===9?Math.max(frozen,code===5?0.9:0.5):frozen);
      x.popMax=Math.max(x.popMax,pop);if(rate>=0.1&&code&&(!x.typ||code===3||code===12))x.typ=PTYP[code]||'Nederbörd';
      x.timmar+=dt;out.set(k,x);
    }
    return out;
  }
  const NIV=[[0.6,3,'Trolig halka'],[0.3,2,'Möjlig halka'],[0,1,'Liten risk']];
  function dygnHtml(ws,fc,now,prog){return dygnData(ws,fc,now,prog).html}
  function dygnData(ws,fc,now,prog){
    if(!fc)return {rader:[],kontroll:[],html:`<small>Hämtar SMHI:s prognos …</small>`};
    const kalib=prog?.kalib||{},verif=Array.isArray(prog?.verif)?prog.verif:[];
    const per=ws.map(w=>({w,m:dygn(w,fc.get(w.id),now,kalib[w.id])})).filter(x=>x.m.size);
    if(!per.length)return {rader:[],kontroll:[],html:`<small>SMHI:s prognos saknas för stationerna i urvalet.</small>`};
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
    return {rader,kontroll,html:`${kontroll.length?`<div class="wx-uppm"><b>Förslag på kontrolldagar</b>${kontroll.map(r=>`<div><i style="background:${colors[r.p>=0.6?3:2]}"></i><span><b>${esc(r.namn)}</b> · ${r.sno>=3?`snö ca ${fmt(r.sno)} cm`:`halka ${pct(r.p)} %`}</span></div>`).join('')}</div>`:''}
      <div class="wx-dagar">${rader.map(r=>r.html).join('')}</div>
      <small>Procenten och kontrolldagarna förklaras i kapitel 7.</small>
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
    let forst=-1,hog=0,min=null,minW=null,minH=null;const neder={};
    for(const x of rader){
      let harHog=false;
      x.r.forEach((v,i)=>{
        if(!v)return;
        const n=nivaTimme(v);
        if(n===3){harHog=true;if(forst<0||i<forst)forst=i}
        if(valid(v[0])&&(min==null||v[0]<min)){min=v[0];minW=x.w;minH=natt.h[i]}
        if(v[2])(neder[v[2]]=neder[v[2]]||new Set()).add(i);
      });
      if(harHog)hog++;
    }
    const typ=Object.keys(neder).sort((a,b)=>neder[b].size-neder[a].size)[0];
    let ned='uppehåll';
    if(typ){const t=[...neder[typ]].sort((a,b)=>a-b);ned=`${NTYP[typ]} kl. ${natt.h[t[0]]}–${String((+natt.h[t[t.length-1]]+1)%24).padStart(2,'0')}`}
    return {n:rader.length,hog,forst:forst>=0?natt.h[forst]:null,min,minNamn:minW?.name,minH,neder:ned};
  }
  const nattRad=ns=>!ns?'inga sparade mätningar ännu':`${ns.hog?`hög risk från kl. ${ns.forst} vid ${ns.hog} av ${ns.n} stationer`:'ingen station hade hög risk'}, lägsta vägyta ${temp(ns.min)} (${ns.minNamn} kl. ${ns.minH}), ${ns.neder}`;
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
    const head=kapitel(2,'Natten',`Kl. ${p2(kl[0])}–${p2(kl[1])}${natt?.pagar?', pågår':''}: hur det har varit, timme för timme.`);
    if(!natt)return head+'<p class="wx-lead">Natten visas när Vinter.gs version 3 är installerad. Den sparar mätningarna varje timme.</p>';
    const ns=nattSamman(natt,ws),rader=ws.filter(w=>natt.st?.[w.id]);
    if(!rader.length)return head+'<p class="wx-lead">Inga sparade mätningar för natten ännu. Vinter.gs sparar varje timme från installationen.</p>';
    const fran=Date.parse(natt.fran),idx=h=>natt.h.indexOf(h),tider=[['22','kl. 22'],['01','kl. 01'],['04','kl. 04']].filter(([h])=>idx(h)>=0);
    const grid=`<div class="wx-natt" style="--n:${natt.h.length}"><span></span>${natt.h.map((h,i)=>`<span class="wx-natt-h">${i%2?'':h}</span>`).join('')}
      ${rader.map(w=>`<span class="wx-natt-namn">${esc(w.name)}</span>${natt.st[w.id].map((v,i)=>{const n=nivaTimme(v);return `<i style="background:${v?colors[n]:'#e8edf0'}" title="${esc(w.name)} kl. ${natt.h[i]} · ${v?labels[n]+' · vägyta '+temp(v[0])+(v[2]?' · '+NTYP[v[2]]:''):'mätning saknas'}">${v&&v[2]?'<b></b>':''}</i>`}).join('')}`).join('')}</div>`;
    const radar=tider.map(([h,txt])=>radarMini(ws,radarUrl(fran+idx(h)*3600000),txt,w=>nivaTimme(natt.st?.[w.id]?.[idx(h)]))).join('')+radarMini(ws,RADAR.url+'?t='+Math.floor(now/300000),'Nu',w=>w.level);
    return head+`<p class="wx-lead">${esc(nattRad(ns).replace(/^./,m=>m.toUpperCase()))}.</p>${grid}
      <div class="wx-legend">${[3,2,1].map(i=>`<span><i style="background:${colors[i]}"></i>${labels[i]==='Hög'?'Hög risk':labels[i]==='Förhöjd'?'Förhöjd risk':'Ingen träff'}</span>`).join('')}<span><i style="background:#e8edf0"></i>Mätning saknas</span><span><i class="prick"></i>Nederbörd</span></div>
      <h4 class="wx-h4">Radar under natten</h4><div class="wx-radarrad">${radar}</div>
      <small>Färgen i rutorna följer samma regler som Läget nu, timme för timme. Radarbilderna är SMHI:s, prickarna stationernas risk den timmen.</small>`;
  }
  // ---------- Kamerabilder natt och nu ----------
  function kameraPar(ws,bilder,now,inst){
    const alla=ws.filter(w=>/^https:\/\/api\.trafikinfo\.trafikverket\.se\//.test(w.photo));
    if(!alla.length)return '<p>Inga kameror vid driftområdets stationer.</p>';
    const par=alla,harNatt=par.some(w=>bilder?.[w.id]);
    const bild=(src,tid,txt,lank)=>src?`<div><a target="_blank" rel="noopener noreferrer" href="${esc(lank||src)}"><img alt="${esc(txt)}" referrerpolicy="no-referrer" src="${esc(src)}"></a><small>${esc(txt)} · ${time(tid)}</small></div>`:`<div class="wx-ingen"><span>${esc(txt)}: ingen bild</span></div>`;
    return `<h4 class="wx-h4">Kamerabilder natt och nu</h4><div class="wx-par">${par.map(w=>{const b=bilder?.[w.id];
      return `<figure><figcaption><b>${esc(w.name)}</b> · <b style="color:${colors[w.level]}">${labels[w.level]}</b></figcaption><div class="wx-par-b">${bild(b&&/^data:image\/jpeg;base64,/.test(b.src)?b.src:null,b?.tid,'Natten')}${bild(w.photo,w.photoTime,'Nu',w.photo)}</div></figure>`}).join('')}</div>
      ${harNatt?'<small>Jämför bilderna: är vägen plogad och sandad/saltad sedan natten?</small>':`<small>${inst?`Nattbilden sparas kl. ${String(inst.bildKl).padStart(2,'0')} för ${esc((inst.bildDo||['Östra']).join(', '))}. Den syns från första natten efter installationen.`:'Nattbilden visas när Vinter.gs version 3 är installerad.'}</small>`}`;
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
      .then(j=>{const t=j.timeSeries?.[0]||{};return {time:t.time,start:t.intervalParametersStartTime,v:(t.data?.[par]||[]).map(x=>x===9999?null:x)}});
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
  function skandSvg(k,ramar,grid,karta,valda,omr){
    const [e0,e1,n0,n1]=karta.r,W=e1-e0,H=n1-n0,f=ramar[k];
    const dec=a=>{const p=[];let x=0,y=0;for(let i=0;i<a.length;i+=2){x+=a[i];y+=a[i+1];p.push([x,-y])}return p};
    const land=karta.land.map(a=>'M'+dec(a).map(p=>p.join(',')).join('L')+'Z').join('');
    const grans=karta.grans.map(a=>'M'+dec(a).map(p=>p.join(',')).join('L')).join('');
    const lan=(g.DO_GRANSER?.lan||[]).map(ll=>{const [E,N]=sw(ll);return [(E/1000).toFixed(0),(-N/1000).toFixed(0)].join(',')}).join('L');
    const bana=valda.map(ch=>{const pts=ch.p.map(p=>`${p.x.toFixed(0)},${p.y.toFixed(0)}`).join(' ');const sist=ch.p[ch.p.length-1],fore=ch.p[ch.p.length-2];
      const ang=Math.atan2(sist.y-fore.y,sist.x-fore.x)*180/Math.PI;
      const dag=ch.p.filter((p,i)=>i&&timmeSv(p.t)>=12&&timmeSv(p.t)<18);
      return `<polyline points="${pts}" fill="none" stroke="#123452" stroke-width="8" stroke-dasharray="22 14" stroke-linecap="round" opacity=".8"/>${ch.p.map(p=>`<circle cx="${p.x.toFixed(0)}" cy="${p.y.toFixed(0)}" r="${p.k===k?18:9}" fill="${p.k===k?'#ab2836':'#123452'}" stroke="#fff" stroke-width="4"/>`).join('')}
        <path d="M0,-20 L40,0 L0,20 Z" fill="#123452" transform="translate(${sist.x.toFixed(0)},${sist.y.toFixed(0)}) rotate(${ang.toFixed(0)}) translate(14,0)"/>
        ${dag.map(p=>`<text x="${(p.x+16).toFixed(0)}" y="${(p.y-22).toFixed(0)}" font-size="64" fill="#123452" stroke="#fff" stroke-width="13" paint-order="stroke" font-weight="700">${esc(veckodag(p.t))}</text>`).join('')}`}).join('');
    const centra=(f.centra||[]).map(c=>`<g transform="translate(${c.x.toFixed(0)},${c.y.toFixed(0)})"><text text-anchor="middle" y="30" font-size="${c.typ==='L'?120:96}" font-weight="800" fill="${c.typ==='L'?'#ab2836':'#155a88'}" stroke="#fff" stroke-width="12" paint-order="stroke">${c.typ}</text><text text-anchor="middle" y="86" font-size="50" font-weight="600" fill="#123452" stroke="#fff" stroke-width="9" paint-order="stroke">${c.p}</text></g>`).join('');
    const vk=(()=>{const ring=(g.DO_GRANSER?.lan||[]);if(!ring.length)return null;const pts=ring.map(ll=>sw(ll));return [pts.reduce((a,p)=>a+p[0],0)/pts.length/1000,-pts.reduce((a,p)=>a+p[1],0)/pts.length/1000]})();
    return `<svg class="wx-skand-svg" viewBox="${e0} ${-n1} ${W} ${H}" role="img" aria-label="Prognoskarta ${esc(skandEtikett(f.t))}">
      <rect x="${e0}" y="${-n1}" width="${W}" height="${H}" fill="#eef4f8"/>
      <path d="${land}" fill="#fbfcfc" stroke="#9fb0b8" stroke-width="1.6" stroke-linejoin="round"/>
      <path d="${grans}" fill="none" stroke="#c3ced3" stroke-width="1.4" stroke-dasharray="6 5"/>
      ${f.bild?`<image href="${f.bild}" x="${e0}" y="${-n1}" width="${W}" height="${H}" preserveAspectRatio="none" opacity=".85"/>`:''}
      ${f.iso?`<path d="${f.iso}" fill="none" stroke="#56707d" stroke-width="1.5" opacity=".7"/>`:''}
      ${lan?`<path d="M${lan}Z" fill="none" stroke="#123452" stroke-width="3.5"/>`:''}
      ${vk?`<text x="${(vk[0]+120).toFixed(0)}" y="${(vk[1]+14).toFixed(0)}" text-anchor="start" font-size="54" font-weight="700" fill="#123452" stroke="#fff" stroke-width="11" paint-order="stroke">${esc(omr)}</text>`:''}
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
  function skandKarta(el,ws,now,omr){
    const tider=skandTider(now);let karta,grid,ramar=tider.map(x=>({...x})),k=0,spel=null,valda=[];
    el.innerHTML='<small>Hämtar SMHI:s prognoskarta …</small>';
    const rita=()=>{
      const svg=el.querySelector('.wx-skand-karta'),lbl=el.querySelector('[data-tid]');if(!svg)return;
      svg.innerHTML=skandSvg(k,ramar,grid,karta,valda,omr);lbl.textContent=skandEtikett(ramar[k].t);
      el.querySelector('input').value=k;
    };
    const klar=f=>f.bild!==undefined;
    Promise.all([snowGrid(),kust()]).then(async([gr,ka])=>{
      grid=gr;karta=ka;
      const hamta=async f=>{
        const [p,pr,fz]=await Promise.all(['air_pressure_at_mean_sea_level','precipitation_amount_mean','precipitation_frozen_part'].map(par=>snowFalt(f.id,par)));
        f.iso=isobarer(grid,p.v);f.centra=tryckCentra(grid,p.v,karta.r);f.bild=precipBild(grid,karta,pr.v,fz.v,pr.start,pr.time);
      };
      await hamta(ramar[0]);
      if(!el.isConnected)return;
      el.innerHTML=`<div class="wx-skand"><div class="wx-skand-karta"></div>
        <div class="wx-skand-styr"><button type="button" data-spela aria-label="Spela upp">▶</button><input type="range" min="0" max="${ramar.length-1}" value="0" aria-label="Tid"><span data-tid></span></div>
        <div class="wx-legend"><span><i style="background:${PFARG.sno[2]}"></i>Snö</span><span><i style="background:${PFARG.bland[2]}"></i>Snöblandat</span><span><i style="background:${PFARG.regn[2]}"></i>Regn</span><span><i class="linje"></i>Lufttryck var 4 hPa</span><span><b style="color:#ab2836">L</b> lågtryck · <b style="color:#155a88">H</b> högtryck</span><span><i class="bana"></i>Lågtryckets beräknade bana</span></div></div>
        <div class="wx-skand-print"></div>`;
      rita();
      const inp=el.querySelector('input'),btn=el.querySelector('[data-spela]');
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
      // Utskrift: fyra lägen bredvid varandra
      const pick=[0,...[24,72,120].map(h=>{let b=0;ramar.forEach((f,i)=>{if(Math.abs(f.t-now-h*3600000)<Math.abs(ramar[b].t-now-h*3600000))b=i});return b})];
      el.querySelector('.wx-skand-print').innerHTML=[...new Set(pick)].map(i=>`<figure>${skandSvg(i,ramar,grid,karta,valda,omr)}<figcaption>${esc(skandEtikett(ramar[i].t))}</figcaption></figure>`).join('')+`<div class="wx-legend">${el.querySelector('.wx-skand .wx-legend').innerHTML}</div>`;
    }).catch(e=>{if(el.isConnected)el.innerHTML=`<small>Prognoskartan kunde inte hämtas från SMHI (${esc(e.message)}).</small>`});
  }
  const prognosHuvud=omr=>kapitel(4,'Prognos',`Vädret som är på väg över Skandinavien, och sannolikheten för halka i ${esc(omr)} de kommande 5 dygnen.`);
  // Närmast i vindriktningen: VViS-stationer i den riktning vädret kommer ifrån (de närmaste timmarna)
  function narmastHtml(ws,andra,fc,now,omr){
    if(!fc)return '';
    const upp=uppstroms(ws,andra,vindDO(ws,fc,now));
    if(!upp.vind||!upp.lista.length)return '';
    const rad=upp.lista.map(x=>{const t=tim(x.narmast,upp.vind.fart),w=x.w;
      return `<div class="wx-upp" style="--wx:${colors[w.level]}"><div><b>${esc(w.name)}</b><small>${Math.round(x.km)} km ${riktning(x.mot)} om ${esc(omr)}</small></div>
        <div class="wx-upp-l"><b style="color:${colors[w.level]}">${w.level===3?'Hög risk':w.level===2?'Förhöjd risk':w.level===1?'Ingen träff':'Okänt'}</b><small>${esc(nedTxt(w))} · vägyta ${temp(w.t)}</small><small>${!t?'Rör sig långsamt':w.level>=2?'Kan nå '+esc(omr)+' '+t:'Ca '+t.replace(/^om ca /,'').replace(/^inom /,'')+' bort'}</small></div></div>`}).join('');
    return `<h4 class="wx-h4">Närmast i vindriktningen</h4><p class="wx-lead">Vädret kommer från <b>${riktning(upp.vind.fran)}</b>${upp.vind.fart<3?' och rör sig långsamt':`, ca ${Math.round(upp.vind.fart*3.6/5)*5} km/h`}. Så här är det vid stationerna i den riktningen just nu.</p><div class="wx-upplista">${rad}</div>`;
  }
  // Kapitelrubrik: nummer, titel och en rad om vad kapitlet svarar på
  const kapitel=(nr,titel,lead)=>`<div class="wx-kap" data-kap="${nr}"><span>${nr}</span><div><h3>${titel}</h3>${lead?`<small>${lead}</small>`:''}</div></div>`;

  // ---------- Så bedöms halkrisken (förklaring för läsaren) ----------
  function forklaring(){
    const niva=(i,rubrik,rader)=>`<div class="wx-niva" style="--wx:${colors[i]}"><b style="color:${colors[i]}">${rubrik}</b><ul>${rader.map(r=>`<li>${r}</li>`).join('')}</ul></div>`;
    return `${kapitel(7,'Så bedöms halkrisken','Villkoren och gränserna bakom nivåerna, och vad orden i rapporten betyder.')}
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
        <dt>Natten</dt><dd>Vinter.gs sparar VViS-mätningarna varje timme. Rutorna visar risken timme för timme med samma regler som Läget nu. Kamerans nattbild sparas kl. 04 och raderas efter 3 dygn.</dd>
        <dt>Prognoskartan</dt><dd>SMHI:s prognosmodell för hela Skandinavien. Färgen är nederbörd (blå snö, turkos snöblandat, grön regn, starkare färg vid mer nederbörd). De tunna linjerna är lufttrycket var 4 hPa. Täta linjer betyder hård vind. L är lågtryck och H högtryck. Den streckade linjen är lågtryckets beräknade bana. Dra i reglaget eller tryck ▶ för att se 5 dygn framåt.</dd>
        <dt>Närmast i vindriktningen</dt><dd>VViS-stationer 20–180 km bort i den riktning vädret kommer ifrån, även i grannlänen. Riktningen och farten kommer från SMHI:s vindprognos. Tiden är grov.</dd>
        <dt>Oväder med namn</dt><dd>SMHI, MET Norge och DMI namnger oväder som väntas ge stora konsekvenser. Namnet hämtas ur SMHI:s varningstext.</dd>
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
section[data-sum],section[data-fram],section[data-prognos],.wx-dialog article>section{margin-top:22px}
.wx-dialog article>section.wx-nu-mer{margin-top:10px}
.wx-legend{display:flex;flex-wrap:wrap;gap:4px 14px;font-size:12px;color:#5b6b78;margin:6px 0 4px}
.wx-legend i{display:inline-block;width:11px;height:11px;border-radius:3px;margin-right:5px;vertical-align:-1px}
.wx-legend i.prick{background:#fff;border:1px solid #b7c4cb;position:relative}.wx-legend i.prick:after{content:'';position:absolute;left:3px;top:3px;width:3px;height:3px;border-radius:50%;background:#5b6b78}
.wx-legend i.linje{height:0;border-top:2px solid #56707d;border-radius:0;width:16px;vertical-align:3px}.wx-legend i.bana{height:0;border-top:3px dashed #123452;border-radius:0;width:18px;vertical-align:3px}
.wx-natt{display:grid;grid-template-columns:minmax(70px,max-content) repeat(var(--n),minmax(13px,1fr));gap:2px;align-items:center;margin:4px 0 2px;overflow-x:auto}
.wx-natt>i{display:block;height:18px;border-radius:3px;position:relative}.wx-natt>i b{position:absolute;left:50%;top:50%;width:5px;height:5px;margin:-2.5px;border-radius:50%;background:#fff}
.wx-natt-h{font-size:10px;color:#5b6b78;text-align:left;font-variant-numeric:tabular-nums}.wx-natt-namn{font-size:12px;padding-right:8px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.wx-radarrad{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:6px;margin:0 0 6px}
.wx-radarmini{margin:0}.wx-radarmini svg{width:100%;height:auto;aspect-ratio:3/4;display:block;border:1px solid #dfe7ea;border-radius:9px;background:#f6f8f9}.wx-radarmini figcaption{font-size:12px;color:#5b6b78;text-align:center;margin-top:2px}
@media (max-width:520px){.wx-radarrad{grid-template-columns:repeat(2,minmax(0,1fr))}}
.wx-par{display:grid;grid-template-columns:repeat(auto-fill,minmax(300px,1fr));gap:12px;margin:4px 0 8px}
.wx-par figure{margin:0}.wx-par figcaption{font-size:13px;margin:0 0 4px}
.wx-par-b{display:grid;grid-template-columns:1fr 1fr;gap:6px}.wx-par-b img{width:100%;aspect-ratio:4/3;object-fit:cover;border-radius:8px;display:block;background:#e8edf0}.wx-par-b small{display:block;font-size:11px;color:#5b6b78;margin-top:2px}
.wx-ingen{aspect-ratio:4/3;border-radius:8px;background:#f2f5f6;display:grid;place-items:center;font-size:12px;color:#5b6b78;text-align:center;padding:6px}
.wx-varn{border-radius:12px;padding:9px 12px;margin:0 0 8px;font-size:14px}.wx-varn b{display:block}.wx-dialog .wx-varn small,.wx-varn small{display:block;font-size:12px;opacity:.85;color:inherit}.wx-varn span{display:block;font-size:13px;margin-top:3px}
.wx-sum .wx-sum-varn{color:#ffd27a}
.wx-skand{margin:0 0 10px}.wx-skand-karta{border:1px solid #dfe7ea;border-radius:12px;overflow:hidden;background:#eef4f8}
.wx-skand-svg{width:100%;height:auto;display:block;aspect-ratio:2320/2230}
.wx-skand-styr{display:flex;align-items:center;gap:10px;margin:8px 0 2px}.wx-skand-styr button{all:unset;cursor:pointer;flex:none;width:38px;height:38px;border-radius:50%;background:#123452;color:#fff;display:grid;place-items:center;font-size:14px}
.wx-skand-styr input{flex:1;min-width:0;accent-color:#123452}.wx-skand-styr span{flex:none;font-size:13px;font-weight:600;color:#123452;min-width:150px;text-align:right}
.wx-skand-print{display:none}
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
      const badge=i=>`<b style="color:${colors[i]}">${labels[i]}</b>`;
      const title=all?'Värmlands län':esc(area)+' Värmland';
      const nearby=j.frost.filter(f=>Engine.iVarmland(...f.ll));
      const iOmr=x=>all||!x.ll||doFor(x)===area;
      const line=(x,road)=>`<div class="wx-line"><b>${esc(arr(x.road))} ${esc(x.name)}</b> · ${esc(arr(x.text))} ${esc(arr(x.info))}<small>${road?'Uppdaterad':'Start'} ${time(x.time)}${x.end?' · slut '+time(x.end):''}</small></div>`;
      // Väglag och händelser: driftområdet först, sedan resten av länet (som i den ursprungliga rapporten)
      const lines=(items,road)=>{const egna=items.filter(iOmr),ovr=all?[]:items.filter(x=>!iOmr(x));
        return (egna.map(x=>line(x,road)).join('')||'<p>Inga uppgifter i driftområdet.</p>')+(ovr.length?`<details class="wx-ovr"><summary>Övriga Värmland · ${ovr.length}</summary>${ovr.map(x=>line(x,road)).join('')}</details>`:'')};
      const omr=all?'länet':area;
      const egna=new Set(ws.map(w=>w.id));
      const andra=[...j.stations.filter(w=>!egna.has(w.id)),...(Array.isArray(j.grannar)?j.grannar:[])].map(w=>({...w,level:risk(w,now)[0]}));
      const inst=j.installningar||null,natten=j.natten||null,bilder=j.nattbilder||{};
      const inneh=[[1,'Sammanfattning'],[2,'Natten'],[3,'Läget nu'],[4,'Prognos'],[5,'Väglag'],[6,'Underlag'],[7,'Så bedöms risken']];
      out.innerHTML=`<h2>${title} · vinterläge</h2><small>Hämtat ${time(j.at)} · svensk tid · Trafikverket och SMHI</small>
        <nav class="wx-inneh" aria-label="Kapitel">${inneh.map(([n,t])=>`<button type="button" data-till="${n}"><span>${n}</span>${t}</button>`).join('')}</nav>
        ${j.errors.length?`<p class="bp-bad">Underlag saknas från ${esc(j.errors.join(', '))}</p>`:''}
        <section data-sum>${sammanfattning(ws,null,now,j.prognos,andra,omr,{natten})}</section>
        <section data-natt>${nattHtml(ws,natten,now,inst)}</section>
        <section data-fram>${framHtml(ws,null,now)}</section>
        <section class="wx-nu-mer"><div class="wx-grid">${overview(ws)}<div><h4 class="wx-h4">${ws.length} VViS-stationer</h4>
          ${[3,2,1,0].map(i=>`<p>${badge(i)} · ${ws.filter(w=>w.level===i).length}</p>`).join('')}
          <small>${all?'':'Urval efter närmaste väg i driftområdet. '}Punkterna visar lokala indikationer. Ingen träff betyder inte halkfritt. Kontrollera väglag och kameror.</small></div></div>
          ${kameraPar(ws,bilder,now,inst)}</section>
        <section data-prognos>${prognosHuvud(omr)}<div data-varn></div><div data-skand></div>
          <h4 class="wx-h4">Kommande 5 dygn i ${esc(omr)}</h4><div data-dygn>${dygnHtml(ws,null,now,j.prognos)}</div>
          ${ws.length?`<h4 class="wx-h4">Nästa dygn per station · luft och vind</h4><label class="wx-plats">Prognosplats<select data-at>${ws.map((w,i)=>`<option value="${i}">${esc(w.name)}</option>`).join('')}</select></label><div data-forecast></div>`:''}
          <div data-narmast></div></section>
        <section>${kapitel(5,'Väglag och trafikhändelser','Det som Trafikverket har rapporterat, driftområdet först.')}<h4 class="wx-h4">Rapporterat väglag</h4>${lines(j.roads,true)}<h4 class="wx-h4">Trafikhändelser och planerade arbeten</h4>${lines(j.events,false)}</section>
        <section>${kapitel(6,'Underlag','Mätningarna per station och tjälen, för den som vill granska.')}<h4 class="wx-h4">Mätningar per station · °C</h4>${ws.length?table(['Station','Mätt','Vägyta','Luft','Dagg','Nederbörd','Risk'],ws.map(w=>[
          esc(w.id+' '+w.name),time(w.time),temp(w.t),temp(w.air),temp(w.dew),esc(({no:'Ingen',rain:'Regn',snow:'Snö',drizzle:'Duggregn',sleet:'Snöblandat',freezingRain:'Underkylt regn',freezingDrizzle:'Underkylt duggregn'})[w.rain]||w.rain||'–'),badge(w.level)+`<small>${esc(w.reason)}</small>`])):'Inga mätstationer i urvalet.'}
        <h4 class="wx-h4">Tjälmätare · Värmlands län</h4><small>Uppmätt marktemperatur per djup. Ingen beräkning av tjälgräns.</small>
        ${nearby.map(f=>`<div class="wx-line"><b>${esc(f.name)}</b> · ${time(f.time)}<div class="wx-depth">${f.profile.filter(([z])=>Number.isFinite(z)).map(([z,v])=>`<span>${fmt(z)} cm<b style="color:${valid(v)&&v<0?'#0068a9':'#654520'}">${temp(v)}</b></span>`).join('')}</div></div>`).join('')||'Inga mätare med koordinater i länet.'}</section>
        <section class="wx-forkl">${forklaring()}</section>
        <small>Underlag från Trafikverket (VViS, kameror, väglag, trafikhändelser) och SMHI (prognos, prognoskarta, radar och varningar). Kontrollera mättiderna. Rapporten är ett ögonblicksfoto.</small>`;
      const nr=++drawNr,fram=$('[data-fram]'),dyg=$('[data-dygn]'),sum=$('[data-sum]'),narm=$('[data-narmast]'),varnEl=$('[data-varn]');
      let fcSist=null,varnSist=null;
      const sumRita=()=>{sum.innerHTML=sammanfattning(ws,fcSist,now,j.prognos,andra,omr,{natten,varn:varnSist})};
      if(ws.length)fcAll(ws,fc=>{if(nr!==drawNr||!fram.isConnected)return;fcSist=fc;fram.innerHTML=framHtml(ws,fc,now);dyg.innerHTML=dygnHtml(ws,fc,now,j.prognos);narm.innerHTML=narmastHtml(ws,andra,fc,now,omr);sumRita()});
      varnFetch().then(v=>{if(nr!==drawNr||!varnEl.isConnected)return;varnSist=v;varnEl.innerHTML=varnHtml(v);sumRita()}).catch(()=>{if(varnEl.isConnected)varnEl.innerHTML='<small>SMHI:s varningar kunde inte hämtas.</small>'});
      skandKarta($('[data-skand]'),ws,now,omr);
      if(ws.length){
        const place=$('[data-at]');
        place.onchange=()=>{const el=document.createElement('div');$('[data-forecast]').replaceChildren(el);forecast(ws[+place.value],el)};
        place.onchange();
      }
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
      copy.querySelectorAll('label').forEach(l=>l.remove());copy.querySelectorAll('details').forEach(x=>{x.open=true});
      document.body.append(copy);document.body.classList.add('wx-printing');
      const cleanup=()=>{copy.remove();document.body.classList.remove('wx-printing')};
      window.addEventListener('afterprint',cleanup,{once:true});d.addEventListener('close',cleanup,{once:true});window.print();
    };
    load.click();
  }
  g.BasWinter={open,risk,forecastRows,riskAhead,dewPoint,framHtml,dygn,dygnHtml,dygnData,sammanfattning,phi,timmeSv,forklaring,vindDO,uppstroms,narmastHtml,riktning,nivaTimme,nattSamman,nattHtml,kameraPar,radarUrl,varnLas,varnHtml,skandTider,precipFarg,isobarer,tryckCentra,banor,skandSvg};
})(window);
