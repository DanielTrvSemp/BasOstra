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
    const wet=['rain','drizzle','sleet','rainandsnow','mixed','rainandsnowmixed'].includes(p);
    if(t<0&&wet)return [3,'Nederbörd på kall vägyta'];
    if(t<0&&valid(w.dew)&&t<=w.dew)return [3,'Under fryspunkten och vid eller under daggpunkten'];
    if(t<=1&&(wet||p==='snow'))return [2,'Nederbörd nära fryspunkten'];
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
  async function forecast(w,target){
    if(!w)return;
    target.textContent='Hämtar SMHI:s luftprognos …';
    const [y,x]=w.ll;
    try{
      const response=await fetch(`https://opendata-download-metfcst.smhi.se/api/category/snow1g/version/1/geotype/point/lon/${x.toFixed(5)}/lat/${y.toFixed(5)}/data.json`,{signal:AbortSignal.timeout(14000)});
      const j=await response.json(),rows=forecastRows(j,Date.now());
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
    let j;
    function draw(){
      if(!j)return;
      const area=select.value,all=area==='alla',now=Date.now();
      const ws=j.stations.filter(w=>all||doFor(w)===area).map(w=>{
        const [level,reason]=risk(w,now);return {...w,level,reason};
      }).sort((a,b)=>b.level-a.level||String(a.name).localeCompare(String(b.name),'sv'));
      const cameras=ws.filter(w=>/^https:\/\/api\.trafikinfo\.trafikverket\.se\//.test(w.photo));
      const badge=i=>`<b style="color:${colors[i]}">${labels[i]}</b>`;
      const title=all?'Värmlands län':esc(area)+' Värmland';
      const nearby=j.frost.filter(f=>Engine.iVarmland(...f.ll));
      const lines=(items,road)=>items.map(x=>`<div class="wx-line"><b>${esc(arr(x.road))} ${esc(x.name)}</b> · ${esc(arr(x.text))} ${esc(arr(x.info))}<small>${road?'Uppdaterad':'Start'} ${time(x.time)}${x.end?' · slut '+time(x.end):''}</small></div>`).join('')||'<p>Inga uppgifter i svaret.</p>';
      out.innerHTML=`<h2>${title} · vinterläge</h2><small>Hämtat ${time(j.at)} · svensk tid · Trafikverket · upp till 5 min cache</small>
        ${j.errors.length?`<p class="bp-bad">Underlag saknas från ${esc(j.errors.join(', '))}</p>`:''}
        <section class="wx-grid">${overview(ws)}<div><h3>${ws.length} VViS-stationer</h3>
        ${[3,2,1,0].map(i=>`<p>${badge(i)} · ${ws.filter(w=>w.level===i).length}</p>`).join('')}
        <small>${all?'':'Urval efter närmaste väg i driftområdet. '}Punkterna visar lokala indikationer. Ingen träff betyder inte halkfritt. Kontrollera väglag och kameror.</small></div></section>
        <section><h3>Observationer · °C</h3>${ws.length?table(['Station','Mätt','Vägyta','Luft','Dagg','Nederbörd','Indikation'],ws.map(w=>[
          esc(w.id+' '+w.name),time(w.time),temp(w.t),temp(w.air),temp(w.dew),esc(({no:'Ingen',rain:'Regn',snow:'Snö',drizzle:'Duggregn',sleet:'Snöblandat',freezingRain:'Underkylt regn'})[w.rain]||w.rain||'–'),badge(w.level)+`<small>${esc(w.reason)}</small>`])):'Inga mätstationer i urvalet.'}
        <small>BAS bedömer aktuell nederbörd, vägyta och daggpunkt enligt förenklade regler. Under 0 °C med regn eller vägyta vid eller under daggpunkten ger hög indikation, liksom rapporterat underkylt regn. Högst +1 °C med nederbörd eller högst en grad över daggpunkten ger förhöjd indikation. Efter 30 minuter visas okänt. Historisk väta, saltning och faktisk friktion ingår inte.</small></section>
        <section><h3>Kameror · ${cameras.length}</h3><div class="wx-photos">${cameras.map(w=>`<figure><figcaption>${esc(w.name)} · ${badge(w.level)}<small>Bildtid ${time(w.photoTime)} ${!(now-Date.parse(w.photoTime)<1800000)?'· kontrollera ålder':''}</small></figcaption><a target="_blank" rel="noopener noreferrer" href="${esc(w.photo)}"><img alt="Öppna kameran" referrerpolicy="no-referrer" src="${esc(w.photo)}"></a></figure>`).join('')}</div>${!cameras.length?'Inga kameror i urvalet.':''}</section>
        <section><h3>Tjälmätare · Värmlands län</h3><small>Uppmätt marktemperatur per djup. Ingen beräkning av tjälgräns.</small>
        ${nearby.map(f=>`<div class="wx-line"><b>${esc(f.name)}</b> · ${time(f.time)}<div class="wx-depth">${f.profile.filter(([z])=>Number.isFinite(z)).map(([z,v])=>`<span>${fmt(z)} cm<b style="color:${valid(v)&&v<0?'#0068a9':'#654520'}">${temp(v)}</b></span>`).join('')}</div></div>`).join('')||'Inga mätare med koordinater i länet.'}</section>
        ${ws.length?`<section><h3>Nästa dygn · luftprognos</h3><label>Prognosplats<select data-at>${ws.map((w,i)=>`<option value="${i}">${esc(w.name)}</option>`).join('')}</select></label><div data-forecast></div></section>`:''}
        <section><h3>Rapporterat väglag · hela länet</h3>${lines(j.roads,true)}</section>
        <section><h3>Trafikhändelser och planerade arbeten · hela länet</h3>${lines(j.events,false)}</section>
        <small>Underlag från Trafikverket och SMHI. Kontrollera mättider. Rapporten är ett ögonblicksfoto.</small>`;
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
      copy.querySelectorAll('label').forEach(l=>l.remove());
      document.body.append(copy);document.body.classList.add('wx-printing');
      const cleanup=()=>{copy.remove();document.body.classList.remove('wx-printing')};
      window.addEventListener('afterprint',cleanup,{once:true});d.addEventListener('close',cleanup,{once:true});window.print();
    };
    load.click();
  }
  g.BasWinter={open,risk,forecastRows};
})(window);
