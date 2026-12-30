// One controller per publisher. Only the sender's sampling clock is used.
// Keep the original frame rate on every rung, including the lowest bitrate.
(()=>{
'use strict';
const level=(mode,width,height,fps,kbits)=>Object.freeze({mode,width,height,fps,kbits});
const games=[
  level('games',1920,1080,60,14000),
  level('games',1280,720,60,6800),
  level('games',1280,720,60,4300),
  level('games',960,540,60,2700)
];
const movies=[
  level('movies',1920,1080,30,6800),
  level('movies',1600,900,30,4300),
  level('movies',1280,720,30,2700)
];
const presets=Object.freeze({balanced:games[0],economy:games[2],cinema:movies[0]});
const required=p=>window.FrameRelayPlan.required(p.kbits/1000);
function choose(name,limitMbps=Infinity){
  if(typeof name!=='string'||!Object.hasOwn(presets,name)||typeof limitMbps!=='number'||!(limitMbps>0))return null;
  const top=presets[name],levels=top.mode==='games'?games:movies;
  const match=levels.find(p=>p.kbits<=top.kbits&&required(p)<=limitMbps);
  return match?{...match}:null;
}
const valid=(n,max=Infinity)=>Number.isFinite(n)&&n>=0&&n<=max;
const count=n=>Number.isSafeInteger(n)&&n>0?n:0;
class Controller {
  constructor(profile){
    // A manual budget may already have selected a lower starting level.
    // Snapshot that ceiling, even if the caller later edits its settings.
    const levels=profile?.mode==='games'?games:movies;
    const index=levels.findIndex(p=>Object.keys(p).every(k=>p[k]===profile?.[k]));
    if(index<0)throw new RangeError('Unknown quality profile');
    this.levels=levels.slice(index);
    this.index=0;this.last=this.changed=-Infinity;
    this.reset();
  }
  reset(){
    this.bad=[];this.severe=0;this.good=0;
  }
  change(now,index){
    this.index=index;this.changed=now;this.reset();
    return {...this.levels[index]};
  }
  update({now,sentFps,receivedFps,gapMs,loss,rttMs,availableMbps,waitMs,breaks,waiting}={}){
    // Reports normally arrive every 1.6 s. Ignore duplicates and discard
    // evidence across a pause, a static source or missing sender counters.
    if(!valid(now)||now-this.last<800)return null;
    if(now-this.last>5000)this.reset();
    this.last=now;
    if(!valid(sentFps,240)||sentFps<10){this.reset();return null;}
    const current=this.levels[this.index],higher=this.levels[this.index-1];
    // Compare delivery to encoded pictures. A clean 30 Hz source in a
    // 60 Hz preset gives no reason to reduce the network rate.
    const ratio=valid(receivedFps,240)?receivedFps/sentFps:null;
    const gap=valid(gapMs)?gapMs:0,wait=valid(waitMs)?waitMs:0;
    const lost=valid(loss,1)?loss:0;
    const capacity=valid(availableMbps)&&availableMbps>0?availableMbps:null;
    const slow=valid(rttMs)&&rttMs>=250;
    const tight=capacity!==null&&capacity<required(current)*.9;
    // gapMs only compares consecutive pictures. Unrepaired sequence gaps
    // and dependent frames discarded until the next IDR also interrupt
    // playback. Count one vote per report, even when both counters rise.
    const holes=count(breaks),blocked=count(waiting);
    const interrupted=holes>0||blocked>0;
    const severe=(ratio!==null&&ratio<.5)||gap>=220||wait>=100||lost>=.10||
      holes>=2||blocked*1000>=220*sentFps;
    const warning=(ratio!==null&&ratio<.90)||gap>=50||wait>=20||lost>=.01;
    // RTT can reflect distance and WebRTC's capacity estimate can follow
    // encoder demand. Require delivery pressure before reacting to either.
    const bad=severe||interrupted||(ratio!==null&&ratio<.80)||gap>=90||wait>=40||lost>=.03||
      (warning&&(slow||tight));
    this.severe=severe?this.severe+1:0;
    this.bad.push(bad);
    if(this.bad.length>4)this.bad.shift();
    const elapsed=now-this.changed;
    if(this.index+1<this.levels.length&&elapsed>=6000&&
       (this.severe>=2||this.bad.filter(Boolean).length>=3))return this.change(now,this.index+1);

    // Return only one step at a time, after roughly 16 seconds of clean
    // delivery and headroom for the next rung including audio and framing.
    const good=higher&&ratio!==null&&ratio>=.95&&!warning&&!interrupted&&
      (capacity===null||capacity>=required(higher)*1.10);
    this.good=good?this.good+1:0;
    if(this.good>=10&&elapsed>=16000)return this.change(now,this.index-1);
    return null;
  }
}
window.FrameQuality={presets,choose,Controller};
})();
