// Användarens kartfiler läses lokalt. Endast symboler i kartutsnittet ritas.
(function(g) {
  'use strict';
  const {esc,fmt,date,local} = BasData;
  const specs = [
    {id:'culvert',title:'Vägtrummor',zoom:13,accept:'.zip,.shp,.geojson,.json',read:f=>CulvertReader.read(f),
      link:'https://www.trafikverket.se/e-tjanster/lastkajen--sveriges-vag--och-jarnvagsdata/',source:'Lastkajen',info:'Vägtrumma · geografisk vy. Välj Shape i ZIP, SHP eller GeoJSON.'},
    {id:'parcel',title:'Fastighetsgränser',zoom:15,accept:'.gpkg,.geojson,.json',read:f=>ParcelReader.read(f),
      link:'https://geotorget.lantmateriet.se/geodataprodukter?category=nedladdning',source:'Lantmäteriet',info:'Fastighetsindelning, vektor · GeoPackage eller GeoJSON. Gränserna är vägledande.'}
  ];
  function bounds(row) {
    if (!row.lines) {
      const y = row.endLat ?? row.lat, x = row.endLon ?? row.lon;
      return [Math.min(row.lat,y),Math.min(row.lon,x),Math.max(row.lat,y),Math.max(row.lon,x)];
    }
    const b = [90,180,-90,-180];
    for (const line of row.lines) for (const [y,x] of line) {
      if (y<b[0]) b[0]=y; if (x<b[1]) b[1]=x;
      if (y>b[2]) b[2]=y; if (x>b[3]) b[3]=x;
    }
    return b;
  }
  function mount(map,planner,container,close,register) {
    for (const s of specs) {
      const card = document.createElement('details');
      card.className = 'bd-layer';
      card.setAttribute('name', 'kartlager-detaljer');
      card.innerHTML = `<summary>${s.title}<small data-loading>Läser …</small></summary>
        <p>${s.info} <a href="${s.link}" target="_blank" rel="noopener">${s.source} ↗</a></p>
        <div><button data-toggle aria-pressed="false" disabled>Visa</button><button data-fit disabled>Hitta på kartan</button>
        <label class="bd-upload">Välj fil<input type="file" accept="${s.accept}" disabled></label>
        <button data-clear disabled>Ta bort</button></div><small role="status"></small>`;
      container.appendChild(card);
      const $ = sel => card.querySelector(sel);
      const toggle = $('[data-toggle]'), fit = $('[data-fit]'), clear = $('[data-clear]'), input = $('input');
      const status = $('[role=status]'), meta = $('summary small'), layer = L.layerGroup().addTo(map);
      const key = 'layer:'+s.id;
      let saved, enabled = Ark.LS.get(key,false), busy = true, timer, extent, error = '';
      function controls() {
        toggle.disabled = fit.disabled = clear.disabled = busy || !saved;
        input.disabled = busy;
        toggle.setAttribute('aria-pressed',String(!!saved && enabled));
        toggle.textContent = saved && enabled ? 'Släck' : 'Tänd';
        meta.toggleAttribute('data-loading', busy);
        meta.textContent = busy ? 'Läser …' : saved ? (enabled?'På':'Av')+' · '+fmt(saved.rows.length) : 'Välj fil';
        meta.classList.toggle('on',!!saved && enabled);
      }
      function index(data) {
        saved = data;
        extent = L.latLngBounds([]);
        if (saved) {
          for (const row of saved.rows) {
            row.box = bounds(row);
            extent.extend([row.box[0],row.box[1]]).extend([row.box[2],row.box[3]]);
          }
        }
      }
      function draw() {
        layer.clearLayers();
        controls();
        status.textContent = error || (saved ? saved.name+' · inläst '+date(saved.at)+(saved.skipped?' · '+fmt(saved.skipped)+' överhoppade':'') : 'Filen sparas bara på den här enheten.');
        if (!saved || !enabled) return;
        if (map.getZoom() < s.zoom) { status.textContent += ' · Zooma in för att visa.'; return; }
        const b = map.getBounds().pad(.1), south = b.getSouth(), west = b.getWest(), north = b.getNorth(), east = b.getEast();
        let count = 0, vertices = 0;
        for (const row of saved.rows) {
          const [y0,x0,y1,x1] = row.box;
          if (y0>north || x0>east || y1<south || x1<west) continue;
          if (++count>1250 || vertices>90000) { status.textContent += ' · Zooma in för att visa alla objekt.'; break; }
          if (row.lines) {
            vertices += row.lines.reduce((a,line)=>a+line.length,0);
            const feature = L.polyline(row.lines,{weight:1.6,color:'#992952',opacity:.87,dashArray:'6 3',interactive:!!row.name,bubblingMouseEvents:false}).addTo(layer);
            if (row.name) feature.bindTooltip(esc(row.name),{sticky:true});
          } else {
            const start = [row.lat,row.lon], stop = row.endLat == null ? null : [row.endLat,row.endLon];
            if (stop) L.polyline([start,stop],{weight:4,color:'#007e97',interactive:false}).addTo(layer);
            const marker = L.circleMarker([(y0+y1)/2,(x0+x1)/2],{radius:6,color:'#fff',weight:2,fillColor:'#007e97',fillOpacity:1,bubblingMouseEvents:false}).addTo(layer);
            marker.on('click', () => {
              const p = marker.getLatLng(), name = row.name || 'Vägtrumma';
              const add = () => {
                map.closePopup();
                planner.open();
                planner.add(p.lat,p.lng,name,'trumma:'+row.id+':'+p.lat+':'+p.lng);
              };
              if (planner.picking()) return add();
              const el = document.createElement('div');
              el.innerHTML = `<b>${esc(name)}</b><br>Vägtrumma · ${esc(row.id)}<br>${p.lat.toFixed(5)}, ${p.lng.toFixed(5)}`;
              if (register) {
                const b=document.createElement('button');
                b.className='bd-go'; b.textContent='Registrera i BAS';
                b.onclick=()=>{ map.closePopup(); register(p.lat,p.lng,'Vägtrumma · '+row.id+' · '+name+' · '); };
                el.appendChild(b);
              }
              if (!planner.current()) {
                const btn = document.createElement('button');
                btn.className = 'bd-go'; btn.textContent = 'Till fältlistan'; btn.onclick = add; el.appendChild(btn);
              }
              L.popup().setLatLng(p).setContent(el).openOn(map);
            });
          }
        }
      }
      const show = on => { enabled = on; Ark.LS.set(key,on); draw(); };
      toggle.onclick = () => show(!enabled);
      fit.onclick = () => {
        if (!saved || !extent.isValid()) return;
        show(true); close();
        map.setView(extent.getCenter(),Math.max(s.zoom,Math.min(18,map.getBoundsZoom(extent))));
        if (!saved.rows.some(row=>map.getBounds().intersects([[row.box[0],row.box[1]],[row.box[2],row.box[3]]]))) {
          const [y,x] = saved.rows[0].box;
          map.setView([y,x],s.zoom+1);
        }
      };
      clear.onclick = async () => {
        if (!saved || !confirm('Ta bort '+s.title.toLowerCase()+' från den här enheten?')) return;
        busy = true; controls();
        try { await local(key,null); index(null); error = ''; show(false); }
        catch { error = 'Det gick inte att ta bort filen.'; }
        finally { busy = false; draw(); }
      };
      input.onchange = async () => {
        const f = input.files[0]; if (!f || busy) return;
        input.value = '';
        if (saved && !confirm('Ersätta '+saved.name+' på den här enheten?')) return;
        busy = true; controls(); status.textContent = 'Kontrollerar '+f.name+' …';
        try {
          const rows = await s.read(f);
          const data = {rows,name:f.name,at:new Date().toISOString(),skipped:rows.skipped||0};
          await local(key,data);
          index(data);
          error = ''; enabled = true; Ark.LS.set(key,true);
        } catch(e) { error = e.name==='QuotaExceededError' ? 'Lagringen är full. Välj ett mindre område.' : e.message; }
        finally { busy = false; draw(); }
      };
      map.on('moveend',()=>{ if (enabled && saved) { clearTimeout(timer); timer = setTimeout(draw,120); } });
      local(key).then(index).catch(()=>{error='Enhetens lokala lagring är inte tillgänglig.';}).finally(()=>{busy=false;draw();});
    }
  }
  g.LocalLayers = {mount,bounds};
})(window);
