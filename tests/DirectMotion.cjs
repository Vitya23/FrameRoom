// Offline 1440p game-like stress test. Optionally compare an earlier checked-out
// room-media.js via FR_OLD_MEDIA. No desktop capture, real contacts or STUN.
const {chromium}=require(process.env.FR_PW||'playwright-core');
const assert=require('node:assert/strict');
const path=require('node:path');
async function run(){
  const browser=await chromium.launch({
    ...(process.env.FR_CHROME?{executablePath:process.env.FR_CHROME}:{channel:'chrome'}),
    headless:true,args:['--mute-audio','--autoplay-policy=no-user-gesture-required','--disable-background-networking']
  });
  try{
    const p=await browser.newPage(),errors=[];
    p.on('pageerror',e=>errors.push(e.message));
    const site='http://127.0.0.1:57862/';
    const file=name=>path.join(__dirname,'../app/stream',name);
    await p.route('**/*',r=>r.request().url()===site?
      r.fulfill({contentType:'text/html',body:'<!doctype html><div id="watchMedia"></div>'}):
      r.request().url().startsWith(site+'stream/watch.css')?r.fulfill({path:file('watch.css')}):r.abort());
    await p.goto(site);
    if(process.env.FR_OLD_MEDIA){
      await p.addScriptTag({path:process.env.FR_OLD_MEDIA});
      await p.evaluate(()=>{window.legacy=FrameMedia;});
    }
    await p.addScriptTag({path:file('room-media.js')});
    await p.addScriptTag({path:file('watch.js')});
    await p.evaluate(()=>{
      const canvas=document.createElement('canvas');canvas.width=2560;canvas.height=1440;
      const ctx=canvas.getContext('2d',{alpha:false});
      const tile=document.createElement('canvas');tile.width=640;tile.height=360;
      const g=tile.getContext('2d'),im=g.createImageData(640,360);
      let seed=4711;
      for(let i=0;i<im.data.length;i+=4){
        seed=(Math.imul(seed,1664525)+1013904223)>>>0;
        im.data[i]=seed>>>24;im.data[i+1]=(seed>>>16)&255;im.data[i+2]=(seed>>>8)&255;im.data[i+3]=255;
      }
      g.putImageData(im,0,0);
      window.stream=canvas.captureStream(60);
      window.paint=setInterval(()=>{
        const t=performance.now();
        for(let j=0;j<3;j++){
          const x=Math.floor(t*(.26+j*.105))%2560;
          ctx.drawImage(tile,0,j*120,640,120,x,j*480,2560,480);
          ctx.drawImage(tile,0,j*120,640,120,x-2560,j*480,2560,480);
        }
      },16);
      window.hud=id=>document.getElementById('roomWatch').shadowRoot.getElementById(id);
      window.sample=async()=>{
        const [src,rx]=await Promise.all([sender.getStats(),player.connections.get('host').viewer.pc.getStats()]);
        const input=[...rx.values()].find(r=>r.type==='inbound-rtp'&&r.kind==='video');
        const video=src.guest.find(r=>r.type==='outbound-rtp'&&r.kind==='video');
        const capture=src.guest.find(r=>r.type==='media-source'&&r.kind==='video');
        return {input,video,capture,codec:rx.get(input.codecId)?.mimeType};
      };
    });
    const modes=process.env.FR_OLD_MEDIA?['old','viewer','publisher','both']:['both'];
    if(process.env.FR_FALLBACK==='1')modes.push('fallback');
    for(const mode of modes){
      const cap=Number(process.env.FR_CAP||22e6);
      await p.evaluate(async({mode,cap})=>{
        if(mode==='fallback')RTCRtpTransceiver.prototype.setCodecPreferences=()=>{
          throw new DOMException('Test unavailable preference','NotSupportedError');
        };
        const hostApi=['old','viewer'].includes(mode)?window.legacy:FrameMedia;
        const guestApi=['old','publisher'].includes(mode)?window.legacy:FrameMedia;
        const s=window.sender=new hostApi.Publisher();
        await s.publish(stream,{adaptive:false,media:{video:{maxBitrate:cap,maxFramerate:60,scaleResolutionDownBy:1}}});
        const configuration={iceServers:[]};
        const viewer=window.player=new guestApi.Viewer('host',{configuration,send:m=>{
          setTimeout(()=>s.connections.get('guest')?.publisher.signal(m),0);return true;
        }});
        await openRoomPlayer({receiver:viewer,fast:true,title:'Motion',paused:false});
        await s.admit('guest',{configuration,send:m=>{setTimeout(()=>viewer.signal(m),0);return true;}});
      },{mode,cap});
      await p.waitForFunction(()=>hud('film').videoWidth===2560&&!hud('film').paused,null,{timeout:15000});
      const report=await p.evaluate(async()=>{
        const wait=ms=>new Promise(r=>setTimeout(r,ms)),out=[];
        await wait(1200);
        let prev=await sample();
        for(let i=0;i<2;i++){
          await wait(3300);
          const s=await sample(),seconds=(s.input.timestamp-prev.input.timestamp)/1000;
          const rate=k=>+((s.input[k]-prev.input[k])/seconds).toFixed(1);
          out.push({codec:s.codec,source:s.capture?.framesPerSecond,sent:+((s.video.framesEncoded-prev.video.framesEncoded)/seconds).toFixed(1),
            received:rate('framesReceived'),decoded:rate('framesDecoded'),dropped:rate('framesDropped'),
            mbps:+(rate('bytesReceived')*8/1e6).toFixed(2),hud:hud('watchFps').textContent});
          prev=s;
        }
        const tx=sender.connections.get('guest').publisher.pc.getSenders()[0];
        const answer={out,title:hud('resolution').title,enc:tx.getParameters().encodings[0],hint:tx.track.contentHint};
        hud('localPause').click();
        answer.paused=hud('watchFps').textContent===''&&!hud('resolution').title;
        hideRoomPlayer();await sender.disconnect();
        return answer;
      });
      console.log(mode,JSON.stringify(report.out));
      assert(report.out.some(m=>m.decoded>0));
      assert.match(report.title,/Получено .+ кадр\/с[\s\S]*Битрейт .+ Мбит\/с[\s\S]*Кодек /);
      assert.match(report.title,/Минимум за 30 с[\s\S]*Приём \d+ → декодировано \d+ → на экране \d+ FPS/);
      assert(report.paused);
      assert.equal(report.enc.maxFramerate,60);
      assert.equal(report.enc.maxBitrate,cap);
      assert.equal(report.enc.scaleResolutionDownBy??1,1);
      if(['publisher','both','fallback'].includes(mode))assert.equal(report.hint,'motion');
    }
    await p.evaluate(()=>{clearInterval(paint);stream.getTracks().forEach(t=>t.stop());});
    assert.deepEqual(errors,[]);
  }finally{await browser.close();}
}
run().catch(e=>{console.error(e.stack);process.exitCode=1;});
