// Run with node tests/Phone.cjs after tests/Fixtures.ps1. No LAN receiver or remote peers.
const {chromium}=require(process.env.FR_PW||'playwright-core');
const {spawn}=require('node:child_process');
const path=require('node:path');
const assert=require('node:assert/strict');
const root=path.resolve(__dirname,'../test-output');
const host=spawn(path.join(root,'2.1.0/FrameRoom.exe'),[],{
  windowsHide:true,env:{...process.env,FR_AIR_TEST:'',FR_TEST_FEED:path.join(root,'2.2.0')},stdio:['ignore','pipe','ignore']
});
async function run(){
  const url=await new Promise((resolve,reject)=>{
    host.stdout.once('data',x=>resolve(String(x).trim()));
    host.once('exit',()=>reject(new Error('Host closed')));
  });
  const browser=await chromium.launch({channel:'chrome',headless:true,args:['--mute-audio']});
  let p;
  try{
    p=await browser.newPage({viewport:{width:1440,height:900}});
    p.setDefaultTimeout(8500);
    const errors=[];
    p.on('pageerror',e=>{errors.push(e.message);console.log('Error',e.message)});
    await p.route('https://**/*',r=>r.abort());
    await p.routeWebSocket('wss://**/*',s=>s.close());
    await p.addInitScript(()=>{
      navigator.mediaDevices.getDisplayMedia=()=>{throw new Error('browser picker')};
    });

    const worker=`
const mockFetch=async()=>new Response(new ReadableStream({start(controller){
  const ch=new BroadcastChannel('fr-air-test');
  function emit(tag,bytes=new Uint8Array()){
    if(typeof bytes==='string')bytes=new TextEncoder().encode(bytes);
    const buf=new Uint8Array(5+bytes.length);
    buf[0]=tag.charCodeAt(0);
    new DataView(buf.buffer).setUint32(1,bytes.length,true);
    buf.set(bytes,5);
    controller.enqueue(buf.slice(0,3));controller.enqueue(buf.slice(3));
  }
  emit('R');
  ch.onmessage=async({data})=>{
    if(data==='select'){emit('C','0381');return;}
    if(data==='paired'){emit('C');return;}
    if(data==='bye'){emit('E');return;}
    if(data==='glitch'){
      recover('codec');
      const timer=setInterval(()=>{
        if(stable>1){clearInterval(timer);ch.postMessage('restored');}
      },10);
      return;
    }
    if(data!=='play')return;
    emit('S');
    const canvas=new OffscreenCanvas(1080,1920);
    const ctx=canvas.getContext('2d');
    ctx.scale(3,3);ctx.fillStyle='#23273e';ctx.fillRect(0,0,360,640);
    ctx.fillStyle='#bcfa70';ctx.beginPath();ctx.arc(180,300,85,0,Math.PI*2);ctx.fill();
    ctx.fillStyle='#222537';ctx.font='bold 49px Arial';ctx.fillText('FR',146,315);
    ctx.fillStyle='#f4f6ff';ctx.font='bold 21px Arial';ctx.fillText('FrameRoom',118,435);
    ctx.font='16px Arial';ctx.fillText('Тест видео',137,465);
    const encoder=new VideoEncoder({output:chunk=>{
      const bytes=new Uint8Array(chunk.byteLength);chunk.copyTo(bytes);emit(chunk.type==='key'?'K':'V',bytes);
    },error:e=>{throw e;}});
    encoder.configure({codec:'avc1.42002a',width:1080,height:1920,bitrate:4400000,framerate:30,latencyMode:'realtime',avc:{format:'annexb'}});
    let tick=0;
    const pcm=new Int16Array(1920);
    for(let i=0;i<960;i++){pcm[i*2]=pcm[i*2+1]=Math.round(1100*Math.sin(2*Math.PI*500*i/48000));}
    setInterval(()=>emit('A',new Uint8Array(pcm.buffer)),20);
    setInterval(()=>{
      const frame=new VideoFrame(canvas,{timestamp:tick*33333});
      encoder.encode(frame,{keyFrame:tick++%30===0});frame.close();
    },33);
  };
}}),{headers:{'x-frame-receiver':'F012'}});
self.fetch=mockFetch;`;
    await p.route('**/stream/airplay.js',async route=>{
      const response=await route.fetch();
      await route.fulfill({contentType:'text/javascript',body:worker+'\n'+await response.text()});
    });
    const click=id=>p.click('#'+id);
    await p.route('**/video-phone-options',route=>route.fulfill({json:[{address:'192.168.0.10',label:'Ethernet'}]}));
    await p.goto(url);
    const emit=data=>p.evaluate(value=>{const ch=new BroadcastChannel('fr-air-test');ch.postMessage(value);ch.close();},data);
    await click('showPhone');await p.waitForSelector('#phoneAction:enabled');
    await p.click('[data-air-height="1080"]');await p.click('[data-air-fps="30"]');
    await click('phoneCancel');await click('showPhone');await p.waitForSelector('#phoneAction:enabled');
    assert.equal(await p.getAttribute('[data-air-height="1080"]','aria-pressed'),'true');
    assert.equal(await p.getAttribute('[data-air-fps="30"]','aria-pressed'),'true');
    await click('phoneAction');
    await p.waitForSelector('[data-phase=ready]');
    assert.equal(await p.textContent('#phoneCode'),'');
    assert((await p.textContent('#phoneHint')).includes('FrameRoom F012'));
    await emit('select');
    await p.waitForSelector('[data-phase=pair]');
    assert.equal(await p.textContent('#phoneCode'),'0381');
    await emit('paired');await p.waitForSelector('[data-phase=paired]');
    assert.equal(await p.textContent('#phoneCode'),'');
    assert((await p.textContent('#phoneBanner')).includes('Код принят'));
    await emit('play');
    await p.waitForSelector('[data-phase=play]');
    await p.waitForFunction(()=>document.querySelector('#phoneVideo').videoWidth===1080);
    await click('phoneInfo');
    await p.waitForFunction(()=>document.querySelector('#phoneSize').textContent.includes('FPS'));
    assert.equal(await p.textContent('#phoneRequest'),'1080p · 30 FPS');
    assert((await p.textContent('#phoneTraffic')).includes('Мбит/с'));
    await click('phoneInfo');
    assert.equal(await p.textContent('#phoneCode'),'');
    assert.equal(await p.getAttribute('body','data-state'),'idle');
    await p.evaluate(()=>{
      const ch=new BroadcastChannel('fr-air-test');
      ch.onmessage=e=>{if(e.data==='restored'){window.recovered=true;ch.close();}};
      ch.postMessage('glitch');
    });
    await p.waitForFunction(()=>window.recovered);
    await click('phoneListen');
    await p.keyboard.press('F11');
    await p.waitForFunction(()=>document.fullscreenElement?.id==='phoneScreen');
    await p.evaluate(()=>document.exitFullscreen());
    await click('phoneAction');
    await p.fill('#nick','Тест');await click('createUser');
    await p.waitForSelector('#who[open]');await p.keyboard.press('Escape');await p.waitForSelector('#who[open]',{state:'detached'});
    await p.waitForSelector('[data-phase=play]');
    await click('phoneAction');
    await p.waitForSelector('#who[open]');await click('whoNext');
    await p.waitForSelector('body[data-state=ready] #primary:enabled');
    await p.waitForFunction(()=>document.querySelector('#meter').value>0);
    assert((await p.textContent('#size')).includes('iPhone'));
    await p.selectOption('#quickQuality','720-30');
    await p.waitForSelector('#primary:enabled');
    await click('qualityBtn');
    if(await p.isChecked('#adaptive'))await p.locator('#adaptive').uncheck({force:true});
    // This fixture connects a plain FrameMedia viewer. With steady rate on,
    // only audio goes to that peer and the video uses a separate relay track.
    if(await p.isChecked('#steadyRate'))await p.locator('#steadyRate').uncheck({force:true});
    assert.equal(await p.isChecked('#phoneSpeaker'),false);
    await click('phoneSpeaker');await p.keyboard.press('Escape');
    await p.evaluate(()=>{
      const original=FrameMedia.Publisher.prototype.publish;
      FrameMedia.Publisher.prototype.publish=function(...args){window.publisher=this;return original.apply(this,args);};
    });
    await click('primary');await p.waitForSelector('body[data-state=live]');
    assert.equal(await p.evaluate(()=>publisher.stream.getVideoTracks().length),1);
    const wait=fn=>p.waitForFunction(fn,null,{timeout:15000});
    await p.evaluate(async()=>{
      const configuration={iceServers:[]};
      const viewer=window.viewer=new FrameMedia.Viewer('host',{configuration,send:m=>{
        setTimeout(()=>publisher.connections.get('test')?.publisher.signal(m),0);return true;
      }});
      viewer.addEventListener('track',e=>{
        if(e.detail.track.kind==='audio'){
          const ctx=window.testAudio=new AudioContext();
          const meter=window.audioMeter=ctx.createAnalyser();
          ctx.createMediaStreamSource(new MediaStream([e.detail.track])).connect(meter);
          window.remoteSound=new Audio();
          remoteSound.srcObject=new MediaStream([e.detail.track]);
          remoteSound.volume=0.1;remoteSound.play();
          const out=ctx.createGain();out.gain.value=0;meter.connect(out);out.connect(ctx.destination);
          ctx.resume();
        }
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
    await wait(()=>document.querySelector('#video').videoWidth===1080&&remoteVideo.videoWidth===720&&remoteVideo.videoHeight===1280);
    console.log("Remote frame size",await p.evaluate(()=>[remoteVideo.videoWidth,remoteVideo.videoHeight]));

    await wait(()=>{const b=new Float32Array(2048);window.audioMeter?.getFloatTimeDomainData(b);return b.some(x=>x>0.0001);});
    await click('liveSound');await p.waitForFunction(()=>!publisher.stream.getAudioTracks()[0].enabled);
    await click('liveSound');await p.waitForFunction(()=>publisher.stream.getAudioTracks()[0].enabled);
    await emit('bye');
    await p.waitForSelector('body[data-state=idle]');
    assert(await p.evaluate(()=>publisher.stream.getTracks().every(t=>t.readyState==='ended')));
    await click('showDisplay');await click('whoNext');await click('usePhone');
    await click('phoneAction');await p.waitForSelector('[data-phase=ready]');await emit('select');
    await p.waitForSelector('[data-phase=pair]');await emit('paired');await emit('play');
    await p.waitForSelector('[data-phase=play]');await click('phoneAction');
    await p.waitForSelector('body[data-state=ready] #primary:enabled');
    await click('end');await p.waitForSelector('body[data-state=idle]');
    assert.deepEqual(errors,[]);
    console.log('AirPlay H.264 + PCM, fullscreen, local-only, PIN dismissal, group preview, WebRTC audio/video, mute, disconnect and picker OK');
  }catch(e){
    console.log(await p.evaluate(()=>[document.getElementById('phoneHint')?.textContent,document.body.dataset.state,document.getElementById('phoneBox')?.dataset.phase]));
    throw e;
  }finally{await browser.close();}
}
run().catch(e=>{console.error(e);process.exitCode=1}).finally(()=>host.kill());
