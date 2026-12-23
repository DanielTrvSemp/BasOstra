// Jämför två avstånd från väglinjen på samma sida vid jämnt fördelade sektioner.
(function(g){
  'use strict';
  const {esc,fmt,dialog,local}=BasData;
  function sample(h,side,start,width){
    const sign=side==='Vä'?-1:1, vals=Array.from({length:width+1},(_,i)=>h[25+sign*(start+i)]);
    return vals.every(Number.isFinite)?100*(vals[0]-vals[width])/width:null;
  }
  function stations(a,b){
    const n=Math.max(1,Math.min(10,Math.ceil((b-a)/20)));
    return Array.from({length:n+1},(_,i)=>Math.round(a+(b-a)*i/n));
  }
  function open(road,work,a,b){
    const r=Engine.findRoad(road);
    if(!r||!Number.isInteger(a)||!Number.isInteger(b)||a<0||b<=a||b>r.lm){alert('Kontrollera start och slut för sträckan.');return}
    const d=dialog('Slänt längs räcke','Väg '+road+' · MED '+a+'–'+b+' m',`<div class="bd-scroll">
      <section><b>${esc(work.type)} · ${stations(a,b).length} stickprov</b>
      <p>Välj var slänten börjar, räknat från väglinjen. Mätningen sker vinkelrätt ut från vägen i MED-riktningen.</p>
      <div class="bp-cols"><label>Avstånd från mitt (m)<input type="number" min="0" max="24" value="5"></label><label>Mätbredd (m)<input type="number" min="1" max="25" value="5"></label></div>
      <small>Positivt värde betyder fall utåt. Ett dike, en bro eller fel vägkant kan påverka resultatet. Kontrollera i fält innan beslut om hylla.</small></section>
      <div role="status"></div><section><button data-run>Hämta markhöjd</button> <button data-file>Välj lokal XYZ</button><input style="display:none" type="file" accept=".xyz,.csv,.txt">
      <small>Markhöjd Direkt kräver anslutning. Lokal fil i SWEREF 99 TM, öst nord höjd i meter, högst 12 MB.</small></section>
      </div>`);
    d.classList.add('bp-dialog');
    const [start,width,file]=d.querySelectorAll('input'),out=d.querySelector('[role=status]'),run=d.querySelector('[data-run]');
    let samples=[],seq=0;
    function draw(){
      const x=+start.value,w=+width.value;
      if(!start.value||!Number.isInteger(x)||!Number.isInteger(w)||x<0||w<1||w+x>25){out.textContent='Ange hela meter inom 0–25 m från väglinjen.';return}
      const sides=['Vä','Hö'].includes(work.side)?[work.side]:['Vä','Hö'];
      out.innerHTML=sides.map(side=>{
        const values=samples.map(p=>sample(p.h,side,x,w)),valid=values.filter(Number.isFinite);
        const mean=valid.length>=2?valid.reduce((a,b)=>a+b)/valid.length:null;
        return `<section><b>${side==='Vä'?'Vänster':'Höger'} · ${mean==null?'För få mätningar':'Medelfall '+fmt(mean,' %')}</b>
          <small>${valid.length} av ${samples.length} stickprov · ${x}–${x+w} m från mitt</small>
          <div class="wx-depth">${values.map((v,i)=>`<span>${samples[i].m} m<b>${fmt(v,' %')}</b></span>`).join('')}</div>
          <small>${esc([...new Set(samples.map(p=>p.source))].join(' · '))}</small></section>`;
      }).join('');
    }
    start.oninput=width.oninput=()=>{if(samples.length)draw()};
    async function read(f){
      const id=++seq;run.disabled=true;samples=[];out.textContent='Förbereder stickprov …';
      try {
        if(f&&f.size>12582912)throw Error('Filen får vara högst 12 MB.');
        const str=f?await f.text():null, ms=stations(a,b),data=[];
        let unavailable='';
        for(const m of ms){
          if(!d.open||seq!==id)return;
          out.textContent='Mäter '+(data.length+1)+' av '+ms.length+' …';
          let h=[],source='Saknas';
          try {
            const c=RoadInfo.crossSection(r,m);
            if(f){h=RoadInfo.sampleXYZ(str,c.points);source=f.name}
            else {
              const q='&e='+c.e.toFixed(2)+'&n='+c.n.toFixed(2)+'&a='+c.a.toFixed(6);
              let res=await local('terrain'+q).catch(()=>null);
              if(res?.heights)source='Lokalt sparad markprofil';
              else if(!unavailable&&Ark.conn()&&navigator.onLine!==false){
                try{res=await Ark.get('markprofil',null,q);if(!Array.isArray(res.heights))throw Error('Markhöjd saknas.');
                  source='Lantmäteriet';local('terrain'+q,res).catch(()=>{});
                }catch(e){unavailable=e.message}
              }
              if(Array.isArray(res?.heights))h=res.heights;
            }
          }catch{}
          data.push({m,h,source});
          if(f)await new Promise(resolve=>setTimeout(resolve,0));
        }
        if(seq!==id||!d.open)return;
        samples=data;draw();
        if(unavailable||!samples.some(p=>p.h.length))out.insertAdjacentHTML('beforeend',`<p>${esc(unavailable||'Markhöjder saknas.')} Välj lokal XYZ för att mäta från egen fil.</p>`);
      }catch(e){if(id===seq)out.textContent=e.message}finally{if(id===seq)run.disabled=false}
    }
    run.onclick=()=>read();
    d.querySelector('[data-file]').onclick=()=>file.click();
    file.onchange=()=>{if(file.files[0])read(file.files[0]);file.value=''};
    read();
  }
  g.BasSlope={open,sample,stations};
})(window);
