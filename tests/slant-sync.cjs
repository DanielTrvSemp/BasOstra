// Isolated synthetic data only. No UI, external calls or live account.
'use strict';
const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict');
const src=f=>fs.readFileSync(__dirname+'/../'+f+'.js','utf8').replace(/\r/g,'');
global.window=global;
global.localStorage={m:new Map(),getItem(k){return this.m.get(k)??null},setItem(k,v){this.m.set(k,v)}};
Object.defineProperty(navigator,'onLine',{value:false,writable:true});
const events=new EventTarget();
global.dispatchEvent=e=>events.dispatchEvent(e);
global.addEventListener=(...a)=>events.addEventListener(...a);
const db=new Map();
global.mockq=async(mode,fn)=>fn({put:e=>db.set(e.uid,structuredClone(e)),delete:i=>db.delete(i),getAll:()=>({result:structuredClone([...db.values()])}),count:()=>({result:db.size})})?.result;
let remote=[], sent=[];
global.fetch=async (url,options={})=>{
 assert.match(url,/^mock(\?|$)/);
 if(options.method==='POST'){
  const q=JSON.parse(options.body);sent.push(q);
  if(q.action==='andra'){const p=remote.find(x=>x.id===q.id);assert(p);Object.assign(p,q.falt);return Response.json({ok:true,id:q.id});}
  const id='new'+sent.length;
  remote.push({id,vag:q.vag,med:q.med,till:q.till,status:q.status,vad:q.vad,sida:q.sida,forslag:q.forslag});
  return Response.json({ok:true,id});
 }
 return Response.json({ok:true,punkter:structuredClone(remote),v:15,konton:[]});
};
for(const name of ['status','sheet','bas-data','work-register','slant'])vm.runInThisContext(src(name).replace(/  async function qtx[^]+?\n  }/,'  const qtx=mockq;'),{filename:name});
Ark.LS.set('conn',{url:'mock',key:'test'});
const code=src('app');
function cut(a,b){const i=code.indexOf(a),j=code.indexOf(b,i+1);assert(i>=0&&j>=0,a);return code.slice(i,j)}
const defs=code.split('\n').filter(l=>/^  const (medOf|invSidaTxt|invRangeKey|invRangeWorkKey|invFingerprint|invRangeTouches) /.test(l)).join('\n');
const functions=['invPunktArbeten','invFields','invSlaIhopArbeten','invDetaljer','invRoadState','invSaveWork','invQueueGroup','invGruppSparad'].map(n=>{
 const start=code.search(new RegExp('^  (async )?function '+n+'\\(','m'));
 assert(start>=0,n);return code.slice(start,code.indexOf('\n  }',start)+4);
}).join('\n');
const core=defs+'\n'+cut('  const invNames =','  // Gatuvy-intervall')+functions+'\n'+cut('  const invSlopeIds =','  function invSlopeDraw')+cut('  Ark.checkRemoval =',"  window.addEventListener('ark-changed'");
const env={
 invBusy:new Set(),invRoad:'236',invWork:{roads:{}},INV_WORK_KEY:'invWork',invFocus:null,invReveal:null,invRecentSel:'',invStorageOk:true,
 invLista:()=>Ark.project(remote),invSchedule(){},invRefresh(){},fmtM:n=>n+' m',toast(){}
};
const api=new Function('e','with(e){'+core+'\nreturn {invSlopeContext,invPunktArbeten,invQueueGroup,invRoadState}}')(env);
const road='236', rail={type:'Nysättning räcke',side:'Hö',a:100,b:300}, section=(a,b,side='Hö')=>({a,b,side});
const make=(id)=>({id,vag:road,status:'Inventering',sida:'Hö',med:100,till:300,vad:'Testnotis\nNysättning räcke · 100 m → 300 m · Höger',forslag:rail.type});
const group=uid=>({uid,road,a:100,b:300,ranges:[{...rail}]});
const ctx=(g,p)=>api.invSlopeContext(road,g,p,g?.ranges||api.invPunktArbeten(p),{...rail});
const shelves=(p)=>api.invPunktArbeten(p).filter(x=>x.type==='Hylla').map(({a,b,side})=>({a,b,side}));
const sync=async()=>{navigator.onLine=true;const r=await Ark.sync();navigator.onLine=false;assert.equal(r.failed,0,r.lastError);assert.equal(db.size,0)};
(async()=>{
 const state=api.invRoadState(road),g=group('local'); state.groups=[g]; const l=ctx(g);
 await l.add([section(110,165),section(150,185),section(240,260)]);
 assert.deepEqual(g.ranges.filter(r=>r.type==='Hylla').map(r=>[r.a,r.b]),[[110,185],[240,260]]);
 assert.equal(Ark.LS.get('invWork').roads[road].groups[0].ranges.length,3);
 await assert.rejects(l.add([section(110,160)]),/redan/);
 await assert.rejects(l.add([section(120,185,'Vä')]),/sektion/);
 await assert.rejects(l.add([section(20,185)]),/sektion/);
 env.invBusy.add(g.uid);await assert.rejects(l.add([section(215,230)]),/sparas/);env.invBusy.clear();
 state.groups=[];await assert.rejects(l.add([section(215,230)]),/bort/);assert.equal(db.size,0);
 console.log('OK: local group, overlap, gaps, duplicate, bounds, side and removed/busy IDs');
 const p=make('p1');remote.push(p);const saved=ctx(null,p);
 await saved.add([section(150,200)]);assert.equal(db.size,1);
 await assert.rejects(saved.add([section(150,200)]),/redan/);
 await saved.add([section(180,240)]);assert.equal(db.size,2);
 p.vad+='\nKollegans notis\nHylla · 140 m → 165 m · Höger\nHylla · 140 m → 170 m · Vänster';
 await sync();
 assert.deepEqual(shelves(p).sort((a,b)=>a.b-b.b),[section(140,170,'Vä'),section(140,240)]);
 assert(p.vad.includes('Kollegans notis'));assert(p.vad.includes('Testnotis'));
 const deletion={road,work:{...section(140,240),type:'Hylla'}};
 const change=Ark.checkRemoval(p,deletion);assert(change);
 const after={...p,...change};assert.deepEqual(shelves(after),[section(140,170,'Vä')]);assert.equal(Ark.checkRemoval(after,deletion),null);
 console.log('OK: projected duplicates, merged offline edits, concurrent notes/left shelf, exact removal');
 const stale=make('stale');remote.push(stale);
 await ctx(null,stale).add([section(120,180)]);
 const count=sent.length;stale.vad=stale.vad.replace('100 m','113 m');stale.med=113;
 await sync();assert.equal(sent.length,count);assert.equal(shelves(stale).length,0);
 const moved=make('moved');remote.push(moved);const changing=ctx(null,moved);moved.vag='63';
 await assert.rejects(changing.add([section(120,180)]));moved.vag=road;
 Ark.LS.set('conn',{url:'mock',key:'other'});await assert.rejects(changing.add([section(120,180)]),/Anslutningen/);
 Ark.LS.set('conn',{url:'mock',key:'test'});
 console.log('OK: stale remote rail, moved road and connection changes cannot add shelf');
 const pending=group('fresh');state.groups=[pending];const dialog=ctx(pending);
 await api.invQueueGroup(pending,[{uid:pending.uid,road,created:Date.now(),status:'Inventering',med:100,till:300,sida:'Hö',text:make('foo').vad,forslag:rail.type,wms:[]}],Ark.localId(pending.uid),()=>true);
 await dialog.add([section(100,130)]);assert.equal(db.size,2);
 await sync();const id=Ark.resolveId(Ark.localId(pending.uid));assert(!Ark.provisional(id));const created=remote.find(p=>p.id===id);
 assert.deepEqual(shelves(created),[section(100,130)]);
 await dialog.add([section(250,300)]);await sync();assert.deepEqual(shelves(created),[section(100,130),section(250,300)]);
 console.log('OK: local group becomes queued and then a sheet ID during the same dialog');
 const merged=group('merged');state.groups=[merged];const pre=ctx(merged);
 await api.invQueueGroup(merged,[{uid:merged.uid,typ:'andra',id:p.id,created:Date.now(),falt:{prio:'2 Hög'},wms:[]}],p.id,()=>true);
 await pre.add([section(270,300)]);await sync();
 assert(shelves(p).some(x=>x.a===270&&x.b===300));assert.equal(p.prio,'2 Hög');
 console.log('OK: current dialog follows group merged into prior ID');
})().catch(err=>{console.error(err);process.exitCode=1});

