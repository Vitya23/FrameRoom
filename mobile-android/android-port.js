// The signed main page is the only owner of the private Android port.
// Native code checks the document, the current gesture and OS consent again.
(()=>{
 'use strict';
 if(window!==top||location.href!=='https://appassets.androidplatform.net/')return;
 let port,generation=0,pending,display,exporting,roomLease=0,serial=0;
 let background=false,permissionRequest=null,updateStatus=null,routes=null;
 function watchRoutes(watch){send({op:'callRoutes',watch:!!watch});}
 function chooseRoute(id,save=false){
  if(!port||!foreground()||!gesture()||typeof id!=='string'||
     id&&!routes?.devices?.some(d=>d.id===id))return false;
  return send({op:'callRoutes',id,save:!!save});
 }
 function updateApp(command){
  if(!['check','download','cancel'].includes(command)||!port||!foreground()||!gesture())return false;
  send({op:'appUpdate',command});
  return true;
 }
 function requestAlerts(){
  if(permissionRequest||!port||background||document.hidden||!navigator.userActivation.isActive)return Promise.resolve(false);
  return new Promise(resolve=>{
   const finish=ok=>{clearTimeout(timer);permissionRequest=null;resolve(ok===true);};
   const timer=setTimeout(()=>finish(false),60000);
   permissionRequest=finish;send({op:'requestAlerts'});
  });
 }
 let accountScan=null;
 function scanAccount(computer=false){
  if(accountScan||!port||!foreground()||!gesture())return Promise.resolve('');
  return new Promise(resolve=>{
   accountScan=value=>{accountScan=null;resolve(typeof value==='string'&&(computer?/^FR4-[\w-]{43}$/:/^FR3-[\w-]{43}$/).test(value)?value:'');};
   send({op:'scanAccount',computer});
  });
 }
 // No profile IDs, files or session keys cross the notification boundary.
 let ring=null,fullScreen=null,capabilities=null;
 let pushCapabilities=null,pushOpen=null,callbackTap=null,callbackAudio='';
 const pushPending=new Map(),taken=new Set(),cancelled=new Set(),claimed=new Set(),claiming=new Set();
 const visible=()=>!background&&!document.hidden;
 const foreground=()=>visible()&&document.hasFocus();
 let delivery='',webStep='',appStep='';
 function pushStage(stage){
  if(!delivery||stage===appStep||!/^(ready|profile|friend|waiting|dialling|signalled|ring|accepted|mismatch|busy|late|cancel)$/.test(stage))return;
  appStep=stage;send({op:'pushOpenStage',rid:delivery,layer:'app',stage});
 }
 function webStage(stage){
  if(!delivery||stage===webStep)return;
  webStep=stage;send({op:'pushOpenStage',rid:delivery,layer:'web',stage});
 }
 const pushId=s=>typeof s==='string'&&/^[a-f0-9]{32}$/.test(s);
 function validRef(m){
  return pushId(m?.id)&&typeof m.grantHash==='string'&&/^[a-f0-9]{64}$/.test(m.grantHash);
 }
 function remember(set,key){
  set.add(key);
  if(set.size>64)set.delete(set.values().next().value);
 }
 function openFailure(m){
  const local=m?.kind==='missed'||m?.kind==='callback';
  if(!pushCapabilities||!validRef(m)||!Number.isSafeInteger(m.until))return 'invalid';
  if(local?!pushCapabilities.missed||!pushCapabilities.openAck:!['call','message'].includes(m.kind))return 'invalid';
  if(pushCapabilities.openAck&&(!pushId(m.delivery)||!pushId(m.profile)||m.profile!==pushCapabilities.profile))return 'profile';
  const left=m.until-Date.now();
  if(left<=0)return 'expired';
  if((local||m.kind==='call')&&left>37000)return 'invalid';
  if(m.kind==='call'&&cancelled.has(m.grantHash+m.id))return 'cancel';
  return '';
 }
 const validOpen=m=>!openFailure(m);
 function acknowledge(m){
  if(pushCapabilities?.openAck)send({op:'pushOpenAck',rid:m.delivery,id:m.id,grantHash:m.grantHash});
 }
 function takePushOpen(){
  if(!foreground()||!validOpen(pushOpen))return null;
  if(pushOpen.kind==='call'&&claiming.has(pushOpen.grantHash+pushOpen.id))return null;
  const action=pushOpen;pushOpen=null;
  callbackTap=action.kind==='callback'?action:null;
  if(pushCapabilities.openAck){
   if(action.kind==='call')remember(claimed,action.grantHash+action.id);
   remember(taken,action.delivery);webStage('taken');acknowledge(action);
  }
  return action;
 }
 // Only the synchronous start of this user-requested audio call can
 // consume the native tap. No lease is left for a later recording or video.
 function runCallback(action,start){
  if(!action||action!==callbackTap||!foreground()||!validOpen(action))return false;
  callbackAudio=action.delivery;
  try{return start();}finally{callbackAudio='';}
 }
 function takeCallbackAudio(){
  if(!callbackAudio||!foreground())return;
  const delivery=callbackAudio;callbackAudio='';callbackTap=null;return delivery;
 }
 function notifyOpen(){
  if(!pushOpen)return;
  const reason=openFailure(pushOpen);
  if(reason){pushOpen=null;webStage(reason);return;}
  webStage(background?'background':document.hidden?'hidden':!document.hasFocus()?'blur':'queued');
  // The direct ring might already exist. In a visible, unfocused WebView
  // the app may request an exact native claim, never take an unfocused tap.
  if(foreground()||visible()&&pushOpen.kind==='call'&&pushCapabilities.claim)
   window.dispatchEvent(new Event('frameroomopen'));
 }
 window.addEventListener('focus',notifyOpen);
 document.addEventListener('visibilitychange',notifyOpen);
 function push(op,fields={}){
  const local=['pushMissed','pushMissedStored','pushMissedRead','pushCallHandled'].includes(op);
  if(!port||!pushCapabilities||!local&&!['pushOut','pushMedia','pushProfile','pushEnable','pushDisable','pushSync','pushSeen','pushPull','pushAck','pushDiscard','pushDesktopPut','pushClaim'].includes(op))return Promise.resolve({ok:false});
  if(local&&(!pushCapabilities.missed||!pushId(fields.profile)||fields.profile!==pushCapabilities.profile||
    op!=='pushMissed'&&!validRef(fields)))return Promise.resolve({ok:false});
  const target=pushCapabilities.target;
  const media=op==='pushMedia',card=op==='pushProfile';
  if(card&&(!pushId(fields.profile)||fields.profile!==pushCapabilities.profile||!target||
    target!==fields.request?.target||!['profileHead','profileGet','profilePut'].includes(fields.request.op)))
   return Promise.resolve({ok:false,error:'profile'});

  if(media){
   const action=fields.request?.op,owner=pushCapabilities.profile;
   if(!['mediaStart','mediaPut','mediaGet','mediaAck'].includes(action))
    return Promise.resolve({ok:false,error:'invalid',retryable:false});
   if(!pushId(fields.profile)||(owner?owner!==fields.profile:action==='mediaGet'))
    return Promise.resolve({ok:false,error:'profile',retryable:false});
  }
  const claim=op==='pushClaim',ref=claim?fields.grantHash+fields.id:'';
  if(claim){
   if(!visible()||!pushCapabilities.claim||fields.profile!==pushCapabilities.profile||!validRef(fields)||
      cancelled.has(ref)||claimed.has(ref)||claiming.has(ref))return Promise.resolve({ok:false});
   claiming.add(ref);
  }
  const rid=crypto.randomUUID().replaceAll('-','');
  return new Promise(resolve=>{
   const done=value=>{
    clearTimeout(timer);pushPending.delete(rid);
    if((local||card)&&(fields.profile!==pushCapabilities.profile||pushCapabilities.target!==target)){
     resolve({ok:false,error:'profile'});return;
    }
    if(media&&(pushCapabilities.profile||fields.request.op==='mediaGet')&&fields.profile!==pushCapabilities.profile){
     resolve({ok:false,error:'profile',retryable:false});return;
    }
    if(claim){
     claiming.delete(ref);
     if(value.ok===true){
      remember(claimed,ref);
      if(pushOpen?.kind==='call'&&pushOpen.grantHash+pushOpen.id===ref)pushOpen=null;
     }
     resolve({ok:value.ok===true&&!cancelled.has(ref)&&visible()&&fields.profile===pushCapabilities.profile});return;
    }
    resolve(value);
   };
   const sending=media||card||op==='pushOut'&&fields.request?.op==='send'&&['message','call'].includes(fields.request.kind);
   const timer=setTimeout(()=>done({ok:false,error:'timeout',...sending&&{retryable:true}}),claim?500:op==='pushEnable'?185000:media||card?40000:16000);
   pushPending.set(rid,done);
   if(!send({...fields,op,rid}))done({ok:false,error:'invalid',retryable:false});
  });
 }
 // The WebView retains identities, membership snapshots and callbacks.
 // Android receives opaque handles, never a group address or participant list.
 const notices=new Map(),usedReplies=new Set();
 let replyHandler=null;
 function replyReady(handler){
  replyHandler=typeof handler==='function'?handler:null;
  if(!replyHandler){notices.clear();usedReplies.clear();}
  send({op:replyHandler?'quickReady':'quickEnd'});
 }
 function retireNotice(thread,mid){
  const item=notices.get(thread);
  if(!item||!item.history.includes(mid))return;
  if(item.mid===mid)notices.delete(thread);
  else item.history=item.history.filter(id=>id!==mid);
  send({op:'retireNotice',token:item.token,latest:item.mid===mid});
 }
 async function quickReply(m){
  const token=m.token,action=m.action??'reply';
  if(typeof token!=='string'||!/^(?:[a-f0-9]{64}|[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12})$/.test(token)||usedReplies.has(token))return;
  remember(usedReplies,token);
  let ok=false;
  try{
   const left=m.until-Date.now();
   if(!replyHandler||!Number.isSafeInteger(m.until)||left<=0||left>25000||!['reply','read','snooze'].includes(action))return;
   if(action==='reply'&&(typeof m.text!=='string'||!m.text.trim()||m.text.length>500||/[\u0000-\u001f\u007f-\u009f]/.test(m.text)))return;
   if(token.length===64){
    if(!pushCapabilities?.target||!validRef(m)||!pushId(m.profile)||pushCapabilities.profile!==m.profile)return;
    ok=await replyHandler(m);
   }else{
    const item=[...notices.values()].find(n=>n.token===token);
    if(!item?.actions||action==='reply'&&!item.reply||Date.now()>=item.until)return;
    item.actions=false;
    ok=await item.respond(action,m.text);
   }
  }catch{}finally{send({op:'quickResult',token,ok:ok===true});}
 }
 const preview=(value,max)=>Array.from(String(value||'').slice(0,2*max)
  .replace(/[\u0000-\u001f\u007f-\u009f\u061c\u200b\u200e\u200f\u2028-\u202e\u2066-\u2069\ufeff\s]+/gu,' ').trim()).slice(0,max).join('');
 function withArt(options,deliver){
  if(!options?.media){deliver({});return;}
  let sent=false;
  const done=([avatar,thumb]=[])=>{
   if(sent)return;sent=true;clearTimeout(timer);
   const art={};
   for(const [k,v] of Object.entries({avatar,thumb}))
    if(typeof v==='string'&&v.length<=4200&&v.startsWith('data:image/webp;base64,'))art[k]=v;
   deliver(art);
  };
  const timer=setTimeout(done,110);
  options.media.then(done,()=>done());
 }
 function showRing(){
  if(!ring||!background||ring.handled||ring.requested)return;
  const active=ring;active.requested=true;
  withArt(active.options,art=>{
   if(active!==ring||ring.handled)return;
   active.requested=false;
   const remaining=active.until-Date.now();
   if(background&&remaining>0)send({op:'privateNotice',kind:'call',token:active.token,name:active.name,...art,
    pushId:pushCapabilities?active.pushId:undefined,remaining:Math.min(32000,remaining)});
  });
 }
 function privateNotice(kind,name='',text='',respond,locked,pushId,until,reply=true,options={}){
  if(!port)return;
  if(kind==='clear'){ring=null;notices.clear();send({op:'privateNotice',kind});return;}
  if(kind==='clearShare'||kind==='clearChannel'){
   for(const [key,n] of notices)if(n.kind===(kind==='clearShare'?'share':'channel'))notices.delete(key);
   send({op:'privateNotice',kind});return;
  }
  name=preview(name,64);
  if(kind==='message'||kind==='channel'||kind==='share'){
   if(background&&typeof respond==='function'){
    const token=crypto.randomUUID(),key=options.thread||kind;
    const previous=notices.get(key),slot=previous?.slot||crypto.randomUUID();
    if(previous?.history.includes(options.mid))return;
    const history=[...(previous?.history||[]),options.mid].slice(-4);
    const actions=!!name&&options.actions===true;
    const item={token,respond,slot,kind,history,mid:options.mid,actions,reply:actions&&reply,until:Date.now()+900000};
    notices.delete(key);notices.set(key,item);
    if(notices.size>16)notices.delete(notices.keys().next().value);
    const lock=kind==='message'&&name&&['sender','text'].includes(locked)?locked:undefined;
    withArt(options,art=>{
     if(!background||notices.get(key)!==item)return;
     const details=kind==='share'?{}:{slot,actions,reply:item.reply,tone:options.tone||0,...art};
     if(kind==='channel'&&name)details.conversation=preview(options.destination,64);
     send({op:'privateNotice',kind,token,name,text:preview(text,160),lock,...details,pushId:pushCapabilities?pushId:undefined});
    });
   }
   return;
  }
  if(kind!=='call'||typeof respond!=='function')return;
  const token=crypto.randomUUID();
  const now=Date.now(),expires=until===undefined?now+32000:Math.min(now+32000,until);
  if(!Number.isSafeInteger(expires)||expires<=now)return;
  ring={token,name,until:expires,respond,pushId,options};
  showRing();
  return {close(){
   if(ring?.token!==token)return;
   ring=null;send({op:'privateNotice',kind:'endCall',token});
  }};
 }
 function callSettings(page='full'){
  if(port&&!background&&!document.hidden&&navigator.userActivation.isActive&&
    ['full','notifications','calls','messages','channels','device'].includes(page))send({op:'callSettings',page});
 }
 function testNotice(){
  if(port&&!background&&!document.hidden&&navigator.userActivation.isActive)send({op:'testNotice'});
 }
 function micStatus(stage){
  if(['opening','listening','signal','silent','stopped','failed'].includes(stage))send({op:'micStatus',stage});
 }
 function connectionStatus(stage){
  if(['connecting','online','retry'].includes(stage))send({op:'connectionStatus',stage});
 }
 const queue=[],streams=new Set(),devices=navigator.mediaDevices;
 const error=(text='Запрос отклонён')=>new DOMException(text,'NotAllowedError');
 function send(packet){
  const value=JSON.stringify(packet);
  const chunk=packet.op==='pushMedia'&&packet.request?.op==='mediaPut';
  const card=packet.op==='pushProfile'&&packet.request?.op==='profilePut';
  if(value.length>(chunk?704*1024:card?66*1024:packet.op==='pushSync'?131072:40000))return false;
  if(port)port.postMessage(value);
  else if(queue.length<20)queue.push(value);
  return true;
 }
 const postMessage=raw=>{
  if(typeof raw!=='string'||raw.length>40000)return;
  let m;
  try{m=JSON.parse(raw);}catch{return;}
  if(m?.op==='roomMicStop')roomLease=0;
  if(m?.op==='roomMic')m.callback=takeCallbackAudio();
  send(m);
 };
 Object.defineProperty(window,'MeshAndroid',{value:Object.freeze({postMessage})});
 function release(track){
  if(!streams.delete(track))return;
  if(track.kind==='audio'&&![...streams].some(t=>t.kind==='audio'))send({op:'audioReleased'});
 }
 function stopInputs(keepAudio=false){
  generation++;roomLease=0;
  if(pending){pending.reject(error());pending=null;}
  for(const t of [...streams]){
   if(keepAudio&&t.kind==='audio')continue;
   if(t.readyState==='live'){t.stop();t.dispatchEvent(new Event('ended'));}
   release(t);
  }
 }
 function inputError(kind,reason){
  const e=error();
  if(kind==='audio')e.frameAudio=['permission','busy','focus','timeout'].includes(reason)?reason:'permission';
  return e;
 }
 const gesture=()=>!!navigator.userActivation?.isActive&&!document.hidden;
 if(devices?.getUserMedia){
  const capture=devices.getUserMedia.bind(devices);
  async function acquire(c){
   const kind=c?.video&&!c.audio?'video':c?.audio&&!c.video?'audio':'';
   const mesh=kind==='audio'&&roomLease>performance.now();
   roomLease=0;
   const callback=!mesh&&kind==='audio'&&!pending?takeCallbackAudio():undefined;
   if(!kind||pending||!mesh&&!callback&&!gesture())throw inputError(kind,pending?'busy':'focus');
   const epoch=generation;
   if(!mesh)await new Promise((resolve,reject)=>{
    const id=++serial;
    pending={id,kind,resolve,reject};
    send({op:'mediaRequest',kind,id,callback});
    setTimeout(()=>{if(pending?.id===id){pending=null;reject(inputError(kind,'timeout'));}},60000);
   });
   if(epoch!==generation||document.hidden)throw error();
   const stream=await capture(c);
   if(epoch!==generation||document.hidden){stream.getTracks().forEach(t=>t.stop());throw error();}
   for(const t of stream.getTracks()){
    const nativeStop=t.stop.bind(t);
    t.stop=()=>{nativeStop();release(t);};
    t.addEventListener('ended',()=>release(t),{once:true});
    streams.add(t);
    if(t.kind==='audio')send({op:'audioLive'});
   }
   return stream;
  }
  for(const name of ['getUserMedia','webkitGetUserMedia'])if(name in navigator)Object.defineProperty(navigator,name,{value:undefined});
  Object.defineProperty(Object.getPrototypeOf(devices),'getUserMedia',{value:acquire,writable:false,configurable:false});
 }
 // A single outstanding image bounds memory when the WebView is busy.
 function endScreen(d,notify=true,ended=false){
  if(!d||display!==d)return;
  display=null;clearTimeout(d.timeout);
  if(notify)send({op:'endDisplay',id:d.id});
  d.reject(error('Показ экрана отменён'));
  d.writer?.abort().catch(()=>{});
  clearDisplayAudio(d);
  d.sound?.stream.getTracks().forEach(track=>track.stop());
  d.ctxSound?.close().catch(()=>{});
  if(d.track){d.stop();if(ended)d.track.dispatchEvent(new Event('ended'));}
 }
 function clearDisplayAudio(d){
  d.open=false;d.next=0;
  for(const item of d.nodes||[]){item.stop();item.disconnect();}
  d.nodes?.clear();
 }
 function gateScreen(track,enabled){
  const d=display;
  if(!d?.sound)return;
  const on=enabled===true&&d.track===track;
  if(on===d.open)return;
  clearDisplayAudio(d);
  d.open=on;
  send({op:'displaySound',id:d.id,on,epoch:++d.epoch});
 }
 function displayAudio(m){
  const d=display;
  if(!d||d.id!==m.id)return;
  try{
   if(!d.open||!d.sound||d.epoch!==m.epoch||typeof m.pcm!=='string'||m.pcm.length>10240)return;
   const ctx=d.ctxSound,now=ctx.currentTime;
   if(d.next>now+.12||d.nodes.size>=5)return;
   const bytes=Uint8Array.from(atob(m.pcm),x=>x.charCodeAt(0));
   if(!bytes.length||bytes.length%4)return;
   const data=new DataView(bytes.buffer),audio=ctx.createBuffer(2,bytes.length/4,48000);
   for(let c=0;c<2;c++){
    const samples=audio.getChannelData(c);
    for(let i=0;i<samples.length;i++)samples[i]=data.getInt16(i*4+c*2,true)/32768;
   }
   const node=ctx.createBufferSource();node.buffer=audio;node.connect(d.sound);
   node.onended=()=>{node.disconnect();d.nodes.delete(node);};d.nodes.add(node);
   const at=d.next>=now?d.next:now+.035;
   node.start(at);d.next=at+audio.duration;
  }catch{endScreen(d,true,true);}
  finally{if(display===d)send({op:'displayAudioConsumed',id:d.id});}
 }
 function beginScreen(options={}){
  if(!gesture()||display||pending||!port)return Promise.reject(error());
  return new Promise((resolve,reject)=>{
   const id=++serial;
   const d=display={id,resolve,reject,timeout:setTimeout(()=>{if(display?.id===id)endScreen(display);},120000)};
   const playback=options.playback===true;
   if(playback)try{
    d.nodes=new Set();d.open=false;d.epoch=0;
    d.ctxSound=new AudioContext({sampleRate:48000,latencyHint:'interactive'});
    d.sound=d.ctxSound.createMediaStreamDestination();
    d.ctxSound.resume().catch(()=>endScreen(d,true,true));
   }catch{return endScreen(d,false);}
   send({op:'requestDisplay',id,playback,wholeScreen:options.wholeScreen===true,
    height:[480,720,1080].includes(options.height)?options.height:720,
    fps:[15,30,60].includes(options.fps)?options.fps:15});
  });
 }
 async function frame(m){
  const d=display;
  if(!d||m.id!==d.id||d.loading)return;
  d.loading=true;let bitmap;
  try{
   const bytes=Uint8Array.from(atob(m.image),x=>x.charCodeAt(0));
   bitmap=await createImageBitmap(new Blob([bytes],{type:'image/jpeg'}));
   if(d!==display)return;
   if(!d.track){
    // A track generator continues to accept frames when the user switches
    // apps. Older WebViews can use the same frames through a capture canvas.
    if(window.MediaStreamTrackGenerator&&window.VideoFrame)try{
     d.track=new MediaStreamTrackGenerator({kind:'video'});
     d.writer=d.track.writable.getWriter();
    }catch{d.track=null;}
    if(!d.track){
     const canvas=document.createElement('canvas');
     canvas.width=bitmap.width;canvas.height=bitmap.height;
     d.ctx=canvas.getContext('2d',{alpha:false});
     d.track=canvas.captureStream(0).getVideoTracks()[0];
    }
    d.stop=d.track.stop.bind(d.track);d.track.stop=()=>endScreen(d);
    d.track.addEventListener('ended',()=>endScreen(d),{once:true});
    const settings=d.track.getSettings.bind(d.track);
    d.track.getSettings=()=>({...settings(),displaySurface:'monitor'});
    clearTimeout(d.timeout);d.resolve(new MediaStream([d.track,...(d.sound?.stream.getAudioTracks()||[])]));
   }
   if(d.writer){
    const v=new VideoFrame(bitmap,{timestamp:Math.round(performance.now()*1000)});
    try{await d.writer.write(v);}finally{v.close();}
   }else{
    const canvas=d.ctx.canvas;
    if(canvas.width!==bitmap.width||canvas.height!==bitmap.height){canvas.width=bitmap.width;canvas.height=bitmap.height;}
    d.ctx.drawImage(bitmap,0,0);d.track.requestFrame?.();
   }
  }catch{endScreen(d,true,true);}
  finally{
   bitmap?.close();d.loading=false;
   if(d===display)send({op:'displayConsumed',id:d.id});
  }
 }
 // A download owns one SAF document. Only the acknowledged offset may
 // advance and no more than one 12 KiB write may be in flight.
 let download;
 function stopDownload(x){
  if(download!==x)return;
  download=null;clearTimeout(x.timer);
  try{send({op:'channelAbort',id:x.id});}catch{}
  x.pending?.reject(error());
 }
 function channelRequest(x,op,state,next,fields={}){
  return new Promise((resolve,reject)=>{
   x.pending={state,next,resolve,reject};
   x.timer=setTimeout(()=>stopDownload(x),op==='channelOpen'?300000:60000);
   try{if(!send({op,id:x.id,...fields}))stopDownload(x);}
   catch{stopDownload(x);}
  });
 }
 function channelReply(m){
  const x=download;
  if(!x||m.id!==x.id)return;
  const p=x.pending;
  // A write may have completed just before the abort reached native code.
  if(p?.state==='aborted'&&m.state==='written'&&m.offset===x.inFlight)return;
  if(!p||p.state!==m.state||!Number.isSafeInteger(m.offset)||
     (m.offset!==p.next&&!(p.state==='aborted'&&m.offset===x.inFlight)))return stopDownload(x);
  clearTimeout(x.timer);x.pending=null;x.offset=m.offset;
  if(m.state==='closed'||m.state==='aborted')download=null;
  p.resolve();
 }
 async function channelDownload(name,size){
  if(!port||download||exporting||!foreground()||!gesture()||typeof name!=='string'||!name.trim()||
     name.length>200||!Number.isSafeInteger(size)||size<1||size>8*1024**3)throw error();
  const x=download={id:++serial,offset:0};
  await channelRequest(x,'channelOpen','opened',0,{name,size});
  return Object.freeze({
   async write(bytes){
    if(download!==x||x.pending||!(bytes instanceof Uint8Array)||!bytes.length||
       bytes.length!==Math.min(12288,size-x.offset))throw error();
    const chunk=bytes.toBase64?bytes.toBase64():btoa(String.fromCharCode(...bytes));
    x.inFlight=x.offset+bytes.length;
    await channelRequest(x,'channelWrite','written',x.inFlight,{offset:x.offset,chunk});
   },
   async close(){
    if(download!==x||x.pending||x.offset!==size)throw error();
    await channelRequest(x,'channelClose','closed',size,{offset:x.offset});
   },
   async abort(){
    if(download!==x)return;
    if(x.aborting)return x.aborting;
    if(x.pending?.state==='closed')throw error();
    clearTimeout(x.timer);x.pending?.reject(error());
    return x.aborting=channelRequest(x,'channelAbort','aborted',x.offset);
   }
  });
 }
 function save(blob,name){
  if(exporting||download||!blob.size||document.hidden)return Promise.reject(error());
  return new Promise((resolve,reject)=>{
   const id=++serial;
   exporting={blob,resolve,reject,id,offset:0};
   send({op:'saveFile',id,name,size:blob.size});
  });
 }
 async function writeNext(m){
  const x=exporting;
  if(!x||m.id!==x.id)return;
  if(m.type==='saved'){
   exporting=null;
   if(m.ok)x.resolve();else x.reject(error());
   return;
  }
  try{
   const buf=await x.blob.slice(x.offset,x.offset+24576).arrayBuffer();
   if(x!==exporting)return;
   const offset=x.offset;x.offset+=buf.byteLength;
   send({op:'fileChunk',id:x.id,offset,chunk:btoa(String.fromCharCode(...new Uint8Array(buf)))});
  }catch{send({op:'cancelFile',id:x.id});exporting=null;x.reject(error());}
 }
 function deliver(m){
  switch(m.type){
   case 'chatVideoPoster':window.dispatchEvent(new CustomEvent('frameroomposter',{detail:m}));return;
   case 'chatVideoState':window.dispatchEvent(new CustomEvent('frameroomclip',{detail:{token:m.token,state:m.state}}));return;
   case 'callRoutes':{
    const devices=(Array.isArray(m.devices)?m.devices:[]).slice(0,32)
     .filter(d=>typeof d?.id==='string'&&/^[a-z]+(?:\.\d+)?$/.test(d.id)&&typeof d.type==='string')
     .map(d=>Object.freeze({type:d.type,id:d.id}));
    routes=Object.freeze({devices:Object.freeze(devices),active:!!m.active,current:m.current,saved:m.saved||'',
     selected:m.selected||'',pending:m.pending,error:m.error});
    window.dispatchEvent(new Event('frameroomroutes'));return;
   }
   case 'accountScan':accountScan?.(m.ticket);return;
   case 'mediaReady':
    if(pending?.id===m.id){
     const p=pending;pending=null;
     if(m.ok)p.resolve();else p.reject(inputError(p.kind,m.reason));
    }
    return;
   case 'displayAudio':displayAudio(m);return;
   case 'displayFrame':frame(m);return;
   case 'displayEnd':if(display?.id===m.id)endScreen(display,false,true);return;
   case 'fileNext':case 'saved':writeNext(m);return;
   case 'channelSaved':channelReply(m);return;
   case 'mic':roomLease=m.ok?performance.now()+12000:0;break;
   case 'stopCapture':roomLease=0;return;
   case 'alertsPermission':permissionRequest?.(m.ok);return;
   case 'noticeResult':window.dispatchEvent(new CustomEvent('frameroomnotice',{detail:m.ok===true}));return;
   case 'appUpdate':
    if(!m.status||typeof m.status.state!=='string')return;
    updateStatus=Object.freeze({...m.status});
    window.dispatchEvent(new CustomEvent('frameroomupdate',{detail:updateStatus}));return;
   case 'pushCapabilities':
    if(pushCapabilities&&(pushCapabilities.profile!==m.profile||pushCapabilities.target!==m.target)){
     pushOpen=callbackTap=null;taken.clear();cancelled.clear();claimed.clear();claiming.clear();
     delivery=webStep=appStep='';
    }
    pushCapabilities=Object.freeze({endpoint:m.endpoint,profile:m.profile,target:m.target,
     registering:m.registering===true,registrationStage:m.registrationStage,registrationTry:m.registrationTry,
     registrationError:m.registrationError,
     backgroundRestricted:m.backgroundRestricted===true,lastSignal:m.lastSignal,
     signalLate:m.signalLate===true,signalNormal:m.signalNormal===true,
     openAck:m.openAck===true,openTrace:m.openTrace===true,claim:m.claim===true,missed:m.missed===true});
    window.dispatchEvent(new Event('frameroompush'));return;
   case 'pushReady':window.dispatchEvent(new Event('frameroompull'));return;
   case 'pushMissedReady':window.dispatchEvent(new Event('frameroommissed'));return;
   case 'pushOpen':{
    if(taken.has(m.delivery)){acknowledge(m);return;}
    if(m.kind==='call'&&claimed.has(m.grantHash+m.id))return;
    if(validOpen(pushOpen)&&pushOpen.kind==='call'&&m.kind!=='call')return;
    if(pushCapabilities?.openTrace&&pushId(m.delivery)&&delivery!==m.delivery){
     delivery=m.delivery;appStep=webStep='';
    }
    const reason=openFailure(m);
    if(reason){webStage(reason);return;}
    pushOpen=m;notifyOpen();return;
   }
   case 'pushCancel':
    if(!validRef(m))return;
    remember(cancelled,m.grantHash+m.id);
    if(pushOpen?.kind==='call'&&pushOpen.id===m.id&&pushOpen.grantHash===m.grantHash)pushOpen=null;
    window.dispatchEvent(new CustomEvent('frameroompushcancel',{detail:{id:m.id,grantHash:m.grantHash,declined:m.declined===true}}));return;
   case 'pushResult':pushPending.get(m.rid)?.(m);return;
   case 'callCapabilities':
    fullScreen=m.allowed===true;
    capabilities=Object.freeze({fullScreen,displayApi:Number(m.displayApi)||0,notifications:m.notifications===true,calls:m.calls!==false,messages:m.messages!==false,channels:m.channels!==false,xiaomi:m.xiaomi===true});
    window.dispatchEvent(new Event('frameroompermissions'));return;
   case 'quickReply':quickReply(m);return;
   case 'openNotice':{
    if(!background)for(const [key,item] of notices)if(item.kind===m.kind&&m.token===item.token){
     notices.delete(key);item.respond('open');break;
    }
    return;
   }
   case 'callAction':{
    const live=ring;
    if(!live||live.handled||live.token!==m.token||Date.now()>=live.until||
       !['answer','decline'].includes(m.action)||m.action==='answer'&&background)return;
    live.handled=true;live.respond(m.action);return;
   }
   case 'conversationCommand':{
    if(typeof m.token!=='string'||!['return','mute','unmute','leave'].includes(m.action))return;
    window.dispatchEvent(new CustomEvent('frameroomconversation',{detail:{token:m.token,action:m.action}}));
    return;
   }
   case 'background':case 'foreground':
    background=m.type==='background';
    window.dispatchEvent(new Event('frameroomactivity'));
    if(background){callbackTap=null;notices.clear();stopInputs(!!m.keepAudio);showRing();}
    else if(pushOpen)notifyOpen();
    else if(foreground())window.dispatchEvent(new Event('frameroomopen'));
    break;
   case 'stopInputs':stopInputs();return;
  }
  window.FrameConnectEvent?.(m);
 }
 function attach(e){
  if(port||e.data!=='FrameRoomCompanion/1'||e.ports.length!==1)return;
  port=e.ports[0];window.removeEventListener('message',attach);
  port.onmessage=msg=>deliver(JSON.parse(msg.data));
  for(const v of queue.splice(0))port.postMessage(v);
 }
 window.addEventListener('message',attach);
 window.addEventListener('pagehide',()=>{if(download)stopDownload(download);stopInputs();endScreen(display);});
 Object.defineProperty(window,'FrameAndroid',{value:Object.freeze({
  chatVideo:packet=>!!port&&packet?.op==='chatVideo'&&(!['open','poster'].includes(packet.command)||foreground()&&gesture())&&send(packet),
  localMirror:()=>!!port&&foreground()&&gesture()&&send({op:'localMirror'}),
  conversationBar:(token,mic)=>send({op:'conversationBar',token,mic:mic===true}),
  get routes(){return routes;},watchRoutes,chooseRoute,
  get foreground(){return foreground();},get visible(){return visible();},
  get appVersion(){return window.frameRoomApkVersion;},get updateStatus(){return updateStatus;},updateApp,
  noticeStyle:m=>!!port&&m.profile===pushCapabilities?.profile&&send({...m,op:'noticeStyle'}),
  push,get pushCapabilities(){return pushCapabilities;},
  takePushOpen,pushStage,runCallback,
  get fullScreen(){return fullScreen;},get capabilities(){return capabilities;},
  scanAccount,requestAlerts,privateNotice,replyReady,retireNotice,retirePush:ref=>validRef(ref)&&ref.profile===pushCapabilities?.profile&&send({...ref,op:'retirePush'}),callSettings,testNotice,micStatus,connectionStatus,beginScreen,gateScreen,save,channelDownload,keepCallAwake:(active,proximity=false)=>send({op:'callActive',active,proximity}),cancelScreen:()=>endScreen(display)})});
 // Keep a stricter privacy setting when upgrading the compact client.
 try{
  const key='frameroom-privacy-1';
  if(localStorage.getItem('frameroom.mesh.relayOnly')==='yes'&&!localStorage.getItem(key)){
   localStorage.setItem(key,JSON.stringify({privateOnly:true,relayOnly:true}));
  }
 }catch{}
})();
