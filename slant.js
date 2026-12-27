// BAS · Stickprov. Höger/vänster i MED-riktningen. Enbart uttryckligen valda hyllor blir arbeten.
(function(g){
  'use strict';
  const {esc,fmt,dialog,local}=BasData;
  const defaults={auto:true,markers:true,edge:false,offset:5,width:5,step:0,limit:null,warn:null,minWidth:null,minLength:0};
  const key='slant:83';
  const settings=()=>({...defaults,...g.Ark?.LS.get(key,{})});
  const sides=w=>w.side==='Båda'?['Vä','Hö']:['Vä','Hö'].includes(w.side)?[w.side]:[];
  const sideName=s=>s==='Vä'?'Vänster':'Höger';
  const num=v=>typeof v==='number'&&Number.isFinite(v);
  const label=['Underlag saknas','Ingen indikation','Kontrollera','Möjlig hylla','Uppmätt'];
  const colors=['#697685','#177545','#ba5c00','#bf2636','#1764ac'];
  const workId=w=>g.WorkRegister?.lookup(w.type)?.id||w.type;
  const shelf=w=>workId(w)==='hylla'||/^hylla$/i.test(w.type);
  const rail=w=>w.b>w.a&&sides(w).length>0&&!g.WorkRegister?.piece(w.type)&&
    (['ny','utb'].includes(workId(w))||(!/riv/i.test(w.type)&&/räck/i.test(w.type)));
  const eligible=w=>rail(w)||shelf(w)&&w.b>w.a;
  const workKey=(road,w)=>[road,w.side,w.a,w.b].join('|');
  function sample(h,side,start,width){
    const sign=side==='Vä'?-1:1, vals=Array.from({length:width+1},(_,i)=>h[25+sign*(start+i)]);
    return vals.every(num)?100*(vals[0]-vals[width])/width:null;
  }
  function stations(a,b,step=0){
    const len=b-a, spacing=step||(len<=50?len/2:len<=150?20:len<=500?30:50);
    if(!(len>0&&spacing>0))return [];
    const n=Math.min(120,Math.ceil(len/spacing));
    return [...new Set(Array.from({length:n+1},(_,i)=>Math.round(a+len*i/n)))];
  }
  function point(p,side,c){
    const edge=num(p.roadWidth)&&p.roadWidth>0?p.roadWidth/2:null;
    const start=c.edge?(edge==null?null:Math.round(edge+c.offset)):c.offset;
    const x={...p,side,edge,start,grade:null,level:0};
    if(start==null||start+c.width>25)return x;
    const grade=sample(p.h,side,start,c.width);
    if(grade==null)return x;
    x.grade=grade;
    if(!num(c.limit)){x.level=4;return x}
    // Uppskatta fri bredd till första metern som når användarens lutningsgräns.
    let clear=0;
    while(clear<c.width&&sample(p.h,side,start+clear,1)<c.limit)clear++;
    x.clear=clear;
    const narrow=num(c.minWidth)&&clear<c.minWidth;
    x.level=grade>=c.limit||narrow?3:(num(c.warn)&&grade>=c.warn)||clear<c.width?2:1;
    return x;
  }
  function refine(points){
    const out=[];
    for(let i=1;i<points.length;i++){
      const l=points[i-1],r=points[i];
      if(r.m-l.m<4||!l.level||!r.level)continue;
      // 15 procentenheter styr bara förtätningen, aldrig om hylla behövs.
      if(l.level!==r.level||Math.abs(l.grade-r.grade)>=15)out.push(Math.round((r.m+l.m)/2));
    }
    return out;
  }
  function ranges(points,minLength=0){
    const out=[];
    let first=null;
    for(const p of points){
      if(p.level!==3){first=null;continue}
      if(!first){first=p;continue}
      if(out.at(-1)?.a===first.m)out.at(-1).b=p.m;
      else out.push({a:first.m,b:p.m,side:first.side});
    }
    return out.filter(x=>x.b-x.a>=minLength);
  }
  function uncovered(parts,existing){
    const result=[];
    for(const part of parts){
      let segments=[part];
      for(const row of existing){
        if(!shelf(row)||!sides(row).includes(part.side))continue;
        segments=segments.flatMap(x=>row.b<=x.a||row.a>=x.b?[x]:
          [{...x,b:row.a},{...x,a:row.b}].filter(y=>y.a<y.b));
      }
      result.push(...segments);
    }
    return result;
  }
  function addition(rows,work,parts,acceptedName){
    const name=g.WorkRegister?.lookup('Hylla')||g.WorkRegister?.names().map(n=>g.WorkRegister.lookup(n)).find(x=>x.id==='hylla');
    if(!acceptedName&&(!name?.active||name.unit!=='m'))throw Error('Aktivera Hylla med enheten meter i arbetsregistret.');
    if(!rail(work)||!rows.some(x=>workId(x)===workId(work)&&x.side===work.side&&x.a===work.a&&x.b===work.b))
      throw Error('Räcket har ändrats. Öppna sträckan igen.');
    if(!parts.length||parts.some(x=>!sides(work).includes(x.side)||!Number.isInteger(x.a)||!Number.isInteger(x.b)||x.a<work.a||x.b>work.b||x.a>=x.b))
      throw Error('Kontrollera sida och sektioner inom räcket.');
    const extra=[];
    for(const p of parts)for(const x of uncovered([p],[...rows,...extra]))
      extra.push({type:name?.name||acceptedName,side:x.side,a:x.a,b:x.b,from:x.a,to:x.b});
    return extra;
  }
  const jobs=new Map(), reading=new Map(), slots=[];
  let active=0, hook=()=>{},refreshMaps=()=>{},blockedUntil=0,blockedMsg='';
  async function limited(fn){
    if(active>=2)await new Promise(resolve=>slots.push(resolve));
    active++;
    try{return await fn()}finally{active--;slots.shift()?.()}
  }
  function fields(h){return Array.isArray(h)&&h.length===51&&h.some(num)}
  async function terrain(c,force){
    const q='&e='+c.e.toFixed(2)+'&n='+c.n.toFixed(2)+'&a='+c.a.toFixed(6);
    if(reading.has(q))return reading.get(q);
    const task=limited(async()=>{
      const saved=await local('terrain'+q).catch(()=>null);
      const cached=fields(saved?.heights)?{h:saved.heights,source:'Sparad höjdprofil',at:saved.at}:null;
      if(cached&&!force)return cached;
      if(!Ark.conn()||navigator.onLine===false)return cached||{h:[],error:'Offline eller ingen anslutning till arket.'};
      if(Date.now()<blockedUntil)return cached||{h:[],error:blockedMsg};
      try{
        const res=await Ark.get('markprofil',null,q);
        if(!fields(res.heights))return cached||{h:[],error:'Höjder saknas vid sektionen.'};
        const at=Date.now();
        await local('terrain'+q,{heights:res.heights,at,fetchedAt:new Date(at).toISOString()}).catch(()=>{});
        return {h:res.heights,source:'Markhöjd Direkt',at};
      }catch(e){
        blockedMsg=e.message||'Kunde inte hämta höjder.';
        if(/behör|anslut|nyckel|konfigur|saknar konto|inlogg|token|HTTP (401|403|429)|fel från arket|kontakt med arket/i.test(blockedMsg))blockedUntil=Date.now()+60000;
        return cached||{h:[],error:blockedMsg};
      }
    }).finally(()=>reading.delete(q));
    reading.set(q,task);return task;
  }
  function update(job){
    if(jobs.get(job.id)!==job)return;
    for(const b of document.querySelectorAll('button[data-slant]'))if(b.dataset.slant===job.id)b.textContent=summary(job);
    job.render?.();refreshMaps();
  }
  const bySide=(job,s)=>job.data.map(p=>point(p,s,job.cfg));
  const suggested=(job,s)=>ranges(bySide(job,s),job.cfg.minLength);
  function summary(j){
    if(!j)return 'Visa slänt';
    if(j.busy)return 'Slänt · mäter '+j.data.length+' av '+j.count+' …';
    const pts=sides(j.w).flatMap(s=>bySide(j,s)),n=pts.filter(p=>p.level).length;
    if(!n)return 'Slänt · underlag saknas';
    const red=pts.filter(p=>p.level===3).length,orange=pts.filter(p=>p.level===2).length;
    return 'Slänt · '+(red?red+' röda prov':orange?orange+' att kontrollera':n+' av '+pts.length+' mätta')+' ›';
  }
  async function run(road,w,{force=false,file=null}={}){
    const id=workKey(road,w),old=jobs.get(id),cfg=settings();
    if(old&&!force&&!file&&JSON.stringify(cfg)===JSON.stringify(old.cfg)&&(old.busy||old.data.some(p=>fields(p.h))||Date.now()-old.created<60000))return old;
    const ms=stations(w.a,w.b,cfg.step),r=Engine.findRoad(road);
    const j={id,road,w,cfg,file,created:Date.now(),data:[],busy:true,count:ms.length,render:old?.render};
    jobs.delete(id);jobs.set(id,j);
    while(jobs.size>30)jobs.delete(jobs.keys().next().value);
    const current=()=>jobs.get(id)===j;
    update(j);
    try{
      if(!r||!ms.length||w.a<0||w.b>r.lm)throw Error('Kontrollera vägens start och slut.');
      if(force)blockedUntil=0;
      if(file&&file.size>12582912)throw Error('Välj en XYZ-fil på högst 12 MB.');
      const [text]=await Promise.all([file?file.text():null,RoadInfo.ensure(road)]);
      async function batch(list){
        for(let i=0;i<list.length&&current();i+=2){
          const pair=await Promise.all(list.slice(i,i+2).map(async m=>{
            const roadWidth=RoadInfo.facts(road,m).width;
            try{
              const c=RoadInfo.crossSection(r,m);
              const result=file?{h:RoadInfo.sampleXYZ(text,c.points),source:file.name}:await terrain(c,force);
              return {m,roadWidth,...result};
            }catch(e){return {m,h:[],error:e.message}}
          }));
          j.data.push(...pair);j.data.sort((a,b)=>a.m-b.m);
          if(file)await new Promise(resolve=>setTimeout(resolve,0));
          if(current()&&j.busy)for(const b of document.querySelectorAll('button[data-slant]'))if(b.dataset.slant===id)b.textContent=summary(j);
        }
      }
      await batch(ms);
      const extra=[...new Set(sides(w).flatMap(s=>refine(bySide(j,s))))].slice(0,40);
      j.count+=extra.length;
      await batch(extra);
    }catch(e){j.error=e.message}
    finally{j.busy=false;update(j)}
    return j;
  }
  function configure(after){
    const c=settings(), input=(id,name,min,max,optional=false)=>`<label>${name}<input name="${id}" type="number" step="${id==='limit'||id==='warn'?'any':'1'}" min="${min}" max="${max}" placeholder="${optional?'Ej angivet':''}" value="${c[id]??''}" ${optional?'':'required'}></label>`;
    const check=(id,name)=>`<label class="bp-check"><input name="${id}" type="checkbox" ${c[id]?'checked':''}>${name}</label>`;
    const d=dialog('Släntanalys','Inventering · den här enheten',`<form class="bd-scroll">
      <section>${check('auto','Analysera automatiskt vid stopp')}${check('markers','Visa stickprov för valt ID på kartan')}
      <label>Intervall<select name="step">${[0,5,10,20,30,50,100].map(n=>`<option value="${n}" ${c.step===n?'selected':''}>${n?n+' m':'Automatiskt'}</option>`).join('')}</select></label>
      <small>Automatiskt ger tre prov upp till 50 m och därefter cirka 20, 30 eller 50 m mellan proven. Upp till 121 grundprov och 40 extra vid variationer.</small></section>
      <section><b>Mätområde</b>${check('edge','Mät från uppskattad vägkant')}
      <div class="bp-cols">${input('offset','Avstånd utåt (m)',0,24)}${input('width','Mätbredd (m)',1,25)}</div>
      <small>Utgår från vägmitt om vägkant är av. Med vägkant används halva vägbredden från PMS/NVDB, avrundad till närmaste meter. Kontrollera avståndet mot räckets läge. Utan vägbredd blir resultatet okänt.</small></section>
      <section><b>Era bedömningsgränser</b><small>Lämna tomt för enbart mätning. Ange fall i procent, 100 × höjdskillnad / mätbredd. Använd era egna tekniska krav.</small>
      <div class="bp-cols">${input('limit','Möjlig hylla (%)',0.01,10000,true)}${input('warn','Kontrollera från (%)',0,10000,true)}
      ${input('minWidth','Minsta fria bredd (m)',1,25,true)}${input('minLength','Kortaste förslag (m)',0,100000)}</div>
      <small>Rött om medelfallet når gränsen eller uppskattad fri bredd är för liten. Fri bredd mäts till första metern som når samma gräns. Orange vid lokalt brant parti eller varningsgräns. Förslag kräver minst två intilliggande röda prov.</small></section>
      <p role="alert"></p><button class="bd-go" type="submit">Spara inställningar</button></form>`);
    d.classList.add('bp-dialog','sl-dialog');
    d.querySelector('form').onsubmit=e=>{
      e.preventDefault();
      const f=e.currentTarget, v={};
      for(const k in defaults){const el=f.elements[k];v[k]=el.type==='checkbox'?el.checked:el.value===''?null:Number(el.value)}
      const fail=s=>d.querySelector('[role=alert]').textContent=s;
      if(v.offset+v.width>25||v.minWidth>v.width)return fail('Kontrollera mätbredd och avstånd. Högst 25 m från mitten.');
      if((v.warn!=null||v.minWidth!=null)&&v.limit==null||v.warn!=null&&v.warn>=v.limit)return fail('Ange en gräns för hylla som ligger över varningsgränsen.');
      if(!Ark.LS.set(key,v))return fail('Inställningarna kunde inte sparas.');
      jobs.clear();d.close();hook();after?.();
    };
  }

  function section(p,c){
    if(!p||!fields(p.h))return '<small>Höjdprofil saknas för det här provet.</small>';
    const sign=p.side==='Vä'?-1:1, h=Array.from({length:26},(_,i)=>p.h[25+sign*i]);
    const good=h.filter(num);
    if(!good.length)return '<small>Höjder saknas på vald sida.</small>';
    const low=Math.min(...good), span=Math.max(1,Math.max(...good)-low);
    const x=i=>24+14*i,y=v=>122-(v-low)/span*76;
    const line=h.map((z,i)=>num(z)?(num(h[i-1])?'L':'M')+x(i)+' '+y(z):'').join(' ');
    const {start:a,edge}=p, showEdge=edge>0&&edge<25;
    const edgeText=edge==null?'Vägkant visas när registrerad vägbredd finns.'
      :showEdge?`Uppskattad vägkant ≈ ${fmt(edge,' m')} från vägmitt · registrerad vägbredd ${fmt(p.roadWidth,' m')}.`
      :'Beräknad vägkant ligger vid eller utanför profilens slut.';
    return `<svg class="sl-section" viewBox="0 0 400 160" role="img" aria-label="Markprofil utåt från vägmitt på ${sideName(p.side).toLowerCase()} sida">
      ${showEdge?`<rect class="sl-road-surface" x="${x(0)}" y="29" width="${14*edge}" height="99" rx="4" fill="#eceeea"/>`:''}
      ${p.level?`<rect x="${x(a)}" y="29" width="${14*c.width}" height="99" rx="4" fill="#dbeaf8" fill-opacity=".85"/>`:''}
      ${showEdge?`<path class="sl-road-edge" d="M${x(edge)} 26V130" stroke="#8b5918" stroke-width="1.5" stroke-dasharray="4 3"/><text x="${x(edge)}" y="18" text-anchor="middle" fill="#704708">Vägkant ≈</text>`:''}
      <path d="${line}" fill="none" stroke="#596c67" stroke-width="2.8"/>
      ${p.level?`<path d="M${x(a)} ${y(h[a])}L${x(a+c.width)} ${y(h[a+c.width])}" stroke="${colors[p.level]}" stroke-width="4" stroke-linecap="round"/>`:''}
      ${[0,5,10,15,20,25].map(i=>`<text x="${x(i)}" y="149" text-anchor="middle">${i?i+' m':'Mitt'}</text>`).join('')}</svg>
      <small>${sideName(p.side)} i MED-riktningen · ${p.level?`${a}–${a+c.width} m från mitt · höjdskillnad ${fmt(p.grade*c.width/100)} m`:'Kontrollera mätområdets bredd och höjddata.'}
      ${num(p.clear)?' · fri bredd '+(p.clear===c.width?'minst ':'')+p.clear+' m':''} · höjdskalan är anpassad.</small><small class="sl-edge-note">${edgeText}</small>`;
  }
  function open(ctx,selected,side){
    const {road,w}=ctx,id=workKey(road,w);
    const shownSides=sides(w).filter(s=>!side||s===side);
    const d=dialog('Släntanalys','Väg '+road+' · '+w.type+' · MED '+w.a+'–'+w.b,`<div class="bd-scroll">
      <div class="bp-actions"><button data-config>Inställningar</button><button data-run>Hämta igen</button><button data-file>Välj XYZ</button>
      <input hidden style="display:none" type="file" accept=".xyz,.csv,.txt"></div>
      <div data-body></div><small>Positivt fall är nedåt från vägen. Bedömningen är översiktlig. Kontrollera räckets läge, diken, broar och markförhållanden i fält.</small>
      <small><a href="https://geotorget.lantmateriet.se/geodataprodukter/markhojd-direkt" target="_blank" rel="noopener noreferrer">Beställ API-behörighet på Geotorget ↗</a> · Lokal XYZ i SWEREF 99 TM med öst, nord och höjd i meter, högst 12 MB.</small></div>`);
    d.classList.add('bp-dialog','sl-dialog');
    const $=s=>d.querySelector(s),out=$('[data-body]'),file=$('input[type=file]');
    function render(){
      const j=jobs.get(id);
      if(!d.open||!j)return;
      $('[data-run]').disabled=j.busy;
      if(j.busy){out.innerHTML=`<section role="status">Hämtar ${j.count} stickprov …</section>`;return}
      const c=j.cfg,src=[...new Set(j.data.map(p=>p.source).filter(Boolean))].join(', ');
      const reason=j.error||j.data.find(p=>p.error)?.error;
      const place=c.edge?'från uppskattad vägkant':'från vägmitt';
      out.innerHTML=`<section><b>${j.data.length} sektioner · ${c.width} m mätbredd</b>
        <small>Start ${c.offset} m ${place}. ${esc(src)}</small>
        ${!num(c.limit)?'<p>Ingen gräns för hylla är angiven. Blå prov visar mätvärden utan bedömning.</p>':`<small>Gräns ${fmt(c.limit)} % · förslag mellan röda prov, minst ${c.minLength} m.</small>`}
        ${reason?`<small>${esc(BasData.heightError(reason))} Du kan även välja XYZ.</small>`:''}</section>`;
      for(const s of shownSides){
        const box=document.createElement('section'),pts=bySide(j,s),values=pts.filter(p=>p.level);
        const sum=values.reduce((n,p)=>n+p.grade,0),max=Math.max(...values.map(p=>p.grade));
        const active=selected?.side===s?pts.find(p=>p.m===selected.m):null;
        const suggestedParts=uncovered(suggested(j,s),ctx.rows).filter(x=>x.b-x.a>=c.minLength);
        box.innerHTML=`<h3>${sideName(s)} · ${values.length} av ${pts.length} prov</h3>
          ${values.length?`<div class="sl-metrics"><span>Medelfall<b>${values.length>=2?fmt(sum/values.length,' %'):'–'}</b></span><span>Största fall<b>${fmt(max,' %')}</b></span></div>`:'<p>Otillräckligt underlag. Kontrollera höjder, vägkant och mätområde.</p>'}
          <div class="sl-legend">${[3,2,1,4,0].map(i=>{const n=pts.filter(p=>p.level===i).length;return n?`<span style="color:${colors[i]}">● ${n} ${label[i].toLowerCase()}</span>`:''}).join('')}</div>
          <div class="sl-samples">${pts.map(p=>`<button data-med="${p.m}" style="--sl:${colors[p.level]}" aria-label="MED ${p.m}, ${label[p.level]}, ${fmt(p.grade,' %')}">${fmt(p.m)}<b>${fmt(p.grade,' %')}</b></button>`).join('')}</div>
          <div data-graph></div><div data-parts></div>`;
        out.append(box);
        const show=p=>{
          if(!p)return;

          for(const b of box.querySelectorAll('[data-med]'))b.setAttribute('aria-pressed',String(+b.dataset.med===p.m));
          box.querySelector('[data-graph]').innerHTML=`<b style="color:${colors[p.level]}">MED ${fmt(p.m)} · ${label[p.level]} · ${fmt(p.grade,' %')}</b>`+section(p,c);
        };
        box.querySelectorAll('[data-med]').forEach((b,i)=>b.onclick=()=>{selected=pts[i];show(selected)});
        show(active||pts.find(p=>p.level===3)||values[0]||pts[0]);
        if(active)requestAnimationFrame(()=>box.scrollIntoView({block:'nearest'}));
        if(!rail(w))continue;
        const editor=box.querySelector('[data-parts]');
        const holes=uncovered([{a:w.a,b:w.b,side:s}],ctx.rows);
        if(!holes.length){editor.innerHTML='<small>Hylla finns redan längs hela räcket.</small>';continue}
        const total=suggestedParts.reduce((t,p)=>t+p.b-p.a,0);
        editor.innerHTML=`<b>${total?'Förslag · '+total+' m hylla':'Lägg till hylla manuellt'}</b>
          <small>Start och slut anges i MED. Befintlig hylla räknas bort. Bara valda sträckor läggs till.</small>
          <div data-lines></div><button data-new>＋ Delsträcka</button>
          <p role="alert"></p><button class="bd-go" data-save>＋ Lägg till hylla</button>`;
        const lines=editor.querySelector('[data-lines]'),save=editor.querySelector('[data-save]'),error=editor.querySelector('[role=alert]');
        function append(p){
          const el=document.createElement('div');el.className='sl-edit';
          el.innerHTML=`<label>Start<input value="${p.a}" type="number" step="1" min="${w.a}" max="${w.b}"></label>
          <label>Slut<input value="${p.b}" type="number" step="1" min="${w.a}" max="${w.b}"></label><button aria-label="Ta bort delsträcka">×</button>`;
          el.querySelector('button').onclick=()=>{el.remove();save.disabled=!lines.childElementCount};
          lines.append(el);save.disabled=false;
        }
        if(total)suggestedParts.forEach(append);
        else editor.querySelector('[data-new]').textContent='＋ Välj sträcka';
        save.disabled=!total;
        editor.querySelector('[data-new]').onclick=()=>append(lines.childElementCount?{a:'',b:''}:holes[0]);
        save.onclick=async()=>{
          if(save.disabled||d.locked)return;
          const parts=[...lines.children].map(el=>{
            const [a,b]=el.querySelectorAll('input');return {a:a.valueAsNumber,b:b.valueAsNumber,side:s}
          });
          d.locked=true;save.disabled=true;d.querySelector('.bd-close').disabled=true;d.querySelector('.bd-scroll').inert=true;
          try{await ctx.add(parts);d.close()}
          catch(e){error.textContent=e.message}
          finally{d.locked=false;save.disabled=false;d.querySelector('.bd-close').disabled=false;d.querySelector('.bd-scroll').inert=false}
        };
      }
    }
    function start(options){
      run(road,w,options);
      const j=jobs.get(id);
      if(j){j.render=render;render()}
    }
    d.addEventListener('close',()=>{const j=jobs.get(id);if(j?.render===render)delete j.render});
    $('[data-config]').onclick=()=>{
      const xyz=jobs.get(id)?.file;
      configure(()=>start(xyz?{file:xyz}:{}));
    };
    $('[data-run]').onclick=()=>start({force:true});
    $('[data-file]').onclick=()=>file.click();
    file.onchange=()=>{if(file.files[0])start({file:file.files[0]});file.value=''};
    start();
  }
  function attach(el,ctx,side){
    if(!eligible(ctx.w))return;
    const b=document.createElement('button');
    b.type='button';b.className='sl-open';b.dataset.slant=workKey(ctx.road,ctx.w);
    b.textContent=summary(jobs.get(b.dataset.slant));b.onclick=()=>{
      const form=b.closest('.gvi-row,#invRecentDetails,.inv-map-popup');
      if(form&&[...form.querySelectorAll('input')].some(i=>i.value!==i.defaultValue)){
        alert('Spara dina ändrade sektioner innan du öppnar släntanalysen.');return;
      }
      open(ctx,null,sides(ctx.w).includes(side)?side:null);
    };
    el.appendChild(b);
  }
  function draw(layer,ctx,offset,seen){
    const id=workKey(ctx.road,ctx.w), j=jobs.get(id);
    if(!j||j.busy||!j.cfg.markers||!rail(ctx.w))return;
    const r=Engine.findRoad(ctx.road);
    for(const s of sides(ctx.w))for(const p of bySide(j,s)){
      const key=s+'|'+p.m;
      if(seen.has(key))continue;
      try{
        const c=RoadInfo.crossSection(r,p.m), dist=(s==='Vä'?-1:1)*offset(s,p.m);
        const angle=c.a*Math.PI/180;
        const ll=Sweref.toWgs(c.e+Math.cos(angle)*dist,c.n+Math.sin(angle)*dist);
        const dot=L.circleMarker(ll,{radius:p.level===3?6:5,weight:p.level===3?2.5:1.75,dashArray:p.level===0?'3 2':null,color:p.level===3?'#711020':'#fff',fillOpacity:p.level===0 ? 0.45 : 1,fillColor:colors[p.level],bubblingMouseEvents:false});
        dot.bindTooltip(`${sideName(s)} · MED ${fmt(p.m)} · ${label[p.level]} · ${fmt(p.grade,' %')}`);
        dot.on('click',()=>open(ctx,p)).addTo(layer);seen.add(key);
      }catch{ /* Om väggeometri saknas finns provet kvar i listan. */ }
    }
  }
  function auto(road,works){
    if(settings().auto)for(const w of works.filter(rail))run(road,w);
  }
  g.BasSlope={sample,stations,point,refine,ranges,uncovered,addition,eligible,rail,open,configure,auto,attach,draw,run,
    init:(onChange,onResult)=>{hook=onChange;refreshMaps=onResult}};
})(window);
