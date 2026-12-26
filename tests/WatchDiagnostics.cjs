'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');

// Synthetic receiver, DOM and clock. No video, clipboard or network access.
async function run(){
  let now=0,shown=0,tick,copied='',task,frame,unavailable=false;
  const elements=new Map();
  const element=()=>({
    classList:{add(){},remove(){}},dataset:{},append(){},prepend(){},after(){},
    setAttribute(k,v){this[k]=v;},removeAttribute(k){delete this[k];},
    attachShadow:()=>document,click(){return this.onclick();}
  });
  const document={addEventListener(){},createElement:element,getElementById(id){
    if(!elements.has(id))elements.set(id,element());
    return elements.get(id);
  }};
  const context=vm.createContext({document,EventTarget,performance:{now:()=>now},addEventListener(){},
    setInterval(fn){tick=fn;},clearInterval(){},setTimeout(){},clearTimeout(){},MediaStream:class {},
    navigator:{clipboard:{writeText(text){copied=text;}}},
    PerformanceObserver:class {
      static supportedEntryTypes=['longtask'];
      observe(){} disconnect(){}
      takeRecords(){const entries=task?[{duration:task}]:[];task=0;return entries;}
    }});
  context.window=context;
  for(const file of ['room-media.js','watch.js']){
    vm.runInContext(fs.readFileSync(path.join(__dirname,'../app/stream',file),'utf8'),context,{filename:file});
  }
  const $=document.getElementById,v=$('film'),hud=$('resolution');
  Object.assign(v,{videoWidth:1920,videoHeight:1080,paused:false,volume:1,
    getVideoPlaybackQuality:()=>({totalVideoFrames:shown,droppedVideoFrames:0}),
    requestVideoFrameCallback(fn){frame=fn;return 1;}});
  const video={type:'inbound-rtp',kind:'video',id:'private-id',codecId:'private-codec',timestamp:0,
    framesReceived:10,framesDecoded:10,framesDropped:0,bytesReceived:1000,totalDecodeTime:0,
    packetsReceived:50,packetsLost:2,nackCount:0,retransmittedPacketsReceived:0,
    jitter:.005,jitterBufferDelay:0,jitterBufferEmittedCount:10,freezeCount:0,totalFreezesDuration:0,
    pauseCount:0,totalPausesDuration:0};
  const pc={async getStats(){
    if(unavailable)throw Error('no stats');
    return new Map([[video.id,video],[video.codecId,{mimeType:'video/H264'}],['private-route',{address:'192.0.2.7'}]]);
  }};
  const receiver={connections:new Map([['private-peer',{viewer:{pc}}]]),addEventListener(){},async disconnect(){}};
  await context.openRoomPlayer({receiver,fast:true,title:'private-title'});
  const flush=()=>new Promise(resolve=>setImmediate(resolve));
  v.onplaying();await flush();
  const step=async()=>{now+=1000;video.timestamp=now;tick();await flush();};
  assert.equal($('watchLatency').textContent,'WebRTC');
  frame(0,{presentedFrames:1});shown=1;await step();
  task=137;await step();
  assert.equal($('watchFps').textContent,'0 FPS');
  assert.match(hud.title,/неподвижном экране/);
  video.framesReceived+=3;await step();
  assert.match(hud.title,/декодер пока/);
  video.framesDecoded+=3;await step();
  assert.match(hud.title,/Декодер выдаёт кадры/);
  Object.assign(video,{packetsReceived:80,packetsLost:1,nackCount:3,retransmittedPacketsReceived:4,
    jitterBufferDelay:.12,jitterBufferEmittedCount:13,freezeCount:1,totalFreezesDuration:.8,
    pauseCount:1,totalPausesDuration:.55,framesReceived:16,framesDecoded:16,totalDecodeTime:.003});
  frame(0,{presentedFrames:4});await step();
  assert.match(hud.title,/На отрисовку 3 FPS/);
  assert.doesNotMatch(hud.title,/неподвижном экране/);
  unavailable=true;await step();
  assert.equal(copied,'');
  await hud.click();
  assert.doesNotMatch(copied,/private|192\.0\.2\.7/);
  assert.match(copied,/1920×1080 \| H264 \| 0\/0\/0\/0 .+ \| 137\n/);
  assert.match(copied,/3\/3\/0\/3 .+ 30\/-1\/3\/4 \| 5,0\/40,0\/1,0 \| 0\/0 \| 1\/800 \| 1\/550/);
  assert.match(copied,/—\/—\/0\/0/);
  for(let i=0;i<31;i++)await step();
  await hud.click();
  assert.equal(copied.split('\n').length,32);
  context.hideRoomPlayer();
  assert(!hud.role&&!hud.title);
  // The distributed player keeps its own report and transport metrics.
  context.FrameRelayCodec={label:()=>'H.264'};
  const counters=n=>({gap:20*n,attempts:16*n,recovered:9*n,requests:11*n,
    multiGap:7*n,tooWide:1*n,rateLimited:2*n,noRepair:3*n,cacheMiss:4*n,timedOut:5*n,keyQueued:6*n});
  let generation=1,n=3;
  Object.assign(receiver,{distributed:true,input:'host',kbits:2700,
    video:{ready:true,probe:{sample:()=>({nack:1,rtx:2,jitterMs:3,meanBufferMs:4,maxReceiveMs:5})}},
    videoCounters:()=>({generation,transport:'RTP',frames:shown,decoded:shown,bytes:0,payloadBytes:0,
      peakBytes:102400,...counters(n)})});
  await context.openRoomPlayer({receiver,fast:true,title:'private-title'});
  v.onplaying();shown+=30;n++;await step();await hud.click();
  assert.match(copied,/цель 2,7 Мбит\/с · RTP/);
  assert.match(copied,/—\/30\/30\/30\/— .+ 1\/2 \| 3,0\/4,0\/5,0/);
  assert.match(copied,/самый крупный кадр, КиБ \| разрывы от 2 кадров.+ключевой кадр вместо повтора\n/);
  assert.match(copied,/ \| 20\/16\/9\/11 \| .+ \| 100,0 \| 7\/1\/2\/3\/4\/5\/6$/);
  await step();await hud.click();
  assert.match(copied,/ \| 0\/0\/0\/0\/0\/0\/0$/);
  generation++;n=0;await step();
  n=2;await step();await hud.click();
  assert.equal(copied.split('\n').length,3);
  assert.match(copied,/ \| 14\/2\/4\/6\/8\/10\/12$/);
  context.hideRoomPlayer();
  console.log('Watch diagnostics OK: WebRTC idle, decode, display, loss, pauses, long task, unavailable stats, privacy, expiry and distributed RTP');
}
run().catch(e=>{console.error(e);process.exitCode=1;});
