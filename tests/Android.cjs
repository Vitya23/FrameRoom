// Run only on the developer's own private network with FR_AIR_TEST enabled.
// Test host blocks external web traffic. Android client connects only to this PC.
const {chromium}=require(process.env.FR_PW||'playwright-core');
const {spawn,execFileSync}=require('node:child_process');
const path=require('node:path');
const assert=require('node:assert/strict');
const {once}=require('node:events');
const sdk=path.resolve(process.argv[2]);
const bin=path.join(sdk,'corretto/jdk17.0.21_1/bin');
const root=path.resolve(__dirname,'../test-output');
const lib=path.join(sdk,'core-3.5.3.jar');
execFileSync(path.join(bin,'javac.exe'),['-d',root,'-cp',lib,'android/src/Pair.java','tests/PhoneSender.java'],{windowsHide:true});
const host=spawn(path.join(root,'1.0.0/FrameRoom.exe'),[],{
  windowsHide:true,env:{...process.env,FR_AIR_TEST:'1',FR_TEST_FEED:path.join(root,'1.0.1')},stdio:['ignore','pipe','inherit']
});
let client,browser;
async function run(){
  const [buf]=await once(host.stdout,'data');
  const url=buf.toString().trim();
  browser=await chromium.launch({channel:'chrome',headless:true,args:['--mute-audio']});
  const page=await browser.newPage({viewport:{width:1440,height:900}});
  page.setDefaultTimeout(12000);
  const errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.route('https://**/*',r=>r.abort());
  await page.routeWebSocket('wss://**/*',s=>s.close());
  await page.goto(url);
  const click=id=>page.click('#'+id);
  const photo=async tag=>{
    if(process.env.FR_SHOTS)await page.locator('#phoneBox').screenshot({animations:'disabled',
      path:path.join(process.env.FR_SHOTS,tag+'.png'),mask:[page.locator('#phoneQR'),page.locator('#phoneCode')]});
  };
  await click('showPhone');await page.waitForSelector('#phoneAction:enabled');
  await photo('iphone');
  await click('phoneDroid');await page.waitForSelector('#phoneAction:enabled');
  await page.waitForSelector('#castCheck:enabled',{state:'attached'});
  await page.click('[data-air-height="1080"]');await page.click('[data-air-fps="30"]');
  await photo('android');
  await click('phoneAction');
  try{await page.waitForSelector('#phoneQR:visible');}
  catch(e){console.error(await page.textContent('#phoneHint'));throw e;}
  await photo('scan');
  const samples=await page.evaluate(async()=>{
    function pack(bytes){
      let v='';for(const b of bytes)v+=String.fromCharCode(b);
      return btoa(v);
    }
    const el=document.getElementById('phoneQR');
    const rgba=el.getContext('2d').getImageData(0,0,el.width,el.height).data;
    const data=[pack(rgba.filter((v,i)=>i%4===0))];
    for(const [width,height] of [[360,640],[640,360]]){
      const c=new OffscreenCanvas(width,height),ctx=c.getContext('2d');
      ctx.fillStyle='#14221a';ctx.fillRect(0,0,width,height);
      ctx.fillStyle='#bcfa6b';ctx.font='bold 34px Arial';ctx.textAlign='center';
      ctx.fillText('FrameRoom',width/2,height/2);
      ctx.font='16px Arial';ctx.fillStyle='#eeeeee';ctx.fillText('Тест Android',width/2,height/2+38);
      const enc=new VideoEncoder({output(chunk){
        const b=new Uint8Array(chunk.byteLength);chunk.copyTo(b);data.push(pack(b));
      },error:e=>{throw e;}});
      enc.configure({codec:'avc1.42001f',width,height,bitrate:2000000,framerate:30,latencyMode:'realtime',avc:{format:'annexb'}});
      const f=new VideoFrame(c,{timestamp:0});enc.encode(f,{keyFrame:true});f.close();
      await enc.flush();enc.close();
    }
    return data;
  });
  assert.equal(samples.length,3);
  client=spawn(path.join(bin,'java.exe'),['-cp',root+';'+lib,'app.frameroom.mobile.PhoneSender'],{
    windowsHide:true,stdio:['pipe','pipe','inherit']
  });
  const result=once(client,'exit');
  client.stdout.on('data',s=>console.log(s.toString().trim()));
  for(const sample of samples){
    const bytes=Buffer.from(sample,'base64');const len=Buffer.alloc(4);len.writeUInt32BE(bytes.length);
    client.stdin.write(len);client.stdin.write(bytes);
  }
  client.stdin.end();
  await page.waitForFunction(()=>document.querySelector('#phoneVideo').videoWidth===360);
  assert(await page.evaluate(()=>document.querySelector('#phoneQR').width===0));
  await click('phoneInfo');
  await page.waitForFunction(()=>document.querySelector('#phoneVideo').videoWidth===640&&document.querySelector('#phoneSize').textContent.includes('FPS'));
  assert((await page.textContent('#phoneAudio')).includes('48'));
  assert.equal(await page.getAttribute('body','data-state'),'idle');
  await photo('phone-stats');
  await page.waitForSelector('#phoneBox[data-phase=off]');
  assert.equal((await result)[0],0);
  assert.deepEqual(errors,[]);
  console.log('Android QR, TLS, 1080p30 request, portrait/landscape, FPS, PCM, private playback and teardown OK');
}
run().catch(e=>{console.error(e);process.exitCode=1;}).finally(async()=>{client?.kill();await browser?.close();host.kill();});
