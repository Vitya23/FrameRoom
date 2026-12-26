// Synthetic, local-only game benchmark. A worker generates a textured NV12
// panorama at the capture boundary. Read a 16-bit luminance clock back from
// the viewer to include encoding, transmission, decoding and presentation.
// FR_PW and FR_CHROME may select a portable copy. LINK=0,8 sets CDP delay,
// not the measured RTT. ORDER=games,relay,legacy for before/after comparison.
// ORDER=group exercises one 30 Mbps host, a volunteer and four viewers.
const {chromium}=require(process.env.FR_PW||'playwright-core'),path=require('node:path');
(async()=>{
const browser=await chromium.launch({...(process.env.FR_CHROME?{executablePath:process.env.FR_CHROME}:{channel:'chrome'}),headless:true,args:['--disable-background-networking','--mute-audio','--autoplay-policy=no-user-gesture-required','--disable-background-timer-throttling']});
try{
for(const net of (process.env.LINK||'0,8').split(',').map(Number))for(const mode of (process.env.ORDER||'relay,games').split(',')){
const p=await browser.newPage();
try{
const url='http://127.0.0.1:57863/';await p.route('**/*',r=>r.request().url()===url?r.fulfill({contentType:'text/html',body:'<!doctype html><body></body>'}):r.abort());
await p.routeWebSocket('**/*',s=>s.close());await p.goto(url);
p.on('console',m=>console.log(m.text().slice(0,200)));p.on('pageerror',e=>console.log('test error',e.message.slice(0,160)));
for(const file of ['room-media','relay-codec','relay-plan','relay-wire','relay-timing','relay-rtp','relay-media'])await p.addScriptTag({path:path.resolve(__dirname,'../app/stream/'+file+'.js')});
if(net){const cdp=await p.context().newCDPSession(p);await cdp.send('Network.enable');
await cdp.send('Network.emulateNetworkConditions',{offline:false,latency:net,downloadThroughput:-1,uploadThroughput:-1,packetLoss:0,packetQueueLength:512});}
const report=await p.evaluate(async({mode,net,height,duration,codec})=>{
 const profile={mode:"games",fast:true,height,width:height*16/9,fps:60,kbits:height===1440?22000:14000,constant:true,priority60:true,videoCodec:codec};
 const sleep=t=>new Promise(r=>setTimeout(r,t));
 const generator=new MediaStreamTrackGenerator({kind:'video'});
 const stream=new MediaStream([generator]);
 function motion(){
   onmessage=({data:{write,width:w,height:h,start}})=>{
     const out=write.getWriter(),row=2*w;
     const texture=new Uint8Array(row*h),pixels=new Uint8Array(w*h*3/2);
     let seed=4711;
     // Groups of adjacent pixels follow the same patch of a moving scene.
     for(let y=0;y<h;y+=4)for(let x=0;x<w;x+=4){
       seed=(Math.imul(seed,1664525)+1013904223)>>>0;
       for(let i=0;i<4;i++){
         const at=(y+i)*row+x;
         texture.fill(40+(seed>>>25),at,at+4);
         texture.fill(40+(seed>>>25),at+w,at+w+4);
       }
     }
     pixels.fill(128);
     const now=()=>performance.timeOrigin+performance.now()-start;
     const epoch=now();let slot=0;
     async function draw(){
       const stamp=Math.round(now());
       for(let y=0;y<h;y++){
         const offset=y*row+(Math.floor(stamp*(.26+Math.floor(3*y/h)*.105))%w);
         pixels.set(texture.subarray(offset,offset+w),y*w);
       }
       for(let y=0;y<32;y++)for(let i=0;i<18;i++){
         const white=i===0||i<17&&(stamp&(1<<(i-1))),at=y*w+i*32;
         pixels.fill(white?235:16,at,at+32);
       }
       const frame=new VideoFrame(pixels,{format:'NV12',codedWidth:w,codedHeight:h,timestamp:Math.round(1000*(epoch+slot*1000/60))});
       try{await out.write(frame);}finally{frame.close();}
       slot=Math.max(slot+1,Math.floor((now()-epoch)*.06));
       setTimeout(draw,Math.max(0,epoch+slot*1000/60-now()));
     }
     draw();
   };
 }
 const url=URL.createObjectURL(new Blob(['('+motion.toString()+')()'],{type:'text/javascript'}));
 const worker=new Worker(url);URL.revokeObjectURL(url);
 worker.postMessage({write:generator.writable,width:profile.width,height:profile.height,start:performance.timeOrigin},[generator.writable]);
 const audio=window.audio=new AudioContext();
      const dest=window.dest=audio.createMediaStreamDestination();
      const silence=audio.createConstantSource();silence.offset.value=0;
      silence.connect(dest);silence.start();await audio.resume();
      stream.addTrack(dest.stream.getAudioTracks()[0]);

 const isData=mode!=='games';if(mode==='legacy')FrameRelayRtp.supported=()=>false;
 const group=mode==='group',others=[];
 const pub=isData?new FrameRelay.Publisher({profile,directOnly:!group,limit:30}):new FrameMedia.Publisher({profile});
 let keys=0;
 if(isData){
   const encode=pub.encode.bind(pub);
   pub.encode=(data,meta)=>{if(meta.key)keys++;encode(data,meta);};
 }
 stream.getVideoTracks()[0].contentHint='motion';
 await pub.publish(stream,{adaptive:true,media:{audio:{maxBitrate:160000},video:{maxFramerate:60,maxBitrate:profile.kbits*1000,scaleResolutionDownBy:1}}});
 const send=fn=>m=>{setTimeout(()=>fn(structuredClone(m)),0);return true;};
 const configuration={iceServers:[]};
 const transport={configuration,send:send(m=>pub.connections.get('guest')?.publisher.signal(m))};
 const view=isData?new FrameRelay.Viewer('host',transport,0,!group,true):new FrameMedia.Viewer('host',transport,{fast:true});
 const v=document.createElement('video');v.muted=true;v.playsInline=true;document.body.append(v);
 if(group)v.width=320;
 const state={marks:[],count:0,rendered:0,nextSample:0,times:[],last:-1};
        const strip=document.createElement('canvas');strip.width=18;strip.height=1;
        const read=strip.getContext('2d',{willReadFrequently:true});
        read.imageSmoothingEnabled=false;
        const frame=(_,metadata)=>{
          if(state.closed)return;
          const now=Math.floor(performance.now());
          const correctSize=v.videoWidth===profile.width&&v.videoHeight===profile.height;
          state.rendered=metadata.presentedFrames;state.marks.push(now);
          if(correctSize&&now>=state.nextSample){
            state.nextSample=now+100;
            read.drawImage(v,0,0,18*32,32,0,0,18,1);
            const data=read.getImageData(0,0,18,1).data;
            if(data[0]>180&&data[17*4]<75){
              let stamp=0;
              for(let i=0;i<16;i++)if(data[(i+1)*4]>128)stamp|=1<<i;
              if(state.last!==stamp){
                state.count++;state.last=stamp;state.times.push((now-stamp)&65535);
              }
            }
          }
          v.requestVideoFrameCallback(frame);
        };
        v.requestVideoFrameCallback(frame);

 view.addEventListener('track',e=>{
   const t=e.detail.track;if(t.kind!=='video')return;
   for(const r of view.connections.get('host').viewer.pc.getReceivers())try{r.jitterBufferTarget=0}catch{}
   v.srcObject=new MediaStream([t]);v.play().catch(()=>{});
 });
 if(group)for(let i=0;i<4;i++){
   const id='branch'+i,upload=i===0?150:0;
   const viewer=new FrameRelay.Viewer('host',{configuration,send:send(m=>pub.connections.get(id)?.publisher.signal(m))},upload,false,true);
   const player=document.createElement('video');player.muted=true;player.width=320;document.body.append(player);
   viewer.addEventListener('track',e=>{
     if(e.detail.track.kind==='video'){player.srcObject=new MediaStream([e.detail.track]);player.play().catch(()=>{});}
   });
   others.push({viewer,player});
   await pub.admit(id,{configuration,send:send(m=>viewer.signal(m))},upload);
 }
 await pub.admit('guest',{configuration,send:send(m=>view.signal(m))},0);
 const counters=async()=>{
  const e=pub.connections.get(group?'branch0':'guest')?.publisher,tx=e?.video?.entry.pc||e?.pc;
  if(!tx)return {};
  const stats=await tx.getStats(),list=[...stats.values()],pair=list.find(x=>x.type==='candidate-pair'&&x.nominated);
  const video=list.find(x=>x.type==='outbound-rtp'&&x.kind==='video');
  const q=v.getVideoPlaybackQuality();
  return {codec:isData?pub.source.codec:stats.get(video?.codecId)?.mimeType,input:isData?pub.source.inputFrames:list.find(x=>x.type==='media-source'&&x.kind==='video')?.frames,encoded:isData?pub.encodedFrames:video?.framesEncoded,shown:q.totalVideoFrames-q.droppedVideoFrames,rendered:state.rendered,packets:video?.packetsSent,queue:video?.totalPacketSendDelay,bytes:isData?pub.sentBytes:video?.bytesSent,rtt:Math.round(pair?.currentRoundTripTime*1000),drops:view.reader?.drops};
 };
 await sleep(group?6000:4200);
 const frames=()=>others.map(({player})=>{
   const q=player.getVideoPlaybackQuality();return q.totalVideoFrames-q.droppedVideoFrames;
 });
 const earlier=frames();keys=0;
 const before=await counters();state.times=[];state.marks=[];
 const start=performance.now();
 await sleep(duration);const after=await counters(),end=performance.now(),sec=(end-start)/1000;
 const avg=key=>+((after[key]-before[key])/sec).toFixed(1);
 const sorted=state.times.sort((a,b)=>a-b);
 const times=[start,...state.marks,end];
 const report={mode,net,height,link:view.video?.ready?'rtp':isData?'sctp':'direct',codec:after.codec,rtt:after.rtt,source:avg('input'),encoded:avg('encoded'),fps:avg('shown'),presented:avg('rendered'),sendQueueMs:Math.round((after.queue-before.queue)*1000/(after.packets-before.packets)),mbps:+(avg('bytes')*8/1e6).toFixed(1),
   maxGap:Math.round(Math.max(...times.slice(1).map((t,i)=>t-times[i]))),p50:sorted[Math.floor(sorted.length*.5)],p95:sorted[Math.floor(sorted.length*.95)],samples:sorted.length,width:v.videoWidth,drops:after.drops};
 if(group){
   report.link=view.edges.get(view.input)?.video?.ready?'rtp':'sctp';
   report.keys=keys;report.requests=[view,...others.map(s=>s.viewer)].map(r=>r.keyRequests);
   report.overloads=[view,...others.map(s=>s.viewer)].map(r=>r.sink.overloads);
   report.others=frames().map((n,i)=>+((n-earlier[i])/sec).toFixed(1));
   if(!report.others.every(fps=>fps>0))throw Error('Inactive group player '+JSON.stringify(report));
   if(pub.parents.size!==5||pub.edges.size!==4||!others[0].viewer.forwardedBytes||
       others.slice(1).some(s=>s.viewer.forwardedBytes)||view.forwardedBytes||
       others.some(({player})=>player.videoWidth!==profile.width))throw Error('Incorrect branch topology or size');
 }
 worker.terminate();state.closed=true;v.srcObject=null;await pub.disconnect();await view.disconnect();
 for(const {player,viewer} of others){player.srcObject=null;await viewer.disconnect();}
 stream.getTracks().forEach(t=>t.stop());await audio.close();return report;
},{mode,net,height:Number(process.env.H||1440),duration:Number(process.env.DURATION||8000),codec:process.env.CODEC||"h264"});
console.log(JSON.stringify(report));
if(mode!=='legacy'&&(!report.samples||!report.width||report.fps<1||['relay','group'].includes(mode)&&report.link!=='rtp'))throw Error('No 1440p RTP result');
}finally{await p.close()}
}
}finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
