// Pure routing checks. No browser, devices, network traffic or dependencies.
const assert=require('node:assert/strict');
global.window={};
require('../app/stream/relay-plan.js');
const {plan,required}=window.FrameRelayPlan;
const room=(...values)=>values.map((upload,i)=>({id:'v'+i,upload}));
const edge=(a,b)=>JSON.stringify([a,b]);
const rate=required(14);
assert.equal(rate,16.29);
assert.equal(required(22),25.49);
assert.equal(required(6.8),8.01);
assert.throws(()=>required(0),RangeError);
assert.throws(()=>required(NaN),RangeError);

const direct=plan(room(0,0,0),14);
assert.deepEqual([...direct.parents.values()],[null,null,null]);
assert.equal(direct.loads.get(null),48.87);
assert.deepEqual(plan(room(100,0),14,0).deferred,['v0','v1']);
assert.deepEqual(plan(room(0,0),14,rate-.01).deferred,['v0','v1']);
assert.deepEqual(plan(room(0,0),14,rate).deferred,['v1']);
const volunteers=room(20,100,0,0,0);
const shared=plan(volunteers,14,35);
assert.deepEqual(shared.deferred,[]);
assert.equal(shared.loads.get('v0'),rate);
assert.equal(shared.loads.get('v1'),32.58);
assert.equal(shared.loads.get(null),32.58);
assert.deepEqual(plan(volunteers,14,35,shared.parents),shared);
const single=plan(volunteers,14,rate,shared.parents);
assert.equal(single.loads.get(null),rate);
assert.equal(single.loads.get('v1'),65.16);
assert.deepEqual(single.deferred,[]);
assert.deepEqual(plan(room(100,0,0,0),14,rate,single.parents).deferred,[]);
const left=plan(volunteers.slice(2),14,35,shared.parents);
assert.deepEqual([...left.parents.values()],[null,null]);
assert.deepEqual(left.deferred,['v4']);
const invalid=plan(room(Infinity,NaN,-1,'100',null,16.28,0),14,rate);
assert.equal(invalid.parents.size,1);
assert.deepEqual(plan(room(0,0,0),14,rate,new Map([['v2',null]])).deferred,['v0','v1']);

// A viewer with a failed route can only use v0. Move the other to v1.
const blocked=new Set([edge('v1','v3')]);
const repaired=plan(room(20,20,0,0),14,2*rate,new Map(),blocked);
assert.deepEqual(repaired.deferred,[]);
assert.equal(repaired.parents.get('v2'),'v1');
assert.equal(repaired.parents.get('v3'),'v0');
assert.equal(plan(room(20,0),14,rate,undefined,new Set([edge(null,'v0')])).parents.has('v0'),false);
const noConsent=plan(room(0,0,0),14,rate,shared.parents);
assert.equal(noConsent.parents.size,1);
assert.equal(noConsent.loads.get('v0'),0);

// Exhaustively pick possible direct roots, then enumerate only the child
// assignments. This independent oracle also checks that old viewers get
// priority over newcomers when capacity becomes scarce.
function optimal(members,slots,previous,blocked){
  let best=[0,0];
  for(let mask=0;mask<(1<<members.length);mask++){
    const roots=[],others=[];
    members.forEach(({id,upload},i)=>{
      if(mask&(1<<i))roots.push({id,left:Math.round(upload/rate)});
      else others.push(id);
    });
    if(roots.length>slots||roots.some(r=>blocked.has(edge(null,r.id))))continue;
    function walk(i,count,kept){
      if(i===others.length){
        if(count>best[0]||(count===best[0]&&kept>best[1]))best=[count,kept];
        return;
      }
      walk(i+1,count,kept);
      for(const r of roots)if(r.left&&!blocked.has(edge(r.id,others[i]))){
        r.left--;
        walk(i+1,count+1,kept+Number(previous.has(others[i])));
        r.left++;
      }
    }
    walk(0,roots.length,roots.filter(r=>previous.has(r.id)).length);
  }
  return best;
}
let seed=31;
const random=n=>((seed=(Math.imul(seed,1664525)+1013904223)>>>0)>>>8)%n;
for(let t=0;t<250;t++){
  const n=1+random(6),slots=random(n+1),block=new Set(),previous=new Map();
  const members=room(...Array.from({length:n},()=>rate*random(4)));
  for(const {id} of members){
    if(random(2))previous.set(id,null);
    if(!random(5))block.add(edge(null,id));
    for(const {id:to} of members)if(!random(4))block.add(edge(id,to));
  }
  const {parents,deferred,loads}=plan(members,14,slots*rate,previous,block);
  assert.deepEqual([parents.size,[...parents.keys()].filter(id=>previous.has(id)).length],
    optimal(members,slots,previous,block));
  assert.deepEqual(deferred,members.filter(m=>!parents.has(m.id)).map(m=>m.id));
  const used=new Map();
  for(const [viewer,parent] of parents){
    assert(!block.has(edge(parent,viewer)));
    if(parent!==null)assert.equal(parents.get(parent),null);
    used.set(parent,(used.get(parent)||0)+1);
  }
  for(const {id,upload} of [{id:null,upload:slots*rate},...members]){
    assert(loads.get(id)<=upload+1e-9);
    assert(Math.abs((used.get(id)||0)*rate-loads.get(id))<1e-9);
  }
}
console.log('Relay capacity, consent, stability, blocked links and 250 exhaustive coverage checks OK');
