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
  const onLink=p=>eligible(p.id)&&(api.control?api.control(p.id,p.slot)?.readyState==='open':linked(p.id));
  const member=(sid,id)=>!!call&&call.sid===sid&&!!call.peers.get(id)?.ready&&onLink(call.peers.get(id));
  const send=(id,type,body={},retryAddition=false)=>{
    const p=call?.peers.get(id),key=p?.key||p?.ticket;
    if(!friend(id)&&!(key&&linked(id)))return false;
    return api.send(id,{sid:call?.sid,type,key,rev:p?.rev||undefined,...body},p?.slot,retryAddition);
  };
  const profile=id=>api.friend(id)||call?.peers.get(id)?.profile||{id,name:'Участник',face:3};
  const post=msg=>{if(bridge)bridge.postMessage('frameroom:voice-'+msg);};
  const setupRetry=600;
  const current=p=>(p.move?candidates:call?.peers)?.get(p.id)===p;
  const joined=()=>Array.from(call.peers.values()).filter(p=>p.joined);
  const screens=()=>joined().filter(p=>p.phase==='active').map(p=>p.id);
  const owner=()=>call?.host===self;
  // Local confirmation handle, never sent over the wire. A reconnect
  // invalidates an open confirmation even for the same user and call.
  let connectionNumber=0;
  const kickHandle=p=>call?.channel&&owner()&&p?.coordinated&&p.joined&&p.secure&&p.phase==='active'&&
    member(call.sid,p.id)&&p.pc?.connectionState==='connected'?p.connectionNumber:0;
  const canInvite=()=>!!call&&(owner()||!call.syncing&&member(call.sid,call.host));
  const freeSeats=()=>Math.max(0,limit-call.peers.size-call.offers.size-call.reserved);
  function state(){
    return {active:!!call||!!direct&&!direct.ringing,roomId:call?.roomId||'',
      host:call?.host||(direct&&!direct.ringing?(direct.owner?self:direct.id):''),
      channels:Array.from(channels,([id,a])=>({...api.friend(id),...a,id})).filter(c=>c.online)};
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
        sid:call.sid,roomKey:call.roomKey,host:call.host,video:call.video,camera:call.camera,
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
    return p.sender.replaceTrack(track).catch(()=>{if(current(p))fail(p);});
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
        camera(null,sid);problem('Камера отключена. Проверьте устройство и разрешение на доступ.');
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
  const visible=id=>owner()&&call.open&&(!call.audience||call.friendsOpen||call.audience.has(id));
  // A directory entry is for display only. No pair keys, profiles of
  // unanswered invitees or group address go to friends outside the group.
  function directory(group){
    return [self,...joined().map(p=>p.id)].map(id=>{
      const f=id===self?api.self():profile(id);
      return {name:title(f.name)||'Участник',face:f.face,
        id:group&&(id===self||call.audience.has(id))?id:undefined};
    });
  }
  function advertise(id){
    if(!visible(id))return;
    const group=call.audience?.has(id);
    send(id,'channel',{roomKey:group?call.roomKey:'',title:call.title,count:joined().length+1,
      access:call.audience?(call.friendsOpen?'friends':'group'):undefined,
      occupants:call.audience?directory(group):undefined});
  }
  function announce(){
    if(owner()&&call.open)for(const f of api.friends())if(f.online)advertise(f.id);
  }
  function audience(key,ids,friendsOpen=false){
    if(!owner()||!call.channel||!key||call.roomKey!==key||!Array.isArray(ids))return;
    const next=new Set(ids.filter(eligible));
    const old=call.audience,wasPublic=call.friendsOpen;
    // A successor may keep the group reachable, never advertise to a
    // different circle of friends when the original speaker leaves.
    call.audience=next;call.open=true;call.friendsOpen=!call.inherited&&friendsOpen===true;
    for(const f of api.friends())if(f.online){
      const was=wasPublic||old?.has(f.id);
      if(visible(f.id)){
        if(!was||wasPublic!==call.friendsOpen||old?.has(f.id)!==next.has(f.id))advertise(f.id);
      }else if(was)send(f.id,'offline');
    }
    for(const p of call.peers.values())if(!p.joined&&!admissionAllowed(p))fail(p,'');
  }
  // Invitations have their own sponsor and nonce. Directory joins must
  // still be eligible after the asynchronous membership check returns.
  function admissionAllowed(p){
    if(p.groupJoin)return !!call.audience?.has(p.id);
    return !p.directoryJoin||friend(p.id)&&visible(p.id);
  }
  function start(host,sid,label,channel=false,room=null){
    error='';
    call={host,sid,title:label,channel,roomId:room?.id,open:room?.open===true,
      camera:null,video:false,cameraCapable:!!surface,roomKey:'',
      peers:new Map(),keys:new Map(),offers:new Map(),reserved:0,startedAt:room?Date.now():0};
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
    const p={id,phase,joined:false,coordinated:owner(),volume,restoreVolume,muted:true,deaf:false,speaking:false};
    call.peers.set(id,p);
    if(invite){p.invite=invite;p.slot=invite.slot??api.slot?.(id);}
    armPeer(p,()=>fail(p,phase==='invited'?'Нет ответа. Убедитесь, что у друга FrameRoom 2.3.0 или новее.':failed),
      invite?Math.max(1,leftOf(invite)):phase==='invited'?ringMs:connectMs);
    return p;
  }
  function closePeer(p){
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
    if(candidates.has(p.id))unstage(candidates.get(p.id));
    call.peers.delete(p.id);
    closePeer(p);audio.remove(p.id);
    if(p.joined||p.ticket)api.release(p.id);
    for(const k of call.keys.keys())if(k.includes(p.id))call.keys.delete(k);
  }
  function finish(message='',notify=true,moved=false){
    if(!call)return;
    clearGive(true,false);
    if(incoming?.waitingFor===call.sid){
      send(incoming.id,'decline',{sid:incoming.sid,nonce:incoming.nonce});clearIncoming();
    }
    flushLevels();stopCamera();
    cancelOffers();
    if(owner()){
      // Pending invitations expire with this coordinator. Established
      // participants retain their links, audio tracks and any ongoing shares.
      if(notify)for(const p of call.peers.values()){
        if(!p.joined&&p.invite)finishInvite(p.id,p.slot,p.invite,{type:'end',sid:call.sid,nonce:p.invitation});
        else send(p.id,p.joined?'handoff':'end');
      }
      if(!moved&&call.open)for(const f of api.friends())if(f.online&&visible(f.id))send(f.id,'offline');
    }else if(notify){
      // The coordinator and its successor can both leave before the first
      // handoff arrives. Also tell the other members over their own links.
      send(call.host,'leave');
      for(const p of joined())if(p.id!==call.host)send(p.id,'leave');
    }
    for(const p of call.peers.values())dispose(p);
    transferred=moved;call=null;error='';ptt=false;post('ptt:off');post('call:off');
    audio.close();if(!closed){audio=makeAudio();api.active?.(false);}
    api.draw();transferred=false;
    if(message)api.flash(message);
  }
  function inherit(p){
    if(!current(p)||p.id!==call.host||!p.joined)return finish('Разговор завершён.',false);
    cancelOffers();
    const old=call.host;
    if(channels.get(old)?.sid===call.sid)channels.delete(old);
    dispose(p);
    const others=joined();
    if(!others.length&&!call.channel)return finish('',false);
    // All members have the same authenticated roster. A deterministic
    // successor also covers a coordinator closing the app without notice.
    call.host=[self,...others.map(o=>o.id)].sort()[0];
    call.open=false;call.inherited=true;call.friendsOpen=false;call.reserved=0;call.syncing=!owner();
    if(owner()){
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
    closePeer(p);audio.remove(p.id);
    p.pc=p.sender=p.cameraSender=p.track=p.videoTrack=null;
    p.secure=p.speaking=p.ready=false;p.verificationCode='';
    p.repairing=p.relinking=true;p.phase='connecting';p.epoch=(p.epoch||0)+1;
    armPeer(p,()=>fail(p),connectMs);
    requestRoster(host,p);api.draw();return true;
  }
  function sendRoster(p,ids,addition=false,attempt=0){
    // A participant joining later must reach the current installation,
    // including when it is a phone and the default chat path is the PC.
    const list=ids.filter(id=>id!==p.id).map(id=>({
      id,key:pairKey(id,p.id),slot:id===self?api.ownSlot?.():call.peers.get(id)?.slot
    }));
    // A control revision and a recipient have their own ordered updates.
    const order=call.channel?(p.rosterOrder=(p.rosterOrder||0)+1):undefined;
    const ok=send(p.id,'members',{list,order},addition);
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
    for(const p of call.peers.values())if(!list.some(m=>m.id===p.id))dispose(p);
    for(const {id,key,slot} of list){
      if(!eligible(id)||key===null)continue;
      clearOffer(id);
      let p=call.peers.get(id)||add(id,'connecting');
      if(p.key&&p.key!==key){
        // Only a newer roster authenticated by the current coordinator
        // can replace a visitor. Never rotate the coordinator itself here.
        if(!canRejoin||id===call.host)return finish(failed);
        dispose(p);p=add(id,'connecting');
      }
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
    if(prev||!eligible(target)||call.peers.size>=limit){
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
    if(!valid(ticket)||offer.ringing)return;
    offer.ringing=friend(target)&&send(target,'ring',{host:p.id,ticket,nonce,
      title:call.title,channel:call.channel,group:true,video:!!call.camera,replyTo:offer.replyTo});
    if(!offer.ringing){
      clearOffer(target,true);problem('Друг сейчас не в сети.');
    }
  }
  function redeem(p){
    if(!current(p)||!p.via||p.checked)return;
    clearTimeout(p.retry);
    if(linked(p.id))send(p.id,'redeem',{nonce:p.invitation,sponsor:p.via});
    else api.dial(p.id);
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
       new Set(ids).size!==ids.length||ids.some(id=>!friend(id)||call.peers.has(id)||call.offers.has(id)))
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
    return surface&&canInvite()&&!call.syncing&&freeSeats()>0&&friend(id)&&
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
  function accept(mic){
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
    if(leftOf(incoming)<=0||!api.allowed()||!friend(incoming.id))return decline();
    const {id,sid,title,nonce,channel,host,ticket,roomKey,video,slot,personal}=incoming;
    if(host&&!eligible(host))return decline();
    clearIncoming();start(host||id,sid,title,channel);
    call.roomKey=roomKey;call.video=video;
    const p=add(host||id,'connecting');
    if(personal){p.slot=slot;call.direct=true;}
    if(host){
      p.ticket=ticket;p.via=id;p.invitation=nonce;
      redeem(p);
    }else if(!pendingSignal(p,'accept',{nonce}))return finish(failed);
    api.draw();ui.open();return true;
  }
  // Closed by default. Only the starter's friends can use public entry.
  function channel(key,label,ids,friendsOpen=false){
    if(!surface||busy()||elsewhere||!api.allowed()||!roomKey(key)||!Array.isArray(ids))return false;
    start(self,token(),title(label),true,{id:key,open:true});
    call.roomKey=key;call.audience=new Set(ids.filter(eligible));call.friendsOpen=friendsOpen===true;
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
    if(!a||sid&&sid!==a.sid||!friend(id)||incoming||taking||elsewhere||!api.allowed())return;
    start(id,a.sid,a.title,true);call.roomKey=a.roomKey;add(id,'connecting').slot=a.slot;
    if(!send(id,'join'))return finish(failed);
    api.draw();ui.open();return true;
  }
  // The group owner can tell two non-friends about a live channel. The
  // authenticated endpoint still checks its own current membership list.
  function joinGroup(id,sid,address,label){
    if(!surface||busy()||elsewhere||!api.allowed()||!eligible(id)||!valid(sid)||!roomKey(address))return false;
    start(id,sid,title(label),true);call.roomKey=address;
    const p=add(id,'connecting');p.ticket=token();p.groupJoin=true;
    requestGroup(p);api.draw();ui.open();return true;
  }
  function requestGroup(p){
    if(!current(p)||p.checked||p.joined)return;
    clearTimeout(p.retry);
    if(linked(p.id))send(p.id,'joinGroup',{roomKey:call.roomKey});
    else api.dial(p.id);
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
      audience:c.audience&&[...c.audience],keys:[...c.keys],video:c.video,direct:c.direct,
      mic:!!audio.mic&&!audio.muted,deaf:audio.deaf,
      peers:joined().map(({id,key,rev,slot,coordinated,checked})=>({id,key,rev:rev||0,slot,coordinated,checked}))};
  }
  function stagePeer(info,sid,move){
    const {id,key,slot}=info;
    const p={id,key,slot,sid,move,rev:(info.rev||0)+1,offer:self<id,
      queue:Promise.resolve(),ice:[],iceCount:0,joined:true,phase:'connecting',
      coordinated:!!info.coordinated,checked:!!info.checked,muted:true,deaf:false,...playback(id)};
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
      audience:s.audience&&new Set(s.audience.filter(eligible)),keys:new Map(s.keys),hasRoster:true,moved:true});
    for(const p of candidates.values()){
      moveSignal(p,'commit');installPeer(p);
    }
    if(!s.mic)audio.enable(false);
    audio.deafen(s.deaf);announce();api.draw();ui.open();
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
      if(!api.allowed()||!api.transferable?.()||t.mic&&!audio.mic||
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
        !Number.isSafeInteger(p.rev)||p.rev<0)||s.mic!==t.mic||!api.allowed()||!api.transferable?.())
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
    p.key=key;p.ticket=null;p.via=null;p.phase='connecting';p.offer=self<p.id;
    p.slot??=api.slot?.(p.id);
    p.queue=Promise.resolve();p.ice=[];p.iceCount=0;
    armPeer(p,()=>{
      if(p.recovering&&p.id===call.host)inherit(p);
      else if(!repairGuest(p))fail(p);
    },p.until?Math.max(1,leftOf(p)):connectMs);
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
  function hello(p){
    const {name,face}=api.self();
    return sendSignal(p,'ready',{name,face,cameraCapable:!!surface,continuity:1});
  }
  function ensureLink(p){
    if(!current(p)||p.ready||!p.key||p.repairing)return;
    clearTimeout(p.retry);
    if(onLink(p))hello(p);
    // The preferred viewer (the offerer) redials first. Give it one
    // interval before the other end tries the reverse path.
    else if(p.offer||p.move||(p.recovering?p.dialAgain:p.slot===true))api.dial(p.id,p.slot);
    p.dialAgain=true;
    // The two ends may receive their rosters in different orders.
    p.retry=setTimeout(()=>ensureLink(p),p.recovering?1800:3500);
  }
  function enqueue(p,task){
    p.queue=p.queue.then(()=>current(p)&&!p.repairing&&task()).catch(()=>{
      if(!current(p)||p.repairing)return;
      if(p.recovering&&!onLink(p)&&recover(p))return;
      fail(p);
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
    p.secure=false;p.verificationCode='';p.phase='connecting';
    audio.remove(p.id);
    if(p.sender)replace(p,null);
    if(p.cameraSender)p.cameraSender.replaceTrack(null).catch(()=>{if(current(p))fail(p);});
  }
  // A newcomer can finish DTLS during a change of its control transport.
  // Never attach tracks until that same roster entry is reachable again.
  // Keep the original connection deadline and the verified host session.
  function waitForChannelLink(p){
    if(!p||p.move||!current(p)||!call.channel||p.id===call.host||p.established||
       !p.joined||!p.ready||!valid(p.key)||!eligible(p.id)||typeof p.slot!=='boolean'||
       !api.control||onLink(p)||!p.pc||p.pc.connectionState!=='connected'||
       !owner()&&!call.peers.get(call.host)?.secure)return false;
    p.relinking=true;return true;
  }
  async function activateMedia(p,epoch){
    const pc=p.pc;
    const live=()=>current(p)&&p.epoch===epoch&&pc.connectionState==='connected';
    if(!live()||p.secure)return;
    try{
      // The aggregate PC event can precede the per-track DTLS state.
      // Wait only for a pending transport, with no inputs attached. A
      // failed identity check is final, never a reason to retry it.
      const pending=FrameCallSecurity.pendingTransport(pc,pc.getTransceivers().map(tx=>tx.sender.transport),live);
      if(pending)await pending;
      if(!live()||p.secure)return;
      const code=await FrameCallSecurity.verifyMedia(pc,self,p.id,p.move?p.sid:call.sid,p.remoteFingerprint,p.video);
      if(!live())return;
      if(p.move){
        if(!onLink(p)||!moveSignal(p,'verified'))return fail(p);
        p.verificationCode=code;p.secure=true;prepared();return;
      }
      if(!member(call.sid,p.id)){
        if(waitForChannelLink(p)){refresh();return;}
        throw Error('Participant left');
      }
      p.verificationCode=code;p.secure=true;p.disconnected=false;p.connectionNumber=++connectionNumber;
      if(p.recovering)api.voiceRepair?.(true);
      p.relinking=false;clearTimeout(p.signalTimer);clearPeerTimer(p);p.established=true;p.phase='active';p.recovering=false;p.control=null;p.until=0;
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
    }catch{
      if(!live())return;
      // A guest cannot revoke somebody else's membership. Leave instead
      // of showing a verified subset of the coordinator's active roster.
      if(p.move||owner())fail(p,unverified);
      else finish(unverified);
    }
  }
  // Transport loss is not a leave. Keep the original SID, seat, pair
  // authorization, host and local input. Both sides advance to the same
  // revision, even if both detect the loss before the next ready arrives.
  function recover(p,remote=false){
    if(!current(p)||p.repairing||!p.continuity||!p.established||!eligible(p.id))return false;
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
    const {id,key,slot,profile,volume,restoreVolume,coordinated,checked,muted,deaf}=p;
    const next={id,slot,profile,volume,restoreVolume,coordinated,checked,muted,deaf,
      rosterOrder:p.rosterOrder,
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
    if(channels.get(id)?.slot===slot){channels.delete(id);api.draw();}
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
      p.profile={id:p.id,name:title(m.name)||'Участник',
        face:Number.isInteger(m.face)&&m.face>=0&&m.face<16?m.face:3};
      p.video=(p.move?!!surface:call.cameraCapable)&&m.cameraCapable===true;
      if(p.recovering||p.move)p.control=api.control?.(p.id,p.slot);
      p.ready=true;hello(p);
      if(p.move){enqueue(p,()=>openPeer(p));return;}
      status(p);
      if((call.syncing||p.recovering)&&p.id===call.host){
        if(call.channel)requestRoster(p);else send(p.id,'sync');
      }
      enqueue(p,()=>openPeer(p));return;
    }
    if(!p.ready)return;
    switch(m.type){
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
    if(closed||!linked(id)||!valid(m?.sid))return;
    if(m.type==='move')return receiveMove(id,m,slot);
    const known=friend(id);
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
      if(call?.sid!==m.sid||!owner()||!call.open||!call.audience?.has(id)||!valid(m.key)||
         m.roomKey!==call.roomKey||pending&&pending.phase!=='invited')return;
      if(!pending&&!freeSeats())return api.send(id,{type:'end',sid:call.sid,key:m.key,reason:'full'});
      const p=pending||add(id,'connecting');
      if(p.sponsor)send(p.sponsor,'cancelled',{target:id,nonce:p.invitation,joining:true});
      p.sponsor=null;p.ticket=m.key;p.groupJoin=true;
      check(p);notifySeats();api.draw();return;
    }
    // A friend of the creator may have clicked an open channel at the same
    // time as a participant invited them. Reuse that seat for their join.
    if(m.type==='join'&&known&&visible(id)&&pending?.phase==='invited'){
      if(pending.sponsor)send(pending.sponsor,'cancelled',{target:id,nonce:pending.invitation,joining:true});
      pending.ticket=null;pending.sponsor=null;pending.directoryJoin=true;
      check(pending);notifySeats();return;
    }
    if(pending?.ticket){
      // Before admission a temporary link can only finish the handshake.
      // The one-time ticket is bound to this call, identity and inviter.
      if(m.key!==pending.ticket||!['redeem','check','confirm','members','end','leave'].includes(m.type))return;
    }else if(!known){
      if(!pending?.joined||!pending.key||m.key!==pending.key||
         ['channel','offline','ring','join','accept','decline','busy','check','confirm'].includes(m.type))return;
    }
    if(m.type==='channel'){
      if(!title(m.title)||!Number.isInteger(m.count)||m.count<1||m.count>limit+1)return;
      const access=['friends','group'].includes(m.access)?m.access:'';
      const occupants=access&&Array.isArray(m.occupants)&&m.occupants.length===m.count?
        m.occupants.map(p=>({id:valid(p?.id)?p.id:'',name:title(p?.name)||'Участник',
          face:Number.isInteger(p?.face)&&p.face>=0&&p.face<16?p.face:3})):undefined;
      channels.set(id,{sid:m.sid,slot,title:title(m.title),roomKey:roomKey(m.roomKey),count:m.count,access,occupants});api.draw();return;
    }
    if(m.type==='offline'){
      const entry=channels.get(id);
      if(entry?.sid===m.sid&&entry.slot===slot){channels.delete(id);api.draw();}
      return;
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
      p.ackOrder=m.order;clearTimeout(p.rosterReceipt);return;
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
      if(p&&(m.type==='reserve'||m.type==='release'))return reservation(p,m);
      if(m.type==='join'&&known&&visible(id)&&!p){
        if(!freeSeats())return send(id,'end',{reason:'full'});
        const guest=add(id,'connecting');guest.directoryJoin=true;
        check(guest);notifySeats();api.draw();return;
      }
      if(!p)return;
      if(m.type==='leave')return fail(p,'',false);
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
      if(m.type==='handoff'&&p.joined&&m.key===p.key)return inherit(p);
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
    cooldown.delete(id);channels.delete(id);
    const trusted=transportLost&&eligible(id)&&api.friend(id)&&api.allowed();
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
    if(direct){
      const link=currentMesh();
      clearMesh();link?.hangup();
    }
    if(bridge)bridge.removeEventListener('message',hotkey);
    abort.abort();legacy.destroy();channels.clear();cooldown.clear();pendingEnds.clear();
    const previous=surface;surface=null;previous?.(null,null,'destroy');
  }
  const actions={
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
  return {receive,refresh,state,cancelInvite,room,channel,audience,join,joinGroup,gone,lost,advertise,destroy,deviceStatus,deviceMessage,busy,legacyBusy,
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
    recovering:id=>!!call?.peers.get(id)?.recovering,
    mediaActive:id=>!!call?.peers.get(id)?.secure,
    linkReady:id=>{
      if(closed)return;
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
