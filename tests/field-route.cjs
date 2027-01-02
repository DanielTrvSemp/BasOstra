// node tests/field-route.cjs – inga nätanrop eller riktiga användaruppgifter.
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const read = f => fs.readFileSync(require('node:path').resolve(__dirname, '..', f), 'utf8');
const env = { AbortController, console };
env.window = env;
for (const file of ['orter.js','route-order.js','field-route.js']) vm.runInNewContext(read(file), env);
const api = env.FieldRoute;
const line = '_p~iF~ps|U_ulLnnqC_mqNvxq' + String.fromCharCode(96) + '@';
const route = { code:'Ok', routes: [{ geometry:line, duration:3600, distance:54321 }] };
const table = { code:'Ok', durations:[[0,100,10],[5,0,50],[100,10,0]] };
const A = { name:'A', lat:59.5, lon:14.2 }, B = { name:'B', lat:59.4, lon:13.6 };
const draft = { stops:[A,B], returnHome:true, minutes:10, expiresAt:10100 };
const dist = (a,b,c,d) => 111000*Math.hypot(a-c,(b-d)*0.5);
const controller = new AbortController();
const run = async () => {
  const calls = [];
  const get = async url => { calls.push(url); return url.startsWith('/table') ? table : route; };
  const best = await api.calculate(draft,controller.signal,get);
  assert.equal(best.stops[0],B);
  assert.equal(draft.stops[0],A);
  assert.equal(calls.length,2);
  assert.match(calls[0], /table\/v1\/driving\/13\.500850,59\.378547;14\.200000,59\.500000;13\.600000,59\.400000\?annotations=duration/);
  assert.match(calls[1], /13\.600000,59\.400000;14\.200000,59\.500000;13\.500850,59\.378547\?/);
  assert.equal(best.points.length,3);
  assert.equal(best.points[2][1],-126.453);
  assert.equal(api.total(best.trip.seconds, draft.stops.length, 10),80);
  assert.equal(api.total(3600,2,0),60);
  assert.equal(api.total(3600,2,-1),60);
  assert.equal(api.total(3600,2,15),90);
  assert.equal(api.town({lat:59.7124,lon:14.1683},dist),'Filipstad');
  assert.match(api.town({lat:59.531,lon:14.27},dist),/Storfors/);
  assert.match(api.town({lat:60.5,lon:12.9},dist),/^Nära /);
  calls.length=0;
  const manual = await api.calculate({...draft,manual:true,returnHome:false},controller.signal,get);
  assert.equal(manual.stops[0],A);
  assert.equal(calls.length,1);
  assert.equal(manual.trip.key.split(';').length,3);
  const fallback = await api.calculate(draft,controller.signal,async url => url.startsWith('/table')?{}:route);
  assert.ok(fallback.trip.unsorted);
  assert.equal(fallback.stops[0],A);
  await assert.rejects(api.calculate(draft,controller.signal,async()=>({})));
  await assert.rejects(api.calculate(draft,controller.signal,async()=>({routes:[{duration:2,distance:0,geometry:'bad'}]})));
  const old = {stops:[A,B,{home:true,lat:59,lon:13}], index:2, active:true};
  const mig = api.restore(old,100,true);
  assert.equal(mig.index,2);
  assert.equal(mig.expiresAt,43200100);
  assert.equal(mig.stops.length,2);
  assert.equal(api.restore({...old,done:true},100,true).stops.length,0);
  const stored = {...draft,stops:best.stops,trip:best.trip};
  assert.ok(api.restore(stored,10099).trip);
  assert.equal(api.restore({...stored,stops:[A]},10099).trip,null);
  assert.equal(api.restore(stored,10100).stops.length,0);
  assert.equal(api.restore({stops:[A]},0).stops.length,0);
  console.log('OK · körordning, hemresa, koordinater, orter, körtid, fel, migrering och utgångstid');

  // Minimal DOM/Leaflet med kontrollerbar klocka, inklusive sent svar efter ändring.
  let now=1000, user='Test 1', following=true, green=0, fitted=0, confirmed=false;
  const bucket={}, ids={}, timers=new Map(), listeners={}, container={ addEventListener(type,fn){listeners[type]=fn;} };
  const $ = id => ids[id] ||= { id, style:{}, children:[], setAttribute(){}, querySelector(){return null;},
    classList:{s:new Set(), toggle(name,v){if(v??!this.s.has(name)){this.s.add(name);return true;}this.s.delete(name);return false;},
      contains(name){return this.s.has(name);},remove(name){this.s.delete(name);}},
    getBoundingClientRect:()=>({right:370,top:15}) };
  const map={ getContainer:()=>container, getSize:()=>({x:1280,y:900}),
    mouseEventToLatLng:()=>({lat:A.lat,lng:A.lon}), on(){},fitBounds(){fitted++;} };
  let timer=0, requestCount=0, delayed;
  Object.assign(env,{
    document:{body:$('body'),addEventListener(){}},navigator:{onLine:true},Date:class extends Date {static now(){return now;}},
    addEventListener:(key,fn)=>{listeners[key]=fn;},requestAnimationFrame:()=>{},
    setTimeout(fn,ms){timers.set(++timer,{fn,at:now+ms});return timer;},clearTimeout:id=>timers.delete(id),
    Ark:{namn:()=>user,conn:()=>null,LS:{get:k=>bucket[k]&&JSON.parse(bucket[k]),set(k,v){bucket[k]=JSON.stringify(v);return true;}}},
    localStorage:{removeItem:k=>delete bucket[k.slice(4)]},
    L:{layerGroup:()=>({addTo(){return this;},clearLayers(){green=0;}}),latLngBounds:()=>({extend(){}}),
      marker:()=>({addTo(){}}),divIcon:()=>({}),polyline:(pts,opts)=>({addTo(){if(opts.color==='#008746')green++;}})},
    fetch:async url=>{requestCount++;return {ok:true,json:async()=>url.includes('/table/')?table:route};}
  });
  const flush = async ms => {
    now+=ms;
    for(const [key,t] of [...timers]) if(t.at<=now && timers.delete(key)) t.fn();
    await new Promise(resolve=>setImmediate(resolve));
  };
  const app = api.mount({map,$,esc:String,distance:dist,gps:()=>null,follow:v=>{const prev=following;following=v;return prev;},
    refreshPoints(){}, ownPlace:()=>A.name,toast(){},ask:async()=>confirmed});
  const data = ()=>JSON.parse(Object.values(bucket)[0]);
  const press = ()=>listeners.pointerdown({isPrimary:true,button:0,pointerId:1,clientX:5,clientY:8,target:{closest:()=>false}});
  app.open(); assert.ok(app.picking()); assert.equal(following,false);
  press();listeners.pointerup(); await flush(600); assert.equal(Object.keys(bucket).length,0);
  press();listeners.pointermove({pointerId:1,clientX:60,clientY:15});await flush(600);assert.equal(Object.keys(bucket).length,0);
  press();await flush(550);assert.equal(data().stops.length,1);
  app.add(B.lat,B.lon,B.name,'2');app.add(B.lat,B.lon,B.name,'2');assert.equal(data().stops.length,2);
  await flush(400);await flush(1100);
  assert.equal(data().stops[0].name,'B');assert.equal(green,1);assert.ok(fitted);
  assert.equal($('routeTotal').textContent,'Totalt 1 h 20 min');
  $('routeMinutes').oninput({target:{value:'25'}});
  assert.equal($('routeTotal').textContent,'Totalt 1 h 50 min');
  assert.equal(requestCount,2);
  const goodFetch=env.fetch;
  env.fetch=()=>new Promise(resolve=>{delayed=resolve;});
  $('routeReturnHome').onchange({target:{checked:false}});
  await flush(1500);
  assert.ok($('routeStatus').classList.contains('bas-loading'));
  const row={dataset:{index:'1'}};
  $('routeStops').onkeydown({target:{closest:()=>row},key:'ArrowUp',preventDefault(){}});
  delayed({ok:true,json:async()=>table});env.fetch=goodFetch;
  await flush(1500);await flush(1100);
  assert.equal(data().stops[0].name,'A');assert.equal(data().manual,true);
  assert.equal(data().trip.key.split(';').length,3);
  assert.ok(!$('routeStatus').classList.contains('bas-loading'));
  $('routeStart').onclick();
  assert.equal(following,true);assert.ok(!app.picking());assert.equal(app.current().name,'A');
  const end=data().expiresAt;assert.equal(end-now,43200000);
  $('routeDriveNext').onclick();assert.equal(app.current().name,'B');assert.equal(data().expiresAt,end);
  user='Test 2';app.sync();assert.equal(app.current(),null);
  user='Test 1';app.sync();assert.equal(app.current().name,'B');
  await $('routeDriveStop').onclick();assert.equal(app.current().name,'B');
  confirmed=true;await $('routeDriveStop').onclick();assert.equal(app.current(),null);assert.equal(Object.keys(bucket).length,0);
  env.navigator.onLine=false;app.open();app.add(A.lat,A.lon,A.name);
  assert.match($('routeStatus').textContent,/Offline/);
  $('routeStart').onclick();$('routeDriveNext').onclick();assert.equal(app.current().home,true);
  await flush(43200001);assert.equal(app.current(),null);assert.equal(Object.keys(bucket).length,0);
  console.log('OK · tryck, panorering, långtryck, dubblett, grön linje, manuell ändring under anrop, minuter, GPS-läge, profil, avslut, offline och 12 h');
  const html = read('index.html');
  for(const match of read('field-route.js').matchAll(/\$\('(\w+)'\)/g)) assert.ok(html.includes('id="'+match[1]+'"'),match[1]);
  assert.ok(!html.includes('routeName') && !html.includes('routeAddMap'));
  assert.ok(html.indexOf('src="field-route.js"') < html.indexOf('src="app.js"'));
  for(const f of ['field-route.js','route-order.js']) assert.ok(read('sw.js').includes("'"+f+"'"));
};
run().catch(e=>{console.error(e);process.exitCode=1;});
