// Run after Fixtures.ps1. Isolated profile, generated video and silent audio only.
// No real capture requests, local process list, WAN signalling, or saved profiles.
const {chromium}=require('playwright-core');
const {spawn}=require('node:child_process');
const path=require('node:path');
const assert=require('node:assert/strict');
const root=path.resolve(__dirname,'../test-output');
const host=spawn(path.join(root,'1.0.0/FrameRoom.exe'),[],{
  windowsHide:true,env:{...process.env,FR_TEST_FEED:path.join(root,'1.0.1')},stdio:['ignore','pipe','ignore']
});
async function run(){
  const url=await new Promise((resolve,reject)=>{
    host.stdout.once('data',x=>resolve(String(x).trim()));
    host.once('exit',()=>reject(new Error('Host closed')));
  });
  const browser=await chromium.launch({channel:'chrome',headless:true,args:['--mute-audio']});
  try{
    const p=await browser.newPage({viewport:{width:1440,height:900}});
    p.setDefaultTimeout(8500);
    const errors=[];
    p.on('pageerror',e=>errors.push(e.message));
    await p.route('https://**/*',r=>r.abort());
    await p.routeWebSocket('wss://**/*',s=>s.close());
    await p.route('**/audio-list',r=>r.fulfill({json:{supported:true,max:6,apps:[
      {name:'Discord',key:'call',windows:1},{name:'chrome',key:'browser',windows:2},
      {name:'FictionalPlayer',key:'movie',windows:1}
    ]}}));
    for(const route of ['stream','window','exclude'])await p.route('**/audio-'+route,r=>r.abort());
    await p.addInitScript(()=>{
      window.requests=[];window.audioRequests=[];window.fakeWindow='window:4173:0';
      const original=window.fetch;
      window.fetch=(url,options)=>{
        if(url==='./audio-window'){
          const handle=options.headers['X-Frame-Window'];
          const app=handle==='4173'?{name:'FictionalPlayer',key:'movie'}:{name:'chrome',key:'browser'};
          return Promise.resolve(Response.json({supported:true,apps:[app]}));
        }
        if(url==='./audio-stream'||url==='./audio-exclude'){
          const keys=options.headers['X-Frame-Sources'];
          audioRequests.push([url,url.endsWith('exclude')?JSON.parse(atob(keys)):keys]);
          const stream=new ReadableStream({start(controller){
            controller.enqueue(new Uint8Array([255,1,0,0]));
            window.endAudio=()=>{controller.enqueue(new Uint8Array([0,2,0,0]));controller.close();};
            options.signal.addEventListener('abort',()=>{try{controller.close();}catch{}});
          }});
          return Promise.resolve(new Response(stream,{headers:{'Content-Type':'application/octet-stream'}}));
        }
        return original(url,options);
      };
      Object.defineProperty(navigator.mediaDevices,'getDisplayMedia',{value:async opts=>{
        const canvas=document.createElement('canvas');
        canvas.width=opts.video.width.max;canvas.height=opts.video.height?.max||270;
        const ctx=canvas.getContext('2d'),stream=canvas.captureStream(30);
        const video=stream.getVideoTracks()[0],read=video.getSettings.bind(video);
        if(opts.video.displaySurface==='window')Object.defineProperty(video,'label',{value:fakeWindow});
        video.getSettings=()=>({...read(),displaySurface:opts.video.displaySurface});
        const timer=setInterval(()=>{
          if(video.readyState==='ended')clearInterval(timer);
          else {ctx.fillStyle='#276fca';ctx.fillRect(0,0,canvas.width,canvas.height);
            ctx.fillStyle='#fafafa';ctx.fillRect((Date.now()/5)%canvas.width,0,14,canvas.height);}
        },33);
        // Deliberately return unwanted audio even on a video-only request.
        const ac=window.testAudio??=new AudioContext();
        const dest=ac.createMediaStreamDestination(),audio=dest.stream.getAudioTracks()[0];
        stream.addTrack(audio);requests.push({opts,video,audio,dest});return stream;
      }});
    });
    await p.goto(url);
    const intercept=()=>p.evaluate(()=>{
      const original=FrameMedia.Publisher.prototype.publish;
      FrameMedia.Publisher.prototype.publish=function(...args){
        window.publisher=this;return original.apply(this,args);
      };
    });
    const click=id=>p.click('#'+id);
    const wait=fn=>p.waitForFunction(fn,null,{timeout:15000});
    await click('tabPeople');await p.fill('#nick','Тест');await click('createUser');
    await p.waitForSelector('#meName:has-text("Тест")');
    await click('tabCast');await click('showDisplay');await click('whoNext');
    await click('useScreen');await p.selectOption('#quickQuality','720-30');
    assert(await p.isChecked('#screenAudio'));
    const excluded=name=>p.getByRole('checkbox',{name:'Исключить '+name,exact:true});
    await click('mixSetup');await p.waitForSelector('#discordRule');
    await excluded('Google Chrome').check();await excluded('FictionalPlayer').check();
    await click('mixApply');await click('end');
    assert.deepEqual(await p.evaluate(()=>audioRequests),[]); // editing a list is not capture
    await p.reload();await p.waitForSelector('#meName:has-text("Тест")');await intercept();
    await click('tabCast');await click('showDisplay');await click('whoNext');await click('useScreen');
    await click('mixSetup');await excluded('Google Chrome').waitFor();
    assert(await excluded('Google Chrome').isChecked());assert(await excluded('FictionalPlayer').isChecked());
    await click('excludeReset');await p.keyboard.press('Escape'); // draft changes discarded
    await click('primary');await p.waitForSelector('body[data-state=ready] #video');
    const selected=['chrome','FictionalPlayer'];
    assert.deepEqual(await p.evaluate(()=>audioRequests),[['./audio-exclude',selected]]);
    assert(await p.evaluate(()=>{
      const {opts,audio}=requests[0];
      return opts.audio===false&&opts.systemAudio==='exclude'&&opts.windowAudio==='exclude'&&audio.readyState==='ended';
    }));
    await click('mixSetup');await p.click('[data-mix=apps]');
    for(const name of ['Discord','Google Chrome']){
      const box=p.getByRole('checkbox',{name});
      await box.check();assert(await p.isDisabled('#mixApply'));
      await p.check('#mixConsent');assert(await p.isEnabled('#mixApply'));await box.uncheck();
    }
    await p.click('[data-mix=tab]');await click('mixApply');await p.waitForSelector('#mixBox',{state:'hidden'});
    assert(await p.evaluate(()=>requests[0].video.readyState==='live'&&requests[1].video.readyState==='ended'&&
      requests[1].audio.readyState==='live'&&requests[1].opts.systemAudio==='exclude'));
    await click('primary');await wait(()=>document.body.dataset.state==='live');
    await click('mixLive');
    assert(await p.evaluate(()=>publisher.stream.getTracks().every(t=>!t.enabled)));
    await click('mixClear');await wait(()=>publisher.stream.getVideoTracks()[0].enabled);
    assert(await p.evaluate(()=>requests[1].audio.readyState==='ended'&&!publisher.stream.getAudioTracks()[0].enabled));

    // A real local peer, with all signalling in memory. Force a downscale, then
    // fail the capture constraint update while the user disables auto quality.
    await p.evaluate(async()=>{
      const configuration={iceServers:[]};
      const viewer=window.viewer=new FrameMedia.Viewer('host',{configuration,send:m=>{
        setTimeout(()=>publisher.connections.get('test')?.publisher.signal(m),0);return true;
      }});
      viewer.addEventListener('track',e=>{
        if(e.detail.track.kind==='video'){
          const v=window.remoteVideo=document.createElement('video');v.muted=true;
          v.srcObject=new MediaStream([e.detail.track]);v.play();
        }
      });
      await publisher.admit('test',{configuration,send:m=>{setTimeout(()=>viewer.signal(m),0);return true;}});
      const pc=publisher.connections.get('test').publisher.pc;
      window.sender=pc.getSenders().find(s=>s.track.kind==='video');
    });
    await wait(()=>window.remoteVideo?.videoWidth>0);
    await p.evaluate(async()=>{
      await FrameMedia.setVideo(sender,{scaleResolutionDownBy:2,maxBitrate:1100000,maxFramerate:15},true);
      requests[0].video.applyConstraints=async()=>{throw new DOMException('test','OverconstrainedError');};
    });
    assert.equal(await p.evaluate(()=>sender.getParameters().encodings[0].maxFramerate),15);
    await click('adjust');await click('adaptive');await wait(()=>!document.getElementById('options').disabled);
    await p.keyboard.press('Escape');
    const fixed=()=>FrameMedia.matchesVideo(sender,{scaleResolutionDownBy:1,maxBitrate:2700000,maxFramerate:30},false);
    await wait(fixed);
    assert.equal(await p.evaluate(()=>sender.track.contentHint),'detail');
    await wait(()=>remoteVideo.videoWidth===1280&&remoteVideo.videoHeight===720);
    await p.evaluate(async()=>{
      const params=sender.getParameters();params.encodings[0].maxFramerate=12;await sender.setParameters(params);
    });
    await wait(fixed);
    assert.equal(await p.evaluate(()=>JSON.parse(localStorage.getItem('show-friend.settings.v2')).auto),false);
    await p.evaluate(()=>viewer.disconnect());

    // Restoring auto reuses stable names. A failed connection cannot
    // revive the old audio or fall back to system loopback.
    await click('mixLive');await click('mixExcludeTab');
    await excluded('Google Chrome').waitFor();
    assert(await excluded('Google Chrome').isChecked());
    await excluded('FictionalPlayer').uncheck();
    await click('mixApply');await wait(()=>publisher.stream.getAudioTracks()[0].enabled);
    assert.deepEqual(await p.evaluate(()=>audioRequests.at(-1)),['./audio-exclude',['chrome']]);
    await p.evaluate(()=>endAudio());await wait(()=>!publisher.stream.getAudioTracks()[0].enabled);
    await click('mixLive');await click('mixExcludeTab');await click('mixApply');
    await wait(()=>publisher.stream.getAudioTracks()[0].enabled);

    const windowPreview=async()=>{
      await click('liveSwap');await p.check('#switchWindow');await p.click('[data-swap=window]');
      await wait(()=>document.getElementById('shareSheet').open&&!document.getElementById('primary').disabled);
    };
    await windowPreview();await click('end');
    await wait(()=>publisher.stream.getAudioTracks()[0].enabled);
    assert.deepEqual(await p.evaluate(()=>audioRequests.map(r=>r[1])),[selected,['chrome'],['chrome']]);
    await windowPreview();await click('primary');
    await wait(()=>publisher.stream.getAudioTracks()[0].enabled);
    assert.deepEqual(await p.evaluate(()=>audioRequests.at(-1)),['./audio-stream','movie']);
    await click('mixLive');assert(await p.isHidden('#mixExcludeTab'));await p.keyboard.press('Escape');
    await p.evaluate(()=>window.fakeWindow='window:4174:0');
    await windowPreview();await click('primary');await wait(()=>document.body.dataset.state==='live');
    assert(!await p.evaluate(()=>publisher.stream.getAudioTracks()[0].enabled));
    assert.equal(await p.evaluate(()=>audioRequests.length),4);
    await click('mixLive');
    const browserRow=p.getByRole('checkbox',{name:'Google Chrome'});
    await browserRow.waitFor();assert(await browserRow.isChecked());
    assert(!await p.isChecked('#mixConsent'));assert(await p.isDisabled('#mixApply'));
    await p.keyboard.press('Escape');
    // Direct controls for the browser window work even during replacement.
    // Cancelling a proposed audio source must never change the existing mix.
    const pickAudio=async mode=>{
      await p.click('[data-browser-audio="'+mode+'"]');
      await p.waitForSelector('[data-browser-audio="'+mode+'"][aria-pressed=true]:enabled');
    };
    await windowPreview();await pickAudio('tab');
    assert(await p.evaluate(()=>requests.at(-1).video.readyState==='ended'&&requests.at(-1).audio.readyState==='live'));
    assert(await p.evaluate(()=>publisher.stream.getTracks().every(t=>!t.enabled)));
    await click('end');
    await wait(()=>publisher.stream.getVideoTracks()[0].enabled);
    assert(await p.evaluate(()=>requests.at(-1).audio.readyState==='ended'&&!publisher.stream.getAudioTracks()[0].enabled));
    await windowPreview();await pickAudio('all');
    assert.deepEqual(await p.evaluate(()=>audioRequests.at(-1)),['./audio-stream','browser']);
    assert(await p.evaluate(()=>publisher.stream.getTracks().every(t=>!t.enabled)));
    await pickAudio('off');await pickAudio('tab');await click('primary');
    await wait(()=>publisher.stream.getAudioTracks()[0].enabled);
    const tab=await p.evaluate(()=>requests.length-1);
    await p.evaluate(()=>window.fakeWindow='unknown');await windowPreview();
    await click('primary');await wait(()=>document.body.dataset.state==='live');
    assert(!await p.evaluate(()=>publisher.stream.getAudioTracks()[0].enabled));
    assert.equal(await p.evaluate(()=>audioRequests.length),5);
    assert(await p.evaluate(i=>requests[i].audio.readyState==='ended',tab));
    assert.deepEqual(errors,[]);
    console.log('Screen exclusion, window matching, switching, tab isolation, consent and manual WebRTC quality OK');
  }finally{await browser.close();}
}
run().catch(e=>{console.error(e.message.replace(/http\S+/g,'[local]'));process.exitCode=1;}).finally(()=>host.kill());
