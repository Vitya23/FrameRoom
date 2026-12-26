// Invoked by SharedCapture.ps1 -Video, -Direct or -Hevc. Synthetic frames only.
async function measureVideo(stream,meta,web,direct,hevc){
  if(!direct&&!FrameRelayRtp.supported())throw Error('RTP transforms unavailable in WebView2');
  const profile=window.testLiveProfile?{mode:'manual',fast:true,height:1080,width:1920,fps:60,kbits:14000,
    constant:true,priority60:true,videoCodec:hevc?'hevc':'h264'}:window.testAdaptation?{...FrameQuality.choose('balanced'),fast:true,videoCodec:'auto',
    constant:true,priority60:true,adaptiveQuality:true}:window.recoveryRate?{mode:'manual',fast:true,height:1080,width:1920,fps:60,kbits:window.recoveryRate,
    constant:true,priority60:true,videoCodec:'h264'}:hevc?{mode:'manual',fast:true,height:1080,width:1920,fps:60,kbits:window.testRepairPair?22000:14000,
    constant:true,priority60:false,videoCodec:'hevc'}:
    {mode:'games',fast:true,height:1440,width:2560,fps:60,kbits:22000,constant:true,priority60:true,videoCodec:'auto'};
  const {width,height}=profile;
  const pub=direct?new FrameMedia.Publisher({profile}):new FrameRelay.Publisher({profile,directOnly:true,limit:30});
  if(window.testLiveProfile){
    const context=new AudioContext(),output=context.createMediaStreamDestination();
    const silent=context.createConstantSource();silent.offset.value=0;silent.connect(output);silent.start();
    stream.addTrack(output.stream.getAudioTracks()[0]);window.liveAudio=context;
  }
  stream.getVideoTracks()[0].contentHint='motion';
  await pub.publish(stream,{media:{audio:{maxBitrate:160000},video:{maxFramerate:60,maxBitrate:profile.kbits*1000,scaleResolutionDownBy:1}}});
  let submitted=0;
  if(!direct){
    const encode=pub.source.encode.bind(pub.source);
    pub.source.encode=(s,replay)=>{encode(s,replay);if(!s.pending&&!replay)submitted++;};
  }
  // Match the ordered signalling channel. Chained setTimeout calls can
  // deliver a newly-created peer's offer before its route announcement.
  const send=fn=>{
    const wire=new MessageChannel();
    wire.port2.onmessage=e=>fn(e.data);
    return m=>{wire.port1.postMessage(m);return true;};
  };
  const configuration={iceServers:[]};
  const transport={configuration,send:send(m=>pub.connections.get('guest')?.publisher.signal(m))};
  const view=direct?new FrameMedia.Viewer('host',transport,{fast:true}):new FrameRelay.Viewer('host',transport,0,true,true);
  if(window.frameRoomD3D)return measureNative(stream,meta,web,pub,view,configuration,send,hevc);
  const v=document.createElement('video');
  v.muted=v.playsInline=true;v.width=32;v.height=18;document.body.append(v);
  view.addEventListener('track',e=>{
    if(e.detail.track.kind!=='video')return;
    v.srcObject=new MediaStream([e.detail.track]);v.play().catch(()=>{});
  });
  const strip=document.createElement('canvas');strip.width=18;strip.height=1;
  const read=strip.getContext('2d',{willReadFrequently:true});
  read.imageSmoothingEnabled=false;
  let last=0,gap=0,next=Infinity,count=0,presented=0,samples=0;
  const frame=(now,m)=>{
    presented=m.presentedFrames;
    if(last)gap=Math.max(gap,now-last);
    last=now;
    if(now>=next&&v.videoWidth===width&&v.videoHeight===height){
      next=now+100;
      read.drawImage(v,0,0,576,32,0,0,18,1);
      const data=read.getImageData(0,0,18,1).data;
      if(data[0]>180&&data[68]<75){
        let n=0;
        for(let i=0;i<16;i++)if(data[(i+1)*4]>128)n|=1<<i;
        if(n>count){count=n;samples++;web.postMessage('received '+n);}
      }
    }
    if(v.srcObject)v.requestVideoFrameCallback(frame);
  };
  const sleep=t=>new Promise(r=>setTimeout(r,t));
  await pub.admit('guest',{configuration,send:send(m=>view.signal(m))});
  v.requestVideoFrameCallback(frame);
  let lost=0,recovered=false;
  if(hevc){
    await sleep(3000);
    if(!(pub.source.session?.codec instanceof window.FrameHevc)||!view.video?.ready||!view.reader?.repair)throw Error('Missing HEVC bridge or RTP repair');
    // Suppress exactly one small signed delta at the RTP receiver. The
    // normal control channel and production cache must repair it in time.
    const receive=view.video.receive,old=view.reader.recovered;
    view.video.receive=frame=>{
      if(!lost&&frame[4]===0&&frame.length<=48*1024){lost++;return;}
      receive(frame);
    };
    await sleep(1600);
    view.video.receive=receive;recovered=view.reader.recovered>old;
  }else await sleep(4600);
  let codec;
  const counters=async()=>{
    const q=v.getVideoPlaybackQuality();
    if(direct){
      const out=await pub.connections.get('guest').publisher.pc.getStats();
      const tx=[...out.values()].find(r=>r.type==='outbound-rtp'&&r.kind==='video');
      const input=await view.connections.get('host').viewer.pc.getStats();
      const rx=[...input.values()].find(r=>r.type==='inbound-rtp'&&r.kind==='video');
      codec=out.get(tx?.codecId)?.mimeType;
      return {encoded:tx?.framesEncoded,received:rx?.framesReceived,decoded:rx?.framesDecoded,presented};
    }
    codec=pub.source.codec;
    return {input:pub.source.inputFrames,submitted,encoded:pub.encodedFrames,received:view.rxFrames,
      decoded:view.sink.decoded,bytes:pub.bytes,qualityTotal:q.totalVideoFrames,qualityDrops:q.droppedVideoFrames,presented};
  };
  const before=await counters(),start=performance.now();
  last=gap=next=0;
  await sleep(9000);
  const after=await counters(),elapsed=(performance.now()-start)/1000;
  const rates={};
  for(const k of Object.keys(before))rates[k]=+((after[k]-before[k])/elapsed).toFixed(1);
  const repair=hevc?{lost,attempts:view.reader.attempts,recovered:view.reader.recovered,drops:view.reader.drops,
    keyRequests:view.keyRequests,overloads:view.sink.overloads}:null;
  const mbps=+(rates.bytes*8/1e6).toFixed(2);
  delete rates.bytes;
  const report=JSON.stringify({codec,direct,rtp:direct||!!view.video?.ready,repair,mbps:direct?undefined:mbps,
    width:v.videoWidth,height:v.videoHeight,clockSamples:samples,rates,maxGap:Math.round(gap)});
  // Verify the compositor with its own counter AND changing frame IDs.
  // Some WebView builds do not implement playbackQuality for a live track.
  const success=(direct?!!codec:view.video?.ready)&&v.videoWidth===width&&v.videoHeight===height&&rates.presented>=50&&samples>=48&&
    (!hevc||(FrameRelayCodec.family(codec)==='hevc'&&rates.encoded>=57&&lost===1&&recovered&&repair.overloads===0));
  v.srcObject=null;await pub.disconnect();await view.disconnect();meta.close();
  if(!success)throw Error(report);
  web.postMessage('ok '+report);
}
