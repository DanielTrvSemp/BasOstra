'use strict';
const assert = require('node:assert/strict');
global.window=global;
for(const name of ['sweref','granser','roads','do','engine','bas-data']) require('../'+name+'.js');
Engine.load(ROADS);
const config={offset:5,width:5,edge:false,limit:40,warn:20,markers:true};
global.Ark={LS:{get:()=>config},conn:()=>null};
global.fetch=()=>assert.fail('Network not allowed');
global.document={querySelectorAll:()=>[]};
global.L={circleMarker(ll,opt){return {ll,opt,bindTooltip(t){this.text=t;return this},on(){return this},addTo(layer){layer.push(this);return this}}}};
require('../slant.js');
const B=BasSlope;
const work={type:'Nysättning räcke',side:'Båda',a:7100,b:7200};
const heights=Array.from({length:51},(_,i)=>100-Math.abs(i-25)*(i<25?.5:.125));
function testThresholds(){
  const p={h:heights,roadWidth:10};
  assert.equal(B.point(p,'Hö',config).level,1);
  assert.equal(B.point(p,'Vä',config).level,3);
  assert.equal(B.point(p,'Vä',{...config,limit:50}).level,3);
  assert.equal(B.point(p,'Hö',{...config,warn:12.5}).level,2);
  assert.equal(B.point(p,'Vä',{...config,limit:null}).level,4);
  assert.equal(B.point(p,'Hö',config).edge,5);
  assert.equal(B.point({...p,roadWidth:null},'Vä',config).edge,null);
  assert.equal(B.point({...p,roadWidth:null},'Vä',{...config,edge:true}).level,0);
  assert.equal(B.point(p,'Vä',{...config,edge:true,offset:1}).start,6);
  const hole={h:[...heights]};
  hole.h[16]=null;
  assert.equal(B.point(hole,'Vä',config).level,0);
  assert.equal(B.point(hole,'Hö',config).level,1);
  assert.deepEqual(B.ranges([3,3,0,3,3].map((level,i)=>({level,side:'Hö',m:i*10}))),[{a:0,b:10,side:'Hö'},{a:30,b:40,side:'Hö'}]);
  const spike={h:Array(51).fill(100)};spike.h[32]=99;
  assert.equal(B.point(spike,'Hö',{...config,minWidth:2}).level,3);
  assert.equal(B.point(spike,'Hö',{...config,minWidth:1}).level,2);
  console.log('OK: grade and warning equality, unknown thresholds, missing width/height, shelf gaps, minimum width');
}
async function check(road){
  const r=Engine.findRoad(road), ms=B.stations(work.a,work.b);
  const xyz=ms.flatMap(m=>RoadInfo.crossSection(r,m).points.map(([e,n],i)=>[e,n,heights[i]].join(' '))).join('\n');
  const file={size:xyz.length,name:'synthetic.xyz',text:async()=>xyz};
  const j=await B.run(road,work,{file});
  assert.equal(j.error,undefined);
  assert.equal(j.data.length,ms.length);
  const layer=[],seen=new Set(),offset=s=>s==='Vä'?15:10;
  for(let i=0;i<2;i++)B.draw(layer,{road,w:work},offset,seen);
  assert.equal(layer.length,2*ms.length);
  for(const [idx,d] of layer.entries()){
    const side=idx<ms.length?'Vä':'Hö', sign=side==='Vä'?-1:1, m=ms[idx%ms.length];
    assert.equal(d.opt.fillColor,sign<0?'#bf2636':'#177545');
    const c=RoadInfo.crossSection(r,m), [e,n]=Sweref.toSweref(...d.ll);
    const [ex,nx]=c.points[25+sign*offset(side)];
    assert(Math.hypot(ex-e,nx-n)<0.01,'dot and cross section mismatch');
    const lo=Engine.pointAt(r,m-4,'med'),hi=Engine.pointAt(r,m+4,'med');
    const dx=hi.E-lo.E,dy=hi.N-lo.N;
    const signed=(dx*(n-c.n)-dy*(e-c.e))/Math.hypot(dx,dy);
    assert(Math.abs(signed+sign*offset(side))<0.01,'wrong side or offset');
    assert(Math.abs(dx*(e-c.e)+dy*(n-c.n))/Math.hypot(dx,dy)<0.01,'not perpendicular');
  }
  console.log('OK: road '+road+' synthetic XYZ, '+layer.length+' unique dots on correct sides (15 m left, 10 m right), <1 cm alignment');
}
(async()=>{testThresholds();
  assert.deepEqual(B.stations(0,49),[0,25,49]);
  assert.deepEqual(B.refine([{m:0,level:3,grade:55},{m:20,level:1,grade:5}]),[10]);
  assert.deepEqual(B.uncovered([{a:10,b:70,side:'Vä'},{a:10,b:70,side:'Hö'}],[{type:'Hylla',a:20,b:40,side:'Vä'}]),[{a:10,b:20,side:'Vä'},{a:40,b:70,side:'Vä'},{a:10,b:70,side:'Hö'}]);
  assert.deepEqual(B.ranges([{level:3,m:0,side:'Vä'},{level:0,m:25,side:'Vä'},{level:3,m:50,side:'Vä'}]),[]);
  assert.deepEqual(B.ranges([{level:3,m:0,side:'Vä'},{level:3,m:15,side:'Vä'}],16),[]);
  await check('63');await check('236')})().catch(err=>{console.error(err);process.exitCode=1});
