// Local FrameRelay and actual watch controls. No production identity or input.
async function measureNative(stream,meta,web,pub,view,configuration,send,hevc){
  const root=document.getElementById('roomWatch').shadowRoot;
  const get=id=>root.getElementById(id),sleep=t=>new Promise(r=>setTimeout(r,t));
  let failed='',began=false;
  const assert=(ok,why)=>{if(!ok)throw Error(why+' '+failed);};
  const until=async f=>{
    const start=performance.now();
    while(!f()&&performance.now()-start<4300)await sleep(40);
    return Math.round(performance.now()-start);
  };
  web.addEventListener('message',({data})=>{
    if(typeof data==='string'&&data.startsWith('fr-d3d ')&&data.includes(' error '))failed=data.split(' error ')[1];
  });
  window.openRoomPlayer({receiver:view,fast:true,title:'Synthetic',paused:false},m=>{if(m)failed=m;},()=>{began=true;});
  await pub.admit('guest',{configuration,send:send(m=>view.signal(m))});
  const sink=view.sink;
  const nativeFail=sink.nativeOutput.fail.bind(sink.nativeOutput);
  sink.nativeOutput.fail=reason=>{
    const job=sink.nativeOutput.active;
    failed=String(reason)+' '+JSON.stringify({pending:job?.pending.length,bytes:job?.bytes,used:job?.used.size,shown:job?.shown,age:performance.now()-job?.progress});
    nativeFail(reason);
  };
  await sleep(3400);
  const job=sink.nativeOutput?.active;
  assert(began&&job?.shown>12&&!sink.decoder&&job.rect?.startsWith('place '),'No D3D11 '+get('engine').title+' '+job?.rect+' '+job?.shown+
    JSON.stringify({rect:get('theater').getBoundingClientRect(),win:[innerWidth,innerHeight],state:get('state').textContent,unlock:get('unlock').hidden,route:get('distribution').textContent}));
  assert(FrameRelayCodec.family(job.codec)===(hevc?'hevc':'h264'),'Unexpected codec '+job.codec);
  if(window.testLiveProfile){
    const e=pub.member('guest'),link=e.video,peer=e.pc,rx=view.video,reader=view.reader;
    const audio=peer.getSenders().find(s=>s.track?.kind==='audio'),audioTrack=audio?.track;
    const audioPackets=async()=>Array.from((await peer.getStats()).values()).find(s=>s.type==='outbound-rtp'&&s.kind==='audio')?.packetsSent;
    assert(audioTrack&&link.ready&&view.kbits===14000&&reader.seq>0&&e.liveProfile,'Initial profile unavailable');
    assert(window.liveAudio.state==='running'&&await audioPackets()>0,'No test audio before change '+window.liveAudio.state);
    const transitions=[];
    for(const p of [
      {mode:'manual',width:1280,height:720,fps:30,kbits:2700},
      {mode:'manual',width:1280,height:720,fps:30,kbits:4300},
      {...FrameQuality.choose('balanced'),adaptiveQuality:true}
    ]){
      const packets=await audioPackets(),seq=reader.seq,decoded=view.sink.decoded;
      const current=()=>sink.nativeOutput.active;
      const accepted=await pub.setProfile({...p,videoCodec:'auto',priority60:p.fps===60},30);
      assert(accepted,'Profile rejected '+JSON.stringify(p));
      const playing=()=>view.kbits===p.kbits&&current()?.width===p.width&&current().height===p.height&&
        current().codec===job.codec&&current().shown>=5&&view.sink.decoded>=decoded+6;
      const elapsed=await until(playing);
      assert(playing(),'Profile was not displayed '+JSON.stringify([p,view.kbits,current()?.width,current()?.codec,view.sink.decoded,reader.seq]));
      const counts=()=>[pub.source.inputFrames,pub.encodedFrames,view.rxFrames,current()?.decoded,current()?.shown];
      const shown=current().shown;
      const start=counts();
      await sleep(1200);
      const frames=current()?.shown-shown,after=await audioPackets();
      assert(e.pc===peer&&e.video===link&&view.video===rx&&reader===view.reader&&reader.seq>seq&&
        audio.track===audioTrack&&audioTrack.readyState==='live'&&after>packets&&view.adaptive===!!p.adaptiveQuality,
        'Media continuity lost '+JSON.stringify([after,packets,seq,reader.seq]));
      const delta=counts().map((n,i)=>n-start[i]);
      web.postMessage('live '+JSON.stringify([p.height,p.fps,p.kbits,elapsed,delta,after-packets]));
      assert(frames>p.fps*.95&&frames<p.fps*1.5&&current().codec===job.codec,'Unexpected cadence '+JSON.stringify([p,delta,rx.kbits,reader.drops]));
      transitions.push([p.height,p.fps,p.kbits,elapsed,frames,after-packets]);
    }
    web.postMessage('resize');await sleep(100);
    window.hideRoomPlayer();await pub.disconnect();meta.close();await window.liveAudio.close();
    web.postMessage('ok live '+job.codec+' [height,fps,kbits,readyMs,shown/1.2s,audioPackets] '+JSON.stringify(transitions));return;
  }
  if(window.testRepairPair){
    const link=view.video,rx=view.reader;
    assert(link?.ready&&rx.repairPair&&rx.repair&&view.kbits===22000,'Missing HEVC pair repair');
    const receive=link.receive,keys=view.keyRequests,old=rx.recovered,attempts=rx.attempts;
    const sizes=[];
    let first=null,started;
    // Drop consecutive pictures after normal RTP assembly. Do not touch
    // the sender, cache, verification, data channel or native player.
    link.receive=frame=>{
      if(sizes.length<2&&frame[4]===0&&frame.length<=60*1024){
        if(!first){first=frame;return;}
        const seq=f=>new DataView(f.buffer,f.byteOffset).getUint32(0);
        if(seq(frame)===seq(first)+1){sizes.push(first.length,frame.length);first=null;return;}
      }
      if(first){receive(first);first=null;}
      if(sizes.length&&!started)started=performance.now();
      receive(frame);
    };
    await until(()=>rx.recovered>=old+2||view.keyRequests!==keys);
    link.receive=receive;
    const shown=job.shown;
    await sleep(600);
    const result={sizes,requested:rx.attempts-attempts,recovered:rx.recovered-old,keyRequests:view.keyRequests-keys,
      shown:job.shown-shown,codec:job.codec,kbits:view.kbits,details:rx.repairs};
    assert(started&&sizes.length===2&&result.requested===2&&result.recovered===2&&result.keyRequests===0&&
      sink.nativeOutput.active===job&&result.shown>=20,JSON.stringify(result));
    web.postMessage('resize');await sleep(100);
    window.hideRoomPlayer();await pub.disconnect();meta.close();
    web.postMessage('ok HEVC D3D11 '+JSON.stringify(result));return;
  }
  if(window.testAdaptation){
    const sender=pub.member('guest').video;
    assert(sender.ready&&view.adaptive&&view.kbits===14000&&job.width===1920,'No adaptive Full HD');
    const sample=await sender.pressure();
    assert(sample,'No statistics from the video connection');
    // Inject only the path measurements. All media, reports, encoder
    // reconfiguration, signatures and decoder transitions are real.
    sender.pressure=async()=>({loss:.13,waitMs:130});
    const live=w=>sink.nativeOutput.active?.width===w&&sink.nativeOutput.active.shown>8;
    for(let i=0;i<2&&!live(1280);i++)await until(()=>live(1280));
    assert(live(1280)&&view.kbits===6800,'Missing adaptive step '+view.kbits+' '+sink.nativeOutput.active?.width);
    sender.pressure=async()=>({loss:0,waitMs:1,availableMbps:35});
    // The first new keyframe may cause a slow report. Let the complete
    // recovery window run, without overriding the controller's state.
    const samples=[];
    const update=pub.controller.update.bind(pub.controller);
    pub.controller.update=sample=>{
      const result=update(sample);
      samples.push([Math.round(sample.sentFps),Math.round(sample.receivedFps),sample.gapMs,pub.controller.good]);
      return result;
    };
    for(let i=0;i<7&&!live(1920);i++)await until(()=>live(1920));
    assert(live(1920)&&view.kbits===14000,'No return to Full HD '+view.kbits+' '+JSON.stringify(samples));
    assert(view.video.ready&&pub.member('guest').video===sender,'RTP was restarted');
    web.postMessage('resize');await sleep(100);
    window.hideRoomPlayer();await pub.disconnect();meta.close();
    web.postMessage('ok adaptive H264 D3D11 1080p60/14 -> 720p60/6.8 -> 1080p60/14, same RTP connection');return;
  }
  if(window.recoveryRate){
    // Delay signed access units before the real Reader and release them at
    // about 100 fps. Do not block the clock, decoder or WebView thread.
    const link=view.video,receive=link.receive,queue=[];
    assert(link?.ready&&job.width===1920&&job.height===1080,'Missing Full HD RTP');
    const result={kbits:window.recoveryRate,codec:job.codec};
    const baseline=job.shown,begin=performance.now();
    let gap=0,last=begin;
    link.receive=frame=>{
      const now=performance.now();
      gap=Math.max(gap,now-last);last=now;
      receive(frame);
    };
    await sleep(2400);
    result.baselineFps=Math.round((job.shown-baseline)*1000/(performance.now()-begin));
    result.baselineReceiveGap=Math.round(gap);
    link.receive=frame=>queue.push(frame);
    const before=view.rxFrames;
    await sleep(1557);
    assert(view.rxFrames<=before+3&&queue.length>=20,'Gap was not injected '+queue.length);
    result.held=queue.length;
    const start=performance.now(),skipped=job.skipped,decoded=job.decoded,shown=job.shown;
    let first,released=0;
    while(queue.length&&performance.now()-start<6000){
      const now=performance.now();
      if(first==null&&job.shown>shown)first=Math.round(now-start);
      const n=Math.min(4,1+Math.floor((now-start)/10)-released,queue.length);
      for(let i=0;i<n;i++){receive(queue.shift());released++;}
      await sleep(5);
    }
    link.receive=receive;
    result.firstReportMs=first;result.catchupMs=Math.round(performance.now()-start);
    const current=job.shown;await sleep(1000);
    Object.assign(result,{decoded:job.decoded-decoded,dropped:job.skipped-skipped,resumedFps:job.shown-current});
    assert(sink.nativeOutput.active===job&&!queue.length&&result.resumedFps>20&&first<500&&job.decoded-decoded>=result.held,
      'Did not resume '+JSON.stringify(result));
    web.postMessage('resize');await sleep(100);
    window.hideRoomPlayer();await pub.disconnect();meta.close();
    web.postMessage('ok '+JSON.stringify(result));return;
  }
  const first=job.rect;
  web.postMessage('resize');
  await sleep(500);
  assert(job.rect!==first,'No resize');
  const duration=window.longMeasurement?30000:6000;
  let min=100,max=0,gap=0;
  // Measure every worker report before watch.js samples and clears the
  // per-second peak. The test and HUD have independent sampling clocks.
  const observeGap=({data})=>{
    if(typeof data==='string'&&data.startsWith('fr-d3d '+job.id+' present '))
      gap=Math.max(gap,Number(data.split(' ').at(-1)));
  };
  web.addEventListener('message',observeGap);
  web.postMessage('bench start');
  const frames=job.shown,skips=job.skipped,decoded=job.decoded,rx=view.rxFrames,at=performance.now();
  while(performance.now()-at<duration){
    await sleep(100);
    min=Math.min(min,job.delay);max=Math.max(max,job.delay);
    assert(sink.nativeOutput?.active===job,'Lost native playback during measurement');
  }
  web.removeEventListener('message',observeGap);
  const seconds=(performance.now()-at)/1000,rate=n=>+(n/seconds).toFixed(1);
  const result={codec:job.codec,source:job.width+'x'+job.height,seconds:+seconds.toFixed(2),received:rate(view.rxFrames-rx),
    decoded:rate(job.decoded-decoded),presented:rate(job.shown-frames),skipped:job.skipped-skips,min,max,gap};
  assert(result.presented>=50&&min>=15&&max<=85&&get('watchFps').textContent&&get('resolution').title,JSON.stringify(result));
  web.postMessage('bench D3D11');
  get('localPause').click();await sleep(250);
  assert(!sink.nativeOutput.active,'D3D11 remained open on pause');
  get('localPause').click();
  result.resumeMs=await until(()=>sink.nativeOutput?.active?.shown>4);
  assert(sink.nativeOutput.active?.shown>4,'Missing native resume '+JSON.stringify(result));
  get('engine').click();
  result.webMs=await until(()=>sink.decoder&&get('film').videoWidth>0);
  assert(!sink.nativeOutput.active&&sink.decoder&&get('film').videoWidth>0,'No WebCodecs fallback');
  await sleep(900);
  const film=get('film');
  let callback,last=0,peak=0,count=0,start=performance.now();
  const observe=(t,m)=>{
    if(last)peak=Math.max(peak,t-last);
    last=t;count++;
    callback=film.requestVideoFrameCallback(observe);
  };
  callback=film.requestVideoFrameCallback(observe);
  web.postMessage('bench start');await sleep(duration);web.postMessage('bench WebCodecs');
  film.cancelVideoFrameCallback(callback);
  result.webFps=+(count*1000/(performance.now()-start)).toFixed(1);
  result.webGap=Math.round(peak);
  get('engine').click();
  result.nativeMs=await until(()=>sink.nativeOutput?.active?.shown>4);
  assert(sink.nativeOutput.active?.shown>4&&!sink.decoder,'Switch to native failed');
  const lastId=sink.nativeOutput.active.id;
  web.postMessage('hide-test');
  await until(()=>sink.nativeOutput?.sleeping);
  assert(sink.nativeOutput?.sleeping&&!sink.nativeOutput.active,'Hidden player retained decoder');
  await until(()=>sink.nativeOutput?.active?.shown>4);
  assert(sink.nativeOutput?.active?.shown>4&&sink.nativeOutput.active.id!==lastId,'Missing native restore');
  sink.nativeOutput.update('fr-d3d '+sink.nativeOutput.active.id+' error TEST');
  await until(()=>sink.decoder&&get('film').videoWidth>0);
  assert(!sink.nativeOutput.active&&sink.decoder&&get('film').videoWidth>0,'Device failure fallback failed');
  window.hideRoomPlayer();await pub.disconnect();meta.close();
  assert(!sink.nativeOutput,'Native output leaked');
  web.postMessage('ok '+JSON.stringify(result));
}
