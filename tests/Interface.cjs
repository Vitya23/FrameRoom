// Run after Fixtures.ps1. Only the synthetic canvas can be captured here.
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
    await p.addInitScript(()=>{
      Object.defineProperty(navigator.mediaDevices,'getDisplayMedia',{value:async opts=>{
        const canvas=document.createElement('canvas');
        canvas.width=opts.video.width.max;canvas.height=opts.video.height.max;
        const ctx=canvas.getContext('2d');
        const stream=canvas.captureStream(15),t=stream.getVideoTracks()[0];
        const read=t.getSettings.bind(t);
        t.getSettings=()=>({...read(),displaySurface:'window'});
        const timer=setInterval(()=>{
          if(t.readyState==='ended')clearInterval(timer);
          else ctx.fillRect(0,0,24,24);
        },65);
        const ac=window.silence??=new AudioContext(),dest=ac.createMediaStreamDestination();
        const audio=dest.stream.getAudioTracks()[0];stream.addTrack(audio);
        window.sample={track:t,opts,audio,dest};return stream;
      }});
    });
    await p.goto(url);
    await p.evaluate(()=>document.fonts.ready);
    assert.equal(await p.locator('#visiting .quickCard').count(),2);
    assert(await p.evaluate(()=>Array.from(document.images).every(i=>i.complete&&i.naturalWidth>0)));
    await p.click('#tabPeople');await p.click('#newFaces [data-avatar="7"]');
    await p.fill('#nick','Кадр');await p.click('#createUser');
    await p.waitForSelector('#meName:has-text("Кадр")');
    await p.click('#tabCast');await p.click('#showWeb');await p.click('#whoNext');
    await p.click('#dest');await p.click('#whoHint [data-op=new]');
    await p.fill('#roomName','Новая комната');await p.selectOption('#access','open');await p.click('#saveRoom');
    await p.keyboard.press('Escape');
    // Cancelling recipient selection must retain the original private room.
    assert.equal(await p.locator('#target option:checked').textContent(),'Кинозал');
    assert.match(await p.textContent('#dest'),/Кинозал/);
    await p.fill('#webURL','javascript:void(0)');await p.click('#webForm button');
    assert.match(await p.textContent('#alert'),/Укажите/);
    await p.click('#primary');
    await p.waitForSelector('#alert:has-text("не передаётся")');
    assert.equal(await p.evaluate(()=>sample.track.readyState),'ended');
    await p.click('#useWindow');await p.selectOption('#quickQuality','1440-30');
    await p.click('#primary');await p.waitForSelector('body[data-state=ready] #video');
    assert.equal(await p.evaluate(()=>sample.opts.video.height.max),1440);
    assert.equal(await p.evaluate(()=>sample.opts.audio),false);
    assert.equal(await p.evaluate(()=>sample.opts.windowAudio),'exclude');
    assert.equal(await p.evaluate(()=>sample.opts.systemAudio),'exclude');
    assert.equal(await p.evaluate(()=>sample.audio.readyState),'ended');
    await p.click('#end');
    assert.equal(await p.evaluate(()=>sample.track.readyState),'ended');
    await p.setViewportSize({width:960,height:700});
    await p.click('#unfold');await p.click('#tabPeople');
    await p.keyboard.press('Control+k');await p.fill('#find','Новая комната');
    await p.click('#results [data-op=room]');await p.waitForSelector('#channel');
    assert.deepEqual(errors,[]);
    console.log('Navigation, assets, recipient confirmation, source checks and preview cleanup OK');
  }finally{await browser.close();}
}
run().catch(e=>{console.error(e.message.replace(/http\S+/g,'[local]'));process.exitCode=1;}).finally(()=>host.kill());
