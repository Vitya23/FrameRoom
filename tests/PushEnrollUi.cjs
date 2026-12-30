'use strict';
// Exercise the real settings controller with a synthetic Android bridge.
// Registration RPC replies and capability broadcasts can arrive independently.
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const {createHash}=require('node:crypto');
const source=['attachments','profile-cloud','push'].map(s=>fs.readFileSync(path.join(__dirname,'../app/lumo/'+s+'.js'),'utf8')).join('\n');
const profile='a'.repeat(32),uid='b'.repeat(32),target='c'.repeat(64);
const endpoint='https://frameroom.invalid';
const settle=()=>new Promise(resolve=>setImmediate(resolve));
const off={profile:'',target:'',registering:false,registrationStage:''};
const active={...off,profile,target};

function element(){
 const classes=new Set(),attrs=new Map();
 return {textContent:'',disabled:false,scrollIntoView(){},
  setAttribute:(k,v)=>attrs.set(k,String(v)),getAttribute:k=>attrs.get(k),
  classList:{contains:k=>classes.has(k),toggle(k,on){if(on)classes.add(k);else classes.delete(k);}}};
}
async function fixture(){
 const window=new EventTarget(),document=new EventTarget();
 const button=element(),status=element(),track=element(),dialog={open:true};
 button.setAttribute('aria-checked','false');
 const elements={'[data-do=pushToggle]':button,'#pushStatus':status,'.toggle':track};
 const calls=[],routes=[],timers=new Map();
 let stored,serial=0,enableReply,syncOK=true,failWrite=false;
 const android=window.FrameAndroid={
  visible:true,foreground:true,takePushOpen:()=>null,pushCapabilities:{endpoint,...off},
  async push(op,data){
   calls.push({op,...data});
   if(op==='pushEnable')return new Promise(resolve=>{enableReply=resolve;});
   if(op==='pushSync')return syncOK?{ok:true}:{ok:false,error:'network'};
   if(op==='pushPull')return {ok:true,items:[]};
   if(op==='pushDisable')return {ok:true};
   return {ok:false};
  }
 };
 const api={
  backup:{pin:()=>false},state:()=>({alerts:true,me:{presence:'online'},phoneLock:'hidden'}),
  pushPeer:id=>id===uid,pushRoute(id,packet){routes.push({id,...packet});return true;}
 };
 const controller=vm.runInNewContext(source+'\nbackgroundDelivery;',{
  window,document,api,dialog,S:{dialog:'settings'},$:selector=>elements[selector],
  TextEncoder,TextDecoder,queueMicrotask,meshOnly:false,SELF:0,voiceModel:{},
  people:[{uid:profile},{uid,name:'Друг'}],friends:[1],byUid:new Map([[uid,1]]),
  crypto:{getRandomValues:bytes=>bytes.fill(++serial),subtle:{
   digest:async(_,bytes)=>createHash('sha256').update(bytes).digest()
  }},
  chatStore:{async pushData(bytes){
   if(!bytes)return stored;
   if(failWrite){failWrite=false;throw Error('storage');}
   stored=Buffer.from(bytes);
  }},
  signal:new AbortController().signal,listen:(node,type,fn)=>node.addEventListener(type,fn),
  setTimeout(fn,ms){timers.set(++serial,{fn,ms});return serial;},clearTimeout:key=>timers.delete(key),
  chatOnline(){},render(){},toast(){}
 });
 await controller.init();await settle();
 return {controller,button,status,routes,
  failWrite(){failWrite=true;},saved:()=>JSON.parse(stored.toString()).routes[uid],
  requests:op=>calls.filter(call=>call.op===op),
  grants:()=>routes.filter(r=>r.target),
  reply(value){assert(enableReply,'expected a pending pushEnable');enableReply(value);},
  sync(ok){syncOK=ok;},
  async report(state){
   android.pushCapabilities=Object.freeze({endpoint,...state});
   window.dispatchEvent(new Event('frameroompush'));await settle();
  },
  async online(){window.dispatchEvent(new Event('online'));await settle();},
  ready(){
   assert.equal(button.getAttribute('aria-checked'),'true','open settings did not reflect the active subscription');
   assert.equal(button.disabled,false);
   assert.equal(status.textContent,'','registration warning survived successful sync');
   assert.equal(status.classList.contains('danger-text'),false);
   assert.equal(routes.at(-1)?.target,target);
   assert.equal(routes.at(-1)?.id,uid);
  }
 };
}

async function lateSuccess(){
 const f=await fixture();
 const first=f.controller.toggle();
 await settle();assert.equal(f.button.disabled,true);
 const again=f.controller.toggle();
 await settle();assert.equal(f.requests('pushEnable').length,1,'duplicate enable while waiting');
 f.reply({ok:false,error:'timeout'});await Promise.all([first,again]);await settle();
 assert(f.status.textContent,'a timed-out tap appeared successful');
 assert.equal(f.button.getAttribute('aria-checked'),'false');
 await f.report(active);f.ready();
 await f.report({...active,backgroundRestricted:true,lastSignal:Date.now()-1000,signalLate:true,signalNormal:true});
 assert.match(f.controller.callStatus(),/ограничивает работу/);
 assert.match(f.controller.callStatus(),/после окончания вызова/);
 assert.match(f.controller.callStatus(),/обычным приоритетом/);
 await f.report({...active,lastSignal:Date.now()-86400001,signalLate:true});
 assert.doesNotMatch(f.controller.callStatus(),/Последний сигнал|ограничивает работу/);
 await f.report(active);await f.online();
 assert.equal(f.requests('pushEnable').length,1);
 assert.equal(f.requests('pushSync').length,1,'duplicate capabilities renewed an unchanged grant');
 assert.equal(f.grants().length,1);
 f.controller.destroy();
 console.log('PASS duplicate tap, late success after timeout and repeated capabilities');
}

async function inProgress(){
 // A recreated WebView has no JS request of its own while Android is busy.
 const f=await fixture();
 const sent=f.routes.length;
 for(const registrationStage of ['installation','token','bind']){
  await f.report({...off,profile,registering:true,registrationStage});
  f.controller.hello(uid,true);
  assert.equal(f.routes.length,sent,'a pending registration revoked a working route');
  assert.equal(f.button.disabled,true,'a native registration allowed a second tap at '+registrationStage);
  assert(f.status.textContent,'the registration stage is not visible');
  assert.equal(f.requests('pushSync').length,0);
  assert.equal(f.grants().length,0);
 }
 await f.report(active);f.ready();
 assert.equal(f.requests('pushEnable').length,0);
 assert.equal(f.requests('pushSync').length,1);
 f.controller.destroy();
 console.log('PASS existing native registration blocks duplicate taps until bind succeeds');
}

async function syncRecovery(){
 const f=await fixture();f.sync(false);
 const enabling=f.controller.toggle();await settle();
 f.reply({ok:true,target});await f.report(active);await enabling;await settle();
 const failed=f.requests('pushSync').at(-1);
 assert(failed,'the initial registration did not sync any friends');
 assert.equal(failed.profile,profile);assert.equal(failed.peers.length,1);
 assert(f.status.textContent,'the switch reported full success before friends were registered');
 assert.equal(f.button.disabled,false,'a failed sync must leave the switch usable');
 f.controller.hello(uid,true);
 assert.equal(f.grants().length,0,'a failed sync exposed an unusable route');
 f.sync(true);await f.online();f.ready();
 const recovered=f.requests('pushSync').at(-1);
 assert.notEqual(recovered,failed);
 assert.equal(recovered.peers[0].grantHash,failed.peers[0].grantHash);
 assert.equal(f.requests('pushEnable').length,1,'sync recovery repeated token registration');
 assert.equal(f.requests('pushDisable').length,0,'sync failure revoked the subscription');
 f.controller.destroy();
 console.log('PASS failed friend sync, warning, no premature grant and recovery on network return');
}

async function nativeReset(){
 // Native state may be reset from outside this copy of the settings screen.
 const f=await fixture();
 await f.report(active);
 assert.equal(f.grants().length,1,'missing initial friend route');
 const count=f.requests('pushSync').length,grants=f.grants().length;
 await f.report(off);await f.online();f.controller.hello(uid,true);
 assert.equal(f.requests('pushSync').length,count,'tried to sync a revoked target');
 assert.equal(f.grants().length,grants,'advertised a revoked target');
 assert.equal(f.routes.at(-1)?.off,true,'the connected friend did not receive the revocation');
 assert.equal(f.button.getAttribute('aria-checked'),'false','native reset left the switch enabled');
 assert.equal(f.button.disabled,false);
 f.controller.destroy();
 console.log('PASS empty native target clears an open settings screen and stops route publication');
}
async function durableRoute(){
 const f=await fixture();
 const packet={endpoint,target,grant:'d'.repeat(64),key:'e'.repeat(64)};
 f.failWrite();
 assert.equal(await f.controller.received(uid,packet),false,'failed write was acknowledged');
 assert.equal(await f.controller.received(uid,packet),true);
 assert.equal(f.saved().target,target);
 f.failWrite();
 assert.equal(await f.controller.received(uid,{off:true}),false);
 assert.equal(await f.controller.received(uid,{off:true}),true);
 assert.equal(f.saved(),undefined);
 f.controller.destroy();
 console.log('PASS advertisement and revocation acknowledged only after durable save');
}
async function test(){
 let failures=0;
 for(const run of [lateSuccess,inProgress,syncRecovery,nativeReset,durableRoute]){
  try{await run();}catch(error){console.error(run.name,error);failures++;}
 }
 if(failures)process.exitCode=1;
}
test().catch(error=>{console.error(error);process.exitCode=1;});
