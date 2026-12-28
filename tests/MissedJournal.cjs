// Real Lumo journal and device merge, no profile, disk, network or timers.
'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const source=name=>fs.readFileSync(require.resolve('../app/'+name+'.js'),'utf8');
const A='a'.repeat(32),B='b'.repeat(32),C='c'.repeat(32),sid='1'.repeat(32);
const event={uid:B,sid,at:Date.now()-4500,video:true};
const tick=()=>new Promise(resolve=>setImmediate(resolve));
function journal(){
 let log=[],save,serial=0;
 const saved=[],read=[],handled=[],scheduled=new Map(),listeners={};
 const ctx=vm.createContext({
  SELF:0,meshOnly:false,window:{frameRoomAndroid:true,FrameAndroid:{foreground:true}},
  people:[{uid:A},{uid:B},{uid:C}],friends:[1,2],byUid:new Map([[A,0],[B,1],[C,2]]),
  rooms:{dm1:{kind:'direct',dm:1,name:'A'},dm2:{kind:'direct',dm:2,name:'B'},g:{kind:'group',people:[1,2]}},
  S:{view:'chats',call:null},host:{hidden:false},dialog:{open:false},signal:{aborted:false},document:{hidden:false,hasFocus:()=>true},
  dm:i=>'dm'+i,chatAddress:k=>k==='g'?'group':'',chatLookup:k=>k==='group'?'g':'',personIndex:p=>p.id===B?1:2,
  listen(_,name,fn){(listeners[name]??=[]).push(fn);},
  queueMicrotask,setTimeout(fn){scheduled.set(++serial,fn);return serial;},clearTimeout(id){scheduled.delete(id);},
  backgroundDelivery:{missedRead:(...args)=>read.push(args),handledCall:(...args)=>handled.push(args),
   approved:()=>false,onRing(){},voiceState(){}},
  api:{log:()=>log,voice:()=>({}),saveLog(items){
   const before=log;
   log=items;saved.push(items);
   return Promise.resolve(save?.()).then(ok=>{if(ok===false&&log===items)log=before;return ok!==false;});
  }},
  soundVoice(){},$:()=>null,toast(){},online:()=>false,act:()=>'',ib:()=>'',threadImage:()=>'',esc:String,nameOf:String,ava:()=>'',icon:()=>'',empty:()=>'',
  dismiss(){ctx.dialog.open=false;ctx.S.dialog=null;},render(){ctx.journalViewChanged();},
  controls:{},ring:{id:B,personal:true,sid,video:true}
 });
 const run=s=>vm.runInContext(s,ctx);
 run(source('lumo/voice')+'\n'+source('lumo/calls')+'\n'+
  'dialPreview=()=>{};stopMicCheck=()=>{};voiceModel={call:null,incoming:null};');
 return {ctx,run,saved,handled,read,log:()=>log,replace:l=>{log=l;},save:fn=>{save=fn;},
  async wait(){for(const [id,fn] of [...scheduled]){scheduled.delete(id);fn();}await tick();},
  fire:name=>listeners[name]?.forEach(fn=>fn())};
}
async function test(){
 // Exercise the real saveLog adapter independently of the encrypted profile.
 // Two failed writes must never revive an earlier uncommitted entry.
 const circle=source('stream/circle'),profile={callLog:[]},disk=[];
 const control={book:profile,signingOut:false,save:()=>new Promise((resolve,reject)=>disk.push({resolve,reject}))};
 const saveLog=vm.runInNewContext('({'+circle.slice(circle.indexOf('saveLog:'),circle.indexOf('preferences:()=>book'))+'}).saveLog',control);
 const firstFail=saveLog([event]),secondFail=saveLog([event,{...event,uid:C}]);
 disk.shift().reject();assert.equal(await firstFail,false);
 disk.shift().reject();assert.equal(await secondFail,false);
 assert.equal(profile.callLog.length,0,'Back-to-back failures may not revive a staged call');
 const success=saveLog([event]),fail=saveLog([event,{...event,uid:C}]);
 disk.shift().resolve();assert.equal(await success,true);
 disk.shift().reject();assert.equal(await fail,false);
 assert.deepEqual(profile.callLog,[event]);
 const stale=saveLog([]);control.book={callLog:[]};
 disk.shift().resolve();assert.equal(await stale,false);
 control.signingOut=true;
 assert.equal(await saveLog([event]),false);
 const x=journal();
 const missed={key:'dm1',sid,type:'missed',video:true};
 x.ctx.recordCall(missed);x.ctx.recordCall(missed);
 assert.equal(x.log().length,1,'A repeated call must not create two missed records');
 assert.equal(x.log()[0].sid,sid);
 x.ctx.recordCall({...missed,type:'declined'});
 assert.equal(x.log().length,1);assert.equal(x.log()[0].type,'declined');
 assert.equal(await x.ctx.importMissedCall(event),true);
 assert.equal(x.log()[0].type,'declined');
 const y=journal();
 let finish;
 y.save(()=>new Promise(resolve=>{finish=resolve;}));
 let accepted=false;
 const first=y.ctx.importMissedCall(event).then(ok=>accepted=ok);
 const again=y.ctx.importMissedCall(event);
 await tick();
 assert.equal(accepted,false);assert.equal(y.saved.length,1);
 finish(false);
 assert.equal(await first,false);assert.equal(await again,false);
 assert.equal(y.log().length,0);
 y.save(null);
 assert.equal(await y.ctx.importMissedCall(event),true);
 assert.equal(await y.ctx.importMissedCall(event),true);
 assert.equal(y.log().length,1);
 assert.equal(y.log()[0].at,event.at);assert.equal(y.log()[0].video,true);
 assert.equal(await y.ctx.importMissedCall({...event,uid:C}),true);
 assert.equal(y.log().length,2,'sid alone is not a caller identity');
 for(const bad of [{uid:A},{uid:'d'.repeat(32)},{sid:'x'},{at:-1},{at:0}]){
  assert.equal(await y.ctx.importMissedCall({...event,...bad}),false);
 }
 assert.equal(y.ctx.missedCallCount(),2);
 assert.match(y.ctx.journal(),/past-call is-new/);
 y.ctx.S.view='calls';y.ctx.window.FrameAndroid.foreground=false;
 y.ctx.journalViewChanged();await y.wait();
 assert.equal(y.ctx.missedCallCount(),2);
 y.ctx.window.FrameAndroid.foreground=true;y.fire('frameroomactivity');
 y.ctx.document.hidden=true;await y.wait();
 assert.equal(y.ctx.missedCallCount(),2);
 y.ctx.document.hidden=false;y.fire('visibilitychange');
 y.ctx.S.view='chats';await y.wait();
 assert.equal(y.ctx.missedCallCount(),2);
 y.ctx.S.view='calls';y.ctx.journalViewChanged();await y.wait();
 assert.equal(y.ctx.missedCallCount(),0);
 const callback=journal(),other={...event,uid:C};
 await callback.ctx.importMissedCall(event);await callback.ctx.importMissedCall(other);
 assert.equal(await callback.ctx.acknowledgeMissedCall(B,sid),true);
 assert.equal(callback.ctx.missedCallCount(),1);
 assert.equal(callback.log().find(row=>row.uid===C).unread,true);
 assert.deepEqual(callback.read,[[B,sid]]);
 assert.equal(await callback.ctx.acknowledgeMissedCall('4'.repeat(32),sid),false);
 const early=journal();
 await early.ctx.acknowledgeMissedCall(B,sid);
 assert.equal(early.read.length,0,'Do not discard a native event before a durable import');
 early.save(()=>false);
 assert.equal(await early.ctx.importMissedCall(event),false);
 assert.equal(early.read.length,0);
 early.save(null);
 assert.equal(await early.ctx.importMissedCall(event),true);
 assert.equal(early.ctx.missedCallCount(),0);
 assert.equal(early.log().length,1);
 assert.deepEqual(early.read,[[B,sid]]);
 const delayed=journal();
 delayed.save(()=>new Promise(resolve=>{finish=resolve;}));
 const insertion=delayed.ctx.importMissedCall(event);
 delayed.save(null);
 const acknowledge=delayed.ctx.acknowledgeMissedCall(B,sid);
 assert.equal(delayed.read.length,0);
 finish(true);
 assert.equal(await insertion,true);assert.equal(await acknowledge,true);
 assert.equal(delayed.ctx.missedCallCount(),0);
 assert.deepEqual(delayed.read,[[B,sid]]);
 assert.deepEqual(y.read.sort(),[[B,sid],[C,sid]]);
 assert.equal(await y.ctx.importMissedCall(event),true);
 assert.equal(y.ctx.missedCallCount(),0);
 const z=journal();
 await z.ctx.importMissedCall(event);
 z.run('voiceUpdate({incoming:ring,call:null},controls)');
 assert.equal(z.log().length,0);
 assert.equal(await z.ctx.importMissedCall(event),false,'Keep native receipt pending during a live call');
 assert.equal(z.log().length,0);
 z.replace([{...event,type:'missed',unread:true,address:'',seconds:0}]);
 assert.equal(z.ctx.missedCallCount(),0);
 assert.equal(z.ctx.voiceHistory().length,0,'Do not show a stale device snapshot during a live call');
 z.run('voicePreview={incoming:ring,sid:ring.sid};controls.decline=()=>voiceUpdate({call:null,incoming:null},controls);voiceDismiss()');
 assert.deepEqual(z.handled,[[B,sid]]);
 assert.equal(z.log().length,1);assert.equal(z.log()[0].type,'declined');
 await z.ctx.importMissedCall(event);
 assert.equal(z.log().length,1);assert.equal(z.ctx.missedCallCount(),0);
 const w=journal();
 w.run("voiceActions=controls;controls.accept=()=>{voiceModel.incoming=null;return true;};voiceModel.incoming=ring;openVoice('dm1',false,ring)");
 assert.deepEqual(w.handled,[[B,sid]]);
 w.ctx.recordCall({...missed,type:'in',answered:true});
 await w.ctx.importMissedCall(event);
 assert.equal(w.log()[0].type,'in');assert.equal(w.log().length,1);
 w.ctx.recordCall({key:'g',type:'out'});
 assert.equal(w.log()[0].address,'group');
 const desktop={window:{},FrameDeviceLink:{valid:id=>typeof id==='string'&&/^[a-f0-9]{32}$/.test(id)}};
 vm.runInNewContext(source('stream/device-client').replace('window.FrameAccountLink=', 'window.mergeLogs=mergeCallLog;window.FrameAccountLink='),desktop);
 const merge=desktop.window.mergeLogs;
 const old={uid:B,address:'',type:'missed',video:false,at:event.at-5000,seconds:0};
 const fresh={...old,...event,unread:true},seen={...fresh,at:event.at+2000,unread:false};
 for(const pair of [[[old,fresh],[seen]],[[seen],[old,fresh]]]){
  const result=merge(...pair);
  assert.equal(result.length,2);assert.equal(result[0].unread,false);
  assert.equal(result[1].sid,undefined);
  for(const type of ['in','declined']){
   const answered={...fresh,type,at:event.at-1};delete answered.unread;
   const combined=merge(result,[answered]);
   assert.equal(combined.length,2);assert.equal(combined[0].type,type);
   assert.equal(merge([answered],result)[0].type,type);
  }
 }
 // Two copies of the application exchange stale snapshots in both directions.
 // A read on the PC removes the phone notice even while Android is hidden.
 const android=journal(),pc=journal();
 pc.ctx.window.frameRoomAndroid=false;
 const transfer=(from,to)=>{
  to.replace(merge(to.log(),JSON.parse(JSON.stringify(from.log()))));
  to.ctx.journalViewChanged();
 };
 await android.ctx.importMissedCall(event);await tick();
 android.ctx.window.FrameAndroid.foreground=false;
 android.ctx.S.view='calls';android.ctx.journalViewChanged();
 transfer(android,pc);transfer(pc,android);
 await android.wait();
 assert.equal(pc.ctx.missedCallCount(),1);
 assert.equal(android.ctx.missedCallCount(),1);
 pc.ctx.S.view='calls';
 pc.save(()=>false);pc.ctx.journalViewChanged();await pc.wait();
 assert.equal(pc.ctx.missedCallCount(),1);assert.equal(pc.read.length,0);
 pc.save(null);pc.ctx.journalViewChanged();await pc.wait();
 assert.equal(pc.ctx.missedCallCount(),0);
 transfer(android,pc);transfer(pc,android);transfer(pc,android);
 assert.equal(android.ctx.missedCallCount(),0);
 assert.deepEqual(android.read,[[B,sid]]);
 assert.equal(pc.log().length,1);assert.equal(android.log().length,1);
 assert.equal(await android.ctx.importMissedCall(event),true);
 assert.equal(android.ctx.missedCallCount(),0);
 android.ctx.window.FrameAndroid.foreground=true;
 android.run('voiceUpdate({incoming:ring,call:null},controls);voiceUpdate({incoming:null,call:null},controls)');
 await tick();transfer(android,pc);transfer(pc,android);
 assert.equal(android.ctx.missedCallCount(),0);
 assert.equal(pc.ctx.missedCallCount(),0);
 assert.equal(android.log().length,1);
 const many=Array.from({length:110},(_,i)=>({...fresh,at:event.at+i,sid:i.toString(16).padStart(32,'0')}));
 assert.equal(merge(many.slice(0,60),many.slice(60)).length,100);
 const ended=journal();
 ended.save(()=>new Promise(resolve=>{finish=resolve;}));
 const incomplete=ended.ctx.importMissedCall(event);
 ended.ctx.signal.aborted=true;finish(true);
 assert.equal(await incomplete,false);
 assert.equal(ended.read.length,0);
 console.log('PASS missed calls, delayed writes, retry, live rings, answers, visibility, legacy history and device merge');
}
test().catch(error=>{console.error(error);process.exitCode=1;});
