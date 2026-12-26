// No browser, media, permissions or remote clocks. Times are monotonic and
// intentionally have different origins on the sender and receiver.
'use strict';
const assert=require('node:assert/strict');
global.window={};
require('../app/stream/relay-timing.js');
const clock=new window.FrameRelayTiming();
const blank={sourceFps:null,arrivalFps:null,driftMs:null,ageMs:null,skipped:null};
const codec='hvc1.1.6.L153.B0';
const frame=(seq,ts,at,c=codec,w=2560,h=1440)=>clock.frame(seq,ts,at,c,w,h);
const close=(value,target)=>assert(Number.isFinite(value)&&Math.abs(value-target)<.01,
  'expected '+target+', got '+value);
function series(source,arrival,count,start=0,origin=0){
  for(let i=0;i<=count;i++)frame(start+i+1,Math.round(8000000000+i*1e6/source),origin+i*1000/arrival);
}
assert.deepEqual(clock.sample(0),blank);
frame(1,8000000000,0);
assert.deepEqual(clock.sample(6),{...blank,ageMs:6});
for(let i=1;i<=23;i++)frame(i+1,Math.round(8000000000+i*1e6/23),1000*i/23);
const {maxSourceMs,maxArrivalMs,...firstRow}=clock.sample(1008);
assert.deepEqual(firstRow,{sourceFps:23,arrivalFps:23,driftMs:0,ageMs:8,skipped:0});
close(maxSourceMs,1000/23);close(maxArrivalMs,1000/23);
for(let i=1;i<=23;i++)frame(24+i,Math.round(8001000000+i*1e6/60),1000+1000*i/23);
let row=clock.sample(2010);
close(row.sourceFps,60);close(row.arrivalFps,23);close(row.driftMs,1000-23000/60);
assert.equal(row.skipped,0);

// A burst is observed at one local instant. Never report infinity or turn a
// compressed arrival interval into a bogus increase in sender FPS.
clock.reset();series(60,Infinity,30,0,501);
assert.deepEqual(clock.sample(523),{sourceFps:60,arrivalFps:null,driftMs:-500,ageMs:22,skipped:0,maxSourceMs:16.667,maxArrivalMs:0});
assert.deepEqual(clock.sample(1523),{...blank,ageMs:1022});
assert.deepEqual(clock.sample(2523),{...blank,ageMs:2022});
series(30,30,30,90,2600);
const {maxSourceMs:ms,maxArrivalMs:ma,...afterIdle}=clock.sample(3600);
assert.deepEqual(afterIdle,{sourceFps:30,arrivalFps:30,driftMs:0,ageMs:0,skipped:0});
close(ms,1000/30);close(ma,1000/30);

clock.reset();frame(1,20000,100);
clock.sample(550);assert.equal(clock.sample(1550).ageMs,1450);
frame(2,40000,1657);frame(3,60000,1667);
assert.equal(clock.sample(1700).maxArrivalMs,1557);

// A new keyframe is allowed to jump directly over missing signed sequences.
clock.reset();
for(const i of [0,1,4,5,9,10])frame(1+i,50000*i,50*i);
assert.deepEqual(clock.sample(501),{...blank,arrivalFps:10,ageMs:1,skipped:5,maxSourceMs:50,maxArrivalMs:200});
for(let i=11;i<=20;i++)frame(1+i,50000*i,50*i);
assert.deepEqual(clock.sample(1001),{sourceFps:20,arrivalFps:20,driftMs:0,ageMs:1,skipped:0,maxSourceMs:50,maxArrivalMs:50});

// Invalid or truncated times, a changed clock/codec/shape and pause must
// never combine two separate timelines into a single reading.
for(const bad of [NaN,Infinity,-1,3.5,Number.MAX_SAFE_INTEGER+1]){
  clock.reset();series(30,30,30);frame(32,bad,1010);
  assert.deepEqual(clock.sample(1050),blank);
}
for(const args of [[1,8001033333,1020],[32,0,1020],[32,8001000001,1020],[32,8010000000,1020],
    [32,8001033333,900],[32,8001033333,4500],[32,8001033333,1020,'vp8'],
    [32,8001033333,1020,codec,1920,1080]]){
  clock.reset();series(30,30,30);frame(...args);
  assert.deepEqual(clock.sample(args[2]+5),{...blank,ageMs:5});
}
clock.reset();series(60,60,60);clock.reset();
assert.deepEqual(clock.sample(1200),blank);
frame(45,5000,1300);frame(46,10000,1350);
assert.deepEqual(clock.sample(1360),{...blank,ageMs:10,skipped:0,maxSourceMs:5,maxArrivalMs:50});
clock.reset();series(60,60,60);
assert.deepEqual(clock.sample(5000),{...blank,ageMs:4000});
console.log('Relay timing OK: matched clocks, delayed delivery, bursts, gaps, idle, pause and source changes');
