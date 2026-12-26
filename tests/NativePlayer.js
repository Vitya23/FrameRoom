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
