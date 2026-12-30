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
const dockSelector=':is(.stageDock,.phActions)';
const muted=dockSelector+' [data-do=mic]:is(.off,.offPh)';
const dock=async(p,a)=>{
 await act(p,a,dockSelector+' ');
 if(a==='leave')await modal(p,'mediaHang');
};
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
    if(routes.active!==m.active)routes.selected=m.active?routes.saved:'';
    routes.active=m.active;routes.proximity=m.proximity;
    (window.callPower??=[]).push([m.active,m.proximity]);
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
    if(window.suppressResume&&m.type==='ready'){
     window.droppedResume=(window.droppedResume||0)+1;return true;
    }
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
 p.setDefaultTimeout(30000);
 await p.addInitScript(guest,phone);await p.addInitScript(observe);await p.reload();
 await show(p,'.welcome [data-do=linkedDesktop]');
 if(!name)return;
 await act(p,'setup');await p.fill('#nickname',name);await modal(p,'saveIdentity');
 await show(p,'.my-face .online');await click(p,'.navlist [data-val=friends]');
}
async function friends(a,b){
 await act(a,'addfriend');await a.fill('#newName',await b.textContent('#codeText'));await modal(a,'saveName');
 await click(b,'[data-val=sent]');await act(b,'approveFriend');
 if(!baseline)await require('./StudioRoutes.cjs').confirmFriend(b);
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
async function enterThread(p){
 if(await ui(p,'#compose').isVisible())return;
 await click(p,'.navlist [data-val=friends]');await click(p,'[data-val=all]');
 await click(p,'.friend-row [data-do=dm]');await show(p,'#compose');
}
async function take(p,expectFailure=false){
 await act(p,'takeCall');
 await show(p,'#dialog[open] [data-id="D02.grant"]');
 assert(!await p.evaluate(()=>fixture.noise.some(({track})=>track.readyState==='live')));
 await modal(p,'mediaGrant');
 if(expectFailure){
  await show(p,'#dialog[open] [data-id="D04.retry"]');
  await modal(p,'close');
 }
}
async function confirmPhone(from){
 if(await from.evaluate(()=>!!window.frameRoomAndroid)){
  await click(from,'#dialog[open] [data-id="D05.grant"]');
 }
}
async function transfer(from,to,friend,sid,count=1){
 await show(to,'[data-do=takeCall]:enabled');
 assert(await from.evaluate(s=>voice.scope()?.sid===s,sid));
 assert(!await ui(to,dockSelector).isVisible());
 await take(to);await confirmPhone(from);
 await show(to,dockSelector);await gone(from,dockSelector);
 await both(to,friend,async p=>{
  await audio(p,count);
  assert(await p.evaluate(([s,n])=>voice.scope()?.sid===s&&new Set(voice.scope().ids).size===n,[sid,count]));
 });
 assert(!await from.evaluate(()=>fixture.noise.some(({track})=>track.readyState==='live')));
}
async function pair(pc,phone){
 await toPin(pc,phone,true);await modal(phone,'installLogin');
 await show(phone,'.my-face .online');await dismiss(pc);
 await enterThread(phone);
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
 await click(host,row+' .jump');await show(host,dockSelector);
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
   assert.equal(await p.locator('#frameLumo .tile[data-camera]').count(),2);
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
 await phone.reload();await show(phone,'[data-do=takeCall]:enabled');await enterThread(phone);
 await audio(pc);
 await both(pc,friend,async p=>{
  await dock(p,'toggleChat');await show(p,'#compose');
 });
 await friend.waitForFunction(()=>network.links.size===1&&network.standby.size===1);
 await phone.fill('#compose','Проверка во время звонка');await phone.press('#compose','Enter');
 await show(phone,'.history article:has-text("Проверка во время звонка")');
 await both(pc,friend,p=>show(p,'.history article:has-text("Проверка во время звонка")'));
 await phone.evaluate(()=>window.deny=true);await take(phone,true);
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
 await take(phone,true);await phone.waitForFunction(()=>window.failedCandidate);
 await show(phone,'[data-do=takeCall]:enabled');
 assert(!await phone.evaluate(()=>fixture.noise.some(({track})=>track.readyState==='live')));
 assert(await pc.evaluate(s=>voice.scope().sid===s,sid));
 await audio(pc);await audio(friend);
 console.log('PASS rejected candidate leaves old session intact, temporary input released');
 console.log('PASS reopening keeps the original call, chat from phone, microphone denial preserves PC');
 await pc.evaluate(()=>window.loseRelease=true);
 await take(phone,true);await pc.waitForFunction(()=>!loseRelease);
 assert(!await phone.evaluate(()=>fixture.pcs.some(pc=>pc.getSenders().some(s=>s.track?.kind==='audio'&&s.track.enabled))));
 await show(phone,'[data-do=takeCall]:enabled');await audio(pc);
 assert(await pc.evaluate(s=>voice.scope().sid===s,sid));
 console.log('PASS lost release receipt rolls back the old gate, no second live sender');
 await transfer(pc,phone,friend,sid);
 console.log('PASS PC to phone, same call, original mic stopped');
 await dock(phone,'toggleChat');await show(phone,'#compose');
 await pc.fill('#compose','Ответ с компьютера');await pc.press('#compose','Enter');
 await both(phone,friend,p=>show(p,'.history article:has-text("Ответ с компьютера")'));
 await friend.fill('#compose','Видно на обоих');await friend.press('#compose','Enter');
 await both(phone,pc,async p=>{
  await show(p,'.history article:has-text("Видно на обоих")');
  assert.equal(await p.locator('#frameLumo .history article:has-text("Видно на обоих")').count(),1);
 });
 console.log('PASS replies from both installations, incoming chat synced once on each during the call');
 await show(pc,'[data-do=takeCall]:enabled');
 await pc.evaluate(()=>fixture.denyMic=true);await take(pc,true);
 assert(await phone.evaluate(s=>voice.scope()?.sid===s,sid));await audio(phone);
 await pc.evaluate(()=>fixture.denyMic=false);
 await dock(phone,'mic');await show(phone,muted);
 await pc.waitForFunction(()=>window.voice&&document.getElementById('frameLumo').shadowRoot.querySelector('[data-do=takeCall]:enabled'));
 await take(pc);
 await show(phone,'#dialog[open] [data-id="D05.deny"]');
 await click(phone,'#dialog[open] [data-id="D05.deny"]');
 await show(pc,'#dialog[open] [data-id="D04.retry"]');await modal(pc,'close');
 assert(await phone.evaluate(s=>voice.scope()?.sid===s,sid));
 await take(pc);await confirmPhone(phone);await show(pc,muted);await gone(phone,dockSelector);
 assert(!await pc.evaluate(()=>fixture.noise.some(({track})=>track.readyState==='live')));
 for(const [from,to] of [[pc,phone],[phone,pc]]){
  await show(to,'[data-do=takeCall]:enabled');await take(to);await confirmPhone(from);
  await show(to,muted);await gone(from,dockSelector);
  assert(await to.evaluate(s=>voice.scope()?.sid===s,sid));
  assert(!await to.evaluate(()=>fixture.noise.some(({track})=>track.readyState==='live')));
 }
 await dock(pc,'mic');await both(friend,pc,p=>audio(p));
 assert(await pc.evaluate(s=>voice.scope()?.sid===s,sid));
 console.log('PASS muted moves in both directions keep the microphone closed, explicit unmute resumes Opus');
 await dock(friend,'leave');await gone(pc,dockSelector);
 console.log('PASS phone to PC and remote hangup');
 await channelMove(pc,phone,friend);
}
async function checkOutage(pc,phone,friend){
 await open(pc,'Компьютер',false);await friends(pc,friend);await pair(pc,phone);
 const sid=await talk(pc,friend);
 for(const [active,other,key] of [[pc,phone,'W136'],[phone,pc,'A016']]){
  await show(other,'[data-do=takeCall]:enabled');
  // Keep chat, the paired device and the authenticated control transport
  // available while simulated loss affects only the recovery handshake.
  await both(active,friend,p=>p.evaluate(()=>{window.suppressResume=true;window.droppedResume=0;}));
  await both(active,friend,p=>p.evaluate(()=>{
   const peer=fixture.pcs.find(pc=>pc.connectionState==='connected'&&pc.getSenders().some(s=>s.track?.kind==='audio'));
   if(!peer)return;
   const lost=peer.onconnectionstatechange;peer.close();lost();
  }));
  await show(active,'[data-id="D06.retry"]');await show(other,'[data-do=takeCall]:disabled');
  await active.waitForFunction(()=>window.droppedResume>0);
  assert(await active.evaluate(s=>voice.scope()?.sid===s,sid));
  if(process.env.FR_LUMO_OUT){
   await active.setViewportSize(active===pc?{width:1440,height:900}:{width:390,height:844});
   await active.screenshot({path:require('node:path').join(process.env.FR_LUMO_OUT,key+'.png'),animations:'disabled'});
  }
  if(active===pc){
   await both(active,friend,p=>p.evaluate(()=>window.suppressResume=false));
   await act(active,'mediaRetry');await both(active,friend,p=>audio(p));
   await transfer(pc,phone,friend,sid);
   console.log('PASS D06 blocked move while recovering, manual retry with the original SID restores voice');
  }else{
   await act(active,'mediaRetry');
   await active.waitForFunction(()=>!voice.scope(),undefined,{timeout:43000});
   await gone(active,dockSelector);await gone(other,'[data-do=takeCall]');
   assert(!await active.evaluate(()=>fixture.noise.some(({track})=>track.readyState==='live')));
   console.log('PASS D06 timeout closes the microphone and withdraws the handoff on the other installation');
  }
 }
}
async function checkSpeakers(phone,friend,mesh=false){
 if(mesh){
  // The same Android surface falls back to an authenticated personal path
  // when the full-media route is unavailable.
  await both(phone,friend,p=>p.waitForFunction(()=>window.routes?.current(Object.keys(book().contacts)[0])?.state().phase==='online'));
  await phone.evaluate(()=>window.frameRoomFullMedia=false);
 }
 const tiles='#frameLumo .phTile[data-camera]',wave='.frPeerMic[data-state=wave] .speaking';
 const peer=phone.locator(tiles).filter({hasText:'Друг'}),self=phone.locator(tiles).filter({hasText:'Вы'});
 await act(phone,'join','.topbar ');await show(friend,'#dialog[open] [data-do=accept]');
 await phone.waitForFunction(()=>routeTest.active);
 assert.deepEqual(await phone.evaluate(()=>callPower),[[true,false]]);
 await modal(friend,'accept');
 if(mesh)await both(phone,friend,p=>p.waitForFunction(()=>routes.current(Object.keys(book().contacts)[0])?.state().call==='active'));
 else await both(phone,friend,p=>audio(p));
 await phone.waitForFunction(()=>routeTest.proximity);
 // Read both live tiles in the same frame, after the first call layout has
 // settled. Verify actual animation progress rather than just CSS names.
 await phone.waitForFunction(()=>{
  const root=document.getElementById('frameLumo').shadowRoot;
  const active=[...root.querySelectorAll('.phTile.talk[data-camera]')];
  const running=(el,name)=>el?.getAnimations().some(a=>
   a.animationName===name&&a.playState==='running'&&a.currentTime>100);
  return active.length===2&&active.every(el=>{
   const bars=[...el.querySelectorAll('.frPeerMic[data-state=wave] .speaking i')];
   return running(el.querySelector('.phVideo>.av'),'phoneVoiceHalo')&&
    bars.length===5&&bars.every(b=>running(b,'phoneVoiceLevel'));
  });
 });
 await phone.emulateMedia({reducedMotion:'reduce'});
 await phone.waitForFunction(()=>{
  const tile=document.getElementById('frameLumo').shadowRoot.querySelector('.phTile.talk');
  const av=tile?.querySelector('.phVideo>.av'),bar=tile?.querySelector('.speaking i');
  return av&&bar&&getComputedStyle(av).outlineStyle==='solid'&&
   !av.getAnimations().length&&!bar.getAnimations().length;
 });
 await phone.emulateMedia({reducedMotion:'no-preference'});
 // Stop only the synthetic samples. No mute or signalling change.
 await phone.evaluate(()=>fixture.noise.at(-1).track.enabled=false);
 await self.locator('.frPeerMic[data-state=mic]').waitFor();
 assert(!(await self.evaluate(el=>el.classList.contains('talk'))));
 await peer.locator(wave).waitFor();
 if(!mesh&&process.env.FR_LUMO_OUT)await phone.screenshot({path:require('node:path').join(process.env.FR_LUMO_OUT,'Android-speaking.png')});
 await phone.evaluate(()=>fixture.noise.at(-1).track.enabled=true);
 await self.locator(wave).waitFor();
 await dock(friend,'mic');await peer.locator('.frPeerMic[data-state=mute]').waitFor();
 assert(!(await peer.evaluate(el=>el.classList.contains('talk'))));
 await dock(friend,'mic');await peer.locator(wave).waitFor();
 await dock(phone,'mic');await self.locator('.frPeerMic[data-state=mute]').waitFor();
 assert.deepEqual(await phone.evaluate(()=>callPower),[[true,false],[true,true]]);
 await dock(phone,'mic');await self.locator(wave).waitFor();
 console.log('PASS phone DM',mesh?'Mesh':'WebRTC','local/remote animated speech, silence, mute, reduced motion, no per-speech native messages');
 if(mesh){
  await dock(phone,'leave');await gone(friend,dockSelector);
  await phone.waitForFunction(()=>!routeTest.active&&!routeTest.proximity);
  return;
 }
 await dock(phone,'cam');await show(phone,'[data-local-camera]');
 await phone.waitForFunction(()=>!routeTest.proximity);
 await modal(phone,'close');await phone.waitForFunction(()=>routeTest.proximity);
 await dock(phone,'cam');await show(phone,'[data-local-camera]');await modal(phone,'startVideo');
 await phone.waitForFunction(()=>!routeTest.proximity);await received(friend,1,1);
 await self.locator(wave).waitFor();
 await dock(phone,'cam');await phone.waitForFunction(()=>routeTest.proximity);
 await dock(friend,'cam');await modal(friend,'startVideo');await received(phone,1,1);
 await phone.waitForFunction(()=>!routeTest.proximity);await peer.locator(wave).waitFor();
 await dock(friend,'cam');await phone.waitForFunction(()=>routeTest.proximity);
 await dock(phone,'share');await modal(phone,'systemSource');await show(phone,'.fr-preview');await modal(phone,'start');
 await show(friend,'.call-offer');await phone.waitForFunction(()=>!routeTest.proximity);
 await phone.evaluate(()=>window.osStop());await show(phone,'#dialog[open] [data-do=pickAgain30]');
 await modal(phone,'close');await phone.waitForFunction(()=>routeTest.proximity);
 await dock(friend,'share');await modal(friend,'systemSource');await show(friend,'.fr-preview');await modal(friend,'start');
 await act(phone,'watchShare','.call-body ');await phone.waitForFunction(()=>fixture.film()?.videoWidth>0);
 await phone.waitForFunction(()=>!routeTest.proximity);
 await act(friend,'stop','.capture ');await phone.waitForFunction(()=>routeTest.proximity);
 await dock(friend,'leave');await gone(phone,dockSelector);
 await phone.waitForFunction(()=>!routeTest.active&&!routeTest.proximity);
 console.log('PASS phone proximity gated by answer, preview, camera, screen sharing in both directions, remote hangup');
}
async function checkOutput(phone,friend){
 await phone.evaluate(()=>FrameRoomBack());await click(phone,'.navlist [data-val=account]');await act(phone,'soundSettings');
 await show(phone,'#voiceOut:enabled');
 const choices=await ui(phone,'#voiceOut').evaluate(el=>[...el.options].map(o=>o.text));
 assert.deepEqual(choices,['Автоматически','Телефон','Громкая связь','Проводные наушники','Bluetooth']);
 await ui(phone,'#voiceOut').selectOption('speaker');await modal(phone,'voiceSave');await gone(phone,'#dialog[open]');
 await phone.waitForFunction(()=>routeTest.saved==='speaker'&&!routeTest.active);
 await enterThread(phone);const sid=await talk(phone,friend);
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
 await dock(phone,'leave');await gone(friend,dockSelector);
 await phone.waitForFunction(()=>!routeTest.active&&!routeTest.selected);
 console.log('PASS settings, quick output, 320px width, Bluetooth removal, unchanged audio session, call release');
}
async function run(mode){
 const {browser,participant,server,errors}=await openClients();
 const phone=await participant('Phone',{hybrid:true,friends:true,androidWeb:process.env.FR_FULL_WEB});
 const friend=await participant('Friend',{hybrid:true,friends:true});
 try{
  if(mode==='--paired'||mode==='--guest'||mode==='--offline'){
   const pc=await participant('PC',{hybrid:true,friends:true});
   await Promise.all([open(phone,null,true),open(friend,'Друг',false)]);
   if(mode==='--guest')await checkGuest(pc,phone,friend,await participant('Third',{hybrid:true,friends:true}));
   else if(mode==='--offline')await checkOutage(pc,phone,friend);
   else await checkMove(pc,phone,friend);
   assert.deepEqual(errors,[]);return;
  }
  await Promise.all([open(phone,'Телефон',true),open(friend,'Друг',false)]);
  await friends(phone,friend);
  if(mode==='--speakers'||mode==='--mesh-speakers'){
   await checkSpeakers(phone,friend,mode==='--mesh-speakers');assert.deepEqual(errors,[]);return;
  }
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
   await both(phone,friend,p=>gone(p,dockSelector));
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
  await dock(friend,'leave');await gone(phone,dockSelector);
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
 for(const mode of process.argv.length>2?[process.argv[2]]:['--network','--paired','--guest','--output','--speakers','--mesh-speakers'])await run(mode);
}
suite().catch(err=>{console.error(err);process.exitCode=1;});
