// Run after Fixtures.ps1. Only local, signed TEST hosts and synthetic media.
// Default: test the native API. FR_LIVE_UPDATE=1: update while broadcasting.
// Add FR_MISSING_SOURCE=1 to replace the monitor before the new process starts.
// Use a unique copy for each test because this exercises the actual EXE handoff.
'use strict';
const {chromium}=require(process.env.FR_PW||'playwright-core');
const {spawn}=require('node:child_process');
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const live=process.env.FR_LIVE_UPDATE==='1',missing=process.env.FR_MISSING_SOURCE==='1';

async function run(){
  const root=path.resolve(__dirname,'../test-output');
  const dir=fs.mkdtempSync(path.join(root,'deferred-')),feed=path.join(dir,'feed');
  fs.mkdirSync(feed);
  for(const name of ['latest.json','FrameRoom.exe','FrameRoom.exe.sig'])
    fs.copyFileSync(path.join(root,'1.0.1',name),path.join(feed,name));
  const original=fs.readFileSync(path.join(root,'1.0.0/FrameRoom.exe'));
  const exe=path.join(dir,'FrameRoom.exe'),release=path.join(feed,'FrameRoom.exe');
  const expected=fs.readFileSync(release),signature=fs.readFileSync(release+'.sig');
  fs.writeFileSync(exe,original);
  const host=spawn(exe,[],{windowsHide:true,stdio:['ignore','pipe','pipe'],
    env:{...process.env,FR_TEST_FEED:feed,FR_GALLERY_TEST_PID:''}});
  host.stderr.resume();
  let browser;
  try{
    const url=await new Promise((resolve,reject)=>{
      host.stdout.once('data',d=>resolve(String(d).trim()));
      host.once('error',reject);
      host.once('exit',()=>reject(Error('Test host closed before serving')));
    });
    const {origin,hostname}=new URL(url);
    assert.equal(hostname,'127.0.0.1');
    browser=await chromium.launch({
      ...(process.env.FR_CHROME?{executablePath:process.env.FR_CHROME}:{channel:'chrome'}),
      headless:true,args:['--mute-audio','--disable-background-networking']
    });
    const page=await browser.newPage({viewport:{width:1440,height:900}});
    page.setDefaultTimeout(15000);
    const errors=[];
    const requests=[];
    page.on('pageerror',e=>errors.push(e.message));
    await page.route('**/*',r=>new URL(r.request().url()).origin===origin?r.continue():r.abort());
    await page.routeWebSocket('wss://**/*',s=>s.close());
    await page.route('**/audio-list',r=>r.fulfill({json:{supported:true,max:6,apps:[]}}));
    for(const route of ['stream','exclude','window'])await page.route('**/audio-'+route,r=>r.abort());
    if(live){
      page.on('request',r=>{
        if(['install','prepare','discard','apply','recover'].some(name=>r.url()===url+name))
          requests.push(r);
      });
      await page.route(url+'video-still',r=>r.abort());
      await page.route(url+'video-list',r=>{
        const resumed=requests.some(req=>req.url()===url+'apply');
        const monitor={id:(resumed?'b':'c').repeat(32),title:'Test monitor',app:'TEST',width:1280,height:720,
          continuity:(resumed&&missing?'d':'a').repeat(64)};
        return r.fulfill({json:{supported:true,
          items:r.request().headers()['x-frame-video']==='monitor'?[monitor]:[]}});
      });
    }
    await page.addInitScript(live=>{
      // Fake the local mixer handshake and silence. No audio devices are opened.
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
      window.captureCalls=0;
      Object.defineProperty(navigator.mediaDevices,'getDisplayMedia',{value:async()=>{
        window.captureCalls++;
        const canvas=document.createElement('canvas');canvas.width=1280;canvas.height=720;
        const ctx=canvas.getContext('2d'),stream=canvas.captureStream(30);
        const video=stream.getVideoTracks()[0],settings=video.getSettings.bind(video);
        video.getSettings=()=>({...settings(),displaySurface:'monitor'});
        let x=0;
        const timer=setInterval(()=>{
          if(video.readyState==='ended'){clearInterval(timer);return;}
          ctx.fillStyle='#172a57';ctx.fillRect(0,0,1280,720);
          ctx.fillStyle='#fbcd43';ctx.fillRect((x+=12)%1280,0,96,720);
        },33);
        return stream;
      }});
      if(!live)return;
      // Inject before scripts execute on BOTH navigations. Exercise real
      // gallery selection and matching, replacing only the capture worker.
      Object.defineProperty(window,'FrameSources',{configurable:true,set(sources){
        const tracks=new WeakMap(),info=sources.info;
        sources.info=track=>tracks.get(track)||info(track);
        sources.open=async(item,mode)=>{
          const id=(item.restoredMode?'b':'c').repeat(32);
          if(mode!=='monitor'||item.id!==id||item.continuity!=='a'.repeat(64))
            throw Error('Unexpected capture request');
          const stream=await navigator.mediaDevices.getDisplayMedia(),track=stream.getVideoTracks()[0];
          tracks.set(track,{id,mode,continuity:item.continuity,close:()=>track.stop(),async tune(){}});
          window.testTicket=id;
          return stream;
        };
        Object.defineProperty(window,'FrameSources',{configurable:true,writable:true,value:sources});
      }});
      Object.defineProperty(window,'setupUpdates',{configurable:true,set(setup){
        Object.defineProperty(window,'setupUpdates',{configurable:true,writable:true,value:opts=>{
          window.updateTest=opts;return setup(opts);
        }});
      }});
    },live);
    await page.goto(url);
    const click=id=>page.click('#'+id),wait=sel=>page.waitForSelector(sel);
    const post=(action,version='1.0.1')=>page.evaluate(async({action,version})=>{
      const response=await fetch('./'+action,{method:'POST',cache:'no-store',credentials:'omit',
        headers:{'X-Update':'1','X-Version':version},signal:AbortSignal.timeout(20000)});
      if(!response.ok)throw Error(action+' failed with HTTP '+response.status);
      return response.json();
    },{action,version});
    await page.evaluate(()=>{
      const publish=FrameMedia.Publisher.prototype.publish;
      FrameMedia.Publisher.prototype.publish=function(...args){
        window.publisher=this;return publish.apply(this,args);
      };
    });
    await click('tabPeople');await page.fill('#nick','LiveUpdate');await click('createUser');
    await wait('#meName:has-text("LiveUpdate")');
    await click('tabCast');await click('showDisplay');await click('whoNext');await click('useScreen');
    if(live)await page.click('#sourceCards .source-card:has-text("Test monitor")');
    else{
      await page.selectOption('#quickQuality','720-30');
      await click('primary');
    }
    await wait('body[data-state=ready] #primary:enabled');
    await click('primary');await wait('body[data-state=live]');
    await page.evaluate(async()=>{
      const configuration={iceServers:[]},video=window.screenVideo=document.createElement('video');
      video.muted=true;
      const viewer=window.viewer=new FrameMedia.Viewer('host',{configuration,send:m=>{
        setTimeout(()=>publisher.connections.get('guest')?.publisher.signal(m),0);return true;
      }});
      viewer.addEventListener('track',e=>{
        if(e.detail.track.kind!=='video')return;
        video.srcObject=new MediaStream([e.detail.track]);video.play();
      });
      await publisher.admit('guest',{configuration,send:m=>{
        setTimeout(()=>viewer.signal(m),0);return true;
      }});
      window.livePC=publisher.connections.get('guest').publisher.pc;
    });
    const moving=async()=>{
      const t=await page.evaluate(()=>screenVideo.currentTime);
      await page.waitForFunction(t=>livePC.connectionState==='connected'&&
        publisher.connections.get('guest')?.publisher.pc===livePC&&screenVideo.videoWidth>0&&
        screenVideo.currentTime>t+.25,t);
      assert(await page.isVisible('body[data-state=live]:not([data-updating])'));
      assert(fs.readFileSync(exe).equals(original),'host changed while still live');
    };
    await moving();
    await wait('#updatesButton.hasUpdate');
    assert.equal((await post('version')).current,'1.0.0');
    if(live){
      const before=await page.evaluate(()=>updateTest.snapshot());
      assert(before?.role==='host'&&before.media?.continuity==='a'.repeat(64));
      assert.equal(await page.evaluate(()=>window.testTicket),'c'.repeat(32));
      await click('updatesButton');await wait('#installButton:enabled');
      assert.equal(await page.textContent('#installButton'),'Обновить');
      // Hold the request briefly to check that downloading does not stop the
      // original WebRTC peer. From this click onwards the UI acts on its own.
      let releaseRequest;
      const gate=new Promise(resolve=>{releaseRequest=resolve;});
      await page.route(url+'prepare',async route=>{await gate;await route.continue();});
      const begin=page.waitForRequest(url+'prepare');
      await click('installButton');
      const ready=page.waitForResponse(url+'prepare');
      try{
        await begin;await moving();
      }finally{releaseRequest();}
      const prepared=await ready;
      assert.equal((await prepared.json()).prepared,true);
      const restored=await page.waitForResponse(url+'recover',{timeout:45000});
      const state=JSON.parse((await restored.json()).state);
      assert(state.owner===before.owner&&state.session===before.session&&state.target===before.target);
      assert(state.media.continuity===before.media.continuity);
      assert.deepEqual(state.media.quality,before.media.quality);
      assert.equal(page.url(),url);
      await wait('#meName:has-text("LiveUpdate")');
      if(missing){
        await wait('#flashHead:has-text("Показ не возобновлён")');
        assert(await page.isVisible('body[data-state=idle]'));
        assert.equal(await page.evaluate(()=>captureCalls),0,'never substitute another display');
      }else{
        await wait('body[data-state=live]:not([data-updating])');
        await page.waitForFunction(()=>window.updateTest?.snapshot()?.role==='host');
        assert(await page.evaluate(previous=>{
          const current=updateTest.snapshot();
          return current.session===previous.session&&current.target===previous.target&&
            current.owner===previous.owner&&current.media.continuity===previous.media.continuity&&
            captureCalls===1&&testTicket==='b'.repeat(32);
        },before));
      }
      const actions=requests.map(req=>req.url().slice(url.length));
      assert.match(actions.join(','),/^prepare,(apply,)+recover$/);
      assert(requests.every(r=>r.method()==='POST'&&r.headers()['x-version']==='1.0.1'));
      assert.equal((await post('recover')).error,'stale','one-time handoff must not replay');
      assert.equal((await post('version')).current,'1.0.1');
      assert(fs.readFileSync(exe).equals(expected));
      assert.deepEqual(errors,[]);
      console.log('One-click live update and one-use recovery OK.',
        missing?'Replacement monitor refused.':'Original session and profile, fresh monitor ticket.');
      return;
    }
    assert.equal((await post('prepare','1.0.2')).error,'stale');
    fs.writeFileSync(release+'.sig',Buffer.alloc(signature.length));
    assert.equal((await post('prepare')).error,'verification');
    await moving();
    fs.writeFileSync(release+'.sig',signature);
    assert.equal((await post('prepare')).prepared,true);
    assert.equal((await post('discard','1.0.2')).error,'stale');
    assert.equal((await post('discard')).discarded,true);
    assert.equal((await post('discard')).error,'stale');
    await moving();
    assert.equal((await post('prepare')).prepared,true);
    // A second download at install time would now fail.
    fs.writeFileSync(release,Buffer.alloc(0));
    fs.writeFileSync(release+'.sig',Buffer.alloc(0));
    assert.equal((await post('apply')).error,'busy','live hotkeys must block handoff');
    await moving();
    await click('secondary');await wait('body[data-state=paused]');
    assert.equal((await post('apply')).error,'busy','pausing must not unlock handoff');
    assert(fs.readFileSync(exe).equals(original));
    await click('secondary');await wait('body[data-state=live]');await moving();
    console.log('Invalid signature rejected, prepare and cancel during live WebRTC, live and paused guards OK');

    await page.evaluate(async()=>{
      publisher.drop('guest');screenVideo.srcObject=null;await viewer.disconnect();
    });
    await click('panic');await click('finishLive');await wait('body[data-state=idle]');
    // A disconnected EventSource may take a poll cycle to release its hotkeys.
    let result;
    for(let i=0;i<20;i++){
      result=await post('apply');
      if(result.error!=='busy')break;
      await page.waitForTimeout(150);
    }
    assert.equal(result.restarting,true);
    await page.waitForFunction(async()=>{
      try{
        const r=await fetch('./version',{method:'POST',headers:{'X-Update':'1'},cache:'no-store'});
        return r.ok&&(await r.json()).current==='1.0.1';
      }catch{return false;}
    },null,{polling:350,timeout:20000});
    await page.reload();
    assert.equal(page.url(),url);
    await wait('#meName:has-text("LiveUpdate")');
    assert.equal((await post('version')).current,'1.0.1');
    assert(fs.readFileSync(exe).equals(expected),'installed bytes differ from the verified download');
    assert.deepEqual(errors,[]);
    console.log('Native handoff after stream shutdown, authenticated TEST package, no re-download, profile retained OK');
  }finally{
    if(browser)await browser.close();
    if(host.exitCode===null)host.kill();
  }
}
run().catch(e=>{console.error(e.stack.replace(/http\S+/g,'[local]'));process.exitCode=1;});
