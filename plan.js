// Planlagret använder MED i kartan. Originalsektioner och länkar finns kvar för spårbarhet.
(function(g) {
  'use strict';
  const {esc,fmt,local,dialog,date}=BasData;
  const colors={'Beläggning':'#9840b0','Avvattning':'#007abf','Grus':'#a45a1c','Övrigt':'#35495e'};
  const names=['Vägnummer','Start MED (m)','Slut MED (m)','Objektnamn','Objekttyp','År','Riktning','Planerad åtgärd','Status','Kommentar','Driftområde','PMS-länk','Ramper','Körfält','Metod','ÅDT'];
  const standard='ABCDEFGHIJ', pms='A  BCIELKHDOGFJN';
  const trim=v=>String(v??'').trim();
  const number=v=>/^\d+(?:[.,]\d+)?$/.test(trim(v).replace(/\s/g,''))?Number(trim(v).replace(/\s/g,'').replace(',','.')):NaN;
  function road(v) {
    const m=trim(v).replace(/^(?:väg|rv|lv|e)\s*/i,'').match(/^(\d{1,5})(?:[.,](\d{1,2}))?$/);
    return m?Engine.findRoad(+m[1]+(+m[2]?'.'+Number(m[2]):'')):null;
  }
  function area(s){return trim(s).replace(/\s+Värmland$/i,'').replace(/^SV$/i,'Sydvästra').replace(/^SÖ$/i,'Sydöstra')}
  function parse(row,cols,opt={}) {
    const c=cols.map(k=>trim(row.cells[k]));
    let [v,start,end,name,kind,year,dir,work,status,note,region,link,ramp,lane,method,adt]=c;
    const r=road(v), errors=[], warnings=[];
    let mot=false,url='';
    if(!r)errors.push('Väg saknas i länets vägnät');
    if(!start&&!end&&(row.links?.[cols[11]]||link)){
      try {
        const u=new URL(row.links?.[cols[11]]||link), q=u.searchParams;
        if(u.origin!=='https://pmsv4.trafikverket.se'||u.pathname!=='/analysera'||u.username||u.password||!['1','2'].includes(q.get('riktning')))throw Error();
        if(q.get('lankod')!=='17')errors.push('Utanför Värmlands län');
        if(!r||!q.has('vagnummer')||+q.get('vagnummer')!==r.n||+q.get('vagundernummer')!==+r.u)errors.push('Väg och PMS-länk skiljer sig');
        start=q.get('lopandelangdstart');end=q.get('lopandelangdslut');mot=q.get('riktning')==='2';url=u.href;
      } catch{errors.push('Ogiltig PMS-länk')}
    }
    const s=number(start), t=number(end);
    if(!Number.isFinite(s)||!Number.isFinite(t)||t<=s)errors.push('Kontrollera start och slut i meter');
    if(year&&!/^(19|20|21)\d{2}$/.test(year)) errors.push('Felaktigt år');
    if(/endast ramper/i.test(ramp))errors.push('Separat rampgeometri saknas');
    else if(/ingår/i.test(ramp))warnings.push('Bara huvudvägen visas');
    let a=s,b=t;
    if(r&&!errors.length) {
      if(mot) {
        const p=Engine.pointAt(r,s,'mot'),q=Engine.pointAt(r,t,'mot');
        if(p&&q){a=Math.min(p.med,q.med);b=Math.max(p.med,q.med)}
        else errors.push('MOT kan inte översättas');
      }
      const lo=Math.max(0,r.m[0]),hi=Math.min(r.lm,r.m[r.m.length-1]);
      if(a<lo||b>hi){
        if(a>=lo-15&&b<=hi+15&&a<hi&&b>lo) {
          if(opt.adjust){a=Math.max(lo,a);b=Math.min(hi,b);warnings.push('Ändpunkt anpassad till vägnätet')}
          else errors.push('Högst 15 m utanför geometrin');
        }else errors.push('Utanför vägens sektioner');
      }
      if(!errors.length&&(!(b>a)||!Engine.pointAt(r,a,'med')||!Engine.pointAt(r,b,'med')))errors.push('Sektion saknas');
    }
    const type=/^bel/i.test(kind)?'Beläggning':/^avv/i.test(kind)?'Avvattning':/^grus/i.test(kind)?'Grus':'Övrigt';
    const item={row:row.row,road:r?.name||v,a,b,type,kind,name,year:year||'Utan år',dir,work,status,note,region:area(region)||(!errors.length?Engine.doAt(r,(a+b)/2)?.name:'')||'',ramp,lane,method,adt,url,source:(mot?'MOT ':'MED ')+start+'–'+end,warning:warnings.join(' · ')};
    if(JSON.stringify(item).length>4096)errors.push('För lång text');
    return {item,problem:errors.join(' · ')};
  }
  const group=r=>r.year+' · '+r.type;
  function diff(old,rows){
    const key=r=>JSON.stringify({...r,row:null}),counts=new Map();
    for(const r of old)counts.set(key(r),(counts.get(key(r))||0)+1);
    let same=0;
    for(const r of rows){const k=key(r);if(counts.get(k)){same++;counts.set(k,counts.get(k)-1)}}
    return `${rows.length-same} tillkommer · ${old.length-same} försvinner · ${same} oförändrade`;
  }
  function download(name,rows){
    const a=document.createElement('a');
    a.href=URL.createObjectURL(Xlsx.bok([{namn:'Plan',rader:rows,bredder:rows[0].map(()=>23),feta:[0]}]));
    a.download=name+'.xlsx';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),30000);
  }
  function mount(map,planner,container,doVal,register,close){
    const layer=L.layerGroup().addTo(map), cache=new WeakMap();
    let plan=null, previous=false,scope='',checking=0,enabled=new Set(),message='',visible=[],loading=false;
    const same=c=>c?.url===Ark.conn()?.url&&c?.key===Ark.conn()?.key;
    const key=()=>scope+':show:'+doVal();
    const rows=()=>plan?.rows||[];
    const geom=r=>{
      if(!cache.has(r)){const rd=Engine.findRoad(r.road);cache.set(r,rd?Engine.segment(rd,r.a,r.b):[])}
      return cache.get(r);
    };
    function popup(e,r){
      const el=document.createElement('div'),rd=Engine.findRoad(r.road);
      const med=Engine.nearestOn(rd,...Sweref.toSweref(e.latlng.lat,e.latlng.lng))?.med??(r.a+r.b)/2;
      const list=[r,...visible.filter(x=>x!==r&&x.road===r.road&&x.a<=med&&x.b>=med)];
      el.className='bp-pop';
      for(const x of list){
        const div=document.createElement('section');
        div.innerHTML=`<b style="color:${colors[x.type]||'#234'}">${esc(group(x))}</b><br>Väg ${esc(x.road)} · MED ${fmt(x.a)}–${fmt(x.b)} m<br>${[x.name,x.work,x.method,x.status,x.region,x.dir,x.lane,x.note,x.adt?'ÅDT '+x.adt:'',x.warning].filter(Boolean).map(esc).join(' · ')}`;
        if(/^https:\/\/pmsv4\.trafikverket\.se\/analysera\?/.test(x.url))div.innerHTML+=`<br><a target="_blank" rel="noopener noreferrer" href="${esc(x.url)}">${esc(x.source)} i PMSv4 ↗</a>`;
        el.append(div);
      }
      const {lat,lng}=e.latlng,label='Väg '+r.road+' · '+(r.work||r.name||r.type)+' '+r.year;
      function btn(name,fn){const b=document.createElement('button');b.className='bd-go';b.textContent=name;b.onclick=()=>{map.closePopup();fn()};el.append(b)}
      btn('Ny punkt',()=>register(lat,lng,label,r.road));
      if(!planner.current())btn('Till fältlistan',()=>{planner.open();planner.add(lat,lng,label,'plan:'+plan.rev+':'+r.row)});
      L.popup({maxWidth:310}).setLatLng(e.latlng).setContent(el).openOn(map);
    }
    function planLoading(on){
      loading=on;
      const meta=container.querySelector('summary small');
      if(meta)meta.toggleAttribute('data-loading',on);
    }
    function render(){
      layer.clearLayers();
      const list=rows().filter(r=>doVal()==='alla'||r.region===doVal());
      const groups=[...new Set(list.map(group))].sort((a,b)=>a.localeCompare(b,'sv'));
      visible=list.filter(r=>enabled.has(group(r)));
      for(const r of visible.slice().sort((a,b)=>b.b-b.a-(a.b-a))){
        const ll=geom(r); if(ll.length<2)continue;
        L.polyline(ll,{color:colors[r.type]||'#35495e',weight:r.type==='Avvattning'?5:9,dashArray:r.type==='Avvattning'?'10 6':null,opacity:.87,bubblingMouseEvents:false})
          .bindTooltip(esc(group(r)+' · '+(r.name||r.road)),{sticky:true}).on('click',e=>popup(e,r)).addTo(layer);
      }
      const expanded=container.querySelector('details')?.open;
      container.innerHTML=`<details class="bd-layer" name="kartlager-detaljer" ${expanded?'open':''}><summary>Underhållsplaner<small class="${visible.length?'on':''}" ${loading?'data-loading':''}>${plan?visible.length+' av '+list.length:'Excel'}</small></summary>
        <p>${esc(message)} ${plan?'V'+plan.rev+' · '+esc(date(plan.at))+' · '+esc(doVal()==='alla'?'Alla områden':doVal()):''}</p>
        <div>${groups.map((k,i)=>`<button data-index="${i}" aria-pressed="${enabled.has(k)}"><i style="background:${colors[list.find(r=>group(r)===k).type]}"></i>${esc(k)} (${list.filter(r=>group(r)===k).length})</button>`).join('')}</div>
        <div><button data-import>Planer och import</button><button data-fit ${visible.length?'':'disabled'}>Visa på kartan</button></div></details>`;
      container.querySelectorAll('[data-index]').forEach(b=>b.onclick=()=>{
        const k=groups[b.dataset.index];enabled.has(k)?enabled.delete(k):enabled.add(k);
        Ark.LS.set(key(),[...enabled]);render();
      });
      container.querySelector('[data-import]').onclick=open;
      container.querySelector('[data-fit]').onclick=()=>{const bounds=L.latLngBounds([]);visible.forEach(r=>geom(r).forEach(p=>bounds.extend(p)));if(bounds.isValid()){close();map.fitBounds(bounds,{padding:[40,40],maxZoom:16})}};
    }
    function areaChanged(){enabled=new Set(Ark.LS.get(key(),[])||[]);render()}
    function accept(j){
      if(j.planVersion!==1)throw Error('Planstödet saknas på den anslutna servern.');
      if('plan' in j){plan=j.plan;previous=j.previous;local(scope,j).catch(()=>{})}
      message=plan?'':'Ingen gemensam plan ännu.';render();
    }
    async function refresh(){
      const c=Ark.conn(),id=++checking,k='underhall:1:'+(c?.url||'');
      planLoading(!!c);
      if(scope!==k){
        scope=k;plan=null;previous=false;message=c?'Hämtar …':'Anslut arket för att dela planer.';areaChanged();
        if(!c)return;
        const saved=await local(k).catch(()=>null);
        if(id!==checking||!same(c))return;
        if(saved?.plan){plan=saved.plan;previous=saved.previous;message='Lokal kopia';render()}
      }
      if(!c)return;
      try{
        const j=await Ark.get('underhallsplan',c,plan?'&since='+plan.rev:'');
        if(id===checking&&same(c))accept(j);
      }catch{if(id===checking){message=plan?'Lokal kopia. Kontrollera anslutningen.':'Kunde inte hämta plan.';render()}}
      finally{if(id===checking)planLoading(false)}
    }
    async function publish(c,rev,items,filename){
      if(!c||!same(c))throw Error('Kontrollera anslutningen till arket.');
      const j=await Ark.get('underhallsplan',c,'&since='+rev);
      if(!same(c)||j.planVersion!==1||j.rev!==rev)throw Error('Planen eller anslutningen har ändrats. Hämta på nytt.');
      ++checking;planLoading(false);
      const ctl=new AbortController(),timer=setTimeout(()=>ctl.abort(),40000);
      try {
        const result=await fetch(c.url,{method:'POST',headers:{'Content-Type':'text/plain;charset=utf-8'},signal:ctl.signal,
          body:JSON.stringify({key:c.key,action:'underhallsplan',rows:items,filename,rev})}).then(r=>r.json());
        if(!same(c)||!result.ok||result.rev!==rev+1||result.plan?.rows?.length!==items.length)throw Error(result.error||result.fel||'Kontrollera aktuell plan innan nytt försök.');
        ++checking;accept(result);
      }finally{clearTimeout(timer)}
    }

    function open(){
      const c=Ark.conn(),rev=plan?.rev||0,old=rows();
      const d=dialog('Underhållsplaner','Kartlager · Excel',`<p class="bp-loading bas-loading hidden" role="status"></p><div class="bd-scroll">
        <section><b>${esc(plan?.filename||'Ingen plan inläst')}</b>
          <small>${plan?`Version ${rev} · ${old.length} sträckor · ${date(plan.at)} · ${esc(plan.by)}`:esc(message)}</small>
          <div class="bp-actions"><button data-reload>Hämta senaste</button>${previous?'<button data-undo>Återställ föregående</button>':''}</div>
        </section><section><b>Importera en ny plan</b>
        <p>Välj bladet Mina objekt med länkar till PMSv4 eller använd en egen tabell med rubriker på första raden.</p>
        <div class="bp-cols">${names.slice(0,10).map((n,i)=>`<span>${standard[i]} · ${n}${i<3?'<strong> *</strong>':''}</span>`).join('')}</div>
        <small><strong>* Obligatoriskt</strong> · Start och slut i meter kan även hämtas ur PMS-länken. Exempel för väg 236 är 7400 till 7650. Typ kan vara Avv, Bel eller Grus.</small>
        <div class="bp-actions"><button data-template>Hämta mall</button><button class="bd-go" data-pick>Välj Excel-fil</button></div><input hidden style="display:none" type="file" accept=".xlsx"></section>
        <div data-setup></div><div data-preview></div><p role="status"></p></div>`);
      d.classList.add('bp-dialog');
      const $=s=>d.querySelector(s),file=$('input[type=file]'),out=$('[data-preview]'),setup=$('[data-setup]'),msg=$('.bd-scroll [role=status]'),progress=$('.bp-loading');
      const lock=text=>{
        const active=!!text;
        d.locked=active;$('.bd-close').disabled=active;$('.bd-scroll').inert=active;
        progress.textContent=text||'';progress.classList.toggle('hidden',!active);
      };
      $('[data-template]').onclick=()=>download('BAS underhållsplan',[names.slice(0,10)]);
      $('[data-pick]').onclick=()=>file.click();
      $('[data-reload]').onclick=async()=>{lock('Hämtar senaste planen …');try{await refresh();d.close();open()}finally{lock(false)}};
      async function commit(items,filename,omitted){
        if(!confirm(`Ersätt hela den gemensamma planen för alla driftområden med ${items.length} sträckor? ${omitted} rader lämnas utanför. Föregående version kan återställas.`))return;
        msg.textContent='';lock('Sparar och kontrollerar …');
        try{
          await publish(c,rev,items,filename);
          setup.innerHTML='';out.innerHTML='';msg.textContent='';
          $('.bd-scroll').innerHTML=`<section><h2>Planen är sparad</h2>${esc(filename)} · version ${plan.rev}<p>${plan.rows.length} sträckor bekräftade av servern. ${omitted} rader utelämnade.</p>
            <small>Öppna Kartlager → Underhållsplaner och tänd de år och arbeten du vill se. Driftområdesvalet styr urvalet.</small><button data-done>Klar</button></section>`;
          $('[data-done]').onclick=()=>d.close();
        }catch(e){msg.textContent=e.message;msg.scrollIntoView({block:'nearest'})}finally{lock(false)}
      }
      if($('[data-undo]'))$('[data-undo]').onclick=async()=>{
        lock('Hämtar föregående plan …');
        try{const j=await Ark.get('underhallsplan',c,'&previous=1');if(!j.plan?.rows||j.rev!==rev)throw Error('Hämta senaste versionen först.');
          await commit(j.plan.rows,j.plan.filename,0);
        }catch(e){msg.textContent=e.message}finally{lock(false)}
      };
      file.onchange=async()=>{
        const f=file.files[0];if(!f)return;
        file.value='';setup.innerHTML=out.innerHTML=msg.textContent='';lock('Läser filen på den här enheten …');
        try{
          const sheets=(await PlanReader.read(f)).filter(x=>x.rows.length);
          if(!sheets.length)throw Error('Inga ifyllda blad hittades.');
          setup.innerHTML=`<section><b>${esc(f.name)}</b><label>Blad<select data-sheet>${sheets.map((s,i)=>`<option value="${i}" ${s.name==='Mina objekt'?'selected':''}>${esc(s.name)}</option>`).join('')}</select></label>
            <div data-fields></div></section>`;
          msg.textContent='';
          const select=$('[data-sheet]');
          select.onchange=()=>{
            const sheet=sheets[+select.value];
            const header=sheet.rows.find(r=>Object.values(r.cells).some(v=>/^väg(nummer|nr)?\b/i.test(trim(v))))||sheet.rows[0];
            const data=sheet.rows.filter(r=>r.row>header.row),hidden=data.filter(r=>r.hidden).length;
            const template=sheet.name==='Mina objekt'||/pms/i.test(header.cells.O)?pms:standard;
            const choices=Object.keys(header.cells);
            $('[data-fields]').innerHTML=`<label class="bp-check"><input type="checkbox" data-all checked> Ta med dolda rader (${hidden} av ${data.length})</label>
              <label class="bp-check"><input type="checkbox" data-adjust> Anpassa ändpunkter högst 15 m till kartans vägnät</label>
              <details><summary>Kolumner · rubrikrad ${header.row}</summary><div class="bp-cols">${names.map((n,i)=>{
                const auto=choices.find(k=>trim(header.cells[k]).toLowerCase()===n.toLowerCase())||template[i];
                return `<label>${n}${i<3?'<strong> *</strong>':''}<select data-col><option value="">–</option>${choices.map(k=>`<option value="${k}" ${auto===k?'selected':''}>${k} · ${esc(header.cells[k])}</option>`).join('')}</select></label>`;
              }).join('')}</div></details>`;
            const preview=()=>{
              const fields=[...d.querySelectorAll('[data-col]')],cols=fields.map(s=>s.value);
              fields.forEach((s,i)=>s.setAttribute('aria-invalid',String(i<3&&!s.value&&(!i||!cols[11]))));
              const included=data.filter(r=>$('[data-all]').checked||!r.hidden);
              const checked=included.map(r=>parse(r,cols,{adjust:$('[data-adjust]').checked}));
              const good=checked.filter(r=>!r.problem).map(r=>r.item),bad=checked.filter(r=>r.problem),warn=good.filter(r=>r.warning);
              const invalid=cols.filter(Boolean).length!==new Set(cols.filter(Boolean)).size;
              out.innerHTML=`<section><h2>${good.length} av ${included.length} läsbara</h2>
                <small>${hidden&&!$('[data-all]').checked?hidden+' dolda rader bortvalda. ':''}${bad.length} fel · ${warn.length} anmärkningar</small>
                <p>${diff(old,good)}</p>
                ${invalid?'<strong>Samma kolumn är vald flera gånger.</strong>':''}
                <div class="bp-list">${[...bad,...checked.filter(x=>!x.problem)].slice(0,3000).map(({item:r,problem})=>`<div class="${problem?'bp-bad':''}"><b>Rad ${r.row} · ${esc(r.road||'Väg?')} · ${esc(r.source)}</b><br>${esc(problem||group(r)+' · '+(r.name||r.work))} ${esc(r.warning)}</div>`).join('')}</div>
                ${bad.length||warn.length?'<button data-errors>Hämta avvikelser</button>':''}
                <p>Hela den gemensamma planen ersätts. Bara läsbara rader sparas. Originalfilen stannar här.</p>
                ${!c?'<p>Anslut arket i Inställningar för att spara.</p>':''}
                <button class="bd-go" data-save ${!c||invalid||!good.length||good.length>3000?'disabled':''}>Ersätt plan med ${good.length} sträckor</button></section>`;
              if($('[data-errors]'))$('[data-errors]').onclick=()=>download('BAS avvikelser',[['Rad','Väg','Sektion','Meddelande'],...checked.filter(x=>x.problem||x.item.warning).map(({item:r,problem})=>[r.row,r.road,r.source,problem||r.warning])]);
              $('[data-save]').onclick=()=>commit(good,f.name,data.length-good.length);
            };
            $('[data-fields]').onchange=preview;preview();
          };
          select.onchange();setup.scrollIntoView({block:'start'});
        }catch(e){msg.textContent=e.message;msg.scrollIntoView({block:'end'})}finally{lock(false)}
      };
    }
    refresh().catch(()=>{});
    window.addEventListener('online',refresh);
    return {open,refresh,areaChanged};
  }
  g.BasPlan={mount,parse,pms,standard,diff};
})(window);
