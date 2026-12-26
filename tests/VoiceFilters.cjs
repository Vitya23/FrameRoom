// node tests/VoiceFilters.cjs (FR_PW / FR_CHROME optional).
// Real Chromium audio constraints, synthetic input only. No RTC peer,
// signalling, physical devices or persistent browser profile.
'use strict';
const assert=require('node:assert/strict');
const http=require('node:http');
const fs=require('node:fs');
const {chromium}=require(process.env.FR_PW||'playwright-core');

// Run inside a fresh document twice, sharing only this test's localStorage.
async function exercise(reloaded){
 const keys={noise:'noiseSuppression',echo:'echoCancellation',agc:'autoGainControl'};
 const defaults={noise:true,echo:true,agc:true};
 const saved={noise:false,echo:true,agc:false};
 const expected={...(reloaded?saved:defaults)};
 const inputs=[],published=[],failures=[];
 let phase=reloaded?'restored preferences':'first enable';
 const check=(ok,reason)=>{if(!ok)failures.push(phase+' / '+reason);};
 const live=t=>t.readyState==='live';
 // Observe the real getUserMedia result, including any device re-opened
 // during configure(). The worklet output does not expose input filters.
 const devices=navigator.mediaDevices;
 const open=devices.getUserMedia.bind(devices);
 devices.getUserMedia=async options=>{
  if(!options?.audio||options.video)throw Error('Expected audio only');
  const stream=await open(options);
  inputs.push(...stream.getAudioTracks());
  return stream;
 };
 const engine=new FrameVoiceAudio({
  error:()=>check(false,'audio engine error'),
  track:t=>published.push(t)
 });
 const verifySettings=()=>{
  for(const key of Object.keys(keys))check(engine.settings[key]===expected[key],key+' preference');
 };
 async function verifyInput(){
  verifySettings();
  // Some devices finish applying constraints shortly after the promise
  // resolves. Poll settings, never use getConstraints() as proof of success.
  const deadline=performance.now()+1500;
  let values;
  do{
   const active=inputs.filter(live);
   values=active.length===1?active[0].getSettings():null;
   if(values&&Object.entries(keys).every(([key,field])=>values[field]===expected[key]))break;
   await new Promise(resolve=>setTimeout(resolve,40));
  }while(performance.now()<deadline);
  check(!!values,'expected exactly one live input');
  for(const [key,field] of Object.entries(keys)){
   const actual=values?.[field];
   check(actual===expected[key],field+' expected '+expected[key]+', got '+(typeof actual==='boolean'?actual:'unavailable'));
  }
  check(engine.mic&&live(engine.mic)&&engine.mic===published.at(-1),'sender track unavailable');
  check(!inputs.includes(engine.mic),'raw input exposed as sender');
 }
 async function configure(patch,label){
  phase=label;
  const sender=engine.mic,trackChanges=published.length;
  Object.assign(expected,patch);
  check(await engine.configure(patch),'configure failed');
  check(sender===engine.mic&&published.length===trackChanges,'sender replaced during filter change');
  await verifyInput();
 }
 function stopped(){
  check(!engine.mic&&published.at(-1)===null,'sender still attached');
  check(inputs.every(t=>!live(t)),'input still live');
  check(published.every(t=>!t||!live(t)),'output still live');
 }
 try{
  verifySettings();
  check(!engine.mic&&!inputs.length,'input opened without enable');
  if(!await engine.enable(true))throw Error('Synthetic input failed to open');
  await verifyInput();
  if(!reloaded){
   for(const key of Object.keys(keys))await configure({[key]:false},key+' off');
   for(const key of Object.keys(keys).reverse())await configure({[key]:true},key+' on');
   await configure({noise:false,ptt:true},'filter change while push-to-talk is released');
   check(!engine.mic.enabled,'push-to-talk opened the sender');
   await configure({agc:false},'gain change with push-to-talk');
   check(!engine.mic.enabled,'push-to-talk did not stay closed');
   await configure({...saved,ptt:false},'mixed preferences');
   check(engine.mic.enabled,'sender did not reopen');
   phase='mute';
   check(await engine.enable(false),'mute failed');stopped();
   phase='unmute';
   check(await engine.enable(true),'unmute failed');await verifyInput();
  }else{
   await configure(defaults,'all on after reload');
  }
  phase='close';engine.close();stopped();
  return failures;
 }finally{
  engine.close();
  for(const track of [...inputs,...published])track?.stop();
 }
}

async function run(){
 const moduleBytes=fs.readFileSync(require.resolve('../app/stream/voice-audio.js'));
 const flags=['--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream','--mute-audio'];
 const browser=await chromium.launch({
  ...(process.env.FR_CHROME?{executablePath:process.env.FR_CHROME}:{channel:'chrome'}),
  headless:true,args:[...flags,'--enable-automation','--autoplay-policy=no-user-gesture-required','--disable-background-networking',
   '--disable-component-update','--disable-sync','--host-resolver-rules=MAP * ~NOTFOUND,EXCLUDE 127.0.0.1']
 });
 // AudioWorklet loads its own module outside the page request interceptor.
 const server=http.createServer((req,res)=>{
  if(req.method!=='GET'||req.url!=='/stream/voice-audio.js')return res.writeHead(404).end();
  res.writeHead(200,{'Content-Type':'text/javascript','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});
  res.end(moduleBytes);
 });
 try{
  // Fail before opening the page if the browser ignored the test launch
  // options. Do not log the command line or any device identifiers.
  const cdp=await browser.newBrowserCDPSession();
  const args=(await cdp.send('Browser.getBrowserCommandLine')).arguments;
  assert(flags.every(flag=>args.includes(flag)),'Synthetic media switches required');
  await cdp.detach();
  await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});
  const site='http://127.0.0.1:'+server.address().port;
  const context=await browser.newContext({serviceWorkers:'block'});
  await context.routeWebSocket('**/*',socket=>socket.close());
  await context.route('**/*',route=>{
   const request=route.request(),url=request.url();
   if(request.method()!=='GET')return route.abort();
   if(url===site+'/stream/voice-audio.js')return route.continue();
   if(url===site+'/')return route.fulfill({contentType:'text/html',
    headers:{'Content-Security-Policy':"default-src 'none'; script-src 'self'; worker-src 'self'; connect-src 'self'",
     'Permissions-Policy':'camera=(), display-capture=(), microphone=(self)'},
    body:'<!doctype html><script src="/stream/voice-audio.js"></script>'});
   return route.abort();
  });
  const page=await context.newPage();
  await page.goto(site+'/');
  const failures=await page.evaluate(exercise,false);
  await page.reload();
  failures.push(...await page.evaluate(exercise,true));
  assert.equal(failures.length,0,failures.join('\n'));
  console.log('Voice filters OK: synthetic input settings, live NS/AEC/AGC changes, mute, reload and teardown');
 }finally{
  server.close();await browser.close();
 }
}
run().catch(error=>{console.error(error.message);process.exitCode=1;});
