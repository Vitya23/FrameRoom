'use strict';
// All data is synthetic. Exercise the real port against a deterministic native
// peer and the real handoff clock with no Android device or external services.
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const vm=require('node:vm'),{webcrypto}=require('node:crypto');
const {spawnSync}=require('node:child_process');
const mobile=path.join(__dirname,'../mobile-android');
const profile='a'.repeat(32),other='0'.repeat(32),id='b'.repeat(32),grantHash='c'.repeat(64);
const capability={type:'pushCapabilities',openAck:true,claim:true,openTrace:true,profile,target:'e'.repeat(64)};
const action={type:'pushOpen',kind:'call',id,grantHash,delivery:'d'.repeat(32),profile,until:Date.now()+25000};
const reference={profile,id,grantHash};

function page(){
 const sent=[],window=new EventTarget(),document=new EventTarget(),opened=[],taps=[];
 let focus=false,delay;
 document.hidden=false;document.hasFocus=()=>focus;
 const global={window,document,top:window,location:{href:'https://appassets.androidplatform.net/'},
  navigator:{},crypto:webcrypto,Event,CustomEvent,clearTimeout(){},setTimeout(f){delay=f;return 1;}};
 vm.runInNewContext(fs.readFileSync(path.join(mobile,'android-port.js'),'utf8'),global);
 const port={postMessage:v=>sent.push(JSON.parse(v))};
 window.dispatchEvent(Object.assign(new Event('message'),{data:'FrameRoomCompanion/1',ports:[port]}));
 const send=m=>port.onmessage({data:JSON.stringify(m)}),api=window.FrameAndroid;
 window.addEventListener('frameroomopen',()=>{
  const item=api.takePushOpen();
  if(item)taps.push(item);
  if(item)opened.push(item.kind==='call'?item.id:item.kind+'-'+item.id);
 });
 send(capability);
 return {api,sent,opened,send,document,taps,mic:()=>window.MeshAndroid.postMessage('{"op":"roomMic"}'),
  focus(){focus=true;window.dispatchEvent(new Event('focus'));},timeout(){delay();}};
}
async function testPort(){
 const p=page();p.send(action);
 assert.equal(p.api.foreground,false);assert.equal(p.api.visible,true);
 assert.equal(p.sent.at(-1).stage,'blur');assert.equal(p.api.takePushOpen(),null);
 const claim=p.api.push('pushClaim',reference),packet=p.sent.at(-1);
 assert.equal(packet.op,'pushClaim');
 assert.equal((await p.api.push('pushClaim',reference)).ok,false);
 p.focus();p.send(action);assert.equal(p.opened.length,0);
 p.send({type:'pushResult',rid:packet.rid,ok:true});
 assert.equal((await claim).ok,true);
 p.api.pushStage('accepted');assert.equal(p.sent.at(-1).stage,'accepted');
 p.send(action);assert.equal(p.opened.length,0);
 assert.equal((await p.api.push('pushClaim',reference)).ok,false);
 assert.equal(p.sent.filter(v=>v.op==='pushClaim').length,1);
 assert(!p.sent.some(v=>v.op==='pushOpenAck'));
 console.log('PASS Android visible without DOM focus, claim once, focus race, no second ACK');

 const q=page();q.send(action);q.focus();
 assert.deepEqual(q.opened,[id]);assert.equal(q.sent.at(-1).op,'pushOpenAck');
 q.send(action);assert.deepEqual(q.opened,[id]);
 assert.equal((await q.api.push('pushClaim',reference)).ok,false);
 const r=page();r.send(action);r.send({type:'pushCancel',id:other,grantHash});r.focus();
 assert.deepEqual(r.opened,[id]);
 const s=page();s.send(action);
 const pending=s.api.push('pushClaim',reference);
 const rid=s.sent.at(-1).rid;
 s.send({type:'pushCancel',id,grantHash});
 s.send({type:'pushResult',rid,ok:true});
 assert.equal((await pending).ok,false);s.focus();s.send(action);
 assert.equal(s.opened.length,0);
 console.log('PASS exact cancellation, unrelated SID, ACK first, no replay');

 const t=page();t.send({type:'background'});t.send(action);
 assert.equal((await t.api.push('pushClaim',reference)).ok,false);
 t.document.hidden=true;t.send({type:'foreground'});
 assert.equal((await t.api.push('pushClaim',reference)).ok,false);
 t.document.hidden=false;
 assert.equal((await t.api.push('pushClaim',{...reference,profile:other})).ok,false);
 const late=t.api.push('pushClaim',reference);t.timeout();assert.equal((await late).ok,false);
 const u=page();u.focus();u.send({...action,until:Date.now()-1});u.send({...action,profile:other});
 assert.equal(u.opened.length,0);assert.equal(u.sent.at(-1).stage,'profile');
 console.log('PASS background, hidden, changed profile, expired and timed-out responses');
 const missed=page();
 const open={...action,kind:'missed'},back={...action,kind:'callback',delivery:'e'.repeat(32)};
 missed.focus();missed.send(back);
 assert.equal(missed.opened.length,0,'old native capability cannot start a callback');
 missed.send({...capability,missed:true});
 missed.send({type:'background'});
 missed.send({type:'pushCancel',grantHash,id});
 missed.send(open);
 assert.deepEqual(missed.opened,[]);
 missed.send({type:'foreground'});missed.send(open);
 assert.deepEqual(missed.opened,['missed-'+id],'tap must open history once despite cancellation of the original call');
 missed.send({...back,profile:other});missed.send({...back,until:Date.now()+90000});
 assert.equal(missed.opened.length,1);
 missed.send(back);missed.send(back);
 assert.deepEqual(missed.opened,['missed-'+id,'callback-'+id]);
 const [view,dial]=missed.taps;
 assert.equal(missed.api.runCallback(view,missed.mic),false);
 assert.equal(missed.api.runCallback({...dial},missed.mic),false);
 missed.api.runCallback(dial,()=>{missed.mic();missed.mic();});
 assert.deepEqual(missed.sent.filter(m=>m.op==='roomMic').map(m=>m.callback),[dial.delivery,undefined]);
 assert.equal(missed.api.runCallback(dial,missed.mic),false);
 missed.send({...back,delivery:'f'.repeat(32)});
 missed.send({type:'background'});missed.send({type:'foreground'});
 assert.equal(missed.api.runCallback(missed.taps.at(-1),missed.mic),false);
 const stored=missed.api.push('pushMissedStored',reference),request=missed.sent.at(-1);
 assert.equal(request.op,'pushMissedStored');
 missed.send({type:'pushResult',rid:request.rid,ok:true});assert.equal((await stored).ok,true);
 const reading=missed.api.push('pushMissed',{profile}),req=missed.sent.at(-1);
 assert.equal(req.op,'pushMissed');
 missed.send({...capability,missed:true,profile:other});
 missed.send({type:'pushResult',rid:req.rid,ok:true,items:[reference]});
 assert.equal((await reading).ok,false,'no stale response after switching accounts');
 console.log('PASS missed call history and explicit callback are separate, foreground-only, profile scoped, no replay');
}

function run(name,args){
 if(process.platform==='win32')name+='.exe';
 const cmd=process.env.JAVA_HOME?path.join(process.env.JAVA_HOME,'bin',name):name;
 const result=spawnSync(cmd,args,{encoding:'utf8',windowsHide:true});
 if(result.error)throw result.error;
 assert.equal(result.status,0,result.stderr);
}
function testClock(){
 const work=fs.mkdtempSync(path.join(os.tmpdir(),'frame-push-clock-'));
 try{
  const file=path.join(work,'ClockProbe.java');
  fs.writeFileSync(file,[
   'package app.frameroom.companion;',
   'class ClockProbe {public static void main(String[] a){',
   'PushHandoff h=new PushHandoff();',
   'h.start("secret",33000,19500,24500,16600);',
   'assert h.left(17000,3400)==16000;',
   'assert h.left(7000,19000)==500;',
   'assert h.expired(32000,18000)==null;',
   'assert h.expired(33000,18000).equals("wall");',
   'assert h.expired(30000,19500).equals("elapsed");',
   'assert h.expired(33000,19500).equals("both");',
   'h.posted(16000);h.posted(15000);h.report("secret","web","blur");',
   'h.finish("claimed","none",20000,6500);',
   'h.report("secret","app","accepted");h.report("secret","app","secret");',
   'h.report("other","web","cancel");',
   'String s=h.status(21000,7500);assert !s.contains("secret");',
   'assert s.contains("open=claimed")&&s.contains("web=blur app=accepted");',
   'assert s.contains("showMs=24500 tapMs=16600 sendMs=16000 takeMs=13000 leftMs=12000");',
   '}}'
  ].join('\n'));
  run('javac',['-encoding','UTF-8','--release','11','-d',work,path.join(mobile,'firebase-src/PushHandoff.java'),file]);
  run('java',['-ea','-cp',work,'app.frameroom.companion.ClockProbe']);
  console.log('PASS Android wall and elapsed deadlines, separate expiry reasons, fixed trace codes');
 }finally{fs.rmSync(work,{recursive:true,force:true});}
}
testPort().then(testClock).catch(error=>{console.error(error);process.exitCode=1;});
