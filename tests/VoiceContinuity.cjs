'use strict';
// Offline discovery and native ports, real QR enrolment, authenticated
// control links, Lumo UI, WebRTC, Opus and synthetic microphones.
const assert=require('node:assert/strict');
const {openClients}=require('./ClientHarness.cjs');
const {guest,received}=require('./AndroidFull.cjs');
const {toPin,dismiss}=require('./AccountReplacement.cjs');
const baseline=process.argv.includes('--baseline');
const ui=(p,sel)=>p.locator('#frameLumo '+sel).first();
const click=(p,sel)=>ui(p,sel).click();
const act=(p,a,scope='')=>click(p,scope+'[data-do='+a+']:visible');
const modal=(p,a)=>act(p,a,'#dialog[open] ');
const dock=(p,a)=>act(p,a,'.dock ');
const show=(p,sel)=>ui(p,sel).waitFor();
const gone=(p,sel)=>ui(p,sel).waitFor({state:'hidden'});
const both=(a,b,fn)=>Promise.all([a,b].map(fn));
function observe(){
 localStorage.setItem('frameroom.calls.setup.1.done','1');
 const routes=window.routeTest={devices:['phone','speaker','wired','bluetooth.47'].map(id=>({id,type:id.split('.')[0]})),
  saved:'',selected:'',current:'phone',active:false};
 window.testCallDevice=(m,reply)=>{
  if(m.op==='callRoutes'||m.op==='callActive'){
   if(m.op==='callActive'){
    routes.active=m.active;
    routes.selected=m.active?routes.saved:'';
   }else if(typeof m.id==='string'){
    if(m.save)routes.saved=m.id;
    if(routes.active)routes.selected=m.id;
   }
   routes.current=routes.selected||'phone';
   window.reportRoute=error=>reply({type:'callRoutes',...routes,error});
   reportRoute();return true;
  }
  if(m.op==='scanAccount'){reply({type:'accountScan',ticket:window.testQR});return true;}
 };
 addEventListener('DOMContentLoaded',()=>{
  const events=window.events=[];
  const note=x=>events.push(Math.floor(performance.now())+' '+x);
  const proto=FrameFriendNetwork.prototype,attach=proto.channel;
  for(const name of ['dial','boot','retire','ready']){
   const f=proto[name];
   proto[name]=function(...args){
    const result=f.apply(this,args);
    if(name!=='dial'||result)note(name);
    return result;
   };
  }
  proto.channel=function(...args){window.network=this;return attach.apply(this,args);};
  const make=createFrameVoice;
  window.createFrameVoice=api=>{
   const send=api.send,account=api.account;
   const event=(dir,m)=>{if(m&&!['ice','status'].includes(m.type))note(dir+m.type+' '+(m.rev||0));};
   api.account=m=>{
    if(m.type==='release'&&window.loseRelease){
     window.loseRelease=false;return true;
    }
    return account(m);
   };
   api.send=(id,m,slot)=>{
    if(m.type==='status')window.lastStatus={id,m,slot};
    if(m.type==='offer'&&window.replaceDuringOffer){
     // A second authenticated channel wins just as the offer on the old
     // one is lost. Neither endpoint should need a fresh invitation.
     window.replaceDuringOffer=false;window.interrupted=m.rev;
     network.s.view((slot?'pfa':'pf4')+id);
     return true;
    }
    const ok=send(id,m,slot);event(ok?'>':'x',m);
    return ok;
   };
   const v=window.voice=make(api);
   for(const name of ['gone','lost','linkReady','receive']){
    const f=v[name];
    v[name]=(...args)=>{
     if(name==='receive')event('<',args[1]);else note(name);
     return f(...args);
    };
   }
   return v;
  };
 });
}
async function open(p,name,phone){
 p.setDefaultTimeout(15000);
 await p.addInitScript(guest,phone);await p.addInitScript(observe);await p.reload();
 await show(p,'.welcome [data-do=linkedDesktop]');
 if(!name)return;
 await act(p,'setup');await p.fill('#nickname',name);await modal(p,'saveIdentity');
 await show(p,'.my-face .online');await click(p,'.navlist [data-val=friends]');
}
async function friends(a,b){
 await act(a,'addfriend');await a.fill('#newName',await b.textContent('#codeText'));await modal(a,'saveName');
 await click(b,'[data-val=sent]');await act(b,'approveFriend');
 await both(a,b,async p=>{
  await click(p,'[data-val=all]');await show(p,'.friend-row .status.online');
  await click(p,'.friend-row [data-do=dm]');
 });
}
async function audio(p,n=1){
 await received(p,n,0);
 await p.waitForFunction(n=>fixture.pcs.filter(pc=>pc.connectionState==='connected'&&
   pc.getSenders().some(s=>s.track?.kind==='audio'&&s.track.enabled)).length===n,n);
}
async function talk(a,b){
 await act(a,'join','.topbar ');await modal(b,'accept');
 await both(a,b,p=>audio(p));
 return a.evaluate(()=>voice.scope().sid);
}
async function move(p,networkType){
 await p.evaluate(type=>{
  const l=[...network.links.values()][0];
  if(!l)throw Error('No friend link');
  window.stale=fixture.pcs.find(pc=>pc.connectionState==='connected'&&pc.getSenders().some(s=>s.track?.kind==='audio'));
  window.late=stale?.onconnectionstatechange;
  window.oldLink=l;
  window.previousStatus=lastStatus;
  FrameConnectEvent({type:'network',network:type,sid:'',mobileState:'ready',meetVersion:1,resumeVersion:1,
   resumeList:'',addresses:[],canJoin:true,canListen:true});
  l.dc.close();
 },networkType);
 await p.waitForFunction(()=>oldLink.pc.connectionState==='closed');
}
async function transfer(from,to,friend,sid,count=1){
 await show(to,'[data-do=takeCall]:enabled');
 assert(await from.evaluate(s=>voice.scope()?.sid===s,sid));
 assert(!await ui(to,'.dock').isVisible());
 await act(to,'takeCall');
 await show(to,'.dock');await gone(from,'.dock');
 await both(to,friend,async p=>{
  await audio(p,count);
  assert(await p.evaluate(([s,n])=>voice.scope()?.sid===s&&new Set(voice.scope().ids).size===n,[sid,count]));
 });
 assert(!await from.evaluate(()=>fixture.noise.some(({track})=>track.readyState==='live')));
}
async function pair(pc,phone){
 await toPin(pc,phone,true);await modal(phone,'installLogin');
 await show(phone,'.my-face .online');await dismiss(pc);
 await show(phone,'#compose');
}
async function channel(host,guest,name,other){
 await both(host,guest,async p=>{
  await p.setViewportSize({width:1100,height:710});
  await click(p,'.navlist [data-val=channels]');
 });
 await act(host,'newgroup');await host.fill('#newName','Группа');await modal(host,'saveName');
 await act(host,'more');await act(host,'addMembers');
 await click(host,'#dialog [data-do=select]:has-text("'+name+'")');
 if(other)await click(host,'#dialog [data-do=select]:has-text("Третий")');
 await modal(host,'saveMembers');
 await show(guest,'.group-indent .channel-section.text');
 await click(host,'.group-block [data-do=newchannel]');await click(host,'#dialog [data-do=kind][data-val=voice]');
 await host.fill('#newName','Игровая');await modal(host,'saveName');await show(host,'.voice-lobby');
 const row='.group-indent .channel-item:has-text("Игровая")';
 await click(host,row+' .jump');await show(host,'.dock');
 await show(guest,row+' .channel-person');await click(guest,row+' [data-do=join]');
 await both(host,guest,p=>audio(p));
 if(other){
  await click(other,'.navlist [data-val=channels]');
  await show(other,row+' .channel-person');await click(other,row+' [data-do=join]');
  await Promise.all([host,guest,other].map(p=>audio(p,2)));
 }
 return host.evaluate(()=>voice.scope().sid);
}
async function channelMove(pc,phone,friend){
 const sid=await channel(pc,friend,'Друг');
 await transfer(pc,phone,friend,sid);
 for(const type of ['wifi','mobile']){
  await move(phone,type);
  await both(phone,friend,async p=>{
   await p.waitForFunction(s=>voice.scope()?.sid===s&&voice.scope().ids.length===1,sid);
   await audio(p);
   assert.equal((await ui(p,'.call-heading .party').textContent()).trim(),'2');
  });
  await phone.evaluate(()=>{
    oldLink.drop();late?.();
    const {id,m,slot}=previousStatus;
    for(const type of ['leave','end','handoff'])voice.receive(id,{...m,type},slot);
   });
 }
 await transfer(phone,pc,friend,sid);
 assert(await pc.evaluate(()=>voice.state().host===network.me.id));
 await dock(friend,'leave');
 await pc.waitForFunction(()=>voice.scope()?.ids.length===0);await dock(pc,'leave');
 console.log('PASS channel coordinator transfers both ways and mobile network changes keep two seats and Opus');
}
async function checkGuest(pc,phone,friend,third){
 await open(pc,'Компьютер',false);
 await friends(pc,friend);
 await click(friend,'.navlist [data-val=friends]');
 await open(third,'Третий',false);await friends(third,friend);
 await pair(pc,phone);
 const sid=await channel(friend,pc,'Компьютер',third);
 await transfer(pc,phone,friend,sid,2);await audio(third,2);
 await transfer(phone,pc,friend,sid,2);await audio(third,2);
 assert(await friend.evaluate(()=>voice.state().host===network.me.id));
 await dock(pc,'leave');await both(third,friend,p=>audio(p));
 await dock(third,'leave');await dock(friend,'leave');
 console.log('PASS three-person channel, guest moves both ways, one seat, unchanged host and independent guest audio');
}
async function checkMove(pc,phone,friend){
 await open(pc,'Компьютер',false);
 await phone.evaluate(()=>location.reload());await show(phone,'.welcome [data-do=linkedDesktop]');
 await friends(pc,friend);
 await pair(pc,phone);
 const sid=await talk(pc,friend);
 await show(phone,'[data-do=takeCall]:enabled');
 await phone.reload();await show(phone,'[data-do=takeCall]:enabled');
 await audio(pc);
 await both(pc,friend,async p=>{
  await dock(p,'toggleChat');await show(p,'#compose');
 });
 await friend.waitForFunction(()=>network.links.size===1&&network.standby.size===1);
 await phone.fill('#compose','Проверка во время звонка');await phone.press('#compose','Enter');
 await show(phone,'.entry:has-text("Проверка во время звонка")');
 await both(pc,friend,p=>show(p,'.entry:has-text("Проверка во время звонка")'));
 await phone.evaluate(()=>window.deny=true);await act(phone,'takeCall');
 await show(phone,'[data-do=takeCall]:enabled');await audio(pc);
 await phone.evaluate(()=>{
  window.deny=false;
  const proto=RTCPeerConnection.prototype,remote=proto.setRemoteDescription;
  proto.setRemoteDescription=function(sdp){
   if(sdp.sdp.includes('m=audio')){
    proto.setRemoteDescription=remote;
    window.failedCandidate=true;
    return Promise.reject(new Error('Synthetic candidate failure'));
   }
   return remote.call(this,sdp);
  };
 });
 await act(phone,'takeCall');await phone.waitForFunction(()=>window.failedCandidate);
 await show(phone,'[data-do=takeCall]:enabled');
 assert(!await phone.evaluate(()=>fixture.noise.some(({track})=>track.readyState==='live')));
 assert(await pc.evaluate(s=>voice.scope().sid===s,sid));
 await audio(pc);await audio(friend);
 console.log('PASS rejected candidate leaves old session intact, temporary input released');
 console.log('PASS reopening keeps the original call, chat from phone, microphone denial preserves PC');
 await pc.evaluate(()=>window.loseRelease=true);
 await act(phone,'takeCall');await pc.waitForFunction(()=>!loseRelease);
 assert(!await phone.evaluate(()=>fixture.pcs.some(pc=>pc.getSenders().some(s=>s.track?.kind==='audio'&&s.track.enabled))));
 await show(phone,'[data-do=takeCall]:enabled');await audio(pc);
 assert(await pc.evaluate(s=>voice.scope().sid===s,sid));
 console.log('PASS lost release receipt rolls back the old gate, no second live sender');
 await transfer(pc,phone,friend,sid);
 console.log('PASS PC to phone, same call, original mic stopped');
 await dock(phone,'toggleChat');await show(phone,'#compose');
 await pc.fill('#compose','Ответ с компьютера');await pc.press('#compose','Enter');
 await both(phone,friend,p=>show(p,'.entry:has-text("Ответ с компьютера")'));
 await friend.fill('#compose','Видно на обоих');await friend.press('#compose','Enter');
 await both(phone,pc,async p=>{
  await show(p,'.entry:has-text("Видно на обоих")');
  assert.equal(await p.locator('#frameLumo .entry:has-text("Видно на обоих")').count(),1);
 });
 console.log('PASS replies from both installations, incoming chat synced once on each during the call');
 await dock(phone,'mic');await show(phone,'.dock [data-do=mic].off');
 await pc.waitForFunction(()=>window.voice&&document.getElementById('frameLumo').shadowRoot.querySelector('[data-do=takeCall]:enabled'));
 await act(pc,'takeCall');await show(pc,'.dock [data-do=mic].off');await gone(phone,'.dock');
 assert(!await pc.evaluate(()=>fixture.noise.some(({track})=>track.readyState==='live')));
 await dock(pc,'mic');await both(friend,pc,p=>audio(p));
 assert(await pc.evaluate(s=>voice.scope()?.sid===s,sid));
 console.log('PASS muted move stays muted without opening the microphone, explicit unmute resumes Opus');
 await dock(friend,'leave');await gone(pc,'.dock');
 console.log('PASS phone to PC and remote hangup');
 await channelMove(pc,phone,friend);
}
async function checkOutput(phone,friend){
 await click(phone,'.rail-profile [data-do=settings]');await modal(phone,'soundSettings');
 await show(phone,'#voiceOut:enabled');
 const choices=await ui(phone,'#voiceOut').evaluate(el=>[...el.options].map(o=>o.text));
 assert.deepEqual(choices,['Автоматически','Телефон','Громкая связь','Проводные наушники','Bluetooth']);
 await ui(phone,'#voiceOut').selectOption('speaker');await modal(phone,'voiceSave');await gone(phone,'#dialog[open]');
 await phone.waitForFunction(()=>routeTest.saved==='speaker'&&!routeTest.active);
 const sid=await talk(phone,friend);
 await phone.waitForFunction(()=>routeTest.active&&routeTest.current==='speaker');
 await phone.setViewportSize({width:320,height:690});
 await show(phone,'.call-heading [data-do=routeCall]');
 assert(await ui(phone,'.call-heading').evaluate(el=>[...el.querySelectorAll('button')].every(b=>{
  const r=b.getBoundingClientRect();return !r.width||r.x>=-1&&r.right<=innerWidth+1;
 })));
 await act(phone,'routeCall');
 await click(phone,'[data-do=selectRoute][data-val="bluetooth.47"]');
 await phone.waitForFunction(()=>routeTest.current==='bluetooth.47');
 await act(phone,'routeCall');
 await phone.evaluate(()=>{
  routeTest.devices.pop();routeTest.current='phone';routeTest.selected='';
  reportRoute('removed');
 });
 await gone(phone,'[data-do=selectRoute][data-val="bluetooth.47"]');
 await show(phone,'#routeStatus:has-text("отключено")');
 await click(phone,'[data-do=selectRoute][data-val=phone]');await gone(phone,'#dialog[open]');
 await phone.waitForFunction(()=>routeTest.selected==='phone'&&routeTest.saved==='speaker');
 assert(await phone.evaluate(s=>voice.scope().sid===s,sid));
 await audio(phone);await audio(friend);
 await dock(phone,'leave');await gone(friend,'.dock');
 await phone.waitForFunction(()=>!routeTest.active&&!routeTest.selected);
 console.log('PASS settings, quick output, 320px width, Bluetooth removal, unchanged audio session, call release');
}
async function run(mode){
 const {browser,participant,server,errors}=await openClients();
 const phone=await participant('Phone',{hybrid:true,friends:true,androidWeb:process.env.FR_FULL_WEB});
 const friend=await participant('Friend',{hybrid:true,friends:true});
 try{
  if(mode==='--paired'||mode==='--guest'){
   const pc=await participant('PC',{hybrid:true,friends:true});
   await Promise.all([open(phone,null,true),open(friend,'Друг',false)]);
   if(mode==='--guest')await checkGuest(pc,phone,friend,await participant('Third',{hybrid:true,friends:true}));
   else await checkMove(pc,phone,friend);
   assert.deepEqual(errors,[]);return;
  }
  await Promise.all([open(phone,'Телефон',true),open(friend,'Друг',false)]);
  await friends(phone,friend);
  if(mode==='--output'){await checkOutput(phone,friend);assert.deepEqual(errors,[]);return;}
  const sid=await talk(phone,friend);
  if(mode==='--slow')await both(phone,friend,p=>p.evaluate(()=>{
   // Keep the first replacement in flight past the 350 ms network wakeup.
   const proto=Object.getPrototypeOf(network.s),old=proto.view;
   proto.view=async function(...args){
    await new Promise(done=>setTimeout(done,320));return old.apply(this,args);
   };
  }));
  await move(phone,'wifi');
  if(baseline){
   await both(phone,friend,p=>gone(p,'.dock'));
   console.log('REPRO authenticated link loss ends an established call instead of preserving the SID');
   return;
  }
  for(const type of ['wifi','mobile']){
   if(type==='mobile')await move(phone,type);
   await both(phone,friend,async p=>{
    await p.waitForFunction(s=>voice.scope()?.sid===s&&voice.scope().ids.length===1,sid);
    await audio(p);
   });
   await phone.evaluate(()=>{
    oldLink.drop();late?.();
    const {id,m,slot}=previousStatus;
    for(const type of ['leave','end','handoff'])voice.receive(id,{...m,type},slot);
   });
   assert(await phone.evaluate(s=>voice.scope()?.sid===s&&voice.scope().ids.length===1,sid));
   console.log('PASS',type,'same call, one member, two-way Opus, stale close ignored');
  }
  // The media connection can also fail before the control channel.
  const loseMedia=()=>phone.evaluate(()=>{
   const pc=fixture.pcs.find(pc=>pc.connectionState==='connected'&&pc.getSenders().some(s=>s.track?.kind==='audio'));
   window.control=[...network.links.values()][0];
   const lost=pc.onconnectionstatechange;pc.close();lost();
  });
  await loseMedia();
  await both(phone,friend,p=>audio(p));
  assert(await phone.evaluate(s=>voice.scope().sid===s&&control===[...network.links.values()][0],sid));
  console.log('PASS media-only failure, same healthy control link and original session');
  await both(phone,friend,p=>p.evaluate(()=>window.replaceDuringOffer=true));
  await loseMedia();
  await both(phone,friend,p=>audio(p));
  const revisions=await both(phone,friend,p=>p.evaluate(()=>[window.interrupted||0,lastStatus.m.rev,voice.scope().sid]));
  const missed=Math.max(...revisions.map(r=>r[0]));
  assert(missed&&revisions.every(([,rev,s])=>rev>missed&&s===sid));
  console.log('PASS replacement during SDP, late preferred channel keeps the session');
  await dock(friend,'leave');await gone(phone,'.dock');
  assert.deepEqual(errors,[]);
 }catch(e){
  for(const p of [phone,friend])console.error(await p.evaluate(()=>({
   events:window.events?.slice(-60),links:window.network?.links.size,
   state:window.voice?.scope()?.ids?.length,pcs:fixture.pcs.map(pc=>pc.connectionState),
   lines:document.getElementById('frameLumo')?.shadowRoot?.querySelectorAll('.entry').length
  })));
  throw e;
 }finally{await browser.close();server.close();}
}
async function suite(){
 for(const mode of process.argv.length>2?[process.argv[2]]:['--network','--paired','--guest','--output'])await run(mode);
}
suite().catch(err=>{console.error(err);process.exitCode=1;});
