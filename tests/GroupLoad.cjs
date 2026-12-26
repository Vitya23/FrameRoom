// Run after Fixtures.ps1. The isolated test panel sends a generated picture
// and silence. Only the media transport is under test, not friend admission.
const {chromium}=require(process.env.FR_PW||'playwright-core');
const {spawn}=require('node:child_process');
const path=require('node:path');
const assert=require('node:assert/strict');
const root=path.resolve(__dirname,'../test-output');
const host=spawn(path.join(root,'2.1.0/FrameRoom.exe'),[],{
  windowsHide:true,env:{...process.env,FR_TEST_FEED:path.join(root,'2.2.0'),FR_GALLERY_TEST_PID:''},
  stdio:['ignore','pipe','inherit']
});

async function run(){
  const url=await new Promise((resolve,reject)=>{
    host.stdout.once('data',x=>resolve(String(x).trim()));
    host.once('error',reject);
    host.once('exit',()=>reject(new Error('Test host closed')));
  });
  const origin=new URL(url).origin;
  assert.equal(new URL(url).hostname,'127.0.0.1');
  const browser=await chromium.launch({
    ...(process.env.FR_CHROME?{executablePath:process.env.FR_CHROME}:{channel:'chrome'}),
    headless:true,args:['--mute-audio']
  });
  try{
    const p=await browser.newPage({viewport:{width:1440,height:900}});
    p.setDefaultTimeout(15000);
    const errors=[];
    p.on('pageerror',e=>errors.push(e.message));
    await p.route('**/*',r=>new URL(r.request().url()).origin===origin?r.continue():r.abort());
    await p.routeWebSocket('wss://**/*',s=>s.close());
    await p.route('**/audio-list',r=>r.fulfill({json:{supported:true,max:6,apps:[]}}));
    for(const route of ['stream','window','exclude'])await p.route('**/audio-'+route,r=>r.abort());
    await p.addInitScript(()=>{
      const original=window.fetch;
      window.fetch=(url,opts)=>{
        if(url!=='./audio-exclude')return original(url,opts);
        const stream=new ReadableStream({start(c){
          c.enqueue(new Uint8Array([255,1,0,0]));
          const timer=setInterval(()=>c.enqueue(new Uint8Array([255,3,0,0])),1000);
          opts.signal.addEventListener('abort',()=>{clearInterval(timer);c.close();});
        }});
        return Promise.resolve(new Response(stream,{headers:{'Content-Type':'application/octet-stream'}}));
      };
      Object.defineProperty(navigator.mediaDevices,'getDisplayMedia',{value:async opts=>{
        const canvas=document.createElement('canvas'),tile=document.createElement('canvas');
        canvas.width=opts.video.width.max;canvas.height=opts.video.height.max;
        tile.width=320;tile.height=180;
        const ctx=canvas.getContext('2d'),paint=tile.getContext('2d');
        const pattern=paint.createImageData(tile.width,tile.height);
        let seed=12345;
        for(let i=0;i<pattern.data.length;i+=4){
          seed=(Math.imul(seed,1664525)+1013904223)>>>0;
          pattern.data.set([seed>>>24,(seed>>>16)&255,seed&255,255],i);
        }
        paint.putImageData(pattern,0,0);
        const stream=canvas.captureStream(30),video=stream.getVideoTracks()[0];
        const read=video.getSettings.bind(video);
        video.getSettings=()=>({...read(),displaySurface:'monitor'});
        let frame=0;
        const timer=setInterval(()=>{
          if(video.readyState==='ended'){clearInterval(timer);return;}
          const x=(frame++*7)%canvas.width;
          ctx.drawImage(tile,x,0,canvas.width,canvas.height);
          ctx.drawImage(tile,x-canvas.width,0,canvas.width,canvas.height);
        },33);
        return stream;
      }});
    });
    await p.goto(url);
    const click=id=>p.click('#'+id);
    await p.evaluate(()=>{
      const publish=FrameMedia.Publisher.prototype.publish;
      FrameMedia.Publisher.prototype.publish=function(...args){
        window.publisher=this;return publish.apply(this,args);
      };
      const viewers=new Map();
      window.joinLocal=async id=>{
        const configuration={iceServers:[]};
        const viewer=new FrameMedia.Viewer('host',{configuration,send:m=>{
          setTimeout(()=>publisher.connections.get(id)?.publisher.signal(m),0);return true;
        }});
        const video=document.createElement('video');video.muted=true;
        viewers.set(id,{viewer,video});
        viewer.addEventListener('track',e=>{
          if(e.detail.track.kind!=='video')return;
          video.srcObject=new MediaStream([e.detail.track]);video.play();
        });
        await publisher.admit(id,{configuration,send:m=>{
          setTimeout(()=>viewer.signal(m),0);return true;
        }});
      };
      window.pauseLocal=(id,paused)=>viewers.get(id).viewer.setPaused(paused);
      window.leaveLocal=async id=>{
        const {viewer,video}=viewers.get(id);
        publisher.drop(id);viewers.delete(id);video.srcObject=null;await viewer.disconnect();
      };
      window.snapshot=()=>[...publisher.connections].map(([id,{publisher:{pc}}])=>{
        const senders=pc.getSenders();
        const encoding=kind=>senders.find(s=>s.track?.kind===kind)?.getParameters().encodings[0];
        const v=encoding('video'),a=encoding('audio');
        return {id,playing:viewers.get(id).video.videoWidth>0,connected:pc.connectionState==='connected',
          audio:a?.active,video:v?.active,max:v?.maxBitrate,fps:v?.maxFramerate,scale:v?.scaleResolutionDownBy,
          enabled:senders.every(s=>s.track?.enabled&&s.track.readyState==='live')};
      });
    });
    await click('tabPeople');await p.fill('#nick','Тест');await click('createUser');
    await p.waitForSelector('#meName:has-text("Тест")');
    await click('tabCast');await click('showDisplay');await click('whoNext');await click('useScreen');
    await p.selectOption('#quickQuality','720-30');
    assert(await p.isChecked('#screenAudio'));
    assert(await p.isChecked('#adaptive'));
    assert.equal(await p.inputValue('#options #videoBudget'),'auto');
    await click('primary');await p.waitForSelector('body[data-state=ready] #primary:enabled');
    await click('primary');await p.waitForSelector('body[data-state=live]');

    // Automatic quality may lower a particular sender further on slow CI.
    // Manual mode must keep the exact selected profile and allocated bitrate.
    const expectBudget=async(count,cap,{manual=false,paused=null,fps=30}={})=>{
      try{
        await p.waitForFunction(({count,cap,manual,paused,fps})=>{
          const peers=snapshot();
          return peers.length===count&&peers.every(s=>{
            if(!s.connected||!s.playing||!s.enabled)return false;
            if(s.id===paused)return s.audio===false&&s.video===false;
            if(!s.audio||!s.video||!(s.max>0&&s.max<=cap))return false;
            return !manual||(s.max===cap&&s.fps===fps&&(s.scale??1)===1);
          });
        },{count,cap,manual,paused,fps});
      }catch(e){
        console.error({count,cap,manual,paused,actual:await p.evaluate(()=>snapshot()),errors});
        throw e;
      }
    };
    const peers=['two','three','four','five'];
    await p.evaluate(()=>joinLocal('one'));
    await expectBudget(1,2700000);
    await p.evaluate(ids=>Promise.all(ids.map(joinLocal)),peers);
    await expectBudget(5,1080000);
    const measure=async label=>{
      const measurement=await p.evaluate(async()=>{
        const stats=async()=>Object.entries(await publisher.getStats()).map(([id,report])=>
          ({id,video:report.find(s=>s.type==='outbound-rtp'&&s.kind==='video')}));
        await new Promise(r=>setTimeout(r,1600));
        const first=await stats();
        await new Promise(r=>setTimeout(r,4000));
        const last=await stats();
        return last.map(({id,video:s})=>{
          const prev=first.find(t=>t.id===id).video;
          return {mbps:(s.bytesSent-prev.bytesSent)*8/(s.timestamp-prev.timestamp)/1000,
            frames:s.framesEncoded-prev.framesEncoded};
        });
      });
      assert.equal(measurement.length,5);
      assert(measurement.every(s=>s.frames>0&&Number.isFinite(s.mbps)&&s.mbps>0));
      console.log('5 local viewers, synthetic 720p30, aggregate video payload over 4s,',label,
        measurement.reduce((n,s)=>n+s.mbps,0).toFixed(2),'Mbit/s');
    };
    await measure('auto');

    const changeQuality=async edit=>{
      await click('adjust');
      await p.waitForSelector('#qualityBox[open] #options:enabled');
      await edit();
      assert.equal(await p.textContent('#qualityDone'),'Применить в эфире');
      await click('qualityDone');
      await p.waitForSelector('#qualityBox',{state:'hidden'});
    };
    const select=value=>changeQuality(()=>p.selectOption('#options #videoBudget',value));
    const toggleAuto=()=>changeQuality(async()=>{
      await click('adaptive');
      assert.equal(await p.isHidden('#videoRate'),await p.isChecked('#adaptive'));
    });
    const setRate=value=>changeQuality(async()=>{
      assert(await p.isHidden('#steadyBox'));
      await p.selectOption('#videoRate',value);
    });
    await click('adjust');
    for(const mode of ['balanced','economy','cinema','games','movies','manual'])
      assert(await p.isEnabled('#videoModes input[value="'+mode+'"]'));
    await p.click('#videoModes input[value="cinema"]');
    assert.equal(await p.textContent('#qualityDone'),'Применить в эфире');
    await p.keyboard.press('Escape');
    await p.waitForSelector('#qualityBox',{state:'hidden'});
    await expectBudget(5,1080000);
    await select('off');
    await expectBudget(5,2700000);
    await measure('no shared cap');
    await select('auto');
    await expectBudget(5,1080000);
    await toggleAuto();
    assert(!await p.isChecked('#adaptive'));
    await expectBudget(5,2700000,{manual:true});
    await select('10');
    await expectBudget(5,2000000,{manual:true});
    await p.evaluate(()=>pauseLocal('one',true));
    await expectBudget(5,2500000,{manual:true,paused:'one'});
    const {deltas,trace}=await p.evaluate(async()=>{
      const trace=[];
      const bytes=async()=>Object.entries(await publisher.getStats()).map(([id,report])=>{
        const streams=report.filter(s=>s.type==='outbound-rtp');
        if(id==='one')trace.push(streams.map(s=>({kind:s.kind,frames:s.framesEncoded,
          bytes:s.bytesSent,rtx:s.retransmittedBytesSent,active:s.active})));
        return [id,streams.reduce((sum,s)=>sum+s.bytesSent,0)];
      });
      const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
      // A last H.264 key frame can still be draining when both encodings
      // have already gone inactive. Require stable byte counters first.
      await bytes();
      let before;
      for(let i=0;i<6;i++){
        await wait(250);
        before=new Map(await bytes());
        const current=trace.at(-1),prior=trace.at(-2);
        if(i&&current.every(s=>s.bytes===prior.find(t=>t.kind===s.kind)?.bytes))break;
      }
      await wait(1100);
      const deltas=(await bytes()).map(([id,n])=>[id,n-before.get(id)]);
      await wait(550);
      await bytes();
      return {deltas,trace};
    });
    console.log('Paused sender counters',JSON.stringify(trace));
    assert(trace.every(report=>report.every(s=>s.active!==true)));
    const frames=trace.map(r=>r.find(s=>s.kind==='video').frames);
    assert(frames.at(-1)-frames[0]<=1,'video continued to encode on pause');
    assert.equal(frames.at(-1),frames.at(-3));
    for(const s of trace.at(-1))assert.equal(s.bytes,trace.at(-3).find(t=>t.kind===s.kind).bytes);
    assert.equal(deltas.find(([id])=>id==='one')[1],0);
    assert(deltas.every(([id,n])=>id==='one'||n>0));
    console.log('RTP payload while paused (bytes)',JSON.stringify(deltas));
    await select('20');await expectBudget(5,2700000,{manual:true,paused:'one'});
    await select('10');await expectBudget(5,2500000,{manual:true,paused:'one'});
    await p.evaluate(()=>pauseLocal('one',false));
    await expectBudget(5,2000000,{manual:true});
    await select('20');await expectBudget(5,2700000,{manual:true});
    await select('10');await expectBudget(5,2000000,{manual:true});
    await select('off');await expectBudget(5,2700000,{manual:true});
    // Check the sender requests for Full HD 60. Physical capture remains
    // the synthetic 720p30 canvas, so this isn't a decoded 60 FPS benchmark.
    await changeQuality(async()=>{
      await p.click('#options input[name=height][value="1080"]');
      await p.click('#options input[name=fps][value="60"]');
      await expectBudget(5,2700000,{manual:true});
    });
    await expectBudget(5,14000000,{manual:true,fps:60});
    assert.equal(await p.evaluate(()=>publisher.stream.getVideoTracks()[0].contentHint),'motion');
    await select('30');await expectBudget(5,6000000,{manual:true,fps:60});
    await select('auto');await expectBudget(5,14000000,{manual:true,fps:60});
    await setRate('22000');
    await expectBudget(5,22000000,{manual:true,fps:60});
    await toggleAuto();
    await expectBudget(5,5600000);
    assert.match(await p.textContent('#budgetHint'),/5,6 Мбит.*28 Мбит/);
    await toggleAuto();
    await expectBudget(5,22000000,{manual:true,fps:60});
    await setRate('profile');
    await expectBudget(5,14000000,{manual:true,fps:60});
    await select('10');await expectBudget(5,2000000,{manual:true,fps:60});
    await p.evaluate(ids=>Promise.all(ids.map(leaveLocal)),peers);
    await expectBudget(1,10000000,{manual:true,fps:60});
    assert.equal(await p.evaluate(()=>JSON.parse(localStorage.getItem('show-friend.settings.v2')).videoBudget),'10');
    // First a 30 fps output against 58 fps capture, then a near-freeze.
    // Both can happen without the browser labelling the constraint.
    await p.evaluate(()=>{
      let tick=0,encoded=0;
      window.testRate=30;
      publisher.getStats=async()=>({one:[
        {type:'media-source',kind:'video',id:'camera',framesPerSecond:58,width:1920,height:1080},
        {type:'outbound-rtp',kind:'video',connectionType:'publisher',id:'encoder',mediaSourceId:'camera',
          timestamp:++tick*1000,framesEncoded:encoded+=testRate,packetsSent:205*tick,bytesSent:270000*tick,
          framesPerSecond:testRate,qualityLimitationReason:'none',totalPacketSendDelay:0,frameWidth:1920,frameHeight:1080}
      ]});
    });
    await toggleAuto();
    await p.waitForFunction(()=>Math.abs(snapshot()[0]?.scale-1.2)<.001&&snapshot()[0].fps===60);
    await p.evaluate(()=>{window.testRate=3;});
    await p.waitForFunction(()=>snapshot()[0]?.scale===1.5&&snapshot()[0].fps===30);
    await toggleAuto();
    await expectBudget(1,10000000,{manual:true,fps:60});
    console.log('Auto maintains 60 fps target before severe collapse, full restoration of manual 1080p60 OK');
    await p.evaluate(()=>leaveLocal('one'));
    await click('panic');await click('finishLive');await p.waitForSelector('body[data-state=idle]');
    assert.deepEqual(errors,[]);
    console.log('Group budget, manual profile, per-viewer audio/video pause and restoration OK');
  }finally{await browser.close();}
}
run().catch(e=>{console.error(e.stack.replace(/http\S+/g,'[local]'));process.exitCode=1;}).finally(()=>host.kill());
