// Synthetic reports only. No browser, hardware, real clocks or connections.
'use strict';
const assert=require('node:assert/strict');
global.window={};
require('../app/stream/relay-plan.js');
require('../app/stream/quality.js');
const {presets,choose,Controller}=window.FrameQuality;
const game=(width,height,kbits)=>({mode:'games',width,height,fps:60,kbits});
const movie=(width,height,kbits)=>({mode:'movies',width,height,fps:30,kbits});
const games=[game(1920,1080,14000),game(1280,720,6800),game(1280,720,4300),game(960,540,2700)];
const movies=[movie(1920,1080,6800),movie(1600,900,4300),movie(1280,720,2700)];
assert.deepEqual(presets,{balanced:games[0],economy:games[2],cinema:movies[0]});
const need=p=>window.FrameRelayPlan.required(p.kbits/1000);
const ladders={balanced:games,economy:games.slice(2),cinema:movies};
for(const [name,levels] of Object.entries(ladders)){
  assert.deepEqual(choose(name),levels[0]);
  for(const [i,p] of levels.entries()){
    assert.deepEqual(choose(name,need(p)),p);
    assert.deepEqual(choose(name,need(p)-.001),levels[i+1]??null);
  }
}
for(const name of ['__proto__','constructor','games',null])assert.equal(choose(name),null);
for(const limit of [NaN,-1,0,null,'20'])assert.equal(choose('balanced',limit),null);
assert.throws(()=>new Controller({...games[0],kbits:2700}),RangeError);

function feed(profile=choose('balanced')){
  const c=new Controller(profile);
  let now=0;
  return (observation={},dt=1600)=>c.update({now:now+=dt,...observation});
}
const clean={sentFps:31,receivedFps:31,gapMs:10,loss:0,rttMs:45,availableMbps:25,waitMs:4};
const stopped={sentFps:31,receivedFps:0};
const late={...clean,gapMs:406-34};
function unchanged(report,observation,n){
  for(let i=0;i<n;i++)assert.equal(report(observation),null);
}
// Severe conditions need two successive reports. A single burst followed
// by normal traffic must not affect a later isolated stall.
for(const issue of [stopped,late,{sentFps:30,loss:.12},{sentFps:30,waitMs:125},
  {sentFps:31,receivedFps:31,breaks:2},{sentFps:31,receivedFps:31,waiting:7},
  {sentFps:60,receivedFps:60,gapMs:0,waiting:14}]){
  const report=feed();
  unchanged(report,issue,1);unchanged(report,clean,4);
  unchanged(report,issue,1);assert.deepEqual(report(issue),games[1]);
  unchanged(report,issue,3);assert.deepEqual(report(issue),games[2]);
  unchanged(report,issue,3);assert.deepEqual(report(issue),games[3]);
  unchanged(report,issue,20);
}
// Milder impairment needs 3 of the last 4 samples, including a clean one.
for(const issue of [{receivedFps:23},{gapMs:100},{loss:.04},{waitMs:44},
  {waitMs:25,rttMs:310},{loss:.015,availableMbps:9},
  {gapMs:undefined,breaks:1},{gapMs:0,waiting:1},{gapMs:0,breaks:1,waiting:2},
  {sentFps:60,receivedFps:60,gapMs:undefined,waiting:7}]){
  const report=feed(),sample={...clean,...issue};
  unchanged(report,sample,2);unchanged(report,clean,1);
  assert.deepEqual(report(sample),games[1]);
}
// A single broken chain interrupts recovery even when a burst catches up
// by the end of the reporting interval and received FPS looks healthy.
for(const event of [{breaks:1},{waiting:1}]){
  const report=feed();
  unchanged(report,late,1);assert.deepEqual(report(late),games[1]);
  unchanged(report,clean,9);
  unchanged(report,{...clean,gapMs:undefined,...event},1);
  unchanged(report,{...clean,breaks:0,waiting:0},9);
  assert.deepEqual(report(clean),games[0]);
}
{
  const report=feed();
  unchanged(report,clean,50);
  unchanged(report,{...clean,availableMbps:3,rttMs:380},20);
  unchanged(report,{...late,sentFps:1,receivedFps:0,loss:1},20);
  unchanged(report,{sentFps:1,breaks:3,waiting:11},20);
  for(const invalid of [null,'2',true,-1,1.5,NaN,Infinity])
    unchanged(report,{...clean,breaks:invalid,waiting:invalid},5);
  unchanged(report,{...late,sentFps:undefined},10);
  unchanged(report,{sentFps:31,receivedFps:null,loss:5,gapMs:NaN,waitMs:Infinity},10);
  unchanged(report,stopped,1);
  assert.equal(report(stopped,0),null);
  assert.equal(report(stopped,5001),null);
  assert.equal(report({now:NaN,...late}),null);
  unchanged(report,{sentFps:0},1);
  unchanged(report,stopped,1);unchanged(report,clean,10);
}
// Walk all paths, including manual ceilings in the middle of each ladder.
// Mutating returned profiles cannot raise or otherwise alter the ceiling.
for(const [name,levels] of Object.entries(ladders)){
  for(let top=0;top<levels.length;top++){
    const profile=choose(name,need(levels[top]));
    const report=feed(profile);
    profile.kbits=99999;
    for(let i=top+1;i<levels.length;i++){
      unchanged(report,stopped,i===top+1?1:3);
      const lower=report(stopped);
      assert.deepEqual(lower,levels[i]);
      lower.kbits=1;
    }
    unchanged(report,stopped,10);
    for(let i=levels.length-2;i>=top;i--){
      unchanged(report,{...clean,availableMbps:need(levels[i])},15);
      unchanged(report,{sentFps:31},12);
      unchanged(report,clean,9);
      assert.deepEqual(report(clean),levels[i]);
    }
    unchanged(report,clean,50);
  }
}
{
  const report=feed();
  unchanged(report,stopped,1);assert.deepEqual(report(stopped),games[1]);
  // Capacity is optional, as on a channel without RTP statistics.
  const normal={sentFps:44,receivedFps:44};
  unchanged(report,normal,9);
  assert.deepEqual(report(normal),games[0]);
}
console.log('Quality OK: upload limits, sustained faults, stalls, sequence gaps, IDR waits, idle, hysteresis and recovery');
