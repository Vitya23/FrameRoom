// Invoked by SharedCapture.ps1 -Video. No signalling server or camera access.
async function measureVideo(stream,meta,web){
  if(!FrameRelayRtp.supported())throw Error('RTP transforms unavailable in WebView2');
  const profile={mode:'games',fast:true,height:1440,width:2560,fps:60,kbits:22000,
    constant:true,priority60:true,videoCodec:'auto'};
  const pub=new FrameRelay.Publisher({profile,directOnly:true,limit:30});
  await pub.publish(stream,{media:{audio:{maxBitrate:160000}}});
  const send=fn=>m=>{setTimeout(()=>fn(structuredClone(m)),0);return true;};
  const configuration={iceServers:[]};
  const view=new FrameRelay.Viewer('host',{configuration,
    send:send(m=>pub.connections.get('guest')?.publisher.signal(m))},0,true,true);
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
    if(now>=next&&v.videoWidth===2560&&v.videoHeight===1440){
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
  await sleep(4600);
  const counters=()=>{
    const q=v.getVideoPlaybackQuality();
    return {input:pub.source.inputFrames,encoded:pub.encodedFrames,received:view.rxFrames,
      decoded:view.sink.decoded,qualityTotal:q.totalVideoFrames,qualityDrops:q.droppedVideoFrames,presented};
  };
  const before=counters(),start=performance.now();
  last=gap=next=0;
  await sleep(9000);
  const after=counters(),elapsed=(performance.now()-start)/1000;
  const rates={};
  for(const k of Object.keys(before))rates[k]=+((after[k]-before[k])/elapsed).toFixed(1);
  const report=JSON.stringify({codec:pub.source.codec,rtp:!!view.video?.ready,
    width:v.videoWidth,height:v.videoHeight,clockSamples:samples,rates,maxGap:Math.round(gap)});
  // Verify the compositor with its own counter AND changing frame IDs.
  // Some WebView builds do not implement playbackQuality for a live track.
  const success=view.video?.ready&&v.videoWidth===2560&&v.videoHeight===1440&&rates.presented>=50&&samples>=48;
  v.srcObject=null;await pub.disconnect();await view.disconnect();meta.close();
  if(!success)throw Error(report);
  web.postMessage('ok '+report);
}
