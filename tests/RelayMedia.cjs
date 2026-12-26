// Stand-alone Chromium test. A generated clock and silence are the only media.
// No production profile, device capture, STUN, TURN or external signalling.
const {chromium}=require(process.env.FR_PW||'playwright-core');
const path=require('node:path');
const assert=require('node:assert/strict');
// FR_REALISTIC=1 measures five simultaneous Full HD views in one browser.
const direct=process.env.FR_DIRECT_RATE==='1';
const priority60=process.env.FR_PRIORITY60==='1';
const mixed=process.env.FR_MIXED_CODECS==='1';
const rtp=process.env.FR_LEGACY!=='1';
const realistic=direct||process.env.FR_REALISTIC==='1';

async function run(){
  const browser=await chromium.launch({
    ...(process.env.FR_CHROME?{executablePath:process.env.FR_CHROME}:{channel:'chrome'}),
    headless:true,args:['--mute-audio','--autoplay-policy=no-user-gesture-required',
      '--disable-background-networking','--disable-background-timer-throttling']
  });
  const p=await browser.newPage();
  const errors=[];
  p.on('pageerror',e=>errors.push(e.message));
  p.on('console',m=>{if(m.type()==='error')console.error(m.text().slice(0,280));});
  const watchdog=setTimeout(()=>{
    console.error('Relay media test exceeded 100 seconds');
    process.exitCode=1;browser.close().catch(()=>{});
  },100000);
  try{
    const url='http://127.0.0.1:57862/test/';
    await p.route('**/*',r=>r.request().url()===url?
      r.fulfill({contentType:'text/html',body:'<!doctype html><body></body>'}):r.abort());
    await p.routeWebSocket('**/*',s=>s.close());
    await p.goto(url);
    await p.evaluate(()=>{
      if(!isSecureContext)throw Error('Secure loopback context required');
      const pcs=window.pcs=[],encoded=window.encoded=new Set();
      const RTC=window.RTCPeerConnection;
      window.RTCPeerConnection=class extends RTC{
        constructor(...args){super(...args);pcs.push(this);}
      };
      const original=VideoEncoder.prototype.encode;
      window.peak=0;
      VideoEncoder.prototype.encode=function(...args){
        encoded.add(this);
        window.peak=Math.max(window.peak,[...encoded].filter(e=>e.state==='configured').length);
        return original.apply(this,args);
      };
    });
    for(const file of ['room-media','relay-codec','relay-plan','relay-wire',...(rtp?['relay-rtp']:[]),'relay-media'])
      await p.addScriptTag({path:path.join(__dirname,'../app/stream',file+'.js')});
    await p.evaluate(async ({realistic,direct,priority60,mixed})=>{
      if(realistic){
        const send=FrameRelayWire.send,encode=FrameRelay.Publisher.prototype.encode;
        window.trace={encoded:0,keys:0,hostGaps:0,volunteerGaps:0,peakQueue:0,peakBytes:0};
        FrameRelayWire.send=(link,packet,...args)=>{
          const pos=new DataView(packet).getUint32(4);
          if(!pos&&link.dc)trace.peakBytes=Math.max(trace.peakBytes,link.dc.bufferedAmount);
          const n=send(link,packet,...args);
          if(!n&&!pos)trace[link.out?'volunteerGaps':'hostGaps']++;
          return n;
        };
        FrameRelay.Publisher.prototype.encode=function(data,meta){
          trace.encoded++;if(meta.key)trace.keys++;trace.peakQueue=Math.max(trace.peakQueue,this.queued);
          return encode.call(this,data,meta);
        };
      }
      const profile=direct?{width:2560,height:1440,fps:60,kbits:22000}:
        realistic?{width:1920,height:1080,fps:60,kbits:14000}:{width:1280,height:720,fps:30,kbits:2700};
      profile.constant=true;
      const canvas=document.createElement('canvas');
      canvas.width=profile.width;canvas.height=profile.height;
      const brush=canvas.getContext('2d',{alpha:false});
      let texture;
      if(realistic){
        texture=document.createElement('canvas');texture.width=640;texture.height=360;
        const g=texture.getContext('2d'),image=g.createImageData(640,360);
        let seed=4711;
        for(let i=0;i<image.data.length;i+=4){
          seed=(Math.imul(seed,1664525)+1013904223)>>>0;
          image.data[i]=seed>>>24;image.data[i+1]=(seed>>>16)&255;image.data[i+2]=(seed>>>8)&255;image.data[i+3]=255;
        }
        g.putImageData(image,0,0);
      }
      // A 16-bit clock, with contrasting guard tiles to reject blank frames.
      function paint(){
        const stamp=Math.floor(performance.now())&65535;
        if(realistic){
          // Three independent textured pans, generated once and blitted each frame.
          for(let j=0;j<3;j++){
            const w=profile.width,h=profile.height/3,x=Math.floor(stamp*(.26+j*.105))%w;
            brush.drawImage(texture,0,j*120,640,120,x,j*h,w,h);
            brush.drawImage(texture,0,j*120,640,120,x-w,j*h,w,h);
          }
        }else{brush.fillStyle='#254574';brush.fillRect(0,0,1280,720);}
        brush.fillStyle='#f8bc47';brush.fillRect((stamp/2)%1280,60,85,640);
        for(let i=0;i<18;i++){
          const white=i===0||i<17&&(stamp&(1<<(i-1)));
          brush.fillStyle=white?'#fff':'#000';brush.fillRect(i*32,0,32,32);
        }
      }
      const stream=window.input=canvas.captureStream(profile.fps);
      paint();window.painter=setInterval(paint,realistic?16:33);
      const audio=window.audio=new AudioContext();
      const dest=window.dest=audio.createMediaStreamDestination();
      const silence=audio.createConstantSource();silence.offset.value=0;
      silence.connect(dest);silence.start();await audio.resume();
      stream.addTrack(dest.stream.getAudioTracks()[0]);
      profile.priority60=priority60;
      if(mixed)profile.videoCodec='vp9';
      const publisher=window.publisher=new FrameRelay.Publisher({profile,limit:Infinity,directOnly:direct});
      const peers=window.peers=new Map();
      const id=window.id=n=>n.toString(16).padStart(32,'0');
      const all=window.all=()=>[...peers.values()];
      const frames=window.framesSeen=()=>all().map(s=>s.count);
      const stats=window.stats=()=>({
        frames:frames(),parents:[...publisher.parents],peak,encoded:publisher.encodedFrames,
        sent:publisher.sentBytes,videoSenders:pcs.filter(pc=>pc.connectionState!=='closed').flatMap(pc=>pc.getSenders()).filter(s=>s.track?.kind==='video').length,
        rtpReceivers:all().filter(({viewer:v})=>(v.input==='host'?v:v.edges.get(v.input))?.video?.ready).length,
        viewers:all().map(s=>({id:s.n,upload:s.upload,audio:s.audio?.readyState,
          size:[s.v.videoWidth,s.v.videoHeight],out:[...s.viewer.edges.values()].filter(e=>e.out).length,
          forwarded:s.viewer.forwardedBytes,delays:s.times.length}))
      });
      window.join=async(n,upload=0)=>{
        const key=id(n),configuration={iceServers:[]};
        const state={n,upload,times:[],count:0,last:-1,v:document.createElement('video'),rendered:0,nextSample:0};
        const send=deliver=>msg=>{
          const copy=structuredClone(msg);
          setTimeout(()=>{if(peers.get(key)===state)deliver(copy);},0);return true;
        };
        const viewer=state.viewer=new FrameRelay.Viewer('host',{configuration,
          send:send(m=>publisher.connections.get(key)?.publisher.signal(m))},upload,direct,priority60);
        const push=viewer.sink.push.bind(viewer.sink);
        state.accepted=0;
        viewer.sink.push=(data,meta)=>{const ok=push(data,meta);if(ok)state.accepted++;return ok;};
        peers.set(key,state);
        const v=state.v;v.muted=true;v.playsInline=true;
        const strip=document.createElement('canvas');strip.width=18;strip.height=1;
        const read=strip.getContext('2d',{willReadFrequently:true});
        read.imageSmoothingEnabled=false;
        const frame=(_,metadata)=>{
          if(peers.get(key)!==state)return;
          const now=Math.floor(performance.now());
          const correctSize=v.videoWidth===profile.width&&v.videoHeight===profile.height;
          if(correctSize)state.rendered=metadata.presentedFrames;
          // On five simultaneous 1080p players, don't make every displayed
          // frame wait for a GPU readback. Sample the clock at up to 10 Hz.
          if(correctSize&&(!realistic||now>=state.nextSample)){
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
        viewer.addEventListener('track',e=>{
          const t=e.detail.track;
          if(t.kind==='audio'){state.audio=t;return;}
          v.srcObject=new MediaStream([t]);v.play().catch(e=>{if(e.name!=='AbortError')throw e;});
        });
        await publisher.admit(key,{configuration,send:send(m=>viewer.signal(m))},upload);
      };
      window.leave=async n=>{
        const key=id(n),s=peers.get(key);peers.delete(key);
        publisher.drop(key);s.v.srcObject=null;await s.viewer.disconnect();
      };
      await publisher.publish(stream,{media:{audio:{maxBitrate:160000},
        video:{maxFramerate:profile.fps,maxBitrate:profile.kbits*1000,scaleResolutionDownBy:1}}});
      publisher.gate(true);
    },{realistic,direct,priority60,mixed});
    const wait=(fn,arg)=>p.waitForFunction(fn,arg,{timeout:14000,polling:80});
    const snapshot=()=>p.evaluate(()=>stats());
    const moving=async()=>{
      const before=await p.evaluate(()=>framesSeen());
      await wait(start=>all().every((s,i)=>s.count>=start[i]+6&&s.audio?.readyState==='live'),before);
      const report=await snapshot();
      assert.equal(report.peak,1);
      assert.equal(report.rtpReceivers,rtp?report.viewers.length:0);
      assert.equal(report.videoSenders,report.rtpReceivers);
      for(const viewer of report.viewers)if(!viewer.upload){
        assert.equal(viewer.out,0);assert.equal(viewer.forwarded,0);
      }
    };
    await p.evaluate(upload=>join(1,upload),realistic?120:60);
    await moving();
    if(mixed){
      await wait(()=>FrameRelayCodec.family(all()[0].viewer.sink.codec)==='vp9');
      await p.evaluate(async()=>{
        FrameRelayCodec.canReceive=async()=>false;
        await join(2);
      });
      await wait(()=>all().length===2&&all().every(s=>FrameRelayCodec.family(s.viewer.sink.codec)==='h264'));
      await moving();
      assert.equal(await p.evaluate(()=>publisher.codecFallback),'viewer');
      await p.evaluate(async()=>{await leave(2);await leave(1);await publisher.disconnect();});
      assert.deepEqual(errors,[]);
      console.log('Two WebRTC viewers, VP9 to H.264 when the second decoder declines, one encoder, both moving OK');
      return;
    }
    if(direct){
      // The host must ignore even a previous client's offer to forward video.
      await p.evaluate(()=>{publisher.stats();all()[0].times.length=0;});
      const samples=[];
      for(let i=0;i<5;i++){
        await p.waitForTimeout(1600);
        samples.push(await p.evaluate(()=>{
          const {rate,fps}=publisher.stats(),s=all()[0];
          return {mbps:+publisher.encodedRate.toFixed(2),sent:+rate.toFixed(2),fps,
            codec:publisher.source.codec,mode:publisher.source.rateMode,
            width:s.v.videoWidth,height:s.v.videoHeight,upload:publisher.member(id(1)).upload};
        }));
      }
      console.log('1440p60 direct, 22 Mbps target, synthetic local motion',samples);
      assert(samples.every(s=>s.width===2560&&s.height===1440&&s.upload===0));
      assert(samples.some(s=>s.sent>0&&s.fps>0&&s.mode==='constant'));
      const latency=await p.evaluate(()=>all()[0].times.sort((a,b)=>a-b));
      assert(latency.length>0);
      console.log('Local canvas to video frame callback, ms', {p50:latency[Math.floor(.5*latency.length)],p95:latency[Math.floor(.95*latency.length)]});
      await moving();
      await p.evaluate(async()=>{await leave(1);await publisher.disconnect();});
      assert.deepEqual(errors,[]);
      return;
    }
    await p.evaluate(()=>Promise.all([2,3,4,5].map(n=>join(n))));
    await wait(()=>publisher.parents.size===5&&publisher.parents.get(id(1))===null&&
      [2,3,4,5].every(n=>publisher.parents.get(id(n))===id(1)));
    await moving();
    if(realistic)await p.waitForTimeout(1100);
    const first=await snapshot();
    assert.equal(first.viewers[0].out,4);
    assert(first.viewers[0].forwarded>0);
    await p.evaluate(()=>{
      for(const s of all()){s.times.length=0;s.initial=s.rendered;s.firstAccepted=s.accepted;}
      if(window.trace)for(const key in trace)trace[key]=0;
      window.measureStart=performance.now();
    });
    if(realistic)await p.waitForTimeout(5000);
    else await wait(()=>all().every(s=>s.times.length>=40));
    const timings=await p.evaluate(()=>{
      function summarize(times){
        times.sort((a,b)=>a-b);
        return {frames:times.length,p50:times[Math.ceil(times.length*.50)-1],p95:times[Math.ceil(times.length*.95)-1]};
      }
      return {direct:summarize(all()[0].times.slice()),forwarded:summarize(all().slice(1).flatMap(s=>s.times))};
    });
    console.log('Synthetic local canvas to video frame callback, ms',timings);
    const last=await snapshot();
    assert(last.encoded>first.encoded&&last.sent>first.sent);
    console.log('Peak encoders',last.peak,'RTP video senders',last.videoSenders,
      'host bytes',last.sent-first.sent,'forwarded bytes',last.viewers[0].forwarded-first.viewers[0].forwarded);
    if(realistic){
      const {secs,counts,codec}=await p.evaluate(()=>({secs:(performance.now()-measureStart)/1000,
        counts:all().map(s=>s.rendered-s.initial),codec:publisher.source.codec}));
      assert.equal(last.peak,1);assert.equal(last.videoSenders,rtp?5:0);
      assert.equal(last.viewers[0].out,4);assert(counts.every(n=>n>0));
      for(const s of last.viewers){
        assert.deepEqual(s.size,[1920,1080]);assert.equal(s.audio,'live');
        if(!s.upload)assert.equal(s.forwarded,0);
      }
      const host=last.sent-first.sent,helper=last.viewers[0].forwarded-first.viewers[0].forwarded;
      const rate=n=>+(n/secs).toFixed(2);
      console.log('Measured frames and send queues',await p.evaluate(()=>({
        ...trace,decoderInputs:all().map(s=>s.accepted-s.firstAccepted)})));
      console.log('1080p60 textured loopback, video payload only (no audio or protocol overhead)',{
        codec,seconds:+secs.toFixed(2),hostMbps:rate(host*8e-6),helperMbps:rate(helper*8e-6),
        sumMbps:rate((host+helper)*8e-6),encodedFps:rate(last.encoded-first.encoded),renderedFps:counts.map(rate)});
    }else{
      await p.evaluate(()=>peers.get(id(5)).viewer.setPaused(true));
      await p.waitForTimeout(650);
      const paused=await p.evaluate(()=>framesSeen());
      await wait(start=>all().slice(0,4).every((s,i)=>s.count>=start[i]+6),paused);
      assert.equal((await snapshot()).frames[4],paused[4]);
      await p.evaluate(()=>{
        const viewer=peers.get(id(5)).viewer;
        viewer.setPaused(false);viewer.setPaused(true);viewer.setPaused(false);
      });
      await moving();
      await p.evaluate(()=>publisher.gate(false));
      await p.waitForTimeout(650);
      const stopped=await snapshot();
      await p.waitForTimeout(550);
      const stable=await snapshot();
      assert.deepEqual(stable.frames,stopped.frames);
      assert.equal(stable.sent,stopped.sent);
      await p.evaluate(()=>publisher.gate(true));
      await moving();

    // With capacity for only one copy, temporarily pausing the volunteer
    // must not eject the other viewers or start four unbudgeted copies.
    await p.evaluate(()=>{publisher.limit=4;peers.get(id(1)).viewer.setPaused(true);});
    await wait(()=>publisher.parents.size===1&&all().filter(s=>s.viewer.waiting).length===3);
    assert.equal((await snapshot()).viewers.length,5);
    await p.evaluate(()=>peers.get(id(1)).viewer.setPaused(false));
    await wait(()=>publisher.parents.size===5&&publisher.edges.size===4);
    await moving();
    await p.evaluate(()=>{publisher.limit=Infinity;});
      await p.evaluate(()=>join(6,60));
      await wait(()=>publisher.parents.size===6&&[1,6].every(n=>
        publisher.parents.get(id(n))===null&&[...publisher.parents.values()].includes(id(n))));
      await moving();
      assert((await snapshot()).viewers.filter(s=>s.upload).every(s=>s.out>0&&s.forwarded>0));
      await p.evaluate(()=>leave(1));
      await wait(()=>publisher.parents.size===5&&[2,3,4,5].every(n=>publisher.parents.get(id(n))===id(6)));
      await moving();
    await p.evaluate(()=>peers.get(id(6)).viewer.stopHelping());
    await wait(()=>publisher.parents.size===5&&!publisher.edges.size&&all().every(s=>s.viewer.input==='host'));
    await moving();
    const after=(await snapshot()).viewers.find(s=>s.id===6).forwarded;
    await moving();
    assert.equal((await snapshot()).viewers.find(s=>s.id===6).forwarded,after);
    await p.evaluate(()=>leave(6));
      await wait(()=>publisher.parents.size===4&&[...publisher.parents.values()].every(parent=>parent===null));
      await moving();
    }
    const clean=await p.evaluate(async()=>{
      for(const s of all())await leave(s.n);
      await publisher.disconnect();clearInterval(painter);input.getTracks().forEach(t=>t.stop());await audio.close();
      return {encoders:[...encoded].filter(e=>e.state==='configured').length,
        peers:pcs.filter(pc=>pc.connectionState!=='closed').length};
    });
    assert.deepEqual(clean,{encoders:0,peers:0});assert.deepEqual(errors,[]);
    console.log(realistic?'Full HD telemetry and teardown OK':'One encode, receive-only peers, pause, privacy gate, branch split, recovery and teardown OK');
  }catch(e){
    if(!p.isClosed())console.error(await p.evaluate(()=>window.stats?.()).catch(()=>null),errors);
    throw e;
  }finally{clearTimeout(watchdog);await browser.close();}
}
run().catch(e=>{console.error(e);process.exitCode=1;});
