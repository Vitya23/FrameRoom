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
  const bridge=window.frameRoomVoice&&window.chrome?.webview;
  let call=null,incoming=null,error='',closed=false,ptt=false,surface=null;
  let direct=null;
  const meshLink=id=>valid(id)&&id!==self&&api.mesh?.(id)||null;
  const personalLink=id=>api.personalPath?.(id)||meshLink(id);
  const legacyBusy=()=>!!call||!!incoming;
  const busy=()=>legacyBusy()||!!direct;
  const friend=id=>valid(id)&&id!==self&&!meshLink(id)&&api.friend(id)?.online===true;
  const eligible=id=>valid(id)&&id!==self&&!meshLink(id)&&api.permitted(id);
  const linked=id=>eligible(id)&&api.online(id);
  const member=(sid,id)=>!!call&&call.sid===sid&&!!call.peers.get(id)?.ready&&linked(id);
  const send=(id,type,body={})=>{
    const p=call?.peers.get(id),key=p?.key||p?.ticket;
    if(!friend(id)&&!(key&&linked(id)))return false;
    return api.send(id,{sid:call?.sid,type,key,...body});
  };
  const profile=id=>api.friend(id)||call?.peers.get(id)?.profile||{id,name:'Участник',face:3};
  const post=msg=>{if(bridge)bridge.postMessage('frameroom:voice-'+msg);};
  const current=p=>call?.peers.get(p.id)===p;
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
    const peers=call&&Array.from(call.peers.values(),p=>({
      ...profile(p.id),id:p.id,phase:p.phase,admitted:!!p.joined,muted:p.muted,deaf:p.deaf,
      volume:p.volume,restoreVolume:p.restoreVolume,speaking:p.speaking,screen:p.phase==='active'&&api.screen(p.id),
      secure:!!p.secure,verificationCode:p.secure?p.verificationCode:'',kickToken:kickHandle(p),
      video:p.video,camera:p.secure&&p.showCamera&&!p.videoTrack?.muted?p.remoteCamera:null
    }));
    if(call)for(const id of call.offers.keys()){
      if(!call.peers.has(id))peers.push({...profile(id),id,phase:'invited',muted:true,volume:1});
    }
    const active=call&&(call.channel&&owner()||peers.some(p=>p.phase==='active'));
    const model={self:api.self(),friends:api.friends(),
      call:call&&{title:call.title||(peers.length>1?'Групповой звонок':''),channel:call.channel,
        sid:call.sid,roomKey:call.roomKey,host:call.host,video:call.video,camera:call.camera,
        owner:owner(),canInvite:canInvite(),free:freeSeats(),peers,startedAt:call.startedAt,privacy:callPrivacy(),
        awaitingRoster:call.channel&&!owner()&&!call.hasRoster,
        phase:active?'active':peers.some(p=>p.phase!=='invited')?'connecting':'outgoing'},
      incoming:incoming&&{...api.friend(incoming.id),title:incoming.title,group:incoming.group,
        sid:incoming.sid,personal:incoming.personal,waiting:!!incoming.waitingFor,redirected:incoming.redirected,video:incoming.video,channel:incoming.channel,roomKey:incoming.roomKey},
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
      error:msg=>{if(!a.closed)problem(msg);},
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
    const d=direct,started=!ringing&&(first||d.ringing);
    d.ringing=ringing;
    d.phase=s.call==='active'?'active':d.owner?'outgoing':'connecting';
    d.startedAt=s.callSince||0;
    d.muted=s.muted!==false;d.deaf=!!s.deaf;
    d.micBusy=!!s.micBusy;d.micError=s.micError;
    d.secure=s.automatic===true||/^[0-9]{6}$/.test(s.verificationCode);
    const mix=playback(id);
    d.peer={id,name:title(s.peer.name)||'Собеседник',face:s.peer.face,video:false,
      phase:d.phase==='outgoing'?'invited':d.phase,muted:!!s.remoteMuted,deaf:false,
      volume:s.volume??mix.volume,restoreVolume:mix.restoreVolume};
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
  function add(id,phase){
    const {volume,restoreVolume}=playback(id);
    if(volume!==1||audio.volumes?.has(id))audio.setVolume(id,volume);
    const p={id,phase,joined:false,coordinated:owner(),volume,restoreVolume,muted:true,deaf:false,speaking:false};
    call.peers.set(id,p);
    p.timer=setTimeout(()=>fail(p,phase==='invited'?'Нет ответа. Убедитесь, что у друга FrameRoom 2.3.0 или новее.':failed),
      phase==='invited'?ringMs:connectMs);
    return p;
  }
  function dispose(p){
    call.peers.delete(p.id);clearTimeout(p.timer);clearTimeout(p.retry);
    if(p.videoTrack){
      p.videoTrack.onmute=p.videoTrack.onunmute=p.videoTrack.onended=null;
      p.videoTrack.stop();
    }
    if(p.pc){
      p.pc.onicecandidate=p.pc.onconnectionstatechange=p.pc.ontrack=null;
      p.pc.close();
    }
    audio.remove(p.id);
    if(p.joined||p.ticket)api.release(p.id);
    for(const k of call.keys.keys())if(k.includes(p.id))call.keys.delete(k);
  }
  function finish(message='',notify=true){
    if(!call)return;
    if(incoming?.waitingFor===call.sid){
      send(incoming.id,'decline',{sid:incoming.sid,nonce:incoming.nonce});clearIncoming();
    }
    flushLevels();stopCamera();
    cancelOffers();
    if(owner()){
      // Pending invitations expire with this coordinator. Established
      // participants retain their links, audio tracks and any ongoing shares.
      if(notify)for(const p of call.peers.values())send(p.id,p.joined?'handoff':'end');
      if(call.open)for(const f of api.friends())if(f.online&&visible(f.id))send(f.id,'offline');
    }else if(notify){
      // The coordinator and its successor can both leave before the first
      // handoff arrives. Also tell the other members over their own links.
      send(call.host,'leave');
      for(const p of joined())if(p.id!==call.host)send(p.id,'leave');
    }
    for(const p of call.peers.values())dispose(p);
    call=null;error='';ptt=false;post('ptt:off');post('call:off');
    audio.close();if(!closed){audio=makeAudio();api.active?.(false);}
    api.draw();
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
      if(next.ready)send(next.id,'sync');
    }
    api.draw();
  }
  function fail(p,message=failed,notify=true){
    if(!current(p))return;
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
  function sendRoster(p,ids){
    send(p.id,'members',{list:ids.filter(id=>id!==p.id).map(id=>({id,key:pairKey(id,p.id)}))});
  }
  function roster(){
    const peers=joined(),ids=[self,...peers.map(p=>p.id)];
    for(const p of peers)sendRoster(p,ids);
    for(const p of peers)if(!p.key)connect(p,pairKey(self,p.id));
    notifySeats();announce();
  }
  function updateMembers(list){
    if(!Array.isArray(list)||list.length<1||list.length>limit||
       !list.some(m=>m?.id===call.host&&valid(m.key))||
       list.some(m=>!valid(m?.id)||m.id===self||!(valid(m.key)||m.key===null))||
       new Set(list.map(m=>m.id)).size!==list.length)return finish(unavailable);
    call.syncing=false;call.hasRoster=true;
    for(const p of call.peers.values())if(!list.some(m=>m.id===p.id))dispose(p);
    for(const {id,key} of list){
      if(!eligible(id)||key===null)continue;
      clearOffer(id);
      const p=call.peers.get(id)||add(id,'connecting');
      if(p.key&&p.key!==key)return finish(failed);
      if(!p.key){p.joined=true;connect(p,key);}
    }
    api.draw();
  }
  function check(p){
    clearTimeout(p.timer);p.phase='connecting';
    p.timer=setTimeout(()=>fail(p),connectMs);
    p.check=token();p.others=joined().map(o=>o.id);
    send(p.id,'check',{others:p.others,nonce:p.check});
    refresh();
  }
  function admit(p){
    if(!admissionAllowed(p))return fail(p,'');
    const ids=joined().map(o=>o.id);
    if(ids.join()!==p.others.join())return check(p);
    if(p.sponsor&&!member(call.sid,p.sponsor))return fail(p,'');
    p.check=null;p.sponsor=null;p.joined=true;
    roster();api.draw();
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
      const p=add(id,'invited');p.invitation=token();
      if(send(id,'ring',{title:call.title,channel:call.channel,group,nonce:p.invitation,replyTo,
        direct:initial&&call.direct,
        roomKey:initial||call.audience?.has(id)?call.roomKey:'',video:initial?call.video:!!call.camera}))ok=true;
      else dispose(p);
    }
    notifySeats();api.draw();
    return ok||problem(failed);
  }
  function dial(ids,label='',video=false,key='',personal=!label,mic,wakeId){
    if(closed||busy()||!api.allowed()||!ids?.length)return false;
    if(ids.length===1&&personal&&!video&&!api.fullVoice?.(ids[0])&&api.personalPath?.(ids[0])?.state().phase==='online')return beginMesh(ids[0],false,mic);
    if(ids.length===1&&personal&&!video&&!api.fullVoice?.(ids[0])&&api.strictPath?.(ids[0]))return false;
    if(ids.some(meshLink)){
      if(ids.length!==1||!personal||video)return false;
      return beginMesh(ids[0],false,mic);
    }
    start(self,personal===true&&ids.length===1&&valid(wakeId)?wakeId:token(),title(label));
    call.direct=personal===true&&ids.length===1;
    call.video=call.cameraCapable&&video===true;call.roomKey=roomKey(key);
    if(!invite(ids,true)){finish(failed);return false;}
    ui.open();return true;
  }
  function clearIncoming(){
    clearTimeout(incoming?.timer);incoming?.notice?.close();incoming=null;
  }
  function decline(){
    if(direct?.ringing)return endMesh();
    if(!incoming)return;
    const {id,sid,nonce}=incoming;
    send(id,'decline',{sid,nonce});clearIncoming();api.draw();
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
  function ring(id,m){
    if(!valid(m.nonce)||incoming?.sid===m.sid||call?.sid===m.sid)return;
    if(m.host!==undefined&&(!eligible(m.host)||m.host===id||!valid(m.ticket))){
      send(id,'decline',{sid:m.sid,nonce:m.nonce});return;
    }
    const redirected=m.replyTo!==undefined;
    const pending=call?.peers.get(id);
    // A late response (cancelled, already answered or replaced call) must
    // never end a conversation or ring again after the caller hung up.
    const match=redirected&&surface&&call?.direct&&owner()&&!call.startedAt&&call.peers.size===1&&
      pending?.phase==='invited'&&!pending.joined&&!pending.check&&m.group===true&&
      m.replyTo?.sid===call.sid&&m.replyTo.nonce===pending.invitation;
    const waiting=!redirected&&call&&m.direct===true&&!m.group&&!m.channel&&!m.host&&waitingSeat(id);
    if(direct||(redirected?!match:call&&!waiting)||incoming||!api.allowed()||(!match&&Date.now()<(cooldown.get(id)||0))){
      send(id,'busy',{sid:m.sid,nonce:m.nonce});return;
    }
    cooldown.set(id,Date.now()+2500);
    incoming={id,sid:m.sid,nonce:m.nonce,host:m.host,ticket:m.ticket,title:title(m.title),group:m.group===true,channel:m.channel===true,
      roomKey:roomKey(m.roomKey),video:m.video===true,waitingFor:waiting?call.sid:null,redirected,
      timer:setTimeout(decline,ringMs)};
    // A room may have a single addressee and an invitation may hide its room key.
    // Only an explicit one-to-one dial may request a background phone alert.
    const personal=m.direct===true&&!waiting&&!m.channel&&!m.group&&!m.roomKey&&!m.host&&!m.ticket&&!redirected;
    incoming.personal=personal;
    incoming.notice=api.notify?.(id,incoming.channel?incoming.roomKey:'',personal,incoming.sid);
    // Deliver the transition as one model, so the caller never sees a
    // transient idle screen or a spurious cancelled entry in their journal.
    if(match)finish('',false);
    else{error='';api.draw();}
  }
  function accept(mic){
    if(direct?.ringing){
      if(beginMesh(direct.id,true,mic))return true;
      if(direct?.ringing)endMesh();
      return false;
    }
    if(!incoming||call)return;
    if(!api.allowed()||!friend(incoming.id))return decline();
    const {id,sid,title,nonce,channel,host,ticket,roomKey,video}=incoming;
    if(host&&!eligible(host))return decline();
    clearIncoming();start(host||id,sid,title,channel);
    call.roomKey=roomKey;call.video=video;
    const p=add(host||id,'connecting');
    if(host){
      p.ticket=ticket;p.via=id;p.invitation=nonce;
      redeem(p);
    }else if(!send(id,'accept',{nonce}))return finish(failed);
    api.draw();ui.open();return true;
  }
  // Closed by default. Only the starter's friends can use public entry.
  function channel(key,label,ids,friendsOpen=false){
    if(!surface||busy()||!api.allowed()||!roomKey(key)||!Array.isArray(ids))return false;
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
    if(!a||sid&&sid!==a.sid||!friend(id)||incoming||!api.allowed())return;
    start(id,a.sid,a.title,true);call.roomKey=a.roomKey;add(id,'connecting');
    if(!send(id,'join'))return finish(failed);
    api.draw();ui.open();return true;
  }
  // The group owner can tell two non-friends about a live channel. The
  // authenticated endpoint still checks its own current membership list.
  function joinGroup(id,sid,address,label){
    if(!surface||busy()||!api.allowed()||!eligible(id)||!valid(sid)||!roomKey(address))return false;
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

  // The two ends agree on the offerer by profile ID. Wait for a mutual
  // ready message because different friends can receive a roster out of order.
  function connect(p,key){
    p.key=key;p.ticket=null;p.via=null;p.phase='connecting';p.offer=self<p.id;
    p.queue=Promise.resolve();p.ice=[];p.iceCount=0;
    clearTimeout(p.timer);p.timer=setTimeout(()=>fail(p),connectMs);
    ensureLink(p);
  }
  function hello(p){
    const {name,face}=api.self();
    return send(p.id,'ready',{name,face,cameraCapable:call.cameraCapable});
  }
  function ensureLink(p){
    if(!current(p)||p.ready||!p.key)return;
    clearTimeout(p.retry);
    if(linked(p.id))hello(p);
    else if(p.offer)api.dial(p.id);
    // The two ends may receive their rosters in different orders.
    p.retry=setTimeout(()=>ensureLink(p),3500);
  }
  function enqueue(p,task){
    p.queue=p.queue.then(()=>current(p)&&task()).catch(()=>fail(p));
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
    const sdp=p.pc.localDescription.sdp;
    if(!allowedMedia(sdp,p.video)||!send(p.id,desc.type,{key:p.key,sdp}))throw Error();
    if(desc.type==='answer')await cap(p);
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
  async function activateMedia(p,epoch){
    const pc=p.pc;
    const live=()=>current(p)&&p.epoch===epoch&&pc.connectionState==='connected';
    if(!live()||p.secure)return;
    try{
      const code=await FrameCallSecurity.verifyMedia(pc,self,p.id,call.sid,p.remoteFingerprint,p.video);
      if(!live())return;
      if(!member(call.sid,p.id))throw Error('Participant left');
      p.verificationCode=code;p.secure=true;p.connectionNumber=++connectionNumber;
      clearTimeout(p.timer);p.established=true;p.phase='active';
      if(owner()&&call.audience)announce();
      if(!call.startedAt)call.startedAt=Date.now();
      // Do not attach either device during SDP/ICE or wait for a UI tick.
      // Read the current tracks so a mute during negotiation takes effect.
      replace(p,audio.mic);
      if(p.cameraSender)sendCamera(p);
      if(p.track)audio.add(p.id,p.track);
      api.draw();
    }catch{
      if(!live())return;
      // A guest cannot revoke somebody else's membership. Leave instead
      // of showing a verified subset of the coordinator's active roster.
      if(owner())fail(p,unverified);
      else finish(unverified);
    }
  }
  function mediaLost(p){
    if(!current(p))return;
    suspendMedia(p);
    // The audio connection may fail before the coordinator's ordered
    // control link closes. Let that link decide the succession so the
    // healthy guest-to-guest connections survive in either event order.
    if(p.id===call.host&&p.established&&joined().length>1){
      p.phase='connecting';refresh();return;
    }
    fail(p);
  }
  async function openPeer(p){
    const pc=p.pc=new RTCPeerConnection(api.config(p.id));
    p.epoch=0;
    pc.onconnectionstatechange=()=>{
      if(!current(p))return;
      if(pc.connectionState==='connected'){
        const epoch=p.epoch;
        enqueue(p,()=>activateMedia(p,epoch));
      }else if(pc.connectionState==='failed'||pc.connectionState==='closed')mediaLost(p);
      else if(pc.connectionState==='disconnected'||(pc.connectionState==='connecting'&&p.secure)){
        suspendMedia(p);
        p.phase='connecting';clearTimeout(p.timer);
        p.timer=setTimeout(()=>mediaLost(p),10000);refresh();
      }
    };
    pc.onicecandidate=({candidate:c})=>{
      if(c&&current(p))send(p.id,'ice',{key:p.key,candidate:c.candidate});
    };
    pc.ontrack=({track})=>{
      if(current(p)&&track.kind==='audio'&&!p.track){
        p.track=track;if(p.secure)audio.add(p.id,track);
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
      clearTimeout(p.retry);
      p.profile={id:p.id,name:title(m.name)||'Участник',
        face:Number.isInteger(m.face)&&m.face>=0&&m.face<16?m.face:3};
      p.video=call.cameraCapable&&m.cameraCapable===true;
      p.ready=true;hello(p);status(p);
      if(call.syncing&&p.id===call.host)send(p.id,'sync');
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
          p.muted=m.muted;p.deaf=m.deaf;p.showCamera=show;refresh();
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
  function receive(id,m){
    if(closed||!linked(id)||!valid(m?.sid))return;
    const known=friend(id);
    const pending=call?.sid===m.sid&&call.peers.get(id);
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
      channels.set(id,{sid:m.sid,title:title(m.title),roomKey:roomKey(m.roomKey),count:m.count,access,occupants});api.draw();return;
    }
    if(m.type==='offline'){
      if(channels.get(id)?.sid===m.sid){channels.delete(id);api.draw();}
      return;
    }
    if(m.type==='ring')return ring(id,m);
    if(m.type==='end'&&incoming?.id===id&&incoming.sid===m.sid){
      if(incoming.host&&incoming.nonce!==m.nonce)return;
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
    if(call.channel&&p&&['members','end','leave'].includes(m.type)&&(m.key??null)!==(p.key||p.ticket||null))return;
    if(m.type==='sync'&&p?.joined&&m.key===p.key){
      // Sync can arrive before our own handoff. Wait for it before
      // offering removal, or the other peer would still see the old host.
      p.coordinated=true;
      if(owner()){
        sendRoster(p,[self,...joined().map(o=>o.id)]);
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
        send(id,'confirm',{nonce:m.nonce,ok});
        if(!ok)finish(unavailable,false);
        return;
      }
      if(m.type==='members'&&p.checked){
        if(p.via&&(!Array.isArray(m.list)||!m.list.some(q=>q?.id===p.via&&valid(q.key))))return finish(unavailable);
        return updateMembers(m.list);
      }
    }
    if(p?.joined&&p.key&&p.key===m.key)signal(p,m);
  }
  function gone(id){
    cooldown.delete(id);channels.delete(id);
    if(incoming?.id===id)clearIncoming();
    if(call?.offers.has(id))clearOffer(id,true);
    if(call?.peers.get(call.host)?.via===id)return finish('Приглашение отменено.');
    const p=call?.peers.get(id);
    if(p?.joined&&id===call.host)return inherit(p);
    if(p)fail(p,'Участник отключился.',false);
  }
  function destroy(){
    flushLevels();closed=true;clearIncoming();finish();audio.close();
    if(direct){
      const link=currentMesh();
      clearMesh();link?.hangup();
    }
    if(bridge)bridge.removeEventListener('message',hotkey);
    abort.abort();legacy.destroy();channels.clear();cooldown.clear();
    const previous=surface;surface=null;previous?.(null,null,'destroy');
  }
  const actions={
    call:dial,invite,accept,decline,answerWaiting,camera,kick,hangup:()=>direct?endMesh():finish(),
    details:()=>currentMesh()?.details(),
    mic:on=>{
      if(direct&&!direct.ringing)currentMesh()?.mute(!on);
      else if(call){error='';audio.enable(on);refresh();}
    },
    deafen:on=>{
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
  return {receive,refresh,state,room,channel,audience,join,joinGroup,gone,advertise,destroy,busy,legacyBusy,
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
    linkReady:id=>{
      const p=call?.peers.get(id);
      if(p?.joined)ensureLink(p);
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
