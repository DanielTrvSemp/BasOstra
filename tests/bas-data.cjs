// Kör från projektroten med node tests/bas-data.cjs. Inga nätanrop eller riktiga användaruppgifter.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const cache = new Map(), conn = {url:'https://test.invalid/',key:'test'};
const box = {console, AbortController, setTimeout, clearTimeout, navigator:{onLine:true}, Xlsx:{bok:x=>x}, Ark:{
  LS:{get:(k,d)=>cache.get(k)??d,set:(k,v)=>{cache.set(k,v);return true;}},conn:()=>conn
}};
box.window = box;
vm.createContext(box);
for (const name of ['sweref','granser','roads','do','engine','bas-data','work-register','local-layers','report']) {
  vm.runInContext(fs.readFileSync(name+'.js','utf8'),box,{filename:name+'.js'});
}
const {RoadInfo:R, WorkRegister:W, Ark, Report, Engine, LocalLayers} = box;
Engine.load(box.ROADS);
const road = Engine.findRoad(236);
async function test(){
  let requests = 0;
  const rows = [[0,7745,222,70,7.5,2024,23,'BK1','Statlig',2,1],[7745,8000,333,80,8,2025,31,'BK4','Statlig',3,2],[8100,9000,410,80,null]];
  Ark.get = async (action,_,query)=>{
    requests++;
    assert.equal(action,'vagsektioner');
    assert.equal(query,'&vag=236');
    return {fetchedAt:new Date().toISOString(),county:17,segments:rows};
  };
  await Promise.all([R.ensure('236'),R.ensure('236'),R.ensure('236')]); await R.ensure('236');
  assert.equal(requests,1);
  assert.equal(R.facts('236',7744).a,222); assert.equal(R.facts('236',7745).a,333);
  assert.equal(R.facts('236',7745).width,8); assert.equal(R.facts('236',7745).h,80);
  assert.equal(R.facts('236',8000).a,undefined); assert.equal(R.facts('236',9000).width,undefined);
  assert.equal(R.facts('236',9000).a,410); assert.equal(R.facts('236',9001).a,undefined);
  assert.equal(JSON.stringify(R.runs(road,'s',[[0,1]])),JSON.stringify([[0,7745,1],[7745,8000,2],[8000,road.lm,1]]));
  const body = R.showData({nvdb:{ok:true,data:{RoadOwner:{Value:'<skadlig>'},SpeedLimit:80,RoadWidth:null}},mat20:{ok:true,data:{RutDepthMax17:6.7}}});
  assert.ok(body.includes('6,7 mm') && body.includes('80 km/h') && body.includes('&lt;skadlig&gt;'));
  assert.ok(!body.includes('<skadlig>') && !body.includes('>0 m<'));
  box.navigator.onLine=false; await R.ensure('236',true);assert.equal(requests,1);
  await assert.rejects(R.detail('236',7745)); box.navigator.onLine=true;
  console.log('OK · sektorgräns, glapp, reservvärden, samordnade anrop, offline och källvärden');
  const cross = R.crossSection(road,7745), center = Engine.pointAt(road,7745,'med');
  const up = Engine.pointAt(road,7749,'med'), down = Engine.pointAt(road,7741,'med');
  const [x,y] = cross.points[50];
  assert.ok((up.E-down.E)*(y-center.N)-(up.N-down.N)*(x-center.E)<0);
  assert.ok(Math.abs(Math.hypot(x-center.E,y-center.N)-25)<1e-5);
  for(const name of ['E45','236','62']) for(const m of [0,Engine.findRoad(name).lm]) {
    assert.equal(R.crossSection(Engine.findRoad(name),m).points.length,51);
  }
  const xyz = cross.points.map(([e,n],i)=>i===3 ? '' : [e,n,80+i/10].join(';')).join('\n');
  const h = R.sampleXYZ(xyz,cross.points);
  assert.equal(h[3],null);assert.equal(h[25],82.5); assert.equal(h[0],80);
  assert.ok(R.chart(h,'test').includes('50 av 51'));assert.throws(()=>R.chart(Array(51).fill(null),''));
  const known = R.chart(h,'test',13);
  assert.match(known,/class="sl-road-center" d="M220 12V158"/);
  assert.match(known,/class="sl-road-edge" d="M174\.5 12V158 M265\.5 12V158"/);
  assert.match(known,/6,5 m från vägmitt/);
  const unknown = R.chart(h,'test');
  assert.match(unknown,/Vägmitt/);
  assert.match(unknown,/vägbredd saknas/);
  assert.doesNotMatch(unknown,/class="sl-road-edge"/);
  assert.equal(String(LocalLayers.bounds({lines:[[[60,13],[59,14]]]})),'59,13,60,14');
  assert.equal(String(LocalLayers.bounds({lat:60,lon:13,endLat:59,endLon:14})),'59,13,60,14');
  console.log('OK · riktning, profil vid vägstart och slut, lokalt XYZ, luckor och lagerutbredning');
  let backend = {ok:true,rev:0,registerVersion:1,items:null}, posts=0;
  Ark.get = async a => {assert.equal(a,'arbetsregister');return backend;};
  box.fetch = async (url,opt)=>{
    assert.equal(url,conn.url);const data = JSON.parse(opt.body);assert.equal(data.action,'arbetsregister');
    assert.equal(data.rev,backend.rev);posts++;backend={...backend,rev:backend.rev+1,items:data.items};
    return {json:async()=>backend};
  };
  const auth = await W.refresh();
  const prev = W.names().map(a=>W.lookup(a));
  const next = prev.map((v,i)=>i===0?{...v,name:'Nytt räcke',color:'#113355',account:'123'}:v);
  next.push({id:'st',name:'Trumma',unit:'st',color:'#047299',active:true,account:''});
  const prepared = W.prepare(prev,next);
  assert.throws(()=>W.prepare(prev,[...next,{...next[0],id:'bad',name:'Nysättning räcke'}]));
  assert.throws(()=>W.prepare(prev,[{...next[0],name:'=1+1'}]));
  assert.throws(()=>W.prepare(prev,[{...next[0],active:false}]));
  backend.registerVersion=0;await assert.rejects(W.save(auth,prepared));assert.equal(posts,0);
  backend.registerVersion=1; backend.rev=1;await assert.rejects(W.save(auth,prepared));assert.equal(posts,0);
  backend.rev=0;await W.save(auth,prepared);assert.equal(posts,1);
  assert.equal(W.lookup('Nysättning räcke').name,'Nytt räcke');assert.equal(W.lookup('Nytt räcke').color,'#113355');
  assert.equal(W.account(['Nytt räcke']),'123');assert.equal(W.account(['Nytt räcke','Trumma']),'');
  assert.ok(W.piece('Trumma'));assert.equal(W.names().length,6);
  console.log('OK · delat register, gamla namn, konto, färger, fel skriptversion och samtidiga ändringar');
  const sheets=Report.inventeringExcel([{road:'236',rows:[{id:'P1',nr:1,med:100,till:200,ranges:[
    {type:'Nytt räcke',side:'Vä',a:100,b:200},{type:'Nytt räcke',side:'Vä',a:150,b:200},
    {type:'Trumma',side:'Hö',a:125,b:125},{type:'Trumma',side:'Hö',a:150,b:150}
  ]}]}]);
  const totals=sheets[1].rader.at(-1);
  assert.equal(totals[4],100); assert.equal(totals[5],2);
  assert.equal(sheets[0].rader.find(r=>r[4]==='Nytt räcke')[14],'123');
  assert.equal(sheets[0].rader.find(r=>r[4]==='Trumma')[3],'');
  const html=fs.readFileSync('index.html','utf8'), worker=fs.readFileSync('sw.js','utf8');
  for(const f of ['bas-data.css','bas-data.js','work-register.js','culvert-reader.js','parcel-reader.js','local-layers.js']) {
    assert.ok(html.includes('"'+f+'"') && worker.includes("'"+f+"'"));
    assert.ok(html.indexOf('"'+f+'"')<html.indexOf('"app.js"'));
  }
  console.log('OK · Excel summerar meter och styck var för sig, nya filer finns i offlineversionen');
}
test().catch(e=>{console.error(e);process.exitCode=1;});
