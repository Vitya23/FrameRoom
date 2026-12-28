'use strict';
// Run node tests/PushDesktop.cjs after building Windows, or set FR_PUSH_WEBVIEW2
// to the local Microsoft.Web.WebView2.Core.dll. No network, devices or profiles.
const assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os');
const vm=require('node:vm'),path=require('node:path'),{execFileSync}=require('node:child_process');
const root=path.resolve(__dirname,'..');
const home='http://127.0.0.1:57861/test/';
function fixture(source,href=home,frame=false){
 const listeners={},posted=[],timers=new Map();
 const on=(name,fn)=>{listeners[name]=fn;};
 const port={addEventListener:on,postMessage:s=>posted.push(s)};
 const w={chrome:{webview:port},crypto:require('node:crypto').webcrypto,location:{href},addEventListener:on,
   setTimeout:(fn,ms)=>{timers.set(fn,ms);return fn;},clearTimeout:fn=>timers.delete(fn)};
 w.window=w;w.top=frame?{}:w;
 vm.runInNewContext(source,w);
 return {w,timers,posted,listeners};
}
async function check(source){
 assert.equal(fixture(source,'https://elsewhere.invalid').w.FramePush,undefined);
 assert.equal(fixture(source,home,true).w.FramePush,undefined);
 const {w,timers,posted,listeners}=fixture(source);
 const bridge=w.FramePush;
 assert(Object.isFrozen(bridge));assert.equal(bridge.endpoint,'https://frameroom.invalid');
 const reply=(wire,result)=>listeners.message({data:wire.slice(0,41)+result});
 const call={op:'send',kind:'call',until:Date.now()+32000};
 const message={op:'send',kind:'message',until:Date.now()+86400000};
 for(const [req,budget] of [[call,14000],[message,22000],[{op:'status'},9000],[{op:'cancel'},12000]]){
  const pending=bridge.request(req);
  assert.deepEqual([...timers.values()],[budget]);
  reply(posted.shift(),'pending');assert.equal((await pending).state,'pending');
 }
 for(const [code,retryable] of [['http307',false],['http401',false],['http403',false],['http409',false],
   ['http408',true],['http429',true],['http503',true],['dns',true],['tls',false],['network',true],['invalid',false]]){
  const pending=bridge.request(call);reply(posted.shift(),code);
  const result=await pending;
  assert(!result.ok);assert.equal(result.error,code);assert.equal(result.retryable,retryable);
 }
 const bad=bridge.request(call);reply(posted.shift(),'private query or exception');
 assert.equal((await bad).error,'relay');
 const pending=bridge.request({...call,until:Date.now()+1000});
 assert([...timers.values()][0]<=3000);
 const stale=posted.shift();[...timers.keys()][0]();assert.equal((await pending).error,'timeout');
 const messages=Array.from({length:6},()=>bridge.request(message));
 assert.equal((await bridge.request(message)).error,'busy');
 const ring=bridge.request(call),cancel=bridge.request({op:'cancel'});
 reply(stale,'ack');assert.equal(timers.size,8);
 reply(posted[7],'missing');reply(posted[6],'pending');
 assert.equal((await ring).state,'pending');assert.equal((await cancel).state,'missing');
 listeners.pagehide();
 assert((await Promise.all(messages)).every(r=>r.error==='cancelled'&&!r.retryable));
 assert.equal(timers.size,0);
 console.log('PASS WebView2 request deadlines, retry policy, priority for calls, stale reply and navigation');
}
async function run(){
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'frameroom-push-'));
 const library='Microsoft.Web.WebView2.Core.dll',dll=path.join(dir,library);
 const exe=path.join(dir,'PushDesktop.exe'),shim=path.join(dir,'bridge.js');
 const compiler=path.join(process.env.WINDIR,'Microsoft.NET','Framework64','v4.0.30319','csc.exe');
 const run=(program,args)=>execFileSync(program,args,{cwd:root,windowsHide:true,stdio:'inherit',timeout:35000});
 try{
  fs.copyFileSync(process.env.FR_PUSH_WEBVIEW2||path.join(root,'dist','desktop','native',library),dll);
  run(compiler,['/nologo','/optimize+','/warnaserror+','/platform:x64','/r:System.Net.Http.dll','/r:System.Web.Extensions.dll',
   '/r:'+dll,'/out:'+exe,path.join(root,'src','PushBridge.cs'),path.join(__dirname,'PushDesktop.cs')]);
  run(exe,[shim]);await check(fs.readFileSync(shim,'utf8'));
 }finally{
  for(const file of [exe,shim,dll])if(fs.existsSync(file))fs.unlinkSync(file);
  fs.rmdirSync(dir);
 }
}
run().catch(e=>{console.error(e);process.exitCode=1;});
