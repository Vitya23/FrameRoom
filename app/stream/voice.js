// Standard calls use separate WebRTC connections. Signaling uses the
// authenticated, ordered links in circle.js, including guest links.
// Direct Mesh calls keep audio and signaling on the existing Mesh session.
(()=>{
'use strict';
const limit=5,ringMs=32000,connectMs=20000;
const token=()=>crypto.randomUUID().replaceAll('-','');
const valid=s=>typeof s==='string'&&/^[0-9a-f]{32}$/.test(s);
const title=s=>typeof s==='string'?s.replace(/[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/g,'').trim().slice(0,32):'';
const failed='Не удалось подключить голос. Проверьте соединение и повторите звонок.';
const unavailable='Не удалось подтвердить состав разговора.';
const unverified='Защищённое соединение не подтверждено. Передача голоса и видео остановлена.';
const roomKey=s=>typeof s==='string'&&/^[0-9a-f]{32}:[0-9a-f]{32}(?::[0-9a-f]{32})?$/.test(s)?s:'';
// Legacy pairs keep exactly one Opus section. Both peers must opt into
// one additional video section. No other tracks or data channels.
function allowedMedia(s,video){
  if(typeof s!=='string'||s.length>=32768||!FrameCallSecurity.fingerprint(s))return false;
  const media=s.split(/^m=/im).slice(1);
  if(media.length!==(video?2:1)||!media.every(m=>/^a=sendrecv\r?$/m.test(m)))return false;
  return /^audio [1-9]\d* UDP\/TLS\/RTP\/SAVPF [0-9 ]+\r?(?:\n|$)/.test(media[0])&&
    /^a=rtpmap:\d+ opus\/48000\/2\r?$/mi.test(media[0])&&(!video||(
    /^video [1-9]\d* UDP\/TLS\/RTP\/SAVPF [0-9 ]+\r?(?:\n|$)/.test(media[1])&&
    /^a=rtpmap:\d+ (?:VP8|VP9|H264|AV1)\/90000\r?$/mi.test(media[1])));
}

window.createFrameVoice=function(api){
  const self=api.self().id,channels=new Map(),cooldown=new Map(),abort=new AbortController();
  // The invitation spans push, authenticated signaling and the native alert.
  // Only local monotonic time can shorten (never extend) its wall-clock expiry.
  const ended=new Map(),clock=()=>globalThis.performance?.now()??Date.now();
  function lifetime(until){
    const now=Date.now(),left=until===undefined?ringMs:
      Number.isSafeInteger(until)?Math.min(ringMs,until-now):0;
    if(left<=0)return null;
    return {until:now+left,deadline:clock()+left};
  }
  const leftOf=invite=>Math.min(invite.until-Date.now(),invite.deadline-clock());
  function rememberEnd(id,sid){
    const key=id+sid;
    ended.set(key,clock()+ringMs);
    if(ended.size>256)ended.delete(ended.keys().next().value);
  }
  function cancelInvite(id,sid,declined=false){
    if(closed||!valid(id)||!valid(sid))return;
    rememberEnd(id,sid);
    if(incoming?.personal&&incoming.id===id&&incoming.sid===sid){
      if(declined)return decline();
      clearIncoming();api.draw();
    }
  }
  const bridge=window.frameRoomVoice&&window.chrome?.webview;
  let call=null,incoming=null,error='',closed=false,ptt=false,surface=null;
  let direct=null;
  const meshLink=id=>valid(id)&&id!==self&&api.mesh?.(id)||null;
  const personalLink=id=>api.personalPath?.(id)||meshLink(id);
  const legacyBusy=()=>!!call||!!incoming||!!taking;
  const busy=()=>legacyBusy()||!!direct;
  const friend=id=>valid(id)&&id!==self&&!meshLink(id)&&api.friend(id)?.online===true;
  const eligible=id=>valid(id)&&id!==self&&!meshLink(id)&&api.permitted(id);
  const linked=id=>eligible(id)&&api.online(id);
  const channelAllowed=()=>api.channelAllowed?.()!==false;
  const onLink=p=>eligible(p.id)&&(!call?.channel||channelAllowed())&&
    (api.control?api.control(p.id,p.slot)?.readyState==='open':linked(p.id));
  // A personal Mesh session and a group control connection can be in
  // opposite states. Group signalling uses only the authenticated slot.
  const channelLink=(id,slot)=>channelAllowed()&&onLink({id,slot});
  const channelFriend=(id,slot)=>channelLink(id,slot)&&!!api.friend(id);
  // Friendship, directory entries and invitations cannot override an
  // explicit restriction on a member. External guests never get a room key.
  const groupAllowed=(key,id,perm='voice')=>!!key&&api.groupCan?.(key,id,perm)===true;
  const groupAccess=(key,id)=>groupAllowed(key,self)&&groupAllowed(key,id);
  const localAccess=key=>!key||!api.groupCan||groupAllowed(key,self);
  const managed=()=>!!(call?.channel&&call.roomKey&&api.groupCan);
  const mayEnter=id=>!managed()||localAccess(call.roomKey)&&
    (groupAllowed(call.roomKey,id)||!api.groupMember?.(call.roomKey,id)&&
      !call.members?.has(id)&&!call.peers.get(id)?.wasMember);
  const mayInvite=id=>!call?.guestLimits&&(!managed()||groupAccess(call.roomKey,id)&&groupAllowed(call.roomKey,id,'inviteVoice'));
  const mayRemove=(id,target)=>!!call?.channel&&!call.guestLimits&&id!==target&&(!managed()?id===call.host:
    groupAccess(call.roomKey,id)&&(groupAllowed(call.roomKey,id,'owner')||
      groupAllowed(call.roomKey,id,'remove')&&(!api.groupMember?.(call.roomKey,target)||
        groupAllowed(call.roomKey,target,'member'))));
  const groupPath=id=>api.groupOnline?.(id)!==false;
  const channelOnline=(id,a)=>channelLink(id,a.slot)&&(a.roomKey&&api.groupCan?
    groupAccess(a.roomKey,id)&&groupPath(id):!!api.friend(id));
  const reachableFriend=id=>call?.channel?channelFriend(id):friend(id);
  const member=(sid,id)=>!!call&&call.sid===sid&&!!call.peers.get(id)?.ready&&mayEnter(id)&&onLink(call.peers.get(id));
  const send=(id,type,body={},retryAddition=false)=>{
    const p=call?.peers.get(id),key=p?.key||p?.ticket;
    if(call?.channel||incoming?.channel&&incoming.id===id){
      if(!channelLink(id,p?.slot)||!key&&!api.friend(id)&&
         !(type==='channel'&&groupAccess(call.roomKey,id)))return false;
    }else if(!friend(id)&&!(key&&linked(id)))return false;
    return api.send(id,{sid:call?.sid,type,key,rev:p?.rev||undefined,...body},p?.slot,retryAddition);
  };
  const profile=id=>api.friend(id)||call?.peers.get(id)?.profile||{id,name:'Участник',face:3};
  const post=msg=>{if(bridge)bridge.postMessage('frameroom:voice-'+msg);};
  const setupRetry=600;
  const current=p=>(p.move?candidates:call?.peers)?.get(p.id)===p;
  const joined=()=>Array.from(call.peers.values()).filter(p=>p.joined);
  const screens=()=>joined().filter(p=>p.phase==='active').map(p=>p.id);
  const owner=()=>call?.host===self;
  // The observer owns no admissions, keys or tracks. Its only signalling
  // path is the existing, slot-bound, authenticated call connection.
  const canRepair=p=>!!call&&!closed&&!giving&&!taking&&!candidates.has(p.id)&&
    current(p)&&!p.move&&p.joined&&p.established&&p.continuity&&valid(p.key)&&
    eligible(p.id)&&api.allowed()&&(p.secure||p.recovering||p.disconnected);
  function tryLink(p){
    if(!call?.channel||!p.recovering||p.secure||!canRepair(p)||typeof p.slot!=='boolean')return false;
    const slot=p.slot;
    const ok=api.repairLink?.(p.id,slot,()=>current(p)&&p.recovering&&!p.secure&&p.slot===slot&&canRepair(p));
    if(ok)p.routeAt=clock();
    return !!ok;
  }
  const health=window.createFrameVoiceHealth?.({
    self,clock,send,canRepair,tryLink,
    permitted:p=>!!call&&current(p)&&p.joined&&p.secure&&p.phase==='active'&&
      member(call.sid,p.id)&&api.allowed()&&p.pc?.connectionState==='connected',
    mic:()=>!!audio.mic?.enabled&&audio.mic.readyState==='live'&&!audio.muted&&!audio.deaf,
    resumeSender:p=>{
      // A live local capture must still be authorised at the instant of
      // attachment. Never start capture, unmute, bypass PTT or a transfer.
      if(!call?.channel||!canRepair(p)||!p.secure||!member(call.sid,p.id)||!p.sender||p.sender.track||
         !audio.mic?.enabled||audio.mic.readyState!=='live'||audio.muted||audio.deaf||audio.settings.ptt)return false;
      replace(p,audio.mic);return true;
    },
    meshStats:sid=>currentMesh()?.audioStats?.(sid),
    repair:(p,manual)=>{
      if(!canRepair(p))return false;
      if(!manual)api.mediaStall?.();
      if(p.recovering&&!p.ready){
        if(!tryLink(p))ensureLink(p);
        return true;
      }
      return recover(p);
    },
    repeat:p=>{
      if(!call||!owner()||!current(p)||!p.joined||!api.allowed()||!onLink(p))return;
      // Advisory refreshes yield to busy links. Real membership changes
      // and withdrawals still take the original fail-closed path.
      sendRoster(p,[self,...joined().map(o=>o.id)],true,2);
    }
  });
  const healthActions={
    health:sid=>health?.snapshot(sid)||null,
    checkHealth:sid=>health?.check(sid)??false,
    repairHealth:(sid,id)=>health?.manual(sid,id)??false,
    healthText:sid=>health?.text(sid)||''
  };
  // Local confirmation handle, never sent over the wire. A reconnect
  // invalidates an open confirmation even for the same user and call.
  let connectionNumber=0;
  const kickHandle=p=>p&&mayRemove(self,p.id)&&(owner()?p.coordinated:
    !call.syncing&&call.peers.get(call.host)?.secure&&(p.id===call.host||valid(p.seat)))&&p.joined&&p.secure&&p.phase==='active'&&
    member(call.sid,p.id)&&p.pc?.connectionState==='connected'?p.connectionNumber:0;
  const canInvite=()=>!!call&&mayInvite(self)&&(owner()||!call.syncing&&member(call.sid,call.host));
  const freeSeats=()=>Math.max(0,limit-call.peers.size-call.offers.size-call.reserved);
  // Only the device which left knows which room a private return belongs
  // to. A guest never learns its address or advertises it to other friends.
  const continuations=new Map();
  function forgetReturn(entry){
    if(!entry||continuations.get(entry.id)!==entry)return;
    clearTimeout(entry.timer);clearTimeout(entry.retry);continuations.delete(entry.id);
  }
  function waitForNotice(entry,ms){
    clearTimeout(entry.timer);clearTimeout(entry.retry);entry.count=0;
    entry.timer=setTimeout(()=>{
      if(continuations.get(entry.id)===entry){forgetReturn(entry);api.draw();}
    },ms);
    // One directed recheck on the existing transport. No polling or
    // account-wide lookup, and never send the room address to a guest.
    entry.retry=setTimeout(()=>{
      if(continuations.get(entry.id)!==entry||entry.count||!channelFriend(entry.id,entry.slot))return;
      api.send(entry.id,{type:'seatQuery',sid:entry.sid,secret:entry.secret},entry.slot);
    },1300);
  }
  function rememberReturn(p,member=false){
    if(!call.channel||!call.roomKey||!p?.secure||!p.returnCap||typeof p.slot!=='boolean'||!channelFriend(p.id,p.slot))return;
    forgetReturn(continuations.get(p.id));
    const entry={id:p.id,slot:p.slot,sid:call.sid,address:call.roomKey,member,secret:member?undefined:token()};
    continuations.set(p.id,entry);
    waitForNotice(entry,member?5000:connectMs);
    return entry.secret;
  }
  function returnNotice(closing=false){
    const r=call?.returnSeat;
    if(!r||!owner()||!channelFriend(r.id,r.slot))return;
    const count=closing?0:joined().length+1;
    if(r.count===count)return;
    if(api.send(r.id,{type:'seatNotice',sid:call.sid,secret:r.secret,count},r.slot))r.count=count;
  }
  function offerReturn(p,secret){
    if(!owner()||!call.channel||call.roomKey||!valid(secret)||!p.returnCap||typeof p.slot!=='boolean'||
       !p.secure||!channelFriend(p.id,p.slot))return;
    // Publish from roster() after removing the departing seat.
    call.returnSeat={id:p.id,slot:p.slot,secret};
  }
  function state(){
    const privateRows=[];
    for(const r of continuations.values()){
      if(!r.count||!channelFriend(r.id,r.slot))continue;
      privateRows.push({...api.friend(r.id),id:r.id,slot:r.slot,sid:r.sid,roomKey:r.address,
        count:r.count,online:true,privateReturn:true});
    }
    return {active:!!call||!!direct&&!direct.ringing,roomId:call?.roomId||'',
      host:call?.host||(direct&&!direct.ringing?(direct.owner?self:direct.id):''),
      channels:Array.from(channels,([id,a])=>({...api.friend(id),...a,id,online:channelOnline(id,a)})).filter(c=>c.online).concat(privateRows)};
  }
  // An unanswered invitation does not add a listener. Until all admitted
  // peers on this client have verified DTLS there is no current group code.
  function callPrivacy(){
    const session=call,participants=joined();
    const ready=!session.syncing&&participants.length&&participants.every(p=>p.secure&&p.phase==='active');
    const ids=ready?[self,...participants.map(p=>p.id)].sort():[];
    const label=ids.join('/');
    if(label!==session.privacy?.label){
      const next=session.privacy={label,secure:false,code:''};
      if(ready)FrameCallSecurity.roster(session.sid,ids).then(code=>{
        if(call!==session||session.privacy!==next)return;
        next.code=code;next.secure=true;refresh();
      }).catch(()=>{
        if(call===session&&session.privacy===next)problem('Не удалось получить код состава разговора.');
      });
    }
    return {secure:session.privacy.secure,code:session.privacy.code};
  }
  function refresh(command=''){
    if(closed)return;
    publishCall();
    const peers=call&&Array.from(call.peers.values(),p=>({
      ...profile(p.id),id:p.id,phase:p.phase,ringing:!!p.ringing,admitted:!!p.joined,muted:p.muted,deaf:p.deaf,
      recovering:!!p.recovering||!!p.relinking||!!p.established&&p.phase==='connecting',
      volume:p.volume,restoreVolume:p.restoreVolume,speaking:p.speaking,screen:p.phase==='active'&&api.screen(p.id),
      secure:!!p.secure,verificationCode:p.secure?p.verificationCode:'',kickToken:kickHandle(p),
      video:p.video,camera:p.secure&&p.showCamera&&!p.videoTrack?.muted?p.remoteCamera:null
    }));
    if(call)for(const id of call.offers.keys()){
      if(!call.peers.has(id))peers.push({...profile(id),id,phase:'invited',muted:true,volume:1});
    }
    const active=call&&(call.channel&&owner()||peers.some(p=>p.phase==='active'));
    const model={self:api.self(),friends:api.friends(),
      elsewhere:!call&&!direct&&elsewhere,taking:!!taking,canCancelTake:!!taking&&!taking.sent,giving:!!giving,transferred,
      giveRequest:giving?.pending?{sid:giving.sid,move:giving.move}:null,
      call:call&&{moved:call.moved,title:call.title||(peers.length>1?'Групповой звонок':''),channel:call.channel,
        sid:call.sid,previousSid:call.previousSid,roomKey:call.roomKey,host:call.host,video:call.video,camera:call.camera,
        personal:!!call.direct,until:call.invite?.until,
        owner:owner(),canInvite:canInvite(),free:freeSeats(),peers,startedAt:call.startedAt,privacy:callPrivacy(),
        awaitingRoster:call.channel&&!owner()&&!call.hasRoster,
        phase:active?'active':peers.some(p=>p.phase!=='invited')?'connecting':'outgoing'},
      incoming:incoming&&{...api.friend(incoming.id),title:incoming.title,group:incoming.group,
        sid:incoming.sid,until:incoming.until,personal:incoming.personal,waiting:!!incoming.waitingFor,redirected:incoming.redirected,video:incoming.video,channel:incoming.channel,roomKey:incoming.roomKey},
      error,busy:!!audio.local&&!audio.mic,settings:audio.settings,needsResume:audio.needsResume,
      mic:!!audio.mic,deaf:audio.deaf,muted:audio.muted,speaking:!!call?.speaking,
      inCallScreen:call&&api.screenMode?.()||'',sharing:api.sharing(),
      canShare:!!call&&(!!screens().length||call.channel&&owner())&&api.canShare()};
    if(direct)meshModel(model);
    if(surface)surface(model,actions,command);
    else legacy.draw(model);
  }
  function problem(msg){error=msg;refresh();return false;}
  function status(p){
    const camera=!!(p.video&&call.camera&&p.cameraSender?.track);
    const key=Number(audio.muted)+2*Number(audio.deaf)+4*Number(camera);
    if(p.ready&&p.sent!==key&&send(p.id,'status',{key:p.key,muted:audio.muted,deaf:audio.deaf,camera}))p.sent=key;
  }
  function change(){
    if(closed)return;
    const wanted=!!(call&&audio.mic&&audio.settings.ptt&&!audio.deaf);
    if(wanted!==ptt){ptt=wanted;post(ptt?'ptt:on':'ptt:off');}
    if(call)for(const p of call.peers.values())status(p);
    refresh();
  }
  function makeAudio(){
    const a=new FrameVoiceAudio({
      changed:()=>{if(!a.closed)change();},
      error:(msg,reason)=>{
        if(a.closed)return;
        if(reason==='inputLost'&&call&&surface){error=msg;refresh('inputLost');}
        else problem(msg);
      },
      speaking:(id,on)=>{
        if(!call||a.closed)return;
        if(id==='self')call.speaking=on;
        else if(call.peers.has(id))call.peers.get(id).speaking=on;
        refresh();
      },
      track:track=>{
        if(!call||a.closed)return;
        if(track)try{track.contentHint='speech';}catch{}
        for(const p of call.peers.values())if(p.sender&&p.secure)replace(p,track);
      }
    });
    return a;
  }
  // Only explicit local adjustments are remembered. The key is the stable
  // profile ID, never a temporary seat number, screen name or call ID.
  const levels=new Map();
  const savedLevels=api.playbackLevels?.();
  if(Array.isArray(savedLevels))for(const item of savedLevels.slice(-256)){
    if(valid(item?.id)&&item.id!==self&&Number.isInteger(item.percent)&&item.percent>=1&&item.percent<=200)
      levels.set(item.id,{id:item.id,percent:item.percent,muted:item.muted===true});
  }
  let levelSave=0;
  function flushLevels(){
    if(!levelSave)return;
    clearTimeout(levelSave);levelSave=0;
    api.saveLevels?.(Array.from(levels.values()));
  }
  function playback(id){
    const pref=levels.get(id),restoreVolume=(pref?.percent??100)/100;
    return {volume:pref?.muted?0:restoreVolume,restoreVolume};
  }
  function rememberLevel(p){
    const percent=Math.round((p.volume||p.restoreVolume)*100);
    levels.delete(p.id);
    if(percent!==100||!p.volume)levels.set(p.id,{id:p.id,percent,muted:p.volume===0});
    if(levels.size>256)levels.delete(levels.keys().next().value);
    clearTimeout(levelSave);levelSave=setTimeout(flushLevels,300);
  }
  // Mesh owns its audio and signaling. Keep it out of the WebRTC roster,
  // screen permissions and guest admission, but use the same Lumo lifecycle.
  // A saved offline contact exposes state() only. A delayed UI action
  // must not act on a new session with the same person.
  function currentMesh(){
    if(!direct)return null;
    const link=personalLink(direct.id);
    return link?.state().callId===direct.sid?link:null;
  }
  function meshModel(model){
    const d=direct,p=d.peer;
    if(d.ringing){
      model.incoming={...p,mesh:true,sid:d.sid,group:false,channel:false,video:false};
      return;
    }
    model.call={mesh:true,sid:d.sid,owner:d.owner,host:d.owner?self:d.id,channel:false,
      title:'',roomKey:'',video:false,camera:null,free:0,canInvite:false,peers:[p],
      phase:d.phase,startedAt:d.startedAt,privacy:{secure:d.secure}};
    model.mic=!d.muted;model.deaf=d.deaf;model.muted=d.muted||d.deaf;
    model.speaking=!!d.speaking;
    model.needsResume=false;model.busy=d.micBusy;
    if(d.micError)model.error=d.micError;
  }
  function clearMesh(){
    const d=direct;
    health?.stop();
    direct=null;d.notice?.close();
    if(!d.ringing){
      flushLevels();post('call:off');
      if(!closed)api.active?.(false);
    }
  }
  function meshChanged(id){
    if(closed)return;
    const link=personalLink(id),s=link?.state();
    const live=s?.phase==='online'&&s.peer?.id===id&&valid(s.callId)&&
      ['incoming','starting','outgoing','active'].includes(s.call);
    if(direct?.id===id&&(!live||direct.sid!==s.callId)){
      clearMesh();error='';api.draw();
      if(s?.error||s?.notice&&s.notice!=='Звонок завершён.')api.flash(s.error||s.notice);
    }
    if(!live)return;
    if(!surface||legacyBusy()||direct&&direct.id!==id||!direct&&!api.allowed()){
      link.hangup();return;
    }
    const first=!direct,ringing=s.call==='incoming';
    if(first){
      error='';
      direct={id,sid:s.callId,owner:!ringing,ringing};
      if(ringing)direct.notice=api.notify?.(id,'',true,direct.sid);
    }
    const d=direct,started=!ringing&&(first||d.ringing),wasActive=d.phase==='active';
    d.ringing=ringing;
    d.phase=s.call==='active'?'active':d.owner?'outgoing':'connecting';
    d.startedAt=s.callSince||0;
    d.muted=s.muted!==false;d.deaf=!!s.deaf;
    d.micBusy=!!s.micBusy;d.micError=s.micError;
    d.secure=s.automatic===true||/^[0-9]{6}$/.test(s.verificationCode);
    const mix=playback(id);
    d.peer={id,name:title(s.peer.name)||'Собеседник',face:s.peer.face,video:false,
      phase:d.phase==='outgoing'?'invited':d.phase,muted:!!s.remoteMuted,deaf:false,
      speaking:!!d.peer?.speaking,volume:s.volume??mix.volume,restoreVolume:mix.restoreVolume};
    if(!wasActive&&d.phase==='active')link.onSpeech?.(d.sid,(own,on)=>queueMicrotask(()=>{
      if(closed||direct!==d||d.phase!=='active')return;
      if(own)d.speaking=on;
      else d.peer={...d.peer,speaking:on};
      refresh();
    }));
    if(started){
      health?.start(d);
      d.notice?.close();d.notice=null;
      api.clearAlert?.();post('call:on');api.active?.(true);
      if(d.peer.volume!==mix.volume)link.volume(mix.volume);
    }
    if(direct!==d)return;
    if(first||started)api.draw();else refresh();
    if(started&&direct===d)ui.open();
  }
  function beginMesh(id,answer,mic){
    const link=personalLink(id),s=link?.state();
    if(!surface||closed||!api.allowed()||s?.phase!=='online'||s.peer?.id!==id||
       s.call!==(answer?'incoming':'idle')||answer&&s.callId!==direct?.sid)return false;
    if(answer)link.accept(mic);else link.call(mic);
    // The call enters "starting" synchronously, before any device request.
    if(!direct||direct.ringing)meshChanged(id);
    return direct?.id===id&&!direct.ringing;
  }
  function endMesh(){
    const d=direct;
    currentMesh()?.hangup();
    if(direct===d)meshChanged(d.id);
  }
  let audio=makeAudio();
  function replace(p,track){
    // The transceiver stays negotiated while mute releases the actual input.
    return p.sender.replaceTrack(track).catch(()=>{if(current(p))transportError(p);});
  }
  function stopCamera(){
    if(!call?.camera)return;
    for(const track of call.camera.getTracks()){
      track.onended=null;track.stop();
    }
    call.camera=null;
  }
  async function sendCamera(p){
    if(!current(p)||!p.cameraSender||!p.secure)return;
    const stream=call.camera;
    try{
      await p.cameraSender.replaceTrack(stream?.getVideoTracks()[0]||null);
      if(current(p)&&stream===call.camera)status(p);
    }catch{
      if(current(p)&&stream===call.camera)problem('Не удалось передать видео. Выключите и снова включите камеру.');
    }
  }
  // Only the local preview's explicit confirmation hands us a live track.
  // The signaling path has no access to capture or device permissions.
  function camera(stream,sid){
    if(!surface||!call||call.sid!==sid)return false;
    const track=stream?.getVideoTracks()[0];
    if(stream&&(stream.getTracks().length!==1||track?.readyState!=='live'))return false;
    if(call.camera===stream)return true;
    stopCamera();
    if(stream){
      call.camera=stream;call.video=true;
      track.onended=()=>{
        if(call?.camera!==stream)return;
        camera(null,call.sid);problem('Камера отключена. Проверьте устройство и разрешение на доступ.');
      };
    }
    for(const p of call.peers.values())if(p.cameraSender)sendCamera(p);
    refresh();return true;
  }
  function hotkey({data}){
    if(!ptt||!bridge||typeof data!=='string')return;
    if(data==='frameroom:voice-ptt:down')audio.hold(true);
    if(data==='frameroom:voice-ptt:up')audio.hold(false);
    if(data==='frameroom:voice-ptt:unavailable'){
      audio.hold(false);problem('Ctrl+Пробел недоступно. Освободите сочетание или выключите режим по нажатию.');
    }
  }
  if(bridge)bridge.addEventListener('message',hotkey);
  else{
    window.addEventListener('keydown',e=>{
      if(!ptt||e.code!=='Space'||!e.ctrlKey||e.altKey||e.metaKey||document.querySelector('dialog:modal')||
         e.target?.closest?.('input,textarea,[contenteditable]'))return;
      e.preventDefault();e.stopImmediatePropagation();audio.hold(true);
    },{capture:true,signal:abort.signal});
    window.addEventListener('keyup',e=>{
      if(e.code==='Space'||!e.ctrlKey)audio.hold(false);
    },{capture:true,signal:abort.signal});
  }
  const visible=id=>owner()&&call.open&&mayEnter(id)&&(!call.audience||
    call.friendsOpen&&mayInvite(self)&&!!api.friend(id)||call.audience.has(id)&&
    (!managed()||groupAccess(call.roomKey,id)));
  // A directory entry is for display only. No pair keys, profiles of
  // unanswered invitees or group address go to friends outside the group.
  function directory(group){
    return [self,...joined().map(p=>p.id)].map(id=>{
      const f=id===self?api.self():profile(id);
      return {name:title(f.name)||'Участник',face:f.face,
        id:group&&(id===self||call.audience.has(id))?id:undefined};
    });
  }
  // An old announcement can arrive after its coordinator has already
  // withdrawn to join another call. Remember the withdrawal even if no
  // directory entry had arrived yet. A new authenticated link starts fresh.
  let directoryOrder=0;
  const lastDirectory=new WeakMap();
  function freshDirectory(id,m,slot){
    if(m.directoryOrder===undefined)return true;
    if(!Number.isSafeInteger(m.directoryOrder)||m.directoryOrder<1)return false;
    const link=api.control?.(id,slot);
    if(!link||typeof link!=='object')return true;
    if((lastDirectory.get(link)||0)>=m.directoryOrder)return false;
    lastDirectory.set(link,m.directoryOrder);return true;
  }
  function advertise(id){
    if(!visible(id)||call.channel&&!channelLink(id)||managed()&&call.audience?.has(id)&&!groupPath(id))return;
    const group=call.audience?.has(id);
    send(id,'channel',{roomKey:group?call.roomKey:'',title:call.title,count:joined().length+1,directoryOrder:++directoryOrder,
      reconcile:group&&canCombine()?1:undefined,
      access:call.audience?(call.friendsOpen?'friends':'group'):undefined,
      occupants:call.audience?directory(group):undefined});
  }
  function listeners(audience=call.audience){
    const ids=new Set(api.friends().filter(f=>call.channel?channelFriend(f.id):f.online).map(f=>f.id));
    if(managed()&&audience)for(const id of audience)if(channelLink(id))ids.add(id);
    return ids;
  }
  function withdraw(id){
    if(channelLink(id))api.send(id,{type:'offline',sid:call.sid,directoryOrder:++directoryOrder},call.peers.get(id)?.slot);
  }
  function announce(){
    returnNotice();
    if(owner()&&call.open){
      for(const id of listeners())advertise(id);
      reconcile();
    }
  }
  function audience(key,ids,friendsOpen=false){
    if(!owner()||!call.channel||!key||call.roomKey!==key||!Array.isArray(ids))return;
    if(!localAccess(key))return finish('Вход в голосовой канал ограничен.');
    const next=new Set(ids.filter(id=>eligible(id)&&(!managed()||groupAccess(key,id))));
    if(managed())for(const id of next)(call.members??=new Set()).add(id);
    const old=call.audience,wasPublic=call.friendsOpen;
    // A successor may keep the group reachable, never advertise to a
    // different circle of friends when the original speaker leaves.
    call.audience=next;call.open=true;call.friendsOpen=!call.inherited&&friendsOpen===true&&mayInvite(self);
    for(const id of listeners([...(old||[]),...next])){
      const was=wasPublic||old?.has(id);
      if(visible(id)){
        if(!was||wasPublic!==call.friendsOpen||old?.has(id)!==next.has(id))advertise(id);
      }else if(was)withdraw(id);
    }
    for(const p of call.peers.values())if(!p.joined&&!admissionAllowed(p))fail(p,'');
    reconcile();
  }
  // Invitations have their own sponsor and nonce. Directory joins must
  // still be eligible after the asynchronous membership check returns.
  function admissionAllowed(p){
    if(!mayEnter(p.id))return false;
    if(p.privateJoin)return call.returnSeat===p.privateJoin&&channelFriend(p.id,p.slot);
    if(p.groupJoin)return !!call.audience?.has(p.id)&&visible(p.id);
    if(p.directoryJoin)return (call.channel?channelFriend(p.id,p.slot):friend(p.id))&&visible(p.id);
    return mayInvite(p.sponsor||self);
  }
  function groupChanged(id){
    if(closed||!api.groupCan)return;
    let changed=false;
    for(const [uid,a] of channels)if(a.roomKey&&!groupAccess(a.roomKey,uid)){
      channels.delete(uid);changed=true;
    }
    if(managed()){
      if(!localAccess(call.roomKey))return finish('Вход в голосовой канал ограничен.');
      for(const p of [...call.peers.values()]){
        if(!current(p))continue;
        if(groupAllowed(call.roomKey,p.id)){
          p.wasMember=true;(call.members??=new Set()).add(p.id);
        }
        if(!mayEnter(p.id)||owner()&&!p.joined&&!admissionAllowed(p)){
          if(owner())fail(p,'');
          else if(p.id===call.host){
            if(!p.joined)return finish(unavailable);
            inherit(p);
          }else dispose(p);
        }
      }
      if(!mayInvite(self))for(const uid of call.offers.keys())clearOffer(uid,true,true);
      if(owner()){
        // A newly verified group socket can appear after the channel
        // opened. Its address book and friend presence need not change.
        for(const uid of call.audience||[]){
          if(id&&uid!==id)continue;
          const path=api.control?.(uid);
          if(!path||call.announced?.get(uid)===path||!groupPath(uid))continue;
          (call.announced??=new Map()).set(uid,path);
          advertise(uid);
        }
        const ids=[self,...joined().map(p=>p.id)];
        for(const p of joined()){
          const roles=ids.filter(uid=>mayRemove(p.id,uid)).join('/');
          if(p.canRemove!==roles&&onLink(p))sendRoster(p,ids,true);
        }
      }
      reconcile();refresh();
    }else if(changed)api.draw();
  }
  // Group addresses are durable, media SIDs and all grants remain random.
  // A directory entry can only prompt a bounded challenge. Before seating
  // anyone, require every person on the other call to authenticate directly,
  // confirm that exact roster and return their own one-use admission nonce.
  const combineList=()=>[self,...joined().map(p=>p.id)].sort();
  const sameList=(a,b)=>Array.isArray(a)&&a.length===b.length&&a.every((v,i)=>v===b[i]);
  function canCombine(){
    return managed()&&channelAllowed()&&api.allowed()&&localAccess(call.roomKey)&&
      !call.syncing&&!call.privateJoin&&!call.returnSeat&&!call.offers.size&&!call.reserved&&
      !incoming&&!giving&&!taking&&!candidates.size&&!api.sharing()&&!api.screenMode?.()&&
      [...call.peers.values()].every(p=>p.joined&&p.secure&&p.reconcile&&
        onLink(p)&&groupAllowed(call.roomKey,p.id)&&p.pc?.connectionState==='connected');
  }
  function combineDirectory(id){
    const a=channels.get(id);
    if(!a?.reconcile||a.sid===call.sid||a.roomKey!==call.roomKey||!a.occupants||
       a.count+call.peers.size>limit||!channelOnline(id,a))return;
    const ids=a.occupants.map(p=>p.id).sort();
    if(!ids.includes(id)||new Set(ids).size!==ids.length||
       ids.some(uid=>!eligible(uid)||call.peers.has(uid)||!groupAllowed(call.roomKey,uid)))return;
    return {id,sid:a.sid,slot:a.slot,ids};
  }
  function clearCombine(){
    clearTimeout(call.combining?.timer);clearTimeout(call.approved?.timer);
    call.combining=call.approved=null;
    for(const p of call.peers.values())p.vote=null;
  }
  function forgetChannel(id){
    channels.delete(id);
    // In a three-way race B may have asked C to join and then moved to
    // A itself. Its authenticated withdrawal invalidates that proposal;
    // C can immediately answer A rather than outliving A's retry window.
    if(call?.approved?.id===id||call?.combining?.id===id){
      clearCombine();reconcile();
    }
  }
  function reconcile(){
    if(!owner()||!call.open||call.combining||call.approved||!canCombine())return;
    for(const id of [...channels.keys()].sort()){
      const dest=combineDirectory(id);
      if(!dest)continue;
      // The lower coordinator ID wins, regardless of clocks or which
      // network segment arrived first. Never open a new media session.
      if(id<self)return;
      if(dest.ids.some(uid=>!call.audience?.has(uid)))continue;
      const check=call.combining={...dest,nonce:token(),own:combineList(),answers:new Map()};
      challenge(check,0);return;
    }
  }
  function challenge(check,attempt){
    if(call?.combining!==check)return;
    const remote=combineDirectory(check.id);
    if(!canCombine()||remote?.sid!==check.sid||!sameList(remote.ids,check.ids)||
       !sameList(check.own,combineList())){
      clearCombine();reconcile();return;
    }
    if(attempt===3){
      // An unreachable former coordinator must not starve another
      // confirmed roster. Wait for a new advertisement from this peer.
      const entry=channels.get(check.id);
      if(entry?.sid===check.sid)entry.reconcile=false;
      clearCombine();reconcile();return;
    }
    check.timer=setTimeout(()=>challenge(check,attempt+1),[700,1650,3000][attempt]);
    for(const uid of check.ids){
      const slot=uid===check.id?check.slot:api.slot?.(uid);
      if(channelLink(uid,slot))api.send(uid,{type:'combine',sid:call.sid,roomKey:call.roomKey,
        nonce:check.nonce,other:check.sid,host:check.id,ids:check.ids,own:check.own},slot);
      else if(!attempt)api.groupDial?.(uid,slot);
    }
  }
  // An unrelated coordinator cannot selectively move a single listener.
  // Confirm the destination independently over every existing pair too.
  // Neither the new coordinator nor a directory knows these pair keys.
  function agreeCombine(ok){
    if(!ok||call.approved!==ok||!canCombine()||!sameList(ok.own,combineList())||
       !joined().every(p=>p.vote?.nonce===ok.nonce&&p.vote.id===ok.id&&p.vote.sid===ok.sid&&
         sameList(p.vote.ids,ok.ids)&&sameList(p.vote.own,ok.own)))return;
    if(ok.answered!=null&&clock()-ok.answered<400)return;
    ok.answered=clock();ok.grant??=token();
    api.send(ok.id,{type:'combineAck',sid:ok.sid,roomKey:call.roomKey,nonce:ok.nonce,grant:ok.grant},ok.slot);
  }
  function receiveCombine(id,m,slot){
    if(!valid(m.nonce)||!canCombine()||m.roomKey!==call.roomKey)return;
    if(m.type==='combine'){
      const remote=combineDirectory(id);
      if(id>=call.host||call.host!==m.host||m.other!==call.sid||remote?.sid!==m.sid||
         remote.slot!==slot||!sameList(m.own,remote.ids)||!sameList(m.ids,combineList()))return;
      // Duplicate checks must not mint a second grant. Withdraw our own
      // outstanding challenge before agreeing to a lower coordinator.
      let ok=call.approved;
      if(ok&&(ok.id!==id||ok.slot!==slot||ok.nonce!==m.nonce||ok.sid!==m.sid))return;
      if(!ok){
        clearTimeout(call.combining?.timer);call.combining=null;
        ok=call.approved={...remote,own:combineList(),nonce:m.nonce};
        ok.timer=setTimeout(()=>{if(call?.approved===ok){clearCombine();reconcile();}},9000);
      }
      if(ok.sent!=null&&clock()-ok.sent<400)return;
      ok.sent=clock();
      for(const p of joined())send(p.id,'combineVote',{nonce:m.nonce,leader:id,other:m.sid,ids:ok.ids,own:ok.own});
      agreeCombine(ok);
      return;
    }
    const check=call.combining;
    if(!owner()||!check||m.sid!==call.sid||check.nonce!==m.nonce||!valid(m.grant)||
       !check.ids.includes(id)||check.answers.has(id)||!call.audience?.has(id)||
       (id===check.id?check.slot:api.slot?.(id))!==slot)return;
    check.answers.set(id,{slot,grant:m.grant});
    if(check.answers.size!==check.ids.length)return;
    const remote=combineDirectory(check.id);
    clearCombine();
    if(remote?.sid!==check.sid||!sameList(remote.ids,check.ids)||!sameList(check.own,combineList())||
       check.ids.some(uid=>!call.audience.has(uid)||!channelLink(uid,check.answers.get(uid).slot)))return;
    const peers=joined(),extra=check.ids.map(uid=>{
      const p=add(uid,'connecting'),a=check.answers.get(uid);
      p.slot=a.slot;p.ticket=p.merge=a.grant;p.groupJoin=true;
      return p;
    });
    // Null grants preserve an existing authenticated pair. No peer has
    // to reveal its old pair key to the new coordinator or replace a PC.
    for(const a of check.ids)for(const b of check.ids)if(a<b)call.keys.set(pair(a,b),null);
    const sent=[];
    for(const p of peers){
      if(!sendRoster(p,check.own.concat(check.ids),true)){
        for(const q of extra)dispose(q);
        for(const q of sent)sendRoster(q,check.own);
        return;
      }
      sent.push(p);
    }
    for(const p of extra)p.joined=true;
    roster(sent);api.draw();
  }
  function commitCombine(id,m,slot){
    const ok=call?.approved;
    if(!ok||!valid(ok.grant)||!canCombine()||id!==ok.id||m.sid!==ok.sid||slot!==ok.slot||m.merge!==ok.grant||
       !valid(m.edition)||!Number.isSafeInteger(m.order)||m.order<1||!sameList(ok.own,combineList())||
       ok.ids.some(uid=>!groupAllowed(call.roomKey,uid))||!Array.isArray(m.list)||
       m.list.length!==ok.ids.length+call.peers.size||new Set(m.list.map(x=>x?.id)).size!==m.list.length||
       m.list.some(x=>!valid(x?.id)||(call.peers.has(x.id)?x.key!==null:!ok.ids.includes(x.id)||!valid(x.key))))return;
    if(owner())for(const uid of listeners())if(visible(uid))withdraw(uid);
    clearCombine();call.keys.clear();
    if(channels.get(call.host)?.sid===call.sid)channels.delete(call.host);
    Object.assign(call,{previousSid:call.sid,sid:m.sid,host:id,open:false,audience:null,
      friendsOpen:false,hostRoster:null,edition:m.edition,privacy:null});
    health?.start(call);
    for(const p of joined()){
      clearTimeout(p.rosterReceipt);clearTimeout(p.syncRetry);
      p.coordinated=false;p.checked=false;p.verificationCode='';
      // Only the call-bound verification code changes. Recheck the same
      // certificate on the same DTLS channel without touching either track.
      FrameCallSecurity.verifyMedia(p.pc,self,p.id,m.sid,p.remoteFingerprint,p.video).then(code=>{
        if(current(p)&&p.secure&&call.sid===m.sid){p.verificationCode=code;refresh();}
      }).catch(()=>{if(current(p)&&call.sid===m.sid)finish(unverified);});
    }
    const host=add(id,'connecting');
    host.slot=slot;host.checked=true;host.rosterSeen=m.order;
    updateMembers(m.list);
    if(current(host))send(id,'rosterAck',{order:m.order});
  }
  function start(host,sid,label,channel=false,room=null){
    error='';
    call={host,sid,title:label,channel,roomId:room?.id,open:room?.open===true,
      camera:null,video:false,cameraCapable:!!surface,roomKey:'',
      peers:new Map(),keys:new Map(),offers:new Map(),reserved:0,startedAt:room?Date.now():0};
    health?.start(call);
    api.clearAlert?.();post('call:on');api.active?.(true);
    audio.resume();
  }
  // A peer may keep its UID and even its object when a prepared handoff
  // commits. Timeouts must belong to the exact phase that armed them.
  function clearPeerTimer(p){
    clearTimeout(p.timer);p.timer=null;
  }
  function armPeer(p,fn,ms){
    clearPeerTimer(p);
    const timer=p.timer=setTimeout(()=>{
      if(!current(p)||p.timer!==timer)return;
      p.timer=null;fn();
    },ms);
  }
  function add(id,phase,invite){
    const {volume,restoreVolume}=playback(id);
    if(volume!==1||audio.volumes?.has(id))audio.setVolume(id,volume);
    const p={id,phase,joined:false,coordinated:owner(),wasMember:managed()&&groupAllowed(call.roomKey,id),
      volume,restoreVolume,muted:true,deaf:false,speaking:false};
    if(p.wasMember)(call.members??=new Set()).add(id);
    call.peers.set(id,p);
    if(invite){p.invite=invite;p.slot=invite.slot??api.slot?.(id);}
    armPeer(p,()=>fail(p,phase==='invited'?'Нет ответа. Убедитесь, что у друга FrameRoom 2.3.0 или новее.':failed),
      invite?Math.max(1,leftOf(invite)):phase==='invited'?ringMs:connectMs);
    return p;
  }
  function closePeer(p){
    clearTimeout(p.replayTimer);clearTimeout(p.repairTimer);
    clearTimeout(p.rosterTimer);p.rosterTimer=null;
    clearTimeout(p.rosterReceipt);clearTimeout(p.syncRetry);
    clearAudioWatch(p);
    if(p.track)p.track.onmute=p.track.onunmute=p.track.onended=null;
    clearPeerTimer(p);clearTimeout(p.retry);clearTimeout(p.switchGrace);clearTimeout(p.signalTimer);clearTimeout(p.ringProbe);
    if(p.videoTrack){
      p.videoTrack.onmute=p.videoTrack.onunmute=p.videoTrack.onended=null;
      p.videoTrack.stop();
    }
    if(p.pc){
      p.pc.onicecandidate=p.pc.onconnectionstatechange=p.pc.ontrack=null;
      p.pc.close();
    }
  }
  function dispose(p){
    health?.changed(p,'leave');
    if(candidates.has(p.id))unstage(candidates.get(p.id));
    call.peers.delete(p.id);
    closePeer(p);audio.remove(p.id);
    if(p.joined||p.ticket)api.release(p.id);
    for(const k of call.keys.keys())if(k.includes(p.id))call.keys.delete(k);
  }
  function finish(message='',notify=true,moved=false){
    if(!call)return;
    clearCombine();
    health?.stop();
    clearGive(true,false);
    if(incoming?.waitingFor===call.sid){
      send(incoming.id,'decline',{sid:incoming.sid,nonce:incoming.nonce});clearIncoming();
    }
    flushLevels();stopCamera();
    cancelOffers();
    if(owner()){
      returnNotice(true);
      const seats=joined().sort((a,b)=>a.id<b.id?-1:1);
      // Agree on a member as successor when the whole roster supports the
      // extension. Older clients retain the original deterministic ordering.
      const nominate=notify&&call.channel&&call.roomKey&&call.audience&&seats.every(p=>p.returnCap&&p.secure);
      const successor=nominate&&(seats.find(p=>call.audience.has(p.id))||seats[0]);
      const secret=successor?rememberReturn(successor,call.audience.has(successor.id)):undefined;
      // Pending invitations expire with this coordinator. Established
      // participants retain their links, audio tracks and any ongoing shares.
      if(notify)for(const p of call.peers.values()){
        if(!p.joined&&p.invite)finishInvite(p.id,p.slot,p.invite,{type:'end',sid:call.sid,nonce:p.invitation});
        else send(p.id,p.joined?'handoff':'end',p.joined&&successor?
          {successor:successor.id,returnTo:p===successor?secret:undefined}:{});
      }
      if(!moved&&call.open)for(const id of listeners())if(visible(id))withdraw(id);
    }else if(notify){
      // The coordinator and its successor can both leave before the first
      // handoff arrives. Also tell the other members over their own links.
      const returnTo=call.privateJoin?rememberReturn(call.peers.get(call.host)):undefined;
      send(call.host,'leave',{returnTo});
      for(const p of joined())if(p.id!==call.host)send(p.id,'leave');
    }
    for(const p of call.peers.values())dispose(p);
    transferred=moved;call=null;error='';ptt=false;post('ptt:off');post('call:off');
    audio.close();if(!closed){audio=makeAudio();api.active?.(false);}
    api.draw();transferred=false;
    if(message)api.flash(message);
  }
  function inherit(p,handoff){
    if(!current(p)||p.id!==call.host||!p.joined)return finish('Разговор завершён.',false);
    clearCombine();
    cancelOffers();
    const old=call.host;
    if(channels.get(old)?.sid===call.sid)channels.delete(old);
    dispose(p);
    const others=joined();
    if(!others.length&&!call.channel)return finish('',false);
    // All members have the same authenticated roster. A deterministic
    // successor also covers a coordinator closing the app without notice.
    const rosterIds=[self,...others.map(o=>o.id)].sort();
    const allowed=managed()?rosterIds.filter(id=>groupAllowed(call.roomKey,id)):rosterIds;
    const successors=allowed.length?allowed:rosterIds;
    call.host=call.channel&&p.returnCap&&successors.includes(handoff?.successor)?handoff.successor:successors[0];
    call.privateJoin=false;
    call.open=false;call.inherited=true;call.friendsOpen=false;call.reserved=0;call.syncing=!owner();
    if(owner()){
      offerReturn(p,handoff?.returnTo);
      call.startedAt||=Date.now();
      for(const o of others){
        call.keys.set(pair(self,o.id),o.key);
        // The successor does not know other people's pair tokens. A null
        // entry preserves an already known pair, never creates a new one.
        for(const q of others)if(o.id<q.id)call.keys.set(pair(o.id,q.id),null);
      }
      roster();
    }else{
      const next=call.peers.get(call.host);
      next.checked=true;
      // Handoffs arrive on different links. The new coordinator pushes a
      // roster to early switchers and answers late switchers individually.
      if(next.ready){if(call.channel)requestRoster(next);else send(next.id,'sync');}
    }
    api.draw();
  }
  function fail(p,message=failed,notify=true){
    if(!current(p))return;
    if(p.move)return taking?cancelTake(moveError):unstage(p);
    if(!owner()){
      if(p.id===call.host)return finish(message,notify);
      // A guest can lose the departing peer's link before the host sends
      // the new roster. Remove only that pair and its screen immediately.
      dispose(p);api.draw();return;
    }
    if(p.sponsor)send(p.sponsor,'cancelled',{target:p.id,nonce:p.invitation});
    if(notify)send(p.id,'end');
    dispose(p);
    // A reservation exists only while its sponsor is a current member.
    for(const candidate of call.peers.values())if(candidate.sponsor===p.id){
      send(candidate.id,'end');dispose(candidate);
    }
    if(!call.peers.size&&!call.channel)return finish(message);
    if(p.joined)roster();else notifySeats();
    if(message)problem(message);
    api.draw();
  }
  function kick(id,sid,kickToken){
    const p=call?.peers.get(id);
    if(!p||call.sid!==sid||!kickToken||kickHandle(p)!==kickToken)return false;
    if(!owner()){
      // The coordinator rechecks the caller's authority against its own
      // manifest and binds the request to the target's current admission.
      if(id===call.host)return send(id,'moderate',{target:id,seat:p.key});
      return valid(p.seat)&&send(call.host,'moderate',{target:id,seat:p.seat});
    }
    // 'end' uses the ordered control path and also closes the call on
    // older clients. The remaining peers receive the normal new roster.
    if(!send(id,'end',{reason:'kick'}))return false;
    fail(p,'',false);
    return true;
  }
  const pair=(a,b)=>a<b?a+b:b+a;
  function pairKey(a,b){
    const name=pair(a,b);
    if(!call.keys.has(name))call.keys.set(name,token());
    return call.keys.get(name);
  }
  // The inviter already counts their own offers locally. Other members
  // only need a count, never the identities of people who haven't joined.
  function notifySeats(){
    const pending=Array.from(call.peers.values()).filter(p=>!p.joined);
    for(const peer of joined()){
      const count=pending.filter(p=>p.sponsor!==peer.id).length;
      if(count!==(peer.lastCount||0)&&send(peer.id,'seats',{count}))peer.lastCount=count;
    }
  }
  // A bounded repair is scoped to the coordinator's current authenticated
  // connection. Never use the public directory as media authorization.
  function requestRoster(host,missing){
    if(!call?.channel||owner()||!host?.joined||!host.checked||host.id!==call.host||
       !current(host)||!valid(host.key)||!eligible(host.id))return;
    const waiting=missing||host;
    clearTimeout(waiting.syncRetry);
    const pair=missing&&{repair:missing.id,grant:missing.key};
    const seen=host.rosterSeen||0;
    const attempt=left=>{
      if(!current(host)||host.id!==call.host||owner()||!eligible(host.id)||
         (missing?!current(missing)||!missing.repairing||!eligible(missing.id):(host.rosterSeen||0)!==seen))return;
      if(onLink(host))send(host.id,'sync',pair);
      if(left)waiting.syncRetry=setTimeout(()=>attempt(left-1),left===2?850:2300);
    };
    attempt(2);
  }
  function repairGuest(p){
    if(!call?.channel||owner()||!current(p)||p.move||p.id===call.host||!p.joined||
       !valid(p.key)||!eligible(p.id)||!api.allowed())return false;
    const host=call.peers.get(call.host);
    if(!host?.secure||!host.checked||!onLink(host))return false;
    if(p.repairing)return true;
    // Preserve the admission but release every media resource immediately.
    // Only a new coordinator-issued pair grant may restart this connection.
    health?.changed(p,'lost');closePeer(p);audio.remove(p.id);
    p.pc=p.sender=p.cameraSender=p.track=p.videoTrack=null;
    p.secure=p.speaking=p.ready=false;p.verificationCode='';
    p.repairing=p.relinking=true;p.phase='connecting';p.epoch=(p.epoch||0)+1;
    armPeer(p,()=>retryGrant(p),connectMs);
    requestRoster(host,p);api.draw();return true;
  }
  function retryGrant(p){
    if(!current(p)||!p.repairing)return;
    const host=call.peers.get(call.host);
    // A guest is not authorised to evict another guest. Keep the missing
    // seat inert until the coordinator confirms removal or a new grant.
    if(!host?.joined||!p.joined||!eligible(p.id)||!api.allowed())return fail(p);
    if(host.secure&&host.checked&&onLink(host))requestRoster(host,p);
    armPeer(p,()=>retryGrant(p),30000);
  }
  function sendRoster(p,ids,addition=false,attempt=0){
    if(managed())p.canRemove=ids.filter(uid=>mayRemove(p.id,uid)).join('/');
    // A participant joining later must reach the current installation,
    // including when it is a phone and the default chat path is the PC.
    const list=ids.filter(id=>id!==p.id).map(id=>({
      id,key:pairKey(id,p.id),slot:id===self?api.ownSlot?.():call.peers.get(id)?.slot,
      seat:managed()&&id!==self&&mayRemove(p.id,id)?(call.peers.get(id).seat??=token()):undefined
    }));
    // A control revision and a recipient have their own ordered updates.
    const order=call.channel?(p.rosterOrder=(p.rosterOrder||0)+1):undefined;
    // One opaque version across recipients. Per-recipient order still
    // protects the actual admission and its pair grants from late packets.
    const rosterKey=ids.slice().sort().join('/');
    if(call.hostRoster!==rosterKey){call.hostRoster=rosterKey;call.edition=token();}
    const guestLimits=call.guestLimits||managed()&&!groupAllowed(call.roomKey,p.id);
    const ok=send(p.id,'members',{list,order,edition:call.edition,merge:p.merge,guestLimits:guestLimits?1:undefined},addition);
    if(call?.channel){
      clearTimeout(p.rosterReceipt);
      // A successful queue write is not a receipt. Recompute from joined
      // seats, never replay a withdrawn invitation or an obsolete key.
      if(attempt<2&&(!addition||ok))p.rosterReceipt=setTimeout(()=>{
        if(!current(p)||!owner()||!p.joined||p.rosterOrder!==order||p.ackOrder===order||
           !eligible(p.id)||!onLink(p))return;
        sendRoster(p,[self,...joined().map(o=>o.id)],false,attempt+1);
      },attempt?2400:1100);
    }
    return ok;
  }
  function roster(notified){
    const peers=joined(),ids=[self,...peers.map(p=>p.id)];
    for(const p of peers)if(!notified?.includes(p))sendRoster(p,ids);
    for(const p of peers)if(!p.key)connect(p,pairKey(self,p.id));
    notifySeats();announce();
  }
  function updateMembers(list,canRejoin=false){
    if(!Array.isArray(list)||list.length<1||list.length>limit||
       !list.some(m=>m?.id===call.host&&valid(m.key))||
       list.some(m=>!valid(m?.id)||m.id===self||!(valid(m.key)||m.key===null))||
       new Set(list.map(m=>m.id)).size!==list.length)return finish(unavailable);
    call.syncing=false;call.hasRoster=true;
    for(const p of call.peers.values())if(!list.some(m=>m.id===p.id)||!mayEnter(p.id))dispose(p);
    for(const {id,key,slot,seat} of list){
      if(!eligible(id)||!mayEnter(id))continue;
      if(key===null){
        const kept=call.peers.get(id);
        if(kept)kept.seat=valid(seat)?seat:undefined;
        continue;
      }
      clearOffer(id);
      let p=call.peers.get(id)||add(id,'connecting');
      if(p.key&&p.key!==key){
        // Only a newer roster authenticated by the current coordinator
        // can replace a visitor. Never rotate the coordinator itself here.
        if(!canRejoin||id===call.host)return finish(failed);
        dispose(p);p=add(id,'connecting');
      }
      p.seat=valid(seat)?seat:undefined;
      if(!p.key){
        if(typeof slot==='boolean')p.slot??=slot;
        p.joined=true;connect(p,key);
      }
    }
    api.draw();
  }
  function check(p){
    p.phase='connecting';
    armPeer(p,()=>fail(p),connectMs);
    p.check=token();p.others=joined().map(o=>o.id);
    pendingSignal(p,'check',{others:p.others,nonce:p.check});
    refresh();
  }
  function admit(p){
    if(!admissionAllowed(p))return fail(p,'');
    const existing=joined(),ids=existing.map(o=>o.id);
    if(ids.join()!==p.others.join())return check(p);
    if(p.sponsor&&!member(call.sid,p.sponsor))return fail(p,'');
    p.check=null;p.slot??=api.slot?.(p.id);
    const notified=[];
    if(call.channel&&existing.length){
      // Send the addition to the people already talking before issuing the
      // visitor's pair grants. A busy control link must not evict its owner.
      // The original admission timer continues to bound this wait.
      if(!eligible(p.id)||!onLink(p))return fail(p,'');
      const proposed=[self,...ids,p.id];
      for(const other of existing){
        if(onLink(other)&&sendRoster(other,proposed,true)){notified.push(other);continue;}
        if(notified.length){
          // A partially announced change has to be revoked immediately.
          // Only notify the peers that actually received the proposal.
          for(const prior of notified)sendRoster(prior,[self,...ids]);
          return fail(p,failed);
        }
        const delay=p.rosterDelay||120;
        p.rosterDelay=Math.min(2000,delay*2);
        const timer=p.rosterTimer=setTimeout(()=>{
          if(!current(p)||p.rosterTimer!==timer||!owner()||p.joined)return;
          p.rosterTimer=null;admit(p);
        },delay);
        return;
      }
    }
    if(p.privateJoin){call.returnSeat=null;p.privateJoin=null;p.returned=true;}
    p.sponsor=null;p.joined=true;
    roster(notified);api.draw();
  }
  // Invitations travel over the actual friendship link. The coordinator
  // serializes seat reservations, but cannot accept on the guest's behalf.
  function clearOffer(id,release=false,cancel=false){
    const offer=call?.offers.get(id);
    if(!offer)return;
    call.offers.delete(id);clearTimeout(offer.timer);
    if(release)send(call.host,'release',{target:id,nonce:offer.nonce});
    if(cancel&&offer.ringing)send(id,'end',{nonce:offer.nonce});
    if(!offer.ringing&&offer.replyTo)send(id,'busy',offer.replyTo);
  }
  function cancelOffers(){
    for(const id of call.offers.keys())clearOffer(id,false,true);
  }
  function reservation(p,m){
    const {target,nonce}=m;
    if(!valid(target)||!valid(nonce)||!member(call.sid,p.id)||p.key!==m.key)return;
    const prev=call.peers.get(target);
    if(m.type==='release'){
      if(prev?.sponsor===p.id&&prev.invitation===nonce)fail(prev,'');
      return;
    }
    if(prev||!eligible(target)||!mayInvite(p.id)||!mayEnter(target)||call.peers.size>=limit){
      send(p.id,'cancelled',{target,nonce,full:call.peers.size>=limit});return;
    }
    const guest=add(target,'invited');
    guest.sponsor=p.id;guest.invitation=nonce;guest.ticket=token();
    if(!send(p.id,'reserved',{target,nonce,ticket:guest.ticket}))dispose(guest);
    notifySeats();api.draw();
  }
  function reserved(p,m){
    const {target,nonce,ticket}=m,offer=call.offers.get(target);
    if(!offer||offer.nonce!==nonce||!p.ready||p.key!==m.key)return;
    if(m.type==='cancelled'){
      clearOffer(target,false,true);
      if(m.joining===true)return refresh();
      problem(m.full?'Сейчас нет свободных мест.':'Приглашение недоступно или уже отправлено.');
      return;
    }
    if(!valid(ticket)||offer.ringing||!mayInvite(self)||!mayEnter(target))return;
    offer.ringing=reachableFriend(target)&&send(target,'ring',{host:p.id,ticket,nonce,
      title:call.title,channel:call.channel,group:true,video:!!call.camera,replyTo:offer.replyTo});
    if(!offer.ringing){
      clearOffer(target,true);problem('Друг сейчас не в сети.');
    }
  }
  function redeem(p){
    if(!current(p)||!p.via||p.checked)return;
    clearTimeout(p.retry);
    if(onLink(p))send(p.id,'redeem',{nonce:p.invitation,sponsor:p.via});
    else api.dial(p.id,p.slot);
    p.retry=setTimeout(()=>redeem(p),3500);
  }
  // Before media admission a new DTLS channel can replace an invitation,
  // an explicit answer or its membership check. Keep the original packet
  // for this installation only. A retry never starts a new call or input.
  const pendingEnds=new Map();
  function finishInvite(id,slot,invite,packet){
    if(typeof slot!=='boolean'||!api.control)return send(id,packet.type,packet);
    if(!eligible(id)||!api.friend(id))return;
    if(onLink({id,slot})&&api.send(id,packet,slot))return;
    if(leftOf(invite)<=0)return;
    pendingEnds.set(id+packet.sid,{id,slot,invite:{until:invite.until,deadline:invite.deadline},packet});
    if(pendingEnds.size>32)pendingEnds.delete(pendingEnds.keys().next().value);
  }
  function pendingSignal(p,type,body){
    if(!call.direct||p.joined||typeof p.slot!=='boolean'||!api.control)return send(p.id,type,body);
    const next=p.handshake={type,body,path:api.control(p.id,p.slot),tries:0};
    const attempt=()=>{
      if(!current(p)||p.handshake!==next||p.joined||!api.allowed()||
         !eligible(p.id)||!api.friend(p.id)||p.invite&&leftOf(p.invite)<=0)return false;
      if(!onLink(p)||api.control(p.id,p.slot)!==next.path)return false;
      // A replacement channel still needs the current invitation once.
      if(next.repaired&&type==='ring'&&p.ringing)return true;
      if(next.repaired)api.voiceRepair?.(false);
      if(send(p.id,type,body)){
        // A successful local send is not a remote acknowledgement. A fresh
        // stage replaces this object; never repeat a later stage or change
        // the authenticated installation, SID, nonce or invitation lifetime.
        if(!next.repaired&&p.handshake===next&&!p.joined&&!(type==='ring'&&p.ringing)){
          next.repaired=true;
          p.signalTimer=setTimeout(attempt,setupRetry);
        }
        return true;
      }
      if(next.repaired||++next.tries>2)return false;
      p.signalTimer=setTimeout(attempt,next.tries*350);return true;
    };
    clearTimeout(p.signalTimer);
    return attempt();
  }
  function resumeSignal(p){
    const h=p.handshake;
    if(!h||p.joined||!onLink(p)||h.path===api.control(p.id,p.slot))return;
    pendingSignal(p,h.type,h.body);
  }
  function invite(ids,initial=false,replyTo){
    if(!canInvite()||!ids.length||ids.length>freeSeats()||
       new Set(ids).size!==ids.length||ids.some(id=>!reachableFriend(id)||!mayEnter(id)||call.peers.has(id)||call.offers.has(id)))
      return problem('Выберите друзей в сети, которых ещё нет в разговоре.');
    error='';
    if(!owner()){
      let pending=false;
      for(const id of ids){
        const nonce=token();
        if(!send(call.host,'reserve',{target:id,nonce}))continue;
        const offer={nonce,replyTo};
        call.offers.set(id,offer);
        offer.timer=setTimeout(()=>{
          if(call?.offers.get(id)!==offer)return;
          clearOffer(id,true,true);problem('Срок приглашения истёк.');
        },ringMs+connectMs);
        pending=true;
      }
      api.draw();return pending||problem(failed);
    }
    const group=call.channel||ids.length+call.peers.size>1;
    let ok=false;
    for(const id of ids){
      const invite=initial&&call.direct?call.invite:null;
      const p=add(id,'invited',invite);p.invitation=token();
      if(pendingSignal(p,'ring',{title:call.title,channel:call.channel,group,nonce:p.invitation,replyTo,
        direct:initial&&call.direct,until:invite?.until,
        roomKey:initial||call.audience?.has(id)?call.roomKey:'',video:initial?call.video:!!call.camera})){
        ok=true;
        if(p.handshake&&invite){
          const path=p.handshake.path;
          p.ringProbe=setTimeout(()=>{
            if(current(p)&&p.phase==='invited'&&!p.ringing&&leftOf(invite)>0&&onLink(p)&&
               api.control(id,p.slot)===path)api.probe?.(id,p.slot,()=>current(p)&&p.phase==='invited'&&
                 !p.ringing&&leftOf(invite)>0&&api.control(id,p.slot)===path);
          },1200);
        }
      }else dispose(p);
    }
    notifySeats();api.draw();
    return ok||problem(failed);
  }
  function dial(ids,label='',video=false,key='',personal=!label,mic,wakeId,until,slot,deadline){
    if(closed||busy()||elsewhere||!api.allowed()||!ids?.length)return false;
    if(ids.length===1&&personal&&!video&&!api.fullVoice?.(ids[0])&&api.personalPath?.(ids[0])?.state().phase==='online')return beginMesh(ids[0],false,mic);
    if(ids.length===1&&personal&&!video&&!api.fullVoice?.(ids[0])&&api.strictPath?.(ids[0]))return false;
    if(ids.some(meshLink)){
      if(ids.length!==1||!personal||video)return false;
      return beginMesh(ids[0],false,mic);
    }
    const one=personal===true&&ids.length===1,windowTime=one&&lifetime(until);
    if(one&&!windowTime)return false;
    if(one&&deadline!==undefined){
      if(!Number.isFinite(deadline)||deadline<=clock())return false;
      windowTime.deadline=Math.min(windowTime.deadline,deadline);
    }
    start(self,one&&valid(wakeId)?wakeId:token(),title(label));
    call.direct=one;
    if(one)call.invite={...windowTime,slot};
    call.video=call.cameraCapable&&video===true;call.roomKey=roomKey(key);
    if(!invite(ids,true)){finish(failed);return false;}
    ui.open();return true;
  }
  function clearIncoming(){
    if(incoming?.personal)rememberEnd(incoming.id,incoming.sid);
    clearTimeout(incoming?.timer);incoming?.notice?.close();incoming=null;
  }
  function decline(){
    if(direct?.ringing)return endMesh();
    if(!incoming)return;
    const {id,sid,nonce}=incoming;
    if(incoming.personal)finishInvite(id,incoming.slot,incoming,{type:'decline',sid,nonce});
    else send(id,'decline',{sid,nonce});
    clearIncoming();api.draw();
  }
  // Only an established conversation can offer a seat to a direct caller.
  // The original outgoing call does not grant admission to this one.
  function waitingSeat(id){
    return surface&&canInvite()&&!call.syncing&&freeSeats()>0&&friend(id)&&mayEnter(id)&&
      !call.peers.has(id)&&!call.offers.has(id)&&(call.channel&&owner()||screens().length>0);
  }
  function answerWaiting(sid,connect=false){
    if(!incoming?.waitingFor||incoming.sid!==sid||call?.sid!==incoming.waitingFor)return false;
    if(!connect){decline();return true;}
    const {id,nonce}=incoming;
    if(!api.allowed()||!waitingSeat(id)){decline();return problem('Сейчас нельзя добавить участника.');}
    clearIncoming();
    // The reply goes only to the caller on our authenticated friendship link.
    // Non-hosts obtain a normal, single-use guest ticket from the coordinator.
    if(!invite([id],false,{sid,nonce})){
      send(id,'decline',{sid,nonce});api.draw();return false;
    }
    return true;
  }
  function ring(id,m,slot){
    if(!valid(m.nonce)||call?.sid===m.sid)return;
    if(m.channel&&m.roomKey&&api.groupCan&&(!groupAccess(roomKey(m.roomKey),id)||
       !groupAllowed(m.roomKey,id,'inviteVoice')))return;
    if(incoming?.sid===m.sid){
      if(incoming.personal&&m.direct===true&&incoming.id===id&&incoming.nonce===m.nonce&&
         incoming.slot===slot&&leftOf(incoming)>0&&api.allowed())
        api.send(id,{type:'ringing',sid:m.sid,nonce:m.nonce},slot);
      return;
    }
    if(m.host!==undefined&&(!eligible(m.host)||m.host===id||!valid(m.ticket))){
      send(id,'decline',{sid:m.sid,nonce:m.nonce});return;
    }
    const invite=lifetime(m.until);
    if(!invite||m.direct===true&&ended.get(id+m.sid)>clock())return;
    const redirected=m.replyTo!==undefined;
    const pending=call?.peers.get(id);
    // A late response (cancelled, already answered or replaced call) must
    // never end a conversation or ring again after the caller hung up.
    const match=redirected&&surface&&call?.direct&&owner()&&!call.startedAt&&call.peers.size===1&&
      pending?.phase==='invited'&&!pending.joined&&!pending.check&&m.group===true&&
      m.replyTo?.sid===call.sid&&m.replyTo.nonce===pending.invitation;
    const waiting=!redirected&&call&&m.direct===true&&!m.group&&!m.channel&&!m.host&&waitingSeat(id);
    if(taking||elsewhere||direct||(redirected?!match:call&&!waiting)||incoming||!api.allowed()||(!match&&Date.now()<(cooldown.get(id)||0))){
      send(id,'busy',{sid:m.sid,nonce:m.nonce});return;
    }
    cooldown.set(id,Date.now()+2500);
    const entry=incoming={...invite,id,slot,sid:m.sid,nonce:m.nonce,host:m.host,ticket:m.ticket,title:title(m.title),group:m.group===true,channel:m.channel===true,
      roomKey:roomKey(m.roomKey),video:m.video===true,waitingFor:waiting?call.sid:null,redirected,
      timer:setTimeout(()=>{if(incoming===entry)decline();},Math.max(1,leftOf(invite)))};
    // A room may have a single addressee and an invitation may hide its room key.
    // Only an explicit one-to-one dial may request a background phone alert.
    const personal=m.direct===true&&!waiting&&!m.channel&&!m.group&&!m.roomKey&&!m.host&&!m.ticket&&!redirected;
    incoming.personal=personal;
    incoming.notice=api.notify?.(id,incoming.channel?incoming.roomKey:'',personal,incoming.sid,incoming.until);
    // Deliver the transition as one model, so the caller never sees a
    // transient idle screen or a spurious cancelled entry in their journal.
    if(match)finish('',false);
    else{error='';api.draw();}
    // Live proof travels back on the authenticated control channel only.
    if(personal&&entry===incoming&&leftOf(entry)>0)
      api.send(id,{type:'ringing',sid:entry.sid,nonce:entry.nonce},slot);
  }
  function accept(mic,localChannel){
    if(direct?.ringing){
      if(beginMesh(direct.id,true,mic))return true;
      if(direct?.ringing)endMesh();
      return false;
    }
    if(!incoming||call)return;
    if(incoming.personal&&leftOf(incoming)>0&&typeof incoming.slot==='boolean'&&api.allowed()&&
       eligible(incoming.id)&&api.friend(incoming.id)&&!onLink(incoming)){
      api.flash('Восстанавливаем связь. Повторите ответ после подключения.');return false;
    }
    if(leftOf(incoming)<=0||!api.allowed()||!(incoming.channel?channelFriend(incoming.id,incoming.slot):friend(incoming.id)))return decline();
    const {id,sid,title,nonce,channel,host,ticket,roomKey:address,video,slot,personal}=incoming;
    if(host&&!eligible(host))return decline();
    const room=channel?address||roomKey(localChannel):'';
    if(room&&api.groupCan&&(!groupAccess(room,host||id)||!groupAllowed(room,id,'inviteVoice')))return decline();
    clearIncoming();start(host||id,sid,title,channel);
    call.roomKey=address||(channel?roomKey(localChannel):'');call.video=video;
    const p=add(host||id,'connecting');
    if(personal){p.slot=slot;call.direct=true;}
    if(host){
      p.ticket=ticket;p.via=id;p.invitation=nonce;
      redeem(p);
    }else if(!pendingSignal(p,'accept',{nonce}))return finish(failed);
    api.draw();ui.open();return true;
  }
  // Closed by default. Only the starter's friends can use public entry.
  function channel(key,label,ids,friendsOpen=false,ringIds){
    if(!surface||busy()||elsewhere||!api.allowed()||!channelAllowed()||!roomKey(key)||!Array.isArray(ids))return false;
    if(!localAccess(key))return false;
    // A fast click can race the response to handoff on the same ordered
    // channel. Rejoin that conversation instead of creating a second SID.
    for(const r of continuations.values())if(r.address===key&&channelFriend(r.id,r.slot)){
      if(r.member&&!ids.includes(r.id)){forgetReturn(r);continue;}
      return joinGroup(r.id,r.sid,key,label,!r.member);
    }
    start(self,token(),title(label),true,{id:key,open:true});
    call.roomKey=key;call.audience=new Set(ids.filter(id=>eligible(id)&&(!managed()||groupAccess(key,id))));
    if(managed())call.members=new Set(call.audience);
    call.friendsOpen=friendsOpen===true&&mayInvite(self);
    if(ringIds?.length&&mayInvite(self))invite(ringIds);
    announce();api.draw();ui.open();return true;
  }
  function room(r){
    if(direct)return direct.ringing?false:ui.open();
    if(call)return ui.open();
    if(!r?.voice||!api.allowed()||incoming)return;
    start(self,token(),r.name,true,r);announce();api.draw();ui.open();
  }
  function join(id,sid){
    if(direct)return direct.ringing?false:ui.open();
    if(call)return ui.open();
    const a=channels.get(id);
    if(!a||sid&&sid!==a.sid||!channelOnline(id,a)||incoming||taking||elsewhere||!api.allowed())return;
    if(a.roomKey&&api.groupCan)return joinGroup(id,a.sid,a.roomKey,a.title);
    start(id,a.sid,a.title,true);call.roomKey=a.roomKey;add(id,'connecting').slot=a.slot;
    if(!send(id,'join'))return finish(failed);
    api.draw();ui.open();return true;
  }
  // The group owner can tell two non-friends about a live channel. The
  // authenticated endpoint still checks its own current membership list.
  function joinGroup(id,sid,address,label,privateReturn=false){
    if(!surface||busy()||elsewhere||!api.allowed()||!channelAllowed()||!eligible(id)||!valid(sid)||!roomKey(address))return false;
    const hint=continuations.get(id),r=hint?.sid===sid&&hint.address===address?hint:null;
    if(!localAccess(address)||!privateReturn&&api.groupCan&&!groupAccess(address,id))return false;
    if(privateReturn&&(!r||r.member||!channelFriend(id,r.slot)))return false;
    if(r&&!r.member&&!privateReturn)return false;
    start(id,sid,title(label),true);call.roomKey=address;
    const p=add(id,'connecting');p.ticket=token();p.groupJoin=true;
    const a=channels.get(id);
    if(a?.sid===sid&&a.roomKey===address)p.slot=a.slot;
    if(r){p.slot=r.slot;p.resumeSeat=r.secret;call.privateJoin=!r.member;forgetReturn(r);}
    requestGroup(p);api.draw();ui.open();return true;
  }
  function requestGroup(p){
    if(!current(p)||p.checked||p.joined)return;
    clearTimeout(p.retry);
    if(onLink(p))send(p.id,'joinGroup',p.resumeSeat?{resumeSeat:p.resumeSeat}:{roomKey:call.roomKey});
    else if(!p.resumeSeat&&!api.friend(p.id)&&api.groupDial&&groupAccess(call.roomKey,p.id))api.groupDial(p.id,p.slot);
    else api.dial(p.id,p.slot);
    p.retry=setTimeout(()=>requestGroup(p),3500);
  }

  // Only the paired device link carries a snapshot. Candidate transports
  // have no roster entry, playback or sending track until the old device
  // releases its seat. Pair keys stay bound to the original roster.
  let paired=false,advertised='',elsewhere=null,taking=null,giving=null,transferred=false;
  const candidates=new Map();
  const moveError='Не удалось перейти. Разговор остался на другом устройстве.';
  function canMove(){
    return !!call&&!!surface&&!incoming&&!!call.startedAt&&!call.syncing&&!call.offers.size&&
      !call.reserved&&!candidates.size&&api.transferable?.()&&
      (call.channel||call.peers.size===1)&&
      [...call.peers.values()].every(p=>typeof p.slot==='boolean'&&p.continuity&&p.secure&&p.phase==='active'&&onLink(p));
  }
  function publishCall(){
    if(!paired||closed)return;
    const state=call?{sid:call.sid,channel:call.channel,label:call.title||profile(call.peers.keys().next().value)?.name,
      available:canMove(),mic:!!audio.mic&&!audio.muted}:direct&&!direct.ringing?
      {sid:direct.sid,label:direct.peer.name,available:false}:null;
    const next=JSON.stringify(state);
    if(advertised!==next){
      advertised=next;
      if(!api.account({type:'state',state}))advertised='';
    }
  }
  function deviceStatus(on){
    paired=on;advertised='';elsewhere=null;
    if(!on){cancelTake();if(!giving?.paused)clearGive();}
    refresh();
  }
  function moveSignal(p,step,body={}){
    return api.send(p.id,{type:'move',sid:p.sid,key:p.key,rev:p.rev,move:p.move,step,...body},p.slot);
  }
  function unstage(p,cancel=true){
    if(candidates.get(p.id)!==p)return;
    candidates.delete(p.id);
    if(cancel)moveSignal(p,'cancel');
    closePeer(p);
    if(!taking&&!closed)publishCall();
  }
  function cancelTake(message='',notify=true){
    if(!taking)return;
    const t=taking;taking=null;clearTimeout(t.timer);
    if(notify)api.account({type:'abort',move:t.move,sid:t.sid});
    for(const p of candidates.values())unstage(p);
    audio.close();if(!closed)audio=makeAudio();
    error=message;refresh();
  }
  function clearGive(notify=false,restore=true){
    if(!giving)return;
    const g=giving;giving=null;clearTimeout(g.timer);
    if(restore&&g.paused&&call?.sid===g.sid)audio.deafen(g.deaf);
    if(notify)api.account({type:'abort',move:g.move,sid:g.sid});
    if(restore&&call?.sid===g.sid)queueMicrotask(()=>{if(!closed&&call?.sid===g.sid&&!giving)refresh();});
  }
  function released(){
    clearGive(false,false);finish('',false,true);
  }
  async function take(sid){
    if(closed||busy()||!surface||!paired||!elsewhere?.available||elsewhere.sid!==sid||!api.allowed())return false;
    if(!api.transferable?.())return problem('Завершите показ или просмотр и проверьте режим связи.');
    const t=taking={sid,move:token(),mic:elsewhere.mic};
    error='';t.timer=setTimeout(()=>{if(taking===t)cancelTake(moveError);},26000);
    // Gesture-bound permission check. The gate remains closed and no
    // sender is attached during preparation, even on an unmuted source.
    audio.deafen(true);audio.resume();refresh();
    const ok=!t.mic||await audio.enable(true);
    if(t!==taking)return;
    if(!ok||!api.account({type:'request',move:t.move,sid}))cancelTake(moveError);
  }
  function snapshotCall(){
    if(!canMove())return null;
    const c=call;
    return {sid:c.sid,host:c.host,title:c.title,channel:c.channel,roomKey:c.roomKey,roomId:c.roomId,
      startedAt:c.startedAt,open:c.open,inherited:c.inherited,friendsOpen:c.friendsOpen,
      audience:c.audience&&[...c.audience],members:c.members&&[...c.members],guestLimits:c.guestLimits,
      keys:[...c.keys],video:c.video,direct:c.direct,
      mic:!!audio.mic&&!audio.muted,deaf:audio.deaf,
      peers:joined().map(({id,key,rev,slot,coordinated,checked,seat,wasMember})=>({id,key,rev:rev||0,slot,coordinated,checked,seat,wasMember}))};
  }
  function stagePeer(info,sid,move){
    const {id,key,slot}=info;
    const p={id,key,slot,sid,move,rev:(info.rev||0)+1,offer:self<id,
      queue:Promise.resolve(),ice:[],iceCount:0,joined:true,phase:'connecting',
      coordinated:!!info.coordinated,checked:!!info.checked,seat:info.seat,wasMember:info.wasMember,
      muted:true,deaf:false,...playback(id)};
    candidates.set(id,p);
    armPeer(p,()=>fail(p),30000);
    ensureLink(p);
    return p;
  }
  function readyToSwitch(p){
    return p.secure&&p.confirmed&&onLink(p)&&p.pc?.connectionState==='connected'&&
      (!p.control||p.control===api.control?.(p.id,p.slot));
  }
  function prepared(){
    const t=taking;
    if(!t?.snapshot||t.sent||candidates.size!==t.snapshot.peers.length)return;
    for(const p of candidates.values())if(!readyToSwitch(p))return;
    if(t.mic&&!audio.mic)return cancelTake(moveError);
    t.sent=true;
    if(!api.account({type:'prepared',sid:t.sid,move:t.move}))cancelTake(moveError);
    else if(taking===t)refresh();
  }
  function installPeer(p){
    const old=call.peers.get(p.id);
    candidates.delete(p.id);clearPeerTimer(p);
    delete p.move;
    p.established=true;p.phase='active';p.connectionNumber=++connectionNumber;
    call.peers.set(p.id,p);
    health?.changed(p);
    if(old){closePeer(old);audio.remove(p.id);}
    replace(p,audio.mic);
    if(p.track)audio.add(p.id,p.track);
    if(p.cameraSender)sendCamera(p);
    status(p);
  }
  function finishTake(){
    const t=taking,s=t.snapshot;
    taking=null;elsewhere=null;clearTimeout(t.timer);
    start(s.host,s.sid,title(s.title),s.channel);
    Object.assign(call,{startedAt:s.startedAt,roomKey:roomKey(s.roomKey),roomId:s.roomId,
      inherited:s.inherited,friendsOpen:s.friendsOpen,open:s.open,video:s.video,direct:s.direct,
      audience:s.audience&&new Set(s.audience.filter(eligible)),members:s.members&&new Set(s.members),guestLimits:s.guestLimits,
      keys:new Map(s.keys),hasRoster:true,moved:true});
    for(const p of candidates.values()){
      moveSignal(p,'commit');installPeer(p);
    }
    if(!s.mic)audio.enable(false);
    audio.deafen(s.deaf);announce();api.draw();ui.open();
  }
  function transferAllowed(s){
    if(!s.channel||!s.roomKey||!api.groupCan)return true;
    const key=roomKey(s.roomKey);
    return !!key&&localAccess(key)&&s.peers.every(p=>groupAllowed(key,p.id)||
      !p.wasMember&&!api.groupMember?.(key,p.id)&&!s.members?.includes(p.id));
  }
  function deviceMessage(m){
    if(!paired||closed||!m)return;
    if(m.type==='state'){
      const s=m.state;
      elsewhere=valid(s?.sid)?{sid:s.sid,label:title(s.label),channel:s.channel===true,
        available:s.available===true,mic:s.mic===true}:null;
      if(taking&&taking.sid!==elsewhere?.sid)cancelTake(moveError);
      refresh();return;
    }
    if(!valid(m.move)||!valid(m.sid))return;
    const {sid,move}=m;
    if(m.type==='request'){
      const snapshot=call?.sid===sid&&!giving&&snapshotCall();
      if(!snapshot){api.account({type:'abort',sid,move});return;}
      // Keep using the active session until the phone owner confirms.
      // The existing request/snapshot messages are unchanged on the wire.
      const pending=!!window.frameRoomAndroid;
      const g=giving={sid,move,pending,stamp:JSON.stringify(snapshot)};
      g.timer=setTimeout(()=>{if(giving===g)clearGive(true);},pending?20000:30000);
      if(!pending&&!api.account({type:'snapshot',sid,move,snapshot}))return clearGive(true);
      refresh();
      return;
    }
    if(giving?.move===move&&giving.sid===sid){
      if(m.type==='abort')return clearGive();
      if(giving.pending)return;
      if(m.type==='accepted'&&giving.paused)return released();
      if(m.type!=='prepared'||giving.paused)return;
      if(giving.stamp!==JSON.stringify(snapshotCall()))return clearGive(true);
      // Keep the old peer connections until the second device confirms
      // receipt. Queuing a packet alone does not mean it arrived.
      giving.deaf=audio.deaf;giving.paused=true;
      clearTimeout(giving.timer);
      const source=giving;
      giving.timer=setTimeout(()=>{if(giving===source)clearGive(true);},6000);
      audio.deafen(true);
      if(!api.account({type:'release',move,sid}))clearGive(true);
      return;
    }
    const t=taking;
    if(t?.move!==move||t.sid!==sid)return;
    if(m.type==='abort')return cancelTake(moveError,false);
    if(m.type==='release'&&t.sent){
      if(!api.allowed()||!api.transferable?.()||t.mic&&!audio.mic||!transferAllowed(t.snapshot)||
         candidates.size!==t.snapshot.peers.length||[...candidates.values()].some(p=>!readyToSwitch(p))||
         !api.account({type:'accepted',move,sid}))return cancelTake(moveError);
      return finishTake();
    }
    if(m.type!=='snapshot'||t.snapshot)return;
    const s=m.snapshot,peers=s?.peers;
    if(s?.sid!==sid||!valid(s.host)||!Array.isArray(peers)||peers.length>limit||
       (!s.channel&&peers.length!==1)||new Set(peers.map(p=>p?.id)).size!==peers.length||
       (s.host!==self&&!peers.some(p=>p?.id===s.host))||!Array.isArray(s.keys)||
       peers.some(p=>!eligible(p?.id)||!valid(p.key)||typeof p.slot!=='boolean'||
        !Number.isSafeInteger(p.rev)||p.rev<0)||s.members!==undefined&&(!Array.isArray(s.members)||!s.members.every(valid))||
       !transferAllowed(s)||s.mic!==t.mic||!api.allowed()||!api.transferable?.())
      return cancelTake(moveError);
    t.snapshot=s;
    for(const info of peers)stagePeer(info,sid,move);
    prepared();
  }
  function receiveMove(id,m,slot){
    if(!valid(m.move)||!valid(m.key)||typeof slot!=='boolean')return;
    let p=candidates.get(id);
    if(!p){
      const old=call?.peers.get(id);
      // The other participant can confirm the committed switch even
      // if the account link drops immediately after delivery.
      if(m.step==='switched'&&giving?.paused&&giving.move===m.move&&call?.sid===m.sid&&
         old?.slot===slot&&old.key===m.key&&m.rev===(old.rev||0)+1)return released();
      if(m.step!=='ready'||!old?.secure||!old.continuity||old.slot===slot||old.key!==m.key||
         call.sid!==m.sid||m.rev!==(old.rev||0)+1||giving)return;
      p=stagePeer({...old,slot},call.sid,m.move);
    }
    if(p.slot!==slot||p.move!==m.move||p.sid!==m.sid||p.key!==m.key||p.rev!==m.rev)return;
    if(m.step==='cancel')return taking?cancelTake(moveError):unstage(p,false);
    if(m.step==='verified'){p.confirmed=true;prepared();return;}
    if(m.step==='commit'){
      const old=call?.peers.get(id);
      if(!taking&&readyToSwitch(p)&&old?.key===p.key&&p.rev===(old.rev||0)+1){
        moveSignal({...p,slot:old.slot},'switched');
        installPeer(p);announce();api.draw();
      }
      return;
    }
    if(['ready','offer','answer','ice'].includes(m.step))signal(p,{...m,type:m.step});
  }
  function sendSignal(p,type,body){
    return p.move?moveSignal(p,type,body):send(p.id,type,body);
  }
  function initialDirect(p){
    return !p.move&&current(p)&&call.direct&&call.peers.size===1&&p.joined&&!p.established&&
      typeof p.slot==='boolean'&&!!api.control&&api.allowed()&&eligible(p.id)&&!!api.friend(p.id);
  }
  function initialDirectPath(p){
    if(initialDirect(p)&&friend(p.id)&&onLink(p))return api.control(p.id,p.slot);
  }
  // The control channel may be replaced between admission and the first
  // media packet. Keep the existing peer connection, admission and timer.
  function resumeSetup(p){
    const path=initialDirectPath(p);
    if(!path||path===p.control)return false;
    p.control=path;p.relinking=false;
    clearTimeout(p.signalTimer);
    if(!p.ready&&owner()&&p.invite)sendRoster(p,[self,p.id]);
    if(!p.ready)ensureLink(p);
    else{
      hello(p);
      const desc=p.pc?.localDescription;
      if(desc&&(!p.offer||!p.received)&&allowedMedia(desc.sdp,p.video))
        sendSignal(p,desc.type,{key:p.key,sdp:desc.sdp});
    }
    api.voiceRepair?.(true);refresh();return true;
  }
  // The two ends agree on the offerer by profile ID. Wait for a mutual
  // ready message because different friends can receive a roster out of order.
  function connect(p,key){
    clearTimeout(p.ringProbe);clearTimeout(p.signalTimer);p.handshake=null;
    p.key=key;p.ticket=null;p.resumeSeat=null;p.via=null;p.phase='connecting';p.offer=self<p.id;
    p.slot??=api.slot?.(p.id);
    p.queue=Promise.resolve();p.ice=[];p.iceCount=0;
    armPeer(p,()=>connectionTimeout(p),p.until?Math.max(1,leftOf(p)):connectMs);
    ensureLink(p);
    // A lost admission message leaves the callee unable to answer ready.
    // Only the owner may reissue the current one-to-one roster, and only
    // while waiting on the same authenticated installation.
    const path=initialDirectPath(p);
    if(path)p.control=path;
    if(path&&owner()&&p.invite)p.signalTimer=setTimeout(()=>{
      if(p.ready||p.key!==key||initialDirectPath(p)!==path||!owner())return;
      api.voiceRepair?.(false);sendRoster(p,[self,p.id]);hello(p);
    },setupRetry);
  }
  function hello(p,reply=false){
    const {name,face}=api.self();
    return sendSignal(p,'ready',{name,face,cameraCapable:!!surface,continuity:1,diagnostics:health?1:undefined,
      returnCap:call?.channel||p.move?1:undefined,reconcile:api.groupCan&&(call?.channel||p.move)?1:undefined,reply:reply||undefined});
  }
  function connectionTimeout(p){
    if(!current(p))return;
    // Allow a network switch to outlive one negotiation, but never renew
    // a ringing invitation, device transfer or unverified initial grant.
    if(call.channel&&p.recovering&&p.diagnostics&&canRepair(p)){
      const cap=90000-(clock()-p.gapSince);
      if(cap>0){
        const span=Math.min(cap,ringMs);
        p.until=Date.now()+span;p.deadline=clock()+span;
        if(p.ready&&recover(p))return;
        armPeer(p,()=>connectionTimeout(p),span);
        if(!tryLink(p))ensureLink(p);
        return;
      }
    }
    if(p.recovering&&p.id===call.host)return inherit(p);
    if(!repairGuest(p))fail(p);
  }
  function transportError(p){
    if(!current(p)||p.repairTimer||p.repairing)return;
    if(!p.move&&call.channel&&p.diagnostics&&canRepair(p)){
      // Errors from an interrupted SDP or sender operation are local to
      // this pair. Back off even when the failing promise rejects at once.
      const timer=p.repairTimer=setTimeout(()=>{
        if(current(p)&&p.repairTimer===timer){
          p.repairTimer=null;
          if(!recover(p))mediaLost(p);
        }
      },p.recovering?3500:250);
      suspendMedia(p);
      // A rejected detach must never leave a sender running during backoff.
      if(p.pc){p.pc.onconnectionstatechange=null;p.pc.close();}
      api.draw();return;
    }
    // An initial guest negotiation can lose its control slot before
    // establishing media. Keep the seat and request a new pair grant.
    if(!p.move&&p.diagnostics&&call.channel&&!p.established&&repairGuest(p))return;
    fail(p);
  }
  function replaySetup(p){
    if(!current(p)||!p.ready||p.move||!p.diagnostics||!call.channel||!onLink(p)||!api.allowed())return;
    if(p.replayedAt!=null&&clock()-p.replayedAt<1400)return;
    p.replayedAt=clock();
    hello(p,true);
    const desc=p.pc?.localDescription;
    if(desc&&(!p.offer||!p.received)&&allowedMedia(desc.sdp,p.video))
      sendSignal(p,desc.type,{key:p.key,sdp:desc.sdp});
  }
  function watchSetup(p,step=0){
    if(p.move||!p.diagnostics||!call.channel)return;
    clearTimeout(p.replayTimer);
    const timer=p.replayTimer=setTimeout(()=>{
      if(!current(p)||p.replayTimer!==timer||p.secure||!p.ready||p.repairing)return;
      if(step===2){
        if(p.offer&&p.recovering&&onLink(p)&&canRepair(p))recover(p);
        return;
      }
      // Replay the already validated offer/answer before replacing the PC.
      replaySetup(p);watchSetup(p,step+1);
    },[2500,5500,5000][step]);
  }
  function ensureLink(p){
    if(!current(p)||p.ready||!p.key||p.repairing)return;
    clearTimeout(p.retry);
    // A single lost reverse lookup used to strand a pair until the entire
    // roster timed out. Transfer alternate retries to the answering peer,
    // preserving the total attempt budget and the agreed installation.
    const firstLink=call?.channel&&!p.move&&!p.recovering&&p.slot===false;
    const reverse=firstLink&&!p.offer,round=p.dials||0;
    const shouldDial=firstLink?(p.offer?round<2||round%2===1:round===1||round>0&&round%2===0):
      p.offer||p.move||(p.recovering?p.dialAgain:p.slot===true);
    if(onLink(p))hello(p);
    else if(shouldDial&&(p.routeAt==null||clock()-p.routeAt>1500))api.dial(p.id,p.slot);
    p.dialAgain=true;
    // The two ends may receive their rosters in different orders.
    const backoff=p.recovering&&call?.channel?Math.min(12000,1800*2**Math.min(3,Math.floor((p.dials||0)/3))):1800;
    p.dials=(p.dials||0)+1;
    p.retry=setTimeout(()=>ensureLink(p),p.recovering?backoff:reverse&&p.dials===1?5000:3500);
  }
  function enqueue(p,task){
    p.queue=p.queue.then(()=>current(p)&&!p.repairing&&task()).catch(()=>{
      if(!current(p)||p.repairing)return;
      if(p.recovering&&!onLink(p)&&recover(p))return;
      transportError(p);
    });
  }
  function setup(p,tx){
    tx.direction='sendrecv';
    const opus=RTCRtpReceiver.getCapabilities('audio')?.codecs.filter(c=>c.mimeType.toLowerCase()==='audio/opus');
    if(opus?.length&&tx.setCodecPreferences)tx.setCodecPreferences(opus);
    p.sender=tx.sender;
  }
  function setupCamera(p,tx){
    tx.direction='sendrecv';
    p.cameraSender=tx.sender;
  }
  async function local(p,desc){
    if(!current(p))return;
    await p.pc.setLocalDescription(desc);
    if(!current(p))return;
    const pc=p.pc,sdp=pc.localDescription.sdp,{type}=desc;
    if(!allowedMedia(sdp,p.video))throw Error();
    const path=initialDirectPath(p),packet={key:p.key,sdp};
    const sent=sendSignal(p,type,packet);
    if(!sent&&!path&&!initialDirect(p))throw Error();
    // Replay the exact validated description once on a stalled direct call.
    // No new offer, ICE restart, capture request or extension of the deadline.
    if(path)p.signalTimer=setTimeout(()=>{
      if(p.pc!==pc||p.key!==packet.key||initialDirectPath(p)!==path||p.secure||
         (type==='offer'?p.received:pc.connectionState==='connected'))return;
      api.voiceRepair?.(false);
      if(!sendSignal(p,type,packet)&&!sent)fail(p);
    },sent?900:450);
    if(type==='answer')await cap(p);
  }
  async function cap(p){
    if(!current(p))return;
    const params=p.sender.getParameters();
    if(params.encodings?.length){
      params.encodings[0].maxBitrate=64000;
      await p.sender.setParameters(params);
    }
    // One 360p camera source is shared by all peers. Bound the per-peer
    // encoder even on the answering side. A rejected hint must not drop audio.
    if(current(p)&&p.cameraSender)try{
      const video=p.cameraSender.getParameters();
      if(video.encodings?.length){
        video.encodings[0].maxBitrate=720000;
        video.encodings[0].maxFramerate=24;
        await p.cameraSender.setParameters(video);
      }
    }catch{}
  }
  function suspendMedia(p){
    p.epoch=(p.epoch||0)+1;
    if(!p.secure)return;
    health?.changed(p,'lost');
    p.secure=false;p.verificationCode='';p.phase='connecting';
    audio.remove(p.id);
    if(p.sender)replace(p,null);
    if(p.cameraSender)p.cameraSender.replaceTrack(null).catch(()=>{if(current(p))transportError(p);});
  }
  // A newcomer can finish DTLS during a change of its control transport.
  // Never attach tracks until that same roster entry is reachable again.
  // Keep the original connection deadline and the verified host session.
  function waitForChannelLink(p){
    if(!p||p.move||!current(p)||!call.channel||p.established||
       !p.joined||!p.ready||!valid(p.key)||!eligible(p.id)||typeof p.slot!=='boolean'||
       !api.control||!channelAllowed()||!api.allowed()||onLink(p)||!p.pc||p.pc.connectionState!=='connected'||
       !owner()&&!(call.hasRoster&&call.peers.get(call.host)?.checked))return false;
    if(!p.relinking){
      p.relinking=true;api.dial(p.id,p.slot);
    }
    return true;
  }
  async function activateMedia(p,epoch){
    const pc=p.pc;
    const live=()=>current(p)&&p.epoch===epoch&&pc.connectionState==='connected';
    if(!live()||p.secure)return;
    let code;
    try{
      // The aggregate PC event can precede the per-track DTLS state.
      // Wait only for a pending transport, with no inputs attached. A
      // failed identity check is final, never a reason to retry it.
      const pending=FrameCallSecurity.pendingTransport(pc,pc.getTransceivers().map(tx=>tx.sender.transport),live);
      if(pending)await pending;
      if(!live()||p.secure)return;
      code=await FrameCallSecurity.verifyMedia(pc,self,p.id,p.move?p.sid:call.sid,p.remoteFingerprint,p.video);
    }catch{
      if(!live())return;
      // Identity failures are final. Keep transient loss of the control
      // slot and failures in playback or rendering out of this path.
      if(p.move||owner())fail(p,unverified);
      else finish(unverified);
      return;
    }
    if(!live())return;
    if(p.move){
      if(!onLink(p)||!moveSignal(p,'verified'))return fail(p);
      p.verificationCode=code;p.secure=true;prepared();return;
    }
    if(!member(call.sid,p.id)){
      if(waitForChannelLink(p)){refresh();return;}
      if(call.channel&&p.established&&p.continuity&&eligible(p.id)&&!onLink(p)&&recover(p))return;
      if(call.channel&&repairGuest(p))return;
      return fail(p,unavailable);
    }
    p.verificationCode=code;p.secure=true;p.disconnected=false;p.connectionNumber=++connectionNumber;
    if(p.recovering)api.voiceRepair?.(true);
    p.relinking=false;clearTimeout(p.signalTimer);clearPeerTimer(p);p.established=true;p.phase='active';p.recovering=false;p.control=null;p.until=0;
    clearTimeout(p.replayTimer);clearTimeout(p.repairTimer);p.repairTimer=null;
    p.gapSince=undefined;health?.changed(p);
    if(owner()&&call.audience)announce();
    if(!call.startedAt)call.startedAt=Date.now();
    // Do not attach either device during SDP/ICE or wait for a UI tick.
    // Read the current tracks so a mute during negotiation takes effect.
    replace(p,audio.mic);
    if(p.cameraSender)sendCamera(p);
    if(p.track){
      audio.add(p.id,p.track);
      if(p.track.readyState==='ended'||p.track.muted)watchAudio(p);
    }
    api.draw();
  }
  // Transport loss is not a leave. Keep the original SID, seat, pair
  // authorization, host and local input. Both sides advance to the same
  // revision, even if both detect the loss before the next ready arrives.
  function recover(p,remote=false){
    if(!current(p)||p.repairing||!p.continuity||!p.established||!eligible(p.id)||!mayEnter(p.id))return false;
    if(p.recovering&&!p.ready&&!remote)return true;
    // A guest link can close before the commit on its replacement arrives.
    // Hold the verified candidate briefly, without sending on either link.
    if(!remote&&candidates.get(p.id)?.secure&&!p.waited){
      if(!p.switchGrace)p.switchGrace=setTimeout(()=>{
        p.waited=true;
        if(current(p))recover(p);
      },2500);
      suspendMedia(p);refresh();return true;
    }
    if(candidates.has(p.id))unstage(candidates.get(p.id));
    health?.changed(p,'lost');
    const {id,key,slot,profile,volume,restoreVolume,coordinated,checked,muted,deaf}=p;
    const next={id,slot,profile,volume,restoreVolume,coordinated,checked,muted,deaf,
      rosterOrder:p.rosterOrder,rosterSeen:p.rosterSeen,diagnostics:p.diagnostics,gapSince:p.gapSince??clock(),
      returnCap:p.returnCap,returned:p.returned,seat:p.seat,wasMember:p.wasMember,merge:p.merge,
      joined:true,established:true,continuity:true,recovering:true,
      rev:(p.rev||0)+1,until:p.until||Date.now()+ringMs,deadline:p.until?p.deadline:clock()+ringMs};
    call.peers.set(id,next);
    closePeer(p);audio.remove(id);
    connect(next,key);
    api.draw();
    return true;
  }
  function lost(id,slot,dc){
    if(closed)return;
    const active=api.control?.(id,slot);
    if(dc&&active&&active!==dc)return;
    if(channels.get(id)?.slot===slot){forgetChannel(id);api.draw();}
    const staging=candidates.get(id);
    if(staging?.slot===slot)fail(staging);
    const p=call?.peers.get(id);
    if(!p||p.slot!==slot)return;
    // The network removes this exact link before the microtask runs.
    queueMicrotask(()=>{if(current(p)&&!onLink(p))recover(p);});
  }
  function mediaLost(p){
    if(!current(p))return;
    if(p.move)return fail(p);
    if(p.continuity)api.probe?.(p.id,p.slot);
    if(recover(p))return;
    suspendMedia(p);
    // The audio connection may fail before the coordinator's ordered
    // control link closes. Let that link decide the succession so the
    // healthy guest-to-guest connections survive in either event order.
    if(p.id===call.host&&p.established&&joined().length>1){
      p.phase='connecting';refresh();return;
    }
    if(!repairGuest(p))fail(p);
  }
  // A receiver can end or stop delivering packets before the aggregate
  // connection changes state. Never infer failure from volume or silence.
  function clearAudioWatch(p){
    clearTimeout(p.audioWatch);p.audioWatch=null;p.audioCheck=null;
  }
  function watchAudio(p){
    clearAudioWatch(p);
    const track=p.track,pc=p.pc;
    const validPeer=()=>!closed&&current(p)&&!p.move&&p.continuity&&p.established&&p.secure&&
      p.track===track&&p.pc===pc&&pc.connectionState==='connected'&&api.allowed()&&onLink(p);
    if(!track||!validPeer())return;
    const ended=track.readyState==='ended';
    if(!ended&&(!track.muted||p.muted||p.deaf||!pc.getStats))return;
    const check=p.audioCheck={};
    const live=()=>p.audioCheck===check&&validPeer()&&(ended?track.readyState==='ended':track.muted&&!p.muted&&!p.deaf);
    const repair=()=>{
      if(!live())return;
      clearAudioWatch(p);
      if(recover(p))api.mediaStall?.();
    };
    if(ended){p.audioWatch=setTimeout(repair,500);return;}
    const packets=async()=>{
      const stats=await pc.getStats(track);
      for(const row of stats.values())if(row.type==='inbound-rtp'&&(row.kind||row.mediaType)==='audio'&&row.packetsReceived>0)
        return {id:row.id,count:row.packetsReceived};
    };
    // Two local snapshots only on a WebRTC mute event. A normal user mute,
    // a replacement connection or even one new packet cancels the repair.
    packets().then(before=>{
      if(!before||!live())return;
      p.audioWatch=setTimeout(async()=>{
        if(!live())return;
        try{
          const after=await packets();
          if(after?.id===before.id&&after?.count===before.count)repair();
        }catch{}
      },4200);
    }).catch(()=>{});
  }
  async function openPeer(p){
    const pc=p.pc=new RTCPeerConnection(api.config(p.id,p.slot));
    p.epoch=0;
    pc.onconnectionstatechange=()=>{
      if(!current(p))return;
      if(pc.connectionState==='connected'){
        const epoch=p.epoch;
        enqueue(p,()=>activateMedia(p,epoch));
      }else if(pc.connectionState==='failed'||pc.connectionState==='closed')mediaLost(p);
      else if(pc.connectionState==='disconnected'||(pc.connectionState==='connecting'&&p.secure)){
        if(p.move)return fail(p);
        suspendMedia(p);
        p.phase='connecting';
        if(!p.disconnected){
          p.disconnected=true;
          const delay=p.continuity?3500:10000;
          armPeer(p,()=>mediaLost(p),p.until?Math.max(1,Math.min(leftOf(p),delay)):delay);
        }
        refresh();
      }
    };
    pc.onicecandidate=({candidate:c})=>{
      if(c&&current(p))sendSignal(p,'ice',{key:p.key,candidate:c.candidate});
    };
    pc.ontrack=({track})=>{
      if(current(p)&&track.kind==='audio'&&!p.track){
        p.track=track;
        track.onmute=track.onended=()=>{if(current(p))watchAudio(p);};
        track.onunmute=()=>clearAudioWatch(p);
        if(!p.move&&p.secure)audio.add(p.id,track);
      }else if(current(p)&&p.video&&track.kind==='video'&&!p.videoTrack){
        p.videoTrack=track;p.remoteCamera=new MediaStream([track]);
        track.onmute=track.onunmute=()=>{if(current(p))refresh();};
        track.onended=()=>{if(current(p)){p.remoteCamera=null;refresh();}};
        refresh();
      }else track.stop();
    };
    if(p.offer){
      setup(p,pc.addTransceiver('audio',{direction:'sendrecv',sendEncodings:[{maxBitrate:64000}]}));
      if(current(p)&&p.video)setupCamera(p,pc.addTransceiver('video',{
        direction:'sendrecv',sendEncodings:[{maxBitrate:720000,maxFramerate:24}]
      }));
      if(current(p))await local(p,await pc.createOffer());
    }
  }
  async function remote(p,type,sdp){
    const pc=p.pc;
    await pc.setRemoteDescription({type,sdp});
    if(!current(p))return;
    for(const ice of p.ice)await pc.addIceCandidate(ice);
    p.ice=[];
    if(type==='offer'){
      const tracks=pc.getTransceivers();
      if(tracks.length!==(p.video?2:1)||tracks[0].receiver.track.kind!=='audio'||
        p.video&&tracks[1].receiver.track.kind!=='video')throw Error();
      setup(p,tracks[0]);
      if(current(p)&&p.video)setupCamera(p,tracks[1]);
      if(current(p))await local(p,await pc.createAnswer());
    }else await cap(p);
  }
  function signal(p,m){
    if(m.type==='ready'&&!p.ready){
      clearTimeout(p.retry);clearTimeout(p.signalTimer);
      p.continuity=m.continuity===1;
      p.diagnostics=!!health&&m.diagnostics===1;
      p.returnCap=m.returnCap===1;
      p.reconcile=m.reconcile===1;
      p.profile={id:p.id,name:title(m.name)||'Участник',
        face:Number.isInteger(m.face)&&m.face>=0&&m.face<16?m.face:3};
      p.video=(p.move?!!surface:call.cameraCapable)&&m.cameraCapable===true;
      if(p.recovering||p.move)p.control=api.control?.(p.id,p.slot);
      p.ready=true;hello(p,true);
      if(p.move){enqueue(p,()=>openPeer(p));return;}
      watchSetup(p);
      status(p);
      if((call.syncing||p.recovering)&&p.id===call.host){
        if(call.channel)requestRoster(p);else send(p.id,'sync');
      }
      enqueue(p,()=>openPeer(p));return;
    }
    if(!p.ready)return;
    switch(m.type){
      case 'ready':
        if(!p.move&&p.diagnostics&&!m.reply&&m.continuity===1)replaySetup(p);
        break;
      case 'pulse':
        if(!p.move&&p.joined&&p.secure&&m.key===p.key)health?.receive(p,m);
        break;
      case 'combineVote':{
        if(p.move||!p.joined||!p.secure||!valid(m.nonce)||!valid(m.leader)||!valid(m.other)||
           !canCombine()||m.leader>=call.host||!sameList(m.own,combineList()))return;
        const remote=combineDirectory(m.leader);
        if(remote?.sid!==m.other||!sameList(m.ids,remote.ids))return;
        p.vote={...remote,nonce:m.nonce,own:m.own};agreeCombine(call.approved);return;
      }
      case 'screen':
        api.receiveScreen(p.id,call.sid,m.packet);
        break;
      case 'status':{
        const show=p.video&&m.camera===true;
        if(typeof m.muted==='boolean'&&typeof m.deaf==='boolean'&&
          (m.muted!==p.muted||m.deaf!==p.deaf||p.showCamera!==show)){
          p.muted=m.muted;p.deaf=m.deaf;p.showCamera=show;
          if(p.track?.muted&&p.track.readyState!=='ended')watchAudio(p);
          refresh();
        }
        break;
      }
      case 'offer':
      case 'answer':
        if(p.received||p.offer!==(m.type==='answer')||!allowedMedia(m.sdp,p.video))return;
        p.remoteFingerprint=FrameCallSecurity.fingerprint(m.sdp);
        p.received=true;enqueue(p,()=>remote(p,m.type,m.sdp));break;
      case 'ice':{
        if(p.iceCount>=96||typeof m.candidate!=='string'||m.candidate.length>2048||
           !/^candidate:[^\r\n]+$/.test(m.candidate))return;
        p.iceCount++;
        const ice={candidate:m.candidate,sdpMLineIndex:0};
        enqueue(p,()=>{
          if(p.pc.remoteDescription)return p.pc.addIceCandidate(ice);
          p.ice.push(ice);
        });break;
      }
    }
  }
  function receive(id,m,slot){
    if(closed||!valid(m?.sid))return;
    const groupPacket=m.type==='channel'||m.type==='offline'||m.type==='seatNotice'||m.type==='seatQuery'||m.type==='ring'&&m.channel===true||
      m.type==='combine'||m.type==='combineAck'||m.type==='members'&&m.merge!==undefined||
      call?.channel&&call.sid===m.sid||incoming?.channel&&incoming.sid===m.sid;
    if(!(groupPacket?channelLink(id,slot):linked(id)))return;
    if(m.type==='combine'||m.type==='combineAck')return receiveCombine(id,m,slot);
    if(m.type==='members'&&m.merge!==undefined&&m.sid!==call?.sid)return commitCombine(id,m,slot);
    if(m.type==='move')return receiveMove(id,m,slot);
    const known=groupPacket?!!api.friend(id):friend(id);
    if(m.type==='seatQuery'){
      if(!known||!owner()||!call.channel||call.sid!==m.sid)return;
      const r=call.returnSeat;
      if(r&&r.id===id&&r.slot===slot&&r.secret===m.secret){
        if(r.queried!=null&&clock()-r.queried<1000)return;
        r.queried=clock();r.count=null;returnNotice();
      }else if(m.secret===undefined&&call.audience?.has(id)&&visible(id)){
        const now=clock();
        if(call.queried!=null&&now-call.queried<1000)return;
        call.queried=now;advertise(id);
      }
      return;
    }
    if(m.type==='seatNotice'){
      const r=continuations.get(id);
      if(!known||!r||r.member||r.sid!==m.sid||r.slot!==slot||r.secret!==m.secret||
         !Number.isInteger(m.count)||m.count<0||m.count>limit+1)return;
      clearTimeout(r.timer);clearTimeout(r.retry);
      if(m.count&&m.count===r.count)return;
      if(!m.count)forgetReturn(r);else r.count=m.count;
      api.draw();return;
    }
    let pending=call?.sid===m.sid&&call.peers.get(id);
    // A guest's transport can appear after the roster. Pin its actual
    // installation on the authenticated ready, before advertising a move.
    if(pending?.joined&&!pending.ready&&!pending.established&&m.type==='ready'&&
       m.key===pending.key&&typeof slot==='boolean'&&!m.rev)pending.slot=slot;
    if(pending&&pending.slot!==undefined&&slot!==undefined&&pending.slot!==slot)return;
    if(pending?.joined&&m.type==='ready'&&m.key===pending.key&&m.continuity===1&&
       m.rev===(pending.rev||0)+1&&recover(pending,true))pending=call.peers.get(id);
    // A deliberate exit may cross our first recovery request, before the
    // other side knows of the new revision. Never accept it after ready.
    const crossing=pending?.recovering&&!pending.ready&&(m.rev??0)===pending.rev-1&&
      m.key===pending.key&&['end','leave','handoff'].includes(m.type);
    if(pending?.joined&&!crossing&&(m.rev??0)!==(pending.rev||0)&&!['channel','offline'].includes(m.type))return;
    // Never treat a delayed kick as a cancellation of a new invitation
    // or join. A public channel can reuse its SID across multiple visits.
    if(m.type==='end'&&m.reason==='kick'){
      if(call?.channel&&id===call.host&&pending?.joined&&valid(pending.key)&&m.key===pending.key)
        finish('Вас отключили от голосового канала',false);
      return;
    }
    if(m.type==='joinGroup'){
      if(!call?.channel||call.sid!==m.sid||!owner()||!valid(m.key)||pending&&pending.phase!=='invited'||!mayEnter(id))return;
      const r=call.returnSeat;
      const returning=known&&r&&r.id===id&&r.slot===slot&&r.secret===m.resumeSeat;
      if(!returning&&(!visible(id)||!call.audience?.has(id)||m.roomKey!==call.roomKey||managed()&&!groupPath(id)))return;
      if(!pending&&!freeSeats())return api.send(id,{type:'end',sid:call.sid,key:m.key,reason:'full'},slot);
      const p=pending||add(id,'connecting');
      if(p.sponsor)send(p.sponsor,'cancelled',{target:id,nonce:p.invitation,joining:true});
      p.sponsor=null;p.ticket=m.key;p.groupJoin=true;p.slot=slot;
      if(returning){p.slot=slot;p.privateJoin=r;}
      check(p);notifySeats();api.draw();return;
    }
    // A friend of the creator may have clicked an open channel at the same
    // time as a participant invited them. Reuse that seat for their join.
    if(m.type==='join'&&known&&visible(id)&&pending?.phase==='invited'){
      if(pending.sponsor)send(pending.sponsor,'cancelled',{target:id,nonce:pending.invitation,joining:true});
      pending.ticket=null;pending.sponsor=null;pending.directoryJoin=true;
      check(pending);notifySeats();return;
    }
    if(m.type==='offline'){
      if(!freshDirectory(id,m,slot))return;
      const r=continuations.get(id);
      if(known&&r?.member&&r.sid===m.sid&&r.slot===slot)forgetReturn(r);
      const entry=channels.get(id);
      if(entry?.sid===m.sid&&entry.slot===slot){forgetChannel(id);api.draw();}
      return;
    }
    if(m.type==='channel'&&(!m.roomKey||!api.groupCan?!known:!groupAccess(roomKey(m.roomKey),id)||!groupPath(id)))return;
    if(pending?.ticket&&m.type!=='channel'){
      // Before admission a temporary link can only finish the handshake.
      // The one-time ticket is bound to this call, identity and inviter.
      if(m.key!==pending.ticket||!['redeem','check','confirm','members','end','leave'].includes(m.type))return;
    }else if(!known&&m.type!=='channel'){
      if(!pending?.joined||!pending.key||m.key!==pending.key||
         ['channel','offline','ring','join','accept','decline','busy','check','confirm'].includes(m.type))return;
    }
    if(m.type==='channel'){
      if(!title(m.title)||!Number.isInteger(m.count)||m.count<1||m.count>limit+1||!freshDirectory(id,m,slot))return;
      const access=['friends','group'].includes(m.access)?m.access:'';
      const occupants=access&&Array.isArray(m.occupants)&&m.occupants.length===m.count?
        m.occupants.map(p=>({id:valid(p?.id)?p.id:'',name:title(p?.name)||'Участник',
          face:Number.isInteger(p?.face)&&p.face>=0&&p.face<16?p.face:3})):undefined;
      const r=continuations.get(id);
      if(r?.member&&r.sid===m.sid&&r.address===m.roomKey&&r.slot===slot)forgetReturn(r);
      const previous=channels.get(id);
      if(previous&&(previous.sid!==m.sid||previous.slot!==slot))forgetChannel(id);
      channels.set(id,{sid:m.sid,slot,title:title(m.title),roomKey:roomKey(m.roomKey),count:m.count,
        access,occupants,reconcile:m.reconcile===1});reconcile();api.draw();return;
    }
    if(m.type==='ring')return ring(id,m,slot);
    if(m.type==='end'&&incoming?.id===id&&incoming.sid===m.sid){
      if(incoming.host&&incoming.nonce!==m.nonce||incoming.slot!==undefined&&slot!==incoming.slot)return;
      clearIncoming();api.draw();return;
    }
    if(!call||call.sid!==m.sid)return;
    const p=call.peers.get(id);
    const offer=call.offers.get(id);
    if(offer&&offer.nonce===m.nonce&&(m.type==='decline'||m.type==='busy')){
      clearOffer(id,true);
      problem(m.type==='busy'?'Друг сейчас занят.':'Вызов отклонён.');return;
    }
    const coordinator=call.peers.get(call.host);
    if(m.type==='end'&&coordinator?.via===id&&m.nonce===coordinator.invitation)
      return finish('Приглашение отменено.');
    if(!owner()&&m.type==='leave'&&p?.joined&&m.key===p.key){
      if(id===call.host)return inherit(p);
      dispose(p);api.draw();return;
    }
    // A friend may leave and re-enter before an old teardown arrives.
    if((call.channel||p?.rev)&&p&&['members','end','leave'].includes(m.type)&&(m.key??null)!==(p.key||p.ticket||null))return;
    if(m.type==='rosterAck'&&owner()&&call.channel&&p?.joined&&valid(p.key)&&m.key===p.key&&
       Number.isSafeInteger(m.order)&&m.order===p.rosterOrder){
      p.ackOrder=m.order;p.merge=undefined;clearTimeout(p.rosterReceipt);return;
    }
    if(m.type==='sync'&&p?.joined&&m.key===p.key){
      // Sync can arrive before our own handoff. Wait for it before
      // offering removal, or the other peer would still see the old host.
      p.coordinated=true;
      if(owner()){
        const ids=[self,...joined().map(o=>o.id)];
        if(call.channel&&p.secure&&valid(m.repair)&&m.repair!==id&&valid(m.grant)){
          const guest=call.peers.get(m.repair),name=pair(id,m.repair);
          if(guest?.joined&&eligible(guest.id)&&call.keys.get(name)===m.grant&&
             (!p.repairAt||clock()-p.repairAt>8000)){
            p.repairAt=clock();call.keys.set(name,token());
            sendRoster(guest,ids);
          }
        }
        sendRoster(p,ids);
        p.lastCount=0;notifySeats();refresh();
      }
      return;
    }
    if(owner()){
      if(m.type==='moderate'&&p?.secure&&p.joined&&p.key===m.key&&member(call.sid,id)&&
         valid(m.target)&&valid(m.seat)&&mayRemove(id,m.target)){
        if(m.target===self){
          if(m.seat===p.key)finish('Вас отключили от голосового канала');
          return;
        }
        const target=call.peers.get(m.target);
        if(target?.secure&&target.joined&&target.seat===m.seat&&member(call.sid,target.id)&&
           send(target.id,'end',{reason:'kick'}))fail(target,'',false);
        return;
      }
      if(p&&(m.type==='reserve'||m.type==='release'))return reservation(p,m);
      if(m.type==='join'&&known&&visible(id)&&!p){
        if(!freeSeats())return send(id,'end',{reason:'full'});
        const guest=add(id,'connecting');guest.directoryJoin=true;
        check(guest);notifySeats();api.draw();return;
      }
      if(!p)return;
      if(m.type==='leave'){
        if(p.returned&&p.joined&&m.key===p.key)offerReturn(p,m.returnTo);
        return fail(p,'',false);
      }
      if(m.type==='redeem'&&p.sponsor&&p.phase==='invited'&&p.invitation===m.nonce&&
         m.sponsor===p.sponsor&&member(call.sid,p.sponsor))return check(p);
      if(!p.sponsor&&p.phase==='invited'&&p.invitation===m.nonce){
        if(p.invite&&leftOf(p.invite)<=0)return fail(p,'Нет ответа.');
        if(m.type==='ringing'&&p.invite&&!p.ringing){p.ringing=true;refresh();return;}
        if(m.type==='accept')return check(p);
        if(m.type==='decline'||m.type==='busy')
          return fail(p,m.type==='busy'?'Друг сейчас занят.':'Вызов отклонён.',false);
      }
      if(p.check&&p.check===m.nonce&&m.type==='confirm')
        return m.ok===true?admit(p):fail(p,unavailable);
    }else if(id===call.host&&p){
      if(m.type==='reserved'||m.type==='cancelled')return reserved(p,m);
      if(m.type==='seats'&&p.joined&&m.key===p.key&&Number.isInteger(m.count)&&m.count>=0&&m.count<limit){
        call.reserved=m.count;refresh();return;
      }
      if(m.type==='handoff'&&p.joined&&m.key===p.key)return inherit(p,m);
      if(m.type==='end')return finish(m.reason==='full'?'В канале уже шесть человек.':'Разговор завершён.',false);
      if(m.type==='check'&&!p.joined&&valid(m.nonce)){
        const ok=Array.isArray(m.others)&&m.others.length<limit&&m.others.every(eligible)&&
          (!p.via||m.others.includes(p.via));
        p.checked=ok;
        pendingSignal(p,'confirm',{nonce:m.nonce,ok});
        if(!ok)finish(unavailable,false);
        return;
      }
      if(m.type==='members'&&p.checked){
        if(p.via&&(!Array.isArray(m.list)||!m.list.some(q=>q?.id===p.via&&valid(q.key))))return finish(unavailable);
        let canRejoin=false;
        if(call.channel&&m.order!==undefined){
          if(!Number.isSafeInteger(m.order)||m.order<1)return finish(unavailable);
          if(m.order<=(p.rosterSeen||0))return;
          p.rosterSeen=m.order;
          canRejoin=p.joined&&valid(p.key)&&p.key===m.key;
        }
        if(valid(m.edition))call.edition=m.edition;
        if(call.channel&&!call.roomKey&&m.guestLimits===1)call.guestLimits=true;
        updateMembers(m.list,canRejoin);
        if(current(p)&&call.channel&&m.order!==undefined){
          clearTimeout(p.syncRetry);
          send(id,'rosterAck',{order:m.order});
        }
        return;
      }
    }
    if(p?.joined&&!p.repairing&&p.key&&p.key===m.key)signal(p,m);
  }
  function gone(id,transportLost=false){
    cooldown.delete(id);forgetChannel(id);
    const trusted=transportLost&&eligible(id)&&api.friend(id)&&api.allowed();
    const remembered=continuations.get(id);
    if(trusted&&remembered&&!remembered.member)waitForNotice(remembered,90000);
    else forgetReturn(remembered);
    if(!trusted&&call?.returnSeat?.id===id)call.returnSeat=null;
    if(!trusted)for(const [key,item] of pendingEnds)if(item.id===id)pendingEnds.delete(key);
    if(incoming?.id===id&&!(trusted&&incoming.personal&&typeof incoming.slot==='boolean'&&leftOf(incoming)>0))clearIncoming();
    if(call?.offers.has(id))clearOffer(id,true);
    if(call?.peers.get(call.host)?.via===id)return finish('Приглашение отменено.');
    const p=call?.peers.get(id);
    if(trusted&&p?.handshake&&!p.joined&&(!p.invite||leftOf(p.invite)>0))return;
    if(transportLost&&waitForChannelLink(p)){refresh();return;}
    if(trusted&&p&&initialDirect(p)){
      p.relinking=true;refresh();return;
    }
    if(transportLost&&p&&(recover(p)||repairGuest(p)))return;
    if(p?.joined&&id===call.host)return inherit(p);
    if(p)fail(p,'Участник отключился.',false);
  }
  function destroy(){
    flushLevels();closed=true;cancelTake();clearGive(true);clearIncoming();finish();audio.close();
    for(const r of continuations.values())forgetReturn(r);
    if(direct){
      const link=currentMesh();
      clearMesh();link?.hangup();
    }
    if(bridge)bridge.removeEventListener('message',hotkey);
    abort.abort();legacy.destroy();channels.clear();cooldown.clear();pendingEnds.clear();
    const previous=surface;surface=null;previous?.(null,null,'destroy');
  }
  const actions={
    ...healthActions,
    // A manual retry only nudges the same unfinished handshake. It cannot
    // extend the recovery deadline, call a new peer or create another SID.
    retryPath:sid=>{
      if(!call||call.sid!==sid||closed)return;
      for(const p of call.peers.values())if(p.recovering&&!p.ready)ensureLink(p);
    },
    // Touch and keyboard share the pre-existing PTT gate. A touch may not
    // open the microphone or switch the gate of a replacement session.
    hold:(on,sid)=>{if(call?.sid===sid&&!direct&&ptt)audio.hold(on===true);},
    answerGive:(sid,move,allow)=>{
      const g=giving;
      if(!g?.pending||g.sid!==sid||g.move!==move||closed)return false;
      const snapshot=allow===true&&paired&&call?.sid===sid&&snapshotCall();
      if(!snapshot||JSON.stringify(snapshot)!==g.stamp){clearGive(true);return false;}
      clearTimeout(g.timer);
      g.pending=false;
      g.timer=setTimeout(()=>{if(giving===g)clearGive(true);},26000);
      if(!api.account({type:'snapshot',sid,move,snapshot})){clearGive(true);return false;}
      refresh();return true;
    },
    cancelTake:sid=>{
      if(!taking||taking.sid!==sid||taking.sent)return false;
      cancelTake();return true;
    },
    take,call:dial,invite,accept,decline,answerWaiting,camera,kick,hangup:()=>direct?endMesh():finish(),
    details:()=>currentMesh()?.details(),
    mic:on=>{
      if(direct&&!direct.ringing)currentMesh()?.mute(!on);
      else if(call){error='';audio.enable(on);refresh();}
    },
    deafen:on=>{
      if(giving?.paused)return;
      if(direct&&!direct.ringing)currentMesh()?.deafen(on);
      else if(call)audio.deafen(on);
    },
    playback:id=>!closed&&(meshLink(id)||eligible(id))?playback(id):null,
    // A private playback preference can be changed before joining. Never
    // create a peer, send signalling, or open the microphone to do that.
    presetVolume:(id,v)=>{
      if(closed||direct?.id===id||!meshLink(id)&&!eligible(id)||call?.peers.has(id)||!Number.isFinite(v))return;
      const level=Math.round(Math.min(2,Math.max(0,v))*100)/100,prev=playback(id);
      if(level!==prev.volume)rememberLevel({id,volume:level,restoreVolume:prev.volume||prev.restoreVolume});
    },
    volume:(id,v)=>{
      const p=direct?.id===id?direct.peer:call?.peers.get(id);
      if(!p||p.phase!=='active'||!Number.isFinite(v))return;
      const level=Math.round(Math.min(2,Math.max(0,v))*100)/100;
      if(level===p.volume)return;
      if(!level)p.restoreVolume=p.volume;
      if(direct){
        rememberLevel({...p,volume:level});currentMesh()?.volume(level);return;
      }
      p.volume=level;audio.setVolume(id,level);rememberLevel(p);
      // Local playback only. Update the view without signalling the peer.
      if(surface)refresh();
    },
    share:()=>{
      if(!call)return;
      if(api.sharing())return api.show();
      const ids=screens();
      if((ids.length||call.channel&&owner())&&api.canShare())api.share();
    },
    stopShare:()=>{if(call&&api.screenMode()==='host')api.stopShare();},
    stopWatch:()=>{if(call&&api.screenMode()==='viewer')api.stopWatch();},
    watch:id=>{if(call?.peers.get(id)?.phase==='active'&&api.screen(id))api.watch(id);},
    level:()=>audio.level(),resume:()=>audio.resume(),devices:()=>audio.devices(),processing:()=>audio.mic?audio.processing:null,
    configure:s=>{error='';return audio.configure(s);},
    clearError:()=>{error='';refresh();}
  };
  const legacy=window.createVoiceUI(actions);
  const ui={
    open:()=>surface?refresh('open'):legacy.open(),
    choose:()=>surface?refresh('choose'):legacy.choose(),
    settings:()=>surface?refresh('settings'):legacy.settings()
  };
  return {...healthActions,receive,refresh,state,cancelInvite,room,channel,audience,groupChanged,join,joinGroup,gone,lost,advertise,destroy,deviceStatus,deviceMessage,busy,legacyBusy,
    meshChanged,mesh:id=>!!meshLink(id),
    surface:listener=>{
      if(closed||listener===surface)return;
      if(direct&&!listener)endMesh();
      if(surface&&call?.camera)camera(null,call.sid);
      if(!surface&&listener)legacy.draw({call:null,incoming:null,error:''});
      surface=typeof listener==='function'?listener:null;
      refresh();
    },
    scope:()=>call&&{sid:call.sid,ids:screens(),title:call.title||(call.channel?'Голосовой канал':'Звонок')},
    member,profile,
    pending:id=>!!call?.peers.has(id),
    recovering:(id,slot)=>{const p=call?.peers.get(id);return !!p?.recovering&&(slot===undefined||p.slot===slot);},
    mediaActive:id=>!!call?.peers.get(id)?.secure,
    linkReady:id=>{
      if(closed)return;
      const remembered=continuations.get(id);
      if(remembered&&!remembered.count&&channelFriend(id,remembered.slot))waitForNotice(remembered,remembered.member?5000:connectMs);
      if(call?.returnSeat?.id===id&&channelFriend(id,call.returnSeat.slot)){
        call.returnSeat.count=null;returnNotice();
      }
      for(const [key,item] of pendingEnds){
        if(leftOf(item.invite)<=0)pendingEnds.delete(key);
        else if(item.id===id&&onLink(item)&&api.friend(id)&&api.send(id,item.packet,item.slot))pendingEnds.delete(key);
      }
      const staging=candidates.get(id);
      if(staging?.control&&staging.control!==api.control?.(id,staging.slot))fail(staging);
      else if(staging)ensureLink(staging);
      const p=call?.peers.get(id);
      // A late preferred channel can supersede the one carrying our SDP.
      // Only restart an unfinished revision on a genuine replacement.
      if(p?.repairing){requestRoster(call.peers.get(call.host),p);return;}
      if(p?.relinking&&call.channel&&!p.established&&p.joined&&p.ready&&onLink(p)){
        // Recheck the certificate, membership and epoch after the gap.
        const epoch=p.epoch;
        enqueue(p,()=>activateMedia(p,epoch));
      }else if(p?.recovering&&p.ready&&p.control&&onLink(p)&&p.control!==api.control(id,p.slot))recover(p);
      else if(p?.joined){if(!resumeSetup(p))ensureLink(p);}
      else if(p?.handshake)resumeSignal(p);
      else if(p?.groupJoin&&!owner())requestGroup(p);
      else if(p?.via)redeem(p);
    },
    screen:(sid,id,packet)=>member(sid,id)&&send(id,'screen',{packet}),
    show:()=>{if(call||direct&&!direct.ringing)ui.open();},
    settings:()=>{refresh();ui.settings();},
    open:id=>{
      if(direct)return direct.ringing?false:ui.open();
      if(call)return ui.open();
      if(incoming)return;
      error='';refresh();
      if(!id)return ui.choose();
      if(!friend(id)&&!meshLink(id))return api.flash('Друг сейчас не в сети.');
      dial([id]);
    }};
};
})();
