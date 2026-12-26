// Run after Fixtures.ps1. The test host is restricted to the dedicated, generated window.
const {chromium}=require('playwright-core');
const {spawn}=require('node:child_process');
const path=require('node:path');
const assert=require('node:assert/strict');
const root=path.resolve(__dirname,'../test-output');
const probe=spawn(path.join(root,'SourceProbe.exe'),[],{windowsHide:true});
const host=spawn(path.join(root,'2.1.0/FrameRoom.exe'),[],{
  windowsHide:true,env:{...process.env,FR_GALLERY_TEST_PID:String(probe.pid),FR_TEST_FEED:path.join(root,'2.2.0')},stdio:['ignore','pipe','ignore']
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
      navigator.mediaDevices.getDisplayMedia=()=>{throw new Error('browser picker')};
    });
    await p.goto(url);
    const click=id=>p.click('#'+id);
    const legacy=process.env.FR_TEST_WIN10==='1';
    const saveSetting=async(id,on)=>{
      await p.waitForSelector('#'+id+':enabled');
      await p.setChecked('#'+id,on);await p.waitForSelector('#'+id+':enabled');
      assert.equal(await p.evaluate(()=>localStorage.getItem('frameroom.showCaptureBorder.v1')),String(on));
    };
    await click('prefsBtn');await saveSetting('showCaptureBorder',true);
    await p.reload();await click('prefsBtn');await p.waitForSelector('#showCaptureBorder:enabled');assert(await p.isChecked('#showCaptureBorder'));
    await saveSetting('showCaptureBorder',false);
    await p.keyboard.press('Escape');
    await click('tabPeople');await p.fill('#nick','Тест');await click('createUser');
    await p.waitForSelector('#meName:has-text("Тест")');await click('tabCast');await click('showDisplay');await click('whoNext');
    const card=p.locator('#sourceCards button');
    await p.waitForSelector('.card-shot img');
    assert.equal(await card.count(),1);
    assert.equal(await p.isVisible('#primary'),false);
    assert(await p.evaluate(()=>document.querySelector('.card-shot img').naturalWidth>0));
    assert(await p.evaluate(async()=>{
      const list=await fetch('./video-list',{method:'POST',headers:{'X-Frame-Video':'window'}}).then(r=>r.json());
      const item=list.items[0];
      if(!item?.continuity||list.items.length!==1)return false;
      const fresh=await FrameSources.restore('window',item.continuity);
      return fresh?.restoredMode==='window'&&fresh.window===item.window&&fresh.id!==item.id&&
        !await FrameSources.restore('window','0'.repeat(64));
    }),'only the same native window can obtain a fresh ticket');
    await p.fill('#sourceSearch','nothing here');assert(await p.isVisible('#sourceEmpty'));await p.fill('#sourceSearch','test');
    await click('refreshSources');await p.waitForSelector('.card-shot img');
    await p.uncheck('#autoWindow');
    await card.first().click();
    await p.waitForSelector('body[data-state=ready] #primary:enabled');

    const red=await p.evaluate(()=>{
      const v=document.querySelector('#video'),ctx=document.createElement('canvas').getContext('2d');
      ctx.drawImage(v,0,0,300,150);return [...ctx.getImageData(120,110,1,1).data];
    });
    assert(red[0]>140);
    await p.selectOption('#quickQuality','720-30');
    await p.waitForFunction(()=>!document.getElementById('primary').disabled);
    await p.evaluate(()=>{
      const original=FrameMedia.Publisher.prototype.publish;
      FrameMedia.Publisher.prototype.publish=function(...args){window.publisher=this;return original.apply(this,args);};
    });
    await click('primary');await p.waitForSelector('body[data-state=live]');
    await click('adjust');
    for(const on of [true,false]){
       await saveSetting("qualityCaptureBorder",on);
       const note=await p.textContent('#qualityCaptureBorderNote');
       console.log(legacy?'Compatibility':'Windows 11',note);
       assert(!/недоступен|Проверяем|Применяем/.test(note));
       assert(await p.evaluate(flag=>FrameSources.info(publisher.stream.getVideoTracks()[0]).border===flag,on));
    }
    await p.keyboard.press('Escape');
    const wait=fn=>p.waitForFunction(fn,null,{timeout:15000});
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
    console.log("Remote frame size",await p.evaluate(()=>[remoteVideo.videoWidth,remoteVideo.videoHeight]));
    await click('liveSwap');await p.waitForSelector('.card-shot img');
    assert(await p.evaluate(()=>publisher.stream.getTracks().every(t=>!t.enabled)));
    await p.keyboard.press('Escape');await p.waitForFunction(()=>publisher.stream.getVideoTracks()[0].enabled);
    await click('liveSwap');await p.uncheck('#switchWindow');await card.first().click();
    await p.waitForSelector('#shareSheet[open] #primary:enabled');
    assert(await p.evaluate(()=>publisher.stream.getTracks().every(t=>!t.enabled)));
    await click('primary');await wait(()=>document.body.dataset.state==='live'&&publisher.stream.getVideoTracks()[0].enabled);
    await p.evaluate(()=>viewer.disconnect());
    await click('panic');
    assert(await p.evaluate(()=>publisher.stream.getTracks().every(t=>!t.enabled)));
    await click('keepLive');await p.waitForFunction(()=>publisher.stream.getVideoTracks()[0].enabled);
    await click('panic');await click('finishLive');await p.waitForSelector('body[data-state=idle]');
    await click('tabCast');await click('showDisplay');await click('whoNext');await p.waitForSelector('.card-shot img');
    await p.uncheck('#autoWindow');await card.first().click();await p.waitForSelector('body[data-state=ready] #primary:enabled');
    probe.kill();await p.waitForSelector('body[data-state=idle]');
    assert.deepEqual(errors,[]);console.log('Native gallery, live guard, stop, capture ended OK');
  }finally{await browser.close();}
}
run().catch(e=>{console.error(e.stack.replace(/http\S+/g,'[local]'));process.exitCode=1;}).finally(()=>{probe.kill();host.kill()});
