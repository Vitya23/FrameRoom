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
  // Observe verification failures without inspecting identities or the SDP.
  const sec=window.FrameCallSecurity;
  window.FrameCallSecurity=Object.freeze({...sec,async verifyMedia(...args){
   try{
    const ret=await sec.verifyMedia(...args);
    // Associate a connection with the authenticated peer only after the
    // production certificate and transport verification has succeeded.
    (window.verifiedCallPeers??=new WeakMap()).set(args[0],{id:args[2],sid:args[3]});
    events.push('verified media');return ret;
   }catch(e){
    const hint=['Missing identity','Unexpected call tracks','Unexpected media transport',
     'DTLS not connected','Ambiguous certificate report','DTLS identity mismatch'].includes(e.message)?e.message:e.name;
    events.push('verification rejected '+hint+' '+args[0].getTransceivers().map(t=>t.sender.transport?.state||'-').join('/'));throw e;
   }
  }});
  const make=createFrameVoice;
  window.createFrameVoice=api=>{
   const draw=api.draw;
   api.draw=(...args)=>{try{return draw(...args);}catch(e){note('draw failed '+e.name);throw e;}};
   const send=api.send,account=api.account;
   const event=(dir,m)=>{if(m&&!['ice','status'].includes(m.type))note(dir+m.type+' '+(m.rev||0));};
   api.account=m=>{
    if(m.type==='release'&&window.loseRelease){
     window.loseRelease=false;return true;
    }
    return account(m);
   };
   api.send=(id,m,slot,...args)=>{
    if(m.type==='leave'||m.type==='end')note(new Error().stack.split('\n').slice(2,6)
     .map(line=>line.trim().split(' (')[0]).filter(line=>/^[a-zA-Z .]+$/.test(line)).join(' '));
    if(window.suppressResume&&m.type==='ready'){
     window.droppedResume=(window.droppedResume||0)+1;return true;
    }
    if(m.type==='status')window.lastStatus={id,m,slot};
    if(m.type==='offer'&&window.replaceDuringOffer){
     // A second authenticated channel wins just as the offer on the old
     // one is lost. Neither endpoint should need a fresh invitation.
     window.replaceDuringOffer=false;window.interrupted=m.rev||0;
     network.s.view((slot?'pfa':'pf4')+id);
     return true;
    }
    const ok=send(id,m,slot,...args);event(ok?'>':'x',m);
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
 if(process.argv.includes('--late-dtls'))await p.addInitScript(()=>{
  // Keep only the JS state property stale. Native DTLS, remote certificates,
  // the selected ICE pair, WebRTC statistics and all Opus packets are real.
  const late=window.lateTransports=new Set(),proto=RTCDtlsTransport.prototype;
  const descriptor=Object.getOwnPropertyDescriptor(proto,'state');
  Object.defineProperty(proto,'state',{...descriptor,get(){
   const state=descriptor.get.call(this);
   if(state!=='connected')return state;
   late.add(this);return 'connecting';
  }});
 });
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
async function groupTab(p,page='channels'){
 const target='.navlist [data-val='+page+']';
 if(!await ui(p,target).isVisible())await p.evaluate(()=>window.FrameRoomBack?.());
 await click(p,target);
}
async function channel(host,guest,name,other,withThird=true){
 await both(host,guest,async p=>{
  await p.setViewportSize({width:1100,height:710});
  await groupTab(p);
 });
 await act(host,'newgroup');await host.fill('#newName','Группа');await modal(host,'saveName');
 await act(host,'more');await act(host,'addMembers');
 await click(host,'#dialog [data-do=select]:has-text("'+name+'")');
 if(other)await click(host,'#dialog [data-do=select]:has-text("Третий")');
 await modal(host,'saveMembers');
 await show(guest,'.group-indent .channel-section.text');
 if(!await ui(host,'.group-block [data-do=newchannel]').isVisible())await groupTab(host);
 await click(host,'.group-block [data-do=newchannel]');await click(host,'#dialog [data-do=kind][data-val=voice]');
 await host.fill('#newName','Игровая');await modal(host,'saveName');await show(host,'.voice-lobby');
 const row='.group-indent .channel-item:has-text("Игровая")';
 if(!await ui(host,row+' .jump').isVisible())await groupTab(host);
 await click(host,row+' .jump');await show(host,dockSelector);
 await show(guest,row+' .channel-person');await click(guest,row+' [data-do=join]');
 await both(host,guest,p=>audio(p));
 if(other&&withThird){
  await click(other,'.navlist [data-val=channels]');
  await show(other,row+' .channel-person');await click(other,row+' [data-do=join]');
  await Promise.all([host,guest,other].map(p=>audio(p,2)));
 }
 return host.evaluate(()=>voice.scope().sid);
}
// Drop or delay only the new membership event. Retain handles to both
// original WebRTC sessions so a second call cannot impersonate continuity.
async function checkArrival(host,second,third,mode){
 const phoneHost=process.argv.includes('--phone-host'),phoneThird=process.argv.includes('--phone-third');
 await Promise.all([open(host,'Ведущий',phoneHost),open(second,'Второй',!phoneHost),open(third,'Третий',phoneThird)]);
 await friends(second,host);
 await groupTab(host,'friends');
 const cold=process.argv.includes('--lose-first-view');
 if(cold)await third.evaluate(()=>{
  const proto=VDONinjaSDK.prototype,view=proto.view;
  proto.view=async function(id){
   if(id.startsWith('pf4')){
    if(!window.lostView){window.lostView=performance.now();return;}
    window.retriedAfter=performance.now()-window.lostView;proto.view=view;
   }
   return view.call(this,id);
  };
 });
 await friends(third,host);
 if(cold){
  const ms=await third.evaluate(()=>window.retriedAfter);
  assert(ms>=8000&&ms<16000,'expected bounded cold invitation retry, got '+ms);
  console.log('PASS lost first invitation lookup, second attempt after',Math.round(ms),'ms');
 }
 if(mode==='--join-reentry'){
  await both(second,third,p=>groupTab(p,'friends'));await friends(second,third);
 }
 const sid=await channel(host,second,'Второй',true,false);
 const row='.group-indent .channel-item:has-text("Игровая")';
 await groupTab(third);await show(third,row+' .channel-person');
 const original=[host,second],all=[host,second,third];
 await Promise.all(original.map(p=>p.evaluate(()=>{
  const pc=fixture.pcs.find(pc=>pc.connectionState==='connected'&&pc.getSenders().some(s=>s.track?.kind==='audio'));
  const link=network.links.get(voice.scope().ids[0]);
  const track=pc.getSenders().find(s=>s.track?.kind==='audio').track;
  const state=window.existingSeat={pc,link,track,losses:0};
  pc.addEventListener('connectionstatechange',()=>{if(pc.connectionState!=='connected')state.losses++;});
  link.dc.addEventListener('close',()=>state.losses++);
 })));
 if(mode==='--join-roster')await host.evaluate(()=>{
  const link=existingSeat.link,send=link.send;
  window.missedRoster=0;
  link.send=m=>{
   if(m.op==='voice'&&m.type==='members'&&m.list.length===2&&missedRoster<2){missedRoster++;return true;}
   return send(m);
  };
 });
 if(mode==='--join-blocked')await host.evaluate(()=>{
  const link=existingSeat.link,send=link.send;
  window.refused=0;
  link.send=m=>{
   if(refused<4&&m.op==='voice'&&m.type==='members'&&m.list.length===2){refused++;return false;}
   return send(m);
  };
 });
 const gap=mode==='--join-early'||mode==='--join-gap-soak';
 if(gap)await second.evaluate(()=>{
  // The new guest's control path is briefly unavailable when its
  // authenticated media check completes. The host path stays online.
  const security=window.FrameCallSecurity;
  window.FrameCallSecurity=Object.freeze({...security,async verifyMedia(...args){
   const value=await security.verifyMedia(...args),id=args[2],link=network.links.get(id);
   if(link&&link!==existingSeat.link)window.verifiedArrivals=(window.verifiedArrivals||0)+1;
   if(!window.briefGap&&link&&link!==existingSeat.link){
    window.briefGap=true;
    const lookup=network.link.bind(network);
    network.link=(peer,slot)=>peer===id?undefined:lookup(peer,slot);
    setTimeout(()=>{
     window.noEarlyInput=args[0].getSenders().every(s=>!s.track)&&!voice.member(voice.scope()?.sid,id);
     network.link=lookup;voice.linkReady(id);
    },180);
   }
   return value;
  }});
 });
 const intact=async()=>{
  for(const p of original)assert(await p.evaluate(s=>{
   const {pc,link,track,losses}=existingSeat;
   return !losses&&voice.scope()?.sid===s&&pc.connectionState==='connected'&&
    network.links.get(link.peer)===link&&link.dc.readyState==='open'&&track.readyState==='live'&&
    pc.getSenders().some(x=>x.track===track&&track.enabled);
  },sid),'existing participant lost the original channel or microphone');
 };
 const runs=mode.endsWith('-soak')?20:mode==='--join-repeat'?5:mode==='--join-reentry'?2:1;
 for(let i=0;i<runs;i++){
  if(gap)await second.evaluate(()=>{window.briefGap=false;window.noEarlyInput=false;window.verifiedArrivals=0;});
  if(i&&!await ui(third,row+' [data-do=join]').isVisible())await groupTab(third);
  await click(third,row+' [data-do=join]');
  await host.waitForFunction(()=>voice.scope()?.ids.length===2||existingSeat.losses>0,undefined,{timeout:10000});
  await intact();
  await Promise.all(all.map(p=>audio(p,2)));
  await intact();
  for(const p of all)assert(await p.evaluate(s=>voice.scope()?.sid===s&&new Set(voice.scope().ids).size===2,sid));
  if(process.argv.includes('--late-dtls')){
   for(const p of all)assert(await p.evaluate(()=>lateTransports.size>=3&&network.links.size>=2&&voice.scope().ids.length===2));
   console.log('PASS live SCTP and media DTLS evidence with stale properties on all three clients');
  }
  if(mode==='--join-roster'){
   const visibleRoster=()=>Promise.all(all.map(p=>p.waitForFunction(()=>{
    const root=document.getElementById('frameLumo').shadowRoot;
    const tiles=[...root.querySelectorAll('.peerTile,.phTile')].filter(t=>t.getClientRects().length);
    const channel=[...root.querySelectorAll('.channel-item')].find(el=>el.innerText.includes('Игровая'));
    const count=channel?.querySelector('.seat-count');
    return tiles.length===3&&new Set(tiles.map(t=>t.dataset.peer)).size===3&&
     tiles.every(t=>t.hasAttribute('data-peer')&&!t.querySelector('.reconnecting')&&!/Подключение|Восстановление/.test(t.innerText))&&
     !channel?.querySelector('.channel-person.connecting')&&(!count||count.textContent.trim()==='3/6');
   },null,{timeout:5000})));
   await visibleRoster();
   assert.equal(await host.evaluate(()=>missedRoster),2);
   for(const p of all)assert(await p.evaluate(()=>voice.scope()?.ids.length===2));
   const target=await third.evaluate(()=>network.me.id);
   await second.evaluate(id=>{
    const link=network.links.get(id);window.droppedGuest=link;
    if(!link||link===existingSeat.link)throw Error('guest link missing');
    link.drop();
   },target);
   await second.waitForFunction(id=>network.links.has(id)&&network.links.get(id)!==droppedGuest,target);
   await Promise.all(all.map(p=>audio(p,2)));await intact();
   for(const p of all)assert(await p.evaluate(s=>voice.scope()?.sid===s&&voice.scope()?.ids.length===2,sid));
   await visibleRoster();
   console.log('PASS all three screens show three peers with no stuck connecting labels before and after recovery');
   console.log('PASS two lost rosters, third guest control loss, six inbound audio paths and original host pair intact');
  }
  if(mode==='--join-progress'){
   // A muted event with advancing inbound audio is not a failed link.
   // A second participant sees only a very brief mute/unmute event.
   await Promise.all(original.map((p,index)=>p.evaluate(brief=>{
    const pc=fixture.pcs.find(c=>c!==existingSeat.pc&&c.connectionState==='connected'&&c.getSenders().some(s=>s.track?.kind==='audio'));
    const track=pc.getReceivers().find(r=>r.track.kind==='audio').track;
    const real=pc.getStats.bind(pc);
    window.controlLink={pc,track,count:0};
    pc.getStats=async target=>target===track?new Map([['rx',{id:'rx',type:'inbound-rtp',kind:'audio',packetsReceived:70+(brief?0:++controlLink.count)}]]):real(target);
    Object.defineProperty(track,'muted',{configurable:true,value:true});track.onmute();
    if(brief)setTimeout(()=>{delete track.muted;track.onunmute();},100);
   },index===1)));
   await host.waitForFunction(()=>controlLink.count>=2,undefined,{timeout:10000});
   await second.waitForTimeout(300);
   for(const p of original)assert(await p.evaluate(()=>{
    const {pc,track}=controlLink;
    delete track.muted;track.onunmute?.();
    return pc.connectionState==='connected'&&network.quality.media===0;
   }));
   await Promise.all(all.map(p=>audio(p,2)));await intact();
   console.log('PASS brief mute and advancing RTP both keep the existing links');
  }
  if(mode==='--join-media'||mode==='--join-ended'){
   await second.evaluate(ended=>{
    const pc=fixture.pcs.find(c=>c!==existingSeat.pc&&c.connectionState==='connected'&&
     c.getSenders().some(s=>s.track?.kind==='audio'));
    const t=pc.getReceivers().find(r=>r.track.kind==='audio').track;
    window.damagedPeer=pc;
    if(ended){
     Object.defineProperty(t,'readyState',{configurable:true,value:'ended'});t.onended();
    }else{
     const real=pc.getStats.bind(pc);
     pc.getStats=async target=>target===t?new Map([['audio',{id:'audio',type:'inbound-rtp',kind:'audio',packetsReceived:52}]]):real(target);
     Object.defineProperty(t,'muted',{configurable:true,value:true});t.onmute();
    }
   },mode==='--join-ended');
   await second.waitForFunction(()=>damagedPeer.connectionState==='closed'&&network.quality.media===1,undefined,{timeout:12000});
   await Promise.all(all.map(p=>audio(p,2)));await intact();
   for(const p of all)assert(await p.evaluate(s=>voice.scope()?.sid===s&&voice.scope()?.ids.length===2,sid));
   assert(await second.evaluate(()=>network.quality.resumed>0));
   console.log('PASS exactly one failed guest media path restored, original host pair and membership intact');
  }
  if(mode==='--join-badges'){
   const out=process.env.FR_UI_SHOTS;
   for(const p of all){
    if(await ui(p,'[data-do=minCall]:visible').isVisible())await act(p,'minCall');
    if(await ui(p,'[data-do=list30]:visible').isVisible())await act(p,'list30');
    if(!await ui(p,'.group-indent .channel-section.text').isVisible())await groupTab(p);
   }
   await click(third,'.group-indent .channel-section.text [data-do=room]');
   await third.fill('#compose','Встреча вечером');await act(third,'send','.composer ');
   for(const [i,p] of original.entries()){
    const mobile=i===Number(!phoneHost);
    if(mobile)await p.setViewportSize({width:390,height:844});
    const mark='[data-do=server30]';
    await show(p,mark+' .inVoice:text-is("3") svg[data-icon=friends]');
    await show(p,mark+' .newPosts:text-is("1") svg[data-icon=chat]');
    assert(await ui(p,mark).evaluate(b=>{
     const rect=k=>b.querySelector('.'+k).getBoundingClientRect(),v=rect('inVoice'),m=rect('newPosts');
     return m.bottom<v.top&&Math.min(v.width,m.width)>24&&v.x>=0&&m.x>=0;
    }));
    assert(await ui(p,row+' .seat-count').evaluate(e=>e.offsetHeight<24&&e.scrollWidth<=e.clientWidth+1),'voice count must fit a single line');
    if(out)await p.screenshot({path:require('node:path').join(out,mobile?'group-android.png':'group-pc.png')});
    await click(p,'.group-indent .channel-section.text [data-do=room]');
    if(mobile)await act(p,'list30');
    await gone(p,mark+' .newPosts');await show(p,mark+' .inVoice:text-is("3")');
   }
   await intact();
   console.log('PASS independent people/message badges on Windows and Android, read clears only the chat badge');
   return;
  }
  if(mode==='--join-blocked')assert.equal(await host.evaluate(()=>refused),4);
  if(gap)assert(await second.evaluate(()=>briefGap&&noEarlyInput&&verifiedArrivals>=2));
  const miss=mode==='--join-reentry'&&!i;
  if(miss){
   const target=await second.evaluate(()=>network.me.id);
   for(const [p,type] of [[host,'members'],[third,'leave']])await p.evaluate(({target,type})=>{
    const link=network.links.get(target),send=link.send;
    link.send=m=>{
     if(m.op==='voice'&&m.type===type){link.send=send;window.withheld=true;return true;}
     return send(m);
    };
   },{target,type});
  }
  await dock(third,'leave');
  await third.waitForFunction(()=>fixture.noise.every(n=>n.track.readyState==='ended'));
  await third.evaluate(async()=>{
   for(const n of fixture.noise.splice(0)){n.src.stop();await n.ctx.close();}
   fixture.pcs=fixture.pcs.filter(pc=>pc.connectionState!=='closed');
  });
  if(mode.endsWith('-soak')&&i%5===4)console.log('Completed arrivals',i+1);
  if(miss){
   await host.waitForFunction(()=>window.withheld&&voice.scope()?.ids.length===1);
   assert(await third.evaluate(()=>window.withheld));
  }else await Promise.all(original.map(p=>audio(p)));
  await intact();
 }
 await dock(second,'leave');await dock(host,'leave');
 console.log('PASS',mode,runs,'third arrivals, original PCs and input uninterrupted, three-way Opus');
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
 const watched=[phone,friend];
 try{
  if(mode.startsWith('--join-')){
   const third=await participant('Third',{hybrid:true,friends:true,
    androidWeb:process.argv.includes('--phone-third')?process.env.FR_FULL_WEB:undefined});
   watched.push(third);
   if(process.argv.includes('--phone-host'))await checkArrival(phone,friend,third,mode);
   else await checkArrival(friend,phone,third,mode);
   assert.deepEqual(errors,[]);return;
  }
  if(mode==='--paired'||mode==='--guest'||mode==='--offline'){
   const pc=await participant('PC',{hybrid:true,friends:true});
   watched.push(pc);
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
  if(mode==='--route'){
   await both(phone,friend,p=>p.waitForFunction(()=>window.routes?.current(Object.keys(book().contacts)[0])?.state().phase==='online'));
   await phone.evaluate(()=>{
    const id=Object.keys(book().contacts)[0],path=routes.current(id),send=path.send;
    window.original=network.links.get(id);window.pathDrops=0;
    path.send=m=>{
     if(m.op==='chat'&&m.body?.body?.text==='Смена маршрута'){pathDrops++;return true;}
     return send(m);
    };
   });
   const line='Смена маршрута';
   await phone.fill('#compose',line);await phone.press('#compose','Enter');
   await ui(friend,'.entry.msg:has-text("'+line+'")').waitFor({timeout:5000});
   await ui(phone,'.msg-state:is(.delivered,.read)').waitFor({timeout:5000});
   assert(await phone.evaluate(()=>pathDrops===1&&network.quality.rerouted===1&&network.links.get(original.peer)===original&&routes.online(original.peer)));
   await phone.fill('#compose','После смены');await phone.press('#compose','Enter');
   await show(friend,'.entry.msg:has-text("После смены")');
   assert.equal(await friend.locator('#frameLumo .entry.msg:has-text("Смена маршрута")').count(),1);
   assert.deepEqual(errors,[]);console.log('PASS stalled automatic route, same authenticated installation, original Mesh still online');return;
  }
  if(mode==='--initial')await both(phone,friend,p=>p.evaluate(()=>window.replaceDuringOffer=true));
  const sid=await talk(phone,friend);
  if(mode==='--initial'){
   const states=await both(phone,friend,p=>p.evaluate(()=>[window.interrupted,voice.scope()?.sid,network.quality.resumed]));
   assert(states.some(([rev])=>rev===0)&&states.every(([,s])=>s===sid));
   assert(states.some(([,s,n])=>n>0));assert.deepEqual(errors,[]);
   await dock(friend,'leave');await gone(phone,dockSelector);
   console.log('PASS authenticated replacement during first offer, original SID and two-way Opus');return;
  }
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
  for(const p of watched)console.error(await p.evaluate(async()=>({
   capture:fixture.noise.map(n=>[n.ctx.state,n.track.readyState,n.track.enabled]),
   media:await Promise.all(fixture.pcs.filter(pc=>pc.connectionState==='connected'&&pc.getTransceivers().length)
    .map(async pc=>({tx:pc.getSenders().map(s=>s.track?.readyState),dtls:pc.getTransceivers().map(t=>t.sender.transport?.state),
     audio:[...(await pc.getStats()).values()].filter(r=>r.kind==='audio'&&['outbound-rtp','inbound-rtp'].includes(r.type))
      .map(r=>[r.type,r.packetsSent??r.packetsReceived,r.totalAudioEnergy>0])}))),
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
if(require.main===module)suite().catch(err=>{console.error(err);process.exitCode=1;});
module.exports={open,friends,groupTab,act,modal,show,click,ui,dock,dockSelector};
