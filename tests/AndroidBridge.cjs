// No external servers, actual ADB commands or hardware. Requires the TEST host.
const {chromium}=require(process.env.FR_PW||'playwright-core');
const {spawn,execFileSync}=require('node:child_process');
const path=require('node:path');
const fs=require('node:fs');
const assert=require('node:assert/strict');
const {once}=require('node:events');
const root=path.resolve(__dirname,'../test-output');
const media=fs.mkdtempSync(path.join(root,'bridge-'));
const save=(name,b)=>fs.writeFileSync(path.join(media,name),b);
const known=(...ids)=>save('adb_known_hosts.pb',Buffer.concat(ids.map(id=>
  Buffer.concat([Buffer.from([10,id.length+2,10,id.length]),Buffer.from(id)]))));
const host=spawn(path.join(root,'1.0.0/FrameRoom.exe'),[],{
  windowsHide:true,env:{...process.env,FR_ADB_TEST:'1',FR_AIR_TEST:'1',FR_TEST_MEDIA:media,FR_TEST_FEED:path.join(root,'1.0.1')},stdio:['ignore','pipe','inherit']
});
let browser;
async function run(){
  const sdk=process.argv[2]&&path.resolve(process.argv[2]);
  const bin=sdk&&path.join(sdk,'corretto/jdk17.0.21_1/bin');
  const lib=sdk&&path.join(sdk,'core-3.5.3.jar');
  if(sdk)execFileSync(path.join(bin,'javac.exe'),['-d',media,'-cp',lib,'android/src/Pair.java','tests/PhoneSender.java'],{windowsHide:true});
  const [buf]=await once(host.stdout,'data');
  const url=buf.toString().trim();
  browser=await chromium.launch({channel:'chrome',headless:true,args:['--mute-audio']});
  const page=await browser.newPage({viewport:{width:1440,height:960}});
  page.setDefaultTimeout(11000);
  const errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.route('https://**/*',r=>r.abort());
  await page.routeWebSocket('wss://**/*',s=>s.close());
  await page.goto(url);
  const click=id=>page.click('#'+id);
  const photo=async tag=>{
    if(process.env.FR_SHOTS)await page.locator('#phoneBox').screenshot({animations:'disabled',path:path.join(process.env.FR_SHOTS,tag+'.png')});
  };
  const samples=await page.evaluate(async()=>{
    const out=[];
    for(const [width,height] of [[360,640],[640,360]]){
      const c=new OffscreenCanvas(width,height),ctx=c.getContext('2d');
      ctx.fillStyle='#152117';ctx.fillRect(0,0,width,height);
      ctx.fillStyle='#bcfa6b';ctx.font='bold 36px Arial';ctx.textAlign='center';
      ctx.fillText('FrameRoom',width/2,height/2);
      ctx.font='18px Arial';ctx.fillText('Тест scrcpy',width/2,height/2+40);
      const enc=new VideoEncoder({output(chunk){
        const b=new Uint8Array(chunk.byteLength);chunk.copyTo(b);out.push(Array.from(b));
      },error:e=>{throw e;}});
      enc.configure({codec:'avc1.42001f',width,height,bitrate:2000000,framerate:30,latencyMode:'realtime',avc:{format:'annexb'}});
      const f=new VideoFrame(c,{timestamp:0});enc.encode(f,{keyFrame:true});f.close();
      await enc.flush();enc.close();
    }
    return out;
  });
  for(const [i,name] of ['portrait','landscape'].entries())save(name+'.h264',Buffer.from(samples[i]));
  await click('showPhone');await click('phoneDroid');
  await page.waitForSelector('#phoneAction:enabled');
  await page.click('[data-droid="cast"]');await page.waitForSelector('#castCheck:enabled');
  assert(await page.textContent('#castAdvice'));
  assert(await page.evaluate(()=>new Set([...document.querySelectorAll('[id]')].map(el=>el.id)).size===document.querySelectorAll('[id]').length));
  console.log('Windows:',await page.textContent('#castTitle'));await photo('miracast');
  await page.click('[data-droid="adb"]');
  const state=kind=>page.waitForSelector('#bridgeDiscovery[data-state="'+kind+'"]');
  await state('unpaired');
  await page.click('[data-air-height="1080"]');await page.click('[data-air-fps="60"]');
  await photo('wifi');
  await click('bridgeCodeStart');await photo('pairing');
  const local=await page.inputValue('#phoneNetwork');
  const octets=local.split('.');octets[3]=String(Number(octets[3])^2);
  const dest=octets.join('.');
  octets[3]=String(Number(octets[3])^4);
  const second=octets.join('.');
  const phone='adb-Xiaomi-Example',other='adb-Another-Example';
  const listing=(id,addr)=>id+'\t_adb-tls-connect._tcp\t'+addr+'\n';
  for(const ip of ['127.0.0.1','8.8.8.8',local,dest+' -x']){
    const result=await page.evaluate(async key=>(await (await fetch('./video-android',{method:'POST',headers:{'X-Frame-Video':key}})).json()).status,'pair-'+local+'-'+ip+':37551-000777');
    assert.equal(result,'invalid');
  }
  await page.fill('#bridgePairAddress',dest+':37551');await page.fill('#bridgePin','000777');
  known(phone);
  save('services.txt',listing(phone,dest+':39391')+listing(other,second+':32900')+
    listing(phone,'127.0.0.1:39991')+listing(phone,'8.8.8.8:40000')+listing(phone,local+':39512')+
    listing(phone,dest+':5555')+listing(phone,dest+':39000;')+phone+'\t_adb-tls-pairing._tcp\t'+dest+':37551\n');
  await click('bridgeLink');await page.waitForSelector('#bridgeResult:visible');
  assert.equal(await page.inputValue('#bridgePin'),'');
  assert.match(await page.textContent('#bridgeResult'),/Связано/);
  await state('found');
  assert.equal(await page.inputValue('#bridgeDevices'),dest+':39391');
  await page.click('#bridgeManual summary');
  await page.fill('#bridgeAddress',dest+':37551');assert(await page.isDisabled('#phoneAction'));
  await page.fill('#bridgeAddress',dest+':40500');assert(!await page.isDisabled('#phoneAction'));
  await page.click('#bridgeManual summary');
  assert(await page.isVisible('#bridgeForget'));
  await click('bridgeForget');await state('looking');await state('found');
  assert(!await page.isVisible('#bridgeForget'));
  await page.click('#bridgeManual summary');
  await page.fill('#bridgeAddress',dest);await click('bridgeFindPort');await state('found');
  assert(await page.isVisible('#bridgeForget'));
  assert(!await page.isVisible('#bridgeAddress'));
  assert(!await page.isDisabled('#phoneAction'));
  await click('phoneCancel');
  // A previously paired device can move to a different IP and port.
  const latest=second+':40620';
  save('services.txt',listing(phone,latest));save('expected.txt',latest);
  await click('showPhone');await state('found');
  assert.equal(await page.inputValue('#bridgeDevices'),latest);
  assert(!await page.isDisabled('#phoneAction'));
  assert(!fs.existsSync(path.join(media,'connected.txt')));
  assert(!(await page.evaluate(()=>JSON.stringify(localStorage))).includes(latest));
  assert(!(await page.textContent('#phoneBox')).includes(phone));
  if(process.env.FR_SHOTS)await page.locator('#phoneBox').screenshot({animations:'disabled',path:path.join(process.env.FR_SHOTS,'automatic.png'),mask:[page.locator('#bridgeNote')]});
  known(phone,other);save('services.txt',listing(other,dest+':32900')+listing(phone,latest));
  await click('bridgeRefresh');await state('found');
  assert.equal(await page.inputValue('#bridgeDevices'),'');
  assert(await page.isDisabled('#phoneAction'));
  await page.selectOption('#bridgeDevices',latest);
  assert(!await page.isDisabled('#phoneAction'));
  console.log('Automatic discovery after pairing and reopen, changed IP/port, isolation of unpaired and invalid services, manual fallback and multi-device selection OK');
  for(const wired of [false,true]){
    if(wired){
      await click('bridgeUsb');await photo('usb');
      assert(!await page.isVisible('#phoneNetwork'));
    }
    await click('phoneAction');
    try{await page.waitForFunction(()=>document.querySelector('#phoneVideo').videoWidth===360);}
    catch(e){console.log('state',await page.textContent('#phoneHint'));throw e;}
    await click('phoneInfo');
    await page.waitForFunction(()=>document.querySelector('#phoneVideo').videoWidth===640);
    assert.match(await page.textContent('#phoneAudio'),wired?/Отключён/:/48/);
    assert.equal(await page.getAttribute('body','data-state'),'idle');
    if(wired){await click('phoneCancel');break;}
    await page.waitForSelector('#phoneBox[data-phase=error]');
    assert.match(await page.textContent('#phoneHint'),/прерван/);
  }
  await click('showPhone');
  assert.equal(await page.inputValue('#bridgeAddress'),'');
  save('adb_known_hosts.pb',Buffer.from([10,129]));
  await click('bridgeWifi');await state('missing');
  assert(await page.isDisabled('#phoneAction'));
  known(phone);
  save('services.txt',listing(other,dest+':31000'));
  await click('bridgeRefresh');await state('looking');
  await click('bridgeUsb');assert(!await page.isDisabled('#phoneAction'));
  assert(!await page.isVisible('#bridgeDiscovery'));
  await click('bridgeWifi');
  const startQR=async()=>{
    const packet=page.waitForRequest(r=>r.url().endsWith('/video-android')&&r.headers()['x-frame-video']?.startsWith('pairqr-'));
    await click('bridgeQrStart');
    const parts=(await packet).headers()['x-frame-video'].split('-');
    assert(parts.length===5&&parts[3].length===10&&parts[4].length===16);
    assert(await page.isVisible('#bridgeQr'));
    assert(await page.isDisabled('#phoneAction'));
    return parts;
  };
  const previous=await startQR();
  await click('bridgeQrCancel');
  await page.waitForFunction(()=>document.querySelector('#bridgeQr').width===0);
  await page.waitForTimeout(500);
  const parts=await startQR();
  assert(parts[3]!==previous[3]&&parts[4]!==previous[4]);
  assert(!(await page.evaluate(()=>JSON.stringify(localStorage))).includes(parts[4]));
  if(sdk){
    const pixels=Buffer.from(await page.evaluate(()=>{
      const el=document.getElementById('bridgeQr');
      return Array.from(el.getContext('2d').getImageData(0,0,el.width,el.height).data.filter((v,i)=>i%4===0));
    }));
    const token=Buffer.from('WIFI:T:ADB;S:studio-'+parts[3]+';P:'+parts[4]+';;');
    const input=Buffer.concat([pixels,token].flatMap(data=>{const n=Buffer.alloc(4);n.writeUInt32BE(data.length);return [n,data];}));
    console.log(execFileSync(path.join(bin,'java.exe'),['-cp',media+';'+lib,'app.frameroom.mobile.PhoneSender','--adbqr'],{windowsHide:true,input}).toString().trim());
  }
  const qrService=id=>'studio-'+id+'\t_adb-tls-pairing._tcp\t'+dest+':37773\n';
  save('services.txt',qrService(previous[3]));
  await page.waitForTimeout(1100);
  assert(!fs.existsSync(path.join(media,'qr-paired.txt')));
  save('services.txt',qrService(parts[3])+listing(phone,dest+':39491'));
  await page.waitForSelector('#bridgeResult:visible');
  assert.match(await page.textContent('#bridgeResult'),/Связано по QR/);
  await state('found');
  assert.equal(await page.inputValue('#bridgeDevices'),dest+':39491');
  assert(await page.evaluate(()=>document.querySelector('#bridgeQr').width===0));
  assert(fs.existsSync(path.join(media,'qr-paired.txt')));
  assert.equal(fs.readFileSync(path.join(media,'connected.txt'),'utf8'),latest);
  console.log('Remember, forget, direct lookup, QR cancel, stale pairing rejection, QR completion and no automatic capture OK');
  await page.click('[data-droid="cast"]');
  await click('castShare');
  await page.waitForSelector('#who:modal,#signup:modal,#shareSheet:modal');
  assert.deepEqual(errors,[]);
  console.log('Android test bridge: LAN checks, pairing, private Wi-Fi/USB 1080p60, H.264 rotation, audio/silent, disconnect and window handoff OK');
}
run().catch(e=>{console.error(e);process.exitCode=1;}).finally(async()=>{await browser?.close();host.kill();});
