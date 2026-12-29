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
async function history(source){
 const {w,timers,posted,listeners}=fixture(source);
 const {request}=w.FramePush;
 const target='1'.repeat(64),grant='2'.repeat(64),id='3'.repeat(32);
 const grantHash=require('node:crypto').createHash('sha256').update(grant).digest('hex');
 const pull={op:'desktopPull',target,grant},ack={op:'desktopAck',target,grant,ids:[id]};
 const item={id,grantHash,kind:'message',body:'A'.repeat(24576),until:Date.now()+60000};
 const reply=(wire,state)=>listeners.message({data:wire.slice(0,41)+state});
 for(const event of [{...pull,owner:grant},{...pull,extra:true},{...pull,grant:'x'.repeat(64)},
  {...ack,ids:[]},{...ack,ids:[id,id]},{...ack,ids:[id,'0']},{...ack,id},{op:'pull',owner:grant}]){
  assert.equal((await request(event)).error,'invalid');
 }
 assert.equal(posted.length,0);
 const page=request(pull);
 assert.deepEqual([...timers.values()],[17000]);
 assert.equal((await request(pull)).error,'busy');
 const wire=posted.shift();assert.deepEqual(JSON.parse(wire.slice(41)),pull);
 reply(wire,JSON.stringify({ok:true,items:[item]}));
 const result=await page;
 assert(result.ok&&result.items.length===1&&result.items[0].body===item.body);
 assert.equal(posted.length,0,'reading must not delete history');
 for(const invalid of ['ack','pending','{}','{"ok":true,"items":{},"private":1}',
  JSON.stringify({ok:true,items:Array(17).fill({})}),JSON.stringify({ok:true,items:['A'.repeat(409600)]})]){
  const p=request(pull);
  reply(posted.shift(),invalid);
  assert.equal((await p).error,'relay');
 }
 const wrong=request(ack);reply(posted.shift(),'pending');
 assert.equal((await wrong).error,'relay');
 const commit=request(ack);
 assert.deepEqual([...timers.values()],[12000]);
 assert.equal((await request(ack)).error,'busy');
 const ackWire=posted.shift();assert.deepEqual(JSON.parse(ackWire.slice(41)),ack);
 reply(ackWire,'ack');assert.equal((await commit).state,'ack');
 const ongoing=request(pull);
 const messages=Array.from({length:5},()=>request({op:'send',kind:'message',until:Date.now()+60000}));
 assert.equal((await request(ack)).error,'busy');
 const ring=request({op:'send',kind:'call',until:Date.now()+30000});
 const stop=request({op:'cancel'});
 assert.equal(timers.size,8);
 reply(posted[6],'pending');reply(posted[7],'missing');
 assert((await ring).ok&&(await stop).ok);
 listeners.pagehide();
 reply(posted[0],JSON.stringify({ok:true,items:[item]}));
 assert.equal((await ongoing).error,'cancelled');
 assert((await Promise.all(messages)).every(r=>r.error==='cancelled'));
 assert.equal(timers.size,0);
 console.log('PASS paired desktop pull and explicit ACK, bounded concurrency, no owner, reserved call slots and navigation cleanup');
}
async function media(source){
 const {w,timers,posted,listeners}=fixture(source);
 const {request}=w.FramePush;
 const target='1'.repeat(64),grant='2'.repeat(64),id='3'.repeat(32),secret='4'.repeat(64);
 const readers=['5'.repeat(64),'6'.repeat(64),'7'.repeat(64)],until=Date.now()+72*3600000;
 const start={op:'mediaStart',target,grant,id,secret,readers,until,size:8388608,kind:'file'};
 const resume={...start,resume:true},progress={ok:true,state:'pending',level:1,next:0};
 const body='A'.repeat(699088),put={op:'mediaPut',id,secret,index:15,body};
 const get={op:'mediaGet',id,secret,index:0},ack={op:'mediaAck',id,secret};
 const reply=(wire,text)=>listeners.message({data:wire.slice(0,41)+text});
 for(const bad of [{...start,resume:false},{...start,resume:1},{...start,resume:'true'},{...start,resume:null},
  {...resume,extra:true},{...get,resume:true},{...start,owner:grant},{...start,readers:[]},{...start,readers:[grant,grant]},
  {...start,readers:[...readers,grant]},{...start,readers:['x']},{...start,grant:'*'},{...start,kind:'call'},
  {...start,size:0},{...start,size:8388609},{...start,size:1.5},{...start,until:until+3600000},
  {...get,index:-1},{...get,index:16},{...get,index:1.5},{...get,index:'0'},{...get,secret:0},
  {...ack,id:'bad'},{...ack,target},{...put,body:body+'AAAA'},{...put,body:'A'.repeat(38)},
  {...put,body:'A'.repeat(41)},{...put,body:'A'.repeat(38)+'B'},{...put,body:'A'.repeat(41)+'D'},
  {...put,body:'A'.repeat(39)+'='},{...put,body:'A'.repeat(704*1024)},
  {op:'send',kind:'message',until,body:'A'.repeat(26624)}])assert.equal((await request(bad)).error,'invalid');
 assert.equal((await request({...start,until:Date.now()-1})).error,'expired');
 assert.equal(posted.length,0);
 const limited={ok:true,state:'limited',level:4};
 for(const [event,response,ms] of [
  [start,{ok:true,state:'ready',level:2},22000],[{...start,kind:'voice',size:1,readers:[grant]},limited,22000],
  [resume,progress,22000],[resume,{...progress,next:15},22000],[resume,{ok:true,state:'pending',level:0},22000],
  [put,{ok:true,state:'pending'},37000],[{...put,body:'A'.repeat(39)},limited,37000],
  [get,{ok:true,body},37000],[get,limited,37000],[ack,{ok:true,state:'ack'},12000]]){
  const p=request(event);assert.deepEqual([...timers.values()],[ms]);
  const wire=posted.shift();assert.deepEqual(JSON.parse(wire.slice(41)),event);
  reply(wire,JSON.stringify(response));
  assert.deepEqual({...await p},response);
 }
 for(const [req,invalid] of [[start,{ok:true,state:'ready'}],[start,{...limited,level:5}],
   [resume,{...progress,next:-1}],[resume,{...progress,next:16}],[resume,{...progress,next:1.5}],
   [resume,{...progress,next:'1'}],[resume,{...progress,next:null}],[resume,{...progress,extra:true}],
   [resume,{ok:true,state:'pending',next:1}],[resume,{...progress,state:'ready'}],
   [resume,{...progress,state:'ack'}],[resume,{...limited,next:0}],[put,progress],
   [put,{ok:true,state:'ready',level:0}],[get,{ok:true,body:body+'AAAA'}],[get,{ok:true,body,secret}],
   [get,{ok:false,body}],[get,{...limited,level:3}],[ack,{ok:true,state:'ready'}],[ack,'ack']]){
  const p=request(req);
  reply(posted.shift(),typeof invalid==='string'?invalid:JSON.stringify(invalid));
  assert.equal((await p).error,'relay');
 }
 const card='A'.repeat(65536),revision=Date.now()*2;
 for(const op of ['profileHead','profileGet','profilePut']){
  const packet=op==='profilePut'?{op,target,grant,revision,body:card}:{op,target,grant};
  const pending=request(packet);
  reply(posted.shift(),JSON.stringify(op==='profileGet'?{ok:true,revision,body:card}:{ok:true,revision}));
  assert.equal((await pending).revision,revision);
  assert.equal((await request({...packet,owner:grant})).error,'invalid');
 }
 const parts=Array.from({length:6},()=>request(get));
 assert.equal((await request(put)).error,'busy');
 const call=request({op:'send',kind:'call',until:Date.now()+30000}),cancel=request({op:'cancel'});
 assert.equal(timers.size,8);
 reply(posted[6],'pending');reply(posted[7],'missing');
 assert((await call).ok&&(await cancel).ok);
 listeners.pagehide();
 assert((await Promise.all(parts)).every(r=>r.error==='cancelled'));
 assert.equal(timers.size,0);
 console.log('PASS WebView2 media requests, optional part resume, quota levels, encrypted transfers, reserved call slots and navigation cleanup');
}
async function run(){
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'frameroom-push-'));
 const library='Microsoft.Web.WebView2.Core.dll',dll=path.join(dir,library);
 const exe=path.join(dir,'PushDesktop.exe'),shim=path.join(dir,'bridge.js');
 const compiler=path.join(process.env.WINDIR,'Microsoft.NET','Framework64','v4.0.30319','csc.exe');
 const run=(program,args)=>execFileSync(program,args,{cwd:root,windowsHide:true,stdio:'inherit',timeout:35000});
 try{
  fs.copyFileSync(process.env.FR_PUSH_WEBVIEW2||path.join(root,'dist','desktop','native',library),dll);
  function build(flags){
   run(compiler,['/nologo','/optimize+','/warnaserror+','/platform:x64','/r:System.Net.Http.dll','/r:System.Web.Extensions.dll',
    ...flags,'/r:'+dll,'/out:'+exe,path.join(root,'src','PushBridge.cs'),path.join(__dirname,'PushDesktop.cs')]);
   run(exe,[shim]);return fs.readFileSync(shim,'utf8');
  }
  const source=build([]);
  await check(source);await history(source);await media(source);
  assert.equal(build(['/define:FR_DIRECT_MEDIA']),source,'Firestore access must remain native');
 }finally{
  for(const file of [exe,shim,dll])if(fs.existsSync(file))fs.unlinkSync(file);
  fs.rmdirSync(dir);
 }
}
run().catch(e=>{console.error(e);process.exitCode=1;});
